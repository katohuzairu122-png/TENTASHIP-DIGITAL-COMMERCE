// Existing checkout and offline-finance HTTP views. Never expose contact data
// on guest routes; each query is independently scoped within a D1 batch.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {submitCollectionCheckout,submitDeliveryCheckout,advanceCollectionProgress} from './order-submit-d1.mjs';
import {advanceDeliveryProgress} from './delivery-progress-d1.mjs';
import {declareFinance} from './finance-governance-d1.mjs';
import {guestOrder} from './order-http-d1.mjs';
import {limitRequests} from './identity-d1.mjs';
const sha=t=>createHash('sha256').update(t).digest('hex');
function need(ok,code='not_found'){if(!ok)throw Error(code);}
function guestHash(secret){need(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret));return sha(secret);}
async function scope(token,business,order){
 requireId(order);
 if(business!==null){requireId(business);return {sql:"o.id=? AND o.business_id=? AND EXISTS("+AUTH+")",args:[order,business,business,await hashToken(token)]};}
 return {sql:"o.id=? AND o.request_hash=? AND "+GUARD,args:[order,guestHash(token)]};
}
export async function financeView(db,token,business,order){
 const {sql,args}=await scope(token,business,order);
 const r=await atomic(db,[
  db.prepare("SELECT o.id,o.state,o.revision,o.snapshot,x.amount_minor due,x.currency checkout_currency,x.mode checkout_mode,f.mode,f.revision fulfilment_revision FROM commerce_orders o LEFT JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id LEFT JOIN order_fulfilment f ON f.business_id=o.business_id AND f.order_id=o.id WHERE "+sql).bind(...args),
  db.prepare("SELECT f.id,f.event_kind,f.amount_minor,f.currency,f.created_at FROM order_finance_events f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id WHERE "+sql+" ORDER BY f.created_at,f.id").bind(...args)
 ]);
 const a=r[0].results[0];need(a);
 const totals=JSON.parse(a.snapshot).totals,t=totals?.[0];need(totals?.length===1&&Number.isSafeInteger(t.amount_minor)&&t.amount_minor>=0&&Number.isInteger(t.minor_unit_digits),'checkout_integrity_failure');
 const due=a.due??t.amount_minor,fee=due-t.amount_minor;
 need(Number.isSafeInteger(due)&&fee>=0&&(!a.checkout_mode||a.checkout_currency===t.currency&&(a.checkout_mode==='delivery'||fee===0)),'checkout_integrity_failure');
 const events=r[1].results,received=events.filter(e=>e.event_kind==='offline_receipt').reduce((s,e)=>s+e.amount_minor,0),refunded=events.filter(e=>e.event_kind==='offline_refund').reduce((s,e)=>s+e.amount_minor,0);
 need(Number.isSafeInteger(received)&&Number.isSafeInteger(refunded)&&received<=due&&refunded<=received,'checkout_integrity_failure');
 return {order_id:a.id,order_state:a.state,order_revision:a.revision,currency:t.currency,minor_unit_digits:t.minor_unit_digits,subtotal_minor:t.amount_minor,delivery_fee_minor:fee,amount_due_minor:due,unrecorded_amount_due_minor:due-received,collectible_amount_minor:['cancelled','rejected'].includes(a.state)?0:due-received,declared_received_minor:received,declared_refunded_minor:refunded,net_declared_minor:received-refunded,unrecorded_subtotal_minor:Math.max(0,t.amount_minor-received),fulfilment:{mode:a.mode??null,revision:a.fulfilment_revision??0},events,live_payment_enabled:false,tax_calculated:false,delivery_charge_calculated:a.checkout_mode==='delivery',document_type:'offline_tender_declaration_not_tax_invoice'};
}
export async function changeFinance(db,token,business,order,d){
 requireId(business);requireId(order);
 if(d.action==='fulfilment'){
  need(Object.keys(d).sort().join(',')==='action,expected_revision,mode'&&['collection','delivery','on_premises'].includes(d.mode)&&Number.isSafeInteger(d.expected_revision)&&d.expected_revision>=0,'invalid_fulfilment');
  const hash=await hashToken(token),audit=randomId();
  const r=await atomic(db,[
   db.prepare("INSERT INTO order_fulfilment SELECT o.business_id,o.id,?,?,unixepoch() FROM commerce_orders o JOIN ("+AUTH+") a WHERE o.business_id=? AND o.id=? AND o.state IN ('submitted','accepted','in_progress') AND NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=o.business_id AND x.order_id=o.id) AND COALESCE((SELECT revision FROM order_fulfilment f WHERE f.business_id=o.business_id AND f.order_id=o.id),0)=? ON CONFLICT(business_id,order_id) DO UPDATE SET mode=excluded.mode,revision=excluded.revision,updated_at=excluded.updated_at RETURNING revision").bind(d.mode,d.expected_revision+1,business,hash,business,order,d.expected_revision),
   db.prepare("INSERT INTO identity_audit SELECT ?,?,a.user_id,'fulfilment.mode',?,unixepoch() FROM ("+AUTH+") a WHERE changes()=1").bind(audit,business,order,business,hash)
  ]);need(r[0].results.length===1,'fulfilment_unavailable_or_stale');
 }else{
  need(Object.keys(d).sort().join(',')==='action,amount_minor,currency,request_key','invalid_finance_event');
  await declareFinance(db,token,business,order,d.action,d.amount_minor,d.currency,d.request_key);
 }
 return financeView(db,token,business,order);
}
export async function checkoutView(db,token,business,order){
 const {sql,args}=await scope(token,business,order),privateView=business!==null;
 const r=await atomic(db,[
  db.prepare("SELECT o.id,o.state,o.revision,o.snapshot,x.mode,x.payment_method,x.currency,x.amount_minor,x.consent_at,x.settings_revision,f.state fulfilment_state,f.revision fulfilment_revision,f.updated_at fulfilment_updated_at"+(privateView?",x.customer_name,x.customer_phone,x.delivery_destination":"")+" FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id JOIN pcom_fulfilment_progress f ON f.business_id=o.business_id AND f.order_id=o.id WHERE "+sql).bind(...args),
  db.prepare("SELECT f.event_kind,SUM(f.amount_minor) amount FROM order_finance_events f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id WHERE "+sql+" GROUP BY f.event_kind").bind(...args),
  db.prepare("SELECT f.revision,f.created_at"+(privateView?",f.reason_code":"")+" FROM pcom_delivery_failures f JOIN commerce_orders o ON o.business_id=f.business_id AND o.id=f.order_id WHERE "+sql+" ORDER BY f.revision DESC LIMIT 100").bind(...args),
  db.prepare("SELECT a.zone_code,a.zone_revision,z.zones FROM checkout_zone_agreements a JOIN delivery_zone_revisions z ON z.business_id=a.business_id AND z.revision=a.zone_revision JOIN commerce_orders o ON o.business_id=a.business_id AND o.id=a.order_id WHERE "+sql).bind(...args)
 ]);
 const a=r[0].results[0];need(a);
 const {id,state,revision,snapshot,fulfilment_state,fulfilment_revision,fulfilment_updated_at,...safe}=a;
 const t=JSON.parse(snapshot).totals?.[0],subtotal=t?.amount_minor,fee=a.amount_minor-subtotal;
 need(Number.isSafeInteger(subtotal)&&subtotal>=0&&Number.isSafeInteger(fee)&&fee>=0&&a.currency===t.currency&&(a.mode==='delivery'||fee===0),'checkout_integrity_failure');
 const sums=Object.fromEntries(r[1].results.map(x=>[x.event_kind,x.amount])),received=sums.offline_receipt??0,refunded=sums.offline_refund??0;
 need(Number.isSafeInteger(received)&&Number.isSafeInteger(refunded)&&received<=a.amount_minor&&refunded<=received,'checkout_integrity_failure');
 const agreement=r[3].results[0],zone=agreement?JSON.parse(agreement.zones).find(z=>z.code===agreement.zone_code):null;
 need(!agreement||zone,'checkout_integrity_failure');
 return {...safe,order_id:id,order_state:state,order_revision:revision,merchandise_subtotal_minor:subtotal,delivery_fee_minor:fee,delivery_attempt_failures:r[2].results,fulfilment:{state:fulfilment_state,revision:fulfilment_revision,updated_at:fulfilment_updated_at},payment_status:!received?'unrecorded':refunded===received?'refunded_declared':refunded?'partially_refunded_declared':received===a.amount_minor?'received_declared':'partial_receipt_declared',declared_received_minor:received,declared_refunded_minor:refunded,provider_verified:false,live_payment_enabled:false,tax_calculated:false,...(zone?{delivery_zone:{...zone,revision:agreement.zone_revision,destination_verified:false}}:{})};
}
export async function changeCheckoutProgress(db,token,business,order,d){
 const current=await checkoutView(db,token,business,order);
 const {state,expected_revision,...options}=d;
 if(current.mode==='collection'){
  need(!Object.keys(options).length,'invalid_transition');
  await advanceCollectionProgress(db,token,business,order,state,expected_revision);
 }else await advanceDeliveryProgress(db,token,business,order,state,expected_revision,options);
 return checkoutView(db,token,business,order);
}
export async function submitPersonalCheckout(db,business,d,ip){
 need(['collection','delivery'].includes(d.mode),'invalid_fulfilment');
 const result=await (d.mode==='collection'?submitCollectionCheckout:submitDeliveryCheckout)(db,business,d,ip);
 return {...await guestOrder(db,d.request_token,result.id),checkout:await checkoutView(db,d.request_token,null,result.id),created:result.created};
}
export async function recoverPersonalCheckout(db,business,secret,ip){
 requireId(business);await limitRequests(db,'checkout-recover:'+ip,60);
 const r=await db.prepare("SELECT o.id FROM commerce_orders o JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id WHERE o.business_id=? AND o.request_hash=? AND "+GUARD).bind(business,guestHash(secret)).first();need(r);
 return {...await guestOrder(db,secret,r.id),checkout:await checkoutView(db,secret,null,r.id)};
}
export async function merchantCheckoutSettings(db,token,business){
 requireId(business);const hash=await hashToken(token);
 const r=await db.prepare("SELECT x.revision,x.collection,x.delivery,(SELECT z.zones FROM delivery_zone_revisions z WHERE z.business_id=s.business_id AND z.revision<=x.revision ORDER BY revision DESC LIMIT 1) zones,(SELECT f.currency FROM pcom_delivery_fee_rules f WHERE f.business_id=s.business_id ORDER BY revision DESC LIMIT 1) currency,(SELECT f.amount_minor FROM pcom_delivery_fee_rules f WHERE f.business_id=s.business_id ORDER BY revision DESC LIMIT 1) fee FROM pcom_storefronts s LEFT JOIN pcom_checkout_settings x ON x.business_id=s.business_id WHERE s.business_id=? AND EXISTS("+AUTH+")").bind(business,business,hash).first();need(r);
 return {delivery_zones:JSON.parse(r.zones??'[]'),delivery_currency:r.currency??null,revision:r.revision??0,collection:!!r.collection,delivery:!!r.delivery,delivery_fee_minor:r.fee??0,live_payment_enabled:false,mobile_money_enabled:false,scope:'synthetic_local_only'};
}


// Read-only reconciliation of merchant-supplied external totals.
// This operation never records or executes a payment or refund.
export async function reconcileFinance(db,token,business,order,d){
 requireId(business);
 requireId(order);

 need(
  d && typeof d==='object' && !Array.isArray(d) &&
  Object.keys(d).sort().join(',')===
   'currency,external_received_minor,external_refunded_minor',
  'invalid_reconciliation'
 );

 const received=d.external_received_minor;
 const refunded=d.external_refunded_minor;

 need(
  Number.isSafeInteger(received) &&
  received>=0 && received<=100000000000000 &&
  Number.isSafeInteger(refunded) &&
  refunded>=0 && refunded<=received,
  'invalid_reconciliation'
 );

 const v=await financeView(db,token,business,order);

 need(d.currency===v.currency,'invalid_currency');

 const dr=received-v.declared_received_minor;
 const df=refunded-v.declared_refunded_minor;

 return {
  order_id:order,
  currency:v.currency,
  receipt_difference_minor:dr,
  refund_difference_minor:df,
  matches_declarations:dr===0 && df===0,
  provider_verified:false,
  source:'merchant_supplied_external_totals',
  money_moved:false
 };
}
