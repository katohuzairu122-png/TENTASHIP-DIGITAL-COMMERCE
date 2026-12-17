"""Local identity/tenant domain; no email delivery or production trust claims."""
import hashlib, hmac, re, secrets, time, uuid, sqlite3
from contextlib import contextmanager
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from .db import connect

class Fault(Exception):
    def __init__(self,status,code): self.status=status; self.code=code

def uid(): return uuid.uuid4().hex
def digest(value): return hashlib.sha256(value.encode()).hexdigest()
def now(): return int(time.time())
def email_value(v):
    if not isinstance(v,str) or len(v)>254 or any(ord(x)<32 or 0xD800<=ord(x)<=0xDFFF for x in v) or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',v.strip()): raise Fault(400,'invalid_email')
    return v.strip().lower()
def name_value(v):
    if not isinstance(v,str) or not 1<=len(v.strip())<=120 or any(ord(x)<32 or 0xD800<=ord(x)<=0xDFFF for x in v): raise Fault(400,'invalid_name')
    return v.strip()
def password_value(v):
    if not isinstance(v,str) or not 12<=len(v)<=128 or any(0xD800<=ord(x)<=0xDFFF for x in v): raise Fault(400,'invalid_password')
    return v

def hash_password(p,salt=None):
    salt=secrets.token_hex(16) if salt is None else salt
    return salt+':'+hashlib.scrypt(p.encode(),salt=bytes.fromhex(salt),n=16384,r=8,p=1,dklen=32).hex()

def password_matches(p,stored):
    # Malformed legacy/corrupted hashes must fail closed, not throw a 500 or skip work.
    valid=isinstance(stored,str) and re.fullmatch(r'[0-9a-f]{32}:[0-9a-f]{64}',stored) is not None
    candidate=stored if valid else '0'*32+':'+'0'*64
    matched=hmac.compare_digest(hash_password(p,candidate.split(':')[0]),candidate)
    return bool(valid and matched)

