"""Local, owner-issued scoped integration keys and draft-only connection registry.
No outbound requests, DNS changes, POS mutations or cross-product data transfers.
"""
import hashlib,hmac,json,re,secrets
from .db import connect
from .identity import Identity,Fault,write,uid,now,digest,audit,name_value
from .global_ops import authenticated
from .catalogue_api import body

SCOPES=('orders:read','events:read')
KINDS=('api','pos')
DRAFTS=('webhook','domain','website','loyalty','studio')
KEY_RE=re.compile(r'tcdc_int_[a-f0-9]{64}')
ID=r'[a-f0-9]{32}'
DOMAIN=re.compile(r'(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?')

def draft_target(kind,target):
    if not isinstance(target,str):raise Fault(400,'invalid_target')
    if kind in ('domain','website'):
        target=target.strip().lower()
        if not DOMAIN.fullmatch(target) or target.endswith(('.localhost','.local','.internal','.invalid')):raise Fault(400,'invalid_hostname')
        return target
    # Webhook stores a label, never a network address. Product connections use fixed identities.
    if kind in ('loyalty','studio'):
        if target!=kind:raise Fault(400,'invalid_target')
        return target
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9 _-]{0,79}',target):raise Fault(400,'invalid_target')
    return target

def webhook_preview(event,secret,timestamp):
    """Offline signature contract. Caller supplies a dedicated, disposable signing secret."""
    if not isinstance(secret,bytes) or len(secret)<32 or type(timestamp) is not int or timestamp<0:raise ValueError('Invalid rehearsal signing input')
    payload=json.dumps(event,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()
    signed=str(timestamp).encode()+b'.'+payload
    return payload,'t='+str(timestamp)+',v1='+hmac.new(secret,signed,hashlib.sha256).hexdigest()

def verify_preview(payload,signature,secret,at,tolerance=300):
    if not isinstance(signature,str) or not isinstance(payload,bytes) or not isinstance(secret,bytes) or len(secret)<32:return False
    m=re.fullmatch(r't=(\d{1,12}),v1=([a-f0-9]{64})',signature)
    if not m or type(at) is not int or abs(at-int(m[1]))>tolerance:return False
    return hmac.compare_digest(m[2],hmac.new(secret,m[1].encode()+b'.'+payload,hashlib.sha256).hexdigest())

class Integrations:
    def __init__(self,cfg):self.cfg=cfg;self.path=cfg.database
    def owner(self,c,b,token):
        u=authenticated(c,token);Identity.membership(c,b,u,('owner',));return u
    def overview(self,b,token):
        with connect(self.path) as c:
            c.execute('BEGIN');self.owner(c,b,token)
            keys=[dict(r) for r in c.execute('SELECT id,label,kind,scope,created_at,expires_at,revoked_at FROM integration_keys WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100',(b,))]
            for k in keys:k['status']='revoked' if k['revoked_at'] is not None else 'expired' if k['expires_at']<=now() else 'active'
            drafts=[dict(r)|{'status':'draft_only','verified':False,'active':False} for r in c.execute('SELECT id,kind,target,created_at FROM integration_drafts WHERE business_id=? ORDER BY created_at DESC,id DESC LIMIT 100',(b,))]
            return {'keys':keys,'drafts':drafts,'external_delivery_enabled':False,'cross_product_sharing_enabled':False}
    def issue(self,b,token,d):
        if set(d)!={'label','kind','scope','ttl_seconds'}:raise Fault(400,'invalid_key_request')
        label=name_value(d['label']);kind=d['kind'];scope=d['scope'];ttl=d['ttl_seconds']
        if kind not in KINDS or scope not in SCOPES or type(ttl) is not int or not 60<=ttl<=86400:raise Fault(400,'invalid_key_request')
        with write(self.path) as c:
            u=self.owner(c,b,token);t=now()
            from .integration_controls import integration_gate
            integration_gate(c,b)
            if c.execute('SELECT COUNT(*) FROM integration_keys WHERE business_id=? AND revoked_at IS NULL AND expires_at>?',(b,t)).fetchone()[0]>=10:raise Fault(409,'key_limit')
            k=uid();raw='tcdc_int_'+secrets.token_hex(32)
            c.execute('INSERT INTO integration_keys VALUES (?,?,?,?,?,?,?,?,?,NULL)',(k,b,label,kind,scope,digest(raw),u,t,t+ttl));audit(c,b,u,'integration.key.issue',k)
            return {'id':k,'access_token':raw,'scope':scope,'expires_at':t+ttl,'shown_once':True}
    def revoke(self,b,token,k):
        with write(self.path) as c:
            u=self.owner(c,b,token);r=c.execute('SELECT revoked_at FROM integration_keys WHERE business_id=? AND id=?',(b,k)).fetchone()
            if not r:raise Fault(404,'not_found')
            if r['revoked_at'] is None:c.execute('UPDATE integration_keys SET revoked_at=? WHERE id=?',(now(),k));audit(c,b,u,'integration.key.revoke',k)
            return {'id':k,'status':'revoked'}
    def draft(self,b,token,d):
        if set(d)!={'kind','target'} or d['kind'] not in DRAFTS:raise Fault(400,'invalid_connection')
        kind=d['kind'];target=draft_target(kind,d['target'])
        with write(self.path) as c:
            u=self.owner(c,b,token)
            from .integration_controls import integration_gate
            integration_gate(c,b);r=c.execute('SELECT id FROM integration_drafts WHERE business_id=? AND kind=? AND target=?',(b,kind,target)).fetchone()
            if r:return {'id':r[0],'status':'draft_only','active':False}
            if c.execute('SELECT COUNT(*) FROM integration_drafts WHERE business_id=?',(b,)).fetchone()[0]>=100:raise Fault(409,'draft_limit')
            k=uid();c.execute('INSERT INTO integration_drafts VALUES (?,?,?,?,?,?)',(k,b,kind,target,now(),u));audit(c,b,u,'integration.draft.create',k)
            return {'id':k,'status':'draft_only','active':False}
    def remove_draft(self,b,token,k):
        with write(self.path) as c:
            u=self.owner(c,b,token);r=c.execute('DELETE FROM integration_drafts WHERE business_id=? AND id=?',(b,k))
            if not r.rowcount:raise Fault(404,'not_found')
            audit(c,b,u,'integration.draft.remove',k);return {'id':k,'status':'removed'}
    def actor(self,c,token,scope):
        if not isinstance(token,str) or not KEY_RE.fullmatch(token):raise Fault(401,'integration_authentication_required')
        r=c.execute('SELECT * FROM integration_keys WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?',(digest(token),now())).fetchone()
        if not r:raise Fault(401,'integration_authentication_required')
        if r['scope']!=scope:raise Fault(403,'integration_scope_required')
        from .integration_controls import integration_gate
        integration_gate(c,r['business_id'])
        return r['business_id']
    def orders(self,token,order_id):
        with connect(self.path) as c:
            c.execute('BEGIN');b=self.actor(c,token,'orders:read')
            r=c.execute('SELECT id,catalogue_id,branch_id,state,revision,created_at,updated_at,snapshot FROM commerce_orders WHERE business_id=? AND id=?',(b,order_id)).fetchone()
            if not r:raise Fault(404,'not_found')
            d=dict(r);s=json.loads(d.pop('snapshot'));d['lines']=[{k:l[k] for k in ('entry_id','variant_sku','name','quantity','options','currency','unit_amount_minor','subtotal_minor')} for l in s['lines']];d['totals']=s['totals'];d['settlement_verified']=False
            return d
    def events(self,token,after=0):
        if type(after) is not int or not 0<=after<=1000000000:raise Fault(400,'invalid_cursor')
        with connect(self.path) as c:
            c.execute('BEGIN');b=self.actor(c,token,'events:read')
            rows=[dict(r) for r in c.execute('SELECT seq AS event_id,order_id,state,created_at FROM commerce_order_events WHERE business_id=? ORDER BY seq LIMIT 101 OFFSET ?',(b,after))];more=len(rows)>100;rows=rows[:100]
            return {'items':[{'type':'order.state','schema_version':1,'cursor':after+i+1,**r} for i,r in enumerate(rows)],'next_cursor':after+len(rows),'has_more':more,'delivery':'pull_only'}

MERCHANT=re.compile(r'/api/v1/businesses/('+ID+r')/integrations(?:/(keys|drafts)(?:/('+ID+r'))?)?')
ORDER=re.compile(r'/api/v1/integrations/orders/('+ID+r')')
def dispatch(cfg,e,path,method):
    m=MERCHANT.fullmatch(path);o=ORDER.fullmatch(path);events=path=='/api/v1/integrations/events'
    if not(m or o or events):return None
    allowed=('GET',) if o or events or (m and m[2] is None) else ('DELETE',) if m[3] else ('POST',)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        auth=e.get('HTTP_AUTHORIZATION','');token=auth[7:] if auth.startswith('Bearer ') else None;s=Integrations(cfg)
        if o or events:
            Identity(cfg.database).limit('integration:'+e.get('REMOTE_ADDR','unknown'),600,60)
            if o:d=s.orders(token,o[1])
            else:
                q=e.get('QUERY_STRING','');match=re.fullmatch(r'after=(\d{1,19})',q)
                if q and not match:raise Fault(400,'invalid_cursor')
                d=s.events(token,int(match[1]) if match else 0)
        elif m[2] is None:d=s.overview(m[1],token)
        elif method=='DELETE':d=s.revoke(m[1],token,m[3]) if m[2]=='keys' else s.remove_draft(m[1],token,m[3])
        else:
            data=body(e);d=s.issue(m[1],token,data) if m[2]=='keys' else s.draft(m[1],token,data)
        return '200 OK',d,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
