"""Bounded synthetic stock expiry and conversion consent acceptance on SQLite/PG."""
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from tcdc.identity import Identity,Fault,now
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.inventory import Inventory
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.transactions import Transactions
from tcdc.jobs import Jobs
from tcdc.worker import Worker,Limits
from tcdc.db import connect
from tcdc.app import create_app
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def check(condition,label):
    if not condition:raise AssertionError(label)

def denied(code,action):
    try:action()
    except Fault as ex:check(ex.code==code,'unexpected fault '+ex.code)
    else:raise AssertionError('expected denial '+code)

def fixture(cfg):
    path=cfg.database
    identity=Identity(path);pw='synthetic-password-123'
    u=identity.register('ipt05a-owner@example.test',pw,'owner')['id']
    token=identity.login('ipt05a-owner@example.test',pw,'owner')['access_token']
    b=identity.create_business(u,'Synthetic reservation')['id']
    branch=identity.create_branch(u,b,'Main','UTC')['id']
    cat=Catalogue(path);k=cat.create(u,b,{'name':'Stock'})['id']
    e=cat.entry(u,b,k,{'name':'Product','kind':'product'})['id']
    Products(path).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000}}})
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
    inv=Inventory(path);i=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':10})['item_id']
    orders=Orders(cfg);orders.settings(u,b,k,{'enabled':True})
    req=Requests(cfg);req.settings(u,b,k,{'kind':'product','enabled':True})
    return identity,u,token,b,branch,k,e,inv,i,req

