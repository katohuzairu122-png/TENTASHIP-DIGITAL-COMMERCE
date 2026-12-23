// Original order HTTP response contract. All reads are session/tenant or tracking-key scoped.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {acceptProductOrder} from './order-allocation-d1.mjs';
import {advanceLegacyOrder} from './commerce-lifecycle-d1.mjs';
import {advanceCollectionOrder,advanceDeliveryOrder} from './order-submit-d1.mjs';
const fields="o.id,o.catalogue_id,o.branch_id,o.publication_version,o.context_label,o.state,o.revision,o.created_at,o.updated_at,o.snapshot";
const tracking=t=>{if(typeof t!=='string'||!/^[a-f0-9]{64}$/.test(t))throw Error('not_found');return createHash('sha256').update(t).digest('hex');};
const history="SELECT e.state,e.created_at FROM commerce_order_events e JOIN commerce_orders o ON o.business_id=e.business_id AND o.id=e.order_id";
const safe=r=>{const {snapshot,...rest}=r;return {...rest,estimate:JSON.parse(snapshot),payment_taken:false};};
const transitions={submitted:['accepted','rejected','cancelled'],accepted:['in_progress'],in_progress:['ready'],ready:['fulfilled']};
function revision(x){if(!Number.isSafeInteger(x)||x<1)throw Error('invalid_revision');}
export async function merchantOrders(db,token,business,order=null){
 requireId(business);if(order)requireId(order);const hash=await hashToken(token);
 const where="o.business_id=? "+(order?"AND o.id=? ":"")+"AND EXISTS("+AUTH+")";
 const params=[business,...(order?[order]:[]),business,hash];
 const st=[db.prepare(AUTH).bind(business,hash),db.prepare("SELECT "+fields+",(SELECT x.mode FROM pcom_checkout_orders x WHERE x.business_id=o.business_id AND x.order_id=o.id) checkout_mode,(SELECT f.state FROM pcom_fulfilment_progress f WHERE f.business_id=o.business_id AND f.order_id=o.id) progress_state FROM commerce_orders o WHERE "+where+" ORDER BY o.created_at DESC,o.id DESC LIMIT 100").bind(...params)];
 if(order)st.push(db.prepare(history+" WHERE "+where+" ORDER BY e.seq").bind(...params));
 const r=await atomic(db,st);if(r[0].results.length!==1||order&&r[1].results.length!==1)throw Error('not_found');
 const items=r[1].results.map(row=>{const {checkout_mode,progress_state,...x}=row;const out=safe(x);
 // Checkout progress is not exposed on this legacy inbox; do not advertise an
 // unsupported handover action. Dedicated checkout remains in its own module.
 return {...out,allowed_transitions:(transitions[out.state]||[]).filter(v=>!(checkout_mode&&progress_state!=='completed'&&v==='fulfilled'))};});
 return order?{...items[0],history:r[2].results}:{items,limit:100};
}
export async function transitionMerchantOrder(db,token,business,order,d){
 requireId(business);requireId(order);revision(d.expected_revision);
 if(!['accepted','rejected','cancelled','in_progress','ready','fulfilled'].includes(d.state)||Object.hasOwn(d,'branch_id')&&d.state!=='accepted')throw Error('invalid_transition');
 const hash=await hashToken(token);
 const r=await db.prepare("SELECT o.branch_id,x.mode FROM commerce_orders o LEFT JOIN pcom_checkout_orders x ON x.business_id=o.business_id AND x.order_id=o.id WHERE o.business_id=? AND o.id=? AND EXISTS("+AUTH+")").bind(business,order,business,hash).first();
 if(!r)throw Error('not_found');
 if(d.state==='accepted')await acceptProductOrder(db,token,business,order,d.branch_id??r.branch_id,d.expected_revision);
 else await (r.mode==='collection'?advanceCollectionOrder:r.mode==='delivery'?advanceDeliveryOrder:advanceLegacyOrder)(db,token,business,order,d.state,d.expected_revision);
 return merchantOrders(db,token,business,order);
}
export async function guestOrder(db,secret,order){
 requireId(order);const hash=tracking(secret),guard="o.id=? AND o.request_hash=? AND "+GUARD;
 const r=await atomic(db,[db.prepare("SELECT "+fields+" FROM commerce_orders o WHERE "+guard).bind(order,hash),db.prepare(history+" WHERE "+guard+" ORDER BY e.seq").bind(order,hash)]);
 if(r[0].results.length!==1)throw Error('not_found');const o={...safe(r[0].results[0]),history:r[1].results};
 // Customer-facing identity and pictures (read-only enrichment after the tracking credential matched). Pictures come only from the CURRENT
 // published snapshot, so they disappear with withdrawal; the media route itself still enforces publication on every fetch.
 const meta=await db.prepare("SELECT b.name business_name,(SELECT v.snapshot FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.business_id=o.business_id AND c.id=o.catalogue_id AND c.status='published') published FROM commerce_orders o JOIN businesses b ON b.id=o.business_id WHERE o.id=? AND o.request_hash=?").bind(order,hash).first();
 o.business_name=meta?.business_name??null;
 let media={};try{for(const e of JSON.parse(meta?.published??'{\"entries\":[]}').entries??[]){const u=e.details?.media?.[0]?.url;if(typeof u==='string'&&/^\/media\/[a-f0-9]{32}$/.test(u))media[e.id]=u;}}catch{media={};}
 o.estimate={...o.estimate,lines:(o.estimate.lines??[]).map(l=>({...l,image:media[l.entry_id]??null}))};
 return o;
}
export async function guestOrderAlerts(db,secret,order){
 requireId(order);const hash=tracking(secret),guard="o.id=? AND o.request_hash=? AND "+GUARD;
 const r=await atomic(db,[db.prepare("SELECT o.id FROM commerce_orders o WHERE "+guard).bind(order,hash),db.prepare("SELECT a.id,a.kind,a.subject_id,a.state,a.created_at,a.due_at FROM pcom_alerts a JOIN commerce_orders o ON o.business_id=a.business_id AND o.id=a.subject_id WHERE "+guard+" AND a.kind IN ('order','fulfilment') AND a.due_at<=unixepoch() ORDER BY a.due_at DESC,a.id DESC LIMIT 100").bind(order,hash)]);
 if(r[0].results.length!==1)throw Error('not_found');return {items:r[1].results,external_delivery:false};
}
export async function cancelGuestOrder(db,secret,order,expected){
 requireId(order);revision(expected);const hash=tracking(secret),event=randomId();
 // One atomic batch for the submitted order, checkout cancellation (if present)
 // and both histories. A stale revision never creates a history row.
 const r=await atomic(db,[
  db.prepare("UPDATE commerce_orders SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE id=? AND request_hash=? AND revision=? AND state='submitted' AND "+GUARD+" AND NOT EXISTS(SELECT 1 FROM pcom_checkout_orders x WHERE x.business_id=commerce_orders.business_id AND x.order_id=commerce_orders.id AND NOT EXISTS(SELECT 1 FROM pcom_fulfilment_progress f WHERE f.business_id=x.business_id AND f.order_id=x.order_id AND f.state='pending')) RETURNING id").bind(order,hash,expected),
  db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,id,NULL,'cancelled',updated_at FROM commerce_orders WHERE id=? AND changes()=1").bind(order),
  db.prepare("UPDATE pcom_fulfilment_progress SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE order_id=? AND state='pending' AND changes()=1").bind(order),
  db.prepare("INSERT INTO pcom_fulfilment_events SELECT ?,business_id,order_id,revision,state,NULL,updated_at FROM pcom_fulfilment_progress WHERE order_id=? AND changes()=1").bind(event,order)
 ]);
 const out=await guestOrder(db,secret,order);
 if(r[0].results.length!==1&&out.state!=='cancelled')throw Error('order_unavailable_or_stale');
 return out;
}
