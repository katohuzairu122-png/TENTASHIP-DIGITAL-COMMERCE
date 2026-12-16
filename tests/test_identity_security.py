import unittest,tempfile,concurrent.futures
from pathlib import Path
from unittest.mock import patch
from tcdc.config import Config
from tcdc.db import migrate,connect
from tcdc.identity import Identity,Fault,digest,now,password_matches
from tcdc.identity_security import IdentitySecurity
from tcdc.platform import Platform
from tcdc.backup import snapshot,rehearse

class SecurityTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);self.root=Path(temp.name);self.cfg=Config('test',self.root/'runtime');migrate(self.cfg.database);self.i=Identity(self.cfg.database);self.s=IdentitySecurity(self.cfg.database);self.p='synthetic-password-123'
        self.u,self.t=self.user('owner');self.b=self.i.create_business(self.u,'Synthetic')['id'];self.branch=self.i.create_branch(self.u,self.b,'Main','UTC')['id']
    def user(self,name):
        email=name+'@example.test';u=self.i.register(email,self.p,name)['id'];return u,self.i.login(email,self.p,name)['access_token']
    def verify(self,name):
        k=self.s.issue_local(name+'@example.test','verify')['challenge'];self.s.confirm(k,'verify','local');return k
    def fail(self,code,fn,*args):
        with self.assertRaises(Fault) as e:fn(*args)
        self.assertEqual(e.exception.code,code)
    def test_local_verification_single_use(self):
        self.assertFalse(self.s.status(self.t)['local_challenge_verified']);k=self.verify('owner');d=self.s.status(self.t);self.assertTrue(d['local_challenge_verified']);self.assertFalse(d['production_email_verified']);self.fail('invalid_challenge',self.s.confirm,k,'verify','local')
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT token_hash FROM identity_challenges').fetchone()[0],digest(k))
    def test_challenge_supersession_expiry_and_purpose(self):
        a=self.s.issue_local('owner@example.test','verify')['challenge'];b=self.s.issue_local('owner@example.test','verify')['challenge'];self.fail('invalid_challenge',self.s.confirm,a,'verify','local');self.fail('invalid_challenge',self.s.confirm,b,'recover','local',self.p)
        with connect(self.cfg.database) as c:c.execute('UPDATE identity_challenges SET expires_at=0')
        self.fail('invalid_challenge',self.s.confirm,b,'verify','local')
    def test_reset_requires_verification_and_revokes_all(self):
        self.fail('verification_required',self.s.issue_local,'owner@example.test','recover');self.verify('owner');other=self.i.login('owner@example.test',self.p,'other')['access_token'];k=self.s.issue_local('owner@example.test','recover')['challenge'];new='new-password-123456';self.s.confirm(k,'recover','local',new)
        for t in [self.t,other]:self.fail('authentication_required',self.i.authenticate,t)
        self.fail('invalid_credentials',self.i.login,'owner@example.test',self.p,'new');self.assertTrue(self.i.login('owner@example.test',new,'new')['access_token']);self.fail('invalid_challenge',self.s.confirm,k,'recover','local',new)
    def test_reset_concurrent_single_winner(self):
        self.verify('owner');k=self.s.issue_local('owner@example.test','recover')['challenge']
        def job(n):
            try:self.s.confirm(k,'recover','local',f'new-password-{n}-12345');return 'ok'
            except Fault as e:return e.code
        with concurrent.futures.ThreadPoolExecutor(2) as ex:self.assertEqual(sorted(ex.map(job,[1,2])),['invalid_challenge','ok'])
    def test_login_password_change_race(self):
        self.verify('owner');k=self.s.issue_local('owner@example.test','recover')['challenge']
        def matches(p,stored):
            self.s.confirm(k,'recover','local','new-password-123456');return password_matches(p,stored)
        with patch('tcdc.identity.password_matches',side_effect=matches):self.fail('invalid_credentials',self.i.login,'owner@example.test',self.p,'race')
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0],0)
    def test_rotation_revocation_expiry(self):
        t=self.s.rotate(self.t);self.fail('authentication_required',self.i.authenticate,self.t);self.assertEqual(self.i.authenticate(t['access_token'])['id'],self.u);self.s.revoke_all(t['access_token']);self.fail('authentication_required',self.s.rotate,t['access_token'])
    def test_invite_verified_consent_branch_scope(self):
        v,t=self.user('staff');self.fail('verification_required',self.s.invite,self.t,self.b,'staff@example.test','staff',self.branch);self.verify('owner');d=self.s.invite(self.t,self.b,'staff@example.test','staff',self.branch);self.assertEqual(self.i.businesses(v),[]);self.fail('verification_required',self.s.accept,t,d['invitation']);self.verify('staff');preview=self.s.preview(t,d['invitation']);self.assertEqual(preview['business_name'],'Synthetic');self.assertEqual(preview['branch_name'],'Main');r=self.s.accept(t,d['invitation']);self.assertEqual(r['branch_id'],self.branch);self.assertEqual(self.i.branches(v,self.b)[0]['id'],self.branch);self.fail('not_found',self.s.accept,t,d['invitation']);self.assertNotIn(d['invitation'],str(self.s.list_invites(self.t,self.b)))
    def test_invite_wrong_recipient_revoked_and_cross_tenant(self):
        v,t=self.user('staff');w,z=self.user('other');self.verify('owner');self.verify('staff');self.verify('other');other=self.i.create_business(w,'Other')['id'];otherbranch=self.i.create_branch(w,other,'Other','UTC')['id'];self.fail('invalid_branch_scope',self.s.invite,self.t,self.b,'staff@example.test','staff',otherbranch);d=self.s.invite(self.t,self.b,'staff@example.test','manager',None);self.fail('not_found',self.s.preview,z,d['invitation']);self.fail('not_found',self.s.accept,z,d['invitation']);self.fail('not_found',self.s.revoke_invite,z,self.b,d['id']);self.s.revoke_invite(self.t,self.b,d['id']);self.fail('not_found',self.s.accept,t,d['invitation'])
    def test_invite_reissue_and_membership_conflict(self):
        v,t=self.user('staff');self.verify('owner');self.verify('staff');d=self.s.invite(self.t,self.b,'staff@example.test','manager',None);e=self.s.invite(self.t,self.b,'staff@example.test','staff',self.branch);self.fail('not_found',self.s.accept,t,d['invitation']);self.i.grant(self.u,self.b,v,'manager',None);self.fail('membership_exists',self.s.accept,t,e['invitation'])
    def test_invitation_concurrent_accept(self):
        v,t=self.user('staff');self.verify('owner');self.verify('staff');d=self.s.invite(self.t,self.b,'staff@example.test','manager',None)
        def job(n):
            try:self.s.accept(t,d['invitation']);return 'ok'
            except Fault as e:return e.code
        with concurrent.futures.ThreadPoolExecutor(2) as ex:self.assertEqual(sorted(ex.map(job,[1,2])),['not_found','ok'])
    def test_invalid_unicode(self):
        self.fail('invalid_email',self.i.register,'bad\ud800@example.test',self.p,'local');self.fail('invalid_password',self.i.register,'x@example.test','password-\ud800-123456','local');self.fail('invalid_challenge',self.s.confirm,'x'*32+'\ud800','verify','local')
    def test_admin_rotation_preserves_role(self):
        p=Platform(self.cfg);a=p.provision('Audit','auditor',30);b=p.rotate(a['id'],30);self.assertEqual(b['role'],'auditor');self.fail('platform_authentication_required',p.read,a['access_token'],'overview');self.assertEqual(p.read(b['access_token'],'overview')['actor']['role'],'auditor');self.fail('not_found',p.rotate,a['id'],30)
    def test_restore_invalidates_new_secrets(self):
        self.verify('owner');k=self.s.issue_local('owner@example.test','recover')['challenge'];d=self.s.invite(self.t,self.b,'staff@example.test','manager',None);src=self.root/'snapshot';out=self.root/'restore';snapshot(self.cfg,src);rehearse(self.cfg,src,out)
        with connect(out/'rehearsal.sqlite3') as c:self.assertIsNotNone(c.execute('SELECT consumed_at FROM identity_challenges WHERE token_hash=?',(digest(k),)).fetchone()[0]);self.assertEqual(c.execute('SELECT state FROM staff_invitations WHERE id=?',(d['id'],)).fetchone()[0],'revoked')
        with connect(self.cfg.database) as c:self.assertIsNone(c.execute('SELECT consumed_at FROM identity_challenges WHERE token_hash=?',(digest(k),)).fetchone()[0]);self.assertEqual(c.execute('SELECT state FROM staff_invitations WHERE id=?',(d['id'],)).fetchone()[0],'pending')
