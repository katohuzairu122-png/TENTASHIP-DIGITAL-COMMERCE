"""Synthetic named institutional MFA and explicit workspace authority transition."""
import base64
import hmac
import re
import secrets
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag
from .db import connect, restore_quarantined
from .release import schema_ready
from .identity import Fault, Identity, uid, digest, now, write, email_value, password_value, password_matches
from .institutional_identity import guard
from .totp import new_seed, matching_counter

PREFIX='tcdc_inst_'
SETUP_SECONDS=600
SESSION_SECONDS=900


def challenge_hash(value):
    if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',value):
        raise Fault(401,'invalid_credentials')
    return digest(value)


def auth_event(c,account,action):
    c.execute('INSERT INTO institutional_auth_events VALUES (?,?,?,?)',(uid(),account,action,now()))


class SeedCustody:
    """Explicit caller-held 256-bit key; never persisted, derived from password or logged."""
    def __init__(self,key):
        if not isinstance(key,bytes) or len(key)!=32:
            raise ValueError('Explicit 256-bit custody key required')
        self._cipher=AESGCM(key)
    def seal(self,account,seed):
        nonce=secrets.token_bytes(12)
        return b'\x01'+nonce+self._cipher.encrypt(nonce,seed,b'TCDC:institutional:totp:v1:'+account.encode('ascii'))
    def open(self,account,value):
        try:
            value=bytes(value)
            if len(value)!=49 or value[0]!=1:raise ValueError()
            seed=self._cipher.decrypt(value[1:13],value[13:],b'TCDC:institutional:totp:v1:'+account.encode('ascii'))
            if len(seed)!=20:raise ValueError()
            return seed
        except (InvalidTag,TypeError,ValueError,UnicodeError):
            raise Fault(403,'institutional_unavailable') from None


