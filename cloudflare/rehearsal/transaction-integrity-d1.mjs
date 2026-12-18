// Bounded, tenant-scoped stock expiry and compensation on the existing schema.
// A unique immutable audit/event witness is created inside each serialized D1
// batch; no multi-request lock or process-local mutex is relied upon.
import {AUTH,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {need,label} from './onboarding-d1.mjs';
import {reserveStock} from './catalogue-stock-d1.mjs';
import {transitionHold} from './commerce-lifecycle-d1.mjs';
const int=(x,l,h)=>Number.isSafeInteger(x)&&x>=l&&x<=h;
const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";
export async function expireBranchHolds(db,t,b,branch,limit=100,item=null){
 for(const x of [b,branch,...(item?[item]:[])])requireId(x);need(int(limit,1,100),'invalid_request');
 const h=await hashToken(t),batch=randomId(),reason='reservation expiry '+batch;
 const scope="r.business_id=? AND r.branch_id=? "+(item?"AND r.item_id=? ":"")+"AND r.state='held' AND r.expires_at<=unixepoch()";
 const args=[b,branch,...(item?[item]:[])];
 const allowed="SELECT br.id FROM branches br WHERE br.business_id=? AND br.id=? AND EXISTS("+AUTH+")"+(item?" AND EXISTS(SELECT 1 FROM inventory_stock s WHERE s.business_id=br.business_id AND s.branch_id=br.id AND s.item_id=?)":"");
 const binding=[b,branch,b,h,...(item?[item]:[])];
 const r=await atomic(db,[
 db.prepare(allowed).bind(...binding),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT r.business_id,r.branch_id,r.item_id,a.user_id,'expire',0,s.on_hand,r.id,?,unixepoch() FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id JOIN ("+AUTH+") a WHERE "+scope+" ORDER BY r.expires_at,r.id LIMIT ?").bind(reason,b,h,...args,limit),
 db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE business_id=? AND branch_id=? AND item_id IN (SELECT item_id FROM inventory_events WHERE business_id=? AND branch_id=? AND action='expire' AND reason=?)").bind(b,branch,b,branch,reason),
 db.prepare("UPDATE inventory_reservations SET state='expired' WHERE business_id=? AND branch_id=? AND state='held' AND id IN (SELECT reservation_id FROM inventory_events WHERE business_id=? AND branch_id=? AND action='expire' AND reason=?)").bind(b,branch,b,branch,reason),
 db.prepare("SELECT EXISTS(SELECT 1 FROM inventory_reservations r WHERE "+scope+") more WHERE EXISTS("+allowed+")").bind(...args,...binding)
 ]);
 need(r[0].results.length===1,'not_found');
 // Expiry is not a request cancellation: retain the original confirmed request
 // and its immutable consent. Conversion must check the live hold state.
 return {expired:r[3].meta.changes,more:!!r[4].results[0]?.more,stock_records_updated:r[2].meta.changes};
}
export async function reserveInternal(db,t,b,branch,item,d){
 return reserveStock(db,t,b,branch,item,d.request_key,d.quantity,d.ttl_seconds??900);
}
export async function transitionInternal(db,t,b,branch,item,hold,action){
 for(const x of [b,branch,item,hold])requireId(x);need(['consume','release'].includes(action),'invalid_request');
 const h=await hashToken(t),target=action==='consume'?'consumed':'released';
 // Idempotent read of a terminal result; commercial holds cannot be mutated
 // or acknowledged through the internal inventory route.
 async function read(){
 const r=await db.prepare("SELECT r.*,s.revision,EXISTS(SELECT 1 FROM commercial_requests q WHERE q.hold_id=r.id) managed FROM inventory_reservations r JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=r.branch_id AND s.item_id=r.item_id WHERE r.business_id=? AND r.branch_id=? AND r.item_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(b,branch,item,hold,b,h).first();need(r,'not_found');need(!r.managed,'commercial_hold_managed_by_request');return r;
 }
 const first=await read();
 if(first.state!==target){
  need(first.state==='held','hold_unavailable_or_stale');
  try{await transitionHold(db,t,b,branch,item,hold,action,first.revision);}catch(e){
   const current=await read();if(current.state!==target)throw e;
  }
 }
 const {revision,managed,...out}=await read();need(out.state===target,'hold_unavailable_or_stale');return out;
}
export async function inventoryHistory(db,t,b,branch,item){
 for(const x of [b,branch,item])requireId(x);const h=await hashToken(t);
 const r=await atomic(db,[db.prepare("SELECT item_id FROM inventory_stock WHERE business_id=? AND branch_id=? AND item_id=? AND EXISTS("+AUTH+")").bind(b,branch,item,b,h),db.prepare("SELECT seq,action,quantity_delta,on_hand,reservation_id,reason,created_at FROM inventory_events WHERE business_id=? AND branch_id=? AND item_id=? AND EXISTS("+AUTH+") ORDER BY seq DESC LIMIT 100").bind(b,branch,item,b,h)]);
 need(r[0].results.length===1,'not_found');return {items:r[1].results,limit:100};
}
export async function compensateAcceptedOrder(db,t,b,o,d){
 requireId(b);requireId(o);need(int(d.expected_revision,1,1e9),'invalid_request');
 const returned=Object.hasOwn(d,'returned_to_stock')||Object.hasOwn(d,'expected_fulfilment_revision');
 need(!returned||(d.returned_to_stock===true&&int(d.expected_fulfilment_revision,1,1e9)),'invalid_request');
 const reason=label(d.reason,160),h=await hashToken(t),a=randomId(),event=randomId(),eventReason='order '+o+' '+reason;
 const authority=returned?AUTH.replace("m.role IN ('owner','manager')","m.role='owner'"):AUTH;
 const eligible=returned?"o.state='ready' AND EXISTS(SELECT 1 FROM pcom_checkout_orders x JOIN pcom_fulfilment_progress f ON f.business_id=x.business_id AND f.order_id=x.order_id JOIN pcom_delivery_failures z ON z.business_id=f.business_id AND z.order_id=f.order_id AND z.revision=f.revision WHERE x.business_id=o.business_id AND x.order_id=o.id AND x.mode='delivery' AND f.state='ready' AND f.revision=?)":"o.state='accepted' AND NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=o.business_id AND x.order_id=o.id)";
 // Only unstarted non-checkout orders. Returned delivery requires its
 // separate fulfilment revision and failure evidence, not this path.
 const lines="json_each(r.allocations)";
 const valid="CASE WHEN json_type(r.allocations)<>'array' OR json_array_length(r.allocations)>50 THEN 0 WHEN (SELECT COUNT(DISTINCT json_extract(j.value,'$.branch_id')||':'||json_extract(j.value,'$.item_id')) FROM "+lines+" j)<>json_array_length(r.allocations) THEN 0 WHEN EXISTS(SELECT 1 FROM "+lines+" j LEFT JOIN inventory_stock s ON s.business_id=o.business_id AND s.branch_id=json_extract(j.value,'$.branch_id') AND s.item_id=json_extract(j.value,'$.item_id') LEFT JOIN inventory_events ev ON ev.seq=json_extract(j.value,'$.event_seq') AND ev.business_id=s.business_id AND ev.branch_id=s.branch_id AND ev.item_id=s.item_id WHERE CASE WHEN s.item_id IS NULL OR s.branch_id<>o.branch_id THEN 1 WHEN typeof(json_extract(j.value,'$.quantity'))<>'integer' OR json_extract(j.value,'$.quantity') NOT BETWEEN 1 AND 1000000 THEN 1 WHEN ev.seq IS NULL OR ev.action NOT IN ('order_accept','consume') OR ev.reason<>'order '||o.id OR ev.quantity_delta<>-json_extract(j.value,'$.quantity') THEN 1 WHEN s.on_hand+json_extract(j.value,'$.quantity')>1000000000 THEN 1 WHEN EXISTS(SELECT 1 FROM inventory_events z WHERE z.business_id=s.business_id AND z.branch_id=s.branch_id AND z.item_id=s.item_id AND z.seq>ev.seq AND z.action='reconcile') THEN 1 ELSE 0 END=1) THEN 0 ELSE 1 END=1";
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,o.business_id,m.user_id,?,o.id,unixepoch() FROM commerce_orders o JOIN order_allocation_receipts r ON r.business_id=o.business_id AND r.order_id=o.id JOIN ("+authority+") m WHERE o.business_id=? AND o.id=? AND o.revision=? AND NOT EXISTS(SELECT 1 FROM order_finance_events f WHERE f.business_id=o.business_id AND f.order_id=o.id) AND "+eligible+" AND "+valid).bind(a,returned?'orders.returned_delivery_compensate':'orders.compensate',b,h,b,o,d.expected_revision,...(returned?[d.expected_fulfilment_revision]:[])),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.actor_id,'order_cancel',json_extract(j.value,'$.quantity'),s.on_hand+json_extract(j.value,'$.quantity'),NULL,?,a.created_at FROM order_allocation_receipts r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.order_id JOIN "+lines+" j JOIN inventory_stock s ON s.business_id=r.business_id AND s.branch_id=json_extract(j.value,'$.branch_id') AND s.item_id=json_extract(j.value,'$.item_id') WHERE a.id=? AND r.business_id=? AND r.order_id=?").bind(eventReason,a,b,o),
 db.prepare("UPDATE inventory_stock SET on_hand=on_hand+(SELECT json_extract(j.value,'$.quantity') FROM order_allocation_receipts r JOIN "+lines+" j WHERE r.business_id=inventory_stock.business_id AND r.order_id=? AND json_extract(j.value,'$.branch_id')=inventory_stock.branch_id AND json_extract(j.value,'$.item_id')=inventory_stock.item_id),revision=revision+1 WHERE business_id=? AND "+witness+" AND EXISTS(SELECT 1 FROM order_allocation_receipts r JOIN "+lines+" j WHERE r.business_id=inventory_stock.business_id AND r.order_id=? AND json_extract(j.value,'$.branch_id')=inventory_stock.branch_id AND json_extract(j.value,'$.item_id')=inventory_stock.item_id)").bind(o,b,a,b,o,o),
 db.prepare("UPDATE commerce_orders SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness+" RETURNING id,state,revision").bind(b,o,d.expected_revision,a,b,o),
 db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,target_id,actor_id,'cancelled',created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(a,b,o),
 ...(returned?[db.prepare("UPDATE pcom_fulfilment_progress SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND order_id=? AND revision=? AND "+witness).bind(b,o,d.expected_fulfilment_revision,a,b,o),db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,f.business_id,f.order_id,f.revision,f.state,a.actor_id,f.updated_at FROM pcom_fulfilment_progress f JOIN identity_audit a ON a.business_id=f.business_id AND a.target_id=f.order_id WHERE a.id=? AND f.business_id=? AND f.order_id=?").bind(event,a,b,o)]:[])
 ]);
 need(r[3].results.length===1,'compensation_unavailable_or_stale');return r[3].results[0];
}
