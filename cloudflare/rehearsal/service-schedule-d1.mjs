// TCDC-68B/C: native Worker/D1 service scheduling for personal-workspace (PCOM) businesses.
// Port of tcdc/pcom_services.py onto the existing migration 0026 tables. No new migration.
// Every mutation is a D1 batch: a witness row in identity_audit is inserted only if ALL
// preconditions hold, and later statements are conditional on that witness, so a stale
// revision, foreign tenant, overlapping interval or changed rule commits nothing.
// Timezone arithmetic cannot run in SQL, so it runs here; the rule revision it used is
// fenced inside the batch (a rule changed meanwhile fails closed).
// Validated 32-hex IDs and safe integers only are inlined into predicate SQL.
import {AUTH,GUARD,atomic,hashToken,randomId,requireId} from './commercial-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';

export const MODES=['appointment','walk_in','hybrid','mobile'];
const ID=/^[a-f0-9]{32}$/;
const int=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
function need(ok,code){if(!ok)throw Error(code);}
const lit=id=>{need(typeof id==='string'&&ID.test(id),'invalid_reference');return "'"+id+"'";};
const num=n=>{need(Number.isSafeInteger(n),'invalid_request');return String(n);};
const witness="EXISTS(SELECT 1 FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=?)";

// ---- pure scheduling logic (unit-testable) -------------------------------------------
const formatters=new Map();
export function zone(v){
  need(typeof v==='string'&&v.length<=100&&/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(v)&&!v.includes('..'),'invalid_timezone');
  try{formatterFor(v);}catch{throw Error('invalid_timezone');}
  return v;
}
function formatterFor(tz){
  let f=formatters.get(tz);
  if(!f){f=new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});formatters.set(tz,f);}
  return f;
}
// Local calendar parts and UTC offset (seconds) for a minute-aligned epoch second.
export function localParts(tz,t){
  const p=Object.fromEntries(formatterFor(tz).formatToParts(new Date(t*1000)).map(x=>[x.type,x.value]));
  const y=+p.year,mo=+p.month,d=+p.day,h=+p.hour,mi=+p.minute;
  const localAsUtc=Date.UTC(y,mo-1,d,h,mi)/1000;
  return {date:p.year+'-'+p.month+'-'+p.day,minute:h*60+mi,day:(new Date(Date.UTC(y,mo-1,d)).getUTCDay()+6)%7,offset:localAsUtc-t};
}
export function closedDates(v){
  need(Array.isArray(v)&&v.length<=100,'invalid_closed_dates');
  const out=new Set();
  for(const x of v){
    need(typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x),'invalid_closed_dates');
    const d=new Date(x+'T00:00:00Z');need(!Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===x,'invalid_closed_dates');
    out.add(x);
  }
  return [...out].sort();
}
export function normalizeWindows(w){
  need(Array.isArray(w)&&w.length<=56,'invalid_service_rule');
  const clean=w.map(x=>{
    need(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')==='day,end_minute,start_minute','invalid_service_rule');
    need(int(x.day,0,6)&&int(x.start_minute,0,1439)&&int(x.end_minute,x.start_minute+1,1440),'invalid_service_rule');
    return {day:x.day,start_minute:x.start_minute,end_minute:x.end_minute};
  }).sort((a,b)=>a.day-b.day||a.start_minute-b.start_minute);
  for(let i=1;i<clean.length;i++)need(clean[i-1].day!==clean[i].day||clean[i-1].end_minute<=clean[i].start_minute,'invalid_service_rule');
  return clean;
}
// Padded occupied interval [lo,hi). Every occupied minute must be inside an open local
// window on a non-closed local date. Offset transitions and ambiguous local times (within
// 2h of the interval, conservatively wider than the exact fold) are rejected, never guessed.
export function occupiedInterval(rule,start,end,walk=false){
  need(int(start,1,4102444800)&&int(end,1,4102444800),'invalid_request');
  const modes=walk?['walk_in','hybrid']:['appointment','hybrid'];
  if(!modes.includes(rule.mode))throw Error('service_mode_restricted');
  if(!(start%60===0&&end-start===rule.duration*60))throw Error('service_duration_restricted');
  const lo=start-rule.buffer_before*60,hi=end+rule.buffer_after*60;
  const windows=typeof rule.windows==='string'?JSON.parse(rule.windows):rule.windows;
  const closed=new Set(typeof rule.closed_dates==='string'?JSON.parse(rule.closed_dates):rule.closed_dates);
  const base=localParts(rule.timezone,lo).offset;
  if(localParts(rule.timezone,lo-7200).offset!==base||localParts(rule.timezone,hi+7200).offset!==base)throw Error('ambiguous_service_time');
  for(let t=lo;t<hi;t+=60){
    const p=localParts(rule.timezone,t);
    if(p.offset!==base)throw Error('ambiguous_service_time');
    if(closed.has(p.date)||!windows.some(w=>w.day===p.day&&w.start_minute<=p.minute&&p.minute<w.end_minute))throw Error('outside_service_window');
  }
  return {lo,hi};
}
const view=r=>r?{business_id:r.business_id,resource_id:r.resource_id,entry_id:r.entry_id,timezone:r.timezone,mode:r.mode,duration:r.duration,buffer_before:r.buffer_before,buffer_after:r.buffer_after,windows:JSON.parse(r.windows),closed_dates:JSON.parse(r.closed_dates),revision:r.revision}:{configured:false,revision:0};

// ---- SQL predicates -------------------------------------------------------------------
// Resource calendar conflict: confirmed/completed requests (padded allocation if present),
// serving walk-ins and the trailing buffer of completed walk-ins. `self` excludes one request.
function conflict(b,r,lo,hi,self=null){
  return "NOT EXISTS(SELECT 1 FROM commercial_requests q LEFT JOIN pcom_service_allocations a ON a.business_id=q.business_id AND a.request_id=q.id WHERE q.business_id="+lit(b)+" AND q.resource_id="+lit(r)+(self?" AND q.id<>"+lit(self):"")+" AND q.state IN ('confirmed','completed') AND COALESCE(a.occupied_from,q.starts_at)<"+num(hi)+" AND COALESCE(a.occupied_until,q.ends_at)>"+num(lo)+")"
   +" AND NOT EXISTS(SELECT 1 FROM pcom_walkins w WHERE w.business_id="+lit(b)+" AND w.resource_id="+lit(r)+" AND ((w.state='serving' AND w.occupied_from<"+num(hi)+") OR (w.state='completed' AND w.occupied_from<"+num(hi)+" AND w.occupied_until>"+num(lo)+")))";
}
// Cross-resource capacity groups are not evaluated for service rules natively: fail closed.
const noSharedCapacity=(b,r)=>"NOT EXISTS(SELECT 1 FROM booking_capacity_members m WHERE m.business_id="+lit(b)+" AND m.resource_id="+lit(r)+") AND NOT EXISTS(SELECT 1 FROM booking_capacity_revisions v WHERE v.business_id="+lit(b)+" AND json_type(v.weights,'$.'||"+lit(r)+") IS NOT NULL)";
const capable=b=>"EXISTS(SELECT 1 FROM pcom_profiles pp WHERE pp.business_id="+lit(b)+" AND pp.appointments=1)";
// Rule exists at the exact revision JS validated against, entry is a service in the CURRENT
// publication of the request's catalogue.
function ruleCurrent(b,r,revision,cat,version){
  return "EXISTS(SELECT 1 FROM pcom_service_rules sr JOIN catalogues c ON c.business_id=sr.business_id AND c.id="+cat+" AND c.status='published' AND c.public_version="+version+" JOIN catalogue_versions cv ON cv.business_id=c.business_id AND cv.catalogue_id=c.id AND cv.version=c.public_version WHERE sr.business_id="+lit(b)+" AND sr.resource_id="+lit(r)+" AND sr.revision="+num(revision)+" AND sr.mode IN ('appointment','hybrid') AND EXISTS(SELECT 1 FROM json_each(cv.snapshot,'$.entries') e WHERE json_extract(e.value,'$.id')=sr.entry_id AND json_extract(e.value,'$.kind')='service'))";
}
export function serviceAllows({business,resource,revision,lo,hi,catalogue,version,self=null}){
  return capable(business)+" AND "+ruleCurrent(business,resource,revision,catalogue,version)+" AND "+noSharedCapacity(business,resource)+" AND "+conflict(business,resource,lo,hi,self);
}
export async function readRule(db,b,r){return db.prepare('SELECT * FROM pcom_service_rules WHERE business_id=? AND resource_id=?').bind(b,r).first();}
const resourceScope="EXISTS(SELECT 1 FROM booking_resources x JOIN pcom_profiles p ON p.business_id=x.business_id WHERE x.business_id=? AND x.id=? AND x.kind='appointment')";

// ---- merchant: service rule ------------------------------------------------------------
export async function serviceRule(db,token,b,r,d=null){
  requireId(b);requireId(r);const h=await hashToken(token);
  if(d===null){
    const res=await atomic(db,[db.prepare("SELECT business_id FROM ("+AUTH+") a JOIN (SELECT ? business_id) z WHERE "+resourceScope).bind(b,h,b,b,r),db.prepare('SELECT * FROM pcom_service_rules WHERE business_id=? AND resource_id=? AND EXISTS('+AUTH+')').bind(b,r,b,h)]);
    need(res[0].results.length===1,'not_found');return view(res[1].results[0]);
  }
  need(d&&Object.keys(d).sort().join(',')==='buffer_after,buffer_before,closed_dates,duration,entry_id,expected_revision,mode,timezone,windows','invalid_service_rule');
  need(typeof d.entry_id==='string'&&ID.test(d.entry_id)&&int(d.expected_revision,0,1e9)&&MODES.includes(d.mode),'invalid_service_rule');
  need(d.mode!=='mobile','service_mode_restricted'); // mobile needs private destination custody, which the Worker does not implement yet (fail closed)
  const tz=zone(d.timezone),windows=normalizeWindows(d.windows),closed=closedDates(d.closed_dates);
  need(int(d.duration,5,480)&&int(d.buffer_before,0,120)&&int(d.buffer_after,0,120),'invalid_service_rule');
  const audit=randomId(),next=d.expected_revision+1;
  const res=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,x.business_id,a.user_id,'pcom.service.configure',x.id,unixepoch() FROM booking_resources x JOIN pcom_profiles p ON p.business_id=x.business_id JOIN ("+AUTH+") a WHERE x.business_id=? AND x.id=? AND x.kind='appointment' AND EXISTS(SELECT 1 FROM catalogue_entries e WHERE e.business_id=x.business_id AND e.catalogue_id=x.catalogue_id AND e.id=? AND e.kind='service') AND ((?=0 AND NOT EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=x.business_id AND s.resource_id=x.id)) OR EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=x.business_id AND s.resource_id=x.id AND s.revision=? AND s.entry_id=?))")
      .bind(audit,b,h,b,r,d.entry_id,d.expected_revision,d.expected_revision,d.entry_id),
    db.prepare("INSERT INTO pcom_service_rules SELECT a.business_id,a.target_id,?,?,?,?,?,?,?,?,? FROM identity_audit a WHERE a.id=? AND a.business_id=? AND a.target_id=? ON CONFLICT(business_id,resource_id) DO UPDATE SET timezone=excluded.timezone,mode=excluded.mode,duration=excluded.duration,buffer_before=excluded.buffer_before,buffer_after=excluded.buffer_after,windows=excluded.windows,closed_dates=excluded.closed_dates,revision=excluded.revision WHERE pcom_service_rules.revision=? AND pcom_service_rules.entry_id=excluded.entry_id")
      .bind(d.entry_id,tz,d.mode,d.duration,d.buffer_before,d.buffer_after,JSON.stringify(windows),JSON.stringify(closed),next,audit,b,r,d.expected_revision),
    db.prepare("SELECT * FROM pcom_service_rules WHERE business_id=? AND resource_id=? AND revision=? AND "+witness).bind(b,r,next,audit,b,r)
  ]);
  need(res[2].results.length===1,'service_rule_unavailable_or_stale');return view(res[2].results[0]);
}

