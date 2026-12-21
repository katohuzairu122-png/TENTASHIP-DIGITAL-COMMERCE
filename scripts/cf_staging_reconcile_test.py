"""Run with python scripts/cf_staging_reconcile_test.py; no remote access."""
import sqlite3
import unittest
from cf_staging_reconcile import migrations, local_baseline, reconcile, receipt_sql

class StagingReconciliation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ms=migrations()
    def setUp(self):
        self.db=local_baseline(self.ms)
    def tearDown(self):
        self.db.close()
    def query(self,sqls):
        return [[dict(r) for r in self.db.execute(s)] for s in sqls]
    def test_pristine(self):
        r=reconcile(self.query,self.ms)
        self.assertEqual(r["tables"],97)
        self.assertEqual(r["migration_count"],33)
        self.assertFalse(r["remote_mutations"])
        self.db.executescript(receipt_sql(self.ms))
        self.assertEqual(self.db.execute("SELECT count(*) FROM schema_migrations").fetchone()[0],33)
        with self.assertRaisesRegex(ValueError,"schema mismatch"):
            reconcile(self.query,self.ms)
    def test_registered(self):
        ns = "a"*32
        self.db.executescript(receipt_sql(self.ms))
        self.db.execute("INSERT INTO system_metadata VALUES ('worker_namespace',?)",(ns,))
        report=reconcile(self.query,self.ms,registered_namespace=ns)
        self.assertEqual(report["tables"],98)
        self.assertTrue(report["receipts_verified"])
        with self.assertRaisesRegex(ValueError,"seed mismatch"):
            reconcile(self.query,self.ms,registered_namespace="b"*32)
        self.db.execute("UPDATE schema_migrations SET sha256=? WHERE version=?",
                        ("0"*64,self.ms[0]["name"]))
        with self.assertRaisesRegex(ValueError,"receipt checksum mismatch"):
            reconcile(self.query,self.ms,registered_namespace=ns)
    def test_receipt_tampering(self):
        ns = "a"*32
        def registered():
            self.db.execute("DELETE FROM schema_migrations")
            self.db.executemany("INSERT INTO schema_migrations(version,sha256) VALUES (?,?)",[(m["name"],m["digest"]) for m in self.ms])
            self.db.execute("INSERT OR REPLACE INTO system_metadata VALUES ('worker_namespace',?)",(ns,))
        self.db.executescript(receipt_sql(self.ms))
        self.db.execute("INSERT INTO system_metadata VALUES ('worker_namespace',?)",(ns,))
        self.db.execute("DELETE FROM schema_migrations WHERE version=?",(self.ms[5]["name"],))
        with self.assertRaisesRegex(ValueError,"non-pristine table: schema_migrations|receipt checksum mismatch"):
            reconcile(self.query,self.ms,registered_namespace=ns)
        registered()
        self.db.execute("INSERT INTO schema_migrations(version,sha256) VALUES ('0099_extra.sql',?)",("1"*64,))
        with self.assertRaisesRegex(ValueError,"non-pristine table: schema_migrations|receipt checksum mismatch"):
            reconcile(self.query,self.ms,registered_namespace=ns)
        registered()
        self.db.execute("UPDATE schema_migrations SET sha256=? WHERE version=?",("f"*64,self.ms[-1]["name"]))
        with self.assertRaisesRegex(ValueError,"receipt checksum mismatch"):
            reconcile(self.query,self.ms,registered_namespace=ns)
        registered()
        self.assertTrue(reconcile(self.query,self.ms,registered_namespace=ns)["receipts_verified"])
    def test_wrong_seed(self):
        self.db.execute("UPDATE system_metadata SET value='wrong' WHERE key='product'")
        with self.assertRaisesRegex(ValueError,"seed mismatch"):
            reconcile(self.query,self.ms)
    def test_altered_ddl(self):
        self.db.execute("CREATE TABLE unexpected(id TEXT)")
        with self.assertRaisesRegex(ValueError,"schema mismatch"):
            reconcile(self.query,self.ms)
    def test_existing_namespace(self):
        self.db.execute("INSERT INTO system_metadata VALUES ('worker_namespace','fixture')")
        with self.assertRaisesRegex(ValueError,"non-pristine table"):
            reconcile(self.query,self.ms)

if __name__=="__main__":
    unittest.main()
