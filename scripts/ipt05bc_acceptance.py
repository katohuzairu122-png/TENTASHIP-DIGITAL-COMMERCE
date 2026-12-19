"""Portable synthetic allocation/compensation and private calendar acceptance."""
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.identity import Fault,now
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.operations import Operations
from tcdc.products import Products
from tcdc.catalogue import Catalogue
from tcdc.db import connect
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    identity,u,token,b,branch,k,e,inv,i,req=fixture(cfg)
    path=cfg.database;orders=Orders(cfg);tx=Transactions(cfg)
    # 24 competing accepts against 12 tracked units; requests do not consume stock.
    v=inv.read(u,b,branch,i)
    inv.reconcile(u,b,branch,i,{'expected_revision':v['revision'],'on_hand':12,'reason':'Synthetic baseline'})
    def submit():
        return orders.submit('store',k,{'version':1,'request_token':secrets.token_hex(32),'lines':[{'entry_id':e,'variant_sku':None,'quantity':1}]},'ipt05bc')[0]['id']
    ids=[submit() for _ in range(24)]
    def accept(o):
        try:orders.merchant(u,b,o,{'state':'accepted','expected_revision':1,'branch_id':branch});return o
        except Fault as ex:check(ex.code=='insufficient_stock','unexpected acceptance fault');return None
    with ThreadPoolExecutor(4) as ex:winners=[x for x in ex.map(accept,ids) if x]
    check(len(winners)==12 and inv.read(u,b,branch,i)['on_hand']==0,'exact stock allocation')
    def compensate(o):
        try:tx.compensate(u,b,o,{'expected_revision':2,'reason':'Synthetic compensation'});return True
        except Fault as ex:check(ex.code=='stale_revision','compensation fault');return False
    with ThreadPoolExecutor(4) as ex:results=list(ex.map(compensate,winners+winners))
    check(sum(results)==12 and inv.read(u,b,branch,i)['on_hand']==12,'exact compensation')
    with connect(path) as c:
        check(c.execute('SELECT COUNT(*) FROM order_allocation_receipts WHERE business_id=?',(b,)).fetchone()[0]==12,'immutable allocation count')
    # Untracked options still need to identify the current variant; price snapshot stays immutable.
    cat=Catalogue(path);other=cat.entry(u,b,k,{'name':'Untracked','kind':'product'})['id']
    products=Products(path)
    def details(colour):
        products.replace(u,b,k,other,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000},'variants':[{'sku':'v','options':{'Colour':colour}}]}})
    details('Blue');cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
    version=cat.public(k)['version']
    o=orders.submit('store',k,{'version':version,'request_token':secrets.token_hex(32),'lines':[{'entry_id':e,'variant_sku':None,'quantity':1},{'entry_id':other,'variant_sku':'v','quantity':1}]},'ipt05bc')[0]['id']
    details('Red')
    denied('variant_changed',lambda:orders.merchant(u,b,o,{'state':'accepted','expected_revision':1,'branch_id':branch}))
    check(inv.read(u,b,branch,i)['on_hand']==12 and orders.merchant(u,b,o)['state']=='submitted','basket atomic rollback')
    # Calendar uses existing booking resources and scheduling rules; no customer data.
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    resource=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic room'})['id']
    ops=Operations(path);ops.booking(u,b,resource,{'expected_revision':0,'windows':[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)],'min_minutes':30,'max_minutes':120})
    start=(now()//60+120)*60;secret=secrets.token_hex(32)
    booking=req.submit('store',k,{'version':version,'request_token':secret,'kind':'appointment','branch_id':branch,'details':{'resource_id':resource,'starts_at':start,'ends_at':start+1800}},'ipt05bc')[0]
    req.merchant(u,b,booking['id'],{'action':'confirm','expected_revision':1})
    otheruser=identity.register('calendar-outsider@example.test','synthetic-password-123','outside')['id']
    ot=identity.login('calendar-outsider@example.test','synthetic-password-123','outside')['access_token']
    endpoint='/api/v1/businesses/'+b+'/booking-resources/'+resource+'/calendar';data={'starts_at':start-3600,'ends_at':start+3600}
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,None,data)[0]==401,'anonymous denied')
        check(request(port,endpoint,ot,data)[0]==404,'tenant denied')
        code,out=request(port,endpoint,token,data)
        check(code==200 and len(out['items'])==1 and out['items'][0]['blocks_capacity'],'calendar snapshot')
        check(out['schedule']['timezone']=='UTC' and not out['availability_guaranteed'],'rule and availability distinction')
        check(secret not in json.dumps(out) and 'payload' not in out['items'][0],'no private payload')
        check(request(port,endpoint,token,{'starts_at':start,'ends_at':start+32*86400})[0]==400,'range cap')
        req.merchant(u,b,booking['id'],{'action':'cancel','expected_revision':2})
        check(not request(port,endpoint,token,data)[1]['items'][0]['blocks_capacity'],'cancelled occupancy')
    return {'block':'IPT-05B/C','status':'PASS','accepted':12,'compensated':12,'attempted':24,'calendar':'PASS','production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_stock_calendar')==34,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_stock_calendar',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()

if __name__=='__main__':main()
