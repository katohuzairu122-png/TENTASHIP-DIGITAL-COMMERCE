try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import sys,tempfile,unittest,sqlite3
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05de_completion_acceptance import run

class CapacityQuoteTests(unittest.TestCase):
    def test_integrated_capacity_and_negotiated_quote(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            out=run(cfg)
            self.assertEqual((out['competing_bookings'],out['capacity'],out['successful_confirmations']),(3,2,2))
            self.assertEqual(out['negotiated_quote'],'PASS')
            self.assertFalse(out['production_ready'])
            with connect(cfg.database) as c:
                with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM booking_capacity_members')
                with self.assertRaises(sqlite3.IntegrityError):c.execute('UPDATE booking_capacity_groups SET capacity=1')
    def test_upgrade_from_0029(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);old=root/'old';old.mkdir()
            for p in MIGRATIONS.glob('*.sql'):
                if p.name<'0030':(old/p.name).write_bytes(p.read_bytes())
            cfg=Config('test',root/'data');migrate(cfg.database,old)
            with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],29)
            migrate(cfg.database)
            with connect(cfg.database) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM booking_capacity_groups').fetchone()[0],0)
