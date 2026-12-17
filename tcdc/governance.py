"""Local review workflow. Never exports, deletes or approves regulated data."""
import hashlib,json,re
from .identity import Identity,Fault,write,uid,now,name_value,audit as tenant_audit
from .db import connect
from .global_ops import authenticated
from .platform import Platform,audit,revision
from .catalogue_api import body as parse_body

class Governance:
    def __init__(self,cfg, *, institutional_mfa=None):self.cfg=cfg;self.path=cfg.database;self.p=Platform(cfg,institutional_mfa=institutional_mfa)
    def cases(self,token,b=None,body=None,target=None):
        with write(self.path) if body is not None else connect(self.path) as c:
            if body is None:c.execute('BEGIN')
            if b is not None:
                a=authenticated(c,token);Identity.membership(c,b,a,('owner',))
            else:a=self.p.actor(c,token,body is not None,'privacy.write' if body is not None else 'privacy.read')['id']
            if body is None:
                sql='SELECT id,business_id,kind,state,revision,created_at,updated_at FROM privacy_cases';args=()
                if b is not None:sql+=' WHERE business_id=?';args=(b,)
                return {'items':[dict(r) for r in c.execute(sql+' ORDER BY created_at DESC,id LIMIT 100',args)],'limit':100,'execution_enabled':False}
            t=now()
            if not target:
                if b is None:raise Fault(403,'platform_forbidden')
                kind=body.get('kind')
                if set(body)!= {'kind'} or kind not in ('access','correction','erasure','retention_review'):raise Fault(400,'invalid_case')
                if c.execute("SELECT COUNT(*) FROM privacy_cases WHERE business_id=? AND state IN ('submitted','in_review')",(b,)).fetchone()[0]>=20:raise Fault(409,'case_limit')
                ident=uid();c.execute('INSERT INTO privacy_cases VALUES (?,?,?,?,?,1,?,?)',(ident,b,a,kind,'submitted',t,t));tenant_audit(c,b,a,'privacy.submit',ident)
                return {'id':ident,'state':'submitted','revision':1,'execution_enabled':False}
            r=c.execute('SELECT * FROM privacy_cases WHERE id=?',(target,)).fetchone()
            if not r or (b is not None and r['business_id']!=b):raise Fault(404,'not_found')
            rev=revision(body.get('expected_revision'));state=body.get('state')
            if rev!=r['revision']:raise Fault(409,'stale_revision')
            if b is not None:
                if set(body)!= {'expected_revision','state'} or state!='withdrawn' or r['state']!='submitted' or r['requested_by']!=a:raise Fault(409,'transition_not_allowed')
                tenant_audit(c,b,a,'privacy.withdraw',target)
            else:
                if set(body)!= {'expected_revision','state','reason'} or (r['state'],state) not in (('submitted','in_review'),('in_review','closed_without_action')):raise Fault(409,'transition_not_allowed')
                audit(c,a,'privacy.'+state,target,name_value(body.get('reason')))
            c.execute('UPDATE privacy_cases SET state=?,revision=revision+1,updated_at=? WHERE id=?',(state,t,target))
            return {'id':target,'state':state,'revision':rev+1,'execution_enabled':False}
    def reviews(self,token,draft,body=None):
        with write(self.path) if body is not None else connect(self.path) as c:
            if body is None:c.execute('BEGIN')
            a=self.p.actor(c,token,body is not None,'policy_review.write' if body is not None else 'policies.read')['id']
            r=c.execute('SELECT * FROM policy_drafts WHERE id=?',(draft,)).fetchone()
            if not r:raise Fault(404,'not_found')
            if body is None:return {'items':[dict(x) for x in c.execute('SELECT * FROM policy_reviews WHERE draft_id=? ORDER BY created_at,id',(draft,))],'activation_enabled':False}
            d=body.get('disposition')
            if set(body)!= {'disposition','content_sha256'} or d not in ('needs_changes','reviewed_not_approved'):raise Fault(400,'invalid_review')
            if body['content_sha256']!=r['content_sha256']:raise Fault(409,'stale_review')
            if a==r['actor']:raise Fault(403,'self_review_forbidden')
            if c.execute('SELECT 1 FROM policy_reviews WHERE draft_id=? AND actor=?',(draft,a)).fetchone():raise Fault(409,'already_reviewed')
            ident=uid();c.execute('INSERT INTO policy_reviews VALUES (?,?,?,?,?)',(ident,draft,a,d,now()));audit(c,a,'policy.review',draft,d)
            return {'id':ident,'disposition':d,'activation_enabled':False}
    def incident(self,token,target,body=None):
        with write(self.path) if body is not None else connect(self.path) as c:
            if body is None:c.execute('BEGIN')
            a=self.p.actor(c,token,body is not None,'incidents.write' if body is not None else 'incidents.read')['id']
            r=c.execute('SELECT * FROM platform_incidents WHERE id=?',(target,)).fetchone()
            if not r:raise Fault(404,'not_found')
            if body is None:return {'incident':dict(r),'updates':[dict(x) for x in c.execute('SELECT * FROM incident_updates WHERE incident_id=? ORDER BY revision',(target,))]}
            kind=body.get('kind');rev=revision(body.get('expected_revision'));reason=name_value(body.get('reason'))
            if set(body)!= {'kind','expected_revision','reason'} or kind not in ('acknowledged','mitigation_recorded'):raise Fault(400,'invalid_update')
            if r['revision']!=rev:raise Fault(409,'stale_revision')
            if r['state']!='open':raise Fault(409,'transition_not_allowed')
            if kind=='acknowledged' and c.execute("SELECT 1 FROM incident_updates WHERE incident_id=? AND kind='acknowledged'",(target,)).fetchone():raise Fault(409,'already_acknowledged')
            if kind=='mitigation_recorded' and not c.execute("SELECT 1 FROM incident_updates WHERE incident_id=? AND kind='acknowledged'",(target,)).fetchone():raise Fault(409,'acknowledgement_required')
            c.execute('INSERT INTO incident_updates VALUES (?,?,?,?,?,?)',(uid(),target,a,kind,rev+1,now()));c.execute('UPDATE platform_incidents SET revision=revision+1,updated_at=? WHERE id=?',(now(),target));audit(c,a,'incident.'+kind,target,reason)
            return {'id':target,'revision':rev+1,'kind':kind,'state':'open'}
    def audit_page(self,token,after=0):
        if type(after) is not int or not 0<=after<=2**63-1:raise Fault(400,'invalid_cursor')
        with connect(self.path) as c:
            c.execute('BEGIN');self.p.actor(c,token,scope='audit.read')
            rows=[dict(r) for r in c.execute('SELECT * FROM platform_events WHERE seq>? ORDER BY seq LIMIT 101',(after,))];items=rows[:100]
            digest=hashlib.sha256(json.dumps(items,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()).hexdigest()
            return {'items':items,'after':after,'next_cursor':items[-1]['seq'] if items else after,'has_more':len(rows)>100,'sha256':digest,'scope':'local_page_checksum_not_external_attestation'}

B=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/privacy-cases(?:/([a-f0-9]{32}))?')
P=re.compile(r'/api/v1/platform/privacy-cases(?:/([a-f0-9]{32}))?')
R=re.compile(r'/api/v1/platform/policy-drafts/([a-f0-9]{32})/reviews')
I=re.compile(r'/api/v1/platform/incidents/([a-f0-9]{32})/updates')
A=re.compile(r'/api/v1/platform/audit-page/([0-9]{1,19})')
def dispatch(cfg,e,path,method, *, institutional_mfa=None):
    b=B.fullmatch(path);p=P.fullmatch(path);r=R.fullmatch(path);i=I.fullmatch(path);a=A.fullmatch(path)
    if not(b or p or r or i or a):return None
    allowed=('GET',) if a or (p and not p[1]) else ('POST',) if (b and b[2]) or (p and p[1]) else ('GET','POST')
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        auth=e.get('HTTP_AUTHORIZATION','');token=auth[7:] if auth.startswith('Bearer ') else None
        data=parse_body(e) if method=='POST' else None;s=Governance(cfg,institutional_mfa=institutional_mfa)
        result=s.cases(token,b[1],data,b[2]) if b else s.cases(token,None,data,p[1]) if p else s.reviews(token,r[1],data) if r else s.incident(token,i[1],data) if i else s.audit_page(token,int(a[1]))
        return '200 OK',result,[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type'}[ex.status],{'error':ex.code},[]
