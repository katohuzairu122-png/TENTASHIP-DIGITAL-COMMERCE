import sys,tempfile,unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05de_acceptance import run

class BookingQuoteTests(unittest.TestCase):
    def test_integrated_booking_replacement_and_quote_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(len(result['checks']),9)
            self.assertFalse(result['production_ready'])
