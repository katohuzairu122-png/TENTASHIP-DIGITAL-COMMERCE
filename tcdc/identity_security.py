"""Local synthetic identity lifecycle. No mail delivery, production trust or MFA claims."""
import secrets
import re
from .db import connect
from .identity import Identity, Fault, digest, now, uid, write, audit, email_value, password_value, hash_password, active_session


def token_hash(token):
    if not isinstance(token,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',token):
        raise Fault(400,'invalid_challenge')
    return digest(token)


def session(c,token):
    return active_session(c,token)


def security_event(c,user,action):
    c.execute('INSERT INTO merchant_security_events VALUES (?,?,?,?)',(uid(),user,action,now()))


def verified(c,u):
    return c.execute('SELECT verified_at FROM identity_verifications WHERE user_id=?',(u,)).fetchone()


class IdentitySecurity:
    def __init__(self,path): self.path=path
    def issue_local(self,email,purpose):
        """Trusted OS operator delivers token manually to a synthetic test identity."""
        e=email_value(email)
        if purpose not in ('verify','recover'): raise Fault(400,'invalid_purpose')
        key=secrets.token_urlsafe(32)
        with write(self.path) as c:
            t=now()
            u=c.execute('SELECT id FROM users WHERE email=?',(e,)).fetchone()
            if not u: raise Fault(404,'not_found')
            if purpose=='recover' and not verified(c,u['id']): raise Fault(409,'verification_required')
            c.execute('UPDATE identity_challenges SET consumed_at=? WHERE user_id=? AND purpose=? AND consumed_at IS NULL',(t,u['id'],purpose))
            c.execute('INSERT INTO identity_challenges VALUES (?,?,?,?,NULL)',(digest(key),u['id'],purpose,t+900))
            security_event(c,u['id'],'challenge.'+purpose+'.issue')
        return {'challenge':key,'expires_at':t+900,'delivery':'local_operator_only'}
    def confirm(self,token,purpose,ip,password=None):
        Identity(self.path).limit('identity-confirm:'+ip,30)
        key=token_hash(token)
        if purpose not in ('verify','recover'): raise Fault(400,'invalid_purpose')
        with connect(self.path) as c:
            candidate=c.execute('SELECT user_id FROM identity_challenges WHERE token_hash=? AND purpose=? AND consumed_at IS NULL AND expires_at>?',(key,purpose,now())).fetchone()
        if not candidate:raise Fault(400,'invalid_challenge')
        Identity(self.path).limit('identity-confirm-user:'+candidate['user_id'],10)
        ph=hash_password(password_value(password)) if purpose=='recover' else None
        with write(self.path) as c:
            t=now(); r=c.execute('SELECT user_id FROM identity_challenges WHERE token_hash=? AND purpose=? AND consumed_at IS NULL AND expires_at>?',(key,purpose,t)).fetchone()
            if not r: raise Fault(400,'invalid_challenge')
            u=r['user_id']
            if c.execute('UPDATE identity_challenges SET consumed_at=? WHERE user_id=? AND purpose=? AND consumed_at IS NULL',(t,u,purpose)).rowcount!=1:
                raise Fault(400,'invalid_challenge')
            if purpose=='verify':
                c.execute("INSERT INTO identity_verifications VALUES (?,?,'local_operator_challenge') ON CONFLICT(user_id) DO NOTHING",(u,t))
            else:
                if not verified(c,u): raise Fault(409,'verification_required')
                c.execute('UPDATE users SET password_hash=? WHERE id=?',(ph,u))
                c.execute('DELETE FROM sessions WHERE user_id=?',(u,))
                c.execute('UPDATE identity_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL',(t,u))
            security_event(c,u,'challenge.'+purpose+'.confirm')
        return {'status':'confirmed','purpose':purpose,'production_email_verified':False}
    def status(self,token):
        with connect(self.path) as c:
            c.execute('BEGIN'); u=session(c,token); r=verified(c,u['id'])
            return {'local_challenge_verified':bool(r),'verified_at':r[0] if r else None,'production_email_verified':False,'active_sessions':c.execute('SELECT COUNT(*) FROM sessions WHERE user_id=? AND expires_at>?',(u['id'],now())).fetchone()[0]}
    def rotate(self,token):
        new=secrets.token_urlsafe(32)
        with write(self.path) as c:
            u=session(c,token); c.execute('DELETE FROM sessions WHERE token_hash=?',(digest(token),)); c.execute('INSERT INTO sessions VALUES (?,?,?)',(digest(new),u['id'],u['expires_at']))
            security_event(c,u['id'],'session.rotate')
        return {'access_token':new,'token_type':'Bearer','expires_at':u['expires_at']}
    def revoke_all(self,token):
        with write(self.path) as c:
            u=session(c,token); c.execute('DELETE FROM sessions WHERE user_id=?',(u['id'],)); c.execute("UPDATE identity_challenges SET consumed_at=? WHERE user_id=? AND purpose='recover' AND consumed_at IS NULL",(now(),u['id']))
            security_event(c,u['id'],'sessions.revoke_all')
        return {'status':'revoked'}
    def invite(self,token,b,email,role,branch):
        e=email_value(email)
        if role not in ('manager','staff') or (role=='manager' and branch is not None) or (role=='staff' and not isinstance(branch,str)): raise Fault(400,'invalid_membership')
        t=now(); key=secrets.token_urlsafe(32); ident=uid()
        with write(self.path) as c:
            u=session(c,token)['id']; Identity.membership(c,b,u,('owner',))
            if not verified(c,u): raise Fault(403,'verification_required')
            if branch is not None and not c.execute('SELECT 1 FROM branches WHERE business_id=? AND id=?',(b,branch)).fetchone(): raise Fault(400,'invalid_branch_scope')
            if c.execute('SELECT 1 FROM memberships m JOIN users u ON m.user_id=u.id WHERE m.business_id=? AND u.email=?',(b,e)).fetchone(): raise Fault(409,'membership_exists')
            c.execute("UPDATE staff_invitations SET state='revoked',closed_at=? WHERE business_id=? AND email=? AND state='pending'",(t,b,e))
            if c.execute("SELECT COUNT(*) FROM staff_invitations WHERE business_id=? AND state='pending' AND expires_at>?",(b,t)).fetchone()[0]>=100: raise Fault(409,'invitation_limit')
            c.execute("INSERT INTO staff_invitations VALUES (?,?,?,?,?,?,?,?,NULL,'pending')",(ident,digest(key),b,u,e,role,branch,t+86400)); audit(c,b,u,'invitation.issue',ident)
        return {'id':ident,'invitation':key,'expires_at':t+86400,'delivery':'local_manual_only'}
    def preview(self,token,invitation):
        key=token_hash(invitation)
        with connect(self.path) as c:
            c.execute('BEGIN'); u=session(c,token)
            r=c.execute("SELECT i.business_id,b.name AS business_name,i.role,i.branch_id,br.name AS branch_name,i.expires_at,i.inviter_id,i.email FROM staff_invitations i JOIN businesses b ON b.id=i.business_id LEFT JOIN branches br ON br.business_id=i.business_id AND br.id=i.branch_id WHERE i.token_hash=? AND i.state='pending' AND i.expires_at>?",(key,now())).fetchone()
            if not r or r['email']!=u['email']: raise Fault(404,'not_found')
            if not verified(c,u['id']): raise Fault(403,'verification_required')
            Identity.membership(c,r['business_id'],r['inviter_id'],('owner',))
            if not verified(c,r['inviter_id']): raise Fault(403,'verification_required')
            return {k:r[k] for k in ('business_id','business_name','role','branch_id','branch_name','expires_at')}
    def accept(self,token,invitation):
        key=token_hash(invitation)
        with write(self.path) as c:
            t=now(); u=session(c,token); r=c.execute("SELECT * FROM staff_invitations WHERE token_hash=? AND state='pending' AND expires_at>?",(key,t)).fetchone()
            if not r or r['email']!=u['email']: raise Fault(404,'not_found')
            if not verified(c,u['id']): raise Fault(403,'verification_required')
            Identity.membership(c,r['business_id'],r['inviter_id'],('owner',))
            if not verified(c,r['inviter_id']): raise Fault(403,'verification_required')
            if c.execute('SELECT 1 FROM memberships WHERE business_id=? AND user_id=?',(r['business_id'],u['id'])).fetchone(): raise Fault(409,'membership_exists')
            c.execute('INSERT INTO memberships VALUES (?,?,?,?)',(r['business_id'],u['id'],r['role'],r['branch_id']))
            c.execute("UPDATE staff_invitations SET state='accepted',closed_at=? WHERE id=?",(t,r['id'])); audit(c,r['business_id'],u['id'],'invitation.accept',r['id'])
        return {'status':'accepted','business_id':r['business_id'],'role':r['role'],'branch_id':r['branch_id']}
    def revoke_invite(self,token,b,ident):
        with write(self.path) as c:
            u=session(c,token)['id']; Identity.membership(c,b,u,('owner',))
            if c.execute("UPDATE staff_invitations SET state='revoked',closed_at=? WHERE business_id=? AND id=? AND state='pending'",(now(),b,ident)).rowcount!=1: raise Fault(404,'not_found')
            audit(c,b,u,'invitation.revoke',ident)
        return {'status':'revoked'}
    def list_invites(self,token,b):
        with connect(self.path) as c:
            c.execute('BEGIN'); u=session(c,token)['id']; Identity.membership(c,b,u,('owner',))
            return {'items':[dict(r) for r in c.execute('SELECT id,email,role,branch_id,expires_at,state,closed_at FROM staff_invitations WHERE business_id=? ORDER BY expires_at DESC,id LIMIT 100',(b,))]}
