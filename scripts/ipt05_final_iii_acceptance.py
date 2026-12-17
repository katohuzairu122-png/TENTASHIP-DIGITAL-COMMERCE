"""Isolated geographic delivery, financial return and mobile custody acceptance."""
import json,secrets
from pathlib import Path
from tempfile import TemporaryDirectory
from concurrent.futures import ThreadPoolExecutor
from tcdc.identity import Identity,now
from tcdc.db import connect
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.inventory import Inventory
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.transactions import Transactions
from tcdc.finance import Finance
from tcdc.pcom import PCOM,REVIEWS,CAPABILITIES
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.pcom_checkout import Checkout
from tcdc.pcom_services import Services
from tcdc.platform import Platform
from tcdc.return_resolution import resolve,preview
from tcdc.mobile_destinations import private
from tcdc.commerce_integrity import assess
from tcdc.app import create_app
from ipt05a_acceptance import check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    path=cfg.database;ident=Identity(path);pw='synthetic-password-123'
    u=ident.register('final-iii-owner@example.test',pw,'owner')['id'];t=ident.login('final-iii-owner@example.test',pw,'owner')['access_token'];b=ident.create_business(u,'Synthetic local services')['id'];br=ident.create_branch(u,b,'Main','UTC')['id']
    staff=ident.register('final-iii-staff@example.test',pw,'staff')['id'];st=ident.login('final-iii-staff@example.test',pw,'staff')['access_token'];ident.grant(u,b,staff,'staff',br)
    mgr=ident.register('final-iii-manager@example.test',pw,'manager')['id'];mt=ident.login('final-iii-manager@example.test',pw,'manager')['access_token'];ident.grant(u,b,mgr,'manager',None)
    p=PCOM(cfg);p.merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=0))
    cat=Catalogue(path);k=cat.create(u,b,{'name':'Synthetic zone shop'})['id'];e=cat.entry(u,b,k,{'name':'Synthetic goods','kind':'product'})['id'];s=cat.entry(u,b,k,{'name':'Synthetic mobile service','kind':'service'})['id']
    Products(path).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000}}})
    PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'synthetic-final-iii','expected_revision':0})
    op=Platform(cfg).provision('Synthetic','operator',30)['access_token'];p.institutional(op,b,{x:True for x in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'synthetic'})
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});version=cat.public(k)['version']
    orders=Orders(cfg);orders.settings(u,b,k,{'enabled':True});req=Requests(cfg);req.settings(u,b,k,{'kind':'quote','enabled':True});req.settings(u,b,k,{'kind':'appointment','enabled':True})
    inv=Inventory(path);item=inv.create(u,b,br,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':10})['item_id']
    co=Checkout(cfg);fin=Finance(cfg);tx=Transactions(cfg)
    def config(rev,fee):
        return {'collection':True,'delivery':True,'expected_revision':rev,'delivery_zones':[{'code':'central','label':'Central area','currency':'UGX','amount_minor':fee},{'code':'outer','label':'Outer area','currency':'UGX','amount_minor':900}]}
    co.configure(t,b,config(0,500))
    denied('forbidden',lambda:co.configure(mt,b,config(1,600)))
    basket={'version':version,'lines':[{'entry_id':e,'variant_sku':None,'quantity':3}],'mode':'delivery'}
    denied('delivery_zone_required',lambda:co.quote(b,basket,'guest'))
    denied('delivery_zone_unavailable',lambda:co.quote(b,basket|{'zone_code':'outside'},'guest'))
    check(co.quote(b,basket|{'mode':'collection'},'guest')['checkout']['amount_minor']==3000,'collection')
    def consent(q):return {x:q[x] for x in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True,'zone_code':q['delivery_zone']['code']}
    def checkout_data(q):return {'customer_name':'Synthetic customer','customer_phone':'+256700000001','delivery_destination':'Synthetic private destination','consent':consent(q)}
    q=co.quote(b,basket|{'zone_code':'central'},'guest')['checkout'];check(q['amount_minor']==3500,'zone price')
    data=basket|{'zone_code':'central','request_token':secrets.token_hex(32)}|checkout_data(q)
    co.configure(t,b,config(1,600))
    denied('checkout_terms_changed',lambda:co.submit(b,data,'guest'))
    q=co.quote(b,basket|{'zone_code':'central'},'guest')['checkout'];data|=checkout_data(q)
    denied('checkout_terms_changed',lambda:co.submit(b,data|{'consent':data['consent']|{'zone_code':'outer'}},'guest'))
    o,_=co.submit(b,data,'guest');oid=o['id']
    co.configure(t,b,config(2,700));check(co.guest(oid,data['request_token'])['amount_minor']==3600,'immutable zone price')
    for state in ('accepted','in_progress','ready'):o=orders.merchant(u,b,oid,{'state':state,'expected_revision':o['revision'],'branch_id':br})
    co.merchant(t,b,oid,{'state':'ready','expected_revision':1})
    denied('zone_destination_verification_required',lambda:co.merchant(t,b,oid,{'state':'dispatched','expected_revision':2}))
    co.merchant(t,b,oid,{'state':'dispatched','expected_revision':2,'zone_destination_verified':True})
    fin.merchant(u,b,oid,{'action':'offline_receipt','amount_minor':3600,'currency':'UGX','request_key':secrets.token_hex(32)})
    co.merchant(t,b,oid,{'state':'delivery_failed','expected_revision':3,'reason_code':'transport_issue'})
    q=preview(cfg,t,b,oid);check(q['refund_minor']==3600 and q['allocations'][0]['quantity']==3,'return preview')
    d={'expected_revision':o['revision'],'expected_fulfilment_revision':4,'dispositions':[{'item_id':item,'restock':1,'damaged':1,'missing':1}],'refund_minor':3600,'currency':'UGX','refund_completed':True,'goods_accounted_for':True,'reason':'Synthetic failed delivery resolved','request_key':secrets.token_hex(32)}
    denied('forbidden',lambda:resolve(cfg,mt,b,oid,d))
    denied('full_external_refund_required',lambda:resolve(cfg,t,b,oid,d|{'refund_minor':100}))
    denied('return_quantity_mismatch',lambda:resolve(cfg,t,b,oid,d|{'dispositions':[{'item_id':item,'restock':1,'damaged':0,'missing':0}]}))
    check(inv.read(u,b,br,item)['on_hand']==7,'rollback')
    endpoint='/api/v1/businesses/'+b+'/orders/'+oid+'/return-resolution'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,st)[0]==403,'staff denial')
        check(request(port,endpoint,t)[0]==200,'owner preview')
    with ThreadPoolExecutor(2) as pool:out=list(pool.map(lambda _:resolve(cfg,t,b,oid,d),[1,2]))
    check(all(x['state']=='cancelled' and x['finance']['net_declared_minor']==0 and x['finance']['collectible_amount_minor']==0 for x in out),'cancelled settled')
    check(inv.read(u,b,br,item)['on_hand']==8,'only good unit restocked')
    with connect(path) as c:
        check(c.execute("SELECT COUNT(*) FROM order_finance_events WHERE order_id=? AND event_kind='offline_refund'",(oid,)).fetchone()[0]==1,'one refund declaration')
    denied('idempotency_conflict',lambda:resolve(cfg,t,b,oid,d|{'reason':'Changed'}))
    # Negotiated checkout uses identical geographic consent path.
    secret=secrets.token_hex(32);row=req.submit('store',k,{'version':version,'request_token':secret,'kind':'quote','branch_id':br,'details':{'entry_id':e,'quantity':2,'requirements':'Synthetic quote'}},'guest')[0]
    row=req.merchant(u,b,row['id'],{'action':'offer','expected_revision':1,'offer':{'amount_minor':1500,'currency':'UGX','terms':'Synthetic','expires_at':now()+3600}})
    row=req.guest(row['id'],secret,{'action':'accept','expected_revision':2})
    q=tx.quote_checkout(row['id'],secret,{'mode':'delivery','zone_code':'outer'})['checkout']
    order=tx.quote_checkout(row['id'],secret,{'mode':'delivery','zone_code':'outer','expected_revision':3}|checkout_data(q))
    check(order['checkout']['amount_minor']==2400,'negotiated zone total')
    # Private destination is required at mobile submission and never enters public history.
    resource=req.resources(u,b,{'catalogue_id':k,'branch_id':br,'kind':'appointment','label':'Synthetic mobile resource'})['id']
    Services(cfg).configure(t,b,resource,{'entry_id':s,'timezone':'Africa/Kampala','mode':'mobile','duration':30,'buffer_before':0,'buffer_after':0,'windows':[{'day':day,'start_minute':0,'end_minute':1440} for day in range(7)],'closed_dates':[],'expected_revision':0})
    start=(now()//60+180)*60;secret=secrets.token_hex(32)
    detail={'resource_id':resource,'starts_at':start,'ends_at':start+1800}
    base={'version':version,'request_token':secret,'kind':'appointment','branch_id':br,'details':detail}
    denied('mobile_destination_required',lambda:req.submit('store',k,base,'guest'))
    mobile={'destination':'Synthetic mobile private address','phone':'+256700000002'}
    booking,_=req.submit('store',k,base|{'details':detail|{'mobile_destination':mobile}},'guest')
    rid=booking['id'];check(mobile['destination'] not in json.dumps(booking) and mobile['phone'] not in json.dumps(req.guest(rid,secret)),'redaction')
    denied('forbidden',lambda:private(cfg,st,b,rid))
    endpoint='/api/v1/businesses/'+b+'/commercial-requests/'+rid+'/mobile-destination'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,t)==(200,mobile),'authorized destination disclosure')
        check(request(port,endpoint,secret)[0]==401,'guest denied merchant access')
    req.merchant(u,b,rid,{'action':'confirm','expected_revision':1})
    replacement=secrets.token_hex(32);req.guest(rid,secret,{'action':'propose_reschedule','expected_revision':2,'starts_at':start+3600,'ends_at':start+5400,'replacement_token':replacement})
    old=req.merchant(u,b,rid,{'action':'approve_reschedule','expected_revision':3})
    with connect(path) as c:
        new=c.execute("SELECT id FROM commercial_requests WHERE business_id=? AND resource_id=? AND state='confirmed'",(b,resource)).fetchone()[0]
    check(private(cfg,t,b,new)==mobile,'reschedule private custody')
    denied('not_found',lambda:private(cfg,t,b,rid))
    check(private(cfg,mt,b,new)==mobile,'manager private custody')
    outsider=ident.register('final-iii-outsider@example.test',pw,'owner')['id']
    ot=ident.login('final-iii-outsider@example.test',pw,'owner')['access_token']
    other=ident.create_business(outsider,'Synthetic unrelated merchant')['id']
    denied('forbidden',lambda:private(cfg,ot,b,new))
    denied('not_found',lambda:private(cfg,ot,other,new))
    denied('forbidden',lambda:preview(cfg,ot,b,oid))
    denied('not_found',lambda:preview(cfg,ot,other,oid))
    check(assess(cfg)['invariants_pass'],'aggregate integrity')
    return {'block':'IPT-05 Final-III','status':'PASS','accepted_zone_total_minor':3600,'refund_declared_minor':3600,'restocked_units':1,'damaged_units':1,'missing_units':1,'private_mobile_reschedule':'PASS','production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_final_iii')==33,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_final_iii',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()
if __name__=='__main__':main()
