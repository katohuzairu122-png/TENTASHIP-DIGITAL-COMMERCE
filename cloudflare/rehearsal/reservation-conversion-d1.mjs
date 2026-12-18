// Explicit guest consent, single atomic consumption and acceptance.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {estimatePublishedBasket} from './order-submit-d1.mjs';
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
function need(x,code='reservation_conversion_unavailable'){if(!x)throw Error(code);}
function tracking(t){need(typeof t==='string'&&/^[a-f0-9]{64}$/.test(t),'not_found');return sha(t);}
const joins=" FROM commercial_requests r JOIN inventory_reservations h ON h.id=r.hold_id AND h.business_id=r.business_id AND h.branch_id=r.branch_id JOIN inventory_items i ON i.business_id=h.business_id AND i.id=h.item_id JOIN inventory_stock s ON s.business_id=h.business_id AND s.branch_id=h.branch_id AND s.item_id=h.item_id JOIN catalogues c ON c.business_id=r.business_id AND c.id=r.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN catalogue_entries e ON e.business_id=i.business_id AND e.catalogue_id=i.catalogue_id AND e.id=i.entry_id LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id ";
const gate="CASE WHEN r.kind<>'product' OR r.state<>'confirmed' OR r.destination_kind<>'store' OR r.destination_id<>r.catalogue_id THEN 0 WHEN h.state<>'held' OR h.expires_at<=unixepoch() OR s.schedule<>'null' THEN 0 WHEN c.status<>'published' OR c.public_version<>r.publication_version OR i.catalogue_id<>r.catalogue_id THEN 0 WHEN i.entry_id<>json_extract(r.payload,'$.entry_id') OR i.variant_key<>'' OR i.variant_options<>'{}' OR json_type(r.payload,'$.variant_sku')<>'null' OR json_extract(r.payload,'$.options')<>'{}' OR h.quantity<>json_extract(r.payload,'$.quantity') THEN 0 WHEN e.kind<>'product' OR COALESCE(json_array_length(d.details,'$.variants'),0)<>0 OR json_extract(d.details,'$.production') IS NOT NULL THEN 0 WHEN s.on_hand<COALESCE((SELECT SUM(z.quantity) FROM inventory_reservations z WHERE z.business_id=s.business_id AND z.branch_id=s.branch_id AND z.item_id=s.item_id AND z.state='held' AND z.expires_at>unixepoch()),0) THEN 0 WHEN EXISTS(SELECT 1 FROM industry_quantity_rules q WHERE q.business_id=r.business_id AND q.catalogue_id=r.catalogue_id AND q.entry_id=i.entry_id AND (h.quantity<q.minimum OR h.quantity%q.multiple<>0)) THEN 0 WHEN EXISTS(SELECT 1 FROM pcom_storefronts p WHERE p.business_id=r.business_id AND p.catalogue_id=r.catalogue_id) THEN 0 WHEN EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=r.business_id AND (p.requests=0 OR p.orders=0 OR p.publication=0)) THEN 0 WHEN NOT EXISTS(SELECT 1 FROM order_settings x WHERE x.business_id=r.business_id AND x.catalogue_id=r.catalogue_id AND x.enabled=1) THEN 0 WHEN NOT EXISTS(SELECT 1 FROM platform_controls p WHERE p.id=1 AND p.orders_paused=0) THEN 0 WHEN NOT ("+requestGate('r.business_id')+") THEN 0 ELSE 1 END=1";
const witness="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
async function current(db,id,secret){
 const r=await db.prepare("SELECT r.id,r.business_id,r.revision,r.state,r.kind,r.request_hash,a.request_revision,a.estimate,a.order_id FROM commercial_requests r LEFT JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id WHERE r.id=? AND r.request_hash=? AND "+GUARD).bind(id,secret).first();need(r,'not_found');return r;
}
async function priced(db,id,secret,rev){
 const r=await db.prepare("SELECT r.business_id,r.revision,r.payload,r.hold_id,r.publication_version,v.snapshot,h.expires_at,h.quantity,i.entry_id"+joins+"WHERE r.id=? AND r.request_hash=? AND r.revision=? AND "+GUARD+" AND "+gate).bind(id,secret,rev).first();need(r);
 const p=JSON.parse(r.payload),doc=estimatePublishedBasket(JSON.parse(r.snapshot),{version:r.publication_version,lines:[{entry_id:p.entry_id,variant_sku:null,quantity:p.quantity}]});
 need(doc.lines.length===1&&doc.lines[0].quantity===r.quantity&&doc.lines[0].entry_id===r.entry_id);
 return {...r,doc:JSON.stringify(doc)};
}
export async function reservationConsent(db,id,token,d=null){
 requireId(id);const key=tracking(token),old=await current(db,id,key);need(old.kind==='product');
 if(old.order_id)return {status:'converted',order_id:old.order_id,estimate:JSON.parse(old.estimate)};
 if(old.request_revision!==null&&old.request_revision!==old.revision){need(!d,'consent_stale');return {status:'revoked',request_revision:old.revision,hold_released:false};}
 const p=await priced(db,id,key,old.revision),est=JSON.parse(p.doc),total=est.totals[0];
 if(d){
 need(Number.isSafeInteger(d.expected_revision)&&d.expected_revision===old.revision&&d.amount_minor===total.amount_minor&&d.currency===total.currency,'price_changed');
 const r=await atomic(db,[
 db.prepare("INSERT INTO reservation_conversions SELECT r.business_id,r.id,r.revision,?,NULL,unixepoch()"+joins+"WHERE r.id=? AND r.request_hash=? AND r.revision=? AND r.payload=? AND v.snapshot=? AND "+GUARD+" AND "+gate+" ON CONFLICT(request_id) DO NOTHING").bind(p.doc,id,key,p.revision,p.payload,p.snapshot),
 db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,state,?,unixepoch() FROM commercial_requests WHERE id=? AND changes()=1").bind(JSON.stringify({conversion_authorized:true,total}),id),
 db.prepare("SELECT a.request_revision,a.estimate,a.order_id FROM reservation_conversions a JOIN commercial_requests r ON r.business_id=a.business_id AND r.id=a.request_id WHERE r.id=? AND r.request_hash=? AND "+GUARD).bind(id,key)
 ]);const a=r[2].results[0];need(a&&a.request_revision===p.revision&&a.estimate===p.doc,'consent_stale');if(a.order_id)return {status:'converted',order_id:a.order_id,estimate:est};
 }else if(old.estimate!==null)need(old.estimate===p.doc,'consent_stale');
 return {status:d||old.estimate!==null?'authorized':'preview',request_revision:p.revision,estimate:est,hold_expires_at:p.expires_at,offer_expires_at:null};
}
export async function convertReservation(db,t,b,id,rev){
 requireId(b);requireId(id);need(Number.isSafeInteger(rev)&&rev>=1,'invalid_revision');
 const hash=await hashToken(t),audit=randomId(),order=randomId(),reason='order '+order;
 const before=await db.prepare("SELECT r.request_hash,a.order_id FROM commercial_requests r JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id WHERE r.business_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(b,id,b,hash).first();need(before);
 async function result(){return db.prepare("SELECT o.id,o.state,o.revision FROM reservation_conversions a JOIN commerce_orders o ON o.business_id=a.business_id AND o.id=a.order_id WHERE a.business_id=? AND a.request_id=? AND EXISTS("+AUTH+")").bind(b,id,b,hash).first();}
 if(before.order_id){const row=await result();need(row);return {...row,created:false};}
 let p;
 try{p=await priced(db,id,before.request_hash,rev);}catch(e){const row=await result();if(row)return {...row,created:false};throw e;}
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,m.user_id,'reservation.convert',r.id,unixepoch()"+joins+"JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id JOIN ("+AUTH+") m WHERE r.business_id=? AND r.id=? AND r.revision=? AND r.payload=? AND v.snapshot=? AND a.request_revision=r.revision AND a.estimate=? AND a.order_id IS NULL AND "+gate+" AND NOT EXISTS(SELECT 1 FROM commerce_orders o WHERE o.request_hash=r.request_hash)").bind(audit,b,hash,b,id,rev,p.payload,p.snapshot,p.doc),
 db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) SELECT ?,r.business_id,r.catalogue_id,r.branch_id,r.destination_kind,r.destination_id,r.publication_version,r.request_hash,?,a.estimate,'','submitted',unixepoch(),unixepoch() FROM commercial_requests r JOIN reservation_conversions a ON a.business_id=r.business_id AND a.request_id=r.id WHERE r.business_id=? AND r.id=? AND "+witness).bind(order,sha('conversion:'+id),b,id,audit,b,id),
 db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,id,NULL,'submitted',created_at FROM commerce_orders WHERE id=? AND business_id=?").bind(order,b),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT h.business_id,h.branch_id,h.item_id,a.actor_id,'consume',-h.quantity,s.on_hand-h.quantity,h.id,?,a.created_at FROM commercial_requests r JOIN inventory_reservations h ON h.business_id=r.business_id AND h.id=r.hold_id JOIN inventory_stock s ON s.business_id=h.business_id AND s.branch_id=h.branch_id AND s.item_id=h.item_id JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.id=? AND r.business_id=?").bind(reason,audit,id,b),
 db.prepare("UPDATE inventory_stock SET on_hand=(SELECT ev.on_hand FROM inventory_events ev WHERE ev.business_id=inventory_stock.business_id AND ev.branch_id=inventory_stock.branch_id AND ev.item_id=inventory_stock.item_id AND ev.action='consume' AND ev.reason=?),revision=revision+1 WHERE business_id=? AND "+witness+" AND EXISTS(SELECT 1 FROM inventory_events ev WHERE ev.business_id=inventory_stock.business_id AND ev.branch_id=inventory_stock.branch_id AND ev.item_id=inventory_stock.item_id AND ev.action='consume' AND ev.reason=?)").bind(reason,b,audit,b,id,reason),
 db.prepare("UPDATE inventory_reservations SET state='consumed' WHERE business_id=? AND id=? AND state='held' AND "+witness).bind(b,p.hold_id,audit,b,id),
 db.prepare("INSERT INTO order_allocation_receipts SELECT business_id,?,json_array(json_object('branch_id',branch_id,'item_id',item_id,'quantity',-quantity_delta,'event_seq',seq)),created_at FROM inventory_events WHERE business_id=? AND reservation_id=? AND action='consume' AND reason=? AND "+witness).bind(order,b,p.hold_id,reason,audit,b,id),
 db.prepare("UPDATE reservation_conversions SET order_id=? WHERE business_id=? AND request_id=? AND order_id IS NULL AND "+witness).bind(order,b,id,audit,b,id),
 db.prepare("UPDATE commercial_requests SET state='completed',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(b,id,rev,audit,b,id),
 db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,target_id,actor_id,'completed','{}',created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(audit,b,id),
 db.prepare("UPDATE commerce_orders SET state='accepted',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND "+witness).bind(b,order,audit,b,id),
 db.prepare("INSERT INTO commerce_order_events(business_id,order_id,actor_id,state,created_at) SELECT business_id,?,actor_id,'accepted',created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(order,audit,b,id),
 db.prepare("SELECT o.id,o.state,o.revision FROM reservation_conversions a JOIN commerce_orders o ON o.business_id=a.business_id AND o.id=a.order_id WHERE a.business_id=? AND a.request_id=? AND EXISTS("+AUTH+")").bind(b,id,b,hash)
 ]);const row=r.at(-1).results[0];need(row);return {...row,created:row.id===order};
}
export async function conversionKind(db,id,token,b=null){
 requireId(id);if(b!==null)requireId(b);
 const r=b===null?await current(db,id,tracking(token)):await db.prepare("SELECT kind FROM commercial_requests WHERE business_id=? AND id=? AND EXISTS("+AUTH+")").bind(b,id,b,await hashToken(token)).first();need(r,'not_found');return r.kind;
}
