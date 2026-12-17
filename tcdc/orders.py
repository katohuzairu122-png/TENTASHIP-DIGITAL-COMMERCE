"""Local opt-in guest order requests; no payment or implicit stock promise."""
import json,re,hmac
from .identity import Identity,Fault,write,uid,now,digest,audit
from .db import connect
from .commerce import snapshot,quote
from .inventory import Inventory,is_open,canonical,variant_map
from .catalogue_api import body

ID=r'[a-f0-9]{32}'
SECRET=re.compile(r'[a-f0-9]{64}')
PUBLIC=re.compile(r'/api/v1/public/commerce/(store|q)/('+ID+r')/orders')
TRACK=re.compile(r'/api/v1/public/orders/('+ID+r')(/cancel)?')
PRIVATE=re.compile(r'/api/v1/businesses/('+ID+r')/orders(?:/('+ID+r')(?:/transition)?)?')
SETTINGS=re.compile(r'/api/v1/businesses/('+ID+r')/catalogues/('+ID+r')/ordering')
TRANSITIONS={'submitted':{'accepted','rejected','cancelled'},'accepted':{'in_progress'},'in_progress':{'ready'},'ready':{'fulfilled'}}

def token(v):
    if not isinstance(v,str) or not SECRET.fullmatch(v): raise Fault(400,'invalid_request_token')
    return digest(v)

def serialize(r):
    return {k:r[k] for k in ('id','catalogue_id','branch_id','publication_version','context_label','state','revision','created_at','updated_at')} | {'estimate':json.loads(r['snapshot']),'payment_taken':False}

def enabled(c,b,k):
    r=c.execute('SELECT enabled FROM order_settings WHERE business_id=? AND catalogue_id=?',(b,k)).fetchone()
    from .licensing import permitted
    return bool(r and r[0] and permitted(c,b,'orders'))

def context(c,kind,key):
    if kind=='store':
        r=c.execute('SELECT business_id,id AS catalogue_id,NULL AS branch_id FROM catalogues WHERE id=? AND status=\'published\'',(key,)).fetchone()
    else:
        r=c.execute("SELECT q.business_id,q.catalogue_id,q.branch_id FROM qr_destinations q JOIN catalogues k ON k.business_id=q.business_id AND k.id=q.catalogue_id WHERE q.id=? AND q.status='active' AND k.status='published'",(key,)).fetchone()
    if not r: raise Fault(404,'not_found')
    return r

