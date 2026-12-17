"""Local subscription governance and synthetic billing reconciliation; never charges or grants entitlements."""
import re
from .db import connect
from .identity import Identity, Fault, write, uid, now, name_value, audit
from .licensing import current, effective, plan, enforcement, gate
from .products import CURRENCIES
from .catalogue_api import body

class Subscriptions:
    def __init__(self,path): self.path=path
    def policy(self,strict,revision,operator,reason):
        if type(strict) is not bool or type(revision) is not int or revision<0: raise Fault(400,'invalid_policy')
        operator=name_value(operator); reason=name_value(reason)
        with write(self.path) as c:
            from .institutional_authority import legacy_operator
            legacy_operator(c,operator)
            if enforcement(c)['revision']!=revision: raise Fault(409,'stale_revision')
            c.execute('UPDATE licence_policy SET strict=?,revision=revision+1 WHERE id=1',(int(strict),))
            from .platform import audit as platform_audit
            platform_audit(c,operator,'licence.policy','strict='+str(strict),reason)
            return enforcement(c)
    @staticmethod
    def comparison(row):
        r=dict(row); r.pop('operator',None); r.pop('reason',None)
        return r|{'difference_minor':r['observed_minor']-r['expected_minor'],'result':'matched' if r['observed_minor']==r['expected_minor'] else 'discrepancy','synthetic_only':True,'settlement_verified':False}
    def rehearse(self,b,revision,reference,currency,expected,observed,operator,reason):
        if type(revision) is not int or revision<1 or not isinstance(currency,str) or currency not in CURRENCIES or any(type(n) is not int or not 0<=n<=10**12 for n in (expected,observed)): raise Fault(400,'invalid_rehearsal')
        if not isinstance(reference,str) or not re.fullmatch(r'SIM-[A-Za-z0-9_-]{1,64}',reference): raise Fault(400,'synthetic_reference_required')
        operator=name_value(operator); reason=name_value(reason)
        with write(self.path) as c:
            from .institutional_authority import legacy_operator
            legacy_operator(c,operator)
            old=c.execute('SELECT * FROM subscription_rehearsals WHERE business_id=? AND reference=?',(b,reference)).fetchone()
            if old:
                if (old['licence_revision'],old['currency'],old['expected_minor'],old['observed_minor'])!=(revision,currency,expected,observed): raise Fault(409,'idempotency_conflict')
                return self.comparison(old)
            row=current(c,b)
            if not row: raise Fault(404,'licence_not_found')
            if row['revision']!=revision: raise Fault(409,'stale_revision')
            key=uid();c.execute('INSERT INTO subscription_rehearsals VALUES (?,?,?,?,?,?,?,?,?,?)',(key,b,revision,reference,currency,expected,observed,operator,reason,now()))
            return self.comparison(c.execute('SELECT * FROM subscription_rehearsals WHERE id=?',(key,)).fetchone())
    def view(self,u,b):
        with connect(self.path) as c:
            c.execute('BEGIN');Identity.membership(c,b,u,('owner','manager'))
            r=current(c,b)
            drafts=[]
            for row in c.execute('SELECT id,licence_revision,kind,label,created_at FROM deployment_drafts WHERE business_id=? ORDER BY created_at DESC,id LIMIT 100',(b,)):
                d=dict(row);d['status']='draft_only' if r and effective(r)=='active' and d['licence_revision']==r['revision'] else 'stale';d['provisioned']=False;drafts.append(d)
            return {'enforcement':enforcement(c),'rehearsals':[self.comparison(x) for x in c.execute('SELECT * FROM subscription_rehearsals WHERE business_id=? ORDER BY created_at DESC,id LIMIT 100',(b,))],'deployment_drafts':drafts,'billing_live':False,'prices_approved':False,'automatic_renewal':False,'limit':100}
    def draft(self,u,b,data):
        if set(data)!={'kind','label','expected_revision'} or data['kind'] not in ('white_label','dedicated') or type(data['expected_revision']) is not int:raise Fault(400,'invalid_deployment_draft')
        label=name_value(data['label']); kind=data['kind']
        with write(self.path) as c:
            Identity.membership(c,b,u,('owner',));row=current(c,b)
            if not row: raise Fault(409,'licence_required')
            gate(c,b)
            if row['revision']!=data['expected_revision']: raise Fault(409,'stale_revision')
            p=plan(row['plan_id'])
            if not p['white_label_eligible'] or kind=='dedicated' and (not p['dedicated_eligible'] or row['deployment_mode']!='dedicated_requested'): raise Fault(409,'deployment_not_eligible')
            existing=c.execute('SELECT id,label FROM deployment_drafts WHERE business_id=? AND licence_revision=? AND kind=?',(b,row['revision'],kind)).fetchone()
            if existing:
                if existing['label']!=label:raise Fault(409,'deployment_draft_exists')
                return {'id':existing['id'],'status':'draft_only','provisioned':False}
            k=uid();c.execute('INSERT INTO deployment_drafts VALUES (?,?,?,?,?,?,?)',(k,b,row['revision'],kind,label,u,now()));audit(c,b,u,'deployment.draft',k)
            return {'id':k,'status':'draft_only','provisioned':False}

ROUTE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/subscription(?:/(deployment-drafts))?')
def dispatch(cfg,e,path,method):
    m=ROUTE.fullmatch(path)
    if not m:return None
    allowed=('POST',) if m[2] else ('GET',)
    if method not in allowed:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        a=e.get('HTTP_AUTHORIZATION',''); u=Identity(cfg.database).authenticate(a[7:] if a.startswith('Bearer ') else None)['id'];s=Subscriptions(cfg.database)
        return '200 OK',s.draft(u,m[1],body(e)) if m[2] else s.view(u,m[1]),[]
    except Fault as ex:return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',503:'Service Unavailable'}.get(ex.status,'Bad Request'),{'error':ex.code},[]
