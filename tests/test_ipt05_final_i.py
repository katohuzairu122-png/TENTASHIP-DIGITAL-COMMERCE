try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import sys,tempfile,unittest,sqlite3
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'scripts'))
from ipt05_final_i_acceptance import run

class FinalIOperationsTests(unittest.TestCase):
    def test_production_delegation_capacity(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=Config('test',Path(tmp));migrate(cfg.database)
            result=run(cfg)
            self.assertEqual(result['status'],'PASS')
            self.assertEqual(result['weighted_peak'],3)
            self.assertEqual(result['delegated_transitions'],2)
            self.assertFalse(result['production_ready'])
            with connect(cfg.database) as c:
                with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM booking_capacity_revisions')
    def test_upgrade_from_0031(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);old=root/'old';old.mkdir()
            for p in MIGRATIONS.glob('*.sql'):
                if p.name<'0032':(old/p.name).write_bytes(p.read_bytes())
            cfg=Config('test',root/'data');migrate(cfg.database,old)
            with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],31)
            migrate(cfg.database)
            with connect(cfg.database) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM branch_preparation_grants').fetchone()[0],0)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM booking_capacity_revisions').fetchone()[0],0)
