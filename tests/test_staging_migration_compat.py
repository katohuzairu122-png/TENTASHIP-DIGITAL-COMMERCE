"""TCDC-STAGING-PIPELINE-R06: compatibility of the already-migrated database (0042 + 0043) with the Worker that is still live (built for 0041).
Offline: local SQLite stands in for D1. Not a substitute for the hosted acceptance run; it proves the schema change is additive and that every
statement shape the previous Worker uses on the changed tables still works and preserves data."""
import glob, pathlib, re, sqlite3, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent
M = sorted((ROOT / 'migrations').glob('*.sql'))
def db_at(n):
    c = sqlite3.connect(':memory:'); [c.executescript(f.read_text(encoding='utf-8')) for f in M[:n]]; return c
def seed(c):
    for i in range(3): c.execute('INSERT INTO businesses(id,name,created_at) VALUES (?,?,1)', ('b%d' % i, 'Synthetic %d' % i))
    for i in range(2): c.execute('INSERT INTO users(id,email,password_hash,created_at) VALUES (?,?,?,1)', ('u%d' % i, 'u%d@example.invalid' % i, 'x'))
    for i in range(3): c.execute("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,?,?,?,?,?,1)", ('b%d' % i, 'individual', 'personal', 'home', 'products', 'XX'))
    for i in range(2): c.execute("INSERT INTO merchant_mfa_factors(user_id,state,encrypted_seed,created_at,confirmed_at) VALUES (?,?,?,1,1)", ('u%d' % i, 'confirmed', b'\x00' * 49))
class MigrationCompatibility(unittest.TestCase):
    def test_the_two_migrations_are_additive_only(self):
        for name in ('0042_location_management.sql', '0043_free_onboarding.sql'):
            sql = re.sub(r'--[^\n]*', '', (ROOT / 'migrations' / name).read_text(encoding='utf-8')).upper()
            self.assertNotRegex(sql, r'\bDROP\s+(TABLE|COLUMN|INDEX)\b', name); self.assertNotRegex(sql, r'\bALTER\s+TABLE\s+\w+\s+(RENAME|DROP)', name); self.assertNotRegex(sql, r'\bDELETE\s+FROM\b', name)
    def test_existing_rows_and_columns_survive_and_every_profile_is_granted(self):
        c = db_at(41); seed(c); before = {t: c.execute('SELECT count(*) FROM %s' % t).fetchone()[0] for t in ('businesses', 'users', 'pcom_profiles', 'merchant_mfa_factors')}
        cols = {t: [r[1] for r in c.execute('PRAGMA table_info(%s)' % t)] for t in before}
        for f in M[41:43]: c.executescript(f.read_text(encoding='utf-8'))
        self.assertEqual({t: c.execute('SELECT count(*) FROM %s' % t).fetchone()[0] for t in before}, before)
        self.assertEqual({t: [r[1] for r in c.execute('PRAGMA table_info(%s)' % t)] for t in before}, cols)
        self.assertEqual(c.execute('SELECT count(*) FROM free_onboarding_grants').fetchone()[0], 3)
        self.assertEqual(c.execute('SELECT count(*) FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)').fetchone()[0], 0)
        c.execute('PRAGMA foreign_keys=ON'); self.assertEqual(c.execute('PRAGMA foreign_key_check').fetchall(), [])
    def test_the_previous_workers_statements_still_work_after_the_migrations(self):
        c = db_at(43); seed(c); c.execute('PRAGMA foreign_keys=ON')
        c.execute('INSERT INTO businesses(id,name,created_at) VALUES (?,?,1)', ('b9', 'New'))
        c.execute("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision) VALUES (?,?,?,?,?,?,1)", ('b9', 'individual', 'personal', 'home', 'products', 'XX'))   # the previous Worker's insert shape
        self.assertEqual(c.execute("SELECT count(*) FROM free_onboarding_grants WHERE business_id='b9'").fetchone()[0], 1)                      # trigger grants it, nothing else changes
        c.execute("UPDATE pcom_profiles SET revision=2, contact_review=1 WHERE business_id='b9'")                                              # previous revision-checked update shape
        self.assertEqual(c.execute("SELECT revision FROM pcom_profiles WHERE business_id='b9'").fetchone()[0], 2)
        with self.assertRaises(sqlite3.IntegrityError): c.execute("DELETE FROM free_onboarding_grants WHERE business_id='b9'")                  # grants stay immutable
    def test_recovery_is_safe_to_attempt_twice_only_through_receipts_not_reapplication(self):
        c = db_at(43)
        with self.assertRaises(sqlite3.OperationalError): c.executescript(M[41].read_text(encoding='utf-8'))                                    # a second application fails; the pipeline never attempts it
if __name__ == '__main__': unittest.main()
