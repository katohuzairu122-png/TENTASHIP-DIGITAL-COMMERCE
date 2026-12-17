"""B05: synthetic guest checkout; no provider calls, tax computation or money custody."""
import hmac,json,re
from .db import connect,table_exists
from .products import CURRENCIES
from .identity import Identity,Fault,write,uid,now,digest,audit
from .identity_security import session
from .orders import Orders,token,enabled,ID
from .pcom_storefront import published
from .commerce import quote,render
from .licensing import gate
from .operations import quantity_guard
from .http_json import read_json

SETTINGS=re.compile(r'/api/v1/businesses/('+ID+r')/pcom/checkout')
MERCHANT=re.compile(r'/api/v1/businesses/('+ID+r')/orders/('+ID+r')/pcom-checkout')
PUBLIC=re.compile(r'/api/v1/public/pcom/storefront/('+ID+r')/(quote|orders|recover)')
TRACK=re.compile(r'/api/v1/public/orders/('+ID+r')/pcom-checkout')
PAGE=re.compile(r'/shop/('+ID+r')/checkout')
MODES={'collection':'cash_on_collection','delivery':'cash_on_delivery'}

def need(test,code,status=400):
    if not test:raise Fault(status,code)

def checkout_row(c,b,o):
    return c.execute('SELECT * FROM pcom_checkout_orders WHERE business_id=? AND order_id=?',(b,o)).fetchone()

def requires_checkout(c,b,k):
    return bool(c.execute('SELECT 1 FROM pcom_storefronts WHERE business_id=? AND catalogue_id=?',(b,k)).fetchone())

def settings(c,b):
    r=c.execute('SELECT * FROM pcom_checkout_settings WHERE business_id=?',(b,)).fetchone()
    fee=c.execute('SELECT currency,amount_minor FROM pcom_delivery_fee_rules WHERE business_id=? ORDER BY revision DESC LIMIT 1',(b,)).fetchone() if table_exists(c,'pcom_delivery_fee_rules') else None
    from .delivery_zones import revision_at
    zones=revision_at(c,b,r['revision']) if r else None
    return {'delivery_zones':json.loads(zones['zones']) if zones else [],'delivery_currency':fee['currency'] if fee else None,'revision':r['revision'] if r else 0,'collection':bool(r and r['collection']),'delivery':bool(r and r['delivery']),'delivery_fee_minor':fee['amount_minor'] if fee else 0,'live_payment_enabled':False,'mobile_money_enabled':False,'scope':'synthetic_local_only'}

def checked_quote(c,b,d):
    need(set(d) in ({'version','lines','mode'},{'version','lines','mode','zone_code'}),'invalid_checkout_quote')
    mode=d['mode'];need(isinstance(mode,str) and mode in MODES,'invalid_fulfilment')
    s=published(c,b);k=s['id'];gate(c,b,feature='orders');need(enabled(c,b,k),'ordering_disabled',409)
    need(settings(c,b)[mode],'checkout_mode_disabled',409)
    estimate=quote(s,{k:d[k] for k in ('version','lines')});quantity_guard(c,b,k,estimate['lines'])
    kinds={e['id']:e['kind'] for e in s['entries']};need(all(kinds[l['entry_id']]=='product' for l in estimate['lines']),'product_checkout_only',409)
    need(len(estimate['totals'])==1,'mixed_currency_order',409)
    return s,estimate,checkout_terms(c,b,mode,estimate,d.get('zone_code'))

def checkout_terms(c,b,mode,estimate,zone_code=None):
    need(isinstance(mode,str) and mode in MODES,'invalid_fulfilment')
    cfg=settings(c,b);need(cfg[mode],'checkout_mode_disabled',409)
    total=estimate['totals'][0];fee=cfg['delivery_fee_minor'] if mode=='delivery' else 0
    from .delivery_zones import selected
    z=selected(c,b,cfg['revision'],mode,zone_code)
    if z:fee=z['amount_minor']
    need((z['currency']==total['currency'] if z else not fee or cfg['delivery_currency']==total['currency']),'delivery_currency_mismatch',409)
    need(total['amount_minor']+fee<=10**14,'checkout_amount_limit',409)
    return {'settings_revision':cfg['revision'],'mode':mode,'payment_method':MODES[mode],'currency':total['currency'],'amount_minor':total['amount_minor']+fee,'merchandise_subtotal_minor':total['amount_minor'],'delivery_fee_minor':fee,'tax_calculated':False,'live_payment_enabled':False}|({'delivery_zone':z} if z else {})

