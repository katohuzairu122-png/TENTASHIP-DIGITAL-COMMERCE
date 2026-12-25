"""Integrated synthetic shared occupancy and negotiated product quote acceptance."""
import json,secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.identity import Fault,now
from tcdc.db import connect
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.operations import Operations
from tcdc.transactions import Transactions
from tcdc.shared_capacity import Capacity,peak
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    ident,u,token,b,branch,k,e,inv,i,req=fixture(cfg)
    path=cfg.database;cap=Capacity(path);ops=Operations(path);tx=Transactions(cfg);orders=Orders(cfg)
    check(peak([(0,10),(10,20)],0,20)==1,'half-open boundaries')
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    def resource(n,br=branch):
        return req.resources(u,b,{'catalogue_id':k,'branch_id':br,'kind':'appointment','label':'Synthetic '+str(n)})['id']
    ids=[resource(n) for n in range(3)]
    foreign_branch=ident.create_branch(u,b,'Other','UTC')['id'];foreign=resource('foreign',foreign_branch)
    group={'branch_id':branch,'label':'Shared operator pool','capacity':2,'resource_ids':ids}
    denied('not_found',lambda:cap.groups(u,b,group|{'resource_ids':[ids[0],foreign]}))
    denied('invalid_capacity_members',lambda:cap.groups(u,b,group|{'resource_ids':[ids[0],ids[0]]}))
    other=ident.register('capacity-outsider@example.test','synthetic-password-123','outsider')['id']
    ot=ident.login('capacity-outsider@example.test','synthetic-password-123','outsider')['access_token']
    endpoint='/api/v1/businesses/'+b+'/capacity-groups'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,ot,group)[0]==404,'tenant denial')
        code,out=request(port,endpoint,token,group)
        check(code==201 and out['items'][0]['capacity']==2,'create group')
        check(request(port,endpoint,token,group)[0]==409,'immutable membership')
    start=(now()//60+180)*60
    def submit(r,at=start):
        key=secrets.token_hex(32)
        row=req.submit('store',k,{'version':1,'request_token':key,'kind':'appointment','branch_id':branch,'details':{'resource_id':r,'starts_at':at,'ends_at':at+1800}},'guest')[0]
        return row,key
    pending=[submit(r) for r in ids]
    def confirm(pair):
        row,key=pair
        try:req.merchant(u,b,row['id'],{'action':'confirm','expected_revision':1});return row['id']
        except Fault as ex:check(ex.code=='shared_capacity_conflict','unexpected denial '+ex.code);return None
    with ThreadPoolExecutor(3) as pool:winners=[v for v in pool.map(confirm,pending) if v]
    check(len(winners)==2,'capacity race')
    for r in ids:
        view=ops.calendar(u,b,r,start,start+1800)
        check(view['shared_capacity']['peak_occupied']==2,'peak calendar')
    remaining=next((row,key) for row,key in pending if row['id'] not in winners)
    denied('shared_capacity_conflict',lambda:confirm_direct(req,u,b,remaining[0]))
    req.merchant(u,b,winners[0],{'action':'cancel','expected_revision':2})
    check(confirm_direct(req,u,b,remaining[0])['state']=='confirmed','release frees capacity')
    # Adjacent intervals may share capacity without being counted as simultaneous.
    future,key=submit(ids[0],start+1800)
    check(confirm_direct(req,u,b,future)['state']=='confirmed','adjacent capacity')
    req.settings(u,b,k,{'kind':'quote','enabled':True})
    def accepted(entry,version,amount,sku=None):
        key=secrets.token_hex(32);details={'entry_id':entry,'quantity':2,'requirements':'Synthetic requirements'}
        if sku is not None:details['variant_sku']=sku
        row=req.submit('store',k,{'version':version,'request_token':key,'kind':'quote','branch_id':branch,'details':details},'guest')[0]
        row=req.merchant(u,b,row['id'],{'action':'offer','expected_revision':1,'offer':{'amount_minor':amount,'currency':'UGX','terms':'Synthetic negotiated terms','expires_at':now()+3600}})
        return req.guest(row['id'],key,{'action':'accept','expected_revision':2}),key
    q,key=accepted(e,1,1500)
    preview=tx.authorize(q['id'],key)['estimate']
    check(preview['totals'][0]['amount_minor']==1500 and preview['lines'][0]['unit_amount_minor']==750,'negotiated amount')
    check(preview['quotation']['pricing_basis']=='accepted_negotiated_offer','pricing source')
    denied('price_changed',lambda:tx.authorize(q['id'],key,{'expected_revision':3,'currency':'UGX','amount_minor':2000}))
    tx.authorize(q['id'],key,{'expected_revision':3,'currency':'UGX','amount_minor':1500})
    order=tx.convert(u,b,q['id'],{'expected_revision':3})
    check(order['state']=='submitted' and order['estimate']['totals'][0]['amount_minor']==1500,'negotiated order')
    before=inv.read(u,b,branch,i)['on_hand']
    orders.merchant(u,b,order['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(u,b,branch,i)['on_hand']==before-2,'ordinary allocation')
    q2,key2=accepted(e,1,1501)
    remainder=tx.authorize(q2['id'],key2)['estimate']['lines'][0]
    check(remainder['unit_amount_minor']==750 and remainder['unit_price_remainder_minor']==1 and remainder['subtotal_minor']==1501,'exact remainder allocation')
    cat=Catalogue(path);v=cat.entry(u,b,k,{'name':'Synthetic variants','kind':'product'})['id']
    Products(path).replace(u,b,k,v,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000},'variants':[{'sku':'blue','options':{'Colour':'Blue'}}]}})
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});version=cat.public(k)['version']
    unspecified,uk=accepted(v,version,1800)
    denied('quote_requires_manual_review',lambda:tx.authorize(unspecified['id'],uk))
    specified,sk=accepted(v,version,1800,'blue')
    estimate=tx.authorize(specified['id'],sk)['estimate']
    check(estimate['lines'][0]['variant_sku']=='blue' and estimate['lines'][0]['options']=={'Colour':'Blue'},'variant identity')
    tx.authorize(specified['id'],sk,{'expected_revision':3,'currency':'UGX','amount_minor':1800})
    o=tx.convert(u,b,specified['id'],{'expected_revision':3})
    check(o['estimate']['quotation']['accepted_offer']['terms']=='Synthetic negotiated terms','terms retained')
    check(orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1})['state']=='accepted','variant order accepted')
    return {'block':'IPT-05D/E completion','status':'PASS','competing_bookings':3,'capacity':2,'successful_confirmations':2,'negotiated_quote':'PASS','variant_quote':'PASS','production_ready':False}

def confirm_direct(req,u,b,row):
    return req.merchant(u,b,row['id'],{'action':'confirm','expected_revision':1})

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_shared_capacity')==46,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_shared_capacity',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()

if __name__=='__main__':main()
