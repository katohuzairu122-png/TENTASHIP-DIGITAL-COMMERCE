"""Offline tender declarations only; no provider, card handling, tax invoices or money movement."""
import json,re,hmac
from .identity import Identity,Fault,write,uid,now,digest,audit
from .db import connect,table_exists
from .orders import Orders, token, ID
from .catalogue_api import body

PRIVATE=re.compile(r'/api/v1/businesses/('+ID+r')/orders/('+ID+r')/finance')
PUBLIC=re.compile(r'/api/v1/public/orders/('+ID+r')/finance')
MODES=('collection','delivery','on_premises')
ACTIVE=('accepted','in_progress','ready','fulfilled')

class Finance:
    def __init__(self,cfg): self.cfg=cfg; self.path=cfg.database
    def view(self,c,r):
        totals=json.loads(r['snapshot'])['totals']; total=totals[0]; amount=total['amount_minor']; b,o=r['business_id'],r['id']
        checkout=c.execute('SELECT amount_minor,currency,mode FROM pcom_checkout_orders WHERE business_id=? AND order_id=?',(b,o)).fetchone() if table_exists(c,'pcom_checkout_orders') else None
        due=checkout['amount_minor'] if checkout else amount
        if due<amount or (checkout and (checkout['currency']!=total['currency'] or (checkout['mode']!='delivery' and due!=amount))):raise Fault(503,'checkout_integrity_failure')
        fee=due-amount
        events=[dict(x) for x in c.execute('SELECT id,event_kind,amount_minor,currency,created_at FROM order_finance_events WHERE business_id=? AND order_id=? '+('ORDER BY created_at,id' if getattr(c,'dialect',None)=='postgresql' else 'ORDER BY rowid'),(b,o))]
        received=sum(e['amount_minor'] for e in events if e['event_kind']=='offline_receipt'); refunded=sum(e['amount_minor'] for e in events if e['event_kind']=='offline_refund'); f=c.execute('SELECT mode,revision FROM order_fulfilment WHERE business_id=? AND order_id=?',(b,o)).fetchone()
        return {'order_id':o,'order_state':r['state'],'order_revision':r['revision'],'currency':total['currency'],'minor_unit_digits':total['minor_unit_digits'],'subtotal_minor':amount,'delivery_fee_minor':fee,'amount_due_minor':due,'unrecorded_amount_due_minor':max(0,due-received),'collectible_amount_minor':0 if r['state'] in ('cancelled','rejected') else max(0,due-received),'declared_received_minor':received,'declared_refunded_minor':refunded,'net_declared_minor':received-refunded,'unrecorded_subtotal_minor':max(0,amount-received),'fulfilment':dict(f) if f else {'mode':None,'revision':0},'events':events,'live_payment_enabled':False,'tax_calculated':False,'delivery_charge_calculated':bool(checkout and checkout['mode']=='delivery'),'document_type':'offline_tender_declaration_not_tax_invoice'}
    def merchant(self,u,b,o,data=None):
        with write(self.path) if data is not None else connect(self.path) as c:
            if data is None:c.execute('BEGIN')
            Identity.membership(c,b,u,('owner','manager')); r=Orders(self.cfg).get(c,o)
            if r['business_id']!=b:raise Fault(404,'not_found')
            v=self.view(c,r)
            if data is None:return v
            action=data.get('action')
            if action=='fulfilment':
                from .pcom_checkout import checkout_row
                if checkout_row(c,b,o):raise Fault(409,'checkout_terms_locked')
                if set(data)!={'action','mode','expected_revision'} or data['mode'] not in MODES or type(data['expected_revision']) is not int:raise Fault(400,'invalid_fulfilment')
                if r['state'] not in ('submitted','accepted','in_progress'):raise Fault(409,'fulfilment_locked')
                if v['fulfilment']['revision']!=data['expected_revision']:raise Fault(409,'stale_revision')
                c.execute('INSERT INTO order_fulfilment VALUES (?,?,?,?,?) ON CONFLICT(business_id,order_id) DO UPDATE SET mode=excluded.mode,revision=excluded.revision,updated_at=excluded.updated_at',(b,o,data['mode'],data['expected_revision']+1,now()));audit(c,b,u,'fulfilment.mode',o)
                return self.view(c,r)
            if action not in ('offline_receipt','offline_refund'):raise Fault(400,'unsupported_finance_action')
            if set(data)!={'action','amount_minor','currency','request_key'} or type(data['amount_minor']) is not int or not 0<data['amount_minor']<=10**14 or not isinstance(data['request_key'],str) or not re.fullmatch(r'[a-f0-9]{64}',data['request_key']) or data['currency']!=v['currency']:raise Fault(400,'invalid_finance_event')
            fp=digest(json.dumps([o,action,data['amount_minor'],data['currency']],separators=(',',':'))); old=c.execute('SELECT fingerprint FROM order_finance_events WHERE business_id=? AND request_key=?',(b,data['request_key'])).fetchone()
            if old:
                if not hmac.compare_digest(old['fingerprint'],fp):raise Fault(409,'idempotency_conflict')
                return v
            if r['state'] not in ACTIVE:raise Fault(409,'order_not_accepted')
            # Refunds are declarations of externally completed refunds; fulfilled orders only. No stock restoration.
            if action=='offline_refund' and r['state']!='fulfilled':raise Fault(409,'refund_requires_fulfilled')
            cap=v['amount_due_minor']-v['declared_received_minor'] if action=='offline_receipt' else v['net_declared_minor']
            if data['amount_minor']>cap:raise Fault(409,'amount_exceeds_balance')
            ident=uid();t=now()
            c.execute('INSERT INTO order_finance_events VALUES (?,?,?,?,?,?,?,?,?,?)',(ident,b,o,u,action,data['amount_minor'],data['currency'],data['request_key'],fp,t));audit(c,b,u,'finance.'+action,o)
            if table_exists(c,'pcom_alerts') and c.execute('SELECT 1 FROM pcom_profiles WHERE business_id=?',(b,)).fetchone():
                c.execute('INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)',(uid(),'finance:'+ident,b,'order',o,action+'_declared',t,t))
            return self.view(c,r)
    def guest(self,o,secret):
        try:hashed=token(secret)
        except Fault:raise Fault(404,'not_found')
        with connect(self.path) as c:
            c.execute('BEGIN');r=Orders(self.cfg).get(c,o)
            if not hmac.compare_digest(r['request_hash'],hashed):raise Fault(404,'not_found')
            return self.view(c,r)

def dispatch(cfg,e,path,method):
    p=PUBLIC.fullmatch(path);m=PRIVATE.fullmatch(path)
    if not p and not m:return None
    allowed=('GET',) if p else ('GET','POST')
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    auth=e.get('HTTP_AUTHORIZATION','');bearer=auth[7:] if auth.startswith('Bearer ') else '';svc=Finance(cfg)
    try:
        if p:return '200 OK',svc.guest(p[1],bearer),[]
        u=Identity(cfg.database).authenticate(bearer)['id'];return '200 OK',svc.merchant(u,*m.groups(),body(e) if method=='POST' else None),[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
