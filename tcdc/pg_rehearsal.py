"""IPT-02 isolated PostgreSQL schema and migration rehearsal, not runtime activation.
No general DSN, hosted database, production data, or arbitrary schema operations.
"""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
from .environment import pg_secret

ROOT = Path(__file__).resolve().parent.parent
PG_MIGRATIONS = ROOT / 'postgres_migrations'
SCHEMAS = frozenset(('tcdc_ipt02_fresh', 'tcdc_ipt02_copy', 'tcdc_ipt02_rollback', 'tcdc_ipt02_runtime', 'tcdc_ipt03_pool', 'tcdc_ipt03_jobs', 'tcdc_ipt05_reservations','tcdc_ipt05_stock_calendar','tcdc_ipt05_booking_quote','tcdc_ipt05_shared_capacity','tcdc_ipt05_delivery','tcdc_ipt05_integrated','tcdc_ipt05_final','tcdc_ipt05_final_i','tcdc_ipt05_final_ii','tcdc_ipt05_final_iii'))
LOCK_KEY = 84196202


def migration_manifest():
    source = json.loads((ROOT/'docs/IPT01-IMPORT-MANIFEST.json').read_text())['source_files']
    files = sorted(PG_MIGRATIONS.glob('*.sql'))
    extensions=json.loads((ROOT/'docs/IPT-MIGRATION-EXTENSIONS.json').read_text())
    source={**source,**{'migrations/'+k:v for k,v in extensions.items()}}
    if len(files) != 27+len(extensions) or [int(p.name[:4]) for p in files] != list(range(1,len(files)+1)):
        raise ValueError('Invalid PostgreSQL migration sequence')
    pinned = json.loads((PG_MIGRATIONS/'manifest.json').read_text())
    if set(pinned) != {f.name for f in files}:
        raise ValueError('Unexpected PostgreSQL migration manifest')
    result = []
    for f in files:
        historical = (ROOT/'migrations'/f.name).read_bytes()
        source_hash = hashlib.sha256(historical).hexdigest()
        if source_hash != source['migrations/'+f.name]:
            raise ValueError('Historical migration changed')
        target_hash = hashlib.sha256(f.read_bytes()).hexdigest()
        if target_hash != pinned[f.name]:
            raise ValueError('PostgreSQL migration checksum changed')
        result.append((f.name, target_hash, source_hash))
    return result


def validate_environment():
    pg_secret()


def connect():
    password = pg_secret()
    import psycopg
    try:
        c = psycopg.connect(host='127.0.0.1', hostaddr='127.0.0.1', port=55432,
                       dbname='tcdc_ipt02_test', user='tcdc_ipt02', password=password,
                       connect_timeout=5, sslmode='disable', autocommit=True,
                       options='-c statement_timeout=30000 -c lock_timeout=10000')
    except psycopg.Error:
        raise ValueError('Isolated database connection failed') from None
    try:
        if not 160000 <= c.info.server_version < 170000:
            raise ValueError('Expected disposable PostgreSQL 16 service')
        return c
    except BaseException:
        c.close()
        raise


def select_schema(c, schema):
    from psycopg import sql
    if schema not in SCHEMAS:
        raise ValueError('Unapproved rehearsal schema')
    c.execute(sql.SQL('SET LOCAL search_path TO {}, pg_catalog').format(sql.Identifier(schema)))


@contextmanager
def transaction(c, schema, *, write=False):
    """Prototype conservative writer serialization; all writers must use this boundary.
    Not wired to the live WSGI application. PostgreSQL locks release on rollback/commit.
    """
    with c.transaction():
        if write:
            c.execute('SET TRANSACTION ISOLATION LEVEL READ COMMITTED READ WRITE')
        else:
            c.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        select_schema(c, schema)
        if write:
            c.execute('SELECT pg_advisory_xact_lock(%s)', (LOCK_KEY,))
        yield c


