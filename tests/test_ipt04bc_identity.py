try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import concurrent.futures
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from unittest.mock import patch
from tcdc.config import Config
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.identity import Identity,Fault,digest,password_matches
from tcdc.identity_security import IdentitySecurity
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.platform import Platform
from tcdc.app import create_app
from tcdc.backup import snapshot,rehearse


class NamedIdentityTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        self.root=Path(temp.name);self.cfg=Config('test',self.root/'runtime')
        migrate(self.cfg.database)
        self.s=InstitutionalIdentity(self.cfg);self.p='synthetic-password-123'
    def fault(self,code,action):
        with self.assertRaises(Fault) as e:action()
        self.assertEqual(e.exception.code,code)
    def issue(self,email='institution@example.test'):
        return self.s.issue(email,'Synthetic reviewer','audit_reviewer')
    def call(self,body):
        env={};setup_testing_defaults(env)
        raw=json.dumps(body).encode()
        env.update(PATH_INFO='/api/v1/institutional/enrollment/confirm',REQUEST_METHOD='POST',
                   CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)))
        env['wsgi.input']=io.BytesIO(raw);result=[]
        data=b''.join(create_app(self.cfg)(env,lambda s,h:result.append(s)))
        return int(result[0].split()[0]),json.loads(data)
    def test_named_enrollment_no_authority(self):
        d=self.issue()
        self.fault('institutional_account_exists',lambda:self.issue('INSTITUTION@example.test'))
        with connect(self.cfg.database) as c:
            r=c.execute('SELECT * FROM institutional_accounts').fetchone()
            self.assertEqual(r['enrollment_hash'],digest(d['enrollment']))
            self.assertIsNone(r['password_hash'])
        code,out=self.call({'enrollment':d['enrollment'],'password':self.p})
        self.assertEqual(code,200);self.assertEqual(out['state'],'pending_mfa')
        self.assertFalse(out['access_enabled']);self.assertNotIn('access_token',out)
        self.assertEqual(self.call({'enrollment':d['enrollment'],'password':self.p})[0],400)
        self.fault('invalid_credentials',lambda:Identity(self.cfg.database).login('institution@example.test',self.p,'local'))
        self.fault('platform_authentication_required',lambda:Platform(self.cfg).read(d['enrollment'],'overview'))
        with connect(self.cfg.database) as c:
            r=c.execute('SELECT * FROM institutional_accounts').fetchone()
            self.assertTrue(password_matches(self.p,r['password_hash']))
            self.assertIsNone(r['enrollment_hash'])
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_identity_events').fetchone()[0],2)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0],0)
        self.assertNotIn('password_hash',str(self.s.list()))
    def test_supersession_expiry_disable(self):
        a=self.issue();b=self.s.reissue(a['id'],1)
        self.fault('invalid_enrollment',lambda:self.s.confirm(a['enrollment'],self.p,'local'))
        self.fault('stale_revision',lambda:self.s.disable(a['id'],1))
        with patch('tcdc.institutional_identity.now',return_value=b['expires_at']):
            self.fault('invalid_enrollment',lambda:self.s.confirm(b['enrollment'],self.p,'local'))
        result=self.s.disable(a['id'],2)
        self.assertEqual(result['state'],'disabled')
        self.fault('transition_not_allowed',lambda:self.s.reissue(a['id'],3))
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT enrollment_hash,password_hash FROM institutional_accounts').fetchone()[:],(None,None))
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM institutional_identity_events')
    def test_single_winner(self):
        d=self.issue()
        def task(n):
            try:self.s.confirm(d['enrollment'],self.p+str(n),'local');return 'ok'
            except Fault as e:return e.code
        with concurrent.futures.ThreadPoolExecutor(2) as ex:
            self.assertEqual(sorted(ex.map(task,[1,2])),['invalid_enrollment','ok'])
    def test_restore_invalidates_named_identity(self):
        d=self.issue();self.s.confirm(d['enrollment'],self.p,'local')
        src=self.root/'backup';out=self.root/'restored'
        snapshot(self.cfg,src);rehearse(self.cfg,src,out)
        with connect(out/'rehearsal.sqlite3') as c:
            r=c.execute('SELECT state,password_hash,enrollment_hash,revision FROM institutional_accounts').fetchone()
            self.assertEqual(tuple(r),('disabled',None,None,3))
            self.assertEqual(c.execute("SELECT COUNT(*) FROM institutional_identity_events WHERE actor='offline_restore'").fetchone()[0],1)
        self.assertEqual(self.s.list()['items'][0]['state'],'pending_mfa')
    def test_merchant_audit_and_recovery(self):
        i=Identity(self.cfg.database);s=IdentitySecurity(self.cfg.database)
        u=i.register('merchant@example.test',self.p,'local')['id']
        t=i.login('merchant@example.test',self.p,'local')['access_token']
        verify=s.issue_local('merchant@example.test','verify')['challenge'];s.confirm(verify,'verify','local')
        recovery=s.issue_local('merchant@example.test','recover')['challenge']
        s.confirm(recovery,'recover','local',self.p+'new')
        self.fault('authentication_required',lambda:i.authenticate(t))
        with connect(self.cfg.database) as c:
            rows=[tuple(x) for x in c.execute('SELECT user_id,action FROM merchant_security_events ORDER BY action')]
            self.assertEqual(len(rows),4);self.assertTrue(all(x[0]==u for x in rows))
            self.assertNotIn(recovery,str(rows))
            with self.assertRaises(sqlite3.IntegrityError):c.execute('UPDATE merchant_security_events SET action=\'changed\'')
    def test_environment_and_upgrade(self):
        self.fault('institutional_unavailable',lambda:InstitutionalIdentity(Config('staging',self.cfg.root)))
        old=self.root/'migrations';old.mkdir()
        for f in MIGRATIONS.glob('*.sql'):
            if f.name<'0028':(old/f.name).write_bytes(f.read_bytes())
        db=self.root/'old.sqlite3';migrate(db,old)
        user=Identity(db).register('old@example.test',self.p,'local')['id']
        migrate(db)
        with connect(db) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
            self.assertEqual(c.execute('SELECT id FROM users').fetchone()[0],user)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_accounts').fetchone()[0],0)
