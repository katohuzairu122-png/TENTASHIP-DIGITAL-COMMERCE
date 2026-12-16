"""Rehearse 22-to-23 migration using actual v0.31.0 source to seed a historical database.
Pass --baseline-dir pointing to the extracted, unchanged v0.31.0 package root.
"""
import argparse, subprocess, sys, os, tempfile, shutil, sqlite3
from pathlib import Path
from tcdc.db import MIGRATIONS, migrate, connect
from tcdc.release import schema_ready
from pc10_rehearsal import clone, data_manifest, ledger, check

SEED='''
import sys,secrets
from pathlib import Path
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.inventory import Inventory
from tcdc.requests import Requests
from tcdc.finance import Finance
from tcdc.qr import QR
cfg=Config('test',Path(sys.argv[1]));migrate(cfg.database);i=Identity(cfg.database);u=i.register('baseline@example.test','password-12345','test')['id'];b=i.create_business(u,'Legacy business')['id'];branch=i.create_branch(u,b,'Legacy branch','UTC')['id'];c=Catalogue(cfg.database);k=c.create(u,b,{'name':'Legacy catalogue'})['id'];e=c.entry(u,b,k,{'name':'Bag','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}});c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']});inv=Inventory(cfg.database);item=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':10})['item_id'];q=QR(cfg.database).create(u,b,{'catalogue_id':k,'kind':'table','branch_id':branch,'label':'Synthetic location'})['id'];o=Orders(cfg);o.settings(u,b,k,{'enabled':True});v=o.submit('q',q,{'request_token':secrets.token_hex(32),'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}]},'test')[0];o.merchant(u,b,v['id'],{'state':'accepted','expected_revision':1});Finance(cfg).merchant(u,b,v['id'],{'action':'offline_receipt','amount_minor':45000,'currency':'UGX','request_key':secrets.token_hex(32)});r=Requests(cfg);r.settings(u,b,k,{'kind':'product','enabled':True});a=r.submit('q',q,{'request_token':secrets.token_hex(32),'version':1,'kind':'product','branch_id':branch,'details':{'entry_id':e,'variant_sku':None,'quantity':1}},'test')[0];r.merchant(u,b,a['id'],{'action':'confirm','expected_revision':1,'ttl_seconds':600});assert inv.read(u,b,branch,item)['available']==7
from tcdc.pcom import PCOM
second=i.create_business(u,'Existing private PCOM')['id'];token=i.login('baseline@example.test','password-12345','test')['access_token'];PCOM(cfg).merchant(token,second,{'legal_identity':'individual','workspace':'personal','operating_model':'home','activity':'mixed','country':'UG','expected_revision':0})
'''
def run(baseline):
    assert 'version = "0.31.0"' in (baseline/'pyproject.toml').read_text()
    inherited=sorted((baseline/'migrations').glob('*.sql'));assert len(inherited)==22
    assert all(f.read_bytes()==(MIGRATIONS/f.name).read_bytes() for f in inherited)
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp);old=root/'baseline';old.mkdir();subprocess.run([sys.executable,'-c',SEED,str(old)],cwd=baseline,env={**os.environ,'PYTHONPATH':str(baseline)},check=True,timeout=20);source=old/'tcdc.sqlite3';base=data_manifest(source);oldledger=ledger(source)
        check('actual v0.31.0 seeded commercial database',len(oldledger)==22 and not schema_ready(source));candidate=root/'candidate.sqlite3';clone(source,candidate);migrate(candidate);check('migration 0023 applied',len(ledger(candidate))==23 and schema_ready(candidate));check('all inherited rows preserved',data_manifest(candidate,base)==base);after=data_manifest(candidate);migrate(candidate);check('repeat migration idempotent',data_manifest(candidate)==after)
        with connect(candidate) as c:check('no automatic B02 account or location enrolment',all(c.execute('SELECT COUNT(*) FROM '+t).fetchone()[0]==0 for t in ('pcom_accounts','pcom_locations','pcom_profile_creations')));check('integrity and foreign keys',c.execute('PRAGMA integrity_check').fetchone()[0]=='ok' and not c.execute('PRAGMA foreign_key_check').fetchall())
        bad=root/'bad';shutil.copytree(MIGRATIONS,bad);(bad/'0024_injected_failure.sql').write_text('CREATE TABLE pcom_probe(id INTEGER);\nINSERT INTO missing_table VALUES (1);\n');failed=root/'failed.sqlite3';clone(source,failed)
        try:migrate(failed,bad)
        except sqlite3.Error:pass
        else:raise AssertionError('migration failure not detected')
        check('migration failure rolled back ledger and tables',ledger(failed)==oldledger and data_manifest(failed)==base);check('original historical data preserved',data_manifest(source)==base and ledger(source)==oldledger);print('INHERITED TABLES',len(base),'ROWS',sum(v['count'] for v in base.values()))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--baseline-dir',required=True,type=Path);run(p.parse_args().baseline_dir.resolve())
