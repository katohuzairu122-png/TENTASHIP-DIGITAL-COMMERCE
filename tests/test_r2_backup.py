import tempfile
import unittest
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate, restore_quarantined
from tcdc.r2_storage import R2PrivateObjects
from tcdc.r2_backup import export_snapshot, restore_snapshot
from tcdc.storage import ObjectUnavailable
from test_r2_storage import FakeR2

class R2BackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cfg = Config('test',self.root/'runtime')
        migrate(self.cfg.database)
        self.client = FakeR2()
        self.objects = R2PrivateObjects(self.client,'tcdc-test-backup')
        self.key = bytes(range(32))
    def export(self):
        return export_snapshot(self.cfg,self.objects,self.key,scratch=self.root)
    def restore(self,ref,key=None):
        return restore_snapshot(self.cfg,R2PrivateObjects(self.client,'tcdc-test-backup'),
                                self.key if key is None else key,ref,self.root/'restore',
                                scratch=self.root)
    def test_encrypted_roundtrip(self):
        ref = self.export()
        for value in self.client.objects.values():
            self.assertFalse(value.startswith(b'SQLite format 3'))
        result = self.restore(ref)
        self.assertTrue(result['restore_quarantined'])
        self.assertTrue(restore_quarantined(self.root/'restore'/'rehearsal.sqlite3'))
        self.assertFalse(result['activated'])
    def test_wrong_key_and_corrupt_manifest(self):
        ref = self.export()
        with self.assertRaises(ObjectUnavailable):
            self.restore(ref,b'x'*32)
        self.client.objects[self.objects.bucket,ref] = b'bad'
        with self.assertRaises(ObjectUnavailable):
            self.restore(ref)
        self.assertFalse((self.root/'restore').exists())
    def test_missing_chunk(self):
        ref = self.export()
        for bucket,key in list(self.client.objects):
            if key != ref:
                del self.client.objects[bucket,key]
                break
        with self.assertRaises(ObjectUnavailable):
            self.restore(ref)
        self.assertFalse((self.root/'restore').exists())
    def test_no_staging_or_live_restore(self):
        with self.assertRaises(ValueError):
            export_snapshot(Config('staging',self.cfg.root),self.objects,self.key,scratch=self.root)
        ref=self.export()
        with self.assertRaises(ValueError):
            restore_snapshot(self.cfg,self.objects,self.key,ref,self.cfg.root/'restore',scratch=self.root)

if __name__ == '__main__':
    unittest.main()
