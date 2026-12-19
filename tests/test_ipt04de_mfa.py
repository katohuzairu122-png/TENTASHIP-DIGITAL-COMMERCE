try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import base64
import concurrent.futures
import io
import json
import secrets
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.identity import Identity,Fault,digest
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.institutional_mfa import InstitutionalMFA,SeedCustody
from tcdc.platform import Platform
from tcdc.totp import code_at
from tcdc.backup import snapshot,rehearse

BASE=1800000000

class MFATests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name);self.cfg=Config('test',self.root/'runtime')
        migrate(self.cfg.database)
        self.key=secrets.token_bytes(32);self.s=InstitutionalMFA(self.cfg,self.key)
        self.identity=InstitutionalIdentity(self.cfg);self.email='institution@example.test'
        self.password='synthetic-password-123'
        self.d=self.identity.issue(self.email,'Reviewer','audit_reviewer')
        self.identity.confirm(self.d['enrollment'],self.password,'setup')
        self.clock=patch('tcdc.institutional_mfa.now',return_value=BASE)
        self.time=self.clock.start();self.addCleanup(self.clock.stop)
    def fault(self,code,action):
        with self.assertRaises(Fault) as e:action()
        self.assertEqual(e.exception.code,code)
    def start(self):
        grant=self.s.authorize(self.d['id'])
        out=self.s.start(self.email,self.password,grant['authorization'],'local')
        seed=base64.b32decode(out['seed_base32'])
        return out,seed
    def confirm(self):
        out,seed=self.start()
        result=self.s.confirm(self.email,self.password,out['confirmation'],code_at(seed,BASE//30),'local')
        self.assertTrue(result['mfa_enrolled']);self.assertNotIn('access_token',result)
        self.time.return_value=BASE+60
        return seed
    def login(self,seed):
        return self.s.login(self.email,self.password,code_at(seed,self.time.return_value//30),'local')['access_token']
    def call(self,path,method='POST',body=None,token=None,service=True):
        e={};setup_testing_defaults(e)
        raw=json.dumps(body or {}).encode() if method=='POST' else b''
        e.update(PATH_INFO=path,REQUEST_METHOD=method,CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)))
        e['wsgi.input']=io.BytesIO(raw)
        if token:e['HTTP_AUTHORIZATION']='Bearer '+token
        result=[]
        app=create_app(self.cfg,institutional_mfa=self.s if service else None)
        data=b''.join(app(e,lambda status,headers:result.append((status,headers))))
        return int(result[0][0].split()[0]),json.loads(data),dict(result[0][1])
    def test_explicit_grant_encryption_and_confirmation(self):
        self.fault('invalid_credentials',lambda:self.s.start(self.email,self.password,secrets.token_urlsafe(32),'local'))
        grant=self.s.authorize(self.d['id'])
        self.fault('invalid_credentials',lambda:self.s.start(self.email,'wrong-password-123',grant['authorization'],'local'))
        out=self.s.start(self.email,self.password,grant['authorization'],'local')
        seed=base64.b32decode(out['seed_base32'])
        with connect(self.cfg.database) as c:
            row=c.execute('SELECT encrypted_seed,setup_hash,state FROM institutional_mfa_factors').fetchone()
            self.assertEqual(row['state'],'pending')
            self.assertEqual(row['setup_hash'],digest(out['confirmation']))
            self.assertNotIn(seed,row['encrypted_seed'])
            self.assertNotIn(self.key,row['encrypted_seed'])
        self.fault('invalid_credentials',lambda:self.s.start(self.email,self.password,grant['authorization'],'local'))
        self.fault('invalid_credentials',lambda:self.s.login(self.email,self.password,code_at(seed,BASE//30),'local'))
        result=self.s.confirm(self.email,self.password,out['confirmation'],code_at(seed,BASE//30),'local')
        self.assertTrue(result['mfa_enrolled'])
        self.fault('invalid_credentials',lambda:self.s.confirm(self.email,self.password,out['confirmation'],code_at(seed,BASE//30),'local'))
        self.fault('transition_not_allowed',lambda:self.s.authorize(self.d['id']))
        self.fault('invalid_credentials',lambda:self.login(seed))
    def test_replay_single_winner_and_session_scope(self):
        seed=self.confirm()
        def task(_):
            try:return self.login(seed)
            except Fault as e:return e.code
        with concurrent.futures.ThreadPoolExecutor(2) as ex:results=list(ex.map(task,[1,2]))
        self.assertEqual(results.count('invalid_credentials'),1)
        token=next(x for x in results if x.startswith('tcdc_inst_'))
        self.assertFalse(self.s.status(token)['platform_authority'])
        self.fault('authentication_required',lambda:Identity(self.cfg.database).authenticate(token))
        self.fault('platform_authentication_required',lambda:Platform(self.cfg).read(token,'overview'))
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT token_hash FROM institutional_sessions').fetchone()[0],digest(token))
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_sessions').fetchone()[0],1)
        self.s.logout(token)
        self.fault('authentication_required',lambda:self.s.status(token))
    def test_custody_failure_and_disable(self):
        seed=self.confirm();token=self.login(seed)
        wrong=InstitutionalMFA(self.cfg,secrets.token_bytes(32))
        self.fault('institutional_unavailable',lambda:wrong.status(token))
        with connect(self.cfg.database) as c:
            value=c.execute('SELECT encrypted_seed FROM institutional_mfa_factors').fetchone()[0]
        self.fault('institutional_unavailable',lambda:SeedCustody(self.key).open('a'*32,value))
        with connect(self.cfg.database) as c:
            c.execute('UPDATE institutional_mfa_factors SET encrypted_seed=?',(value[:-1]+bytes([value[-1]^1]),))
        self.fault('institutional_unavailable',lambda:self.s.status(token))
        self.identity.disable(self.d['id'],2)
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_mfa_factors').fetchone()[0],0)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_sessions').fetchone()[0],0)
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM institutional_auth_events')
    def test_setup_expiry_and_session_expiry(self):
        grant=self.s.authorize(self.d['id']);self.time.return_value=grant['expires_at']
        self.fault('invalid_credentials',lambda:self.s.start(self.email,self.password,grant['authorization'],'local'))
        self.time.return_value=BASE+600
        grant=self.s.authorize(self.d['id'])
        out=self.s.start(self.email,self.password,grant['authorization'],'local')
        seed=base64.b32decode(out['seed_base32'])
        self.s.confirm(self.email,self.password,out['confirmation'],code_at(seed,(BASE+600)//30),'local')
        self.time.return_value=BASE+660
        t=self.login(seed);expiry=self.s.status(t)['expires_at']
        self.time.return_value=expiry
        self.fault('authentication_required',lambda:self.s.status(t))
    def test_http_and_restore(self):
        self.assertEqual(self.call('/api/v1/institutional/login',service=False)[0],403)
        seed=self.confirm()
        status,result,headers=self.call('/api/v1/institutional/login',body={'email':self.email,'password':self.password,'code':code_at(seed,(BASE+60)//30)})
        self.assertEqual(status,200);self.assertEqual(headers['Cache-Control'],'no-store')
        token=result['access_token']
        self.assertEqual(self.call('/api/v1/institutional/session',method='GET',token=token)[0],200)
        src=self.root/'backup';out=self.root/'restored'
        snapshot(self.cfg,src);rehearse(self.cfg,src,out)
        with connect(out/'rehearsal.sqlite3') as c:
            self.assertEqual(c.execute('SELECT state FROM institutional_accounts').fetchone()[0],'disabled')
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_mfa_factors').fetchone()[0],0)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_sessions').fetchone()[0],0)
            self.assertGreater(c.execute('SELECT COUNT(*) FROM institutional_auth_events').fetchone()[0],0)
        self.assertTrue(self.s.status(token)['mfa_authenticated'])
        self.assertEqual(self.call('/api/v1/institutional/logout',token=token)[0],200)
        self.assertEqual(self.call('/api/v1/institutional/session',method='GET',token=token)[0],401)
    def test_no_staging_or_workspace_mismatch(self):
        self.fault('institutional_unavailable',lambda:InstitutionalMFA(Config('staging',self.cfg.root),self.key))
        with self.assertRaises(ValueError):create_app(Config('test',self.root/'other'),institutional_mfa=self.s)
        with self.assertRaises(ValueError):SeedCustody(b'')
    def test_upgrade_from_0028(self):
        old=self.root/'historical';old.mkdir()
        for p in MIGRATIONS.glob('*.sql'):
            if p.name<'0029':(old/p.name).write_bytes(p.read_bytes())
        cfg=Config('test',self.root/'old-runtime')
        migrate(cfg.database,old)
        with connect(cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],28)
        migrate(cfg.database)
        with connect(cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
            self.assertEqual(c.execute('SELECT COUNT(*) FROM institutional_sessions').fetchone()[0],0)
