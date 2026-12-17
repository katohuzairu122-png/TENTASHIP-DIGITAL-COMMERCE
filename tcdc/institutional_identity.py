"""Named institutional identity enrollment; synthetic only, no login or MFA grant."""
import re
import secrets
import sqlite3
from .db import connect, restore_quarantined
from .release import schema_ready
from .identity import Fault, Identity, uid, digest, now, write, email_value, name_value, password_value, hash_password

ROLES=frozenset(('operator','auditor','incident_responder','privacy_reviewer','audit_reviewer'))


def guard(c):
    if c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone():
        raise Fault(403,'institutional_unavailable')


def event(c,ident,actor,action,rev):
    c.execute('INSERT INTO institutional_identity_events VALUES (?,?,?,?,?,?)',(uid(),ident,actor,action,rev,now()))


def expected_revision(value):
    if type(value) is not int or value<1:raise Fault(400,'invalid_revision')
    return value


class InstitutionalIdentity:
    def __init__(self,cfg):
        self.cfg=cfg;self.path=cfg.database
        if cfg.environment!='test' or not schema_ready(self.path) or restore_quarantined(self.path):
            raise Fault(403,'institutional_unavailable')

    def issue(self,email,label,role):
        # OS operator only: not mounted on HTTP. Account creation conveys no authority.
        email=email_value(email);label=name_value(label)
        if not isinstance(role,str) or role not in ROLES:raise Fault(400,'invalid_role')
        ident=uid();key=secrets.token_urlsafe(32)
        with write(self.path) as c:
            guard(c);t=now()
            if c.execute('SELECT 1 FROM institutional_accounts WHERE email=?',(email,)).fetchone():
                raise Fault(409,'institutional_account_exists')
            if c.execute('SELECT COUNT(*) FROM institutional_accounts').fetchone()[0]>=1000:
                raise Fault(409,'institutional_account_limit')
            c.execute("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_enrollment',NULL,?,?,1,?)",
                      (ident,email,label,role,digest(key),t+900,t))
            event(c,ident,'local_os','account.issue',1)
        return {'id':ident,'enrollment':key,'expires_at':t+900,'revision':1,
                'state':'pending_enrollment','access_enabled':False}

    def reissue(self,ident,revision):
        rev=expected_revision(revision);key=secrets.token_urlsafe(32)
        with write(self.path) as c:
            guard(c);t=now()
            r=c.execute('SELECT state,revision FROM institutional_accounts WHERE id=?',(ident,)).fetchone()
            if not r:raise Fault(404,'not_found')
            if r['revision']!=rev:raise Fault(409,'stale_revision')
            if r['state']!='pending_enrollment':raise Fault(409,'transition_not_allowed')
            c.execute('UPDATE institutional_accounts SET enrollment_hash=?,enrollment_expires_at=?,revision=revision+1 WHERE id=?',(digest(key),t+900,ident))
            event(c,ident,'local_os','account.reissue',rev+1)
        return {'id':ident,'enrollment':key,'expires_at':t+900,'revision':rev+1,'access_enabled':False}

    def confirm(self,token,password,ip):
        # Possession of a synthetic enrollment credential is not real email verification.
        Identity(self.path).limit('institutional-enroll-ip:'+ip,30)
        if not isinstance(token,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',token):
            raise Fault(400,'invalid_enrollment')
        key=digest(token)
        with connect(self.path) as c:
            r=c.execute("SELECT id FROM institutional_accounts WHERE enrollment_hash=? AND state='pending_enrollment' AND enrollment_expires_at>?",(key,now())).fetchone()
        if not r:raise Fault(400,'invalid_enrollment')
        Identity(self.path).limit('institutional-enroll-account:'+r['id'],8)
        ph=hash_password(password_value(password))
        with write(self.path) as c:
            guard(c);t=now()
            r=c.execute("SELECT id,revision FROM institutional_accounts WHERE enrollment_hash=? AND state='pending_enrollment' AND enrollment_expires_at>?",(key,t)).fetchone()
            if not r:raise Fault(400,'invalid_enrollment')
            if c.execute("UPDATE institutional_accounts SET state='pending_mfa',password_hash=?,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=? AND revision=? AND enrollment_hash=?",(ph,r['id'],r['revision'],key)).rowcount!=1:
                raise Fault(400,'invalid_enrollment')
            event(c,r['id'],r['id'],'account.enrollment_confirm',r['revision']+1)
        return {'id':r['id'],'state':'pending_mfa','revision':r['revision']+1,
                'access_enabled':False,'production_email_verified':False}

    def disable(self,ident,revision):
        rev=expected_revision(revision)
        with write(self.path) as c:
            guard(c)
            r=c.execute('SELECT state,revision FROM institutional_accounts WHERE id=?',(ident,)).fetchone()
            if not r:raise Fault(404,'not_found')
            if r['revision']!=rev:raise Fault(409,'stale_revision')
            if r['state']=='disabled':raise Fault(409,'transition_not_allowed')
            c.execute("UPDATE institutional_accounts SET state='disabled',password_hash=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=?",(ident,))
            c.execute('DELETE FROM institutional_sessions WHERE account_id=?',(ident,))
            c.execute('DELETE FROM institutional_mfa_factors WHERE account_id=?',(ident,))
            event(c,ident,'local_os','account.disable',rev+1)
        return {'id':ident,'state':'disabled','revision':rev+1,'access_enabled':False}

    def list(self):
        with connect(self.path) as c:
            c.execute('BEGIN');guard(c)
            return {'items':[dict(r) for r in c.execute('SELECT id,email,label,role,state,revision,created_at FROM institutional_accounts ORDER BY id LIMIT 100')],'access_enabled':False}
