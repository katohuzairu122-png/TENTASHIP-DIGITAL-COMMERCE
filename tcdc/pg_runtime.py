"""Explicit disposable PostgreSQL application adapter. Never selected from a DSN.
All cooperative writes use the same transaction lock as the schema rehearsal.
"""
from dataclasses import dataclass, field
from decimal import Decimal
from contextlib import contextmanager
import sqlite3
from . import pg_rehearsal as pg
from .config import Config
from .pg_pool import PgPool

@dataclass(frozen=True)
class PgTarget:
    schema: str = 'tcdc_ipt02_runtime'
    pool: PgPool | None = field(default=None, repr=False, compare=False)
    def __post_init__(self):
        if self.pool is not None and not isinstance(self.pool, PgPool): raise ValueError('Explicit rehearsal pool required')
        if self.schema not in ('tcdc_ipt02_runtime','tcdc_ipt02_copy','tcdc_ipt03_pool','tcdc_ipt03_jobs','tcdc_ipt05_reservations','tcdc_ipt05_stock_calendar','tcdc_ipt05_booking_quote','tcdc_ipt05_shared_capacity','tcdc_ipt05_delivery','tcdc_ipt05_integrated','tcdc_ipt05_final','tcdc_ipt05_final_i','tcdc_ipt05_final_ii','tcdc_ipt05_final_iii'):
            raise ValueError('Unapproved runtime schema')

@dataclass(frozen=True)
class PgTestConfig(Config):
    schema: str = 'tcdc_ipt02_runtime'
    pool: PgPool | None = field(default=None, repr=False, compare=False)
    def __post_init__(self):
        super().__post_init__()
        if self.environment != 'test': raise ValueError('PostgreSQL runtime is test-only')
        PgTarget(self.schema, self.pool)
    @property
    def database(self): return PgTarget(self.schema, self.pool)


def bind(statement):
    """Convert qmark parameters, not quoted question marks. Trusted application SQL only.
    Percent signs must be escaped for psycopg binding. Reject comments and dollar
    quoting rather than guessing their lexical meaning.
    """
    out=[]; i=0; quote=None
    while i<len(statement):
        ch=statement[i]
        if quote:
            out.append('%%' if ch=='%' else ch)
            if ch==quote:
                if i+1<len(statement) and statement[i+1]==quote:
                    out.append(ch);i+=1
                else:quote=None
        elif ch in "'\"":quote=ch;out.append(ch)
        elif statement[i:i+2] in ('--','/*') or ch=='$':raise ValueError('Unsupported runtime SQL token')
        elif ch=='?':out.append('%s')
        elif ch=='%':out.append('%%')
        else:out.append(ch)
        i+=1
    if quote:raise ValueError('Unterminated SQL quote')
    return ''.join(out)

class Row:
    def __init__(self, names, values):
        self.names=tuple(names)
        self.values=tuple(self.normalize(v) for v in values)
    @staticmethod
    def normalize(v):
        if isinstance(v,Decimal):
            if v!=v.to_integral_value():raise ValueError('Unexpected fractional database aggregate')
            return int(v)
        return v
    def keys(self):return self.names
    def __getitem__(self,k):return self.values[self.names.index(k)] if isinstance(k,str) else self.values[k]
    def __iter__(self):return iter(self.values)
    def __len__(self):return len(self.values)

class Cursor:
    def __init__(self, raw):self.raw=raw;self.names=tuple(x.name for x in raw.description or ())
    @property
    def rowcount(self):return self.raw.rowcount
    def fetchone(self):
        r=self.raw.fetchone();return Row(self.names,r) if r is not None else None
    def fetchall(self):return [Row(self.names,r) for r in self.raw.fetchall()]
    def __iter__(self):return (Row(self.names,r) for r in self.raw)

class Connection:
    dialect='postgresql'
    def __init__(self,raw,target):self.raw=raw;self.target=target;self.active=False;self.write=False;self.released=False
    def require_lease(self):
        if self.released:raise RuntimeError('Database context has ended')
    def begin(self,write=False):
        self.require_lease()
        if self.active:raise ValueError('Nested application transaction')
        self.raw.execute('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE' if write else 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        self.active=True;self.write=write
        try:
            pg.select_schema(self.raw,self.target.schema)
            if self.target.pool is not None:
                self.raw.execute('SET LOCAL statement_timeout = 5000')
                self.raw.execute('SET LOCAL lock_timeout = 2000')
                self.raw.execute('SET LOCAL idle_in_transaction_session_timeout = 10000')
            if write:self.raw.execute('SELECT pg_advisory_xact_lock(%s)',(pg.LOCK_KEY,))
        except BaseException:self.rollback();raise
    def commit(self):
        self.require_lease()
        if self.active:self.raw.execute('COMMIT');self.active=False;self.write=False
    def rollback(self):
        self.require_lease()
        if self.active:
            try:self.raw.execute('ROLLBACK')
            finally:self.active=False;self.write=False
    def execute(self,statement,args=()):
        self.require_lease()
        import psycopg
        if statement in ('BEGIN','BEGIN IMMEDIATE'):
            self.begin(statement=='BEGIN IMMEDIATE');return None
        first=statement.lstrip().split(None,1)[0].upper()
        if first not in ('SELECT','WITH','INSERT','UPDATE','DELETE'):raise ValueError('Unapproved runtime SQL operation')
        # WITH is read-only in the present audited call sites. PostgreSQL enforces read-only transactions.
        mutation=first in ('INSERT','UPDATE','DELETE')
        if self.active and mutation and not self.write:raise ValueError('Write in read-only transaction')
        implicit=not self.active
        if implicit:self.begin(mutation)
        try:
            cursor=Cursor(self.raw.execute(bind(statement),tuple(args)))
            if implicit:self.commit()
            return cursor
        except psycopg.IntegrityError as exc:
            if implicit:self.rollback()
            # Existing domain handlers deliberately catch this exception and abort their transaction.
            raise sqlite3.IntegrityError('Database integrity constraint') from exc
        except BaseException:
            if implicit:self.rollback()
            raise

@contextmanager
def connect(target):
    if not isinstance(target,PgTarget):raise ValueError('Explicit PostgreSQL test target required')
    source = target.pool.lease() if target.pool is not None else pg.connect()
    with source as raw:
        c=Connection(raw,target)
        try:yield c
        finally:
            try:c.rollback()
            finally:c.released=True

def ready(target):
    with connect(target) as c:
        c.execute('BEGIN')
        rows=[tuple(r) for r in c.execute('SELECT version,sha256,source_sha256 FROM schema_migrations ORDER BY version')]
        return rows==pg.migration_manifest() and c.execute("SELECT value FROM system_metadata WHERE key='product'").fetchone()[0]=='TCDC' and not c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone()