// ---- merchant: private walk-in queue ----------------------------------------------------
const queueList=(db,b,r)=>db.prepare("SELECT id,seq,state,revision,created_at,starts_at,ends_at FROM pcom_walkins WHERE business_id=? AND resource_id=? ORDER BY CASE WHEN state IN ('waiting','serving') THEN 0 ELSE 1 END,seq DESC LIMIT 150").bind(b,r);
export async function serviceQueue(db,token,b,r,d=null){
  requireId(b);requireId(r);const h=await hashToken(token);
  const rule=await readRule(db,b,r);
  const scope=await atomic(db,[db.prepare(AUTH).bind(b,h),db.prepare("SELECT 1 x WHERE "+resourceScope+" AND EXISTS("+AUTH+")").bind(b,r,b,h)]);
  need(scope[0].results.length===1&&scope[1].results.length===1,'not_found');
  need(rule,'service_rule_required');
  const list=async()=>({items:(await queueList(db,b,r).all()).results,mode:rule.mode});
  if(d===null)return list();
  need(d&&typeof d.action==='string','invalid_walkin_action');
  const audit=randomId(),gate=capable(b)+" AND "+requestGate(lit(b));
  if(d.action==='enqueue'){
    need(Object.keys(d).join(',')==='action','invalid_walkin_action');need(['walk_in','hybrid'].includes(rule.mode),'service_mode_restricted');
    const id=randomId();
    const res=await atomic(db,[
      db.prepare("INSERT INTO identity_audit SELECT ?,x.business_id,a.user_id,'pcom.walkin.enqueue',?,unixepoch() FROM booking_resources x JOIN ("+AUTH+") a WHERE x.business_id=? AND x.id=? AND x.kind='appointment' AND EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=x.business_id AND s.resource_id=x.id AND s.revision=? AND s.mode IN ('walk_in','hybrid')) AND "+gate+" AND (SELECT COUNT(*) FROM pcom_walkins w WHERE w.business_id=x.business_id AND w.resource_id=x.id AND w.state='waiting')<100").bind(audit,id,b,h,b,r,rule.revision),
      db.prepare("INSERT INTO pcom_walkins(id,business_id,resource_id,state,created_at) SELECT ?,?,?,'waiting',unixepoch() WHERE "+witness).bind(id,b,r,audit,b,id),
      db.prepare("SELECT id FROM pcom_walkins WHERE id=? AND "+witness).bind(id,audit,b,id)
    ]);
    need(res[2].results.length===1,'walkin_unavailable_or_stale');return list();
  }
  need(['start','complete','cancel'].includes(d.action)&&Object.keys(d).sort().join(',')==='action,expected_revision,id'&&typeof d.id==='string'&&ID.test(d.id)&&int(d.expected_revision,1,1e9),'invalid_walkin_action');
  const q=await db.prepare('SELECT * FROM pcom_walkins WHERE business_id=? AND resource_id=? AND id=?').bind(b,r,d.id).first();
  need(q,'not_found');
  const base="FROM pcom_walkins w JOIN ("+AUTH+") a WHERE w.business_id=? AND w.resource_id=? AND w.id=? AND w.revision=?";
  let admit,update,args;
  if(d.action==='start'){
    need(q.state==='waiting','walkin_transition_not_allowed');
    const start=Math.floor(Date.now()/1000/60)*60,end=start+rule.duration*60,{lo,hi}=occupiedInterval(rule,start,end,true);
    admit="INSERT INTO identity_audit SELECT ?,w.business_id,a.user_id,'pcom.walkin.start',w.id,unixepoch() "+base+" AND w.state='waiting' AND w.seq=(SELECT MIN(z.seq) FROM pcom_walkins z WHERE z.business_id=w.business_id AND z.resource_id=w.resource_id AND z.state='waiting') AND EXISTS(SELECT 1 FROM pcom_service_rules s WHERE s.business_id=w.business_id AND s.resource_id=w.resource_id AND s.revision="+num(rule.revision)+" AND s.mode IN ('walk_in','hybrid')) AND "+gate+" AND "+noSharedCapacity(b,r)+" AND "+conflict(b,r,lo,hi);
    update="UPDATE pcom_walkins SET state='serving',revision=revision+1,starts_at="+num(start)+",ends_at="+num(end)+",occupied_from="+num(lo)+",occupied_until="+num(hi)+" WHERE business_id=? AND id=? AND revision=? AND "+witness;
  }else if(d.action==='complete'){
    need(q.state==='serving','walkin_transition_not_allowed');
    admit="INSERT INTO identity_audit SELECT ?,w.business_id,a.user_id,'pcom.walkin.complete',w.id,unixepoch() "+base+" AND w.state='serving'";
    // Keep the original occupied range; an overrun preserves the trailing buffer.
    update="UPDATE pcom_walkins SET state='completed',revision=revision+1,occupied_until=MAX(occupied_until,unixepoch()+(occupied_until-ends_at)) WHERE business_id=? AND id=? AND revision=? AND "+witness;
  }else{
    need(q.state==='waiting','walkin_transition_not_allowed');
    admit="INSERT INTO identity_audit SELECT ?,w.business_id,a.user_id,'pcom.walkin.cancel',w.id,unixepoch() "+base+" AND w.state='waiting'";
    update="UPDATE pcom_walkins SET state='cancelled',revision=revision+1 WHERE business_id=? AND id=? AND revision=? AND "+witness;
  }
  const res=await atomic(db,[
    db.prepare(admit).bind(audit,b,h,b,r,d.id,d.expected_revision),
    db.prepare(update).bind(b,d.id,d.expected_revision,audit,b,d.id),
    db.prepare("SELECT id FROM pcom_walkins WHERE id=? AND revision=? AND "+witness).bind(d.id,d.expected_revision+1,audit,b,d.id)
  ]);
  need(res[2].results.length===1,'walkin_unavailable_or_stale');return list();
}

