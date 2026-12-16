"""Read-only local release preflight. Never authorizes a deployment."""
import hashlib, json, sqlite3
from contextlib import closing
from .db import MIGRATIONS, restore_quarantined
from .config import Config

def schema_ready(path):
    from .pg_runtime import PgTarget, ready
    if isinstance(path,PgTarget):
        try: return ready(path)
        except Exception: return False  # fail closed; no provider error detail
    if not path.is_file(): return False
    try:
        expected={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in MIGRATIONS.glob('*.sql')}
        if not expected: return False
        with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=2)) as conn:
            conn.execute('BEGIN')
            applied=dict(conn.execute('SELECT version,sha256 FROM schema_migrations'))
            return applied==expected and conn.execute("SELECT value FROM system_metadata WHERE key='product'").fetchone()==('TCDC',)
    except (OSError,sqlite3.Error): return False

def preflight(config):
    try: quarantined=restore_quarantined(config.database)
    except (OSError,sqlite3.Error): quarantined=None  # unknown is not clearance
    return {'environment':config.environment,'loopback_only':config.host in ('127.0.0.1','::1'),'schema_manifest_matches':schema_ready(config.database),'restore_quarantined':quarantined,'production_supported':False,'owner_authorized':False,'release_ready':False,'blockers':['OWNER_APPROVAL','PRODUCTION_ARCHITECTURE','BROWSER_ACCEPTANCE','SECURITY_CERTIFICATION','COMMERCIAL_AND_LEGAL_POLICIES','OPERATIONAL_RECOVERY']}

def main():
    result=preflight(Config.load());print(json.dumps(result,indent=2))
    return 0 if result['loopback_only'] and result['schema_manifest_matches'] and not result['restore_quarantined'] else 1

if __name__=='__main__': raise SystemExit(main())
