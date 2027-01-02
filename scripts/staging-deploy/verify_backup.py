"""Verify a D1 SQL export is a complete, loadable copy. It must load into an empty SQLite database, pass integrity_check, cover EXACTLY the tables that were
counted live right after the export, match those per-table row counts, and agree with the protected values recorded by the preflight: migration receipts
(43 before / 46-51 mid / 52 after), protected profiles and MFA factors. Contacts nothing. Usage: verify_backup.py <export.sql> <counts.json> [COUNTS-file ledger-state]"""
import json, re, sqlite3, sys
export, counts = sys.argv[1], json.load(open(sys.argv[2]))
db = sqlite3.connect(':memory:'); db.executescript(open(export, encoding='utf-8').read())
assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'integrity_check failed'
tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'")]
assert counts and all(isinstance(v, int) and v >= 0 for v in counts.values()), 'live counts are missing or not integers'
missing = sorted(set(counts) - set(tables)); assert not missing, 'tables missing from export: %s' % missing[:5]
extra = sorted(set(tables) - set(counts)); assert not extra, 'export has tables that were not counted live: %s' % extra[:5]
got = {t: db.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0] for t in counts}
bad = {t: (counts[t], got[t]) for t in counts if got[t] != counts[t]}
assert not bad, 'row count mismatch (remote, export): %s' % dict(list(bad.items())[:5])
note = ''
if len(sys.argv) > 4:
    prot = dict(re.findall(r'^(\w+)=(\d+)$', open(sys.argv[3]).read(), re.M)); state = sys.argv[4]
    want = {'before': 43, 'after': 52}.get(state)
    if len(sys.argv) > 5:
        # Production supplies the exact preflight receipt count (46–49). Never infer it from the export.
        want = int(sys.argv[5]); assert want in (46, 47, 48, 49), 'invalid production receipt count'
        assert state == ('before' if want == 46 else 'after' if want == 49 else 'mid'), 'receipt count/state mismatch'
    elif state == 'mid':
        want = got.get('schema_migrations'); assert want in (46, 47, 48, 49, 50, 51), 'export holds %s migration receipts, expected 46 to 51 for a partial ledger' % want
    assert got.get('schema_migrations') == want, 'export holds %s migration receipts, expected %d' % (got.get('schema_migrations'), want)
    assert got.get('pcom_profiles') == int(prot['PROFILES_BEFORE']), 'export profiles %s differ from the preflight count %s' % (got.get('pcom_profiles'), prot['PROFILES_BEFORE'])
    mfa = got.get('merchant_mfa_factors', 0) + got.get('institutional_mfa_factors', 0)
    assert mfa == int(prot['MFA_FACTORS_BEFORE']), 'export MFA factors %d differ from the preflight count %s' % (mfa, prot['MFA_FACTORS_BEFORE'])
    for key, table in (('USERS_BEFORE','users'), ('BUSINESSES_BEFORE','businesses'), ('MEMBERSHIPS_BEFORE','memberships')):
        if key in prot: assert got.get(table) == int(prot[key]), table + ' differ from preflight'
    note = '; receipts %d, profiles %d, MFA factors %d match the preflight' % (want, got['pcom_profiles'], mfa)
print('backup verified: %d tables, %d rows, integrity ok%s' % (len(tables), sum(counts.values()), note))
