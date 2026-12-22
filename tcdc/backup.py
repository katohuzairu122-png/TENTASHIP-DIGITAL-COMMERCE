"""Offline, local database-only snapshot and restore rehearsal. Never overwrite live databases."""
import argparse,hashlib,json,os,sqlite3,tempfile,secrets
from pathlib import Path
from contextlib import closing
from .config import Config
from .db import MIGRATIONS
from .media_custody import verify_inventory
from .storage import ObjectUnavailable

def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(65536),b''):h.update(chunk)
    return h.hexdigest()

def inspect(path):
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True)) as c:
        if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or c.execute('PRAGMA foreign_key_check').fetchone():raise ValueError('Invalid database integrity')
        applied=dict(c.execute('SELECT version,sha256 FROM schema_migrations'))
        expected={p.name:sha(p) for p in MIGRATIONS.glob('*.sql')}
        if applied!=expected:raise ValueError('Migration manifest mismatch')
        if c.execute("SELECT value FROM system_metadata WHERE key='product'").fetchone()!=('TCDC',):raise ValueError('Not a TCDC database')
        try:
            verify_inventory(c.execute('SELECT png,sha256 FROM product_media_objects'))
        except ObjectUnavailable:
            raise ValueError('Snapshot media integrity failed') from None
        return applied

def regular_private_file(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_nlink!=1:raise ValueError('Unsafe backup file')

def private_dir(path):
    path.mkdir(mode=0o700,parents=False,exist_ok=False);os.chmod(path,0o700)

def snapshot(cfg,destination):
    if cfg.environment not in ('development','test','staging'):raise ValueError('Local environments only')
    dest=Path(destination).resolve();source=cfg.database
    regular_private_file(source)
    source=source.resolve()
    if dest==cfg.root.resolve() or cfg.root.resolve() in dest.parents:raise ValueError('Backup must be outside runtime data directory')
    private_dir(dest)
    db=dest/'snapshot.sqlite3';manifest=dest/'manifest.json'
    try:
        fd=os.open(db,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd)
        with closing(sqlite3.connect(source.as_uri()+'?mode=ro',uri=True)) as a, closing(sqlite3.connect(db)) as b:a.backup(b);b.execute('PRAGMA journal_mode=DELETE')
        applied=inspect(db);payload={'format':1,'scope':'database_only','environment':cfg.environment,'sha256':sha(db),'migrations':applied}
        fd=os.open(manifest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f:json.dump(payload,f,indent=2)
        return payload
    except BaseException:
        for f in dest.iterdir():f.unlink()
        dest.rmdir();raise

def rehearse(cfg,source,destination):
    if cfg.environment not in ('development','test','staging'):raise ValueError('Local environments only')
    src=Path(source);dest=Path(destination).resolve()
    if src.is_symlink() or not src.is_dir():raise ValueError('Unsafe snapshot directory')
    regular_private_file(src/'manifest.json');regular_private_file(src/'snapshot.sqlite3')
    src=src.resolve()
    if dest==cfg.root.resolve() or cfg.root.resolve() in dest.parents:raise ValueError('Restore must be outside runtime data directory')
    manifest=json.loads((src/'manifest.json').read_text());db=src/'snapshot.sqlite3'
    if manifest.get('format')!=1 or manifest.get('scope')!='database_only' or manifest.get('environment')!=cfg.environment or sha(db)!=manifest.get('sha256'):raise ValueError('Snapshot verification failed')
    if inspect(db)!=manifest.get('migrations'):raise ValueError('Snapshot migration verification failed')
    private_dir(dest);out=dest/'rehearsal.sqlite3'
    try:
        fd=os.open(out,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'wb') as w,db.open('rb') as r:
            for chunk in iter(lambda:r.read(65536),b''):w.write(chunk)
        if sha(out)!=manifest['sha256']:raise ValueError('Copy verification failed')
        # Do not restore reusable browser/admin credentials into rehearsal.
        with closing(sqlite3.connect(out)) as c:
            c.execute('DELETE FROM sessions');c.execute('UPDATE platform_credentials SET revoked_at=COALESCE(revoked_at,unixepoch())');
            if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='integration_keys'").fetchone():c.execute('UPDATE integration_keys SET revoked_at=COALESCE(revoked_at,unixepoch())')
            c.execute('UPDATE identity_challenges SET consumed_at=COALESCE(consumed_at,unixepoch())')
            if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_challenges'").fetchone():c.execute('UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,unixepoch())')
            if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='institutional_accounts'").fetchone():
                if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='institutional_mfa_factors'").fetchone():
                    c.execute('DELETE FROM institutional_sessions')
                    c.execute('DELETE FROM institutional_mfa_factors')
                for ident,rev in c.execute("SELECT id,revision FROM institutional_accounts WHERE state<>'disabled'").fetchall():
                    c.execute("UPDATE institutional_accounts SET state='disabled',password_hash=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=?",(ident,))
                    c.execute("INSERT INTO institutional_identity_events VALUES (?,?, 'offline_restore','account.disable',?,unixepoch())",(secrets.token_hex(16),ident,rev+1))
            c.execute("UPDATE staff_invitations SET state='revoked',closed_at=unixepoch() WHERE state='pending'")
            # The order/request hash is both a tracking credential and replay key.
            # Preserve conversion links by rotating identical hashes together.
            hashes={r[0] for table in ('commerce_orders','commercial_requests')
                    for r in c.execute('SELECT request_hash FROM '+table)}
            used=set(hashes)
            for old in hashes:
                new=secrets.token_hex(32)
                while new in used: new=secrets.token_hex(32)
                used.add(new)  # never expose replacement credentials
                for table in ('commerce_orders','commercial_requests'):
                    c.execute('UPDATE '+table+' SET request_hash=? WHERE request_hash=?',(new,old))
            c.execute("INSERT INTO system_metadata(key,value) VALUES ('restore_quarantine','offline_only') ON CONFLICT(key) DO UPDATE SET value=excluded.value")
            c.commit()
        inspect(out)
        return {'status':'verified_offline','scope':'database_only','credentials_invalidated':True,'guest_tracking_keys_invalidated':True,'restore_quarantined':True,'activated':False}
    except BaseException:
        for f in dest.iterdir():f.unlink()
        dest.rmdir();raise

def main():
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest='action',required=True);s=sub.add_parser('snapshot');s.add_argument('destination');r=sub.add_parser('rehearse');r.add_argument('source');r.add_argument('destination');a=p.parse_args();cfg=Config.load()
    result=snapshot(cfg,a.destination) if a.action=='snapshot' else rehearse(cfg,a.source,a.destination);print(json.dumps(result,indent=2))
if __name__=='__main__':main()
