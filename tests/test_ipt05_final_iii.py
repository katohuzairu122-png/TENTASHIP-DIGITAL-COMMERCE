try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import sys,tempfile,unittest,sqlite3
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05_final_iii_acceptance import run
class FinalIIIResolutionTests(unittest.TestCase):
    def test_integrated_zone_return_mobile(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(result['restocked_units'],1)
            self.assertEqual(result['refund_declared_minor'],3600)
            self.assertFalse(result['production_ready'])
            with connect(cfg.database) as c:
                with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM order_return_resolutions')
    def test_upgrade_from_0032(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);old=root/'old';old.mkdir()
            for p in MIGRATIONS.glob('*.sql'):
                if p.name<'0033':(old/p.name).write_bytes(p.read_bytes())
            cfg=Config('test',root/'data');migrate(cfg.database,old)
            with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],32)
            migrate(cfg.database)
            with connect(cfg.database) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
                for table in ('checkout_zone_agreements','delivery_zone_revisions','order_return_resolutions','mobile_service_destinations'):
                    self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
