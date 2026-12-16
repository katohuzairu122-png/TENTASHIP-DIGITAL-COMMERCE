"""Explicit local runtime configuration boundaries; no provider secret service."""
import hashlib
import hmac
import os
from pathlib import Path
import stat

PG_VALUE = 'TCDC_PG_TEST_PASSWORD'
PG_FILE = 'TCDC_PG_TEST_PASSWORD_FILE'
PG_ENABLE = 'TCDC_PG_REHEARSAL'
CORE = frozenset(('TCDC_ENV','TCDC_HOST','TCDC_PORT','TCDC_DATA_DIR'))
PG_KEYS = frozenset((PG_VALUE,PG_FILE,PG_ENABLE))
MAX_SECRET = 1024


def validate_settings(environment, *, postgres=False):
    if environment not in ('development','test','staging'):
        raise ValueError('Environment prohibited')
    allowed = CORE | (PG_KEYS if postgres or environment=='test' else frozenset())
    if any(k.startswith('TCDC_') and k not in allowed for k in os.environ):
        raise ValueError('Unapproved application setting')
    if any(k.startswith('PG') or k in ('DATABASE_URL','DIRECT_URL','POSTGRES_URL',
                                      'POSTGRESQL_URL','GUNICORN_CMD_ARGS')
           for k in os.environ):
        raise ValueError('Ambient database or server configuration prohibited')
    if postgres and (environment!='test' or os.environ.get('TCDC_ENV')!='test'
                     or os.environ.get(PG_ENABLE)!='1'):
        raise ValueError('Explicit isolated test rehearsal required')


def safe_path(path):
    p=Path(os.path.abspath(path))
    if any(part.is_symlink() for part in (p,*p.parents)):
        raise ValueError('Symlinked runtime path prohibited')
    return p


def private_file(path):
    p=safe_path(path)
    if not p.is_file() or p.stat().st_nlink!=1:
        raise ValueError('Unsafe private file')
    if os.name=='posix':
        s=p.stat()
        if s.st_uid!=os.geteuid() or stat.S_IMODE(s.st_mode)&0o077:
            raise ValueError('Private file permissions required')
    return p


def read_secret_file(path):
    # Fail closed on platforms without the required no-follow semantics.
    if os.name!='posix' or not hasattr(os,'O_NOFOLLOW'):
        raise ValueError('Secret file adapter requires POSIX')
    if not Path(path).is_absolute():
        raise ValueError('Absolute secret file path required')
    fd=None
    try:
        p=private_file(path)
        repository=Path(__file__).resolve().parent.parent
        if p.is_relative_to(repository):raise ValueError('Repository secret file prohibited')
        if 'TCDC_DATA_DIR' in os.environ and p.is_relative_to(safe_path(os.environ['TCDC_DATA_DIR'])):
            raise ValueError('Runtime data directory secret file prohibited')
        # Keep credentials out of repository and configured runtime data trees.
        parent=p.parent
        s=parent.stat()
        if s.st_uid!=os.geteuid() or stat.S_IMODE(s.st_mode)&0o077:
            raise ValueError('Private secret directory required')
        fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        info=os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink!=1
                or info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)&0o077
                or not 1<=info.st_size<=MAX_SECRET+2):
            raise ValueError('Unsafe secret file')
        with os.fdopen(fd,'rb') as stream:
            fd=None
            raw=stream.read(MAX_SECRET+3)
        if len(raw)!=info.st_size:
            raise ValueError('Secret file changed while reading')
        return raw.decode('utf-8').removesuffix('\n').removesuffix('\r')
    except (OSError,UnicodeError,ValueError):
        raise ValueError('Secret file unavailable or unsafe') from None
    finally:
        if fd is not None:os.close(fd)


def pg_secret():
    validate_settings('test',postgres=True)
    direct=PG_VALUE in os.environ
    file=PG_FILE in os.environ
    if direct==file:
        raise ValueError('Exactly one test credential source required')
    value=os.environ[PG_VALUE] if direct else read_secret_file(os.environ[PG_FILE])
    try: size=len(value.encode('utf-8'))
    except UnicodeError:raise ValueError('Invalid test credential') from None
    if (not isinstance(value,str) or not 1<=size<=MAX_SECRET
            or not value.strip() or any(ord(ch)<32 or ord(ch)==127 for ch in value)):
        raise ValueError('Invalid test credential')
    return value


def secret_stamp(value, key):
    # Process-local keyed identity, never printed or persisted.
    return hmac.new(key,value.encode('utf-8'),hashlib.sha256).digest()
