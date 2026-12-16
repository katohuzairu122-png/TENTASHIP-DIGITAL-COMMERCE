"""Local integration security and transport-free delivery rehearsal. No network clients."""
import hashlib,json,re,secrets
from .db import connect
from .identity import Fault,Identity,write,uid,now,audit
from .licensing import gate
from .integrations import Integrations,digest,webhook_preview,verify_preview
from .catalogue_api import body

def integration_gate(c,b):
    gate(c,b)
    row=c.execute('SELECT state FROM business_governance WHERE business_id=?',(b,)).fetchone()
    if row and row[0]=='paused':raise Fault(409,'integration_business_paused')

def event(c,b,seq):
    if type(seq) is not int or not 1<=seq<=2**63-1:raise Fault(400,'invalid_event')
    r=c.execute('SELECT seq,order_id,state,created_at FROM commerce_order_events WHERE business_id=? AND seq=?',(b,seq)).fetchone()
    if not r:raise Fault(404,'not_found')
    return {'type':'order.state','schema_version':1,'event_id':r['seq'],'order_id':r['order_id'],'state':r['state'],'created_at':r['created_at']}

def draft(c,b,k,kinds):
    r=c.execute('SELECT * FROM integration_drafts WHERE business_id=? AND id=?',(b,k)).fetchone()
    if not r or r['kind'] not in kinds:raise Fault(404,'not_found')
    return r

CONTRACTS={
 'loyalty':{'schema_version':1,'direction':'proposed_outbound','event':'fulfilled_order_reference','fields':['order_id','business_id','currency','amount_minor'],'customer_link_required':True,'consent_required':True,'enabled':False},
 'studio':{'schema_version':1,'direction':'proposed_inbound','event':'approved_asset_reference','fields':['asset_id','business_id','content_sha256'],'ownership_check_required':True,'enabled':False}}

