import json
import shutil
import tempfile
import unittest
from pathlib import Path
from tcdc.architecture import inventory
from tcdc.staging import initialize, status, checked_config, MARKER
from tcdc.db import connect

MIGRATION_COUNT=len(list((Path(__file__).resolve().parent.parent/'migrations').glob('[0-9][0-9][0-9][0-9]_*.sql')))

class ArchitectureTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.root=Path(tmp.name);self.workspace=self.root/'staging'
    def test_portability_inventory(self):
        result=inventory();self.assertFalse(result['ratified']);self.assertFalse(result['production_supported']);self.assertEqual(len(result['migration_manifest']),MIGRATION_COUNT)
        for rule in ['sqlite_driver','sqlite_writer_lock','sqlite_pragma','sqlite_triggers','reference_server']:
            self.assertGreater(result['static_review'][rule]['count'],0)
    def test_fresh_workspace(self):
        result=initialize(self.workspace);self.assertTrue(result['local_ready']);self.assertFalse(result['release_ready']);self.assertFalse(result['owner_authorized']);self.assertEqual(checked_config(self.workspace).host,'127.0.0.1')
    def test_existing_directory_not_overwritten(self):
        self.workspace.mkdir();file=self.workspace/'keep';file.write_text('preserve')
        with self.assertRaises(FileExistsError):initialize(self.workspace)
        self.assertEqual(file.read_text(),'preserve')
    def test_existing_workspace_not_reinitialized(self):
        initialize(self.workspace);before=(self.workspace/MARKER).read_bytes()
        with self.assertRaises(FileExistsError):initialize(self.workspace)
        self.assertEqual((self.workspace/MARKER).read_bytes(),before)
    def test_moved_copy_blocked(self):
        initialize(self.workspace);copy=self.root/'copy';shutil.copytree(self.workspace,copy)
        with self.assertRaises(ValueError):status(copy)
    def test_missing_db_not_created(self):
        initialize(self.workspace);db=self.workspace/'tcdc.sqlite3';db.unlink()
        with self.assertRaises(ValueError):status(self.workspace)
        self.assertFalse(db.exists())
    def test_stale_manifest_not_migrated(self):
        initialize(self.workspace);db=self.workspace/'tcdc.sqlite3'
        with connect(db) as c:c.execute("DELETE FROM schema_migrations WHERE version=(SELECT MAX(version) FROM schema_migrations)")
        with self.assertRaises(ValueError):status(self.workspace)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT-1)
    def test_tampered_environment_blocked(self):
        initialize(self.workspace);p=self.workspace/MARKER;data=json.loads(p.read_text());data['environment']='production';p.write_text(json.dumps(data))
        with self.assertRaises(ValueError):status(self.workspace)
    def test_workspace_symlink_blocked(self):
        initialize(self.workspace);alias=self.root/'alias';alias.symlink_to(self.workspace,target_is_directory=True)
        with self.assertRaises(ValueError):status(alias)
    def test_database_symlink_blocked(self):
        initialize(self.workspace);p=self.workspace/'tcdc.sqlite3';other=self.root/'other.sqlite3';p.rename(other);p.symlink_to(other)
        with self.assertRaises(ValueError):status(self.workspace)
    def test_hardlinked_database_blocked(self):
        initialize(self.workspace);p=self.workspace/'tcdc.sqlite3';other=self.root/'other.sqlite3';other.hardlink_to(p)
        with self.assertRaises(ValueError):status(self.workspace)
    def test_missing_marker_blocked(self):
        initialize(self.workspace);(self.workspace/MARKER).unlink()
        with self.assertRaises(ValueError):status(self.workspace)
