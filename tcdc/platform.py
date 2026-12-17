"""Local-only institutional governance. No customer secrets, provider calls or spending."""
import json, re, secrets
from .db import connect
from .identity import Fault, now, uid, digest, write, name_value, Identity
from .licensing import effective
from .http_json import read_json
from .institutional_authority import named_mode, named_actor, legacy_allowed


DELEGATIONS={"incident_responder":frozenset(("incidents.read","incidents.write")),"privacy_reviewer":frozenset(("privacy.read","privacy.write","policies.read","policy_review.write")),"audit_reviewer":frozenset(("audit.read",))}

def audit(c,actor,action,target,reason):
    c.execute('INSERT INTO platform_events(actor,action,target,reason,created_at) VALUES (?,?,?,?,?)',(actor,action,target,name_value(reason),now()))

def commercial_allowed(c,b,feature):
    if feature not in ('orders','commercial_requests'): return True
    row=c.execute('SELECT orders_paused,requests_paused FROM platform_controls WHERE id=1').fetchone()
    if not row: raise Fault(503,'platform_control_unavailable')
    if row[0 if feature=='orders' else 1]: return False
    r=c.execute('SELECT state FROM business_governance WHERE business_id=?',(b,)).fetchone()
    return not r or r[0]!='paused'

def revision(value):
    if type(value) is not int or value<0: raise Fault(400,'invalid_revision')
    return value

