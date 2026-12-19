try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import sys,tempfile,unittest,sqlite3
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05f_acceptance import run

class DeliveryTests(unittest.TestCase):
    def test_integrated_delivery_and_notifications(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            out=run(cfg)
            self.assertEqual(out['accepted_total_minor'],95000)
            self.assertEqual(out['failed_delivery_attempts'],1)
            self.assertFalse(out['production_ready'])
            with connect(cfg.database) as c:
                with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM pcom_delivery_fee_rules')
                with self.assertRaises(sqlite3.IntegrityError):c.execute('UPDATE pcom_delivery_failures SET reason_code=\'other\'')
    def test_upgrade_from_0030(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);old=root/'old';old.mkdir()
            for p in MIGRATIONS.glob('*.sql'):
                if p.name<'0031':(old/p.name).write_bytes(p.read_bytes())
            cfg=Config('test',root/'data');migrate(cfg.database,old)
            with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],30)
            migrate(cfg.database)
            with connect(cfg.database) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_delivery_fee_rules').fetchone()[0],0)
