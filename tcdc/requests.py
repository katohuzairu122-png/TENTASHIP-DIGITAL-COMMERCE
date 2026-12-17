"""Opt-in local commercial requests. No payment, sale or guest stock allocation."""
import json,re,hmac
from .identity import Identity,Fault,write,uid,now,digest,audit
from .db import connect
from .orders import context,token,ID
from .commerce import snapshot
from .inventory import Inventory,canonical,is_open
from .products import CURRENCIES
from .catalogue_api import body
from .pcom import allowed as pcom_allowed, require_capability, request_capability

KINDS=('product','appointment','table','room','quote')
BOOKINGS=KINDS[1:4]

def require(ok,code='invalid_request',status=400):
    if not ok: raise Fault(status,code)
def string(v,n=120):
    require(isinstance(v,str) and 0<len(v.strip())<=n and all(ord(x)>=32 and ord(x)!=127 and not 0xD800<=ord(x)<=0xDFFF for x in v),'invalid_text'); return v.strip()
def number(v,lo,hi):
    require(type(v) is int and lo<=v<=hi,'invalid_number'); return v
def ref(v):
    require(isinstance(v,str) and re.fullmatch(ID,v) is not None,'invalid_reference'); return v
def dump(v): return json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=True)

class Requests:
    def __init__(self,cfg): self.cfg=cfg; self.path=cfg.database
    def auth(self,c,u,b): Identity.membership(c,b,u,('owner','manager'))
    def settings(self,u,b,k,d=None):
        with write(self.path) as c:
            self.auth(c,u,b); require(c.execute('SELECT 1 FROM catalogues WHERE business_id=? AND id=?',(b,k)).fetchone(),'not_found',404)
            if d is not None:
                require(set(d)=={'kind','enabled'} and d['kind'] in KINDS and type(d['enabled']) is bool,'invalid_settings')
                if d["enabled"]:
                    from .licensing import gate
                    gate(c,b,feature="commercial_requests")
                    require_capability(c,b,request_capability(d["kind"]))
                c.execute('INSERT INTO request_modes VALUES (?,?,?,?) ON CONFLICT(business_id,catalogue_id,kind) DO UPDATE SET enabled=excluded.enabled',(b,k,d['kind'],int(d['enabled']))); audit(c,b,u,'requests.settings',k)
            return {kind:bool(c.execute('SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind=? AND enabled=1',(b,k,kind)).fetchone()) for kind in KINDS}
    def resources(self,u,b,d=None):
        with write(self.path) as c:
            self.auth(c,u,b)
            if d is None: return {'items':[dict(r) for r in c.execute('SELECT * FROM booking_resources WHERE business_id=? ORDER BY label,id LIMIT 100',(b,))]}
            require(set(d)=={'catalogue_id','branch_id','kind','label'} and d['kind'] in BOOKINGS,'invalid_resource'); k=ref(d['catalogue_id']); branch=ref(d['branch_id']); label=string(d['label'])
            require(c.execute('SELECT 1 FROM catalogues WHERE business_id=? AND id=?',(b,k)).fetchone() and c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(),'not_found',404)
            label_match='tcdc_nocase(label)=tcdc_nocase(?)' if getattr(c,'dialect',None)=='postgresql' else 'label=? COLLATE NOCASE'
            require(not c.execute('SELECT 1 FROM booking_resources WHERE business_id=? AND branch_id=? AND kind=? AND '+label_match,(b,branch,d['kind'],label)).fetchone(),'duplicate_resource',409)
            rid=uid(); c.execute('INSERT INTO booking_resources VALUES (?,?,?,?,?,?)',(rid,b,k,branch,d['kind'],label)); audit(c,b,u,'requests.resource',rid); return dict(c.execute('SELECT * FROM booking_resources WHERE id=?',(rid,)).fetchone())
    def discover(self,kind,key):
        with connect(self.path) as c:
            c.execute('BEGIN'); ctx=context(c,kind,key); s=snapshot(self.cfg,kind,key); b,k,branch=ctx['business_id'],ctx['catalogue_id'],ctx['branch_id']; modes=[r[0] for r in c.execute('SELECT kind FROM request_modes WHERE business_id=? AND catalogue_id=? AND enabled=1 ORDER BY kind',(b,k))]; resources=[]
            from .licensing import permitted
            if not permitted(c,b,'commercial_requests'): modes=[]
            modes=[m for m in modes if pcom_allowed(c,b,request_capability(m))]
            # Resource discovery is only for general or physical-context destinations, not product/collection QR codes.
            qrkind=c.execute('SELECT kind FROM qr_destinations WHERE id=?',(key,)).fetchone()[0] if kind=='q' else None
            if qrkind in ('product','collection'): modes=[m for m in modes if m not in BOOKINGS]
            for r in c.execute('SELECT id,branch_id,kind,label FROM booking_resources WHERE business_id=? AND catalogue_id=? ORDER BY label,id LIMIT 100',(b,k)):
                if r['kind'] in modes and (branch is None or r['branch_id']==branch):
                    rule=c.execute('SELECT windows,min_minutes,max_minutes FROM industry_booking_rules WHERE business_id=? AND resource_id=?',(b,r['id'])).fetchone()
                    from .pcom_services import public_rule
                    service=public_rule(c,b,r['id'],s)
                    if service is not None:
                        if service['available']:resources.append(dict(r)|{'label':service['service_name'],'booking_rule':service})
                        continue
                    from .operations import generic_schedule
                    resources.append(dict(r)|({'booking_rule':{'closed_dates':generic_schedule(rule['windows'])[1],'windows':generic_schedule(rule['windows'])[0],'min_minutes':rule['min_minutes'],'max_minutes':rule['max_minutes'],'timezone':generic_schedule(rule['windows'])[2]}} if rule else {}))
            from .shared_capacity import group_for
            for resource in resources:
                group=group_for(c,b,resource['id'])
                resource['max_capacity_units']=group['capacity']//group['weights'][resource['id']] if group else 1
            branches=[dict(r) for r in c.execute('SELECT id,name FROM branches WHERE business_id=? ORDER BY name,id LIMIT 100',(b,)) if branch is None or r['id']==branch]
            rules={r['entry_id']:{'minimum':r['minimum'],'multiple':r['multiple']} for r in c.execute('SELECT entry_id,minimum,multiple FROM industry_quantity_rules WHERE business_id=? AND catalogue_id=?',(b,k))}
            return {'version':s['version'],'modes':modes,'branches':branches,'resources':resources,'entries':[{'id':e['id'],'name':e['name'],'kind':e['kind'],'variants':[v['sku'] for v in (e.get('details') or {}).get('variants',[])], 'quantity_rule':rules.get(e['id'],{'minimum':1,'multiple':1})} for e in s['entries']]}
    def get(self,c,rid):
        r=c.execute('SELECT * FROM commercial_requests WHERE id=?',(rid,)).fetchone(); require(r,'not_found',404); return r
    def view(self,c,r):
        out={k:r[k] for k in ('id','catalogue_id','branch_id','kind','state','revision','created_at','updated_at','resource_id','starts_at','ends_at')}; out['payload']=json.loads(r['payload']); out['offer']=json.loads(r['offer']) if r['offer'] else None; out['payment_taken']=False
        if r['hold_id']:
            h=c.execute('SELECT state,expires_at FROM inventory_reservations WHERE id=?',(r['hold_id'],)).fetchone(); out['hold']={'state':'expired' if h['state']=='held' and h['expires_at']<=now() else h['state'],'expires_at':h['expires_at']}
        out['history']=[dict(x)|{'details':{k:v for k,v in json.loads(x['details']).items() if k!='replacement_key_hash'}} for x in c.execute('SELECT state,details,created_at FROM commercial_request_events WHERE request_id=? ORDER BY seq',(r['id'],))]
        conversion=c.execute('SELECT request_revision,order_id FROM reservation_conversions WHERE business_id=? AND request_id=?',(r['business_id'],r['id'])).fetchone()
        if conversion:out['conversion']={'status':'converted' if conversion['order_id'] else 'authorized' if conversion['request_revision']==r['revision'] else 'revoked','order_id':conversion['order_id']}
        return out
    def event(self,c,r,u,details=None): c.execute('INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) VALUES (?,?,?,?,?,?)',(r['business_id'],r['id'],u,r['state'],dump(details or {}),now()))
    def submit(self,kind,key,d,ip):
        require(set(d)=={'request_token','version','kind','branch_id','details'} and d['kind'] in KINDS and type(d['version']) is int and isinstance(d['details'],dict)); secret=token(d['request_token']); branch=ref(d['branch_id']); mode=d['kind']; x=d['details']; fp=digest(dump([kind,key,{k:v for k,v in d.items() if k!='request_token'}])); Identity(self.path).limit('commercial-request:'+ip,30)
        with write(self.path) as c:
            old=c.execute('SELECT * FROM commercial_requests WHERE request_hash=?',(secret,)).fetchone()
            if old: require(hmac.compare_digest(old['payload_hash'],fp),'idempotency_conflict',409); return self.view(c,old),False
            ctx=context(c,kind,key); b,k=ctx['business_id'],ctx['catalogue_id']; require(ctx['branch_id'] in (None,branch),'branch_locked',409); require(c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(),'not_found',404)
            from .licensing import gate
            gate(c,b,feature="commercial_requests")
            require_capability(c,b,request_capability(mode))
            require(c.execute('SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind=? AND enabled=1',(b,k,mode)).fetchone(),'mode_disabled',409)
            s=snapshot(self.cfg,kind,key); require(s['version']==d['version'],'publication_changed',409); entries={e['id']:e for e in s['entries']}; resource=start=end=None;private_destination=None
            if mode=='product':
                require(set(x)=={'entry_id','variant_sku','quantity'}); e=entries.get(ref(x['entry_id'])); require(e and e['kind']=='product','not_found',404); require(not (e.get('details') or {}).get('production'),'made_to_order_not_reservable',409); sku=x['variant_sku']; require(sku is None or isinstance(sku,str)); vs=(e.get('details') or {}).get('variants',[]); v=next((v for v in vs if v['sku']==sku),None); require((bool(v) if vs else sku is None),'invalid_variant'); payload={'entry_id':e['id'],'name':e['name'],'variant_sku':sku,'options':v['options'] if v else {},'quantity':number(x['quantity'],1,100)}
            elif mode in BOOKINGS:
                require(set(x)-{'mobile_destination','capacity_units'}=={'resource_id','starts_at','ends_at'}); resource=ref(x['resource_id']); t=now(); start=number(x['starts_at'],t+60,t+90*86400); end=number(x['ends_at'],start+60,min(start+7*86400,t+90*86400)); qrkind=c.execute('SELECT kind FROM qr_destinations WHERE id=?',(key,)).fetchone()[0] if kind=='q' else None; require(qrkind not in ('product','collection'),'scope_not_allowed',409)
                r=c.execute('SELECT label FROM booking_resources WHERE business_id=? AND catalogue_id=? AND branch_id=? AND kind=? AND id=?',(b,k,branch,mode,resource)).fetchone(); require(r,'not_found',404); payload={'label':r['label']}
                from .pcom_services import require_published_service,public_rule
                require_published_service(c,b,resource,s)
                service=public_rule(c,b,resource,s)
                if service:payload={'label':service['service_name'],'service_id':service['service_id'],'service_mode':service['mode'],'timezone':service['timezone'],'service_rule_revision':service['revision']}
                if service and service['mode']=='mobile':
                    from .mobile_destinations import validate
                    private_destination=validate(x.get('mobile_destination'))
                else:require('mobile_destination' not in x,'mobile_destination_not_applicable')
                if 'capacity_units' in x:payload['capacity_units']=number(x['capacity_units'],1,20)
            elif mode=='quote' and 'lines' in x:
                from .contracts import request_lines
                require(set(x)=={'lines','requirements'},'invalid_contract')
                payload={'lines':request_lines(entries,x['lines']),'requirements':string(x['requirements'],1000)}
            else:
                require(set(x) in ({'entry_id','quantity','requirements'},{'entry_id','quantity','requirements','variant_sku'})); e=entries.get(ref(x['entry_id'])); require(e,'not_found',404); payload={'entry_id':e['id'],'name':e['name'],'quantity':number(x['quantity'],1,1000000),'requirements':string(x['requirements'],1000)}
                if 'variant_sku' in x:
                    sku=x['variant_sku'];variants=(e.get('details') or {}).get('variants',[]);v=next((v for v in variants if v['sku']==sku),None)
                    require(sku is None or isinstance(sku,str),'invalid_variant');require(bool(v) if variants else sku is None,'invalid_variant')
                    payload.update(variant_sku=sku,options=v['options'] if v else {})
            from .operations import quantity_guard,booking_guard
            if mode in ('product','quote'):
                from .contracts import payload_lines
                quantity_guard(c,b,k,payload_lines(payload))
            else: booking_guard(c,b,resource,start,end,payload.get('capacity_units',1))
            require(c.execute("SELECT COUNT(*) FROM commercial_requests WHERE business_id=? AND state='submitted'",(b,)).fetchone()[0]<500,'inbox_capacity',409)
            rid=uid(); t=now(); c.execute("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?,?,?,?)",(rid,b,k,branch,mode,kind,key,s['version'],secret,fp,dump(payload),t,t,resource,start,end)); r=self.get(c,rid)
            if private_destination:
                from .mobile_destinations import store
                store(c,b,rid,private_destination)
            self.event(c,r,None); return self.view(c,r),True
    def change(self,c,r,u,state,offer=None,hold=None):
        c.execute('UPDATE commercial_requests SET state=?,revision=revision+1,updated_at=?,offer=COALESCE(?,offer),hold_id=COALESCE(?,hold_id) WHERE id=?',(state,now(),dump(offer) if offer else None,hold,r['id'])); new=self.get(c,r['id']); self.event(c,new,u,{'offer':offer} if offer else {}); return self.view(c,new)
    def propose_reschedule(self,c,r,d):
        require(r['kind'] in BOOKINGS and r['state']=='confirmed' and r['starts_at']>now(),'reschedule_unavailable',409)
        require(set(d)=={'action','expected_revision','starts_at','ends_at','replacement_token'})
        t=now();start=number(d['starts_at'],t+60,t+90*86400);end=number(d['ends_at'],start+60,min(start+7*86400,t+90*86400))
        require((start,end)!=(r['starts_at'],r['ends_at']),'unchanged_booking',409)
        key=token(d['replacement_token']);require(key!=r['request_hash'],'new_tracking_key_required',409)
        require(not c.execute('SELECT 1 FROM commercial_requests WHERE request_hash=?',(key,)).fetchone(),'tracking_key_conflict',409)
        c.execute('UPDATE commercial_requests SET revision=revision+1,updated_at=? WHERE id=?',(t,r['id']))
        new=self.get(c,r['id'])
        self.event(c,new,None,{'reschedule_proposed':True,'proposal_revision':new['revision'],'starts_at':start,'ends_at':end,'replacement_key_hash':key})
        return self.view(c,new)
    def approve_reschedule(self,c,r,u):
        t=now();b=r['business_id'];k=r['catalogue_id'];rid=r['id']
        require(r['kind'] in BOOKINGS and r['state']=='confirmed' and r['starts_at']>t,'reschedule_unavailable',409)
        last=c.execute('SELECT details FROM commercial_request_events WHERE request_id=? ORDER BY seq DESC LIMIT 1',(rid,)).fetchone()
        p=json.loads(last[0]) if last else {}
        require(p.get('reschedule_proposed') is True and p.get('proposal_revision')==r['revision'],'reschedule_proposal_required',409)
        start=number(p['starts_at'],t+60,t+90*86400);end=number(p['ends_at'],start+60,min(start+7*86400,t+90*86400));key=p['replacement_key_hash']
        from .licensing import gate
        gate(c,b,feature='commercial_requests');require_capability(c,b,request_capability(r['kind']))
        ctx=context(c,r['destination_kind'],r['destination_id']);require(ctx['business_id']==b and ctx['catalogue_id']==k and ctx['branch_id'] in (None,r['branch_id']),'context_changed',409)
        require(c.execute('SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind=? AND enabled=1',(b,k,r['kind'])).fetchone(),'mode_disabled',409)
        snap=snapshot(self.cfg,r['destination_kind'],r['destination_id']);require(snap['version']==r['publication_version'],'publication_changed',409)
        from .pcom_services import require_published_service,allocate
        from .operations import booking_guard
        require_published_service(c,b,r['resource_id'],snap,json.loads(r['payload']))
        require(not c.execute('SELECT 1 FROM commercial_requests WHERE request_hash=?',(key,)).fetchone(),'tracking_key_conflict',409)
        # Cancel old allocation only within the same transaction as replacement.
        # Any failed conflict check rolls back the original booking's cancellation.
        replacement=uid()
        c.execute("UPDATE commercial_requests SET state='cancelled',revision=revision+1,updated_at=? WHERE id=?",(t,rid))
        self.event(c,self.get(c,rid),u,{'rescheduled_to':replacement})
        booking_guard(c,b,r['resource_id'],start,end,json.loads(r['payload']).get('capacity_units',1))
        require(not c.execute("SELECT 1 FROM commercial_requests WHERE business_id=? AND resource_id=? AND state IN ('confirmed','completed') AND starts_at<? AND ends_at>?",(b,r['resource_id'],end,start)).fetchone(),'booking_conflict',409)
        c.execute("""INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?,?,?,?)""",(replacement,b,k,r['branch_id'],r['kind'],r['destination_kind'],r['destination_id'],r['publication_version'],key,digest('reschedule:'+rid+':'+str(r['revision'])),r['payload'],t,t,r['resource_id'],start,end))
        from .mobile_destinations import confirm,get,store
        confirm(c,r);private=get(c,b,rid)
        if private:store(c,b,replacement,(private['destination'],private['phone']))
        self.event(c,self.get(c,replacement),None,{'rescheduled_from':rid})
        allocate(c,b,replacement,r['resource_id'],start,end,json.loads(r['payload']).get('capacity_units',1))
        self.change(c,self.get(c,replacement),u,'confirmed')
        return self.view(c,self.get(c,rid))
    def merchant(self,u,b,rid=None,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None: c.execute('BEGIN')
            self.auth(c,u,b)
            if not rid: return {'items':[self.view(c,r) for r in c.execute('SELECT * FROM commercial_requests WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100',(b,))]}
            r=self.get(c,rid); require(r['business_id']==b,'not_found',404)
            if d is None: return self.view(c,r)
            require(set(d)<= {'action','expected_revision','offer','ttl_seconds'} and isinstance(d.get('action'),str) and type(d.get('expected_revision')) is int); require(r['revision']==d['expected_revision'],'stale_revision',409); a=d['action']; st=r['state']; mode=r['kind']; t=now()
            require(set(d)==({'action','expected_revision','offer'} if a=='offer' else {'action','expected_revision','ttl_seconds'} if a=='confirm' and mode=='product' else {'action','expected_revision'}))
            if a=='approve_reschedule':return self.approve_reschedule(c,r,u)
            if a=='no_show':
                require(mode in BOOKINGS and st=='confirmed' and t>=r['ends_at'],'no_show_unavailable',409)
                c.execute("UPDATE commercial_requests SET state='cancelled',revision=revision+1,updated_at=? WHERE id=?",(t,rid))
                new=self.get(c,rid);self.event(c,new,u,{'outcome':'no_show','fee_charged':False})
                return self.view(c,new)
            if a=='reject' and st=='submitted': return self.change(c,r,u,'rejected')
            if a in ('confirm','offer'):
                require_capability(c,b,request_capability(mode))
                ctx=context(c,r['destination_kind'],r['destination_id']); require(ctx['business_id']==b and ctx['catalogue_id']==r['catalogue_id'],'catalogue_unavailable',409)
                require(c.execute('SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind=? AND enabled=1',(b,r['catalogue_id'],mode)).fetchone(),'mode_disabled',409)
                snap=snapshot(self.cfg,r['destination_kind'],r['destination_id']);require(snap['version']==r['publication_version'],'publication_changed',409)
                if mode=='appointment':
                    from .pcom_services import require_published_service,rule as service_rule
                    if service_rule(c,b,r['resource_id']):
                        from .licensing import gate
                        gate(c,b,feature='commercial_requests')
                    require_published_service(c,b,r['resource_id'],snap,json.loads(r['payload']))
            if a in ('confirm','offer'):
                from .operations import quantity_guard,booking_guard
                if mode in ('product','quote'):
                    from .contracts import payload_lines
                    quantity_guard(c,b,r['catalogue_id'],payload_lines(json.loads(r['payload'])))
                else: booking_guard(c,b,r['resource_id'],r['starts_at'],r['ends_at'],json.loads(r['payload']).get('capacity_units',1))
            if a=='offer' and mode=='quote' and st in ('submitted','offered'):
                o=d.get('offer'); p=json.loads(r['payload']); require(isinstance(o,dict) and set(o)==({'amount_minor','currency','terms','expires_at','line_amounts_minor'} if 'lines' in p else {'amount_minor','currency','terms','expires_at'})); require(isinstance(o['currency'],str) and o['currency'] in CURRENCIES,'invalid_currency'); offer={'amount_minor':number(o['amount_minor'],1,10**12),'currency':o['currency'],'terms':string(o['terms'],1000),'expires_at':number(o['expires_at'],t+60,t+30*86400)}
                if 'lines' in p:
                    from .contracts import offer_amounts
                    offer['line_amounts_minor']=offer_amounts(p,o)
                return self.change(c,r,u,'offered',offer)
            if a=='confirm' and st=='submitted' and mode in BOOKINGS:
                from .mobile_destinations import confirm
                confirm(c,r)
                require(r['starts_at']>t,'booking_elapsed',409); require(not c.execute("SELECT 1 FROM commercial_requests WHERE business_id=? AND resource_id=? AND state='confirmed' AND starts_at<? AND ends_at>?",(b,r['resource_id'],r['ends_at'],r['starts_at'])).fetchone(),'booking_conflict',409); from .pcom_services import allocate
                allocate(c,b,rid,r['resource_id'],r['starts_at'],r['ends_at'],json.loads(r['payload']).get('capacity_units',1));return self.change(c,r,u,'confirmed')
            if a=='confirm' and st=='submitted' and mode=='product':
                p=json.loads(r['payload']); branch=r['branch_id']; item=c.execute('SELECT * FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=? AND variant_key=?',(b,r['catalogue_id'],p['entry_id'],(p['variant_sku'] or '').casefold())).fetchone(); require(item and item['variant_options']==canonical(p['options']),'tracked_variant_required',409); inv=Inventory(self.path); tz=inv.auth(c,u,b,branch,True); stock=inv.stock(c,b,branch,item['id']); require(is_open(json.loads(stock['schedule']),tz,t),'outside_availability',409); require(p['quantity']<=stock['on_hand']-inv.held(c,b,branch,item['id'],t),'insufficient_stock',409); ttl=number(d.get('ttl_seconds'),60,3600); h=uid(); c.execute("INSERT INTO inventory_reservations VALUES (?,?,?,?,?,?,'held',?,?)",(h,b,branch,item['id'],'commercial:'+rid,p['quantity'],t,t+ttl)); c.execute('UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(b,branch,item['id'])); inv.event(c,u,b,branch,item['id'],'reserve',0,stock['on_hand'],'commercial reservation',h,t); return self.change(c,r,u,'confirmed',hold=h)
            if a=='cancel' and st=='confirmed' and mode=='product':
                h=c.execute('SELECT * FROM inventory_reservations WHERE id=?',(r['hold_id'],)).fetchone(); require(h and h['state']!='consumed','hold_consumed',409); inv=Inventory(self.path); inv.auth(c,u,b,r['branch_id'],True); stock=inv.stock(c,b,r['branch_id'],h['item_id']); inv.expire(c,u,b,r['branch_id'],h['item_id'],t,stock)
                if h['state']=='held' and h['expires_at']>t:
                    c.execute("UPDATE inventory_reservations SET state='released' WHERE id=?",(h['id'],)); c.execute('UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(b,r['branch_id'],h['item_id'])); inv.event(c,u,b,r['branch_id'],h['item_id'],'release',0,stock['on_hand'],'commercial cancellation',h['id'],t)
                return self.change(c,r,u,'cancelled')
            if a=='cancel' and st=='confirmed' and mode in BOOKINGS: return self.change(c,r,u,'cancelled')
            if a=='complete' and st=='confirmed' and mode in BOOKINGS:
                require(t>=r['ends_at'],'booking_not_ended',409); return self.change(c,r,u,'completed')
            raise Fault(409,'transition_not_allowed')
    def guest(self,rid,secret,d=None):
        try: hashed=token(secret)
        except Fault: raise Fault(404,'not_found')
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            r=self.get(c,rid); require(hmac.compare_digest(r['request_hash'],hashed),'not_found',404)
            if d is None:return self.view(c,r)
            require(type(d.get('expected_revision')) is int); require(r['revision']==d['expected_revision'],'stale_revision',409)
            if d.get('action')=='propose_reschedule':return self.propose_reschedule(c,r,d)
            require(set(d)=={'action','expected_revision'})
            if d['action']=='cancel' and r['state'] in ('submitted','offered'): return self.change(c,r,None,'cancelled')
            if d['action']=='accept' and r['state']=='offered' and r['kind']=='quote':
                require_capability(c,r['business_id'],'requests')
                require(json.loads(r['offer'])['expires_at']>now(),'offer_expired',409); return self.change(c,r,None,'accepted')
            raise Fault(409,'transition_not_allowed')

PUBLIC=re.compile(r'/api/v1/public/commerce/(store|q)/('+ID+r')/requests')
GUEST=re.compile(r'/api/v1/public/requests/('+ID+r')')
SETTINGS=re.compile(r'/api/v1/businesses/('+ID+r')/catalogues/('+ID+r')/request-modes')
RESOURCE=re.compile(r'/api/v1/businesses/('+ID+r')/booking-resources')
MERCHANT=re.compile(r'/api/v1/businesses/('+ID+r')/commercial-requests(?:/('+ID+r'))?')
def dispatch(cfg,e,path,method):
    private=re.fullmatch(r'/api/v1/businesses/('+ID+r')/commercial-requests/('+ID+r')/mobile-destination',path)
    if private:
        if method!='GET':return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET')]
        from .mobile_destinations import private as disclose
        a=e.get('HTTP_AUTHORIZATION','')
        try:return '200 OK',disclose(cfg,a[7:] if a.startswith('Bearer ') else '',*private.groups()),[]
        except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict'}[ex.status],{'error':ex.code},[]
    p,g,s,r,m=[pattern.fullmatch(path) for pattern in (PUBLIC,GUEST,SETTINGS,RESOURCE,MERCHANT)]
    if not any((p,g,s,r,m)):return None
    allowed=('GET','PUT') if s else ('GET',) if m and not m[2] else ('GET','POST')
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    svc=Requests(cfg); auth=e.get('HTTP_AUTHORIZATION',''); bearer=auth[7:] if auth.startswith('Bearer ') else ''; status='200 OK'
    try:
        d=body(e) if method in ('POST','PUT') else None
        if p:
            if method=='GET':data=svc.discover(*p.groups())
            else:
                data,new=svc.submit(*p.groups(),d,e.get('REMOTE_ADDR','unknown'));status='201 Created' if new else status
        elif g:data=svc.guest(g[1],bearer,d)
        else:
            u=Identity(cfg.database).authenticate(bearer)['id']
            if s:data=svc.settings(u,*s.groups(),d)
            elif r:data=svc.resources(u,r[1],d);status='201 Created' if d is not None else status
            else:data=svc.merchant(u,*m.groups(),d)
        return status,data,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
