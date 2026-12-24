"""Synthetic Final-II acceptance: exact multi-line contracts and consented checkout."""
import json,secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.db import connect
from tcdc.identity import Identity,now,Fault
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
from tcdc.platform import Platform
from tcdc.commerce_integrity import assess
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    identity,u,token,b,branch,k,e,inv,item,req=fixture(cfg)
    path=cfg.database;cat=Catalogue(path);orders=Orders(cfg);tx=Transactions(cfg)
    service=cat.entry(u,b,k,{'name':'Synthetic installation','kind':'service'})['id']
    other=cat.entry(u,b,k,{'name':'Synthetic component','kind':'product'})['id']
    i2=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':other,'variant_sku':'','on_hand':1})['item_id']
    cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});version=cat.public(k)['version']
    req.settings(u,b,k,{'kind':'quote','enabled':True})
    def line(entry,n):return {'entry_id':entry,'variant_sku':None,'quantity':n}
    def submit(svc,catid,v,br,details):
        key=secrets.token_hex(32)
        return svc.submit('store',catid,{'version':v,'request_token':key,'kind':'quote','branch_id':br,'details':details},'guest')[0],key
    def issue(svc,actor,biz,row,amounts,total=None):
        o={'amount_minor':sum(amounts) if total is None else total,'currency':'UGX','terms':'Synthetic agreed contract, service schedule to be arranged','expires_at':now()+3600}
        if 'lines' in row['payload']:o['line_amounts_minor']=amounts
        return svc.merchant(actor,biz,row['id'],{'action':'offer','expected_revision':row['revision'],'offer':o})
    def accept(svc,row,key):
        return svc.guest(row['id'],key,{'action':'accept','expected_revision':row['revision']})
    def convert(row,key):
        tx.authorize(row['id'],key,{'expected_revision':row['revision'],'amount_minor':row['offer']['amount_minor'],'currency':'UGX'})
        return tx.convert(u,b,row['id'],{'expected_revision':row['revision']})
    detail={'lines':[line(e,3),line(other,2),line(service,1)],'requirements':'Synthetic fitting and components'}
    denied('duplicate_line',lambda:submit(req,k,version,branch,detail|{'lines':[line(e,1),line(e,2)]}))
    q,key=submit(req,k,version,branch,detail)
    denied('contract_total_mismatch',lambda:issue(req,u,b,q,[1000,400,500],1901))
    q=accept(req,issue(req,u,b,q,[1000,400,500]),key)
    denied('guest_consent_required',lambda:tx.convert(u,b,q['id'],{'expected_revision':3}))
    preview=tx.authorize(q['id'],key)['estimate']
    check(len(preview['lines'])==3 and preview['totals'][0]['amount_minor']==1900,'exact contract')
    check(preview['lines'][0]['unit_price_remainder_minor']==1,'integer remainder')
    check(preview['lines'][2]['service_contract']['schedule_reserved'] is False,'no booking promise')
    o=convert(q,key)
    denied('insufficient_stock',lambda:orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1}))
    check(inv.read(u,b,branch,item)['on_hand']==10,'multi-line rollback')
    stock=inv.read(u,b,branch,i2);inv.reconcile(u,b,branch,i2,{'expected_revision':stock['revision'],'on_hand':3,'reason':'Synthetic count'})
    orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(u,b,branch,item)['on_hand']==7 and inv.read(u,b,branch,i2)['on_hand']==1,'two stock lines')
    with connect(path) as c:
        check(len(json.loads(c.execute('SELECT allocations FROM order_allocation_receipts WHERE order_id=?',(o['id'],)).fetchone()[0]))==2,'no service stock allocation')
        check(c.execute('SELECT COUNT(*) FROM commercial_requests WHERE resource_id IS NOT NULL').fetchone()[0]==0,'no resource booking')
    tx.compensate(u,b,o['id'],{'expected_revision':2,'reason':'Synthetic cancellation'})
    check(inv.read(u,b,branch,item)['on_hand']==10 and inv.read(u,b,branch,i2)['on_hand']==3,'compensation')
    solo,sk=submit(req,k,version,branch,{'entry_id':service,'quantity':1,'requirements':'Synthetic standalone service'})
    solo=accept(req,issue(req,u,b,solo,[1234]),sk);so=convert(solo,sk)
    check(orders.merchant(u,b,so['id'],{'state':'accepted','expected_revision':1})['state']=='accepted','service contract')
    check(Finance(cfg).guest(so['id'],sk)['amount_due_minor']==1234,'service amount')
    # PCOM product-only cash checkout conversion with separate consent and private details.
    pw='synthetic-password-123';v=identity.register('final-ii-owner@example.test',pw,'owner')['id'];vt=identity.login('final-ii-owner@example.test',pw,'owner')['access_token'];biz=identity.create_business(v,'Synthetic checkout contracts')['id']
    br=identity.create_branch(v,biz,'Main','UTC')['id'];p=PCOM(cfg)
    p.merchant(vt,biz,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=0))
    ck=cat.create(v,biz,{'name':'Synthetic negotiated shop'})['id'];a=cat.entry(v,biz,ck,{'name':'Synthetic goods','kind':'product'})['id'];s=cat.entry(v,biz,ck,{'name':'Synthetic service','kind':'service'})['id']
    Products(path).replace(v,biz,ck,a,{'expected_revision':cat.detail(v,biz,ck)['revision'],'details':{'price':{'currency':'UGX','amount_minor':1000}}})
    PersonalStorefront(cfg).merchant(vt,biz,{'catalogue_id':ck,'alias':'synthetic-final-ii','expected_revision':0})
    operator=Platform(cfg).provision('Synthetic','operator',30)['access_token'];__import__('tests.approvals',fromlist=['approve']).approve(cfg.database,biz);p.institutional(operator,biz,{x:True for x in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'synthetic'})
    cat.publish(v,biz,ck,{'expected_revision':cat.detail(v,biz,ck)['revision']});cv=cat.public(ck)['version']
    orders.settings(v,biz,ck,{'enabled':True});req.settings(v,biz,ck,{'kind':'quote','enabled':True})
    ci=inv.create(v,biz,br,{'catalogue_id':ck,'entry_id':a,'variant_sku':'','on_hand':10})['item_id']
    co=Checkout(cfg);co.configure(vt,biz,{'collection':True,'delivery':True,'expected_revision':0,'delivery_fee_minor':500,'delivery_currency':'UGX'})
    q,key=submit(req,ck,cv,br,{'entry_id':a,'quantity':3,'requirements':'Synthetic negotiated checkout'})
    q=accept(req,issue(req,v,biz,q,[2200]),key)
    denied('explicit_checkout_required',lambda:tx.authorize(q['id'],key))
    svc,svk=submit(req,ck,cv,br,{'entry_id':s,'quantity':1,'requirements':'Synthetic service'})
    svc=accept(req,issue(req,v,biz,svc,[1000]),svk)
    denied('product_checkout_only',lambda:tx.quote_checkout(svc['id'],svk,{'mode':'delivery'}))
    endpoint='/api/v1/public/requests/'+q['id']+'/conversion/checkout'
    with loopback(lambda _:create_app(cfg)) as port:
        check(request(port,endpoint,secrets.token_hex(32),{'mode':'delivery'})[0]==404,'private tracking')
        code,preview=request(port,endpoint,key,{'mode':'delivery'})
        check(code==200 and preview['checkout']['amount_minor']==2700,'negotiated subtotal plus fee')
        terms=preview['checkout'];data={'mode':'delivery','expected_revision':q['revision'],'customer_name':'Synthetic Customer','customer_phone':'+256700000001','delivery_destination':'Synthetic private address','consent':{x:terms[x] for x in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True}}
        co.configure(vt,biz,{'collection':True,'delivery':True,'expected_revision':1,'delivery_fee_minor':600,'delivery_currency':'UGX'})
        check(request(port,endpoint,key,data)[0]==409,'stale delivery terms')
        code,preview=request(port,endpoint,key,{'mode':'delivery'});terms=preview['checkout'];check(code==200 and terms['amount_minor']==2800,'new quote')
        data['consent']={x:terms[x] for x in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True}
    def submit_checkout(_):return tx.quote_checkout(q['id'],key,data)
    with ThreadPoolExecutor(2) as pool:out=list(pool.map(submit_checkout,[1,2]))
    order=out[0];check(order['id']==out[1]['id'] and order['state']=='submitted','idempotent checkout')
    check('Synthetic private address' not in json.dumps(order) and 'Synthetic private address' not in json.dumps(req.guest(q['id'],key)),'private details redacted')
    denied('idempotency_conflict',lambda:tx.quote_checkout(q['id'],key,data|{'delivery_destination':'Different address'}))
    check(co.merchant(vt,biz,order['id'])['delivery_destination']=='Synthetic private address','private merchant view')
    check(inv.read(v,biz,br,ci)['on_hand']==10,'no automatic stock deduction')
    check(Finance(cfg).guest(order['id'],key)['amount_due_minor']==2800,'exact accepted checkout amount')
    check(tx.convert(v,biz,q['id'],{'expected_revision':3})['id']==order['id'],'no second conversion')
    orders.merchant(v,biz,order['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(v,biz,br,ci)['on_hand']==7,'normal merchant allocation')
    check(assess(cfg)['invariants_pass'],'aggregate integrity')
    return {'block':'IPT-05 Final-II','status':'PASS','contract_lines':3,'contract_total_minor':1900,'checkout_total_minor':2800,'checkout_orders_created':1,'production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_final_ii')==42,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_final_ii',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()
if __name__=='__main__':main()
