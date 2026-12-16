"""PCOM B02 local onboarding; existing users, businesses and branches are authoritative.
No actual contact verification or address collection. All new profiles are private.
"""
import json, re, sqlite3
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from .identity import Identity, Fault, uid, now, audit, write, name_value, email_value, password_value, hash_password, digest
from .identity_security import session
from .db import connect
from .pcom import CLASSIFICATIONS, event, view, profile
from .http_json import read_json

LOCATION_KINDS=('private_inventory','warehouse','collection_point','physical_shop','mobile_service_area','virtual')
DEFAULT_KIND={'home':'private_inventory','mobile':'mobile_service_area','online':'virtual','physical':'physical_shop','multiple':'private_inventory'}
PROFILE_FIELDS=set(CLASSIFICATIONS)|{'country','business_name','timezone','request_key'}
ACCOUNT_FIELDS={'account_name','phone'}

def has_table(c,name):
    return c.execute('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=?',(name,)).fetchone() is not None

def managed_account(c,u):
    return has_table(c,'pcom_accounts') and c.execute('SELECT 1 FROM pcom_accounts WHERE user_id=?',(u,)).fetchone() is not None

def managed_profile(c,b):
    return has_table(c,'pcom_locations') and c.execute('SELECT 1 FROM pcom_locations WHERE business_id=? AND is_default=1',(b,)).fetchone() is not None

def timezone_value(v):
    try:
        if not isinstance(v,str) or len(v)>100: raise ValueError()
        ZoneInfo(v)
    except (ValueError,ZoneInfoNotFoundError): raise Fault(400,'invalid_timezone') from None
    return v

def account_values(d):
    n=name_value(d['account_name']); p=d['phone']
    if not isinstance(p,str) or not re.fullmatch(r'\+[1-9][0-9]{7,14}',p): raise Fault(400,'invalid_phone')
    return n,p

def profile_values(d):
    if any(not isinstance(d[k],str) or d[k] not in vals for k,vals in CLASSIFICATIONS.items()): raise Fault(400,'invalid_classification')
    if not isinstance(d['country'],str) or not re.fullmatch('[A-Z]{2}',d['country']): raise Fault(400,'invalid_country_code')
    if not isinstance(d['request_key'],str) or not re.fullmatch('[a-f0-9]{32,64}',d['request_key']): raise Fault(400,'invalid_request_key')
    return {**{k:d[k] for k in (*CLASSIFICATIONS,'country')},'business_name':name_value(d['business_name']),'timezone':timezone_value(d['timezone'])}

def location(c,u,b,kind,label,tz,default=False):
    # Generic branch labels may appear in existing public request/QR interfaces.
    # The private label and declared phone never enter branch or catalogue records.
    count=c.execute('SELECT COUNT(*) FROM branches WHERE business_id=?',(b,)).fetchone()[0]
    if count>=20: raise Fault(409,'pcom_location_limit')
    if not default:
        from .licensing import gate
        gate(c,b,quota='branches')
    branch=uid(); public_name='Operational location '+str(count+1)
    c.execute('INSERT INTO branches VALUES (?,?,?,?)',(branch,b,public_name,tz))
    c.execute('INSERT INTO pcom_locations VALUES (?,?,?,?,?,?)',(b,branch,kind,label,int(default),now()))
    audit(c,b,u,'pcom.location.create',branch)
    return branch

def location_view(c,b,branch):
    r=c.execute('SELECT l.*,br.name,br.timezone FROM pcom_locations l JOIN branches br ON br.business_id=l.business_id AND br.id=l.branch_id WHERE l.business_id=? AND l.branch_id=?',(b,branch)).fetchone()
    return {'id':r['branch_id'],'kind':r['kind'],'private_label':r['private_label'],'operational_label':r['name'],'timezone':r['timezone'],'is_default':bool(r['is_default']),'public_address':False,'pickup_enabled':False}

def result(c,b):
    r=c.execute('SELECT branch_id FROM pcom_locations WHERE business_id=? AND is_default=1',(b,)).fetchone()
    return {'id':b,'name':c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'role':'owner','participation':view(c,b),'default_location':location_view(c,b,r[0])}

def create(c,u,d,vals):
    key=digest(d['request_key']); fp=digest(json.dumps(vals,sort_keys=True,separators=(',',':')))
    old=c.execute('SELECT * FROM pcom_profile_creations WHERE user_id=? AND request_key=?',(u,key)).fetchone()
    if old:
        if old['fingerprint']!=fp: raise Fault(409,'request_key_conflict')
        Identity.membership(c,old['business_id'],u,('owner',))
        return result(c,old['business_id']),False
    if c.execute("SELECT COUNT(*) FROM memberships WHERE user_id=?",(u,)).fetchone()[0]>=100: raise Fault(409,'membership_limit')
    if c.execute('SELECT COUNT(*) FROM pcom_profile_creations WHERE user_id=?',(u,)).fetchone()[0]>=20: raise Fault(409,'pcom_profile_limit')
    b=uid(); c.execute('INSERT INTO businesses VALUES (?,?,?)',(b,vals['business_name'],now()))
    c.execute("INSERT INTO memberships VALUES (?,?,'owner',NULL)",(b,u)); audit(c,b,u,'business.create',b)
    c.execute('INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,?,?,?,?,?,1)',(b,*(vals[k] for k in (*CLASSIFICATIONS,'country'))))
    audit(c,b,u,'pcom.classify',b); event(c,b,'merchant',u,'classify','Atomic local onboarding')
    location(c,u,b,DEFAULT_KIND[vals['operating_model']],'Default operational location',vals['timezone'],True)
    c.execute('INSERT INTO pcom_profile_creations VALUES (?,?,?,?,?)',(u,key,fp,b,now()))
    return result(c,b),True

