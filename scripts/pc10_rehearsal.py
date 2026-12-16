"""Fresh synthetic-only upgrade, failure rollback and isolated recovery. No external calls."""
import hashlib,json,shutil,sqlite3,tempfile,time,threading,secrets
from pathlib import Path
from contextlib import closing
from urllib.request import urlopen,Request
from urllib.error import HTTPError
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import MIGRATIONS,connect,migrate
from tcdc.release import schema_ready
from tcdc.release_gate import disposition
from tcdc.identity import Identity,Fault
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.inventory import Inventory
from tcdc.requests import Requests
from tcdc.finance import Finance
from tcdc.qr import QR
from tcdc.platform import Platform
from tcdc.integrations import Integrations
from tcdc.backup import snapshot,rehearse,sha
from tcdc.staging import initialize,status,checked_config
from tcdc.app import create_app

class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass

def clone(src,dest):
    assert not dest.exists()
    with closing(sqlite3.connect(src.as_uri()+'?mode=ro',uri=True)) as a, closing(sqlite3.connect(dest)) as b:a.backup(b)

def data_manifest(path,tables=None):
    with connect(path) as c:
        names=[r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='schema_migrations' ORDER BY name")]
        result={}
        for name in names if tables is None else tables:
            # Schema-owned table names, not externally provided.
            assert name in names
            rows=[tuple(r) for r in c.execute('SELECT * FROM "'+name.replace('"','""')+'"')]
            enc=sorted(json.dumps(r,ensure_ascii=True,default=lambda x:{'blob_hex':x.hex()},separators=(',',':')) for r in rows)
            result[name]={'count':len(rows),'sha256':hashlib.sha256(json.dumps(enc,separators=(',',':')).encode()).hexdigest()}
        return result

def ledger(path):
    with connect(path) as c:return dict(c.execute('SELECT version,sha256 FROM schema_migrations'))

def check(label,value=True):
    if not value:raise RuntimeError(label)
    print('PASS',label,flush=True)

def run():
    with tempfile.TemporaryDirectory(prefix='tcdc-pc10-') as temp:
        root=Path(temp);prefix=root/'prefix';prefix.mkdir();files=sorted(MIGRATIONS.glob('*.sql'));assert len(files)==21
        for f in files[:-1]:shutil.copy2(f,prefix/f.name)
        oldroot=root/'historical';oldroot.mkdir();oldcfg=Config('staging',oldroot);old=oldcfg.database;migrate(old,prefix)
        ident=Identity(old);u=ident.register('pc10@example.test','synthetic-password-123','pc10')['id'];b=ident.create_business(u,'Synthetic baseline')['id'];token=ident.login('pc10@example.test','synthetic-password-123','pc10')['access_token'];cat=Catalogue(old);k=cat.create(u,b,{'name':'Synthetic catalogue'})['id'];e=cat.entry(u,b,k,{'name':'Synthetic item','kind':'product'})['id'];Products(old).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
        branch=ident.create_branch(u,b,'Main','UTC')['id'];stock=Inventory(old);item=stock.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':10})['item_id']
        q=QR(old).create(u,b,{'catalogue_id':k,'kind':'table','branch_id':branch,'label':'Table 1'})['id'];orders=Orders(oldcfg);orders.settings(u,b,k,{'enabled':True});guest=secrets.token_hex(32);order=orders.submit('q',q,{'request_token':guest,'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}]},'pc10')[0];orders.merchant(u,b,order['id'],{'state':'accepted','expected_revision':1});Finance(oldcfg).merchant(u,b,order['id'],{'action':'offline_receipt','amount_minor':1000,'currency':'KWD','request_key':secrets.token_hex(32)})
        requests=Requests(oldcfg);requests.settings(u,b,k,{'kind':'product','enabled':True});r=requests.submit('q',q,{'request_token':secrets.token_hex(32),'version':1,'kind':'product','branch_id':branch,'details':{'entry_id':e,'variant_sku':None,'quantity':1}},'pc10')[0];requests.merchant(u,b,r['id'],{'action':'confirm','expected_revision':1,'ttl_seconds':600})
        check('synthetic order, receipt and active stock hold seeded',stock.read(u,b,branch,item)['available']==7)
        base=data_manifest(old);old_ledger=ledger(old);check('historical 20-migration source seeded',len(old_ledger)==20 and not schema_ready(old))
        baseline=root/'rollback.sqlite3';clone(old,baseline);check('offline rollback copy matches source',data_manifest(baseline)==base and ledger(baseline)==old_ledger)
        candidate=root/'candidate.sqlite3';clone(old,candidate);start=time.perf_counter();migrate(candidate);upgrade_ms=round((time.perf_counter()-start)*1000,2)
        check('forward migration 0021 applied to copy',schema_ready(candidate) and len(ledger(candidate))==21)
        check('all inherited table rows preserved',data_manifest(candidate,base)==base)
        after=data_manifest(candidate);migrate(candidate);check('repeat migration preserves all rows',after==data_manifest(candidate))
        # Inject a disposable extra migration with a statement that fails after DDL.
        bad=root/'bad-migrations';shutil.copytree(MIGRATIONS,bad);(bad/'0022_pc10_injected_failure.sql').write_text('CREATE TABLE pc10_failure_probe(id INTEGER);\nINSERT INTO table_that_does_not_exist VALUES (1);\n')
        fault=root/'fault.sqlite3';clone(old,fault)
        try:migrate(fault,bad)
        except sqlite3.Error:pass
        else:raise RuntimeError('injected migration unexpectedly succeeded')
        with connect(fault) as c:probe=c.execute("SELECT name FROM sqlite_master WHERE name IN ('pc10_failure_probe','pos_checkpoints')").fetchall()
        check('failed migration transaction rolled back DDL and ledger',not probe and ledger(fault)==old_ledger and data_manifest(fault)==base)
        check('source remains logically unchanged',data_manifest(old)==base and ledger(old)==old_ledger)
        check('rollback copy remains offline and not candidate-ready',not schema_ready(baseline) and data_manifest(baseline)==base)
        # Separate fresh marked workspace; not the historical or rollback database.
        cfgroot=root/'staging';check('explicit fresh staging initialized',initialize(cfgroot)['local_ready']);cfg=checked_config(cfgroot)
        i=Identity(cfg.database);owner=i.register('rehearsal@example.test','synthetic-password-123','local')['id'];business=i.create_business(owner,'Synthetic staging')['id'];session=i.login('rehearsal@example.test','synthetic-password-123','local')['access_token'];admin=Platform(cfg).provision('Synthetic operator','operator',30)['access_token'];key=Integrations(cfg).issue(business,session,{'label':'Local','kind':'api','scope':'events:read','ttl_seconds':600})['access_token']
        snapshot(cfg,root/'snapshot');start=time.perf_counter();rec=rehearse(cfg,root/'snapshot',root/'restore');restore_ms=round((time.perf_counter()-start)*1000,2);out=root/'restore'/'rehearsal.sqlite3'
        check('offline recovery checksum and schema verified',rec['credentials_invalidated'] and not rec['activated'] and schema_ready(out))
        with connect(out) as c:check('restored sessions and administrator/integration keys disabled',c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]==0 and c.execute('SELECT COUNT(*) FROM platform_credentials WHERE revoked_at IS NULL').fetchone()[0]==0 and c.execute('SELECT COUNT(*) FROM integration_keys WHERE revoked_at IS NULL').fetchone()[0]==0)
        check('source session still valid',i.authenticate(session)['id']==owner)
        with connect(cfg.database) as c:check('source admin and integration keys unchanged',c.execute('SELECT COUNT(*) FROM platform_credentials WHERE revoked_at IS NULL').fetchone()[0]==1 and c.execute('SELECT COUNT(*) FROM integration_keys WHERE revoked_at IS NULL').fetchone()[0]==1)
        check('restored copy not a marked staging workspace',not (out.parent/'tcdc-rehearsal.json').exists())
        with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as srv:
            th=threading.Thread(target=srv.serve_forever,daemon=True);th.start();origin=f'http://127.0.0.1:{srv.server_port}'
            try:
                for path in ('/','/merchant','/platform','/api/v1/health','/api/v1/ready'):
                    with urlopen(origin+path,timeout=5) as r:check('HTTP '+path,r.status==200 and r.headers['Cache-Control']=='no-store' and bool(r.read()))
                d=disposition(cfg);check('release gate remains NO_GO despite local readiness',d['local_schema_ready'] and not d['release_ready'] and len(d['gates'])==13 and len(d['owner_decisions'])==8)
            finally:srv.shutdown();th.join()
        print('METRICS',json.dumps({'upgrade_ms':upgrade_ms,'offline_restore_ms':restore_ms,'inherited_tables_compared':len(base),'inherited_rows_compared':sum(x['count'] for x in base.values()),'migration_count':21,'production_capacity_certified':False,'guest_tracking_hashes_invalidated':False}))
if __name__=='__main__':run()
