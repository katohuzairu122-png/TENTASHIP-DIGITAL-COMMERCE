"""Offline owner-run reissue tests: real planner SQL, isolated SQLite fixture; no Cloudflare calls."""
import hashlib
import json
import pathlib
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
PLAN = ROOT / 'scripts/staging-exec-admin/plan.mjs'
SCHEMA = """
CREATE TABLE system_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT INTO system_metadata VALUES('product','TCDC');
CREATE TABLE institutional_accounts(id TEXT PRIMARY KEY,email TEXT UNIQUE,label TEXT,role TEXT,state TEXT,password_hash TEXT,enrollment_hash TEXT,enrollment_expires_at INTEGER,revision INTEGER,created_at INTEGER);
CREATE TABLE institutional_identity_events(id TEXT PRIMARY KEY,account_id TEXT,actor TEXT,action TEXT,revision INTEGER,created_at INTEGER);
"""
def run_node(*args):
    return subprocess.run(['node',str(PLAN),*map(str,args)],capture_output=True,text=True)

class InstitutionalReissue(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.old, self.oldsql = self.plan('issue','owner@example.invalid','Platform owner','operator')
        self.db.executescript(self.oldsql)
        self.id = self.old['expected']['id']

    def plan(self, action, *args):
        dest = pathlib.Path(tempfile.mkdtemp(dir=self.root))
        r = run_node('plan',dest,action,*args)
        self.assertEqual(r.returncode,0,r.stderr)
        p = json.loads((dest/'plan.json').read_text())
        sql = (dest/'apply.sql').read_text()
        self.assertNotIn(p['secret']['value'],r.stdout+r.stderr+sql)
        p['dest'] = dest
        return p,sql

    def verified(self,p):
        r=run_node('verify-reissue-query',p['dest'])
        self.assertEqual(r.returncode,0,r.stderr)
        self.assertNotIn(p['secret']['value'],r.stdout+r.stderr)
        return self.db.execute(r.stdout).fetchone()[0]

    def test_replace_preserves_identity_and_revokes_old_hash(self):
        new,sql = self.plan('reissue',self.id,'1')
        self.assertNotEqual(new['secret']['value'],self.old['secret']['value'])
        self.db.executescript(sql)
        row = self.db.execute("SELECT id,email,label,role,state,password_hash,enrollment_hash,enrollment_expires_at-unixepoch(),revision FROM institutional_accounts").fetchone()
        self.assertEqual(row[:6],(self.id,'owner@example.invalid','Platform owner','operator','pending_enrollment',None))
        self.assertEqual(row[6],hashlib.sha256(new['secret']['value'].encode()).hexdigest())
        self.assertNotEqual(row[6],hashlib.sha256(self.old['secret']['value'].encode()).hexdigest())
        self.assertTrue(895<=row[7]<=900);self.assertEqual(row[8],2)
        self.assertEqual(self.verified(new),1)
        self.assertEqual(self.db.execute("SELECT action,revision FROM institutional_identity_events ORDER BY revision").fetchall(),[('account.issue',1),('account.reissue',2)])

    def test_concurrent_stale_plan_is_not_verified(self):
        a,sa=self.plan('reissue',self.id,'1'); b,sb=self.plan('reissue',self.id,'1')
        self.db.executescript(sa);self.db.executescript(sb)
        self.assertEqual(self.verified(a),1);self.assertEqual(self.verified(b),0)
        self.assertEqual(self.db.execute("SELECT count(*) FROM institutional_identity_events WHERE action='account.reissue'").fetchone()[0],1)

    def test_wrong_state_expiry_and_quarantine(self):
        a,sa=self.plan('reissue',self.id,'1')
        self.db.execute("UPDATE institutional_accounts SET state='pending_mfa'")
        self.db.executescript(sa);self.assertEqual(self.verified(a),0)
        self.db.execute("UPDATE institutional_accounts SET state='pending_enrollment'")
        self.db.execute("INSERT INTO system_metadata VALUES('restore_quarantine','1')")
        self.db.executescript(sa);self.assertEqual(self.verified(a),0)
        self.db.execute("DELETE FROM system_metadata WHERE key='restore_quarantine'")
        self.db.executescript(sa);self.assertEqual(self.verified(a),1)
        self.db.execute("UPDATE institutional_accounts SET enrollment_expires_at=unixepoch()-1")
        self.assertEqual(self.verified(a),0)

    def test_invalid_input_fails_without_plan(self):
        for i,(account,rev) in enumerate([('x','1'),(self.id,'0'),(self.id,'1.0'),(self.id,'9007199254740991')]):
            dest=self.root/str(i)
            r=run_node('plan',dest,'reissue',account,rev)
            self.assertNotEqual(r.returncode,0)
            self.assertFalse((dest/'plan.json').exists())

    def test_reveal_consumes_private_plan(self):
        a,sql=self.plan('reissue',self.id,'1')
        self.db.executescript(sql);self.assertEqual(self.verified(a),1)
        r=run_node('reveal',a['dest'])
        self.assertEqual(r.returncode,0)
        self.assertIn(a['secret']['value'],r.stdout)
        self.assertFalse((a['dest']/'plan.json').exists())
        self.assertFalse((a['dest']/'apply.sql').exists())
        self.assertNotEqual(run_node('reveal',a['dest']).returncode,0)

if __name__=='__main__':unittest.main()
