"""Local PCOM inbox and operator-assigned entitlement overlays. No billing or transport."""
import hmac,re
from .db import connect, table_exists
from .identity import Identity,Fault,write,now,name_value
from .identity_security import session
from .pcom import profile,revision
from .orders import token as tracking_hash
from .http_json import read_json

TIERS={'display':(10,False,False),'personal':(50,True,True),'microbusiness':(200,True,True)}

def current(c,b):
    # Historical migration rehearsals run code against earlier schemas.
    if not table_exists(c,'pcom_entitlements'):return None
    return c.execute('SELECT * FROM pcom_entitlements WHERE business_id=?',(b,)).fetchone()

def listing_count(c,b):return c.execute('SELECT COUNT(*) FROM catalogue_entries WHERE business_id=?',(b,)).fetchone()[0]

def feature_allowed(c,b,feature):
    r=current(c,b)
    return not r or feature not in ('orders','commercial_requests') or TIERS[r['tier']][1 if feature=='orders' else 2]

def entry_gate(c,b):
    r=current(c,b)
    if r and listing_count(c,b)>=TIERS[r['tier']][0]:raise Fault(409,'pcom_listing_limit')

def entitlement(c,b):
    r=current(c,b); t=TIERS[r['tier']] if r else None
    return {'tier':r['tier'] if r else None,'revision':r['revision'] if r else 0,'listing_limit':t[0] if t else None,'listings_used':listing_count(c,b),'orders_permitted_by_overlay':t[1] if t else None,'requests_permitted_by_overlay':t[2] if t else None,'scope':'synthetic_local_only','price':None,'billing_live':False,'legacy_local_compatibility':r is None}

