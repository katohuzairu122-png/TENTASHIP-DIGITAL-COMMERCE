"""Private inventory domain; no customer, order or payment authority."""
import json, re
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from .db import connect
from .identity import Identity, Fault, write, uid, now
from .products import obj, text, integer

MAX_STOCK=10**9

def canonical(options):
    return json.dumps({k.casefold():v.casefold() for k,v in options.items()},sort_keys=True,separators=(',',':'))

def variant_map(details):
    variants=details.get('variants',[]) if details else []
    return {v['sku'].casefold():canonical(v['options']) for v in variants} if variants else {'':'{}'}

def protect_details(c,b,k,e,details):
    mapping=variant_map(details)
    if (details or {}).get('production') and c.execute('SELECT 1 FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,e)).fetchone():raise Fault(409,'production_stock_conflict')
    for r in c.execute('SELECT variant_key,variant_options FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,e)):
        if mapping.get(r['variant_key'])!=r['variant_options']: raise Fault(409,'inventory_identity_in_use')

def schedule_value(value):
    # null = unrestricted; [] = closed; Monday=0. Split overnight windows at midnight.
    if value is None: return None
    if not isinstance(value,list) or len(value)>70: raise Fault(400,'invalid_schedule')
    windows=[]
    for v in value:
        obj(v,('weekday','start_minute','end_minute'))
        d=integer(v.get('weekday'),0,6); s=integer(v.get('start_minute'),0,1439); e=integer(v.get('end_minute'),1,1440)
        if e<=s: raise Fault(400,'invalid_schedule')
        windows.append({'weekday':d,'start_minute':s,'end_minute':e})
    windows.sort(key=lambda x:(x['weekday'],x['start_minute']))
    for a,b in zip(windows,windows[1:]):
        if a['weekday']==b['weekday'] and a['end_minute']>b['start_minute']: raise Fault(400,'overlapping_schedule')
    return windows

def is_open(schedule,tz,t):
    if schedule is None: return True
    dt=datetime.fromtimestamp(t,timezone.utc).astimezone(ZoneInfo(tz)); m=dt.hour*60+dt.minute
    return any(v['weekday']==dt.weekday() and v['start_minute']<=m<v['end_minute'] for v in schedule)

class Inventory:
    def __init__(self,path): self.path=path
    def auth(self,c,u,b,branch,manage=False):
        m=Identity.membership(c,b,u,('owner','manager') if manage else None)
        if m['branch_id'] is not None and m['branch_id']!=branch: raise Fault(404,'not_found')
        r=c.execute('SELECT timezone FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone()
        if not r: raise Fault(404,'not_found')
        return r['timezone']
    def stock(self,c,b,branch,i):
        r=c.execute('SELECT s.*,i.catalogue_id,i.entry_id,i.variant_key FROM inventory_stock s JOIN inventory_items i ON i.business_id=s.business_id AND i.id=s.item_id WHERE s.business_id=? AND s.branch_id=? AND s.item_id=?',(b,branch,i)).fetchone()
        if not r: raise Fault(404,'not_found')
        return r
    def held(self,c,b,branch,i,t):
        return c.execute("SELECT COALESCE(SUM(quantity),0) FROM inventory_reservations WHERE business_id=? AND branch_id=? AND item_id=? AND state='held' AND expires_at>?",(b,branch,i,t)).fetchone()[0]
    def view(self,c,r,tz,t):
        d=dict(r); d['schedule']=json.loads(d['schedule']); d['reserved']=self.held(c,d['business_id'],d['branch_id'],d['item_id'],t); d['available']=d['on_hand']-d['reserved']; d['schedule_open']=is_open(d['schedule'],tz,t); d['low_stock']=d['available']<=d['threshold']; return d
    def event(self,c,u,b,branch,i,action,delta,on_hand,reason,reservation=None,t=None):
        return c.execute('INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING seq',(b,branch,i,u,action,delta,on_hand,reservation,reason,now() if t is None else t)).fetchone()[0]
    def expire(self,c,u,b,branch,i,t,r):
        rows=c.execute("SELECT id FROM inventory_reservations WHERE business_id=? AND branch_id=? AND item_id=? AND state='held' AND expires_at<=?",(b,branch,i,t)).fetchall()
        for x in rows:
            c.execute("UPDATE inventory_reservations SET state='expired' WHERE id=?",(x['id'],)); self.event(c,u,b,branch,i,'expire',0,r['on_hand'],'reservation expired',x['id'],t)
        return len(rows)
    def create(self,u,b,branch,data):
        obj(data,('catalogue_id','entry_id','variant_sku','on_hand','threshold','schedule')); k=data.get('catalogue_id'); e=data.get('entry_id'); sku=text(data.get('variant_sku',''),64,True).casefold(); n=integer(data.get('on_hand',0),0,MAX_STOCK); threshold=integer(data.get('threshold',0),0,MAX_STOCK); sched=schedule_value(data.get('schedule'))
        if not all(isinstance(x,str) and re.fullmatch('[a-f0-9]{32}',x) for x in (k,e)): raise Fault(400,'invalid_reference')
        with write(self.path) as c:
            tz=self.auth(c,u,b,branch,True); t=now()
            row=c.execute('SELECT e.kind,k.status,d.details FROM catalogue_entries e JOIN catalogues k ON k.business_id=e.business_id AND k.id=e.catalogue_id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=?',(b,k,e)).fetchone()
            if not row: raise Fault(404,'not_found')
            if row['kind']!='product' or row['status']=='archived': raise Fault(409,'product_not_stockable')
            details=json.loads(row['details']) if row['details'] else {}
            if details.get('production'):raise Fault(409,'production_stock_conflict')
            mapping=variant_map(details)
            if sku not in mapping: raise Fault(400,'invalid_variant')
            existing=c.execute('SELECT id FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=? AND variant_key=?',(b,k,e,sku)).fetchone()
            i=existing['id'] if existing else uid()
            if not existing: c.execute('INSERT INTO inventory_items VALUES (?,?,?,?,?,?)',(i,b,k,e,sku,mapping[sku]))
            if c.execute('SELECT 1 FROM inventory_stock WHERE business_id=? AND branch_id=? AND item_id=?',(b,branch,i)).fetchone(): raise Fault(409,'stock_exists')
            if c.execute('SELECT COUNT(*) FROM inventory_stock WHERE business_id=? AND branch_id=?',(b,branch)).fetchone()[0]>=10000: raise Fault(409,'local_capacity_limit')
            c.execute('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand,threshold,schedule) VALUES (?,?,?,?,?,?)',(b,branch,i,n,threshold,json.dumps(sched))); self.event(c,u,b,branch,i,'initialize',n,n,'initial count',t=t); return self.view(c,self.stock(c,b,branch,i),tz,t)
    def read(self,u,b,branch,i=None):
        with connect(self.path) as c:
            c.execute('BEGIN'); tz=self.auth(c,u,b,branch); t=now()
            if i: return self.view(c,self.stock(c,b,branch,i),tz,t)
            rows=c.execute('SELECT item_id FROM inventory_stock WHERE business_id=? AND branch_id=? ORDER BY item_id LIMIT 101',(b,branch)).fetchall()
            return {'items':[self.view(c,self.stock(c,b,branch,x['item_id']),tz,t) for x in rows[:100]],'truncated':len(rows)>100}
    def reconcile(self,u,b,branch,i,data):
        obj(data,('expected_revision','on_hand','threshold','schedule','reason')); rev=integer(data.get('expected_revision'),1,MAX_STOCK); reason=text(data.get('reason'),200)
        with write(self.path) as c:
            tz=self.auth(c,u,b,branch,True); t=now(); r=self.stock(c,b,branch,i)
            if r['revision']!=rev: raise Fault(409,'stale_revision')
            n=integer(data.get('on_hand',r['on_hand']),0,MAX_STOCK); th=integer(data.get('threshold',r['threshold']),0,MAX_STOCK); sched=schedule_value(data.get('schedule',json.loads(r['schedule'])))
            if n<self.held(c,b,branch,i,t): raise Fault(409,'stock_below_reservations')
            self.expire(c,u,b,branch,i,t,r); c.execute('UPDATE inventory_stock SET on_hand=?,threshold=?,schedule=?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(n,th,json.dumps(sched),b,branch,i)); self.event(c,u,b,branch,i,'reconcile',n-r['on_hand'],n,reason,t=t); return self.view(c,self.stock(c,b,branch,i),tz,t)
    def reserve(self,u,b,branch,i,data):
        obj(data,('request_key','quantity','ttl_seconds')); key=text(data.get('request_key'),100); qty=integer(data.get('quantity'),1,1000000); ttl=integer(data.get('ttl_seconds',900),1,3600)
        with write(self.path) as c:
            tz=self.auth(c,u,b,branch,True); t=now(); r=self.stock(c,b,branch,i); self.expire(c,u,b,branch,i,t,r)
            existing=c.execute('SELECT * FROM inventory_reservations WHERE business_id=? AND branch_id=? AND item_id=? AND request_key=?',(b,branch,i,key)).fetchone()
            if existing:
                if existing['quantity']!=qty or existing['expires_at']-existing['created_at']!=ttl: raise Fault(409,'idempotency_conflict')
                return dict(existing)
            if c.execute('SELECT status FROM catalogues WHERE business_id=? AND id=?',(b,r['catalogue_id'])).fetchone()[0]=='archived': raise Fault(409,'product_not_stockable')
            if not is_open(json.loads(r['schedule']),tz,t): raise Fault(409,'outside_availability')
            if qty>r['on_hand']-self.held(c,b,branch,i,t): raise Fault(409,'insufficient_stock')
            rid=uid(); c.execute('INSERT INTO inventory_reservations VALUES (?,?,?,?,?,?,\'held\',?,?)',(rid,b,branch,i,key,qty,t,t+ttl)); c.execute('UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(b,branch,i)); self.event(c,u,b,branch,i,'reserve',0,r['on_hand'],'internal hold',rid,t); return dict(c.execute('SELECT * FROM inventory_reservations WHERE id=?',(rid,)).fetchone())
    def transition(self,u,b,branch,i,rid,action):
        with write(self.path) as c:
            self.auth(c,u,b,branch,True); t=now(); r=self.stock(c,b,branch,i); self.expire(c,u,b,branch,i,t,r)
            x=c.execute('SELECT * FROM inventory_reservations WHERE business_id=? AND branch_id=? AND item_id=? AND id=?',(b,branch,i,rid)).fetchone()
            if not x: raise Fault(404,'not_found')
            if c.execute('SELECT 1 FROM commercial_requests WHERE hold_id=?',(rid,)).fetchone(): raise Fault(409,'commercial_hold_managed_by_request')
            target={'release':'released','consume':'consumed'}[action]
            if x['state']==target: return dict(x)
            if x['state']!='held': raise Fault(409,'reservation_not_held')
            delta=-x['quantity'] if action=='consume' else 0; n=r['on_hand']+delta
            c.execute('UPDATE inventory_stock SET on_hand=?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(n,b,branch,i)); c.execute('UPDATE inventory_reservations SET state=? WHERE id=?',(target,rid)); self.event(c,u,b,branch,i,action,delta,n,'internal '+action,rid,t); return dict(c.execute('SELECT * FROM inventory_reservations WHERE id=?',(rid,)).fetchone())
    def sweep(self,u,b,branch,i):
        with write(self.path) as c:
            self.auth(c,u,b,branch,True); r=self.stock(c,b,branch,i); n=self.expire(c,u,b,branch,i,now(),r)
            if n: c.execute('UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(b,branch,i))
            return {'expired':n}
    def sweep_branch_in_transaction(self,c,u,b,branch,limit=100,*,t=None,reason='branch reservation reconciliation'):
        limit=integer(limit,1,100)
        self.auth(c,u,b,branch,True)
        t=now() if t is None else t
        rows=c.execute("SELECT id,item_id FROM inventory_reservations WHERE business_id=? AND branch_id=? AND state='held' AND expires_at<=? ORDER BY expires_at,id LIMIT ?",(b,branch,t,limit+1)).fetchall()
        touched=set()
        for x in rows[:limit]:
            i=x['item_id'];r=self.stock(c,b,branch,i)
            if c.execute("UPDATE inventory_reservations SET state='expired' WHERE id=? AND business_id=? AND branch_id=? AND state='held' AND expires_at<=?",(x['id'],b,branch,t)).rowcount!=1:
                raise Fault(409,'reservation_changed')
            self.event(c,u,b,branch,i,'expire',0,r['on_hand'],reason,x['id'],t);touched.add(i)
        for i in touched:
            c.execute('UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(b,branch,i))
        return {'expired':min(len(rows),limit),'more':len(rows)>limit,'stock_records_updated':len(touched)}
    def sweep_branch(self,u,b,branch,limit=100):
        with write(self.path) as c:
            return self.sweep_branch_in_transaction(c,u,b,branch,limit)
    def history(self,u,b,branch,i):
        with connect(self.path) as c:
            c.execute('BEGIN'); self.auth(c,u,b,branch,True); self.stock(c,b,branch,i)
            rows=c.execute('SELECT * FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? ORDER BY seq DESC LIMIT 101',(b,branch,i)).fetchall(); return {'items':[dict(x) for x in rows[:100]],'truncated':len(rows)>100}