// ---- guest + merchant booking lifecycle with immutable allocation snapshots ---------------
// Public view of the current published service for one resource (guest discovery).
export function publicService(rule,snapshot){
  if(!rule)return null;
  const entry=snapshot.entries.find(e=>e.id===rule.entry_id&&e.kind==='service');
  if(!entry)return {available:false};
  return {available:rule.mode!=='walk_in'&&rule.mode!=='mobile',revision:rule.revision,service_id:entry.id,service_name:entry.name,mode:rule.mode,timezone:rule.timezone,windows:JSON.parse(rule.windows),closed_dates:JSON.parse(rule.closed_dates),min_minutes:rule.duration,max_minutes:rule.duration,buffer_before:rule.buffer_before,buffer_after:rule.buffer_after};
}
// Confirm: allocates the padded interval atomically with the state change.
export async function confirmServiceBooking(db,token,b,id,expected){
  requireId(b);requireId(id);need(int(expected,1,1e9),'invalid_revision');
  const h=await hashToken(token);
  const r=await db.prepare("SELECT r.* FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(b,id,b,h).first();
  need(r&&r.kind==='appointment','booking_unavailable_or_stale');
  const rule=await readRule(db,b,r.resource_id);need(rule,'booking_unavailable_or_stale');
  const {lo,hi}=occupiedInterval(rule,r.starts_at,r.ends_at);
  const audit=randomId();
  const allows=serviceAllows({business:b,resource:r.resource_id,revision:rule.revision,lo,hi,catalogue:'r.catalogue_id',version:'r.publication_version'});
  const res=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,'request.confirm',r.id,unixepoch() FROM commercial_requests r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.revision=? AND r.state='submitted' AND r.kind='appointment' AND r.starts_at>unixepoch() AND json_extract(r.payload,'$.service_rule_revision')="+num(rule.revision)+" AND "+requestGate('r.business_id')+" AND "+GUARD+" AND "+allows).bind(audit,b,h,b,id,expected),
    db.prepare("INSERT INTO pcom_service_allocations SELECT r.business_id,r.id,r.resource_id,"+num(lo)+","+num(hi)+","+num(rule.revision)+" FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND r.revision=? AND "+witness).bind(b,id,expected,audit,b,id),
    db.prepare("UPDATE commercial_requests SET state='confirmed',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(b,id,expected,audit,b,id),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,'confirmed','{}',a.created_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=? AND r.state='confirmed'").bind(audit,b,id),
    db.prepare("SELECT id,state,revision FROM commercial_requests WHERE business_id=? AND id=? AND state='confirmed' AND "+witness).bind(b,id,audit,b,id)
  ]);
  need(res[4].results.length===1,'booking_unavailable_or_stale');return res[4].results[0];
}
// Approve a guest-proposed replacement: old booking cancelled, replacement confirmed with
// its own allocation, immutable old allocation retained, all in one batch.
export async function approveServiceReschedule(db,token,b,id,expected){
  requireId(b);requireId(id);need(int(expected,1,1e9),'invalid_revision');
  const h=await hashToken(token);
  const r=await db.prepare("SELECT r.* FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(b,id,b,h).first();
  need(r&&r.kind==='appointment'&&r.state==='confirmed','reschedule_unavailable_or_stale');
  const ev=await db.prepare("SELECT details FROM commercial_request_events WHERE business_id=? AND request_id=? ORDER BY seq DESC LIMIT 1").bind(b,id).first();
  const p=ev&&JSON.parse(ev.details);
  need(p&&p.reschedule_proposed===true&&p.proposal_revision===r.revision&&typeof p.replacement_key_hash==='string'&&/^[a-f0-9]{64}$/.test(p.replacement_key_hash),'reschedule_unavailable_or_stale');
  const rule=await readRule(db,b,r.resource_id);need(rule,'reschedule_unavailable_or_stale');
  const {lo,hi}=occupiedInterval(rule,p.starts_at,p.ends_at);
  need(p.starts_at>Math.floor(Date.now()/1000)+60&&p.ends_at<=Math.floor(Date.now()/1000)+7776000,'reschedule_unavailable_or_stale');
  const audit=randomId(),replacement=randomId(),fp=randomId()+randomId();
  const allows=serviceAllows({business:b,resource:r.resource_id,revision:rule.revision,lo,hi,catalogue:'r.catalogue_id',version:'r.publication_version',self:id});
  const res=await atomic(db,[
    db.prepare("INSERT INTO identity_audit SELECT ?,r.business_id,a.user_id,'request.reschedule',r.id,unixepoch() FROM commercial_requests r JOIN ("+AUTH+") a WHERE r.business_id=? AND r.id=? AND r.revision=? AND r.state='confirmed' AND r.kind='appointment' AND json_extract(r.payload,'$.service_rule_revision')="+num(rule.revision)+" AND NOT EXISTS(SELECT 1 FROM commercial_requests q WHERE q.request_hash=?) AND NOT EXISTS(SELECT 1 FROM booking_attendance_outcomes ao WHERE ao.business_id=r.business_id AND ao.request_id=r.id) AND NOT EXISTS(SELECT 1 FROM mobile_service_destinations m WHERE m.business_id=r.business_id AND m.request_id=r.id) AND "+requestGate('r.business_id')+" AND "+GUARD+" AND "+allows).bind(audit,b,h,b,id,expected,p.replacement_key_hash),
    db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) SELECT ?,r.business_id,r.catalogue_id,r.branch_id,r.kind,r.destination_kind,r.destination_id,r.publication_version,?,?,r.payload,'submitted',a.created_at,a.created_at,r.resource_id,"+num(p.starts_at)+","+num(p.ends_at)+" FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.target_id=r.id WHERE a.id=? AND r.business_id=? AND r.id=?").bind(replacement,p.replacement_key_hash,fp,audit,b,id),
    db.prepare("UPDATE commercial_requests SET state='cancelled',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND revision=? AND "+witness).bind(b,id,expected,audit,b,id),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,target_id,actor_id,'cancelled',json_object('rescheduled_to',?),created_at FROM identity_audit WHERE id=? AND business_id=? AND target_id=?").bind(replacement,audit,b,id),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT business_id,id,NULL,'submitted',json_object('rescheduled_from',?),created_at FROM commercial_requests WHERE business_id=? AND id=?").bind(id,b,replacement),
    db.prepare("INSERT INTO pcom_service_allocations SELECT r.business_id,r.id,r.resource_id,"+num(lo)+","+num(hi)+","+num(rule.revision)+" FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND "+witness.replace('a.target_id=?','a.target_id='+lit(id))).bind(b,replacement,audit,b),
    db.prepare("UPDATE commercial_requests SET state='confirmed',revision=revision+1,updated_at=unixepoch() WHERE business_id=? AND id=? AND EXISTS(SELECT 1 FROM pcom_service_allocations z WHERE z.business_id=commercial_requests.business_id AND z.request_id=commercial_requests.id)").bind(b,replacement),
    db.prepare("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) SELECT r.business_id,r.id,a.actor_id,'confirmed','{}',a.created_at FROM commercial_requests r JOIN identity_audit a ON a.business_id=r.business_id AND a.id=? WHERE r.business_id=? AND r.id=? AND r.state='confirmed'").bind(audit,b,replacement),
    db.prepare("SELECT id,state,revision FROM commercial_requests WHERE business_id=? AND id=? AND state='confirmed'").bind(b,replacement)
  ]);
  need(res[8].results.length===1,'reschedule_unavailable_or_stale');return res[8].results[0];
}
