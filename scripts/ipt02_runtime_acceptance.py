"""Real application-path acceptance on a newly initialized disposable PostgreSQL schema."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json, secrets
from tcdc.pg_runtime import PgTestConfig
from tcdc.pg_rehearsal import connect as pg_connect, initialize
from tcdc.db import connect
from tcdc.release import schema_ready
from tcdc.identity import Identity, Fault, now
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.inventory import Inventory
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.finance import Finance
from tcdc.jobs import Jobs
from tcdc.analytics import report
from tcdc.pcom_acceptance import CHECKS
from pcom_b07_smoke import run


def config(root):
    cfg=PgTestConfig('test',root)
    with pg_connect() as raw:assert initialize(raw,cfg.schema)==39
    assert schema_ready(cfg.database)
    return cfg


def race(fn,items):
    def attempt(v):
        try:fn(v);return 'ok'
        except Fault as exc:return exc.code
    with ThreadPoolExecutor(max_workers=2) as pool:return sorted(pool.map(attempt,items))


def verify(cfg,order,secret,request,request_secret):
    path=cfg.database
    with connect(path) as c:
        c.execute('BEGIN');b=c.execute('SELECT business_id FROM commerce_orders WHERE id=?',(order,)).fetchone()[0]
        u=c.execute("SELECT user_id FROM memberships WHERE business_id=? AND role='owner'",(b,)).fetchone()[0]
        assert all(c.execute(q).fetchone()[0]==0 for k,q in CHECKS.items() if k!='foreign_key_violations')
        assert c.execute("SELECT COUNT(*) FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f' AND NOT convalidated").fetchone()[0]==0
    r=report(path,u,b);assert r['offline_finance'][0]['declared_receipts_minor']==90000
    assert r['products']['top_fulfilled'][0]['units']==2
    assert Orders(cfg).guest(order,secret)['state']=='fulfilled'
    assert Requests(cfg).guest(request,request_secret)['state']=='confirmed'
    print('PASS PostgreSQL pilot integrity, analytics and private tracking',flush=True)
    # Real domain transactions, not direct SQL simulations.
    ident=Identity(path);u=ident.register('race@example.test','password-12345','race')['id'];b=ident.create_business(u,'Synthetic race')['id'];branch=ident.create_branch(u,b,'Main','UTC')['id'];cat=Catalogue(path);k=cat.create(u,b,{'name':'Race'})['id'];e=cat.entry(u,b,k,{'name':'Stock','kind':'product'})['id'];Products(path).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000}}});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});inv=Inventory(path);i=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':1})['item_id'];orders=Orders(cfg);orders.settings(u,b,k,{'enabled':True})
    payload=lambda:{'version':1,'request_token':secrets.token_hex(32),'lines':[{'entry_id':e,'variant_sku':None,'quantity':1}]}
    submitted=[orders.submit('store',k,payload(),'race')[0]['id'] for _ in range(2)]
    assert race(lambda o:orders.merchant(u,b,o,{'state':'accepted','expected_revision':1,'branch_id':branch}),submitted)==['insufficient_stock','ok']
    assert inv.read(u,b,branch,i)['on_hand']==0
    with connect(path) as c:
        winning=c.execute("SELECT id FROM commerce_orders WHERE business_id=? AND state='accepted'",(b,)).fetchone()[0]
    f=Finance(cfg)
    assert race(lambda _:f.merchant(u,b,winning,{'action':'offline_receipt','amount_minor':1000,'currency':'UGX','request_key':secrets.token_hex(32)}),range(2))==['amount_exceeds_balance','ok']
    assert f.merchant(u,b,winning)['declared_received_minor']==1000
    req=Requests(cfg);req.settings(u,b,k,{'kind':'appointment','enabled':True});resource=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic slot'})['id'];start=now()+7200
    appointments=[req.submit('store',k,{'request_token':secrets.token_hex(32),'version':1,'kind':'appointment','branch_id':branch,'details':{'resource_id':resource,'starts_at':start,'ends_at':start+1800}},'race')[0]['id'] for _ in range(2)]
    assert race(lambda a:req.merchant(u,b,a,{'action':'confirm','expected_revision':1}),appointments)==['booking_conflict','ok']
    jobs=Jobs(path);key=jobs.enqueue('foundation.noop',{});assert race(lambda _:claim(jobs,key),range(2))==['no_job','ok']
    print('PASS PostgreSQL competing order acceptance, booking confirmation, receipt cap and job lease',flush=True)

def claim(jobs,key):
    v=jobs.claim()
    if not v:raise Fault(409,'no_job')
    assert v['id']==key

if __name__=='__main__':run(verify,config_factory=config)
