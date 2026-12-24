import os, sqlite3, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from scripts.ipt02_compile_schema import compile_schema
from tcdc.db import migrate,connect
from tcdc.pg_rehearsal import PG_MIGRATIONS,migration_manifest,source_tables,fingerprint,identifier,connect as pg_connect

class PgFoundationTests(unittest.TestCase):
    def test_compiled_history(self):
        result=compile_schema();self.assertEqual(len(result),42)
        for name,sql in result.items():self.assertEqual((PG_MIGRATIONS/name).read_bytes(),sql.encode())
        self.assertEqual(len(migration_manifest()),42)
        self.assertIn('IS DISTINCT FROM',result['0007_qr.sql'])
        self.assertIn('GREATEST',result['0027_pcom_operations.sql'])
        self.assertIn('tcdc_nocase(name)',result['0003_catalogue.sql'])
    def test_guard_before_driver_or_network(self):
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaisesRegex(ValueError,'Explicit'):pg_connect()
        with patch.dict(os.environ,{'TCDC_ENV':'test','TCDC_PG_REHEARSAL':'1','DATABASE_URL':'unexpected'},clear=True):
            with self.assertRaisesRegex(ValueError,'Ambient'):pg_connect()
    def test_fk_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'db';migrate(p)
            with connect(p) as c:
                tables=source_tables(c);self.assertEqual(len(tables),119)
                for t in tables:
                    for fk in c.execute('PRAGMA foreign_key_list('+identifier(t)+')'):self.assertLess(tables.index(fk[2]),tables.index(t))
    def test_fingerprint_preserves_exact_type_and_bytes(self):
        a=[(1,'a',b'\x00',None),(2,'b',b'\x01',None)]
        self.assertEqual(fingerprint(a),fingerprint(reversed(a)))
        self.assertNotEqual(fingerprint(a),fingerprint([(1,'a','00',None),a[1]]))
        self.assertNotEqual(fingerprint([(1,)]),fingerprint([('1',)]))
        with self.assertRaises(ValueError):fingerprint([(1.0,)])
    def test_identifier_rejects_sql(self):
        self.assertEqual(identifier('commercial_requests'),'"commercial_requests"')
        with self.assertRaises(ValueError):identifier('x;DROP TABLE users')
