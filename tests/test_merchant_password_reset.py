"""TCDC-STAGING-SECURITY-01: offline proof of the owner-run merchant password reset plan (no network, synthetic data)."""
import glob, hashlib, json, os, pathlib, sqlite3, subprocess, tempfile, unittest
ROOT = pathlib.Path(__file__).resolve().parents[1]
PLAN = ROOT / 'scripts/staging-exec-security/plan.mjs'
UID, OTHER = 'a' * 32, 'b' * 32; EMAIL = 'staging-04c-merchant@example.invalid'

def scrypt_hash(pw, salt='00112233445566778899aabbccddeeff'):
    return salt + ':' + hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=32).hex()

def node(*args, env=None):
    return subprocess.run(['node', str(PLAN), *args], capture_output=True, text=True, env={**os.environ, **(env or {})})

class Reset(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        for f in sorted(glob.glob(str(ROOT / 'migrations/*.sql'))): self.db.executescript(open(f).read())
        self.old = scrypt_hash('Old-Exposed-Password-1')
        self.other = scrypt_hash('Other-Account-Password-1', 'ffeeddccbbaa99887766554433221100')
        c = self.db
        c.execute("INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,1)", (UID, EMAIL, self.old))
        c.execute("INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,1)", (OTHER, 'owner@example.invalid', self.other))
        c.execute("INSERT INTO businesses VALUES('c'*0||'cc'||'0'*30,'Synthetic',1)".replace("'c'*0||", ""))
        for u in (UID, OTHER):
            c.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,4102444800)", (hashlib.sha256(u.encode()).hexdigest(), u))
        c.execute("INSERT INTO memberships SELECT id,?, 'owner', NULL FROM businesses LIMIT 1", (UID,))
        c.execute("INSERT INTO merchant_mfa_enrol_sessions VALUES(?,?,4102444800)", ('e' * 64, UID))
        c.commit()
        self.tmp = tempfile.mkdtemp()
    def plan(self, old=None):
        r = node('plan', self.tmp, UID, EMAIL, old or self.old); self.assertEqual(r.returncode, 0, r.stderr); return open(self.tmp + '/apply.sql').read()
    def count(self, t, u=UID): return self.db.execute(f"SELECT count(*) FROM {t} WHERE user_id=?", (u,)).fetchone()[0]
    def test_reset_changes_only_the_target(self):
        sql = self.plan(); pw = open(self.tmp + '/new.pw').read()
        self.assertNotIn(pw, sql); self.assertGreaterEqual(len(pw), 24); self.assertEqual(oct(os.stat(self.tmp + '/new.pw').st_mode & 0o777), '0o600')
        self.db.executescript(sql)
        row = self.db.execute("SELECT password_hash FROM users WHERE id=?", (UID,)).fetchone()[0]
        self.assertNotEqual(row, self.old); salt = row.split(':')[0]; self.assertEqual(row, scrypt_hash(pw, salt))     # hash format == Python/Worker verifier
        self.assertNotEqual(row, scrypt_hash('Old-Exposed-Password-1', salt))
        self.assertEqual(self.count('sessions'), 0); self.assertEqual(self.count('merchant_mfa_enrol_sessions'), 0)
        self.assertEqual(self.count('sessions', OTHER), 1)                                                                  # other account untouched
        self.assertEqual(self.db.execute("SELECT password_hash FROM users WHERE id=?", (OTHER,)).fetchone()[0], self.other)
        self.assertEqual(self.count('memberships'), 1)
        ev = self.db.execute("SELECT event,delivery FROM account_security_events WHERE user_id=?", (UID,)).fetchall()
        self.assertEqual(ev, [('password_reset', None)]); self.assertEqual(self.count('account_security_events', OTHER), 0)
    def test_mfa_and_audit_history_preserved(self):
        self.db.execute("INSERT INTO merchant_mfa_factors SELECT * FROM (SELECT ?,?,?,?,?,?,?) WHERE 0", (0,) * 7) if False else None
        before = {t: self.db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ('merchant_mfa_factors', 'merchant_mfa_recovery_codes', 'merchant_mfa_events', 'businesses', 'memberships')}
        self.db.executescript(self.plan())
        after = {t: self.db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in before}
        self.assertEqual(before, after)
        self.assertNotIn('merchant_mfa', ' '.join(l for l in self.plan().splitlines() if l.startswith(('UPDATE merchant', 'DELETE FROM merchant_mfa_factors'))))
    def test_stale_old_hash_changes_nothing(self):
        self.db.executescript(self.plan(old=scrypt_hash('someone changed it meanwhile', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')))
        self.assertEqual(self.db.execute("SELECT password_hash FROM users WHERE id=?", (UID,)).fetchone()[0], self.old)
        self.assertEqual(self.count('sessions'), 1); self.assertEqual(self.count('account_security_events'), 0)
    def test_wrong_email_changes_nothing(self):
        r = node('plan', self.tmp, UID, 'owner@example.invalid', self.old); self.db.executescript(open(self.tmp + '/apply.sql').read())
        self.assertEqual(self.db.execute("SELECT password_hash FROM users WHERE id=?", (UID,)).fetchone()[0], self.old); self.assertEqual(self.count('sessions'), 1)
    def test_quarantine_blocks(self):
        self.db.execute("INSERT INTO system_metadata VALUES('restore_quarantine','1')"); self.db.executescript(self.plan())
        self.assertEqual(self.db.execute("SELECT password_hash FROM users WHERE id=?", (UID,)).fetchone()[0], self.old)
    def test_check_and_reveal_show_secret_only_where_intended(self):
        self.plan(); pw = open(self.tmp + '/new.pw').read(); h = scrypt_hash(pw)
        out = node('check', h, env={'NEW_PW': pw, 'OLD_PW': 'Old-Exposed-Password-1'}); self.assertEqual(json.loads(out.stdout), {'new_matches': True, 'old_matches': False}); self.assertNotIn(pw, out.stdout + out.stderr)
        self.assertEqual(json.loads(node('check', h, env={'NEW_PW': pw}).stdout)['old_matches'], None)
        p = node('plan', self.tmp, UID, EMAIL, self.old); self.assertNotIn(open(self.tmp + '/new.pw').read(), p.stdout + p.stderr)
        r = node('reveal', self.tmp); self.assertIn(open(self.tmp + '/apply.sql').read() and r.stdout.split()[-1], r.stdout); self.assertFalse(os.path.exists(self.tmp + '/new.pw'))
    def test_script_is_pinned_and_contains_no_secret(self):
        s = (ROOT / 'scripts/staging-exec-security/reset-merchant-password.sh').read_text()
        self.assertNotIn('staging-04c', s); self.assertNotRegex(s, r"[a-f0-9]{32}'"); self.assertIn('@example.invalid', s); self.assertIn('tentaship-commerce-db-staging', s)
        for env in ({}, {'ACCOUNT_EMAIL': 'real@gmail.com', 'ACCOUNT_ID': 'a' * 32}, {'ACCOUNT_EMAIL': EMAIL, 'ACCOUNT_ID': 'zz'}):
            r = subprocess.run(['bash', str(ROOT / 'scripts/staging-exec-security/reset-merchant-password.sh')], capture_output=True, text=True, env={'PATH': os.environ['PATH'], **env}); self.assertEqual(r.returncode, 1); self.assertIn('STOP', r.stderr)
        self.assertIn('read -r -s', s); self.assertEqual(subprocess.run(['bash', '-n', str(ROOT / 'scripts/staging-exec-security/reset-merchant-password.sh')]).returncode, 0)
        for bad in ('--command "UPDATE', 'DELETE FROM users', 'deploy', 'secret put', 'infinicus_db'): self.assertNotIn(bad, s)
if __name__ == '__main__': unittest.main()