class Platform:
    def __init__(self,config, *, institutional_mfa=None):
        self.cfg=config; self.path=config.database; self.institutional_mfa=institutional_mfa
        if institutional_mfa is not None:
            from .institutional_mfa import InstitutionalMFA
            if not isinstance(institutional_mfa,InstitutionalMFA):raise ValueError('Explicit institutional MFA service required')
            institutional_mfa.assert_config(config)
    def provision(self,label,role,minutes,profile=None):
        if role not in ('operator','auditor') or type(minutes) is not int or not 1<=minutes<=480: raise Fault(400,'invalid_credential_terms')
        if profile is not None and (not isinstance(profile,str) or profile not in DELEGATIONS or role!='auditor'): raise Fault(400,'invalid_delegation')
        label=name_value(label); key='tcdc_admin_'+secrets.token_urlsafe(32); ident=uid(); t=now()
        with write(self.path) as c:
            legacy_allowed(c)
            c.execute('INSERT INTO platform_credentials VALUES (?,?,?,?,?,NULL,?)',(ident,label,role,digest(key),t+minutes*60,t));audit(c,'local_os','credential.issue',ident,'Local credential provisioned')
            if profile is not None:
                c.execute('INSERT INTO platform_delegations VALUES (?,?)',(ident,profile));audit(c,'local_os','credential.delegate',ident,profile)
        return {'id':ident,'access_token':key,'expires_at':t+minutes*60,'role':role}
    def revoke(self,ident):
        with write(self.path) as c:
            if c.execute('UPDATE platform_credentials SET revoked_at=? WHERE id=? AND revoked_at IS NULL',(now(),ident)).rowcount!=1: raise Fault(404,'not_found')
            audit(c,'local_os','credential.revoke',ident,'Local credential revoked')
    def rotate(self,ident,minutes):
        """Local OS-authorized atomic replacement; never extends the old role."""
        if type(minutes) is not int or not 1<=minutes<=480: raise Fault(400,'invalid_credential_terms')
        key='tcdc_admin_'+secrets.token_urlsafe(32); new=uid(); t=now()
        with write(self.path) as c:
            legacy_allowed(c)
            row=c.execute('SELECT label,role FROM platform_credentials WHERE id=? AND revoked_at IS NULL AND expires_at>?',(ident,t)).fetchone()
            if not row: raise Fault(404,'not_found')
            c.execute('UPDATE platform_credentials SET revoked_at=? WHERE id=?',(t,ident))
            c.execute('INSERT INTO platform_credentials VALUES (?,?,?,?,?,NULL,?)',(new,row['label'],row['role'],digest(key),t+minutes*60,t))
            delegation=c.execute('SELECT profile FROM platform_delegations WHERE credential_id=?',(ident,)).fetchone()
            if delegation: c.execute('INSERT INTO platform_delegations VALUES (?,?)',(new,delegation[0]))
            audit(c,'local_os','credential.rotate',ident,'Replacement credential '+new)
        return {'id':new,'access_token':key,'expires_at':t+minutes*60,'role':row['role']}
    def actor(self,c,token,mutate=False,scope=None):
        from .institutional_identity import guard
        guard(c)
        if named_mode(c):
            return named_actor(c,self.institutional_mfa,token,scope,mutate)
        if not isinstance(token,str) or not re.fullmatch(r'tcdc_admin_[A-Za-z0-9_-]{43}',token): raise Fault(401,'platform_authentication_required')
        row=c.execute('SELECT id,label,role FROM platform_credentials WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?',(digest(token),now())).fetchone()
        if not row: raise Fault(401,'platform_authentication_required')
        delegation=c.execute('SELECT profile FROM platform_delegations WHERE credential_id=?',(row['id'],)).fetchone()
        if delegation:
            if scope not in DELEGATIONS[delegation[0]]: raise Fault(403,'platform_forbidden')
            return {**dict(row),'delegation':delegation[0]}
        if mutate and row['role']!='operator': raise Fault(403,'platform_forbidden')
        return dict(row)
    def read(self,token,resource):
        with connect(self.path) as c:
            c.execute('BEGIN'); actor=self.actor(c,token,scope=resource+'.read')
            if resource=='overview':
                jobs={r['state']:r['n'] for r in c.execute('SELECT state,COUNT(*) n FROM jobs GROUP BY state')}
                counts={k:c.execute('SELECT COUNT(*) FROM '+v).fetchone()[0] for k,v in {'businesses':'businesses','branches':'branches','catalogues':'catalogues','orders':'commerce_orders','incidents':'platform_incidents','migrations':'schema_migrations'}.items()}
                counts['open_incidents']=c.execute("SELECT COUNT(*) FROM platform_incidents WHERE state='open'").fetchone()[0]
                if getattr(c,'dialect',None)=='postgresql':
                    db_bytes=c.execute('SELECT pg_database_size(current_database())').fetchone()[0];wal_bytes=None
                else:
                    db_bytes=self.path.stat().st_size;wal_bytes=self.path.with_name(self.path.name+'-wal').stat().st_size if self.path.with_name(self.path.name+'-wal').exists() else 0
                return {'actor':actor,'counts':counts,'jobs':jobs,'environment':self.cfg.environment,'database_bytes':db_bytes,'wal_bytes':wal_bytes,'billing_live':False,'provider_costs':None,'cost_status':'not_connected','health_scope':'local_database_snapshot'}
            if resource=='controls': return dict(c.execute('SELECT orders_paused,requests_paused,revision FROM platform_controls WHERE id=1').fetchone())
            if resource=='businesses':
                rows=c.execute('''SELECT b.id,b.name,b.created_at,COALESCE(g.state,'normal') governance_state,COALESCE(g.revision,0) revision,l.status,l.starts_at,l.expires_at,l.plan_id FROM businesses b LEFT JOIN business_governance g ON g.business_id=b.id LEFT JOIN commercial_licences l ON l.business_id=b.id ORDER BY b.id LIMIT 100''')
                items=[]
                for row in rows:
                    r=dict(row); r['licence_status']=effective(r if r['status'] else None); items.append(r)
                return {'items':items,'limit':100}
            if resource=='incidents': return {'items':[dict(r) for r in c.execute('SELECT * FROM platform_incidents ORDER BY updated_at DESC,id LIMIT 100')],'limit':100}
            if resource=='audit': return {'items':[dict(r) for r in c.execute('SELECT * FROM platform_events ORDER BY seq DESC LIMIT 100')],'limit':100}
            raise Fault(404,'not_found')
    def change(self,token,resource,body,target=None):
        with write(self.path) as c:
            a=self.actor(c,token,True,resource+'.write')['id']; reason=name_value(body.get('reason')); t=now()
            if resource=='controls':
                rev=revision(body.get('expected_revision')); orders=body.get('orders_paused'); requests=body.get('requests_paused')
                if type(orders) is not bool or type(requests) is not bool: raise Fault(400,'invalid_controls')
                if c.execute('UPDATE platform_controls SET orders_paused=?,requests_paused=?,revision=revision+1 WHERE id=1 AND revision=?',(int(orders),int(requests),rev)).rowcount!=1: raise Fault(409,'stale_revision')
                audit(c,a,'controls.change',f'orders={int(orders)},requests={int(requests)}',reason); return {'revision':rev+1}
            if resource=='businesses':
                rev=revision(body.get('expected_revision')); state=body.get('state')
                if state not in ('normal','review','paused'): raise Fault(400,'invalid_governance_state')
                if not c.execute('SELECT 1 FROM businesses WHERE id=?',(target,)).fetchone(): raise Fault(404,'not_found')
                row=c.execute('SELECT revision FROM business_governance WHERE business_id=?',(target,)).fetchone()
                if (row[0] if row else 0)!=rev: raise Fault(409,'stale_revision')
                c.execute('INSERT INTO business_governance VALUES (?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,updated_at=excluded.updated_at',(target,state,rev+1,t))
                audit(c,a,'business.'+state,target,reason); return {'state':state,'revision':rev+1}
            if resource=='incidents':
                if target is None:
                    title=name_value(body.get('title')); severity=body.get('severity')
                    if severity not in ('low','medium','high','critical'): raise Fault(400,'invalid_severity')
                    target=uid();c.execute('INSERT INTO platform_incidents VALUES (?,?,?,?,?,?,?)',(target,title,severity,'open',1,t,t));audit(c,a,'incident.open',target,reason);return {'id':target,'revision':1,'state':'open'}
                rev=revision(body.get('expected_revision')); row=c.execute('SELECT revision,state FROM platform_incidents WHERE id=?',(target,)).fetchone()
                if not row: raise Fault(404,'not_found')
                if row['revision']!=rev: raise Fault(409,'stale_revision')
                if row['state']!='open': raise Fault(409,'transition_not_allowed')
                c.execute("UPDATE platform_incidents SET state='resolved',revision=revision+1,updated_at=? WHERE id=?",(t,target));audit(c,a,'incident.resolve',target,reason);return {'id':target,'revision':rev+1,'state':'resolved'}
            raise Fault(404,'not_found')

ROUTE=re.compile(r'/api/v1/platform/(overview|controls|businesses|incidents|audit)(?:/([a-f0-9]{32}))?')
def dispatch(cfg,e,path,method, *, institutional_mfa=None):
    m=ROUTE.fullmatch(path)
    if not m:return None
    resource,target=m.groups(); allowed=('GET',) if target is None and resource in ('overview','audit','businesses') else ('GET','POST') if target is None and resource in ('controls','incidents') else ('POST',) if target and resource in ('businesses','incidents') else ()
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    p=Platform(cfg,institutional_mfa=institutional_mfa)
    try:
        auth=e.get('HTTP_AUTHORIZATION',''); token=auth[7:] if auth.startswith('Bearer ') else None
        if method=='GET':return '200 OK',p.read(token,resource),[]
        body=read_json(e,8192,length_error='invalid_json')
        return '200 OK',p.change(token,resource,body,target),[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',503:'Service Unavailable'}[ex.status],{'error':ex.code},[]