class CommercialIdentity:
    def __init__(self,cfg): self.path=cfg.database
    def register(self,d,ip):
        Identity(self.path).limit('register:'+ip,10)
        if set(d)!=PROFILE_FIELDS|ACCOUNT_FIELDS|{'email','password'}: raise Fault(400,'invalid_onboarding')
        n,p=account_values(d); vals=profile_values(d); e=email_value(d['email']); ph=hash_password(password_value(d['password'])); u=uid()
        with write(self.path) as c:
            try: c.execute('INSERT INTO users VALUES (?,?,?,?)',(u,e,ph,now()))
            except sqlite3.IntegrityError: raise Fault(409,'account_unavailable') from None
            c.execute('INSERT INTO pcom_accounts VALUES (?,?,?,?)',(u,n,p,now()))
            r,_=create(c,u,d,vals)
            return {'account_id':u,'profile':r,'contact_verified':False,'sign_in_required':True}
    def account(self,token):
        with connect(self.path) as c:
            c.execute('BEGIN'); u=session(c,token)['id']; r=c.execute('SELECT display_name,declared_phone FROM pcom_accounts WHERE user_id=?',(u,)).fetchone()
            return {'enrolled':r is not None,'account_name':r['display_name'] if r else None,'phone':r['declared_phone'] if r else None,'contact_verified':False}
    def profiles(self,token,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None: c.execute('BEGIN')
            u=session(c,token)['id']
            if d is None:
                rows=c.execute('SELECT b.id,b.name,m.role FROM businesses b JOIN memberships m ON b.id=m.business_id JOIN pcom_profiles p ON p.business_id=b.id WHERE m.user_id=? AND m.role IN (\'owner\',\'manager\') ORDER BY b.id LIMIT 100',(u,))
                return {'items':[dict(r)|{'participation':view(c,r['id']),'managed_locations':managed_profile(c,r['id'])} for r in rows]}
            if set(d)!=PROFILE_FIELDS|ACCOUNT_FIELDS: raise Fault(400,'invalid_onboarding')
            vals=profile_values(d); n,p=account_values(d)
            account=c.execute('SELECT * FROM pcom_accounts WHERE user_id=?',(u,)).fetchone()
            if account is None: c.execute('INSERT INTO pcom_accounts VALUES (?,?,?,?)',(u,n,p,now()))
            elif (n,p)!=(account['display_name'],account['declared_phone']): raise Fault(409,'account_details_mismatch')
            return create(c,u,d,vals)
    def locations(self,token,b,d=None):
        with write(self.path) if d is not None else connect(self.path) as c:
            if d is None: c.execute('BEGIN')
            u=session(c,token)['id']; Identity.membership(c,b,u,('owner',) if d is not None else ('owner','manager'))
            if profile(c,b) is None: raise Fault(409,'pcom_profile_required')
            if d is None:
                rows=c.execute('SELECT branch_id FROM pcom_locations WHERE business_id=? ORDER BY is_default DESC,created_at,branch_id',(b,)).fetchall()
                return {'items':[location_view(c,b,r[0]) for r in rows],'legacy_branches_require_review':not managed_profile(c,b)}
            if not managed_profile(c,b): raise Fault(409,'legacy_location_review_required')
            if set(d)!={'kind','private_label','timezone'} or not isinstance(d['kind'],str) or d['kind'] not in LOCATION_KINDS: raise Fault(400,'invalid_location')
            branch=location(c,u,b,d['kind'],name_value(d['private_label']),timezone_value(d['timezone']))
            return location_view(c,b,branch)

LOC=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/pcom/locations')
def dispatch(cfg,e,path,method):
    m=LOC.fullmatch(path); routes={'/api/v1/pcom/register':('POST',),'/api/v1/pcom/account':('GET',),'/api/v1/pcom/profiles':('GET','POST')}
    if not m and path not in routes:return None
    methods=('GET','POST') if m else routes[path]
    if method not in methods:return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(methods))]
    try:
        svc=CommercialIdentity(cfg); a=e.get('HTTP_AUTHORIZATION',''); token=a[7:] if a.startswith('Bearer ') else ''
        d=read_json(e) if method=='POST' else None
        if path.endswith('/register'): return '201 Created',svc.register(d,e.get('REMOTE_ADDR','local')),[]
        if path.endswith('/account'): return '200 OK',svc.account(token),[]
        if m: return ('201 Created' if d is not None else '200 OK'),svc.locations(token,m[1],d),[]
        r=svc.profiles(token,d)
        if d is not None:
            body,created=r; return ('201 Created' if created else '200 OK'),body,[]
        return '200 OK',r,[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}[ex.status],{'error':ex.code},[]
