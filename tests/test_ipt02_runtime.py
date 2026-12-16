import os, tempfile, unittest
from pathlib import Path
from decimal import Decimal
from unittest.mock import patch
from tcdc.pg_runtime import PgTarget, PgTestConfig, Row, bind, connect
from tcdc.db import migrate

class RuntimeAdapterTests(unittest.TestCase):
    def test_explicit_test_target_only(self):
        with self.assertRaises(ValueError):PgTestConfig('development',Path('.'))
        with self.assertRaises(ValueError):PgTarget('public')
        with self.assertRaises(ValueError):migrate(PgTarget())
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaises(ValueError):
                with connect(PgTarget()):pass
    def test_qmark_binding(self):
        self.assertEqual(bind("SELECT '?', ? AS \"x?\", '100%'"),"SELECT '?', %s AS \"x?\", '100%%'")
        self.assertEqual(bind("SELECT 'a''?b', ?"),"SELECT 'a''?b', %s")
        for bad in ('SELECT /*x*/ 1','SELECT $$foo$$',"SELECT '"):
            with self.assertRaises(ValueError):bind(bad)
    def test_row_compatibility(self):
        r=Row(['id','total','payload'],['x',Decimal('120'),b'\x00'])
        self.assertEqual(dict(r),{'id':'x','total':120,'payload':b'\x00'})
        self.assertEqual(tuple(r),('x',120,b'\x00'));self.assertEqual(r[0],'x')
        with self.assertRaises(ValueError):Row(['x'],[Decimal('1.25')])
