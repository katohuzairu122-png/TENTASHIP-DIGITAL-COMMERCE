import sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05_final_acceptance import run

class FinalCommerceTests(unittest.TestCase):
    def test_timezone_and_exact_minor_unit_pricing(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(result['exact_total_minor'],1000)
            self.assertEqual(result['inventory_restored'],3)
            self.assertFalse(result['production_ready'])
