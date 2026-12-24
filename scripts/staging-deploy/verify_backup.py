"""Verify a D1 SQL export is a complete, loadable copy: it must load into an empty SQLite database, pass integrity_check and
match the remote per-table row counts recorded immediately after the export. Contacts nothing."""
import json, sqlite3, sys
export, counts = sys.argv[1], json.load(open(sys.argv[2]))
db = sqlite3.connect(':memory:'); db.executescript(open(export, encoding='utf-8').read())
assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'integrity_check failed'
tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'")]
missing = sorted(set(counts) - set(tables)); assert not missing, 'tables missing from export: %s' % missing[:5]
bad = {t: (counts[t], db.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0]) for t in counts if db.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0] != counts[t]}
assert not bad, 'row count mismatch (remote, export): %s' % dict(list(bad.items())[:5])
print('backup verified: %d tables, %d rows, integrity ok' % (len(tables), sum(counts.values())))
