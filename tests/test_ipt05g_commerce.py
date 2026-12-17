import sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect
from tcdc.commerce_integrity import assess
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05g_acceptance import run

class IntegratedCommerceTests(unittest.TestCase):
    def test_cumulative_commerce_acceptance(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(result['wholesale_units'],250)
            self.assertTrue(result['integrity']['invariants_pass'])
            self.assertFalse(result['production_ready'])
            # Test detector without weakening the application immutability triggers.
            # A deliberately inconsistent snapshot is injected in this disposable DB.
            with connect(cfg.database) as c:
                r=c.execute('SELECT order_id FROM pcom_checkout_orders LIMIT 1').fetchone()
                c.execute('UPDATE commerce_orders SET snapshot=\'{"totals":[{"currency":"UGX","amount_minor":1}]}\' WHERE id=?',(r[0],))
            evidence=assess(cfg)
            self.assertFalse(evidence['invariants_pass'])
            self.assertGreater(evidence['violation_counts']['checkout_terms_mismatch'],0)