class Orders:
    def __init__(self,cfg): self.cfg=cfg; self.path=cfg.database
    def settings(self,u,b,k,data=None):
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner','manager'))
            if not c.execute('SELECT 1 FROM catalogues WHERE business_id=? AND id=?',(b,k)).fetchone(): raise Fault(404,'not_found')
            if data is not None:
                if set(data)!={'enabled'} or type(data['enabled']) is not bool: raise Fault(400,'invalid_settings')
                if data["enabled"]:
                    from .licensing import gate
                    gate(c,b,feature="orders")
                c.execute('INSERT INTO order_settings VALUES (?,?,?) ON CONFLICT(business_id,catalogue_id) DO UPDATE SET enabled=excluded.enabled',(b,k,int(data['enabled']))); audit(c,b,u,'orders.settings',k)
            return {'enabled':enabled(c,b,k)}
    def event(self,c,r,u,state): c.execute('INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) VALUES (?,?,?,?,?)',(r['business_id'],r['id'],u,state,now()))
    def get(self,c,o):
        r=c.execute('SELECT * FROM commerce_orders WHERE id=?',(o,)).fetchone()
        if not r: raise Fault(404,'not_found')
        return r
    def summary(self,c,r):
        out=serialize(r)
        policies=[l['production'] for l in out['estimate']['lines'] if l.get('production')]
        if policies:
            accepted=c.execute("SELECT created_at FROM commerce_order_events WHERE business_id=? AND order_id=? AND state='accepted' ORDER BY seq LIMIT 1",(r['business_id'],r['id'])).fetchone()
            days=max(p['lead_time_days'] for p in policies)
            out['production']={'estimated_lead_time_days':days,'estimated_ready_at':accepted[0]+days*86400 if accepted else None,'guaranteed':False}
        return out
    def view(self,c,r):
        return self.summary(c,r)|{'history':[dict(x) for x in c.execute('SELECT state,created_at FROM commerce_order_events WHERE order_id=? ORDER BY seq',(r['id'],))]}
    def submit(self,kind,key,d,ip):
        if set(d)!={'request_token','version','lines'}: raise Fault(400,'invalid_order')
        secret=token(d['request_token']); basket={'version':d['version'],'lines':d['lines']}; fingerprint=digest(json.dumps([kind,key,basket],sort_keys=True,separators=(',',':'),ensure_ascii=True))
        Identity(self.path).limit('order-submit:'+ip,30)
        with write(self.path) as c:
            old=c.execute('SELECT * FROM commerce_orders WHERE request_hash=?',(secret,)).fetchone()
            if old:
                if not hmac.compare_digest(old['payload_hash'],fingerprint): raise Fault(409,'idempotency_conflict')
                return self.view(c,old),False
            ctx=context(c,kind,key); b,k,branch=ctx['business_id'],ctx['catalogue_id'],ctx['branch_id']
            from .pcom_checkout import requires_checkout
            if requires_checkout(c,b,k):raise Fault(409,"explicit_checkout_required")
            from .licensing import gate
            gate(c,b,feature="orders")
            if not enabled(c,b,k): raise Fault(409,'ordering_disabled')
            # BEGIN IMMEDIATE holds the writer lock across this separate read of the committed publication.
            s=snapshot(self.cfg,kind,key); estimate=quote(s,basket)
            from .operations import quantity_guard
            quantity_guard(c,b,k,estimate['lines'])
            if len(estimate['totals'])!=1: raise Fault(409,'mixed_currency_order')
            if c.execute("SELECT COUNT(*) FROM commerce_orders WHERE business_id=? AND state='submitted'",(b,)).fetchone()[0]>=500: raise Fault(409,'inbox_capacity')
            o=uid(); t=now(); c.execute("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)",(o,b,k,branch,kind,key,s['version'],secret,fingerprint,json.dumps(estimate),s.get('qr_context',''),t,t)); r=self.get(c,o); self.event(c,r,None,'submitted'); return self.view(c,r),True
    def guest(self,o,secret,cancel=False,data=None):
        try: hashed=token(secret)
        except Fault: raise Fault(404,'not_found')
        with write(self.path) if cancel else connect(self.path) as c:
            if not cancel: c.execute('BEGIN')
            r=self.get(c,o)
            if not hmac.compare_digest(r['request_hash'],hashed): raise Fault(404,'not_found')
            if cancel:
                if set(data or {})!={'expected_revision'} or type(data['expected_revision']) is not int: raise Fault(400,'invalid_revision')
                if r['state']=='cancelled': return self.view(c,r)
                if r['revision']!=data['expected_revision'] or r['state']!='submitted': raise Fault(409,'transition_not_allowed')
                r=self.change(c,r,None,'cancelled',r['branch_id'])
            return self.view(c,r)
    def change(self,c,r,u,state,branch):
        from .pcom_checkout import on_order_change
        on_order_change(c,r,u,state)
        c.execute('UPDATE commerce_orders SET state=?,branch_id=?,revision=revision+1,updated_at=? WHERE id=?',(state,branch,now(),r['id'])); self.event(c,r,u,state); return self.get(c,r['id'])
    def allocate(self,c,r,u,branch):
        # At acceptance only, decrement tracked stock atomically. Untracked products are merchant-confirmed.
        b,k=r['business_id'],r['catalogue_id']; inv=Inventory(self.path); t=now(); allocations=[]
        estimate=json.loads(r['snapshot'])
        for l in estimate['lines']:
            sku=(l['variant_sku'] or '').casefold(); item=c.execute('SELECT * FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=? AND variant_key=?',(b,k,l['entry_id'],sku)).fetchone()
            live=c.execute('SELECT e.kind,p.details FROM catalogue_entries e LEFT JOIN product_details p ON p.business_id=e.business_id AND p.catalogue_id=e.catalogue_id AND p.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=?',(b,k,l['entry_id'])).fetchone()
            if not live:raise Fault(409,'entry_unavailable')
            from .products import production_policy
            production=production_policy((json.loads(live['details']) if live['details'] else {}).get('production'))
            if l.get('service_contract'):
                if live['kind']!='service' or item or production:raise Fault(409,'service_contract_changed')
                if variant_map(json.loads(live['details']) if live['details'] else None).get(sku)!=canonical(l['options']):raise Fault(409,'variant_changed')
                continue
            if estimate.get('quotation') and live['kind']!='product':raise Fault(409,'contract_product_changed')
            if production!=l.get('production'):raise Fault(409,'production_terms_changed')
            if production:
                if live['kind']!='product' or item:raise Fault(409,'production_stock_conflict')
                if l['quantity']>production['max_quantity']:raise Fault(409,'production_quantity_limit')
            if not item:
                if l['quantity']>100:raise Fault(409,'wholesale_stock_tracking_required')
                # Deleted or changed entries are not silently accepted; live availability is merchant responsibility for untracked entries.
                entry=c.execute('SELECT e.id,p.details FROM catalogue_entries e LEFT JOIN product_details p ON p.business_id=e.business_id AND p.catalogue_id=e.catalogue_id AND p.entry_id=e.id WHERE e.business_id=? AND e.catalogue_id=? AND e.id=?',(b,k,l['entry_id'])).fetchone()
                if not entry:raise Fault(409,'entry_unavailable')
                if variant_map(json.loads(entry['details']) if entry['details'] else None).get(sku)!=canonical(l['options']):raise Fault(409,'variant_changed')
                continue
            if not branch: raise Fault(409,'branch_required')
            if item['variant_options']!=canonical(l['options']): raise Fault(409,'variant_changed')
            tz=inv.auth(c,u,b,branch,True); stock=inv.stock(c,b,branch,item['id']); n=l['quantity']
            if not is_open(json.loads(stock['schedule']),tz,t): raise Fault(409,'outside_availability')
            if n>stock['on_hand']-inv.held(c,b,branch,item['id'],t): raise Fault(409,'insufficient_stock')
            c.execute('UPDATE inventory_stock SET on_hand=on_hand-?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(n,b,branch,item['id'])); seq=inv.event(c,u,b,branch,item['id'],'order_accept',-n,stock['on_hand']-n,'order '+r['id'],t=t)
            allocations.append({'item_id':item['id'],'branch_id':branch,'quantity':n,'event_seq':seq})
        c.execute('INSERT INTO order_allocation_receipts VALUES (?,?,?,?)',(b,r['id'],json.dumps(allocations),t))
    def merchant(self,u,b,o=None,data=None):
        with write(self.path) if data is not None else connect(self.path) as c:
            if data is None: c.execute('BEGIN')
            m=Identity.membership(c,b,u,('owner','manager'))
            if not o:
                return {'items':[self.summary(c,r) for r in c.execute('SELECT * FROM commerce_orders WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100',(b,))], 'limit':100}
            r=self.get(c,o)
            if r['business_id']!=b: raise Fault(404,'not_found')
            if data is None: return self.view(c,r)
            if set(data)-{'state','expected_revision','branch_id'} or not isinstance(data.get('state'),str) or type(data.get('expected_revision')) is not int: raise Fault(400,'invalid_transition')
            target=data['state']; branch=data.get('branch_id',r['branch_id'])
            if r['revision']!=data['expected_revision']: raise Fault(409,'stale_revision')
            if target not in TRANSITIONS.get(r['state'],set()): raise Fault(409,'transition_not_allowed')
            if branch!=r['branch_id'] and (r['branch_id'] is not None or target!='accepted'): raise Fault(409,'branch_locked')
            if branch is not None and (not isinstance(branch,str) or not c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone()): raise Fault(400,'invalid_branch')
            if target=='accepted':
                from .pcom import require_capability
                require_capability(c,b,'orders')
                if not c.execute("SELECT 1 FROM catalogues WHERE business_id=? AND id=? AND status='published'",(b,r['catalogue_id'])).fetchone(): raise Fault(409,'catalogue_unavailable')
                from .operations import quantity_guard
                quantity_guard(c,b,r['catalogue_id'],json.loads(r['snapshot'])['lines'])
                self.allocate(c,r,u,branch)
            return self.view(c,self.change(c,r,u,target,branch))

def dispatch(cfg,e,path,method):
    from .branch_preparation import dispatch as preparation_dispatch
    delegated=preparation_dispatch(cfg,e,path,method)
    if delegated is not None:return delegated
    p=PUBLIC.fullmatch(path); t=TRACK.fullmatch(path); m=PRIVATE.fullmatch(path); s=SETTINGS.fullmatch(path)
    if not any((p,t,m,s)): return None
    allowed=('POST',) if p or (t and t[2]) or (m and path.endswith('/transition')) else ('GET','PUT') if s else ('GET',)
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    svc=Orders(cfg); auth=e.get('HTTP_AUTHORIZATION',''); bearer=auth[7:] if auth.startswith('Bearer ') else ''
    try:
        if p:
            data,new=svc.submit(*p.groups(),body(e),e.get('REMOTE_ADDR','unknown')); return ('201 Created' if new else '200 OK'),data,[]
        if t: return '200 OK',svc.guest(t[1],bearer,bool(t[2]),body(e) if t[2] else None),[]
        u=Identity(cfg.database).authenticate(bearer)['id']
        if s: return '200 OK',svc.settings(u,*s.groups(),body(e) if method=='PUT' else None),[]
        return '200 OK',svc.merchant(u,*m.groups(),body(e) if method=='POST' else None),[]
    except Fault as ex: return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
