"""Local release rehearsal: synthetic data only, no external calls."""
import json, tempfile, time, statistics, threading, urllib.request, urllib.error
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from wsgiref.simple_server import make_server, WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.release import preflight
from tcdc.backup import snapshot,rehearse,inspect
from tcdc.app import create_app
from tcdc.identity import Identity
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp);cfg=Config('staging',root/'runtime');migrate(cfg.database);migrate(cfg.database)
    identity=Identity(cfg.database);u=identity.register('release@example.test','password-12345','local')['id'];b=identity.create_business(u,'Synthetic release merchant')['id'];identity.login('release@example.test','password-12345','local')
    before=inspect(cfg.database);assert len(before)==len(list(MIGRATIONS.glob("*.sql")))
    manifest=snapshot(cfg,root/'backup');assert manifest['migrations']==before
    recovery=rehearse(cfg,root/'backup',root/'restored');assert recovery['credentials_invalidated'] and not recovery['activated']
    restored=root/'restored'/'rehearsal.sqlite3';assert inspect(restored)==before
    with connect(restored) as c:assert c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]==0;assert c.execute('SELECT COUNT(*) FROM businesses WHERE id=?',(b,)).fetchone()[0]==1
    with connect(cfg.database) as c:assert c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]==1
    print('PASS fresh migration, repeat migration, backup/restore and session invalidation; original intact')
    result=preflight(cfg);assert result['schema_manifest_matches'] and not result['release_ready'];print('PASS local preflight',json.dumps(result))
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();origin=f'http://127.0.0.1:{srv.server_port}'
        def get(path):
            start=time.perf_counter()
            with urllib.request.urlopen(origin+path,timeout=10) as response:
                data=response.read();assert response.status==200;assert response.headers['Cache-Control']=='no-store';assert response.headers['X-Content-Type-Options']=='nosniff'
            return (time.perf_counter()-start)*1000,len(data)
        try:
            paths=['/','/merchant','/merchant/design','/merchant/orders','/merchant/finance','/track-order','/track-request','/track-finance','/platform','/api/v1/health','/api/v1/ready']
            for p in paths: get(p);print('PASS HTTP',p)
            for path in ['/api/v1/health','/api/v1/ready','/merchant']:
                started=time.perf_counter();n=100
                with ThreadPoolExecutor(max_workers=4) as pool: samples=list(pool.map(lambda _:get(path)[0],range(n)))
                s=sorted(samples);print('BENCHMARK',json.dumps({'route':path,'requests':n,'client_concurrency':4,'p50_ms':round(statistics.median(s),2),'p95_ms':round(s[94],2),'max_ms':round(max(s),2),'elapsed_seconds':round(time.perf_counter()-started,3)}))
        finally:srv.shutdown();thread.join()
    print('PASS local rehearsal; production performance and browser acceptance not established')