class IntegrationControls(Integrations):
    def queue(self,b,token,d):
        if set(d)!={'draft_id','event_seq'} or not isinstance(d['draft_id'],str):raise Fault(400,'invalid_rehearsal')
        with write(self.path) as c:
            u=self.owner(c,b,token);integration_gate(c,b);k=d['draft_id'];draft(c,b,k,('webhook',));e=event(c,b,d['event_seq']);r=c.execute('SELECT id FROM integration_rehearsals WHERE business_id=? AND draft_id=? AND event_seq=?',(b,k,e['event_id'])).fetchone()
            if r:return self.job(c,b,r[0])
            if c.execute('SELECT COUNT(*) FROM integration_rehearsals WHERE business_id=?',(b,)).fetchone()[0]>=1000:raise Fault(409,'rehearsal_limit')
            ident=uid();payload=json.dumps(e,sort_keys=True,separators=(',',':'),ensure_ascii=True);h=hashlib.sha256(payload.encode()).hexdigest()
            c.execute('INSERT INTO integration_rehearsals(id,business_id,draft_id,event_seq,payload,payload_sha256,state,next_at) VALUES (?,?,?,?,?,?,?,?)',(ident,b,k,e['event_id'],payload,h,'pending',now()));audit(c,b,u,'integration.rehearsal.queue',ident);return self.job(c,b,ident)
    def job(self,c,b,k):
        r=c.execute('SELECT * FROM integration_rehearsals WHERE business_id=? AND id=?',(b,k)).fetchone()
        if not r:raise Fault(404,'not_found')
        v=dict(r);v['payload']=json.loads(v['payload']);v['history']=[dict(x) for x in c.execute('SELECT attempt,outcome,created_at FROM integration_attempts WHERE job_id=? ORDER BY attempt',(k,))];v['external_delivery']=False;return v
    def attempt(self,b,token,k,d):
        if set(d)!={'expected_revision','outcome'} or type(d['expected_revision']) is not int or d['outcome'] not in ('simulated_success','simulated_failure'):raise Fault(400,'invalid_attempt')
        with write(self.path) as c:
            u=self.owner(c,b,token);integration_gate(c,b);r=self.job(c,b,k);draft(c,b,r['draft_id'],('webhook',));t=now()
            if r['revision']!=d['expected_revision']:raise Fault(409,'stale_revision')
            if r['state'] not in ('pending','retry_wait'):raise Fault(409,'rehearsal_closed')
            if r['next_at']>t:raise Fault(409,'retry_not_due')
            secret=secrets.token_bytes(32);payload,sig=webhook_preview(r['payload'],secret,t)
            if not verify_preview(payload,sig,secret,t) or hashlib.sha256(payload).hexdigest()!=r['payload_sha256']:raise Fault(409,'payload_integrity_failed')
            n=r['attempts']+1;state='simulated_success' if d['outcome']=='simulated_success' else 'dead_letter' if n==3 else 'retry_wait';next_at=t+(30*2**(n-1) if state=='retry_wait' else 0)
            c.execute('UPDATE integration_rehearsals SET attempts=?,state=?,next_at=?,revision=revision+1 WHERE id=?',(n,state,next_at,k));c.execute('INSERT INTO integration_attempts VALUES (?,?,?,?)',(k,n,d['outcome'],t));audit(c,b,u,'integration.rehearsal.attempt',k);return self.job(c,b,k)
    def read_jobs(self,b,token):
        with connect(self.path) as c:
            c.execute('BEGIN');self.owner(c,b,token);return {'items':[self.job(c,b,r[0]) for r in c.execute('SELECT id FROM integration_rehearsals WHERE business_id=? '+('ORDER BY event_seq DESC,id DESC' if getattr(c,'dialect',None)=='postgresql' else 'ORDER BY rowid DESC')+' LIMIT 100',(b,))],'external_delivery_enabled':False}
    def pos(self,token,d=None):
        with write(self.path) as c:
            b=self.actor(c,token,'events:read');key=c.execute('SELECT id,kind FROM integration_keys WHERE token_hash=?',(digest(token),)).fetchone()
            if key['kind']!='pos':raise Fault(403,'pos_key_required')
            r=c.execute('SELECT event_seq FROM pos_checkpoints WHERE key_id=?',(key['id'],)).fetchone();last=r[0] if r else 0
            if d is not None:
                if set(d)!={'event_seq','expected_cursor'} or type(d['expected_cursor']) is not int:raise Fault(400,'invalid_checkpoint')
                e=event(c,b,d['event_seq']);seq=e['event_id']
                if seq==last:return {'cursor':last,'transaction_mutation':False}
                if d['expected_cursor']!=last:raise Fault(409,'stale_cursor')
                nxt=c.execute('SELECT MIN(seq) FROM commerce_order_events WHERE business_id=? AND seq>?',(b,last)).fetchone()[0]
                if seq!=nxt:raise Fault(409,'checkpoint_out_of_order')
                c.execute('INSERT INTO pos_checkpoints VALUES (?,?,?) ON CONFLICT(key_id) DO UPDATE SET event_seq=excluded.event_seq,updated_at=excluded.updated_at',(key['id'],seq,now()));return {'cursor':seq,'transaction_mutation':False}
            rows=c.execute('SELECT seq FROM commerce_order_events WHERE business_id=? AND seq>? ORDER BY seq LIMIT 101',(b,last)).fetchall();return {'cursor':last,'items':[event(c,b,r[0]) for r in rows[:100]],'has_more':len(rows)>100,'transaction_mutation':False}
    def challenge(self,b,token,k,d=None):
        with write(self.path) as c:
            u=self.owner(c,b,token);integration_gate(c,b);t=now()
            if d is None:
                r=draft(c,b,k,('domain','website'))
                if c.execute('SELECT COUNT(*) FROM domain_challenges WHERE business_id=? AND expires_at>?',(b,t)).fetchone()[0]>=20:raise Fault(409,'challenge_limit')
                ident=uid();value='tcdc-rehearsal='+secrets.token_hex(24);c.execute('INSERT INTO domain_challenges VALUES (?,?,?,?,?,?,NULL,?)',(ident,b,k,r['target'],value,t+900,t));audit(c,b,u,'integration.domain.challenge',ident);return {'id':ident,'txt_name':'_tcdc-verification.'+r['target'],'txt_value':value,'expires_at':t+900,'verified':False,'active':False}
            if set(d)!={'observed_value'} or not isinstance(d['observed_value'],str) or len(d['observed_value'])>256:raise Fault(400,'invalid_evidence')
            r=c.execute('SELECT * FROM domain_challenges WHERE business_id=? AND id=?',(b,k)).fetchone()
            if not r:raise Fault(404,'not_found')
            draft(c,b,r['draft_id'],('domain','website'))
            if r['expires_at']<=t or r['matched_at'] is not None:raise Fault(409,'challenge_closed')
            if not secrets.compare_digest(d['observed_value'].encode(),r['expected_value'].encode()):raise Fault(409,'challenge_mismatch')
            c.execute('UPDATE domain_challenges SET matched_at=? WHERE id=?',(t,k));audit(c,b,u,'integration.domain.local_match',k);return {'local_match':True,'dns_checked':False,'verified':False,'active':False}
    def contracts(self,b,token):
        with connect(self.path) as c:
            c.execute('BEGIN');self.owner(c,b,token);return {'contracts':CONTRACTS,'external_sharing_enabled':False}

ID=r'[a-f0-9]{32}'
MERCHANT=re.compile(r'/api/v1/businesses/('+ID+r')/integration-controls/(jobs|attempt|domain-challenge|domain-match|contracts)(?:/('+ID+r'))?')
def dispatch(cfg,e,path,method):
    m=MERCHANT.fullmatch(path);pos=path=='/api/v1/integrations/pos-sync'
    if not m and not pos:return None
    allowed=('GET','POST') if pos or m[2]=='jobs' and not m[3] else ('GET',) if m[2]=='contracts' and not m[3] else ('POST',) if m[2] in ('attempt','domain-challenge','domain-match') and m[3] else ()
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        a=e.get('HTTP_AUTHORIZATION','');token=a[7:] if a.startswith('Bearer ') else None;s=IntegrationControls(cfg)
        if pos:
            Identity(cfg.database).limit('integration:'+e.get('REMOTE_ADDR','unknown'),600,60);result=s.pos(token,body(e) if method=='POST' else None)
        else:
            b,action,k=m.groups()
            if action=='jobs':result=s.read_jobs(b,token) if method=='GET' else s.queue(b,token,body(e))
            elif action=='attempt':result=s.attempt(b,token,k,body(e))
            elif action=='domain-challenge':result=s.challenge(b,token,k)
            elif action=='domain-match':result=s.challenge(b,token,k,body(e))
            else:result=s.contracts(b,token)
        return '200 OK',result,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests',503:'Service Unavailable'}.get(ex.status,'Error'),{'error':ex.code},[]
