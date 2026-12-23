"""Disposable synthetic delivery/finance/notification acceptance; no money or transport."""
import json,secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from tcdc.identity import Identity,Fault,now,uid,write
from tcdc.db import connect
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.platform import Platform
from tcdc.pcom import PCOM,REVIEWS,CAPABILITIES
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.pcom_checkout import Checkout
from tcdc.pcom_operations import Operations
from tcdc.orders import Orders
from tcdc.finance import Finance
from tcdc.requests import Requests
from tcdc.app import create_app
from ipt05a_acceptance import check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg, *, returned_case=False):
    path=cfg.database;i=Identity(path);pw='synthetic-password-123'
    u=i.register('ipt05f-owner@example.test',pw,'owner')['id'];t=i.login('ipt05f-owner@example.test',pw,'owner')['access_token'];b=i.create_business(u,'Synthetic delivery')['id']
    other=i.register('ipt05f-other@example.test',pw,'other')['id'];ot=i.login('ipt05f-other@example.test',pw,'other')['access_token']
    p=PCOM(cfg);p.merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=0))
    cat=Catalogue(path);k=cat.create(u,b,{'name':'Synthetic catalogue'})['id'];e=cat.entry(u,b,k,{'name':'Synthetic goods','kind':'product'})['id']
    Products(path).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}})
    PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'synthetic-ipt05f','expected_revision':0})
    op=Platform(cfg).provision('Synthetic','operator',30)['access_token'];__import__('tests.approvals',fromlist=['approve']).approve(cfg.database,b);p.institutional(op,b,{x:True for x in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'synthetic'})
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
    version=cat.public(k)['version'];orders=Orders(cfg);orders.settings(u,b,k,{'enabled':True});co=Checkout(cfg);fin=Finance(cfg);alerts=Operations(cfg)
    def setting(rev,fee,currency='UGX'):
        return {'collection':True,'delivery':True,'expected_revision':rev,'delivery_fee_minor':fee,'delivery_currency':currency}
    def basket(mode='delivery'):
        return {'version':version,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}],'mode':mode}
    def payload(mode='delivery'):
        data=basket(mode);q=co.quote(b,data,'guest')['checkout']
        return data|{'request_token':secrets.token_hex(32),'customer_name':'Synthetic guest','customer_phone':'+256700000001','delivery_destination':'Private synthetic destination' if mode=='delivery' else '', 'consent':{x:q[x] for x in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True}}
    co.configure(t,b,setting(0,5000))
    q=co.quote(b,basket(),'guest')['checkout'];check((q['merchandise_subtotal_minor'],q['delivery_fee_minor'],q['amount_minor'])==(90000,5000,95000),'fee quote')
    check(co.quote(b,basket('collection'),'guest')['checkout']['amount_minor']==90000,'collection zero fee')
    old=payload();co.configure(t,b,setting(1,6000));denied('checkout_terms_changed',lambda:co.submit(b,old,'guest'))
    denied('stale_revision',lambda:co.configure(t,b,setting(1,9000)))
    denied('not_found',lambda:co.configure(ot,b,setting(2,9000)))
    co.configure(t,b,setting(2,6000,'USD'));denied('delivery_currency_mismatch',lambda:co.quote(b,basket(),'guest'))
    co.configure(t,b,setting(3,5000))
    data=payload();r,new=co.submit(b,data,'guest');o=r['id'];check(new,'submission')
    check(not co.submit(b,data,'guest')[1],'idempotent checkout')
    co.configure(t,b,setting(4,8000));check(co.guest(o,data['request_token'])['amount_minor']==95000,'immutable accepted fee')
    check(co.guest(o,data['request_token'])['delivery_fee_minor']==5000,'immutable fee breakdown')
    check(fin.guest(o,data['request_token'])['amount_due_minor']==95000,'finance total')
    for state in ('accepted','in_progress','ready'):r=orders.merchant(u,b,o,{'state':state,'expected_revision':r['revision']})
    for n,state in enumerate(('ready','dispatched'),1):co.merchant(t,b,o,{'state':state,'expected_revision':n})
    failure={'state':'delivery_failed','expected_revision':3,'reason_code':'recipient_unavailable'}
    def fail_attempt(_):
        try:return co.merchant(t,b,o,failure)
        except Fault as ex:return ex.code
    with ThreadPoolExecutor(2) as pool:results=list(pool.map(fail_attempt,[1,2]))
    check(results.count('stale_revision')==1,'one failure transition')
    v=next(x for x in results if isinstance(x,dict));check(v['fulfilment']['state']=='ready' and v['delivery_attempt_failures'][0]['reason_code']=='recipient_unavailable','failed attempt')
    guest=co.guest(o,data['request_token']);check('recipient_unavailable' not in json.dumps(guest) and 'Private synthetic destination' not in json.dumps(guest),'guest privacy')
    denied('fulfilment_not_completed',lambda:orders.merchant(u,b,o,{'state':'fulfilled','expected_revision':r['revision']}))
    for n,state in ((4,'dispatched'),(5,'completed')):co.merchant(t,b,o,{'state':state,'expected_revision':n})
    r=orders.merchant(u,b,o,{'state':'fulfilled','expected_revision':r['revision']})
    receipt={'action':'offline_receipt','amount_minor':95000,'currency':'UGX','request_key':secrets.token_hex(32)}
    fin.merchant(u,b,o,receipt);fin.merchant(u,b,o,receipt)
    denied('amount_exceeds_balance',lambda:fin.merchant(u,b,o,receipt|{'request_key':secrets.token_hex(32),'amount_minor':1}))
    refund={'action':'offline_refund','amount_minor':5000,'currency':'UGX','request_key':secrets.token_hex(32)}
    fin.merchant(u,b,o,refund);check(fin.guest(o,data['request_token'])['net_declared_minor']==90000,'offline ledger')
    actual=alerts.guest(data['request_token'],'orders',o)['items']
    for state in ('delivery_failed','offline_receipt_declared','offline_refund_declared'):
        check(sum(a['state']==state for a in actual)==1,'atomic unique alert '+state)
    check('Private synthetic destination' not in json.dumps(actual),'redacted alerts')
    # Synthetic bulk inbox fixture deliberately exercises >100 unseen events.
    with write(path) as c:
        for n in range(105):
            c.execute('INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)',(uid(),'synthetic-inbox:'+str(n),b,'order',o,'synthetic_fixture',now(),now()))
    url='/api/v1/businesses/'+b+'/pcom/alerts'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,url+'/unread',ot)[0]==404,'tenant boundary')
        code,out=request(port,url+'/unread',t);check(code==200 and len(out['items'])==100 and out['unread']>100,'unread window')
        aid=out['items'][0]['id'];check(request(port,url,t,{'id':aid})[0]==200,'mark read')
        code,next_page=request(port,url+'/unread',t);check(code==200 and aid not in {a['id'] for a in next_page['items']} and next_page['unread']==out['unread']-1 and len(next_page['items'])==100,'older unread revealed')
    # Existing reminder trigger can write duplicates on a confirmed-state revision.
    # Verify only newest reminder appears, without deleting any historical event.
    req=Requests(cfg);req.settings(u,b,k,{'kind':'appointment','enabled':True})
    branch=i.create_branch(u,b,'Synthetic service','UTC')['id']
    res=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic booking'})['id']
    start=(now()//60+180)*60;secret=secrets.token_hex(32)
    a=req.submit('store',k,{'version':version,'request_token':secret,'kind':'appointment','branch_id':branch,'details':{'resource_id':res,'starts_at':start,'ends_at':start+1800}},'guest')[0]
    a=req.merchant(u,b,a['id'],{'action':'confirm','expected_revision':1})
    req.guest(a['id'],secret,{'action':'propose_reschedule','expected_revision':2,'starts_at':start+7200,'ends_at':start+9000,'replacement_token':secrets.token_hex(32)})
    with patch('tcdc.pcom_operations.now',return_value=start-1800):
        check(sum(x['kind']=='reminder' for x in alerts.guest(secret,'requests',a['id'])['items'])==1,'superseded reminder suppressed')
    if returned_case:
        from tcdc.inventory import Inventory
        from tcdc.transactions import Transactions
        inv=Inventory(path);tx=Transactions(cfg);item=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':10})['item_id']
        def failed_delivery():
            data=payload();r,_=co.submit(b,data,'guest');o=r['id']
            r=orders.merchant(u,b,o,{'state':'accepted','expected_revision':r['revision'],'branch_id':branch})
            for state in ('in_progress','ready'):r=orders.merchant(u,b,o,{'state':state,'expected_revision':r['revision']})
            for n,state in enumerate(('ready','dispatched'),1):co.merchant(t,b,o,{'state':state,'expected_revision':n})
            co.merchant(t,b,o,{'state':'delivery_failed','expected_revision':3,'reason_code':'transport_issue'})
            return r,data
        r,data=failed_delivery();o=r['id'];d={'expected_revision':r['revision'],'expected_fulfilment_revision':4,'reason':'Synthetic goods returned intact','returned_to_stock':True}
        check(inv.read(u,b,branch,item)['on_hand']==8,'stock allocated')
        denied('invalid_cancellation',lambda:tx.compensate(u,b,o,d|{'returned_to_stock':False}))
        denied('stale_fulfilment_revision',lambda:tx.compensate(u,b,o,d|{'expected_fulfilment_revision':3}))
        i.grant(u,b,other,'manager',None)
        denied('forbidden',lambda:tx.compensate(other,b,o,d))
        def cancel(_):
            try:return tx.compensate(u,b,o,d)
            except Fault as ex:return ex.code
        with ThreadPoolExecutor(2) as pool:result=list(pool.map(cancel,[1,2]))
        check(result.count('stale_revision')==1 and inv.read(u,b,branch,item)['on_hand']==10,'exact returned compensation')
        check(co.guest(o,data['request_token'])['fulfilment']['state']=='cancelled','cancelled fulfilment')
        r,data=failed_delivery();o=r['id']
        fin.merchant(u,b,o,{'action':'offline_receipt','amount_minor':1,'currency':'UGX','request_key':secrets.token_hex(32)})
        denied('financial_activity_present',lambda:tx.compensate(u,b,o,d|{'expected_revision':r['revision']}))
        check(inv.read(u,b,branch,item)['on_hand']==8,'no compensation after finance')
    return {'block':'IPT-05F','status':'PASS','merchandise_minor':90000,'delivery_minor':5000,'accepted_total_minor':95000,'failed_delivery_attempts':1,'receipt_alerts':1,'refund_alerts':1,'production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_delivery')==41,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_delivery',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()

if __name__=='__main__':main()
