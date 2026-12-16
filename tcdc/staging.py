"""Explicit, fresh, synthetic-only local staging rehearsal workspace.
Not a production launcher. A marker is a consistency check, not authorization.
"""
import argparse
import json
import os
import secrets
import sqlite3
import stat
from pathlib import Path
from contextlib import closing
from .config import Config
from .db import migrate, restore_quarantined
from .release import schema_ready
from .environment import validate_settings
MARKER = 'tcdc-rehearsal.json'
SCHEMA = 2

def canonical(path):
    p = Path(os.path.abspath(path))
    for part in (p, *p.parents):
        if part.is_symlink():
            raise ValueError('Symlinked workspace path is not allowed')
    return p

def initialize(path):
    root=canonical(path)
    if not root.parent.is_dir(): raise ValueError('Workspace parent must already exist')
    root.mkdir(mode=0o700, exist_ok=False)
    cfg=Config('staging',root)
    migrate(cfg.database)
    identifier=secrets.token_hex(16)
    with closing(sqlite3.connect(cfg.database)) as c:
        c.execute("INSERT INTO system_metadata(key,value) VALUES('rehearsal_workspace_id',?)",(identifier,));c.commit()
    if os.name=='posix':os.chmod(cfg.database,0o600)
    marker={'schema':SCHEMA,'product':'TCDC','environment':'staging','synthetic_only':True,'root':str(root),'workspace_id':identifier}
    with os.fdopen(os.open(root/MARKER,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'w',encoding='utf-8') as out:
        json.dump(marker,out,sort_keys=True);out.write('\n')
    return status(root)

def checked_config(path,port=8081,*,verify_schema=True):
    root=canonical(path)
    if os.name=='posix' and (not root.is_dir() or root.stat().st_uid!=os.geteuid() or stat.S_IMODE(root.stat().st_mode)&0o077):
        raise ValueError('Private rehearsal directory required')
    marker_path=root/MARKER
    if marker_path.is_symlink() or not marker_path.is_file() or marker_path.stat().st_nlink!=1:raise ValueError('Missing or invalid rehearsal marker')
    if marker_path.stat().st_size>4096:raise ValueError('Invalid rehearsal marker size')
    if os.name=='posix' and (marker_path.stat().st_uid!=os.geteuid() or stat.S_IMODE(marker_path.stat().st_mode)&0o077):raise ValueError('Private rehearsal marker required')
    marker=json.loads(marker_path.read_text(encoding='utf-8'))
    if not isinstance(marker,dict) or marker.get('schema')!=SCHEMA or marker.get('product')!='TCDC' or marker.get('environment')!='staging' or marker.get('synthetic_only') is not True or marker.get('root')!=str(root):
        raise ValueError('Rehearsal marker mismatch')
    identifier=marker.get('workspace_id')
    if not isinstance(identifier,str) or len(identifier)!=32 or any(x not in '0123456789abcdef' for x in identifier):raise ValueError('Invalid workspace identifier')
    cfg=Config('staging',root,'127.0.0.1',port)
    for p in (cfg.database,root/'tcdc.sqlite3-wal',root/'tcdc.sqlite3-shm'):
        if p.is_symlink() or (p.exists() and (not p.is_file() or p.stat().st_nlink!=1)):
            raise ValueError('Unsafe database path')
    if not cfg.database.is_file():raise ValueError('Missing rehearsal database')
    if os.name=='posix' and (cfg.database.stat().st_uid!=os.geteuid() or stat.S_IMODE(cfg.database.stat().st_mode)&0o077):raise ValueError('Private rehearsal database required')
    with closing(sqlite3.connect(cfg.database.as_uri()+'?mode=ro',uri=True,timeout=2)) as c:
        if c.execute("SELECT value FROM system_metadata WHERE key='rehearsal_workspace_id'").fetchone()!=(identifier,):raise ValueError('Rehearsal database identity mismatch')
    if restore_quarantined(cfg.database):raise ValueError("Offline restore is quarantined")
    if verify_schema and not schema_ready(cfg.database):raise ValueError('Database absent or migration manifest differs; no automatic migration')
    return cfg

def status(path):
    cfg=checked_config(path)
    with closing(sqlite3.connect(cfg.database.as_uri()+'?mode=ro',uri=True)) as c:
        integrity=c.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        foreign_keys=c.execute('PRAGMA foreign_key_check').fetchone() is None
    return {'environment':'staging','synthetic_only':True,'schema_manifest_matches':True,'quick_check_pass':integrity,'foreign_keys_pass':foreign_keys,'local_ready':integrity and foreign_keys,'production_supported':False,'owner_authorized':False,'release_ready':False}

def serve(path,port):
    cfg=checked_config(path,port)
    if not status(path)['local_ready']:raise ValueError('Database integrity check failed')
    from wsgiref.simple_server import make_server
    from .app import create_app
    with make_server(cfg.host,cfg.port,create_app(cfg)) as server:server.serve_forever()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=['init','status','serve']);parser.add_argument('workspace',type=Path);parser.add_argument('--port',type=int,default=8081)
    a=parser.parse_args()
    try:
        if os.environ.get('TCDC_ENV')!='staging':raise ValueError('Explicit staging environment required')
        validate_settings('staging')
        if a.command=='serve':serve(a.workspace,a.port);return 0
        result=initialize(a.workspace) if a.command=='init' else status(a.workspace)
        print(json.dumps(result,indent=2));return 0 if result['local_ready'] else 1
    except (ValueError,OSError,sqlite3.Error) as exc:
        parser.exit(1,'Rehearsal blocked by workspace or configuration validation\n')
if __name__=='__main__':raise SystemExit(main())