def session_hash(token):
    if not isinstance(token,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',token):
        raise Fault(401,'authentication_required')
    return digest(token)

def active_session(c,token):
    row=c.execute('SELECT u.id,u.email,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',(session_hash(token),now())).fetchone()
    if not row:raise Fault(401,'authentication_required')
    return row

@contextmanager
def write(path):
    with connect(path) as c:
        c.execute('BEGIN IMMEDIATE')
        try: yield c; c.commit()
        except BaseException: c.rollback(); raise

def audit(c,business,actor,action,target):
    c.execute('INSERT INTO identity_audit VALUES (?,?,?,?,?,?)',(uid(),business,actor,action,target,now()))

class Identity:
    def __init__(self,path): self.path=path
    def limit(self,bucket,maximum,period=900):
        # Persist failed-attempt counter independently of the auth transaction.
        key=digest(bucket); t=now()
        with write(self.path) as c:
            c.execute('DELETE FROM auth_limits WHERE window_start < ?',(t-3600,))
            r=c.execute('SELECT * FROM auth_limits WHERE bucket=?',(key,)).fetchone()
            if r and t-r['window_start']<period:
                if r['attempts']>=maximum: raise Fault(429,'rate_limited')
                c.execute('UPDATE auth_limits SET attempts=attempts+1 WHERE bucket=?',(key,))
            else: c.execute('INSERT INTO auth_limits VALUES (?,?,1) ON CONFLICT(bucket) DO UPDATE SET window_start=excluded.window_start,attempts=excluded.attempts',(key,t))
    def register(self,email,password,ip):
        self.limit('register:'+ip,10); e=email_value(email); p=password_value(password); u=uid(); ph=hash_password(p)
        with write(self.path) as c:
            try: c.execute('INSERT INTO users VALUES (?,?,?,?)',(u,e,ph,now()))
            except sqlite3.IntegrityError: raise Fault(409,'account_unavailable')
        return {'id':u,'email':e}
    def login(self,email,password,ip):
        self.limit('login-ip:'+ip,30); e=email_value(email); p=password_value(password); self.limit('login-account:'+e,8)
        with connect(self.path) as c: user=c.execute('SELECT * FROM users WHERE email=?',(e,)).fetchone()
        stored=user['password_hash'] if user else '0'*32+':'+'0'*64
        if not password_matches(p,stored) or not user: raise Fault(401,'invalid_credentials')
        token=secrets.token_urlsafe(32); expiry=now()+3600
        with write(self.path) as c:
            # Reject an authentication verified against a password changed concurrently.
            current=c.execute('SELECT password_hash FROM users WHERE id=?',(user['id'],)).fetchone()
            if not current or not hmac.compare_digest(current[0],stored): raise Fault(401,'invalid_credentials')
            c.execute('DELETE FROM sessions WHERE expires_at<=?',(now(),))
            c.execute('INSERT INTO sessions VALUES (?,?,?)',(digest(token),user['id'],expiry))
        return {'access_token':token,'token_type':'Bearer','expires_at':expiry}
    def authenticate(self,token):
        with connect(self.path) as c:
            row=active_session(c,token)
            return {'id':row['id'],'email':row['email']}
    def logout(self,token):
        with write(self.path) as c: c.execute('DELETE FROM sessions WHERE token_hash=?',(session_hash(token),))
    @staticmethod
    def membership(c,b,u,roles=None):
        row=c.execute('SELECT role,branch_id FROM memberships WHERE business_id=? AND user_id=?',(b,u)).fetchone()
        if not row: raise Fault(404,'not_found')
        if roles and row['role'] not in roles: raise Fault(403,'forbidden')
        return row
    def businesses(self,u):
        with connect(self.path) as c: return [dict(r) for r in c.execute('SELECT b.id,b.name,m.role,m.branch_id FROM businesses b JOIN memberships m ON b.id=m.business_id WHERE m.user_id=? ORDER BY b.id LIMIT 100',(u,))]
    def create_business(self,u,name):
        b=uid(); name=name_value(name)
        with write(self.path) as c:
            from .pcom_identity import managed_account
            if managed_account(c,u): raise Fault(409,'pcom_onboarding_required')
            c.execute('INSERT INTO businesses VALUES (?,?,?)',(b,name,now()))
            c.execute('INSERT INTO memberships VALUES (?,?,\'owner\',NULL)',(b,u)); audit(c,b,u,'business.create',b)
        return {'id':b,'name':name,'role':'owner'}
    def branches(self,u,b):
        with connect(self.path) as c:
            c.execute('BEGIN'); m=self.membership(c,b,u)
            return [dict(r) for r in c.execute('SELECT id,name,timezone FROM branches WHERE business_id=? AND (CAST(? AS TEXT) IS NULL OR id=?) ORDER BY id LIMIT 100',(b,m['branch_id'],m['branch_id']))]
    def create_branch(self,u,b,name,timezone):
        name=name_value(name)
        try:
            if not isinstance(timezone,str) or len(timezone)>100: raise ValueError()
            ZoneInfo(timezone)
        except (ValueError,ZoneInfoNotFoundError): raise Fault(400,'invalid_timezone')
        branch=uid()
        with write(self.path) as c:
            self.membership(c,b,u,('owner','manager'))
            from .pcom_identity import managed_profile
            if managed_profile(c,b): raise Fault(409,'pcom_location_required')
            from .licensing import gate
            gate(c,b,quota="branches")
            c.execute('INSERT INTO branches VALUES (?,?,?,?)',(branch,b,name,timezone)); audit(c,b,u,'branch.create',branch)
        return {'id':branch,'name':name,'timezone':timezone}
    def staff(self,u,b):
        with connect(self.path) as c:
            c.execute('BEGIN'); self.membership(c,b,u,('owner','manager'))
            return [dict(r) for r in c.execute('SELECT m.user_id,u.email,m.role,m.branch_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.business_id=? ORDER BY m.user_id LIMIT 100',(b,))]
    def grant(self,u,b,target,role,branch):
        if not isinstance(target,str) or role not in ('manager','staff'): raise Fault(400,'invalid_membership')
        if (role=='manager' and branch is not None) or (role=='staff' and not isinstance(branch,str)): raise Fault(400,'invalid_branch_scope')
        with write(self.path) as c:
            self.membership(c,b,u,('owner',))
            if not c.execute('SELECT id FROM users WHERE id=?',(target,)).fetchone(): raise Fault(404,'not_found')
            if branch is not None and not c.execute('SELECT id FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(): raise Fault(400,'invalid_branch_scope')
            existing=c.execute('SELECT role FROM memberships WHERE business_id=? AND user_id=?',(b,target)).fetchone()
            if existing and existing['role']=='owner': raise Fault(403,'owner_protected')
            c.execute('INSERT INTO memberships VALUES (?,?,?,?) ON CONFLICT(business_id,user_id) DO UPDATE SET role=excluded.role,branch_id=excluded.branch_id',(b,target,role,branch)); audit(c,b,u,'membership.grant',target)
        return {'user_id':target,'role':role,'branch_id':branch}
    def revoke(self,u,b,target):
        with write(self.path) as c:
            self.membership(c,b,u,('owner',)); m=self.membership(c,b,target)
            if m['role']=='owner': raise Fault(403,'owner_protected')
            c.execute('DELETE FROM memberships WHERE business_id=? AND user_id=?',(b,target)); audit(c,b,u,'membership.revoke',target)
