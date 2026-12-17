import io
import json
import secrets
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import connect,migrate
from tcdc.identity import Fault
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.institutional_mfa import InstitutionalMFA
from tcdc.institutional_authority import named_mode
from tcdc.platform import Platform
from tcdc.backup import snapshot,rehearse
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt04fg_acceptance import run,enroll,login,BASE


class AuthorityTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name);self.cfg=Config('test',self.root/'runtime')
        migrate(self.cfg.database)
    def test_integrated_http_and_permission_matrix(self):
        result=run(self.cfg)
        self.assertEqual(result['status'],'PASS')
        self.assertEqual(result['permission_cases'],70)
        self.assertEqual(len(result['checks']),7)
        self.assertFalse(result['production_ready'])
    def test_restore_retains_boundary_and_erases_credentials(self):
        s=InstitutionalMFA(self.cfg,secrets.token_bytes(32));ident=InstitutionalIdentity(self.cfg)
        old=Platform(self.cfg).provision('Legacy','operator',1)
        with patch('tcdc.institutional_mfa.now',return_value=BASE) as clock:
            a=enroll(ident,s,'operator');clock.return_value+=60;t=login(s,a,clock)
            s.activate_authority(t)
            src=self.root/'backup';out=self.root/'restore'
            snapshot(self.cfg,src);rehearse(self.cfg,src,out)
            with connect(out/'rehearsal.sqlite3') as c:
                self.assertTrue(named_mode(c))
                self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_sessions').fetchone()[0],0)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_mfa_factors').fetchone()[0],0)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM platform_credentials WHERE revoked_at IS NULL').fetchone()[0],0)
                self.assertEqual(c.execute('SELECT state FROM institutional_accounts').fetchone()[0],'disabled')
                with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM platform_events')
            self.assertTrue(s.status(t)['platform_authority'])
    def test_unknown_mode_fails_closed(self):
        p=Platform(self.cfg);d=p.provision('Legacy','operator',1)
        with connect(self.cfg.database) as c:c.execute("INSERT INTO system_metadata VALUES ('institutional_authority_mode','invalid')")
        for fn in (lambda:p.read(d['access_token'],'overview'),lambda:p.provision('Blocked','auditor',1)):
            with self.assertRaises(Fault) as e:fn()
            self.assertEqual(e.exception.code,'institutional_unavailable')
