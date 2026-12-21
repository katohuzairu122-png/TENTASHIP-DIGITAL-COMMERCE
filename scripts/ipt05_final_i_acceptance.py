"""Synthetic Final-I acceptance on fresh disposable SQLite/PostgreSQL."""
import json,secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.db import connect
from tcdc.identity import Fault,now
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.branch_preparation import BranchPreparation
from tcdc.shared_capacity import Capacity,peak
from tcdc.operations import Operations
from tcdc.commerce_integrity import assess
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    ident,u,token,b,branch,k,e,inv,item,req=fixture(cfg)
    path=cfg.database;cat=Catalogue(path);products=Products(path);orders=Orders(cfg);tx=Transactions(cfg)
    policy={'mode':'made_to_order','lead_time_days':5,'max_quantity':4}
    def details(entry,p):
        return products.replace(u,b,k,entry,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000},'production':p}})
    denied('production_stock_conflict',lambda:details(e,policy))
    m=cat.entry(u,b,k,{'name':'Synthetic custom product','kind':'product'})['id'];details(m,policy)
    denied('production_stock_conflict',lambda:inv.create(u,b,branch,{'catalogue_id':k,'entry_id':m,'variant_sku':'','on_hand':0}))
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});version=cat.public(k)['version']
    def submit(qty,entry=m):
        return orders.submit('store',k,{'version':version,'request_token':secrets.token_hex(32),'lines':[{'entry_id':entry,'variant_sku':None,'quantity':qty}]},'guest')[0]
    denied('production_quantity_limit',lambda:submit(5))
    req.settings(u,b,k,{'kind':'product','enabled':True})
    denied('made_to_order_not_reservable',lambda:req.submit('store',k,{'version':version,'request_token':secrets.token_hex(32),'kind':'product','branch_id':branch,'details':{'entry_id':m,'variant_sku':None,'quantity':1}},'guest'))
    o=submit(3);check(o['estimate']['lines'][0]['production']==policy and o['production']['estimated_ready_at'] is None,'immutable production estimate')
    details(m,policy|{'lead_time_days':6})
    denied('production_terms_changed',lambda:orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1,'branch_id':branch}))
    details(m,policy)
    o=orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1,'branch_id':branch})
    check(o['production']['estimated_ready_at']>=now()+5*86400-2 and not o['production']['guaranteed'],'accepted lead time')
    listed=next(x for x in orders.merchant(u,b)['items'] if x['id']==o['id'])
    check(listed['production']==o['production'] and 'history' not in listed,'production summary in existing merchant inbox')
    check(inv.read(u,b,branch,item)['on_hand']==10,'untracked production does not deduct stock')
    with connect(path) as c:check(json.loads(c.execute('SELECT allocations FROM order_allocation_receipts WHERE order_id=?',(o['id'],)).fetchone()[0])==[],'no false stock allocation')
    # Staff are explicitly delegated, never implicitly authorized.
    pw='synthetic-password-123'
    staff=ident.register('final-i-staff@example.test',pw,'staff')['id'];st=ident.login('final-i-staff@example.test',pw,'staff')['access_token']
    mgr=ident.register('final-i-manager@example.test',pw,'manager')['id'];mt=ident.login('final-i-manager@example.test',pw,'manager')['access_token']
    ident.grant(u,b,staff,'staff',branch);ident.grant(u,b,mgr,'manager',None)
    other_branch=ident.create_branch(u,b,'Other','UTC')['id']
    foreign=submit(1);foreign=orders.merchant(u,b,foreign['id'],{'state':'accepted','expected_revision':1,'branch_id':other_branch})
    work=BranchPreparation(cfg);grant={'user_id':staff,'branch_id':branch,'enabled':True,'expected_enabled':False}
    denied('staff_preparation_not_granted',lambda:work.work(st,b))
    denied('forbidden',lambda:work.grants(mt,b,grant))
    denied('not_found',lambda:work.grants(token,b,grant|{'branch_id':other_branch}))
    work.grants(token,b,grant)
    denied('stale_grant',lambda:work.grants(token,b,grant))
    url='/api/v1/businesses/'+b+'/staff-preparation'
    with loopback(lambda _:create_app(cfg)) as port:
        code,data=request(port,url,st);check(code==200 and len(data['items'])==1,'scoped queue')
        v=data['items'][0];check(v['id']==o['id'] and v['estimate']['totals']==[] and 'currency' not in v['estimate']['lines'][0],'no financial data')
        check(request(port,url+'/'+foreign['id']+'/transition',st,{'state':'in_progress','expected_revision':2})[0]==404,'foreign branch denied')
        check(request(port,url+'/'+o['id']+'/transition',st,{'state':'fulfilled','expected_revision':2})[0]==409,'no fulfilment authority')
        check(request(port,'/api/v1/businesses/'+b+'/orders',st)[0]==403,'no full order access')
        check(request(port,url+'/'+o['id']+'/transition',st,{'state':'in_progress','expected_revision':2})[0]==200,'preparation start')
        check(request(port,url+'/'+o['id']+'/transition',st,{'state':'ready','expected_revision':3})[0]==200,'ready')
    with connect(path) as c:
        check(c.execute("SELECT COUNT(*) FROM commerce_order_events WHERE order_id=? AND actor_id=?",(o['id'],staff)).fetchone()[0]==2,'named staff audit')
    ident.grant(u,b,staff,'staff',branch)
    denied('staff_preparation_not_granted',lambda:work.work(st,b))
    work.grants(token,b,grant);ident.revoke(u,b,staff);ident.grant(u,b,staff,'staff',branch)
    denied('staff_preparation_not_granted',lambda:work.work(st,b))
    # Capacity configuration preserves immutable base group and earlier policy.
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    ids=[req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic '+str(n)})['id'] for n in range(3)]
    cap=Capacity(path);group=cap.groups(u,b,{'branch_id':branch,'label':'Weighted operator pool','capacity':2,'resource_ids':ids})['items'][0]
    revision={'expected_revision':0,'capacity':3,'weights':{ids[0]:2,ids[1]:2,ids[2]:1}}
    denied('forbidden',lambda:cap.revise(mgr,b,group['id'],revision))
    revised=cap.revise(u,b,group['id'],revision);check(revised['revision']==1 and revised['capacity']==3,'revision')
    denied('stale_revision',lambda:cap.revise(u,b,group['id'],revision))
    check(peak([(0,10,2),(10,20,3)],0,20)==3,'weighted half-open peak')
    start=(now()//60+180)*60
    def submit_booking(r):
        key=secrets.token_hex(32)
        row=req.submit('store',k,{'version':version,'request_token':key,'kind':'appointment','branch_id':branch,'details':{'resource_id':r,'starts_at':start,'ends_at':start+1800}},'guest')[0]
        return row
    a,big,small=[submit_booking(r) for r in ids]
    def confirm(row):
        try:return req.merchant(u,b,row['id'],{'action':'confirm','expected_revision':1})
        except Fault as ex:return ex.code
    with ThreadPoolExecutor(2) as ex:result=list(ex.map(confirm,[a,big]))
    check(result.count('shared_capacity_conflict')==1,'two heavy bookings cannot overlap')
    winner=next(x for x in result if isinstance(x,dict))
    check(confirm(small)['state']=='confirmed','light booking fits')
    check(Operations(path).calendar(u,b,ids[0],start,start+1800)['shared_capacity']['peak_occupied']==3,'weighted peak')
    denied('capacity_resource_busy',lambda:cap.revise(u,b,group['id'],revision|{'expected_revision':1}))
    req.merchant(u,b,winner['id'],{'action':'cancel','expected_revision':2});req.merchant(u,b,small['id'],{'action':'cancel','expected_revision':2})
    check(cap.revise(u,b,group['id'],revision|{'expected_revision':1,'capacity':2,'weights':{r:1 for r in ids}})['revision']==2,'idle reconfiguration')
    with connect(path) as c:check(c.execute('SELECT capacity FROM booking_capacity_groups WHERE id=?',(group['id'],)).fetchone()[0]==2,'immutable original group')
    # Variable booking demand is immutable in the request payload and multiplied by resource weight.
    later=start+7200
    def variable(resource,units):
        return req.submit('store',k,{'version':version,'request_token':secrets.token_hex(32),'kind':'appointment','branch_id':branch,'details':{'resource_id':resource,'starts_at':later,'ends_at':later+1800,'capacity_units':units}},'guest')[0]
    denied('shared_capacity_conflict',lambda:variable(ids[0],3))
    heavy=variable(ids[0],2);light=variable(ids[1],1)
    check(heavy['payload']['capacity_units']==2,'immutable demand')
    check(confirm(heavy)['state']=='confirmed','variable demand confirmed')
    check(confirm(light)=='shared_capacity_conflict','variable demand blocks competing booking')
    check(Operations(path).calendar(u,b,ids[0],later,later+1800)['shared_capacity']['peak_occupied']==2,'variable peak')
    req.merchant(u,b,heavy['id'],{'action':'cancel','expected_revision':2})
    check(confirm(light)['state']=='confirmed','capacity released')
    req.merchant(u,b,light['id'],{'action':'cancel','expected_revision':2})
    remote=req.resources(u,b,{'catalogue_id':k,'branch_id':other_branch,'kind':'appointment','label':'Remote resource'})['id']
    revised=cap.revise(u,b,group['id'],{'expected_revision':2,'capacity':2,'weights':{ids[0]:1,remote:1}})
    check(set(revised['resource_ids'])=={ids[0],remote},'cross branch membership')
    local=variable(ids[0],2)
    remote_booking=req.submit('store',k,{'version':version,'request_token':secrets.token_hex(32),'kind':'appointment','branch_id':other_branch,'details':{'resource_id':remote,'starts_at':later,'ends_at':later+1800}},'guest')[0]
    check(confirm(local)['state']=='confirmed','local demand')
    check(confirm(remote_booking)=='shared_capacity_conflict','cross branch contention')
    denied('capacity_resource_busy',lambda:cap.revise(u,b,group['id'],{'expected_revision':3,'capacity':2,'weights':{ids[1]:1,remote:1}}))
    req.merchant(u,b,local['id'],{'action':'cancel','expected_revision':2})
    check(confirm(remote_booking)['state']=='confirmed','remote capacity released')
    discovered={r['id']:r for r in req.discover('store',k)['resources']}
    check(discovered[remote]['max_capacity_units']==2 and discovered[ids[1]]['max_capacity_units']==1,'public capacity limits')
    check('weights' not in discovered[remote] and 'group_id' not in discovered[remote],'private group metadata omitted')
    denied('capacity_group_required',lambda:variable(ids[1],2))
    outsider=ident.register('final-iv-outsider@example.test',pw,'owner')['id']
    foreign_business=ident.create_business(outsider,'Unrelated synthetic merchant')['id']
    denied('not_found',lambda:cap.revise(outsider,b,group['id'],{'expected_revision':3,'capacity':2,'weights':{ids[0]:1,remote:1}}))
    denied('not_found',lambda:cap.revise(outsider,foreign_business,group['id'],{'expected_revision':3,'capacity':2,'weights':{ids[0]:1,remote:1}}))
    check(assess(cfg)['invariants_pass'],'integrity')
    return {'block':'IPT-05 Final-I','status':'PASS','production_lead_days':5,'delegated_transitions':2,'weighted_peak':3,'capacity_revisions':2,'production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_final_i')==34,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_final_i',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()
if __name__=='__main__':main()
