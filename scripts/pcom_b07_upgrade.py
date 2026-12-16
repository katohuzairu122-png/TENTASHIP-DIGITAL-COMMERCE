"""Rehearse v0.36.0 -> v0.37.0 on a disposable synthetic database using actual baseline source."""
import argparse,os,sys,tempfile,subprocess,zipfile,sqlite3,shutil,hashlib
from pathlib import Path
from tcdc.db import connect,migrate,MIGRATIONS
SEED=r'''
import sqlite3,sys,secrets
from test_pcom_b06 import ServiceTests
from tcdc.pcom_checkout import Checkout
from tcdc.orders import Orders
from tcdc.db import connect
x=ServiceTests();x.setUp();x.ready();a=x.confirm(x.submit());
orders=Orders(x.cfg);orders.settings(x.u,x.b,x.k,{'enabled':True});co=Checkout(x.cfg);co.configure(x.t,x.b,{'collection':True,'delivery':True,'expected_revision':0});
basket={'version':x.cat.public(x.k)['version'],'lines':[{'entry_id':x.e,'variant_sku':None,'quantity':1}],'mode':'collection'};terms=co.quote(x.b,basket,'synthetic')['checkout'];o,_=co.submit(x.b,basket|{'request_token':secrets.token_hex(32),'customer_name':'Synthetic guest','customer_phone':'+256700000001','delivery_destination':'','consent':{k:terms[k] for k in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True}},'synthetic');
with connect(x.cfg.database) as c,sqlite3.connect(sys.argv[1]) as dest:c.backup(dest)
x.doCleanups()
'''
def snapshot(path):
    with connect(path) as c:
        names=[r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name") if r[0]!='schema_migrations']
        data={n:sorted((tuple(r) for r in c.execute('SELECT * FROM "'+n+'"')),key=repr) for n in names};ledger=[tuple(r) for r in c.execute('SELECT * FROM schema_migrations ORDER BY version')];return data,ledger

def main():
    p=argparse.ArgumentParser();p.add_argument('baseline',type=Path);args=p.parse_args()
    with tempfile.TemporaryDirectory() as t:
        root=Path(t);old=root/'old';old.mkdir()
        with zipfile.ZipFile(args.baseline) as z:
            assert not z.testzip()
            for n in z.namelist():assert not Path(n).is_absolute() and '..' not in Path(n).parts
            z.extractall(old)
        source=next(old.iterdir());db=root/'old.sqlite3';env=os.environ|{'PYTHONPATH':str(source)+os.pathsep+str(source/'tests')};subprocess.run([sys.executable,'-c',SEED,str(db)],cwd=source,env=env,check=True)
        prior,ledger=snapshot(db);assert len(ledger)==26;print('PASS actual v0.36.0 synthetic baseline',len(prior),'tables',sum(map(len,prior.values())),'records');print('PASS baseline archive SHA256',hashlib.sha256(args.baseline.read_bytes()).hexdigest())
        old_files=sorted((source/'migrations').glob('*.sql'));assert len(old_files)==26 and all(f.read_bytes()==(MIGRATIONS/f.name).read_bytes() for f in old_files);print('PASS 26 inherited SQL files byte identical')
        failed=root/'failure.sqlite3';shutil.copy2(db,failed);bad=root/'bad';shutil.copytree(MIGRATIONS,bad);m=next(bad.glob('0027*'));m.write_text(m.read_text()+'\nINVALID SQL;\n');
        try:migrate(failed,bad)
        except sqlite3.Error:pass
        else:raise AssertionError('invalid migration unexpectedly succeeded')
        assert snapshot(failed)==(prior,ledger);print('PASS injected migration failure rolled back schema and data')
        migrate(db);after,applied=snapshot(db);assert len(applied)==27 and applied[:26]==ledger and all(after[k]==v for k,v in prior.items());assert all(not after[k] for k in ('pcom_alerts','pcom_alert_reads','pcom_entitlements','pcom_entitlement_events'));print('PASS 27 migrations, historical records and ledger preserved; no fabricated historical alerts or licences')
        migrate(db);assert snapshot(db)==(after,applied);print('PASS repeated migration is idempotent')
        with connect(db) as c:assert not c.execute('PRAGMA foreign_key_check').fetchall() and c.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
        print('PASS foreign key and database integrity')
if __name__=='__main__':main()
