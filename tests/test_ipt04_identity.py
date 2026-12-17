import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect
from tcdc.identity import Identity,Fault,password_matches,write
from tcdc.identity_security import IdentitySecurity
from tcdc.global_ops import authenticated
from tcdc.platform import Platform
from tcdc.totp import code_at,matching_counter,new_seed


class TotpPrimitiveTests(unittest.TestCase):
    def test_rfc6238_sha1_vectors(self):
        seed=b'12345678901234567890'
        for timestamp,expected in [(59,'94287082'),(1111111109,'07081804'),
                                   (1111111111,'14050471'),(1234567890,'89005924'),
                                   (2000000000,'69279037'),(20000000000,'65353130')]:
            self.assertEqual(code_at(seed,timestamp//30,digits=8),expected)

    def test_window_and_replay_candidate(self):
        seed=new_seed()
        self.assertEqual(len(seed),20)
        value=code_at(seed,100)
        self.assertEqual(matching_counter(seed,value,timestamp=3000),100)
        self.assertIsNone(matching_counter(seed,value,timestamp=3000,last_counter=101))
        # Test adjacent-step tolerance with a deterministic seed.
        seed=b'12345678901234567890'
        self.assertEqual(matching_counter(seed,code_at(seed,99),timestamp=3000),99)
        self.assertIsNone(matching_counter(seed,code_at(seed,95),timestamp=3000))
        self.assertIsNone(matching_counter(seed,'１２３４５６',timestamp=3000))
        self.assertIsNone(matching_counter(seed,123456,timestamp=3000))


class IdentityBoundaryTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.cfg=Config('test',self.root)
        migrate(self.cfg.database)
        self.i=Identity(self.cfg.database)
        self.s=IdentitySecurity(self.cfg.database)
        self.p='synthetic-password-123'
        self.u=self.i.register('boundary@example.test',self.p,'local')['id']
        self.t=self.i.login('boundary@example.test',self.p,'local')['access_token']

    def fault(self,code,action):
        with self.assertRaises(Fault) as err:action()
        self.assertEqual(err.exception.code,code)

    def test_shared_session_boundary(self):
        with connect(self.cfg.database) as c:
            self.assertEqual(authenticated(c,self.t),self.u)
            for value in ('short','x'*44,'\ud800'*43,'a'*42+'\n','tcdc_admin_'+'a'*43):
                self.fault('authentication_required',lambda:authenticated(c,value))
                self.fault('authentication_required',lambda:self.i.authenticate(value))
                self.fault('authentication_required',lambda:self.s.status(value))
        replacement=self.s.rotate(self.t)
        self.fault('authentication_required',lambda:self.i.authenticate(self.t))
        self.assertEqual(self.i.authenticate(replacement['access_token'])['id'],self.u)

    def test_corrupt_password_hash_denied(self):
        self.assertFalse(password_matches(self.p,'malformed'))
        with write(self.cfg.database) as c:c.execute('UPDATE users SET password_hash=? WHERE id=?',('broken',self.u))
        self.fault('invalid_credentials',lambda:self.i.login('boundary@example.test',self.p,'other'))

    def test_platform_credential_namespace(self):
        platform=Platform(self.cfg)
        admin=platform.provision('Synthetic auditor','auditor',1)
        self.fault('authentication_required',lambda:self.i.authenticate(admin['access_token']))
        self.fault('platform_authentication_required',lambda:platform.read(self.t,'overview'))
        self.fault('platform_authentication_required',lambda:platform.read('tcdc_admin_'+'\ud800'*43,'overview'))
        self.assertEqual(platform.read(admin['access_token'],'overview')['actor']['role'],'auditor')

    def test_cli_never_creates_missing_database_or_uses_staging(self):
        for environment in ('test','staging'):
            p=subprocess.run([sys.executable,'-m','tcdc.platform_cli','issue','--label','Synthetic',
                              '--role','auditor'],env=dict(os.environ,TCDC_ENV=environment,TCDC_DATA_DIR=str(self.root/'missing')),capture_output=True,timeout=10)
            self.assertNotEqual(p.returncode,0)
            self.assertFalse((self.root/'missing').exists())
