from pathlib import Path
import sqlite3, hashlib
from contextlib import contextmanager

MIGRATIONS = Path(__file__).resolve().parent.parent / 'migrations'

@contextmanager
def connect(path):
    from .pg_runtime import PgTarget, connect as pg_connect
    if isinstance(path,PgTarget):
        with pg_connect(path) as c: yield c
        return
    c = sqlite3.connect(path, timeout=5, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    c.execute('PRAGMA busy_timeout=5000')
    try: yield c
    finally: c.close()

def restore_quarantined(path):
    """Check the offline recovery marker without creating a database."""
    from .pg_runtime import PgTarget
    if isinstance(path,PgTarget):
        with connect(path) as c: return c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone() is not None
    if not path.is_file(): return False
    from contextlib import closing
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=2)) as c:
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='system_metadata'").fetchone(): return False
        return c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone() is not None

def migrate(path, migrations=MIGRATIONS):
    from .pg_runtime import PgTarget
    if isinstance(path,PgTarget): raise ValueError('Use isolated PostgreSQL initialization; generic migration prohibited')
    if restore_quarantined(path): raise ValueError('Offline restore is quarantined; runtime migration blocked')
    path.parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as c:
        c.execute('PRAGMA journal_mode=WAL')
        c.execute('BEGIN IMMEDIATE')
        try:
            c.execute('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)')
            known = dict(c.execute('SELECT version, sha256 FROM schema_migrations').fetchall())
            scripts = sorted(migrations.glob('*.sql'))
            if set(known) - {f.name for f in scripts}: raise ValueError('Unknown applied migration')
            for f in scripts:
                raw=f.read_bytes(); digest=hashlib.sha256(raw).hexdigest()
                if f.name in known:
                    if known[f.name]!=digest: raise ValueError('Applied migration checksum changed')
                    continue
                if known and f.name < max(known): raise ValueError('Out-of-order migration')
                # Only trusted, packaged SQL; transaction control is owned here.
                statement=''
                for line in raw.decode().splitlines(keepends=True):
                    statement+=line
                    if sqlite3.complete_statement(statement):
                        c.execute(statement); statement=''
                if statement.strip(): raise ValueError('Incomplete migration')
                c.execute('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)',(f.name,digest))
            c.commit()
        except BaseException: c.rollback(); raise


def table_exists(c,name):
    if getattr(c,'dialect',None)=='postgresql':
        return c.execute("SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=?",(name,)).fetchone() is not None
    return c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(name,)).fetchone() is not None
