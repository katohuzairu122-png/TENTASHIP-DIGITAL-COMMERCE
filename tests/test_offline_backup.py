"""Encrypted offline backup tooling: seal -> verify round trip on a synthetic SQL export (skipped when `age` is absent)."""
import os, shutil, sqlite3, subprocess, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEAL = os.path.join(ROOT, 'scripts/offline-backup/seal.sh'); VERIFY = os.path.join(ROOT, 'scripts/offline-backup/verify.sh')

@unittest.skipUnless(shutil.which('age') and shutil.which('age-keygen'), 'age not installed')
class OfflineBackupTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.addCleanup(shutil.rmtree, self.d, True)
        idf = os.path.join(self.d, 'identity.txt'); subprocess.run(['age-keygen', '-o', idf], check=True, capture_output=True)
        self.pub = os.path.join(self.d, 'recipient.pub')
        out = subprocess.run(['age-keygen', '-y', idf], check=True, capture_output=True, text=True).stdout.strip(); open(self.pub, 'w').write(out + '\n')
        self.idf = idf; self.sql = os.path.join(self.d, 'staging.sql')
        c = sqlite3.connect(':memory:'); c.executescript("CREATE TABLE schema_migrations(version TEXT PRIMARY KEY); INSERT INTO schema_migrations VALUES('0001_a'),('0002_b'); CREATE TABLE t(id INTEGER PRIMARY KEY,note TEXT); INSERT INTO t(note) VALUES('synthetic');")
        open(self.sql, 'w').write('\n'.join(c.iterdump()) + '\n')
    def run_(self, *a): return subprocess.run(['bash', *a], capture_output=True, text=True)
    def test_round_trip_and_ciphertext_is_opaque(self):
        out = os.path.join(self.d, 'sealed'); r = self.run_(SEAL, self.sql, self.pub, out); self.assertEqual(r.returncode, 0, r.stderr)
        enc = os.path.join(out, 'staging.sql.age'); self.assertNotIn(b'synthetic', open(enc, 'rb').read())
        v = self.run_(VERIFY, enc, self.idf, '2'); self.assertEqual(v.returncode, 0, v.stdout + v.stderr); self.assertIn('receipts=2', v.stdout)
        self.assertEqual(self.run_(VERIFY, enc, self.idf, '3').returncode, 3)       # wrong expectation fails
    def test_refuses_private_key_overwrite_and_tamper(self):
        out = os.path.join(self.d, 'sealed')
        self.assertNotEqual(self.run_(SEAL, self.sql, self.idf, out).returncode, 0)         # private key as recipient is refused
        self.assertEqual(self.run_(SEAL, self.sql, self.pub, out).returncode, 0)
        self.assertNotEqual(self.run_(SEAL, self.sql, self.pub, out).returncode, 0)         # never overwrite
        enc = os.path.join(out, 'staging.sql.age'); b = bytearray(open(enc, 'rb').read()); b[-5] ^= 1; open(enc, 'wb').write(b)
        self.assertEqual(self.run_(VERIFY, enc, self.idf).returncode, 2)                    # tamper is detected before decryption
if __name__ == '__main__': unittest.main()
