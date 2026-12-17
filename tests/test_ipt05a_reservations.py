import sys
import tempfile
import unittest
from pathlib import Path
from tcdc.staging import initialize,checked_config
from tcdc.config import Config
from tcdc.db import migrate
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05a_acceptance import run

class ReservationIntegrityTests(unittest.TestCase):
    def test_integrated_synthetic_reservation_and_expiry(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(len(result['checks']),7)
            self.assertFalse(result['production_ready'])
