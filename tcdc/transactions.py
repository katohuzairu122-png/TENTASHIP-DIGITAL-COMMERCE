"""PC-04 local transaction controls. No payment execution, provider settlement or shipping."""
from .pcom import require_capability
import json,re,hmac
from .identity import Identity,Fault,write,uid,now,digest,audit
from .orders import Orders,token,context,enabled,ID
from .requests import Requests,require,number,string,dump
from .commerce import snapshot,quote
from .inventory import Inventory,canonical,is_open,MAX_STOCK
from .finance import Finance
from .catalogue_api import body
from .db import connect
from .licensing import gate

GUEST_ORDER=re.compile(r'/api/v1/public/orders/('+ID+r')/amend')
CANCEL=re.compile(r'/api/v1/businesses/('+ID+r')/orders/('+ID+r')/compensate')
QUOTE_CHECKOUT=re.compile(r'/api/v1/public/requests/('+ID+r')/conversion/checkout')
GUEST_REQUEST=re.compile(r'/api/v1/public/requests/('+ID+r')/conversion')
CONVERT=re.compile(r'/api/v1/businesses/('+ID+r')/commercial-requests/('+ID+r')/convert')
REVOKE_CONSENT=re.compile(r'/api/v1/public/requests/('+ID+r')/conversion/revoke')
COUNTER=re.compile(r'/api/v1/public/requests/('+ID+r')/counteroffer')
RETURN_RESOLVE=re.compile(r'/api/v1/businesses/('+ID+r')/orders/('+ID+r')/return-resolution')
RECONCILE=re.compile(r'/api/v1/businesses/('+ID+r')/orders/('+ID+r')/reconcile')

def guest_auth(r,secret):
    try: hashed=token(secret)
    except Fault: raise Fault(404,'not_found')
    require(hmac.compare_digest(r['request_hash'],hashed),'not_found',404)

def revision(r,d):
    require(type(d.get('expected_revision')) is int,'invalid_revision')
    require(r['revision']==d['expected_revision'],'stale_revision',409)

