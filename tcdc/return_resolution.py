"""Owner-attested failed delivery resolution. Records external refund declarations, never executes them."""
import json,hmac,re
from .identity import Identity,write,now,uid,digest,audit
from .db import connect
from .identity_security import session
from .requests import require,number,string,dump
from .orders import Orders
from .finance import Finance
from .inventory import Inventory,MAX_STOCK
from .pcom_checkout import checkout_row

def preview(cfg,token,b,o):
    with connect(cfg.database) as c:
        c.execute('BEGIN');u=session(c,token)['id'];Identity.membership(c,b,u,('owner',))
        r=Orders(cfg).get(c,o);require(r['business_id']==b,'not_found',404)
        old=c.execute('SELECT evidence FROM order_return_resolutions WHERE business_id=? AND order_id=?',(b,o)).fetchone()
        if old:return {'return_resolved':True,'evidence':json.loads(old[0]),'finance':Finance(cfg).view(c,r)}
        f=c.execute('SELECT state,revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone()
        x=checkout_row(c,b,o)
        require(r['state']=='ready' and x and x['mode']=='delivery' and f and f['state']=='ready' and c.execute('SELECT 1 FROM pcom_delivery_failures WHERE business_id=? AND order_id=? AND revision=?',(b,o,f['revision'])).fetchone(),'returned_delivery_required',409)
        a=c.execute('SELECT allocations FROM order_allocation_receipts WHERE business_id=? AND order_id=?',(b,o)).fetchone();require(a,'allocation_evidence_missing',409)
        v=Finance(cfg).view(c,r)
        return {'return_resolved':False,'expected_revision':r['revision'],'expected_fulfilment_revision':f['revision'],'allocations':json.loads(a[0]),'refund_minor':v['net_declared_minor'],'currency':v['currency'],'external_refund_required':v['net_declared_minor']>0}

def resolve(cfg,token,b,o,d):
    require(isinstance(d,dict) and set(d)=={'expected_revision','expected_fulfilment_revision','dispositions','refund_minor','currency','refund_completed','goods_accounted_for','reason','request_key'},'invalid_return_resolution')
    require(type(d['expected_revision']) is int and type(d['expected_fulfilment_revision']) is int and d['goods_accounted_for'] is True and d['refund_completed'] is True,'return_attestation_required')
    amount=number(d['refund_minor'],0,10**14);reason=string(d['reason'],160)
    key=d['request_key'];require(isinstance(key,str) and re.fullmatch(r'[a-f0-9]{64}',key),'invalid_request_key')
    require(isinstance(d['dispositions'],list) and len(d['dispositions'])<=50,'invalid_return_dispositions')
    fp=digest(dump(['return-resolution',o,d]));orders=Orders(cfg);inv=Inventory(cfg.database)
    with write(cfg.database) as c:
        u=session(c,token)['id'];Identity.membership(c,b,u,('owner',))
        r=orders.get(c,o);require(r['business_id']==b,'not_found',404)
        old=c.execute('SELECT fingerprint FROM order_return_resolutions WHERE business_id=? AND order_id=?',(b,o)).fetchone()
        if old:
            require(hmac.compare_digest(old[0],fp),'idempotency_conflict',409)
            return orders.view(c,r)|{'return_resolved':True,'finance':Finance(cfg).view(c,r)}
        require(r['revision']==d['expected_revision'],'stale_revision',409)
        x=checkout_row(c,b,o);f=c.execute('SELECT state,revision FROM pcom_fulfilment_progress WHERE business_id=? AND order_id=?',(b,o)).fetchone()
        require(r['state']=='ready' and x and x['mode']=='delivery' and f and f['state']=='ready','returned_delivery_required',409)
        require(f['revision']==d['expected_fulfilment_revision'],'stale_fulfilment_revision',409)
        require(c.execute('SELECT 1 FROM pcom_delivery_failures WHERE business_id=? AND order_id=? AND revision=?',(b,o,f['revision'])).fetchone(),'returned_delivery_required',409)
        v=Finance(cfg).view(c,r);require(d['currency']==v['currency'] and amount==v['net_declared_minor'],'full_external_refund_required',409)
        require(not c.execute('SELECT 1 FROM order_finance_events WHERE business_id=? AND request_key=?',(b,key)).fetchone(),'idempotency_conflict',409)
        a=c.execute('SELECT allocations FROM order_allocation_receipts WHERE business_id=? AND order_id=?',(b,o)).fetchone();require(a,'allocation_evidence_missing',409)
        allocations=json.loads(a[0]);by_id={x['item_id']:x for x in allocations}
        require(len(by_id)==len(allocations)==len(d['dispositions']),'invalid_return_dispositions')
        done=[];seen=set()
        for row in d['dispositions']:
            require(isinstance(row,dict) and set(row)=={'item_id','restock','damaged','missing'},'invalid_return_dispositions')
            i=row['item_id'];require(isinstance(i,str) and i in by_id and i not in seen,'invalid_return_dispositions');seen.add(i)
            x=by_id[i];n=x['quantity'];good,bad,missing=[number(row[k],0,n) for k in ('restock','damaged','missing')]
            require(good+bad+missing==n,'return_quantity_mismatch',409)
            branch=x['branch_id'];inv.auth(c,u,b,branch,True);stock=inv.stock(c,b,branch,i)
            require(not c.execute("SELECT 1 FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? AND seq>? AND action='reconcile'",(b,branch,i,x['event_seq'])).fetchone(),'stock_recount_requires_manual_review',409)
            require(stock['on_hand']+good<=MAX_STOCK,'stock_limit',409)
            seq=None
            if good:
                c.execute('UPDATE inventory_stock SET on_hand=on_hand+?,revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id=?',(good,b,branch,i))
                seq=inv.event(c,u,b,branch,i,'order_cancel',good,stock['on_hand']+good,'return resolution '+o)
            done.append(dict(row)|{'branch_id':branch,'allocation_seq':x['event_seq'],'restock_seq':seq})
        t=now();refund_id=None
        if amount:
            refund_id=uid();refund_fp=digest(json.dumps([o,'offline_refund',amount,v['currency']],separators=(',',':')))
            c.execute('INSERT INTO order_finance_events VALUES (?,?,?,?,?,?,?,?,?,?)',(refund_id,b,o,u,'offline_refund',amount,v['currency'],key,refund_fp,t))
            c.execute('INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)',(uid(),'finance:'+refund_id,b,'order',o,'offline_refund_declared',t,t))
        evidence={'dispositions':done,'reason':reason,'refund_minor':amount,'refund_event_id':refund_id,'currency':v['currency'],'external_refund_attested':True,'goods_accounted_for':True,'fulfilment_revision':f['revision']}
        c.execute('INSERT INTO order_return_resolutions VALUES (?,?,?,?,?,?)',(b,o,u,dump(evidence),fp,t))
        audit(c,b,u,'orders.return.resolve',o)
        new=orders.change(c,r,u,'cancelled',r['branch_id'])
        return orders.view(c,new)|{'return_resolved':True,'finance':Finance(cfg).view(c,new)}
