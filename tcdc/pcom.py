"""PCOM B01: opt-in local classifications and synthetic eligibility controls.
No real identity or legal evidence is collected, and payment activation is impossible.
"""
import json, re, sqlite3
from .db import connect
from .identity import Identity, Fault, write, audit, now, name_value
from .identity_security import session
from .http_json import read_json

CLASSIFICATIONS = {
    'legal_identity': ('individual','sole_proprietor','partnership','company','organization'),
    'workspace': ('personal','microbusiness','business','enterprise'),
    'operating_model': ('home','mobile','online','physical','multiple'),
    'activity': ('products','services','mixed','quotations'),
}
REVIEWS = ('contact_review','identity_review','eligibility_review')
CAPABILITIES = ('publication','orders','appointments','requests')

def profile(c,b):
    return c.execute('SELECT * FROM pcom_profiles WHERE business_id=?',(b,)).fetchone()

def allowed(c,b,capability):
    if capability not in CAPABILITIES: raise ValueError('unknown PCOM capability')
    r=profile(c,b)
    if r is not None and capability!='publication':
        from .pcom_operations import feature_allowed
        if not feature_allowed(c,b,'orders' if capability=='orders' else 'commercial_requests'):return False
    return r is None or bool(r[capability])

def require_capability(c,b,capability):
    if not allowed(c,b,capability): raise Fault(409,'pcom_'+capability+'_disabled')

def require_publication_approval(c,b):
    # Mirrors the database trigger so the fallback engine fails with a clear error: a legacy operator capability change is not an approval.
    try: p=profile(c,b)
    except sqlite3.OperationalError: return  # schema predates commercial profiles (historical upgrade fixtures)
    if p is None: return
    a=c.execute('SELECT 1 FROM publication_approvals a WHERE a.business_id=? AND a.business_approved=1 AND a.approved_activity=? AND a.menu_approved>=a.menu_gate',(b,p['activity'])).fetchone()
    if a is None: raise Fault(409,'publication_approval_required')

def request_capability(kind):
    return 'appointments' if kind=='appointment' else 'requests'

def view(c,b):
    r=profile(c,b)
    if r is None:
        return {'business_id':b,'enrolled':False,'revision':0,'legacy_local_compatibility':True,'production_authorized':False,'payment_enabled':False}
    return {'business_id':b,'enrolled':True,'revision':r['revision'],
            'classification':{k:r[k] for k in (*CLASSIFICATIONS,'country')},
            'local_reviews':{k:bool(r[k]) for k in REVIEWS},
            'local_capabilities':{k:bool(r[k]) for k in CAPABILITIES},
            'review_scope':'synthetic_local_only','production_identity_verified':False,
            'legal_eligibility_verified':False,'payment_enabled':False,'production_authorized':False}

def event(c,b,actor_kind,actor,action,reason):
    result=view(c,b)
    c.execute('INSERT INTO pcom_profile_events(business_id,revision,actor_kind,actor_id,action,reason,snapshot,created_at) VALUES (?,?,?,?,?,?,?,?)',
              (b,result['revision'],actor_kind,actor,action,reason,json.dumps(result,sort_keys=True),now()))
    return result

def withdraw(c,b,actor):
    # Do not republish automatically when a later review permits publication.
    rows=c.execute("SELECT id FROM catalogues WHERE business_id=? AND status='published'",(b,)).fetchall()
    for r in rows:
        c.execute("UPDATE catalogues SET status='draft',public_version=NULL,revision=revision+1 WHERE business_id=? AND id=?",(b,r['id']))
        audit(c,b,actor,'pcom.publication.withdraw',r['id'])

def revision(d):
    n=d.get('expected_revision')
    if type(n) is not int or n<0: raise Fault(400,'invalid_revision')
    return n

