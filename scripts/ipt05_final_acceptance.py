"""Synthetic final-resolution acceptance: local dates and exact money allocation."""
import json,secrets
from datetime import datetime,timezone,timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from tcdc.db import connect
from tcdc.identity import now
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.operations import Operations,booking_guard
from tcdc.commerce_integrity import assess
from tcdc.finance import Finance
from tcdc.app import create_app
from ipt05a_acceptance import fixture,check,denied
from ipt03g_local_acceptance import loopback
from ipt04fg_acceptance import request

def run(cfg):
    identity,u,token,b,branch,k,e,inv,item,req=fixture(cfg)
    ops=Operations(cfg.database);tx=Transactions(cfg);orders=Orders(cfg)
    req.settings(u,b,k,{'kind':'quote','enabled':True})
    secret=secrets.token_hex(32)
    q=req.submit('store',k,{'version':1,'request_token':secret,'kind':'quote','branch_id':branch,'details':{'entry_id':e,'quantity':3,'requirements':'Synthetic negotiated price'}},'guest')[0]
    q=req.merchant(u,b,q['id'],{'action':'offer','expected_revision':1,'offer':{'amount_minor':1000,'currency':'UGX','terms':'Synthetic exact total','expires_at':now()+3600}})
    q=req.guest(q['id'],secret,{'action':'accept','expected_revision':2})
    url='/api/v1/public/requests/'+q['id']+'/conversion'
    with loopback(lambda _:create_app(cfg)) as port:
        status,preview=request(port,url,secret)
        check(status==200,'preview')
        line=preview['estimate']['lines'][0]
        check(line['unit_amount_minor']==333 and line['unit_price_remainder_minor']==1 and line['subtotal_minor']==1000,'333+333+334')
        check(request(port,url,secret,{'expected_revision':3,'amount_minor':999,'currency':'UGX'})[0]==409,'wrong consent')
        check(request(port,url,secret,{'expected_revision':3,'amount_minor':1000,'currency':'UGX'})[0]==200,'exact consent')
    o=tx.convert(u,b,q['id'],{'expected_revision':3})
    check(o['state']=='submitted' and inv.read(u,b,branch,item)['on_hand']==10,'no premature allocation')
    o=orders.merchant(u,b,o['id'],{'state':'accepted','expected_revision':1})
    check(inv.read(u,b,branch,item)['on_hand']==7,'single inventory line')
    check(Finance(cfg).guest(o['id'],secret)['amount_due_minor']==1000,'finance exact total')
    tx.compensate(u,b,o['id'],{'expected_revision':2,'reason':'Synthetic cancel'})
    check(inv.read(u,b,branch,item)['on_hand']==10,'single compensation')
    req.settings(u,b,k,{'kind':'appointment','enabled':True})
    r=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic timezone resource'})['id']
    windows=[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)]
    def rule(rev,**extra):
        return {'expected_revision':rev,'windows':windows,'min_minutes':30,'max_minutes':120}|extra
    tomorrow=datetime.fromtimestamp(now(),timezone.utc).replace(hour=0,minute=0,second=0,microsecond=0)+timedelta(days=2)
    closed=tomorrow.date().isoformat()
    at=int(tomorrow.timestamp())-3600 # 23:00 UTC previous day = 02:00 Kampala closed day.
    ops.booking(u,b,r,rule(0,timezone='Africa/Kampala',closed_dates=[closed]))
    denied('booking_closed_date',lambda:submit(req,k,branch,r,at))
    check(ops.booking(u,b,r,rule(1))['timezone']=='Africa/Kampala','legacy preserves timezone')
    check(ops.booking(u,b,r)['closed_dates']==[closed],'legacy preserves dates')
    denied('invalid_timezone',lambda:ops.booking(u,b,r,rule(2,timezone='Not/AZone')))
    discovered=next(x for x in req.discover('store',k)['resources'] if x['id']==r)['booking_rule']
    check(discovered['timezone']=='Africa/Kampala' and discovered['closed_dates']==[closed],'public timezone')
    ops.booking(u,b,r,rule(2,closed_dates=[]))
    booking,key=submit(req,k,branch,r,at)
    ops.booking(u,b,r,rule(3,closed_dates=[closed]))
    denied('booking_closed_date',lambda:req.merchant(u,b,booking['id'],{'action':'confirm','expected_revision':1}))
    ops.booking(u,b,r,rule(4,closed_dates=[]))
    confirmed=req.merchant(u,b,booking['id'],{'action':'confirm','expected_revision':1})
    check(confirmed['state']=='confirmed','confirmed local booking')
    check(ops.calendar(u,b,r,at,at+1800)['schedule']['timezone']=='Africa/Kampala','calendar timezone')
    # Fixed DST vectors on a different resource; guard alone is independent of booking horizon.
    d=req.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Synthetic DST resource'})['id']
    ops.booking(u,b,d,rule(0,timezone='America/New_York',closed_dates=[]))
    def guard(start,end):
        with connect(cfg.database) as c:
            c.execute('BEGIN');booking_guard(c,b,d,start,end)
    fall=int(datetime(2027,11,7,5,0,tzinfo=timezone.utc).timestamp())
    spring=int(datetime(2027,3,14,6,30,tzinfo=timezone.utc).timestamp())
    denied('ambiguous_service_time',lambda:guard(fall,fall+1800))
    denied('ambiguous_service_time',lambda:guard(spring,spring+3600))
    denied('booking_minute_alignment_required',lambda:guard(at+1,at+1801))
    check(assess(cfg)['invariants_pass'],'integrity')
    return {'block':'IPT-05 final','status':'PASS','exact_total_minor':1000,'inventory_restored':3,'local_closure':'PASS','dst_fold_gap':'PASS','integrity_checks':11,'production_ready':False}

def submit(req,k,branch,r,at):
    secret=secrets.token_hex(32)
    row=req.submit('store',k,{'version':1,'request_token':secret,'kind':'appointment','branch_id':branch,'details':{'resource_id':r,'starts_at':at,'ends_at':at+1800}},'guest')[0]
    return row,secret

def main():
    from tcdc.pg_rehearsal import connect as pg_connect,initialize
    from tcdc.pg_runtime import PgTestConfig
    from tcdc.pg_pool import PgPool
    with TemporaryDirectory() as tmp:
        with pg_connect() as raw:check(initialize(raw,'tcdc_ipt05_final')==44,'schema')
        pool=PgPool(maximum=4)
        try:
            print(json.dumps(run(PgTestConfig('test',Path(tmp),schema='tcdc_ipt05_final',pool=pool)),sort_keys=True))
            check(pool.snapshot()['leased']==0,'pool leak')
        finally:pool.close()
if __name__=='__main__':main()
