// Store-context generic bookings and base-product reservations. All mutations
// are conditional on the current published version and scoped authority.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {need,label} from './onboarding-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {blockedEntries} from './order-submit-d1.mjs';
import {serviceAllows,occupiedInterval,publicService} from './service-schedule-d1.mjs';
const bookings=['appointment','table','room'],int=(n,l,h)=>Number.isSafeInteger(n)&&n>=l&&n<=h;
const sha=x=>createHash('sha256').update(x).digest('hex');
function dump(v){if(Array.isArray(v))return '['+v.map(dump).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>dump(k)+':'+dump(v[k])).join(',')+'}';return JSON.stringify(v).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));}
function exact(d,keys){need(d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===keys,'invalid_request');}
const generic=b=>"NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id="+b+") AND NOT EXISTS(SELECT 1 FROM industry_booking_rules p WHERE p.business_id="+b+") AND NOT EXISTS(SELECT 1 FROM pcom_service_rules p WHERE p.business_id="+b+") AND NOT EXISTS(SELECT 1 FROM pcom_service_allocations p WHERE p.business_id="+b+") AND NOT EXISTS(SELECT 1 FROM pcom_walkins p WHERE p.business_id="+b+")";
const cap=b=>"NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id="+b+" AND (p.requests=0 OR p.publication=0))";
const publication="c.status='published' AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p.publication=0)";
const mode=(b,k,kind)=>"EXISTS(SELECT 1 FROM request_modes m WHERE m.business_id="+b+" AND m.catalogue_id="+k+" AND m.kind="+kind+" AND m.enabled=1)";
export async function discoverStoreRequests(db,k){
 requireId(k);
 const source=" FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND "+publication+" AND "+GUARD;
 const r=await atomic(db,[
 db.prepare("SELECT c.business_id,c.public_version,v.snapshot,("+requestGate('c.business_id')+") allowed,("+generic('c.business_id')+") generic,("+cap('c.business_id')+") capability,(EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p.appointments=1) AND EXISTS(SELECT 1 FROM pcom_service_rules z WHERE z.business_id=c.business_id AND z.mode IN ('appointment','hybrid'))) service_ok"+source).bind(k),
 db.prepare("SELECT br.id,br.name FROM branches br JOIN catalogues c ON c.business_id=br.business_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND "+publication+" AND "+GUARD+" ORDER BY br.name,br.id LIMIT 100").bind(k),
 db.prepare("SELECT m.kind FROM request_modes m JOIN catalogues c ON c.business_id=m.business_id AND c.id=m.catalogue_id WHERE c.id=? AND m.enabled=1 AND "+publication+" AND "+GUARD).bind(k),
 db.prepare("SELECT r.id,r.branch_id,r.kind,r.label,(SELECT MIN(CAST(COALESCE(v.capacity,g.capacity)/COALESCE(json_extract(v.weights,'$.'||r.id),1) AS INTEGER)) FROM booking_capacity_groups g LEFT JOIN booking_capacity_revisions v ON v.business_id=g.business_id AND v.group_id=g.id AND v.revision=(SELECT MAX(z.revision) FROM booking_capacity_revisions z WHERE z.business_id=g.business_id AND z.group_id=g.id) WHERE g.business_id=r.business_id AND CASE WHEN v.revision IS NULL THEN EXISTS(SELECT 1 FROM booking_capacity_members m WHERE m.business_id=g.business_id AND m.group_id=g.id AND m.resource_id=r.id) ELSE json_type(v.weights,'$.'||r.id) IS NOT NULL END) max_capacity_units FROM booking_resources r JOIN catalogues c ON c.business_id=r.business_id AND c.id=r.catalogue_id WHERE c.id=? AND "+publication+" AND "+GUARD+" ORDER BY r.label,r.id LIMIT 100").bind(k),
 db.prepare("SELECT q.entry_id,q.minimum,q.multiple FROM industry_quantity_rules q JOIN catalogues c ON c.business_id=q.business_id AND c.id=q.catalogue_id WHERE c.id=? AND "+publication+" AND "+GUARD).bind(k),
 db.prepare("SELECT z.* FROM pcom_service_rules z JOIN catalogues c ON c.business_id=z.business_id JOIN booking_resources r ON r.business_id=z.business_id AND r.id=z.resource_id AND r.catalogue_id=c.id WHERE c.id=? AND "+publication+" AND "+GUARD+" LIMIT 100").bind(k)
 ]);
 const a=r[0].results[0];need(a);const s=JSON.parse(a.snapshot),rules=Object.fromEntries(r[4].results.map(x=>[x.entry_id,{minimum:x.minimum,multiple:x.multiple}]));
 const entries=s.entries.filter(e=>e.kind==='product'&&!e.details?.production&&!e.details?.variants?.length).map(e=>({id:e.id,name:e.name,kind:e.kind,variants:[],quantity_rule:rules[e.id]??{minimum:1,multiple:1}}));
 const modes=a.allowed?r[2].results.map(x=>x.kind).filter(x=>bookings.includes(x)?(a.generic||(x==='appointment'&&!!a.service_ok)):!!a.capability&&entries.length>0):[];
 const svcRules=new Map(r[5].results.map(z=>[z.resource_id,z]));
 const resources=r[3].results.filter(x=>modes.includes(x.kind)).flatMap(x=>{
  const rule=svcRules.get(x.id);
  if(!a.generic){const svc=x.kind==='appointment'&&rule?publicService(rule,s):null;return svc?.available?[{...x,label:svc.service_name,booking_rule:svc,max_capacity_units:1}]:[];}
  return [{...x,max_capacity_units:x.max_capacity_units??1}];
 });
 return {version:a.public_version,modes,branches:r[1].results,entries,resources};
}
export async function bookingResources(db,t,b,d=null){
 requireId(b);const h=await hashToken(t);
 if(d===null){const r=await atomic(db,[db.prepare(AUTH).bind(b,h),db.prepare("SELECT * FROM booking_resources WHERE business_id=? AND EXISTS("+AUTH+") ORDER BY label,id LIMIT 100").bind(b,b,h)]);need(r[0].results.length===1);return {items:r[1].results};}
 requireId(d.catalogue_id);requireId(d.branch_id);need(bookings.includes(d.kind),'invalid_resource');const name=label(d.label),id=randomId(),a=randomId();
 const r=await atomic(db,[
 db.prepare("INSERT INTO booking_resources SELECT ?,c.business_id,c.id,br.id,?,? FROM catalogues c JOIN branches br ON br.business_id=c.business_id WHERE c.business_id=? AND c.id=? AND br.id=? AND c.status<>'archived' AND ("+generic('c.business_id')+(d.kind==='appointment'?" OR EXISTS(SELECT 1 FROM pcom_profiles pp WHERE pp.business_id=c.business_id AND pp.appointments=1)":"")+") AND EXISTS("+AUTH+") AND (SELECT COUNT(*) FROM booking_resources WHERE business_id=c.business_id)<100 ON CONFLICT DO NOTHING RETURNING *").bind(id,d.kind,name,b,d.catalogue_id,d.branch_id,b,h),
 db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,'requests.resource',r.id,unixepoch() FROM booking_resources r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=?").bind(a,b,h,b,id)
 ]);need(r[0].results.length===1,'request_unavailable_or_stale');return r[0].results[0];
}
export async function submitBookingOrReservation(db,k,d,ip){
 requireId(k);requireId(d.branch_id);need(int(d.version,1,1e9)&&typeof d.request_token==='string'&&/^[a-f0-9]{64}$/.test(d.request_token),'invalid_request');
 const booking=bookings.includes(d.kind),x=d.details;need(booking||d.kind==='product','invalid_request');
 if(booking){need(x&&['ends_at,resource_id,starts_at','capacity_units,ends_at,resource_id,starts_at'].includes(Object.keys(x).sort().join(',')),'invalid_request');requireId(x.resource_id);need(int(x.starts_at,1,4102444800)&&int(x.ends_at,x.starts_at+60,x.starts_at+604800)&&int(x.capacity_units??1,1,20),'invalid_request');}
 else{exact(x,'entry_id,quantity,variant_sku');requireId(x.entry_id);need(x.variant_sku===null&&int(x.quantity,1,100),'invalid_request');}
 const {request_token,...input}=d,key=sha(request_token),fp=sha(dump(['store',k,input])),id=randomId();
 await limitRequests(db,'commercial-request:'+trustedOrigin(ip),30);
 async function replay(){const r=await db.prepare("SELECT id,payload_hash FROM commercial_requests WHERE request_hash=? AND "+GUARD).bind(key).first();if(!r)return null;need(r.payload_hash===fp,'idempotency_conflict');return {id:r.id,created:false};}
 const old=await replay();if(old)return old;
 const pub=await db.prepare("SELECT c.business_id,v.snapshot,c.public_version FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND "+publication+" AND "+GUARD).bind(k).first();need(pub&&pub.public_version===d.version,'publication_changed');
 let payload,extra,params;
 if(booking){
  const resource=await db.prepare("SELECT label FROM booking_resources WHERE business_id=? AND catalogue_id=? AND branch_id=? AND id=? AND kind=?").bind(pub.business_id,k,d.branch_id,x.resource_id,d.kind).first();need(resource);
  const rule=await db.prepare("SELECT * FROM pcom_service_rules WHERE business_id=? AND resource_id=?").bind(pub.business_id,x.resource_id).first();
  const own=" AND EXISTS(SELECT 1 FROM booking_resources r WHERE r.business_id=c.business_id AND r.catalogue_id=c.id AND r.branch_id=br.id AND r.id=? AND r.kind=? AND r.label=?) AND ?>=unixepoch()+60 AND ?<=unixepoch()+7776000";
  if(rule){
   // Personal-workspace service: the rule, published service, window, duration and
   // calendar are all validated; the interval is allocated again at merchant confirmation.
   need(d.kind==='appointment'&&x.capacity_units===undefined,'invalid_request');
   const svc=publicService(rule,JSON.parse(pub.snapshot));need(svc?.available,'service_unavailable');
   const {lo,hi}=occupiedInterval(rule,x.starts_at,x.ends_at);
   payload={label:svc.service_name,service_id:svc.service_id,service_mode:svc.mode,timezone:svc.timezone,service_rule_revision:svc.revision};
   extra=serviceAllows({business:pub.business_id,resource:x.resource_id,revision:rule.revision,lo,hi,catalogue:'c.id',version:'c.public_version'})+own;
  }else{
   payload={label:resource.label,...(x.capacity_units!==undefined?{capacity_units:x.capacity_units}:{})};
   extra=generic('c.business_id')+own;
  }
  params=[x.resource_id,d.kind,resource.label,x.starts_at,x.ends_at];
 }else{
  const e=JSON.parse(pub.snapshot).entries.find(e=>e.id===x.entry_id);need(e?.kind==='product'&&!e.details?.production&&!e.details?.variants?.length,'invalid_request');
  need(e.details?.specifications?.Availability!=='Temporarily unavailable'&&!(await blockedEntries(db,k)).has(e.id),'item_unavailable');
  payload={entry_id:e.id,name:e.name,variant_sku:null,options:{},quantity:x.quantity};
  extra=cap('c.business_id')+" AND NOT EXISTS(SELECT 1 FROM industry_quantity_rules q WHERE q.business_id=c.business_id AND q.catalogue_id=c.id AND q.entry_id=? AND (?<q.minimum OR ?%q.multiple<>0))";params=[e.id,x.quantity,x.quantity];
 }
 await atomic(db,[
 db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) SELECT ?,c.business_id,c.id,br.id,?,'store',c.id,c.public_version,?,?,?,'submitted',unixepoch(),unixepoch(),?,?,? FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN branches br ON br.business_id=c.business_id WHERE c.id=? AND c.business_id=? AND br.id=? AND c.public_version=? AND v.snapshot=? AND "+publication+" AND "+GUARD+" AND "+requestGate('c.business_id')+" AND "+mode('c.business_id','c.id','?')+" AND "+extra+" AND (SELECT COUNT(*) FROM commercial_requests r WHERE r.business_id=c.business_id AND r.state='submitted')<500 ON CONFLICT(request_hash) DO NOTHING").bind(id,d.kind,key,fp,dump(payload),booking?x.resource_id:null,booking?x.starts_at:null,booking?x.ends_at:null,k,pub.business_id,d.branch_id,d.version,pub.snapshot,d.kind,...params),
 db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'submitted','{}',created_at FROM commercial_requests WHERE id=?").bind(id)
 ]);
 const r=await replay();need(r,'request_unavailable_or_stale');return {...r,created:r.id===id};
}
export async function confirmProductReservation(db,t,b,id,expected,ttl){
 requireId(b);requireId(id);need(int(expected,1,1e9)&&int(ttl,60,3600),'invalid_request');
 const h=await hashToken(t),hold=randomId(),a=randomId();
 const links=" FROM commercial_requests r JOIN catalogues c ON c.business_id=r.business_id AND c.id=r.catalogue_id JOIN catalogue_entries e ON e.business_id=r.business_id AND e.catalogue_id=r.catalogue_id AND e.id=json_extract(r.payload,'$.entry_id') LEFT JOIN product_details d ON d.business_id=e.business_id AND d.catalogue_id=e.catalogue_id AND d.entry_id=e.id JOIN inventory_items i ON i.business_id=e.business_id AND i.catalogue_id=e.catalogue_id AND i.entry_id=e.id AND i.variant_key='' AND i.variant_options='{}' JOIN inventory_stock s ON s.business_id=i.business_id AND s.item_id=i.id AND s.branch_id=r.branch_id ";
 const q="json_extract(r.payload,'$.quantity')";
 const check="CASE WHEN r.kind<>'product' OR r.state<>'submitted' OR r.hold_id IS NOT NULL THEN 0 WHEN r.destination_kind<>'store' OR r.destination_id<>r.catalogue_id OR c.public_version<>r.publication_version OR c.status<>'published' THEN 0 WHEN e.kind<>'product' OR COALESCE(json_array_length(d.details,'$.variants'),0)<>0 OR json_extract(d.details,'$.production') IS NOT NULL OR json_type(r.payload,'$.variant_sku')<>'null' OR json_extract(r.payload,'$.options')<>'{}' THEN 0 WHEN typeof("+q+")<>'integer' OR "+q+" NOT BETWEEN 1 AND 100 OR s.schedule<>'null' THEN 0 WHEN EXISTS(SELECT 1 FROM industry_quantity_rules z WHERE z.business_id=r.business_id AND z.catalogue_id=r.catalogue_id AND z.entry_id=e.id AND ("+q+"<z.minimum OR "+q+"%z.multiple<>0)) THEN 0 WHEN EXISTS(SELECT 1 FROM inventory_reservations z WHERE z.business_id=s.business_id AND z.branch_id=s.branch_id AND z.item_id=s.item_id AND z.state='held' AND z.expires_at<=unixepoch()) THEN 0 WHEN "+q+">s.on_hand-COALESCE((SELECT SUM(z.quantity) FROM inventory_reservations z WHERE z.business_id=s.business_id AND z.branch_id=s.branch_id AND z.item_id=s.item_id AND z.state='held' AND z.expires_at>unixepoch()),0) THEN 0 ELSE 1 END=1";
 const r=await atomic(db,[
 db.prepare("INSERT INTO inventory_reservations SELECT ?,r.business_id,r.branch_id,i.id,'commercial:'||r.id,"+q+",'held',unixepoch(),unixepoch()+?"+links+" WHERE r.business_id=? AND r.id=? AND r.revision=? AND EXISTS("+AUTH+") AND "+requestGate('r.business_id')+" AND "+cap('r.business_id')+" AND "+mode('r.business_id','r.catalogue_id',"'product'")+" AND "+check).bind(hold,ttl,b,id,expected,b,h),
 db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE (business_id,branch_id,item_id) IN (SELECT business_id,branch_id,item_id FROM inventory_reservations WHERE id=?)").bind(hold),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.user_id,'reserve',0,s.on_hand,z.id,'commercial reservation',z.created_at FROM inventory_reservations z JOIN inventory_stock s ON s.business_id=z.business_id AND s.branch_id=z.branch_id AND s.item_id=z.item_id JOIN ("+AUTH+") a WHERE z.id=?").bind(b,h,hold),
 db.prepare("UPDATE commercial_requests SET state='confirmed',hold_id=?,revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND EXISTS(SELECT 1 FROM inventory_reservations WHERE id=?) RETURNING id").bind(hold,b,id,expected,hold),
 db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.user_id,r.state,'{}',r.updated_at FROM commercial_requests r JOIN ("+AUTH+") a WHERE r.id=? AND r.hold_id=?").bind(b,h,id,hold)
 ]);need(r[3].results.length===1,'request_unavailable_or_stale');
}
export async function cancelProductReservation(db,t,b,id,expected){
 requireId(b);requireId(id);need(int(expected,1,1e9),'invalid_request');
 const h=await hashToken(t),a=randomId(),w="EXISTS(SELECT 1 FROM identity_audit WHERE id=? AND business_id=? AND target_id=?)";
 const r=await atomic(db,[
 db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,'request.cancel',r.id,unixepoch() FROM commercial_requests r JOIN inventory_reservations z ON z.business_id=r.business_id AND z.id=r.hold_id AND z.branch_id=r.branch_id JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.revision=? AND r.kind='product' AND r.state='confirmed' AND z.state IN ('held','released','expired') AND NOT EXISTS(SELECT 1 FROM reservation_conversions c WHERE c.business_id=r.business_id AND c.request_id=r.id AND c.order_id IS NOT NULL)").bind(a,b,h,b,id,expected),
 db.prepare("INSERT INTO inventory_events(business_id,branch_id,item_id,actor_id,action,quantity_delta,on_hand,reservation_id,reason,created_at) SELECT s.business_id,s.branch_id,s.item_id,a.actor_id,CASE WHEN z.expires_at<=a.created_at THEN 'expire' ELSE 'release' END,0,s.on_hand,z.id,'commercial cancellation',a.created_at FROM commercial_requests r JOIN inventory_reservations z ON z.business_id=r.business_id AND z.id=r.hold_id JOIN inventory_stock s ON s.business_id=z.business_id AND s.branch_id=z.branch_id AND s.item_id=z.item_id JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.id=? AND z.state='held'").bind(a,id),
 db.prepare("UPDATE inventory_stock SET revision=revision+1 WHERE (business_id,branch_id,item_id) IN (SELECT z.business_id,z.branch_id,z.item_id FROM inventory_reservations z JOIN commercial_requests r ON r.hold_id=z.id WHERE r.id=? AND z.state='held') AND "+w).bind(id,a,b,id),
 db.prepare("UPDATE inventory_reservations SET state=CASE WHEN expires_at<=unixepoch() THEN 'expired' ELSE 'released' END WHERE id=(SELECT hold_id FROM commercial_requests WHERE id=?) AND state='held' AND "+w).bind(id,a,b,id),
 db.prepare("UPDATE commercial_requests SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE id=? AND business_id=? AND revision=? AND "+w+" RETURNING id").bind(id,b,expected,a,b,id),
 db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,r.state,'{}',r.updated_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.id=?").bind(a,id)
 ]);need(r[4].results.length===1,'request_unavailable_or_stale');
}
