"""Synthetic service replacement and constrained quotation conversion acceptance."""
import json,secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from tcdc.identity import Fault,now,digest
from tcdc.db import connect
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.operations import Operations
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    ident,u,token,b,branch,k,e,inv,i,req=fixture(cfg)
    path=cfg.database;tx=Transactions(cfg);orders=Orders(cfg);ops=Operations(path)
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    resource=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic appointment'})['id']
    ops.booking(u,b,resource,{'expected_revision':0,'windows':[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)],'min_minutes':30,'max_minutes':60})
    start=(now()//60+180)*60
    def booking(at):
        secret=secrets.token_hex(32)
        row=req.submit('store',k,{'version':1,'request_token':secret,'kind':'appointment','branch_id':branch,'details':{'resource_id':resource,'starts_at':at,'ends_at':at+1800}},'guest')[0]
        return req.merchant(u,b,row['id'],{'action':'confirm','expected_revision':1}),secret
    a,ak=booking(start);blocker,bk=booking(start+3600)
    replacement=secrets.token_hex(32)
    def proposal(rev,at):
        return {'action':'propose_reschedule','expected_revision':rev,'starts_at':at,'ends_at':at+1800,'replacement_token':replacement}
    with loopback(lambda _:create_app(cfg)) as port:
        url='/api/v1/public/requests/'+a['id'];merchant='/api/v1/businesses/'+b+'/commercial-requests/'+a['id']
        check(request(port,url,secrets.token_hex(32),proposal(2,start+3600))[0]==404,'foreign guest')
        code,out=request(port,url,ak,proposal(2,start+3600))
        check(code==200 and out['revision']==3 and out['state']=='confirmed','proposal')
        check(replacement not in json.dumps(out) and digest(replacement) not in json.dumps(out),'credential privacy')
        check(request(port,merchant,token,{'action':'approve_reschedule','expected_revision':3})[0]==409,'occupied replacement')
        check(req.guest(a['id'],ak)['state']=='confirmed','old booking rollback')
        check(request(port,url,ak,proposal(3,start+7200))[0]==200,'superseding proposal')
        check(request(port,merchant,token,{'action':'approve_reschedule','expected_revision':3})[0]==409,'stale approval')
        def approve(_):
            try:return req.merchant(u,b,a['id'],{'action':'approve_reschedule','expected_revision':4})
            except Fault as ex:return ex.code
        with ThreadPoolExecutor(2) as pool:results=list(pool.map(approve,[1,2]))
        check(results.count('stale_revision')==1,'single approval')
        old=next(x for x in results if isinstance(x,dict))
        check(old['state']=='cancelled','old cancelled')
        new_id=old['history'][-1]['details']['rescheduled_to']
        new=req.guest(new_id,replacement)
        check(new['state']=='confirmed' and new['starts_at']==start+7200,'replacement confirmed')
        denied('not_found',lambda:req.guest(new_id,ak))
        denied('no_show_unavailable',lambda:req.merchant(u,b,new_id,{'action':'no_show','expected_revision':2}))
        with patch('tcdc.requests.now',return_value=new['ends_at']):
            ns=req.merchant(u,b,new_id,{'action':'no_show','expected_revision':2})
        check(ns['state']=='cancelled' and ns['history'][-1]['details']=={'outcome':'no_show','fee_charged':False},'no show outcome')
        check(req.guest(blocker['id'],bk)['state']=='confirmed','other booking intact')
    req.settings(u,b,k,{'kind':'quote','enabled':True})
    def accepted(amount=2000):
        key=secrets.token_hex(32)
        row=req.submit('store',k,{'version':1,'request_token':key,'kind':'quote','branch_id':branch,'details':{'entry_id':e,'quantity':2,'requirements':'Synthetic requirements'}},'guest')[0]
        row=req.merchant(u,b,row['id'],{'action':'offer','expected_revision':1,'offer':{'amount_minor':amount,'currency':'UGX','terms':'Synthetic offer terms','expires_at':now()+3600}})
        return req.guest(row['id'],key,{'action':'accept','expected_revision':2}),key
    q,key=accepted();before=inv.read(u,b,branch,i)['on_hand']
    denied('guest_consent_required',lambda:tx.convert(u,b,q['id'],{'expected_revision':3}))
    preview=tx.authorize(q['id'],key)
    check(preview['status']=='preview' and preview['estimate']['quotation']['accepted_offer']['terms']=='Synthetic offer terms','accepted terms preserved')
    tx.authorize(q['id'],key,{'expected_revision':3,'amount_minor':2000,'currency':'UGX'})
    def convert(_):return tx.convert(u,b,q['id'],{'expected_revision':3})
    with ThreadPoolExecutor(2) as pool:out=list(pool.map(convert,[1,2]))
    o=out[0];check(o['id']==out[1]['id'] and o['state']=='submitted','idempotent conversion')
    check(inv.read(u,b,branch,i)['on_hand']==before,'no early allocation')
    check(orders.guest(o['id'],key)['id']==o['id'],'private order tracking')
    denied('conversion_terms_locked',lambda:tx.amend(o['id'],key,{'expected_revision':1,'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':1}]}))
    orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(u,b,branch,i)['on_hand']==before-2,'ordinary allocation')
    bad,badkey=accepted(1999)
    line=tx.authorize(bad['id'],badkey)['estimate']['lines'][0]
    check(line['unit_amount_minor']==999 and line['unit_price_remainder_minor']==1 and line['subtotal_minor']==1999,'exact negotiated remainder')
    denied('guest_consent_required',lambda:tx.convert(u,b,bad['id'],{'expected_revision':3}))
    revoked,rkey=accepted()
    tx.authorize(revoked['id'],rkey,{'expected_revision':3,'amount_minor':2000,'currency':'UGX'})
    tx.revoke_consent(revoked['id'],rkey,{'expected_revision':3})
    denied('consent_revoked',lambda:tx.convert(u,b,revoked['id'],{'expected_revision':4}))
    expired,ek=accepted()
    with patch('tcdc.transactions.now',return_value=expired['offer']['expires_at']):
        denied('offer_expired',lambda:tx.authorize(expired['id'],ek))
    with connect(path) as c:
        check(c.execute('SELECT COUNT(*) FROM reservation_conversions WHERE request_id=? AND order_id=?',(q['id'],o['id'])).fetchone()[0]==1,'single conversion ledger')
    return {'block':'IPT-05D/E','status':'PASS','checks':['proposal_privacy','conflict_rollback','single_approval','no_show','explicit_quote_consent','idempotent_conversion','ordinary_allocation','price_and_expiry_guard','revocation'],'production_ready':False}

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_booking_quote')==40,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_booking_quote',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()

if __name__=='__main__':main()