class InstitutionalMFA:
    def __init__(self,cfg,key):
        self.cfg=cfg;self.path=cfg.database;self.custody=SeedCustody(key)
        if cfg.environment!='test' or not schema_ready(self.path) or restore_quarantined(self.path):
            raise Fault(403,'institutional_unavailable')
    def assert_config(self,cfg):
        if (cfg.environment!='test' or cfg.root.resolve()!=self.cfg.root.resolve()
                or cfg.database!=self.path or getattr(cfg.database,'pool',None) is not getattr(self.path,'pool',None)):
            raise ValueError('Institutional MFA workspace mismatch')
    def activate_authority(self,token):
        from .institutional_authority import activate
        return activate(self,token)
    def authorize(self,account):
        """Trusted local operator grants first enrollment. Never resets confirmed factor."""
        token=secrets.token_urlsafe(32)
        with write(self.path) as c:
            guard(c);t=now()
            a=c.execute('SELECT state FROM institutional_accounts WHERE id=?',(account,)).fetchone()
            if not a or a['state']!='pending_mfa':raise Fault(409,'transition_not_allowed')
            f=c.execute('SELECT state,setup_expires_at FROM institutional_mfa_factors WHERE account_id=?',(account,)).fetchone()
            if f and (f['state']=='confirmed' or f['setup_expires_at']>t):
                raise Fault(409,'transition_not_allowed')
            if f:c.execute('DELETE FROM institutional_mfa_factors WHERE account_id=?',(account,))
            c.execute("INSERT INTO institutional_mfa_factors VALUES (?,'authorized',NULL,?,?,NULL,-1)",(account,digest(token),t+SETUP_SECONDS))
            auth_event(c,account,'factor.authorize')
        return {'authorization':token,'expires_at':t+SETUP_SECONDS,'access_enabled':False}
    def _primary(self,email,password,ip):
        e=email_value(email);p=password_value(password)
        with connect(self.path) as c:guard(c)
        limiter=Identity(self.path)
        limiter.limit('institutional-mfa-ip:'+ip,30)
        limiter.limit('institutional-mfa-account:'+e,10)
        with connect(self.path) as c:
            a=c.execute('SELECT id,password_hash,state,revision FROM institutional_accounts WHERE email=?',(e,)).fetchone()
        stored=a['password_hash'] if a else None
        valid=password_matches(p,stored)
        if not a or a['state']!='pending_mfa' or not valid:raise Fault(401,'invalid_credentials')
        return dict(a)
    def _current(self,c,a):
        guard(c)
        row=c.execute('SELECT password_hash,state,revision FROM institutional_accounts WHERE id=?',(a['id'],)).fetchone()
        if (not row or row['state']!='pending_mfa' or row['revision']!=a['revision']
                or not hmac.compare_digest(row['password_hash'],a['password_hash'])):
            raise Fault(401,'invalid_credentials')
    def start(self,email,password,authorization,ip):
        a=self._primary(email,password,ip);key=challenge_hash(authorization)
        seed=new_seed();token=secrets.token_urlsafe(32);encrypted=self.custody.seal(a['id'],seed)
        with write(self.path) as c:
            self._current(c,a);t=now()
            result=c.execute("UPDATE institutional_mfa_factors SET state='pending',encrypted_seed=?,setup_hash=?,setup_expires_at=? WHERE account_id=? AND state='authorized' AND setup_hash=? AND setup_expires_at>?",
                             (encrypted,digest(token),t+SETUP_SECONDS,a['id'],key,t))
            if result.rowcount!=1:raise Fault(401,'invalid_credentials')
            auth_event(c,a['id'],'factor.start')
        return {'seed_base32':base64.b32encode(seed).decode('ascii'),'confirmation':token,
                'expires_at':t+SETUP_SECONDS,'period':30,'digits':6,'algorithm':'SHA1','access_enabled':False}
    def confirm(self,email,password,confirmation,code,ip):
        a=self._primary(email,password,ip);key=challenge_hash(confirmation)
        with write(self.path) as c:
            self._current(c,a);t=now()
            row=c.execute("SELECT encrypted_seed FROM institutional_mfa_factors WHERE account_id=? AND state='pending' AND setup_hash=? AND setup_expires_at>?",(a['id'],key,t)).fetchone()
            if not row:raise Fault(401,'invalid_credentials')
            counter=matching_counter(self.custody.open(a['id'],row[0]),code,timestamp=t)
            if counter is None:raise Fault(401,'invalid_credentials')
            if c.execute("UPDATE institutional_mfa_factors SET state='confirmed',setup_hash=NULL,setup_expires_at=NULL,confirmed_at=?,last_counter=? WHERE account_id=? AND state='pending' AND setup_hash=?",
                         (t,counter,a['id'],key)).rowcount!=1:raise Fault(401,'invalid_credentials')
            auth_event(c,a['id'],'factor.confirm')
        return {'mfa_enrolled':True,'access_enabled':False,'login_required':True}
    def login(self,email,password,code,ip):
        a=self._primary(email,password,ip);token=PREFIX+secrets.token_urlsafe(32)
        with write(self.path) as c:
            self._current(c,a);t=now()
            row=c.execute("SELECT encrypted_seed,last_counter FROM institutional_mfa_factors WHERE account_id=? AND state='confirmed'",(a['id'],)).fetchone()
            if not row:raise Fault(401,'invalid_credentials')
            counter=matching_counter(self.custody.open(a['id'],row[0]),code,timestamp=t,last_counter=row[1])
            if counter is None:raise Fault(401,'invalid_credentials')
            if c.execute("UPDATE institutional_mfa_factors SET last_counter=? WHERE account_id=? AND state='confirmed' AND last_counter<?",(counter,a['id'],counter)).rowcount!=1:
                raise Fault(401,'invalid_credentials')
            c.execute('DELETE FROM institutional_sessions WHERE expires_at<=?',(t,))
            c.execute('DELETE FROM institutional_sessions WHERE account_id=?',(a['id'],))
            c.execute('INSERT INTO institutional_sessions VALUES (?,?,?,?,?)',(digest(token),a['id'],a['revision'],t,t+SESSION_SECONDS))
            auth_event(c,a['id'],'session.issue')
            from .institutional_authority import named_mode
            enabled=named_mode(c)
        return {'access_token':token,'token_type':'Bearer','expires_at':t+SESSION_SECONDS,
                'scope':'institutional.platform.scoped' if enabled else 'institutional.session.self','platform_authority':enabled}
    def _session(self,c,token):
        guard(c)
        if not isinstance(token,str) or not re.fullmatch(r'tcdc_inst_[A-Za-z0-9_-]{43}',token):
            raise Fault(401,'authentication_required')
        row=c.execute("SELECT a.id,a.email,a.label,a.role,s.expires_at,f.encrypted_seed FROM institutional_sessions s JOIN institutional_accounts a ON a.id=s.account_id JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE s.token_hash=? AND s.expires_at>? AND s.account_revision=a.revision AND a.state='pending_mfa' AND f.state='confirmed'",(digest(token),now())).fetchone()
        if not row:raise Fault(401,'authentication_required')
        self.custody.open(row['id'],row['encrypted_seed'])
        return row
    def status(self,token):
        with connect(self.path) as c:
            c.execute('BEGIN');r=self._session(c,token)
            from .institutional_authority import named_mode,SCOPES
            enabled=named_mode(c)
            return {**{k:r[k] for k in ('id','email','label','role','expires_at')},
                    'mfa_authenticated':True,'scope':'institutional.session.self','platform_authority':enabled,
                    'permissions':sorted(SCOPES[r['role']]) if enabled else []}
    def logout(self,token):
        with write(self.path) as c:
            r=self._session(c,token)
            c.execute('DELETE FROM institutional_sessions WHERE token_hash=?',(digest(token),))
            auth_event(c,r['id'],'session.revoke')
        return {'status':'revoked'}
