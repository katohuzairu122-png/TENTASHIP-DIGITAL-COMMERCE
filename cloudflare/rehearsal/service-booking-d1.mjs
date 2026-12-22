// TCDC-CI-04: native, single-resource appointment command core.
// Deliberately NOT registered as an HTTP route. Shared-capacity, mobile,
// walk-in commands, reschedule and release certification remain separate.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
import {serviceInterval} from './service-interval-d1.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const need=(ok,code='service_booking_unavailable_or_stale')=>{if(!ok)throw Error(code);};
const exact=(d,keys)=>d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===keys;
function canonical(v){
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>canonical(k)+':'+canonical(v[k])).join(',')+'}';
 return JSON.stringify(v);
}
const links=" FROM booking_resources br JOIN pcom_service_rules s ON s.business_id=br.business_id AND s.resource_id=br.id JOIN catalogues c ON c.business_id=br.business_id AND c.id=br.catalogue_id JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN pcom_profiles p ON p.business_id=c.business_id ";
const eligible="br.kind='appointment' AND c.status='published' AND p.publication=1 AND p.appointments=1 AND s.mode IN ('appointment','hybrid') AND EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=c.business_id AND e.catalogue_id=c.id AND e.id=s.entry_id AND e.kind='service') AND EXISTS(SELECT 1 FROM request_modes m WHERE m.business_id=c.business_id AND m.catalogue_id=c.id AND m.kind='appointment' AND m.enabled=1) AND NOT EXISTS(SELECT 1 FROM booking_capacity_groups g WHERE g.business_id=c.business_id) AND "+requestGate('c.business_id')+" AND "+GUARD;
// Compare every calendar field and exact publication snapshot in the write
// batch: a stale JavaScript preflight cannot authorize a changed rule.
const sameRule="s.entry_id=? AND s.timezone=? AND s.mode=? AND s.duration=? AND s.buffer_before=? AND s.buffer_after=? AND s.windows=? AND s.closed_dates=? AND s.revision=? AND v.snapshot=?";
const ruleParams=x=>[x.entry_id,x.timezone,x.mode,x.duration,x.buffer_before,x.buffer_after,x.windows,x.closed_dates,x.revision,x.snapshot];
const projection="s.*,c.public_version,v.snapshot,br.label";
function checkPublished(x){
 const snapshot=JSON.parse(x.snapshot);
 need(Array.isArray(snapshot.entries)&&snapshot.entries.some(e=>e.id===x.entry_id&&e.kind==='service'),'service_unavailable');
}
// Padded immutable allocations override legacy booking bounds. A serving
// walk-in blocks later appointments even if its planned interval has passed.
// Completed walk-ins retain their buffer. Adjacent half-open ranges do not
// conflict; cancelled/rejected bookings do not consume capacity.
const noOverlap="NOT EXISTS(SELECT 1 FROM commercial_requests q LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id WHERE q.business_id=c.business_id AND q.resource_id=br.id AND q.state IN ('confirmed','completed') AND (COALESCE(a.occupied_from,q.starts_at) IS NULL OR COALESCE(a.occupied_until,q.ends_at) IS NULL OR COALESCE(a.occupied_until,q.ends_at)<=COALESCE(a.occupied_from,q.starts_at) OR (a.resource_id IS NOT NULL AND a.resource_id<>q.resource_id) OR (COALESCE(a.occupied_from,q.starts_at)<slot.hi AND COALESCE(a.occupied_until,q.ends_at)>slot.lo))) AND NOT EXISTS(SELECT 1 FROM pcom_walkins w WHERE w.business_id=c.business_id AND w.resource_id=br.id AND ((w.state='serving' AND (w.occupied_from IS NULL OR w.occupied_from<slot.hi)) OR (w.state='completed' AND (w.occupied_from IS NULL OR w.occupied_until IS NULL OR w.occupied_until<=w.occupied_from OR (w.occupied_from<slot.hi AND w.occupied_until>slot.lo)))))";
const future="slot.starts>=unixepoch()+60 AND slot.ends<=unixepoch()+7776000";
const slotParams=(interval,start,end)=>[interval.occupied_from,interval.occupied_until,start,end];
const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=? AND a.action='pcom.service.confirm')";
function bookingInput(d){
 need(exact(d,'branch_id,details,kind,request_token,version')&&d.kind==='appointment'&&integer(d.version,1,1e9)&&typeof d.request_token==='string'&&/^[a-f0-9]{64}$/.test(d.request_token),'invalid_request');
 requireId(d.branch_id);const x=d.details;
 need(exact(x,'ends_at,resource_id,service_rule_revision,starts_at')&&integer(x.service_rule_revision,1,2147483647)&&integer(x.starts_at,1,4102444800)&&integer(x.ends_at,x.starts_at+60,4102444800),'invalid_request');
 requireId(x.resource_id);return x;
}
export async function submitServiceBooking(db,k,d,ip){
 requireId(k);const x=bookingInput(d);
 const {request_token,...input}=d,key=sha(request_token),fp=sha(canonical(['service-booking-v1','store',k,input])),id=randomId();
 await limitRequests(db,'commercial-request:'+trustedOrigin(ip),30);
 async function replay(){
  const r=await db.prepare("SELECT id,payload_hash FROM commercial_requests WHERE request_hash=? AND "+GUARD).bind(key).first();
  if(!r)return null;need(r.payload_hash===fp,'idempotency_conflict');return {id:r.id,created:false};
 }
 const old=await replay();if(old)return old;
 const rule=await db.prepare("SELECT "+projection+links+" WHERE c.id=? AND br.id=? AND br.branch_id=? AND c.public_version=? AND s.revision=? AND "+eligible).bind(k,x.resource_id,d.branch_id,d.version,x.service_rule_revision).first();
 need(rule);checkPublished(rule);
 const interval=serviceInterval(rule,x.starts_at,x.ends_at);
 const payload=canonical({label:rule.label,service_rule_revision:rule.revision,service_mode:rule.mode,service_id:rule.entry_id});
 // Same existing request ledger; submitted requests reserve no slot. The
 // insert is rechecked against live state and writes one event for its own ID.
 await atomic(db,[
  db.prepare("WITH slot(lo,hi,starts,ends) AS (VALUES(?,?,?,?)) INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) SELECT ?,c.business_id,c.id,br.branch_id,'appointment','store',c.id,c.public_version,?,?,?,'submitted',unixepoch(),unixepoch(),br.id,slot.starts,slot.ends"+links+" CROSS JOIN slot WHERE c.id=? AND br.id=? AND br.branch_id=? AND c.public_version=? AND br.label=? AND "+sameRule+" AND "+eligible+" AND "+future+" AND "+noOverlap+" AND (SELECT COUNT(*) FROM commercial_requests q WHERE q.business_id=c.business_id AND q.state='submitted')<500 ON CONFLICT(request_hash) DO NOTHING").bind(...slotParams(interval,x.starts_at,x.ends_at),id,key,fp,payload,k,x.resource_id,d.branch_id,d.version,rule.label,...ruleParams(rule)),
  db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'submitted','{}',created_at FROM commercial_requests WHERE id=?").bind(id)
 ]);
 const current=await replay();need(current);return {...current,created:current.id===id};
}
export async function confirmServiceBooking(db,token,b,id,expected){
 requireId(b);requireId(id);need(integer(expected,1,1e9),'invalid_revision');
 const hash=await hashToken(token),audit=randomId();
 const requestLink=" JOIN commercial_requests r ON r.business_id=c.business_id AND r.catalogue_id=c.id AND r.branch_id=br.branch_id AND r.resource_id=br.id ";
 const selected="r.business_id=? AND r.id=? AND r.revision=? AND r.state='submitted' AND r.kind='appointment' AND r.destination_kind='store' AND r.destination_id=c.id AND r.publication_version=c.public_version AND json_extract(r.payload,'$.service_rule_revision')=s.revision AND json_extract(r.payload,'$.service_mode')=s.mode AND json_extract(r.payload,'$.service_id')=s.entry_id AND json_extract(r.payload,'$.capacity_units') IS NULL AND NOT EXISTS(SELECT 1 FROM pcom_service_allocations a WHERE a.business_id=r.business_id AND a.request_id=r.id)";
 const rule=await db.prepare("SELECT "+projection+",r.starts_at,r.ends_at,r.payload"+links+requestLink+" WHERE "+selected+" AND "+eligible+" AND EXISTS("+AUTH+")").bind(b,id,expected,b,hash).first();
 need(rule);checkPublished(rule);
 const interval=serviceInterval(rule,rule.starts_at,rule.ends_at);
 const result=await atomic(db,[
  db.prepare("WITH slot(lo,hi,starts,ends) AS (VALUES(?,?,?,?)) INSERT INTO identity_audit(id,business_id,actor_id,action,target_id,created_at) SELECT ?,r.business_id,a.user_id,'pcom.service.confirm',r.id,unixepoch()"+links+requestLink+" CROSS JOIN slot JOIN ("+AUTH+") a WHERE "+selected+" AND r.starts_at=slot.starts AND r.ends_at=slot.ends AND r.payload=? AND c.public_version=? AND "+sameRule+" AND "+eligible+" AND "+future+" AND "+noOverlap).bind(...slotParams(interval,rule.starts_at,rule.ends_at),audit,b,hash,b,id,expected,rule.payload,rule.public_version,...ruleParams(rule)),
  db.prepare("INSERT INTO pcom_service_allocations(business_id,request_id,resource_id,occupied_from,occupied_until,rule_revision) SELECT r.business_id,r.id,r.resource_id,?,?,? FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND r.revision=? AND "+witness).bind(interval.occupied_from,interval.occupied_until,rule.revision,b,id,expected,audit,b,id),
  db.prepare("UPDATE commercial_requests SET state='confirmed',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(b,id,expected,audit,b,id),
  db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,'confirmed','{}',a.created_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=? AND r.state='confirmed'").bind(audit,b,id),
  db.prepare("SELECT id,state,revision FROM commercial_requests WHERE business_id=? AND id=? AND "+witness).bind(b,id,audit,b,id)
 ]);
 need(result[4].results.length===1);return result[4].results[0];
}


// Public projection only. Never disclose request identities,
// customer records, internal audit data or occupied intervals.
export async function discoverNativeServices(db,k){
 requireId(k);

 const result=await db.prepare(
  "SELECT "+projection+",br.id AS resource_id,br.branch_id"+
  links+" WHERE c.id=? AND "+eligible+
  " ORDER BY br.label,br.id LIMIT 100"
 ).bind(k).all();

 const services=[];

 for(const row of result.results){
  const snapshot=JSON.parse(row.snapshot);
  const entry=snapshot.entries?.find(
   e=>e.id===row.entry_id&&e.kind==='service'
  );

  if(!entry)continue;

  services.push({
   id:row.entry_id,
   name:entry.name,
   resource_id:row.resource_id,
   resource_label:row.label,
   branch_id:row.branch_id,
   version:row.public_version,
   service_rule_revision:row.revision,
   timezone:row.timezone,
   mode:row.mode,
   duration:row.duration,
   buffer_before:row.buffer_before,
   buffer_after:row.buffer_after,
   booking_engine:'native_service'
  });
 }

 return {services};
}

// Availability is advisory, not an allocation or reservation.
// Submission and confirmation independently recheck all gates.
export async function nativeServiceAvailability(db,k,d,ip){
 requireId(k);

 need(exact(d,
  'branch_id,ends_at,resource_id,service_rule_revision,starts_at,version'
 ),'invalid_request');

 requireId(d.branch_id);
 requireId(d.resource_id);

 need(
  integer(d.version,1,1e9)&&
  integer(d.service_rule_revision,1,2147483647)&&
  integer(d.starts_at,1,4102444800)&&
  integer(d.ends_at,d.starts_at+60,4102444800),
  'invalid_request'
 );

 await limitRequests(
  db,'service-availability:'+trustedOrigin(ip),30
 );

 const rule=await db.prepare(
  "SELECT "+projection+links+
  " WHERE c.id=? AND br.id=? AND br.branch_id=?"+
  " AND c.public_version=? AND s.revision=? AND "+eligible
 ).bind(
  k,d.resource_id,d.branch_id,
  d.version,d.service_rule_revision
 ).first();

 need(rule,'service_unavailable');
 checkPublished(rule);

 const unavailable=()=>({
  available:false,
  advisory:true,
  reservation_created:false
 });

 let interval;

 try{
  interval=serviceInterval(rule,d.starts_at,d.ends_at);
 }catch(e){
  if([
   'outside_service_window',
   'ambiguous_service_time',
   'service_mode_restricted'
  ].includes(e.message))return unavailable();
  throw e;
 }

 const row=await db.prepare(
  "WITH slot(lo,hi,starts,ends) AS (VALUES(?,?,?,?))"+
  " SELECT 1 AS available"+links+" CROSS JOIN slot"+
  " WHERE c.id=? AND br.id=? AND br.branch_id=?"+
  " AND c.public_version=? AND "+sameRule+
  " AND "+eligible+" AND "+future+" AND "+noOverlap
 ).bind(
  ...slotParams(interval,d.starts_at,d.ends_at),
  k,d.resource_id,d.branch_id,d.version,
  ...ruleParams(rule)
 ).first();

 return {
  available:!!row,
  advisory:true,
  reservation_created:false
 };
}