def migrate_in_transaction(c):
    """Caller owns transaction and exclusive advisory lock. Never run SQLite SQL here."""
    if c.execute('SELECT current_schema()').fetchone()[0] not in SCHEMAS:
        raise ValueError('Rehearsal migration scope required')
    c.execute('SELECT pg_advisory_xact_lock(%s)', (LOCK_KEY,))
    c.execute('''CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT COLLATE "C" PRIMARY KEY, sha256 TEXT NOT NULL,
        source_sha256 TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)''')
    manifest = migration_manifest()
    known = list(c.execute('SELECT version,sha256,source_sha256 FROM schema_migrations ORDER BY version'))
    if known != manifest[:len(known)]:
        raise ValueError('PostgreSQL migration history mismatch')
    for name, digest, source_digest in manifest[len(known):]:
        raw = (PG_MIGRATIONS/name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError('Migration changed during execution')
        c.execute(raw.decode(), prepare=False)
        c.execute('INSERT INTO schema_migrations(version,sha256,source_sha256) VALUES (%s,%s,%s)', (name,digest,source_digest))
    return len(manifest)


def create_schema(c, schema):
    from psycopg import sql
    if schema not in SCHEMAS:
        raise ValueError('Unapproved rehearsal schema')
    # No IF NOT EXISTS: never overwrite an existing database/schema.
    c.execute(sql.SQL('CREATE SCHEMA {}').format(sql.Identifier(schema)))
    select_schema(c, schema)
    c.execute('SELECT pg_advisory_xact_lock(%s)', (LOCK_KEY,))


def initialize(c, schema):
    with c.transaction():
        create_schema(c, schema)
        return migrate_in_transaction(c)


def identifier(value):
    if not isinstance(value,str) or not re.fullmatch(r'[a-z_][a-z_0-9]*',value):
        raise ValueError('Unexpected SQLite identifier')
    return '"'+value+'"'


def source_tables(src):
    tables = [r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='schema_migrations' ORDER BY name")]
    dependencies = {t:{r[2] for r in src.execute('PRAGMA foreign_key_list('+identifier(t)+')')} for t in tables}
    ordered=[]
    while dependencies:
        ready=sorted(t for t,ds in dependencies.items() if ds<=set(ordered))
        if not ready: raise ValueError('Cyclic or missing foreign key dependency')
        for t in ready:
            ordered.append(t);dependencies.pop(t)
    return ordered


def canonical(row):
    def value(v):
        if isinstance(v, bytes):return {'bytes_hex':v.hex()}
        if v is None or type(v) in (int,str):return v
        raise ValueError('Unexpected value type in migration')
    return json.dumps([value(v) for v in row],ensure_ascii=True,separators=(',',':'))


def fingerprint(rows):
    values=sorted(canonical(r) for r in rows)
    return len(values),hashlib.sha256(('\n'.join(values)).encode()).hexdigest()


def compare(c, src, tables):
    actual={r[0] for r in c.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename<>'schema_migrations'")}
    if actual != set(tables):raise ValueError('Application table set mismatch')
    counts={}
    for t in tables:
        name=identifier(t)
        sq=src.execute('SELECT * FROM '+name)
        pg=c.execute('SELECT * FROM '+name)
        if [x[0] for x in sq.description] != [x.name for x in pg.description]:raise ValueError('Column mismatch: '+t)
        a=fingerprint(sq);b=fingerprint(pg)
        if a!=b:raise ValueError('Data mismatch: '+t)
        counts[t]=a[0]
    return counts


def copy_synthetic(c, src, schema='tcdc_ipt02_copy'):
    """Internal acceptance-only transfer. Source is a caller-owned synthetic snapshot
    transaction. Foreign keys remain enabled; no target pre-existing schema is accepted.
    Not a production cutover utility. No row values or hashes are printed.
    """
    from psycopg import sql
    if not src.in_transaction:raise ValueError('Stable source snapshot transaction required')
    expected=[(a,d) for a,_,d in migration_manifest()]
    known=[tuple(r) for r in src.execute('SELECT version,sha256 FROM schema_migrations ORDER BY version')]
    if expected!=known or src.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or src.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('Source integrity or migration history mismatch')
    if src.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone():raise ValueError('Quarantined source prohibited')
    tables=source_tables(src)
    with c.transaction():
        create_schema(c,schema);migrate_in_transaction(c)
        # New schema only. Clear exactly the packaged seed tables (0037 adds merchant_mfa_policy; 0043 adds the free-onboarding policy and its seed event; 0047 seeds capacity_usage counters; 0051 seeds order_limit_default), then copy.
        for t in ('system_metadata','platform_controls','licence_policy','merchant_mfa_policy','free_onboarding_policy_events','free_onboarding_policy','capacity_usage','order_limit_default'):
            if t.startswith('free_onboarding_'):c.execute('ALTER TABLE '+identifier(t)+' DISABLE TRIGGER USER')  # immutable seed history; re-enabled below with the other user triggers
            c.execute('DELETE FROM '+identifier(t))
        # Disable only user triggers in the new target schema (not FK triggers).
        # This prevents regeneration of historic notifications while importing them.
        for t in tables:c.execute(sql.SQL('ALTER TABLE {} DISABLE TRIGGER USER').format(sql.Identifier(t)))
        for t in tables:
            rows=src.execute('SELECT * FROM '+identifier(t))
            cols=[x[0] for x in rows.description]
            statement=sql.SQL('INSERT INTO {} ({}) VALUES ({})').format(sql.Identifier(t),sql.SQL(',').join(map(sql.Identifier,cols)),sql.SQL(',').join(sql.Placeholder() for _ in cols))
            with c.cursor() as cur:
                while batch:=rows.fetchmany(256):cur.executemany(statement,[tuple(r) for r in batch])
        for t in tables:c.execute(sql.SQL('ALTER TABLE {} ENABLE TRIGGER USER').format(sql.Identifier(t)))
        # Preserve SQLite AUTOINCREMENT high-water marks, including deleted rows.
        for t,high in src.execute('SELECT name,seq FROM sqlite_sequence'):
            if t not in tables or type(high) is not int or high<0:raise ValueError('Invalid source sequence')
            seq=c.execute("SELECT pg_get_serial_sequence(%s,'seq')",(t,)).fetchone()[0]
            if not seq:raise ValueError('Missing identity sequence: '+t)
            c.execute('SELECT setval(%s::regclass,%s,%s)',(seq,max(high,1),high>0))
        counts=compare(c,src,tables)
        return {'tables':len(counts),'rows':sum(counts.values()),'counts':counts,'production_ready':False}