def run(cfg):
    identity,u,token,b,branch,k,e,inv,i,req=fixture(cfg)
    path=cfg.database;tx=Transactions(cfg);q=Jobs(path)
    def confirmed():
        secret=secrets.token_hex(32)
        r=req.submit('store',k,{'version':1,'request_token':secret,'kind':'product','branch_id':branch,'details':{'entry_id':e,'variant_sku':None,'quantity':2}},'guest')[0]
        r=req.merchant(u,b,r['id'],{'action':'confirm','expected_revision':1,'ttl_seconds':600})
        preview=tx.authorize(r['id'],secret)
        total=preview['estimate']['totals'][0]
        tx.authorize(r['id'],secret,{'expected_revision':r['revision'],'amount_minor':total['amount_minor'],'currency':total['currency']})
        return r,secret,total
    r,secret,total=confirmed()
    url='/api/v1/public/requests/'+r['id']+'/conversion'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,url+'/revoke',secrets.token_hex(32),{'expected_revision':2})[0]==404,'foreign guest')
        code,out=request(port,url+'/revoke',secret,{'expected_revision':2})
        check(code==200 and out['status']=='revoked' and out['request_revision']==3,'HTTP revoke')
        check(request(port,url,secret)[1]['status']=='revoked','read revocation')
        check(request(port,url,secret,{'expected_revision':3,'amount_minor':total['amount_minor'],'currency':total['currency']})[0]==409,'reauthorization')
    denied('consent_revoked',lambda:tx.convert(u,b,r['id'],{'expected_revision':3}))
    check(inv.read(u,b,branch,i)['on_hand']==10 and inv.read(u,b,branch,i)['available']==8,'retained hold')
    req.merchant(u,b,r['id'],{'action':'cancel','expected_revision':3})
    r2,s2,_=confirmed()
    def race(n):
        try:
            if n:tx.convert(u,b,r2['id'],{'expected_revision':2})
            else:tx.revoke_consent(r2['id'],s2,{'expected_revision':2})
            return 'ok'
        except Fault as ex:return ex.code
    with ThreadPoolExecutor(2) as ex:out=list(ex.map(race,[0,1]))
    check(out.count('ok')==1 and out.count('stale_revision')==1,'consent/conversion race')
    if req.guest(r2['id'],s2)['state']=='confirmed':req.merchant(u,b,r2['id'],{'action':'cancel','expected_revision':3})
    with connect(path) as c:
        check(c.execute('SELECT request_revision FROM reservation_conversions WHERE request_id=?',(r['id'],)).fetchone()[0]==2,'immutable consent')
        check(sum(json.loads(x[0]).get('conversion_consent_revoked',False) for x in c.execute('SELECT details FROM commercial_request_events WHERE request_id=?',(r['id'],)))==1,'withdrawal audit')
    # Create already-expired holds using the normal inventory API and a synthetic past clock.
    current=now()
    with patch('tcdc.inventory.now',return_value=current-100):
        holds=[inv.reserve(u,b,branch,i,{'request_key':'expired-'+str(n),'quantity':1,'ttl_seconds':10}) for n in range(3)]
    stock=inv.read(u,b,branch,i)
    endpoint='/api/v1/businesses/'+b+'/branches/'+branch+'/inventory/expiry-jobs'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,None,{'limit':2})[0]==401,'anonymous queue')
        code,first=request(port,endpoint,token,{'limit':2})
        check(code==202,'queue')
        code,duplicate=request(port,endpoint,token,{'limit':2})
        check(code==202 and duplicate['deduplicated'] and duplicate['job_id']==first['job_id'],'deduplication')
    claim=q.claim(1)
    check(claim['id']==first['job_id'] and not q.finish(claim,True),'generic completion forbidden')
    with patch.object(q,'clock',return_value=int(claim['lease_until'])):
        check(q.execute_expiry(claim)=='lease_lost','expired lease')
    # Reclaim the same job at its lease expiry, ignore tampered caller payload.
    with patch.object(q,'clock',return_value=int(claim['lease_until'])):
        recovered=q.claim(30)
        check(q.execute_expiry(recovered|{'payload':'{}'})=='completed','authoritative payload')
        check(q.execute_expiry(recovered)=='lease_lost','duplicate effect')
    with connect(path) as c:
        check(c.execute("SELECT COUNT(*) FROM inventory_reservations WHERE business_id=? AND state='expired'",(b,)).fetchone()[0]==2,'bounded expiry')
        check(c.execute("SELECT COUNT(*) FROM inventory_events WHERE business_id=? AND action='expire' AND reason=?",(b,'authorized expiry job '+first['job_id'])).fetchone()[0]==2,'job audit')
        check(token not in c.execute('SELECT payload FROM jobs WHERE id=?',(first['job_id'],)).fetchone()[0],'token custody')
    check(inv.read(u,b,branch,i)['on_hand']==stock['on_hand'],'stock preservation')
    next_job=q.enqueue_expiry(token,b,branch,2)
    if cfg.environment=='staging' or hasattr(cfg,'pool'):
        check(Worker(cfg,Limits(max_jobs=1,max_idle=1)).run()['completed']==1,'real worker')
    else:check(q.process_one()=='completed','worker handler')
    with connect(path) as c:
        check(c.execute("SELECT COUNT(*) FROM inventory_reservations WHERE business_id=? AND state='expired'",(b,)).fetchone()[0]==3,'remaining expiry')
    # Permission loss after enqueue must not mutate stock; use a separately delegated manager.
    manager=identity.register('ipt05a-manager@example.test','synthetic-password-123','manager')['id']
    mt=identity.login('ipt05a-manager@example.test','synthetic-password-123','manager')['access_token']
    identity.grant(u,b,manager,'manager',None)
    with patch('tcdc.inventory.now',return_value=current-100):
        hold=inv.reserve(u,b,branch,i,{'request_key':'denied-expiry','quantity':1,'ttl_seconds':10})
    denied_job=q.enqueue_expiry(mt,b,branch)
    with connect(path) as c:c.execute('DELETE FROM memberships WHERE business_id=? AND user_id=?',(b,manager))
    check(q.process_one()=='failed','permission recheck')
    with connect(path) as c:
        check(c.execute('SELECT state FROM inventory_reservations WHERE id=?',(hold['id'],)).fetchone()[0]=='held','unauthorized effect')
        check(c.execute('SELECT state FROM jobs WHERE id=?',(denied_job['job_id'],)).fetchone()[0]=='queued','retry')
    return {'block':'IPT-05A','status':'PASS','checks':['guest_revocation','conversion_race','immutable_consent','scoped_queue','lease_fencing','bounded_expiry','permission_recheck'],'production_ready':False}


def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as root:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_reservations')==38,'schema')
        pool=PgPool(maximum=4)
        try:
            cfg=PgTestConfig('test',Path(root),schema='tcdc_ipt05_reservations',pool=pool)
            print(json.dumps(run(cfg),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()


if __name__=='__main__':main()