# Reminders are durable but only visible while the appointment remains confirmed and upcoming.
VISIBLE="a.due_at<=? AND (a.kind<>'reminder' OR EXISTS(SELECT 1 FROM commercial_requests r WHERE r.business_id=a.business_id AND r.id=a.subject_id AND r.state='confirmed' AND r.starts_at>? AND a.source_key='reminder:'||(SELECT MAX(ev.seq) FROM commercial_request_events ev WHERE ev.business_id=r.business_id AND ev.request_id=r.id AND ev.state='confirmed')))"
FIELDS='a.id,a.kind,a.subject_id,a.state,a.created_at,a.due_at'
class Operations:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database
    def merchant(self,t,b):
        with connect(self.path) as c:
            c.execute('BEGIN');u=session(c,t)['id'];Identity.membership(c,b,u,('owner','manager'))
            if not profile(c,b):raise Fault(404,'not_found')
            return entitlement(c,b)
    def assign(self,t,b,d):
        from .platform import Platform,audit
        with write(self.path) as c:
            actor=Platform(self.cfg).actor(c,t,mutate=True,scope='pcom.entitlements.write')['id']
            if not profile(c,b):raise Fault(404,'not_found')
            if set(d)!={'tier','expected_revision','reason'} or not isinstance(d['tier'],str) or d['tier'] not in TIERS:raise Fault(400,'invalid_pcom_tier')
            rev=revision(d); reason=name_value(d['reason']);r=current(c,b)
            if rev!=(r['revision'] if r else 0):raise Fault(409,'stale_revision')
            if r and r['tier']==d['tier']:raise Fault(409,'unchanged_tier')
            if listing_count(c,b)>TIERS[d['tier']][0]:raise Fault(409,'existing_usage_exceeds_plan')
            c.execute('INSERT INTO pcom_entitlements VALUES (?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET tier=excluded.tier,revision=excluded.revision,updated_at=excluded.updated_at',(b,d['tier'],rev+1,now()))
            c.execute('INSERT INTO pcom_entitlement_events VALUES (?,?,?,?,?,?)',(b,rev+1,d['tier'],actor,reason,now()))
            audit(c,actor,'pcom.entitlement.assign',b,reason);return entitlement(c,b)
    def inbox(self,t,b,d=None,*,unread_only=False):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None:c.execute('BEGIN')
            u=session(c,t)['id'];Identity.membership(c,b,u,('owner','manager'))
            if not profile(c,b):raise Fault(404,'not_found')
            ts=now()
            if d is not None:
                if set(d)!={'id'} or not isinstance(d['id'],str) or len(d['id'])>80:raise Fault(400,'invalid_alert')
                if not c.execute('SELECT 1 FROM pcom_alerts a WHERE a.business_id=? AND a.id=? AND '+VISIBLE,(b,d['id'],ts,ts)).fetchone():raise Fault(404,'not_found')
                c.execute('INSERT INTO pcom_alert_reads VALUES (?,?,?) ON CONFLICT(alert_id,user_id) DO NOTHING',(d['id'],u,ts))
            items=[dict(x) for x in c.execute('SELECT '+FIELDS+',CASE WHEN ar.user_id IS NULL THEN 0 ELSE 1 END AS is_read FROM pcom_alerts a LEFT JOIN pcom_alert_reads ar ON ar.alert_id=a.id AND ar.user_id=? WHERE a.business_id=? AND '+VISIBLE+(' AND ar.user_id IS NULL' if unread_only else '')+' ORDER BY a.due_at DESC,a.id DESC LIMIT 100',(u,b,ts,ts))]
            unread=c.execute('SELECT COUNT(*) FROM pcom_alerts a WHERE a.business_id=? AND '+VISIBLE+' AND NOT EXISTS(SELECT 1 FROM pcom_alert_reads ar WHERE ar.alert_id=a.id AND ar.user_id=?)',(b,ts,ts,u)).fetchone()[0]
            return {'items':items,'unread':unread,'limit':100,'unread_only':unread_only,'external_delivery':False}
    def guest(self,t,kind,subject):
        try:hashed=tracking_hash(t)
        except Fault:raise Fault(404,'not_found') from None
        table='commerce_orders' if kind=='orders' else 'commercial_requests'
        with connect(self.path) as c:
            c.execute('BEGIN');r=c.execute('SELECT business_id,request_hash FROM '+table+' WHERE id=?',(subject,)).fetchone()
            if not r or not hmac.compare_digest(r['request_hash'],hashed):raise Fault(404,'not_found')
            ts=now(); kinds="('order','fulfilment')" if kind=='orders' else "('request','reminder')"
            return {'items':[dict(x) for x in c.execute('SELECT '+FIELDS+' FROM pcom_alerts a WHERE a.business_id=? AND a.subject_id=? AND a.kind IN '+kinds+' AND '+VISIBLE+' ORDER BY a.due_at DESC,a.id DESC LIMIT 100',(r['business_id'],subject,ts,ts))],'external_delivery':False}

ID=r'[a-f0-9]{32}'
MERCHANT=re.compile(r'/api/v1/businesses/('+ID+r')/pcom/(alerts/unread|alerts|entitlements)')
OPERATOR=re.compile(r'/api/v1/platform/pcom/('+ID+r')/entitlements')
GUEST=re.compile(r'/api/v1/public/(orders|requests)/('+ID+r')/alerts')
def dispatch(cfg,e,path,method):
    m=MERCHANT.fullmatch(path);o=OPERATOR.fullmatch(path);g=GUEST.fullmatch(path)
    if not (m or o or g):return None
    methods=('PUT',) if o else ('GET','POST') if m and m[2]=='alerts' else ('GET',)
    if method not in methods:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(methods))]
    a=e.get('HTTP_AUTHORIZATION','');t=a[7:] if a.startswith('Bearer ') else '';svc=Operations(cfg)
    try:
        if o:r=svc.assign(t,o[1],read_json(e))
        elif g:r=svc.guest(t,g[1],g[2])
        elif m[2] in ('alerts','alerts/unread'):r=svc.inbox(t,m[1],read_json(e) if method=='POST' else None,unread_only=m[2]=='alerts/unread')
        else:r=svc.merchant(t,m[1])
        return '200 OK',r,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}.get(ex.status,'Error'),{'error':ex.code},[]
