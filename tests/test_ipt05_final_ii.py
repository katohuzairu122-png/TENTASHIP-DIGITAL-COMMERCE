import sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05_final_ii_acceptance import run
class FinalIIContractsTests(unittest.TestCase):
    def test_integrated_contracts_and_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(result['contract_lines'],3)
            self.assertEqual(result['checkout_total_minor'],2800)
            self.assertEqual(result['checkout_orders_created'],1)
            self.assertFalse(result['production_ready'])
