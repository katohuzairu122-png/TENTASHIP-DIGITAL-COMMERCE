"""Consolidated synthetic commercial acceptance in one isolated database."""
import json,secrets
from datetime import datetime,timezone,timedelta
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.db import connect
from tcdc.identity import Fault,now
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.operations import Operations
from tcdc.shared_capacity import Capacity
from tcdc.commerce_integrity import assess
from tcdc.release_gate import disposition
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt05f_acceptance import run as delivery_run
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    delivery=delivery_run(cfg,returned_case=True)
    check(delivery['status']=='PASS','delivery baseline')
    identity,u,t,b,branch,k,e,inv,item,req=fixture(cfg)
    tx=Transactions(cfg);orders=Orders(cfg);ops=Operations(cfg.database)
    # Exact wholesale pricing, ordinary tracked stock allocation and compensation.
    stock=inv.read(u,b,branch,item)
    inv.reconcile(u,b,branch,item,{'expected_revision':stock['revision'],'on_hand':1000,'reason':'Synthetic wholesale baseline'})
    req.settings(u,b,k,{'kind':'quote','enabled':True})
    def accepted(entry,version,qty,amount):
        key=secrets.token_hex(32)
        row=req.submit('store',k,{'version':version,'request_token':key,'kind':'quote','branch_id':branch,'details':{'entry_id':entry,'quantity':qty,'requirements':'Synthetic wholesale terms'}},'guest')[0]
        row=req.merchant(u,b,row['id'],{'action':'offer','expected_revision':1,'offer':{'amount_minor':amount,'currency':'UGX','terms':'Synthetic agreed terms','expires_at':now()+3600}})
        return req.guest(row['id'],key,{'action':'accept','expected_revision':2}),key
    q,key=accepted(e,1,250,187500)
    preview=tx.authorize(q['id'],key)['estimate']
    check(preview['lines'][0]['quantity']==250 and preview['lines'][0]['unit_amount_minor']==750,'wholesale quote')
    tx.authorize(q['id'],key,{'expected_revision':3,'amount_minor':187500,'currency':'UGX'})
    def convert(_):return tx.convert(u,b,q['id'],{'expected_revision':3})
    with ThreadPoolExecutor(2) as pool:out=list(pool.map(convert,[1,2]))
    order=out[0];check(order['id']==out[1]['id'] and order['state']=='submitted','one conversion')
    check(inv.read(u,b,branch,item)['on_hand']==1000,'no early allocation')
    order=orders.merchant(u,b,order['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(u,b,branch,item)['on_hand']==750,'exact wholesale allocation')
    tx.compensate(u,b,order['id'],{'expected_revision':2,'reason':'Synthetic cancellation'})
    check(inv.read(u,b,branch,item)['on_hand']==1000,'exact wholesale compensation')
    q2,key2=accepted(e,1,250,187501)
    remainder=tx.authorize(q2['id'],key2)['estimate']['lines'][0]
    check(remainder['unit_amount_minor']==750 and remainder['unit_price_remainder_minor']==1 and remainder['subtotal_minor']==187501,'exact wholesale remainder')
    q3,key3=accepted(e,1,1250,937500)
    tx.authorize(q3['id'],key3,{'expected_revision':3,'amount_minor':937500,'currency':'UGX'})
    o3=tx.convert(u,b,q3['id'],{'expected_revision':3})
    denied('insufficient_stock',lambda:orders.merchant(u,b,o3['id'],{'state':'accepted','expected_revision':1}))
    check(inv.read(u,b,branch,item)['on_hand']==1000,'oversell denied')
    denied('invalid_line',lambda:orders.submit('store',k,{'version':1,'request_token':secrets.token_hex(32),'lines':[{'entry_id':e,'variant_sku':None,'quantity':101}]},'guest'))
    cat=Catalogue(cfg.database);other=cat.entry(u,b,k,{'name':'Untracked goods','kind':'product'})['id']
    Products(cfg.database).replace(u,b,k,other,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000}}})
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});version=cat.public(k)['version']
    q4,key4=accepted(other,version,250,187500)
    denied('wholesale_stock_tracking_required',lambda:tx.authorize(q4['id'],key4))
    # Generic closures preserve the authoritative existing rule and confirmed booking.
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    ids=[req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic '+str(n)})['id'] for n in range(3)]
    Capacity(cfg.database).groups(u,b,{'branch_id':branch,'label':'Synthetic shared pool','capacity':2,'resource_ids':ids})
    windows=[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)]
    def rule(rev,closed=None):
        d={'expected_revision':rev,'windows':windows,'min_minutes':30,'max_minutes':120}
        return d if closed is None else d|{'closed_dates':closed}
    for resource in ids:ops.booking(u,b,resource,rule(0))
    tomorrow=datetime.fromtimestamp(now(),timezone.utc).replace(hour=0,minute=0,second=0,microsecond=0)+timedelta(days=2)
    start=int(tomorrow.timestamp())+3600;closed=tomorrow.date().isoformat()
    def submit(r,at=start):
        key=secrets.token_hex(32)
        row=req.submit('store',k,{'version':version,'request_token':key,'kind':'appointment','branch_id':branch,'details':{'resource_id':r,'starts_at':at,'ends_at':at+1800}},'guest')[0]
        return row,key
    a,akey=submit(ids[0])
    ops.booking(u,b,ids[0],rule(1,[closed]))
    denied('booking_closed_date',lambda:submit(ids[0]))
    denied('booking_closed_date',lambda:req.merchant(u,b,a['id'],{'action':'confirm','expected_revision':1}))
    check(req.guest(a['id'],akey)['state']=='submitted','pending booking retained')
    check(ops.booking(u,b,ids[0],rule(2))['closed_dates']==[closed],'legacy payload preserves closures')
    check(next(x for x in req.discover('store',k)['resources'] if x['id']==ids[0])['booking_rule']['closed_dates']==[closed],'public closure')
    ops.booking(u,b,ids[0],rule(3,[]))
    pending=[(a,akey),submit(ids[1]),submit(ids[2])]
    def confirm(pair):
        try:return req.merchant(u,b,pair[0]['id'],{'action':'confirm','expected_revision':1})
        except Fault as ex:return ex.code
    with ThreadPoolExecutor(3) as pool:result=list(pool.map(confirm,pending))
    check(result.count('shared_capacity_conflict')==1,'shared pool contention')
    winner=next(x for x in result if isinstance(x,dict))
    wkey=next(key for row,key in pending if row['id']==winner['id'])
    res=next(r for r in ids if r==winner['resource_id'])
    nextday=(tomorrow+timedelta(days=1)).date().isoformat()
    ops.booking(u,b,res,rule(4 if res==ids[0] else 1,[nextday]))
    proposal={'action':'propose_reschedule','expected_revision':2,'starts_at':start+86400,'ends_at':start+88200,'replacement_token':secrets.token_hex(32)}
    req.guest(winner['id'],wkey,proposal)
    denied('booking_closed_date',lambda:req.merchant(u,b,winner['id'],{'action':'approve_reschedule','expected_revision':3}))
    check(req.guest(winner['id'],wkey)['state']=='confirmed','original booking retained')
    check(ops.calendar(u,b,res,start,start+1800)['shared_capacity']['peak_occupied']==2,'calendar occupancy')
    evidence=assess(cfg);check(evidence['invariants_pass'],'integrated invariants')
    release=disposition(cfg);check(release['decision']=='NO_GO' and len(release['gates'])==13 and all(g['status']=='open' for g in release['gates']),'release boundary')
    return {'block':'IPT-05G','status':'PASS','wholesale_units':250,'restored_units':250,'booking_capacity':2,'competing_bookings':3,'returned_delivery':'PASS','closure_dates':'PASS','integrity':evidence,'release_gates_open':13,'production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_integrated')==36,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_integrated',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()
if __name__=='__main__':main()
