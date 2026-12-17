import sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05bc_acceptance import run

class StockCalendarTests(unittest.TestCase):
    def test_integrated_stock_compensation_and_private_calendar(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            out=run(cfg)
            self.assertEqual((out['accepted'],out['compensated'],out['attempted']),(12,12,24))
            self.assertEqual(out['calendar'],'PASS')
            self.assertFalse(out['production_ready'])