def verify_consent(consent,terms):
    need(all(consent[k]==terms[k] for k in ('settings_revision','payment_method','currency','amount_minor')),'checkout_terms_changed',409)
    need(consent.get('zone_code')==(terms.get('delivery_zone') or {}).get('code'),'checkout_terms_changed',409)

def progress(c,b,o,state,actor):
    r=c.execute('SELECT revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone();rev=r[0]+1 if r else 1;t=now()
    c.execute('INSERT INTO pcom_fulfilment_progress VALUES (?,?,?,?,?) ON CONFLICT(business_id,order_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,updated_at=excluded.updated_at',(b,o,state,rev,t))
    c.execute('INSERT INTO pcom_fulfilment_events VALUES (?,?,?,?,?,?,?)',(uid(),b,o,rev,state,actor,t))

def on_order_change(c,r,u,state):
    b,o=r['business_id'],r['id'];x=checkout_row(c,b,o)
    if not x:return
    f=c.execute('SELECT state FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone()[0]
    if state=='fulfilled':need(f=='completed','fulfilment_not_completed',409)
    if state in ('cancelled','rejected'):progress(c,b,o,'cancelled',u)

def view(c,r,private=False):
    b,o=r['business_id'],r['id'];x=checkout_row(c,b,o);need(x,'not_found',404)
    f=c.execute('SELECT state,revision,updated_at FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone()
    received,refunded=c.execute("SELECT COALESCE(SUM(CASE WHEN event_kind='offline_receipt' THEN amount_minor ELSE 0 END),0),COALESCE(SUM(CASE WHEN event_kind='offline_refund' THEN amount_minor ELSE 0 END),0) FROM order_finance_events WHERE business_id=? AND order_id=?",(b,o)).fetchone()
    v={k:x[k] for k in ('mode','payment_method','currency','amount_minor','consent_at','settings_revision')}
    subtotal=json.loads(r['snapshot'])['totals'][0]['amount_minor'];fee=x['amount_minor']-subtotal
    need(0<=fee and (x['mode']=='delivery' or fee==0),'checkout_integrity_failure',503)
    failures=[dict(a) for a in c.execute('SELECT revision,reason_code,created_at FROM pcom_delivery_failures WHERE business_id=? AND order_id=? ORDER BY revision DESC LIMIT 100',(b,o))] if table_exists(c,'pcom_delivery_failures') else []
    v.update(merchandise_subtotal_minor=subtotal,delivery_attempt_failures=failures if private else [{'revision':a['revision'],'created_at':a['created_at']} for a in failures],order_id=o,order_state=r['state'],order_revision=r['revision'],fulfilment=dict(f),payment_status='unrecorded' if not received else 'refunded_declared' if refunded==received else 'partially_refunded_declared' if refunded else 'received_declared' if received==x['amount_minor'] else 'partial_receipt_declared',declared_received_minor=received,declared_refunded_minor=refunded,provider_verified=False,live_payment_enabled=False,delivery_fee_minor=fee,tax_calculated=False)
    from .delivery_zones import agreement
    z=agreement(c,b,o)
    if z:v['delivery_zone']=z
    if private:v.update({k:x[k] for k in ('customer_name','customer_phone','delivery_destination')})
    return v

def clean(v,maxlen,code,allow_empty=False):
    need(isinstance(v,str) and len(v)<=maxlen and (allow_empty or bool(v.strip())) and all(ord(ch)>=32 and ord(ch)!=127 and not 0xD800<=ord(ch)<=0xDFFF for ch in v),code)
    return v.strip()

class Checkout:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database;self.orders=Orders(cfg)
    def configure(self,t,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            u=session(c,t)['id'];Identity.membership(c,b,u,('owner',) if d is not None else ('owner','manager'))
            need(c.execute('SELECT 1 FROM pcom_storefronts WHERE business_id=?',(b,)).fetchone(),'storefront_not_configured',404)
            old=settings(c,b)
            if d is not None:
                need(set(d)-{'delivery_zones'} in ({'collection','delivery','expected_revision'},{'collection','delivery','expected_revision','delivery_fee_minor','delivery_currency'}) and all(type(d[k]) is bool for k in ('collection','delivery')) and type(d['expected_revision']) is int,'invalid_checkout_settings')
                need(d['expected_revision']==old['revision'],'stale_revision',409)
                if d['collection'] or d['delivery']:gate(c,b,feature='orders')
                if 'delivery_fee_minor' in d:
                    fee=d['delivery_fee_minor'];currency=d['delivery_currency']
                    need(type(fee) is int and 0<=fee<=10**12 and ((fee==0 and currency is None) or (fee>0 and isinstance(currency,str) and currency in CURRENCIES)),'invalid_delivery_fee')
                    c.execute('INSERT INTO pcom_delivery_fee_rules VALUES (?,?,?,?,?)',(b,old['revision']+1,currency,fee,now()))
                if 'delivery_zones' in d:
                    from .delivery_zones import normalize
                    zones=normalize(d['delivery_zones'])
                    c.execute('INSERT INTO delivery_zone_revisions VALUES (?,?,?,?,?)',(b,old['revision']+1,json.dumps(zones),u,now()))
                c.execute('INSERT INTO pcom_checkout_settings VALUES (?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET revision=excluded.revision,collection=excluded.collection,delivery=excluded.delivery,updated_at=excluded.updated_at',(b,old['revision']+1,int(d['collection']),int(d['delivery']),now()));audit(c,b,u,'pcom.checkout.configure',b)
            return settings(c,b)
    def quote(self,b,d,ip):
        Identity(self.path).limit('checkout-quote:'+ip,90)
        with connect(self.path) as c:
            c.execute('BEGIN');_,est,terms=checked_quote(c,b,d);return est|{'checkout':terms}
    def submit(self,b,d,ip):
        need(set(d)-{'zone_code'}=={'version','lines','mode','request_token','consent','customer_name','customer_phone','delivery_destination'},'invalid_checkout')
        secret=token(d['request_token']);mode=d['mode'];need(isinstance(mode,str) and mode in MODES,'invalid_fulfilment')
        name=clean(d['customer_name'],100,'invalid_customer_name');phone=clean(d['customer_phone'],20,'invalid_customer_phone');need(re.fullmatch(r'\+[1-9][0-9]{7,14}',phone),'invalid_customer_phone')
        address=clean(d['delivery_destination'],240,'invalid_delivery_destination',mode=='collection');need((mode=='collection' and not address) or (mode=='delivery' and bool(address)),'invalid_delivery_destination')
        consent=d['consent'];need(isinstance(consent,dict) and set(consent)-{'zone_code'}=={'settings_revision','payment_method','currency','amount_minor','accepted'} and consent['accepted'] is True and type(consent['amount_minor']) is int and type(consent['settings_revision']) is int,'explicit_consent_required')
        fp=digest(json.dumps(['pcom_checkout',b,{k:v for k,v in d.items() if k!='request_token'}],sort_keys=True,separators=(',',':')))
        Identity(self.path).limit('order-submit:'+ip,30)
        with write(self.path) as c:
            old=c.execute('SELECT * FROM commerce_orders WHERE request_hash=?',(secret,)).fetchone()
            if old:
                need(hmac.compare_digest(old['payload_hash'],fp),'idempotency_conflict',409);return self.orders.view(c,old)|{'checkout':view(c,old)},False
            s,est,terms=checked_quote(c,b,{k:d[k] for k in ('version','lines','mode','zone_code') if k in d})
            verify_consent(consent,terms)
            need(c.execute("SELECT COUNT(*) FROM commerce_orders WHERE business_id=? AND state='submitted'",(b,)).fetchone()[0]<500,'inbox_capacity',409)
            k=s['id'];o=uid();t=now()
            c.execute("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,NULL,'store',?,?,?,?,?,?,'submitted',?,?)",(o,b,k,k,s['version'],secret,fp,json.dumps(est),'Personal storefront checkout',t,t))
            c.execute('INSERT INTO pcom_checkout_orders VALUES (?,?,?,?,?,?,?,?,?,?,?)',(b,o,terms['settings_revision'],mode,terms['payment_method'],terms['currency'],terms['amount_minor'],name,phone,address,t))
            from .delivery_zones import record
            record(c,b,o,terms)
            c.execute('INSERT INTO order_fulfilment VALUES (?,?,?,?,?)',(b,o,mode,1,t));progress(c,b,o,'pending',None)
            r=self.orders.get(c,o);self.orders.event(c,r,None,'submitted');return self.orders.view(c,r)|{'checkout':view(c,r)},True
    def recover(self,b,t,ip):
        Identity(self.path).limit('checkout-recover:'+ip,60)
        try:hashed=token(t)
        except Fault:raise Fault(404,'not_found')
        with connect(self.path) as c:
            c.execute('BEGIN');r=c.execute('SELECT * FROM commerce_orders WHERE business_id=? AND request_hash=?',(b,hashed)).fetchone();need(r,'not_found',404);return self.orders.view(c,r)|{'checkout':view(c,r)}
    def guest(self,o,t):
        try:hashed=token(t)
        except Fault:raise Fault(404,'not_found')
        with connect(self.path) as c:
            c.execute('BEGIN');r=self.orders.get(c,o);need(hmac.compare_digest(r['request_hash'],hashed),'not_found',404);return view(c,r)
    def merchant(self,t,b,o,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            u=session(c,t)['id'];Identity.membership(c,b,u,('owner','manager'));r=self.orders.get(c,o);need(r['business_id']==b,'not_found',404);v=view(c,r,True)
            if d is not None:
                need(set(d) in ({'state','expected_revision'},{'state','expected_revision','reason_code'},{'state','expected_revision','zone_destination_verified'}) and isinstance(d['state'],str) and type(d['expected_revision']) is int,'invalid_fulfilment_transition')
                f=v['fulfilment'];need(f['revision']==d['expected_revision'],'stale_revision',409);need(r['state']=='ready','order_not_ready',409)
                if d['state']=='delivery_failed':
                    need(v['mode']=='delivery' and f['state']=='dispatched','fulfilment_transition_not_allowed',409)
                    reason=d.get('reason_code');need(isinstance(reason,str) and reason in ('recipient_unavailable','address_unreachable','transport_issue','other'),'invalid_delivery_failure_reason')
                    rev=f['revision']+1;t=now()
                    c.execute('INSERT INTO pcom_delivery_failures VALUES (?,?,?,?,?,?)',(b,o,rev,reason,u,t))
                    progress(c,b,o,'ready',u)
                    c.execute('INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)',(uid(),'delivery-failed:'+o+':'+str(rev),b,'fulfilment',o,'delivery_failed',t,t))
                    audit(c,b,u,'pcom.fulfilment.delivery_failed',o)
                    return view(c,r,True)
                need('reason_code' not in d,'invalid_fulfilment_transition')
                zoned=d['state']=='dispatched' and bool(v.get('delivery_zone'))
                need((d.get('zone_destination_verified') is True) if zoned else 'zone_destination_verified' not in d,'zone_destination_verification_required',409)
                if zoned:audit(c,b,u,'pcom.delivery.zone_verified',o)
                choices={'pending':{'ready'},'ready':{'dispatched'} if v['mode']=='delivery' else {'completed'},'dispatched':{'completed'}}
                need(d['state'] in choices.get(f['state'],set()),'fulfilment_transition_not_allowed',409)
                progress(c,b,o,d['state'],u);audit(c,b,u,'pcom.fulfilment.'+d['state'],o)
            return view(c,r,True)

def dispatch(cfg,e,path,method):
    s=SETTINGS.fullmatch(path);m=MERCHANT.fullmatch(path);p=PUBLIC.fullmatch(path);t=TRACK.fullmatch(path);page=PAGE.fullmatch(path)
    if not any((s,m,p,t,page)):return None
    methods=('GET','PUT') if s else ('GET','POST') if m else ('POST',) if p else ('GET','HEAD') if page else ('GET',)
    if method not in methods:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(methods))]
    a=e.get('HTTP_AUTHORIZATION','');bearer=a[7:] if a.startswith('Bearer ') else '';svc=Checkout(cfg);ip=e.get('REMOTE_ADDR','unknown')
    try:
        if s:return '200 OK',svc.configure(bearer,s[1],read_json(e) if method=='PUT' else None),[]
        if m:return '200 OK',svc.merchant(bearer,*m.groups(),read_json(e) if method=='POST' else None),[]
        if t:return '200 OK',svc.guest(t[1],bearer),[]
        if page:
            with connect(cfg.database) as c:
                c.execute('BEGIN');b=page[1];snap=published(c,b);opts=settings(c,b);need(enabled(c,b,snap['id']) and (opts['collection'] or opts['delivery']),'checkout_disabled',404)
                return '200 OK',render(snap,'store',snap['id'],True,checkout={'business_id':b,**opts}),[]
        if p[2]=='recover':return '200 OK',svc.recover(p[1],bearer,ip),[]
        if p[2]=='quote':return '200 OK',svc.quote(p[1],read_json(e),ip),[]
        d,new=svc.submit(p[1],read_json(e),ip);return ('201 Created' if new else '200 OK'),d,[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