class PCOM:
    def __init__(self,cfg, *, institutional_mfa=None): self.cfg=cfg; self.path=cfg.database; self.institutional_mfa=institutional_mfa
    def merchant(self,token,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None: c.execute('BEGIN')
            u=session(c,token)['id']
            Identity.membership(c,b,u,('owner',) if d is not None else ('owner','manager'))
            if d is None: return view(c,b)
            if set(d)!=set(CLASSIFICATIONS)|{'country','expected_revision'}: raise Fault(400,'invalid_classification')
            rev=revision(d)
            if any(not isinstance(d[k],str) or d[k] not in choices for k,choices in CLASSIFICATIONS.items()): raise Fault(400,'invalid_classification')
            country=d['country']
            # Pilot code only, not an authoritative country registry or legal authorization.
            if not isinstance(country,str) or not re.fullmatch('[A-Z]{2}',country): raise Fault(400,'invalid_country_code')
            r=profile(c,b)
            if (r['revision'] if r else 0)!=rev: raise Fault(409,'stale_revision')
            vals=tuple(d[k] for k in CLASSIFICATIONS)+(country,)
            if r is None:
                if c.execute("SELECT 1 FROM catalogues WHERE business_id=? AND status='published'",(b,)).fetchone(): raise Fault(409,'withdraw_before_enrolment')
                c.execute('INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,?,?,?,?,?,1)',(b,*vals))
            else:
                if vals==tuple(r[k] for k in (*CLASSIFICATIONS,'country')): raise Fault(409,'unchanged_classification')
                # Workspace presentation alone is not legal or commercial eligibility.
                if all(d[k]==r[k] for k in ('legal_identity','operating_model','activity','country')):
                    c.execute('UPDATE pcom_profiles SET workspace=?,revision=revision+1 WHERE business_id=?',(d['workspace'],b))
                else:
                    withdraw(c,b,u)
                    c.execute('UPDATE pcom_profiles SET legal_identity=?,workspace=?,operating_model=?,activity=?,country=?,revision=revision+1,contact_review=0,identity_review=0,eligibility_review=0,publication=0,orders=0,appointments=0,requests=0 WHERE business_id=?',(*vals,b))
            audit(c,b,u,'pcom.classify',b)
            return event(c,b,'merchant',u,'classify','Local classification updated')
    def institutional(self,token,b,d=None):
        from .platform import Platform, audit as platform_audit
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None: c.execute('BEGIN')
            actor=Platform(self.cfg,institutional_mfa=self.institutional_mfa).actor(c,token,mutate=True,scope='pcom.write')['id']
            r=profile(c,b)
            if r is None: raise Fault(404,'not_found')
            if d is None: return view(c,b)
            if set(d)!=set(REVIEWS)|set(CAPABILITIES)|{'expected_revision','reason'}: raise Fault(400,'invalid_review')
            rev=revision(d); reason=name_value(d['reason'])
            if r['revision']!=rev: raise Fault(409,'stale_revision')
            if any(type(d[k]) is not bool for k in (*REVIEWS,*CAPABILITIES)): raise Fault(400,'invalid_review')
            if d['identity_review'] and not d['contact_review'] or d['eligibility_review'] and not d['identity_review'] or d['publication'] and not d['eligibility_review'] or any(d[k] for k in CAPABILITIES[1:]) and not d['publication']:
                raise Fault(409,'review_prerequisites_required')
            if d['publication'] and not r['publication']:
                a=c.execute('SELECT 1 FROM publication_approvals WHERE business_id=? AND business_approved=1 AND approved_activity=?',(b,r['activity'])).fetchone()
                if a is None: raise Fault(409,'review_required')
            if not d['publication']:
                # Operator credentials are not users; use platform audit for institutional action.
                c.execute("UPDATE catalogues SET status='draft',public_version=NULL,revision=revision+1 WHERE business_id=? AND status='published'",(b,))
            c.execute('UPDATE pcom_profiles SET contact_review=?,identity_review=?,eligibility_review=?,publication=?,orders=?,appointments=?,requests=?,revision=revision+1 WHERE business_id=?',(*(int(d[k]) for k in (*REVIEWS,*CAPABILITIES)),b))
            platform_audit(c,actor,'pcom.review',b,reason)
            return event(c,b,'operator',actor,'review',reason)

MERCHANT=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/pcom')
INSTITUTION=re.compile(r'/api/v1/platform/pcom/([a-f0-9]{32})')
def dispatch(cfg,e,path,method, *, institutional_mfa=None):
    m=MERCHANT.fullmatch(path); p=INSTITUTION.fullmatch(path)
    if not (m or p): return None
    if method not in ('GET','PUT'): return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow','GET, PUT')]
    a=e.get('HTTP_AUTHORIZATION',''); token=a[7:] if a.startswith('Bearer ') else ''
    try:
        svc=PCOM(cfg,institutional_mfa=institutional_mfa); result=(svc.merchant if m else svc.institutional)(token,(m or p)[1],read_json(e) if method=='PUT' else None)
        return '200 OK',result,[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