class Transactions:
    def __init__(self,cfg): self.cfg=cfg; self.path=cfg.database; self.orders=Orders(cfg); self.requests=Requests(cfg); self.inv=Inventory(self.path)
    def amend(self,o,secret,d):
        require(set(d)=={'expected_revision','version','lines'},'invalid_amendment')
        with write(self.path) as c:
            r=self.orders.get(c,o); guest_auth(r,secret); revision(r,d); require(r['state']=='submitted','order_locked',409)
            from .pcom_checkout import checkout_row
            require(not checkout_row(c,r['business_id'],o),'checkout_terms_locked',409)
            require(not c.execute('SELECT 1 FROM reservation_conversions WHERE order_id=?',(o,)).fetchone(),'conversion_terms_locked',409)
            b=r['business_id']; ctx=context(c,r['destination_kind'],r['destination_id']); require(ctx['business_id']==b and ctx['catalogue_id']==r['catalogue_id'] and (ctx['branch_id'] is None or ctx['branch_id']==r['branch_id']),'context_changed',409)
            gate(c,b,feature='orders'); require(enabled(c,b,r['catalogue_id']),'ordering_disabled',409)
            s=snapshot(self.cfg,r['destination_kind'],r['destination_id']); estimate=quote(s,{'version':d['version'],'lines':d['lines']}); require(len(estimate['totals'])==1,'mixed_currency_order',409)
            from .operations import quantity_guard
            quantity_guard(c,b,r['catalogue_id'],estimate['lines'])
            require(estimate['totals'][0]['currency']==json.loads(r['snapshot'])['totals'][0]['currency'],'currency_changed',409)
            t=now(); c.execute('INSERT INTO order_amendments VALUES (?,?,?,?,?,?)',(b,o,r['revision']+1,r['snapshot'],dump(estimate),t)); c.execute('UPDATE commerce_orders SET snapshot=?,publication_version=?,revision=revision+1,updated_at=? WHERE id=?',(dump(estimate),s['version'],t,o)); new=self.orders.get(c,o); self.orders.event(c,new,None,'submitted'); return self.orders.view(c,new)
    def compensate(self,u,b,o,d):
        returned=set(d)=={'expected_revision','reason','expected_fulfilment_revision','returned_to_stock'}
        require(set(d)=={'expected_revision','reason'} or (returned and d['returned_to_stock'] is True and type(d['expected_fulfilment_revision']) is int),'invalid_cancellation'); reason=string(d['reason'],160)
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner','manager')); r=self.orders.get(c,o); require(r['business_id']==b,'not_found',404); revision(r,d)
            if returned:
                Identity.membership(c,b,u,('owner',))
                from .pcom_checkout import checkout_row
                checkout=checkout_row(c,b,o)
                f=c.execute('SELECT state,revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone()
                require(r['state']=='ready' and checkout and checkout['mode']=='delivery' and f and f['state']=='ready','returned_delivery_required',409)
                require(f['revision']==d['expected_fulfilment_revision'],'stale_fulfilment_revision',409)
                require(c.execute('SELECT 1 FROM pcom_delivery_failures WHERE business_id=? AND order_id=? AND revision=?',(b,o,f['revision'])).fetchone(),'returned_delivery_required',409)
            else:require(r['state']=='accepted','cancellation_requires_unstarted_order',409)
            require(not c.execute('SELECT 1 FROM order_finance_events WHERE business_id=? AND order_id=?',(b,o)).fetchone(),'financial_activity_present',409)
            a=c.execute('SELECT allocations FROM order_allocation_receipts WHERE business_id=? AND order_id=?',(b,o)).fetchone(); require(a,'allocation_evidence_missing',409)
            for x in json.loads(a['allocations']):
                branch,i,n=x['branch_id'],x['item_id'],x['quantity']; self.inv.auth(c,u,b,branch,True); stock=self.inv.stock(c,b,branch,i)
                require(not c.execute("SELECT 1 FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? AND seq>? AND action='reconcile'",(b,branch,i,x['event_seq'])).fetchone(),'stock_recount_requires_manual_review',409)
                require(stock['on_hand']+n<=MAX_STOCK,'stock_limit',409)
                c.execute('UPDATE inventory_stock SET on_hand=on_hand+?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(n,b,branch,i)); self.inv.event(c,u,b,branch,i,'order_cancel',n,stock['on_hand']+n,'order '+o+' '+reason)
            audit(c,b,u,'orders.returned_delivery_compensate' if returned else 'orders.compensate',o); return self.orders.view(c,self.orders.change(c,r,u,'cancelled',r['branch_id']))
    def quote_conversion_estimate(self,c,r,*,checkout=False):
        require(r['kind']=='quote' and r['state']=='accepted','quote_not_accepted',409)
        b,k=r['business_id'],r['catalogue_id'];gate(c,b,feature='orders');gate(c,b,feature='commercial_requests')
        require_capability(c,b,'orders');require_capability(c,b,'requests');require(enabled(c,b,k),'ordering_disabled',409)
        from .pcom_checkout import requires_checkout
        require(requires_checkout(c,b,k)==checkout,'explicit_checkout_required' if not checkout else 'checkout_not_required',409)
        require(c.execute("SELECT 1 FROM request_modes WHERE business_id=? AND catalogue_id=? AND kind='quote' AND enabled=1",(b,k)).fetchone(),'mode_disabled',409)
        offer=json.loads(r['offer']);require(offer['expires_at']>now(),'offer_expired',409)
        ctx=context(c,r['destination_kind'],r['destination_id']);require(ctx['business_id']==b and ctx['catalogue_id']==k and ctx['branch_id'] in (None,r['branch_id']),'context_changed',409)
        s=snapshot(self.cfg,r['destination_kind'],r['destination_id']);require(s['version']==r['publication_version'],'publication_changed',409)
        from .contracts import estimate
        return estimate(c,r,s,json.loads(r['payload']),offer),s
    def conversion_estimate(self,c,r):
        require(r['kind']=='product' and r['state']=='confirmed','reservation_not_confirmed',409); b=r['business_id']; k=r['catalogue_id']; branch=r['branch_id']; gate(c,b,feature='orders'); gate(c,b,feature='commercial_requests'); require_capability(c,b,'requests'); require(enabled(c,b,k),'ordering_disabled',409)
        from .pcom_checkout import requires_checkout
        require(not requires_checkout(c,b,k),'explicit_checkout_required',409)
        h=c.execute('SELECT * FROM inventory_reservations WHERE id=? AND business_id=? AND branch_id=?',(r['hold_id'],b,branch)).fetchone(); require(h and h['state']=='held' and h['expires_at']>now(),'hold_unavailable',409)
        ctx=context(c,r['destination_kind'],r['destination_id']); require(ctx['business_id']==b and ctx['catalogue_id']==k and (ctx['branch_id'] is None or ctx['branch_id']==branch),'context_changed',409)
        p=json.loads(r['payload']); s=snapshot(self.cfg,r['destination_kind'],r['destination_id']); require(s['version']==r['publication_version'],'publication_changed',409)
        est=quote(s,{'version':s['version'],'lines':[{k:p[k] for k in ('entry_id','variant_sku','quantity')}]}); require(len(est['totals'])==1 and est['lines'][0]['options']==p['options'] and h['quantity']==p['quantity'],'reservation_changed',409)
        from .operations import quantity_guard
        quantity_guard(c,b,k,est['lines'])
        item=c.execute('SELECT * FROM inventory_items WHERE business_id=? AND id=?',(b,h['item_id'])).fetchone(); require(item and item['catalogue_id']==k and item['entry_id']==p['entry_id'] and item['variant_key']==(p['variant_sku'] or '').casefold() and item['variant_options']==canonical(p['options']),'reservation_changed',409)
        return est,h,s
    def authorize(self,rid,secret,d=None):
        with write(self.path) as c:
            r=self.requests.get(c,rid); guest_auth(r,secret); old=c.execute('SELECT * FROM reservation_conversions WHERE request_id=?',(rid,)).fetchone()
            if old and old['order_id']: return {'status':'converted','order_id':old['order_id'],'estimate':json.loads(old['estimate'])}
            if old and r['state'] in ('confirmed','accepted') and old['request_revision']!=r['revision']:
                require(d is None,'consent_revoked',409)
                return {'status':'revoked','request_revision':r['revision'],'hold_released':False}
            if r['kind']=='quote':
                est,s=self.quote_conversion_estimate(c,r);expires=json.loads(r['offer'])['expires_at']
            else:
                est,h,s=self.conversion_estimate(c,r);expires=h['expires_at']
            total=est['totals'][0]
            if d is not None:
                require(set(d)=={'expected_revision','amount_minor','currency'},'invalid_consent'); revision(r,d); require(type(d['amount_minor']) is int and d['amount_minor']==total['amount_minor'] and d['currency']==total['currency'],'price_changed',409)
                if not old: c.execute('INSERT INTO reservation_conversions VALUES (?,?,?,?,NULL,?)',(r['business_id'],rid,r['revision'],dump(est),now())); self.requests.event(c,r,None,{'conversion_authorized':True,'total':total})
                else: require(old['request_revision']==r['revision'] and old['estimate']==dump(est),'consent_stale',409)
            return {'status':'authorized' if d is not None or old else 'preview','request_revision':r['revision'],'estimate':est,'hold_expires_at':expires if r['kind']=='product' else None,'offer_expires_at':expires if r['kind']=='quote' else None}
    def revoke_consent(self,rid,secret,d):
        require(set(d)=={'expected_revision'},'invalid_consent_revocation')
        with write(self.path) as c:
            r=self.requests.get(c,rid);guest_auth(r,secret);revision(r,d)
            require((r['kind']=='product' and r['state']=='confirmed') or (r['kind']=='quote' and r['state']=='accepted'),'consent_not_revocable',409)
            a=c.execute('SELECT request_revision,order_id FROM reservation_conversions WHERE business_id=? AND request_id=?',(r['business_id'],rid)).fetchone()
            require(a and not a['order_id'],'consent_not_revocable',409)
            require(a['request_revision']==r['revision'],'consent_revoked',409)
            # Preserve the immutable original consent. A new revision permanently fences it.
            c.execute('UPDATE commercial_requests SET revision=revision+1,updated_at=? WHERE id=?',(now(),rid))
            new=self.requests.get(c,rid);self.requests.event(c,new,None,{'conversion_consent_revoked':True,'consent_revision':a['request_revision']})
            return {'status':'revoked','request_revision':new['revision'],'hold_released':False}
    def convert(self,u,b,rid,d):
        require(set(d)=={'expected_revision'},'invalid_conversion')
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner','manager')); r=self.requests.get(c,rid); require(r['business_id']==b,'not_found',404)
            a=c.execute('SELECT * FROM reservation_conversions WHERE request_id=? AND business_id=?',(rid,b)).fetchone(); require(a,'guest_consent_required',409)
            if a['order_id']: return self.orders.view(c,self.orders.get(c,a['order_id']))
            from .pcom_checkout import requires_checkout
            require(not requires_checkout(c,b,r['catalogue_id']),'explicit_checkout_required',409)
            revision(r,d); require(a['request_revision']==r['revision'],'consent_revoked',409)
            if r['kind']=='quote':return self.convert_quote(c,u,r,a)
            est,h,s=self.conversion_estimate(c,r); require(a['estimate']==dump(est),'consent_stale',409)
            require(not c.execute('SELECT 1 FROM commerce_orders WHERE request_hash=?',(r['request_hash'],)).fetchone(),'tracking_key_conflict',409)
            branch,i,n=r['branch_id'],h['item_id'],h['quantity']; t=now(); tz=self.inv.auth(c,u,b,branch,True); stock=self.inv.stock(c,b,branch,i); require(is_open(json.loads(stock['schedule']),tz,t),'outside_availability',409); require(stock['on_hand']>=self.inv.held(c,b,branch,i,t),'insufficient_stock',409)
            o=uid(); c.execute("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)",(o,b,r['catalogue_id'],branch,r['destination_kind'],r['destination_id'],s['version'],r['request_hash'],digest('conversion:'+rid),dump(est),s.get('qr_context',''),t,t)); order=self.orders.get(c,o); self.orders.event(c,order,None,'submitted')
            c.execute("UPDATE inventory_reservations SET state='consumed' WHERE id=?",(h['id'],)); c.execute('UPDATE inventory_stock SET on_hand=on_hand-?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(n,b,branch,i)); seq=self.inv.event(c,u,b,branch,i,'consume',-n,stock['on_hand']-n,'order '+o,h['id'],t); c.execute('INSERT INTO order_allocation_receipts VALUES (?,?,?,?)',(b,o,dump([{'branch_id':branch,'item_id':i,'quantity':n,'event_seq':seq}]),t)); c.execute('UPDATE reservation_conversions SET order_id=? WHERE request_id=?',(o,rid)); self.requests.change(c,r,u,'completed'); audit(c,b,u,'reservation.convert',rid); return self.orders.view(c,self.orders.change(c,order,u,'accepted',branch))
    def convert_quote(self,c,u,r,a):
        est,s=self.quote_conversion_estimate(c,r);require(a['estimate']==dump(est),'consent_stale',409)
        b,k,rid=r['business_id'],r['catalogue_id'],r['id']
        require(not c.execute('SELECT 1 FROM commerce_orders WHERE request_hash=?',(r['request_hash'],)).fetchone(),'tracking_key_conflict',409)
        require(c.execute("SELECT COUNT(*) FROM commerce_orders WHERE business_id=? AND state='submitted'",(b,)).fetchone()[0]<500,'inbox_capacity',409)
        o=uid();t=now()
        c.execute("""INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)""",(o,b,k,r['branch_id'],r['destination_kind'],r['destination_id'],s['version'],r['request_hash'],digest('quote-conversion:'+rid),dump(est),s.get('qr_context',''),t,t))
        order=self.orders.get(c,o);self.orders.event(c,order,None,'submitted')
        c.execute('UPDATE reservation_conversions SET order_id=? WHERE request_id=?',(o,rid))
        self.requests.change(c,r,u,'completed');audit(c,b,u,'quotation.convert',rid)
        return self.orders.view(c,order)
    def quote_checkout(self,rid,secret,d):
        # Merchant already issued the accepted offer. Guest separately accepts
        # current fulfilment/payment terms and submits the order; merchant must
        # still accept the submitted order before any stock is allocated.
        from .pcom_checkout import checkout_terms,clean,progress,view,verify_consent
        require(isinstance(d,dict),'invalid_checkout')
        preview=set(d)-{'zone_code'}=={'mode'}
        require(preview or set(d)-{'zone_code'}=={'mode','expected_revision','consent','customer_name','customer_phone','delivery_destination'},'invalid_checkout')
        with write(self.path) as c:
            r=self.requests.get(c,rid);guest_auth(r,secret);b=r['business_id']
            old=c.execute('SELECT * FROM reservation_conversions WHERE business_id=? AND request_id=?',(b,rid)).fetchone()
            fp=digest(dump(['quote-checkout',rid,d])) if not preview else None
            if old:
                require(old['order_id'],'conversion_consent_already_recorded',409)
                order=self.orders.get(c,old['order_id'])
                from .pcom_checkout import checkout_row
                require(checkout_row(c,b,order['id']),'conversion_already_completed',409)
                if not preview:require(hmac.compare_digest(order['payload_hash'],fp),'idempotency_conflict',409)
                return self.orders.view(c,order)|{'status':'converted','checkout':view(c,order)}
            require_capability(c,b,'publication')
            est,s=self.quote_conversion_estimate(c,r,checkout=True)
            require(r['destination_kind']=='store' and not any(l.get('service_contract') for l in est['lines']),'product_checkout_only',409)
            terms=checkout_terms(c,b,d['mode'],est,d.get('zone_code'))
            if preview:return {'status':'preview','request_revision':r['revision'],'offer_expires_at':json.loads(r['offer'])['expires_at'],'estimate':est,'checkout':terms}
            revision(r,d)
            consent=d['consent'];require(isinstance(consent,dict) and set(consent)-{'zone_code'}=={'settings_revision','payment_method','currency','amount_minor','accepted'} and consent['accepted'] is True and type(consent['amount_minor']) is int and type(consent['settings_revision']) is int,'explicit_consent_required')
            verify_consent(consent,terms)
            name=clean(d['customer_name'],100,'invalid_customer_name');phone=clean(d['customer_phone'],20,'invalid_customer_phone')
            require(re.fullmatch(r'\+[1-9][0-9]{7,14}',phone),'invalid_customer_phone')
            mode=terms['mode'];address=clean(d['delivery_destination'],240,'invalid_delivery_destination',mode=='collection')
            require((mode=='collection' and not address) or (mode=='delivery' and bool(address)),'invalid_delivery_destination')
            require(not c.execute('SELECT 1 FROM commerce_orders WHERE request_hash=?',(r['request_hash'],)).fetchone(),'tracking_key_conflict',409)
            require(c.execute("SELECT COUNT(*) FROM commerce_orders WHERE business_id=? AND state='submitted'",(b,)).fetchone()[0]<500,'inbox_capacity',409)
            o=uid();t=now()
            c.execute("""INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)""",(o,b,r['catalogue_id'],r['branch_id'],r['destination_kind'],r['destination_id'],s['version'],r['request_hash'],fp,dump(est),'Accepted quotation checkout',t,t))
            c.execute('INSERT INTO pcom_checkout_orders VALUES (?,?,?,?,?,?,?,?,?,?,?)',(b,o,terms['settings_revision'],mode,terms['payment_method'],terms['currency'],terms['amount_minor'],name,phone,address,t))
            from .delivery_zones import record
            record(c,b,o,terms)
            c.execute('INSERT INTO order_fulfilment VALUES (?,?,?,?,?)',(b,o,mode,1,t));progress(c,b,o,'pending',None)
            c.execute('INSERT INTO reservation_conversions VALUES (?,?,?,?,?,?)',(b,rid,r['revision'],dump(est),o,t))
            order=self.orders.get(c,o);self.orders.event(c,order,None,'submitted')
            self.requests.event(c,r,None,{'conversion_authorized':True,'total':est['totals'][0],'checkout':terms})
            self.requests.change(c,r,None,'completed')
            return self.orders.view(c,order)|{'status':'converted','checkout':view(c,order)}
    def counter(self,rid,secret,d):
        require(set(d)=={'expected_revision','amount_minor','currency','terms'},'invalid_counteroffer')
        with write(self.path) as c:
            r=self.requests.get(c,rid); guest_auth(r,secret); revision(r,d); require_capability(c,r['business_id'],'requests'); require(r['kind']=='quote' and r['state']=='offered','transition_not_allowed',409); old=json.loads(r['offer']); require(old['expires_at']>now(),'offer_expired',409); require(d['currency']==old['currency'],'currency_changed',409); counter={'amount_minor':number(d['amount_minor'],1,10**12),'currency':d['currency'],'terms':string(d['terms'],1000)}
            c.execute("UPDATE commercial_requests SET state='submitted',offer=NULL,revision=revision+1,updated_at=? WHERE id=?",(now(),rid)); r=self.requests.get(c,rid); self.requests.event(c,r,None,{'counteroffer':counter}); return self.requests.view(c,r)
    def reconcile(self,u,b,o,d):
        require(set(d)=={'currency','external_received_minor','external_refunded_minor'},'invalid_reconciliation'); received=number(d['external_received_minor'],0,10**14); refunded=number(d['external_refunded_minor'],0,received)
        with connect(self.path) as c:
            c.execute('BEGIN'); Identity.membership(c,b,u,('owner','manager')); r=self.orders.get(c,o); require(r['business_id']==b,'not_found',404); v=Finance(self.cfg).view(c,r); require(d['currency']==v['currency'],'invalid_currency')
            dr=received-v['declared_received_minor']; df=refunded-v['declared_refunded_minor']; return {'order_id':o,'currency':v['currency'],'receipt_difference_minor':dr,'refund_difference_minor':df,'matches_declarations':dr==df==0,'provider_verified':False,'source':'merchant_supplied_external_totals','money_moved':False}

def dispatch(cfg,e,path,method):
    matches=[(p,p.fullmatch(path)) for p in (GUEST_ORDER,CANCEL,GUEST_REQUEST,QUOTE_CHECKOUT,REVOKE_CONSENT,CONVERT,COUNTER,RECONCILE,RETURN_RESOLVE)]; match=next(((p,m) for p,m in matches if m),None)
    if not match:return None
    p,m=match; allowed=('GET','POST') if p in (GUEST_REQUEST,RETURN_RESOLVE) else ('POST',)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    svc=Transactions(cfg); auth=e.get('HTTP_AUTHORIZATION',''); bearer=auth[7:] if auth.startswith('Bearer ') else ''
    try:
        d=body(e) if method=='POST' else None
        if p==GUEST_ORDER:v=svc.amend(m[1],bearer,d)
        elif p==GUEST_REQUEST:v=svc.authorize(m[1],bearer,d)
        elif p==QUOTE_CHECKOUT:
            Identity(cfg.database).limit('quote-checkout:'+e.get('REMOTE_ADDR','unknown'),30);v=svc.quote_checkout(m[1],bearer,d)
        elif p==RETURN_RESOLVE:
            from .return_resolution import resolve,preview
            v=preview(cfg,bearer,*m.groups()) if method=='GET' else resolve(cfg,bearer,*m.groups(),d)
        elif p==REVOKE_CONSENT:v=svc.revoke_consent(m[1],bearer,d)
        elif p==COUNTER:v=svc.counter(m[1],bearer,d)
        else:
            u=Identity(cfg.database).authenticate(bearer)['id']; fn={CANCEL:svc.compensate,CONVERT:svc.convert,RECONCILE:svc.reconcile}[p]; v=fn(u,*m.groups(),d)
        return '200 OK',v,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
