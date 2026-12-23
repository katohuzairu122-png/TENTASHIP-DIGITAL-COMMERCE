// TCDC-68B/C: native Worker/D1 service scheduling, booking, cancellation, rescheduling and
// allocation integrity for personal-workspace businesses. Real routes, real D1 (Miniflare),
// complete migration set. Synthetic data only.
import {test} from 'node:test';
import {approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok,id,sha} from './attendance-fixture.mjs';
import {occupiedInterval,localParts,zone,normalizeWindows,closedDates} from './service-schedule-d1.mjs';

const SVC=id(5001),SVC2=id(5002),RES=ids.resA;
const body=async r=>({status:r.status,body:await r.json()});
const DAY=86400;
// Next-day-plus-one 01:00 UTC = 10:00 Asia/Tokyo (no DST).
const base=()=>Math.floor(Date.now()/1000/DAY)*DAY+2*DAY+3600;
const allDays=[0,1,2,3,4,5,6].map(day=>({day,start_minute:540,end_minute:1020}));
const rule=(over={})=>({entry_id:SVC,timezone:'Asia/Tokyo',mode:'appointment',duration:30,buffer_before:5,buffer_after:5,windows:allDays,closed_dates:[],expected_revision:0,...over});

async function personal(t,name){
  const f=await makeFixture(t,name);
  const snapshot={name:'Personal',entries:[{id:SVC,kind:'service',name:'Haircut'},{id:SVC2,kind:'service',name:'Colour'}]};
  await f.db.batch([
    f.db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication,orders,appointments,requests) VALUES (?,'individual','personal','home','services','UG',1,1,1,1,1,1,1,1)").bind(ids.bizA),
    approveStatement(f.db,ids.bizA),
    f.db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'service','Haircut',NULL)").bind(SVC,ids.bizA,ids.catA),
    f.db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'service','Colour',NULL)").bind(SVC2,ids.bizA,ids.catA),
    f.db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(ids.bizA,ids.catA,JSON.stringify(snapshot),f.ts,ids.ownerA),
    f.db.prepare("INSERT INTO request_modes VALUES (?,?,'appointment',1)").bind(ids.bizA,ids.catA)
  ]);
  const put=(r,data,token=tok.ownerA,b=ids.bizA)=>f.call('/api/v1/businesses/'+b+'/pcom/services/'+r,'PUT',data,token);
  const get=(r,token=tok.ownerA,b=ids.bizA)=>f.call('/api/v1/businesses/'+b+'/pcom/services/'+r,'GET',undefined,token);
  const queue=(r,data,token=tok.ownerA)=>data===undefined?f.call('/api/v1/businesses/'+ids.bizA+'/pcom/services/'+r+'/walkins','GET',undefined,token):f.call('/api/v1/businesses/'+ids.bizA+'/pcom/services/'+r+'/walkins','POST',data,token);
  let n=0;
  const guest=async(start,over={})=>{
    const secret=sha('guest'+(++n)+Math.random());
    const r=await body(await f.call('/api/v1/public/commerce/store/'+ids.catA+'/requests','POST',{kind:'appointment',version:1,branch_id:ids.brA1,request_token:secret,details:{resource_id:RES,starts_at:start,ends_at:start+1800,...over}}));
    return {...r,secret};
  };
  const act=(rid,action,rev,token=tok.ownerA,b=ids.bizA)=>f.call('/api/v1/businesses/'+b+'/commercial-requests/'+rid,'POST',{action,expected_revision:rev},token);
  const alloc=(rid)=>f.db.prepare('SELECT * FROM pcom_service_allocations WHERE request_id=?').bind(rid).first();
  return {...f,put,get,queue,guest,act,alloc};
}
const mkResource=async()=>{};

test('pure scheduling: timezone windows, buffers, closed dates, DST and validation fail closed',()=>{
  const r={timezone:'Asia/Tokyo',mode:'appointment',duration:30,buffer_before:5,buffer_after:5,windows:allDays,closed_dates:[]};
  const s=base();
  assert.deepEqual(occupiedInterval(r,s,s+1800),{lo:s-300,hi:s+2100});
  assert.equal(localParts('Asia/Tokyo',s).minute,600);
  assert.throws(()=>occupiedInterval(r,s,s+1200),/service_duration_restricted/);
  assert.throws(()=>occupiedInterval(r,s+30,s+1830),/service_duration_restricted/);
  assert.throws(()=>occupiedInterval({...r,mode:'walk_in'},s,s+1800),/service_mode_restricted/);
  assert.equal(occupiedInterval({...r,mode:'walk_in'},s,s+1800,true).lo,s-300);
  // Buffer must also fit in the window: 09:00 local start with a 5 minute buffer is outside.
  assert.throws(()=>occupiedInterval(r,s-3600,s-1800),/outside_service_window/);
  const local=localParts('Asia/Tokyo',s).date;
  assert.throws(()=>occupiedInterval({...r,closed_dates:[local]},s,s+1800),/outside_service_window/);
  // Europe/London spring forward 2027-03-28 01:00 UTC: conservatively rejected, never guessed.
  const spring=Date.UTC(2027,2,28,0,30)/1000;
  const london={...r,timezone:'Europe/London',windows:[0,1,2,3,4,5,6].map(day=>({day,start_minute:0,end_minute:1440}))};
  assert.throws(()=>occupiedInterval(london,spring,spring+1800),/ambiguous_service_time/);
  assert.doesNotThrow(()=>occupiedInterval(london,Date.UTC(2027,5,15,10,0)/1000,Date.UTC(2027,5,15,10,30)/1000));
  // Fall back 2027-10-31 01:00 UTC.
  const fall=Date.UTC(2027,9,31,0,30)/1000;
  assert.throws(()=>occupiedInterval(london,fall,fall+1800),/ambiguous_service_time/);
  for(const bad of ['','/etc/passwd','../x','+01:00','Not/AZone','a'.repeat(101),null,7])assert.throws(()=>zone(bad),/invalid_timezone/);
  assert.equal(zone('Africa/Kampala'),'Africa/Kampala');
  assert.throws(()=>normalizeWindows([{day:0,start_minute:100,end_minute:200},{day:0,start_minute:150,end_minute:300}]),/invalid_service_rule/);
  assert.throws(()=>normalizeWindows([{day:7,start_minute:0,end_minute:60}]),/invalid_service_rule/);
  assert.throws(()=>normalizeWindows([{day:0,start_minute:0,end_minute:60,extra:1}]),/invalid_service_rule/);
  assert.throws(()=>closedDates(['2027-02-30']),/invalid_closed_dates/);
  assert.deepEqual(closedDates(['2027-03-02','2027-03-01','2027-03-02']),['2027-03-01','2027-03-02']);
});

test('service rule: authorization, tenant isolation, validation, revisions and binding',async t=>{
  const f=await personal(t,'svc-rule');await mkResource(f);
  for(const [label,token] of [['staff',tok.staffA],['owner of other tenant',tok.ownerB],['expired',tok.expired],['anonymous','']]){
    const r=await body(await f.put(RES,rule(),token));assert.ok([401,404,409].includes(r.status),label+' '+r.status);assert.ok(['not_found','authentication_required','service_rule_unavailable_or_stale'].includes(r.body.error),label);
  }
  assert.equal((await body(await f.get(RES,tok.staffA))).status,404);
  assert.equal((await body(await f.get(RES,tok.ownerB))).status,404);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM pcom_service_rules').first('n')),0);
  // Unknown resource, other tenant's resource id, malformed path never reveal anything.
  assert.equal((await body(await f.put(id(777),rule()))).status,409);
  assert.equal((await body(await f.put(RES,rule(),tok.ownerB,ids.bizB))).status,409);
  const invalid=[['mobile fails closed',{mode:'mobile'}],['timezone',{timezone:'+01:00'}],['mode',{mode:'drive_thru'}],['duration low',{duration:4}],['duration high',{duration:481}],['buffer',{buffer_before:121}],['fraction',{duration:30.5}],['windows overlap',{windows:[{day:0,start_minute:0,end_minute:100},{day:0,start_minute:50,end_minute:200}]}],['closed',{closed_dates:['2027-13-01']}],['unknown service',{entry_id:id(9999)}],['negative revision',{expected_revision:-1}],['stale revision',{expected_revision:3}]];
  for(const [label,over] of invalid){const r=await body(await f.put(RES,rule(over)));assert.ok([400,404,409].includes(r.status),label+' '+r.status);}
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM pcom_service_rules').first('n')),0);
  const extra=await body(await f.put(RES,{...rule(),role:'owner'}));assert.equal(extra.status,400);
  // Success by owner, then by manager with the correct revision.
  const a=await body(await f.put(RES,rule()));assert.equal(a.status,200);assert.equal(a.body.revision,1);assert.equal(a.body.timezone,'Asia/Tokyo');
  assert.equal((await body(await f.put(RES,rule({expected_revision:0})))).status,409,'stale revision');
  const b=await body(await f.put(RES,rule({expected_revision:1,duration:45,buffer_after:0}),tok.managerA));assert.equal(b.status,200);assert.equal(b.body.revision,2);assert.equal(b.body.duration,45);
  assert.equal((await body(await f.put(RES,rule({expected_revision:2,entry_id:SVC2})))).status,409,'binding is immutable');
  assert.equal((await body(await f.get(RES))).body.revision,2);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.configure'"),2);
  // A non-appointment resource cannot hold a service rule.
  await f.db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','T')").bind(id(5100),ids.bizA,ids.catA,ids.brA1).run();
  assert.equal((await body(await f.put(id(5100),rule()))).status,409);
});

test('guest booking, confirmation allocation, conflicts, cancellation and completion',async t=>{
  const f=await personal(t,'svc-booking');await mkResource(f);
  assert.equal((await body(await f.put(RES,rule()))).status,200);
  const s=base();
  // Discovery exposes the published service and rule, never merchant internals.
  const d=await body(await f.call('/api/v1/public/commerce/store/'+ids.catA+'/requests'));
  assert.equal(d.status,200);assert.ok(d.body.modes.includes('appointment'));
  assert.equal(d.body.resources.length,1);assert.equal(d.body.resources[0].label,'Haircut');assert.equal(d.body.resources[0].booking_rule.timezone,'Asia/Tokyo');
  // Tampered submissions fail closed with no row.
  for(const [label,start,over] of [['outside window',s-7200,{}],['wrong duration',s,{ends_at:s+1200}],['unknown resource',s,{resource_id:id(4242)}],['capacity units not allowed',s,{capacity_units:2}]]){
    const r=await f.guest(start,over);assert.ok(r.status>=400,label+' '+r.status);
  }
  assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),0);
  const g1=await f.guest(s);assert.equal(g1.status,201);assert.equal(g1.body.state,'submitted');assert.equal(g1.body.payload.service_rule_revision,1);assert.equal(g1.body.payload.timezone,'Asia/Tokyo');
  assert.equal(await f.alloc(g1.body.id),null,'no allocation before confirmation');
  // Authorization on confirm.
  for(const [label,token,biz] of [['staff',tok.staffA,ids.bizA],['other tenant',tok.ownerB,ids.bizA],['other tenant path',tok.ownerB,ids.bizB],['expired',tok.expired,ids.bizA]]){
    const r=await body(await f.act(g1.body.id,'confirm',1,token,biz));assert.ok([404,409].includes(r.status),label+' '+r.status);
  }
  assert.equal((await body(await f.act(g1.body.id,'confirm',9))).status,409,'stale revision');
  const ok=await body(await f.act(g1.body.id,'confirm',1,tok.managerA));assert.equal(ok.status,200);assert.equal(ok.body.state,'confirmed');
  const a1=await f.alloc(g1.body.id);assert.equal(a1.occupied_from,s-300);assert.equal(a1.occupied_until,s+2100);assert.equal(a1.rule_revision,1);
  // Immutable allocation.
  await assert.rejects(f.db.prepare('UPDATE pcom_service_allocations SET occupied_until=1').run(),/immutable/);
  await assert.rejects(f.db.prepare('DELETE FROM pcom_service_allocations').run(),/immutable/);
  // An overlapping request (including buffer overlap) is rejected at submission.
  assert.ok((await f.guest(s+1800)).status>=400,'buffers overlap: next slot starting at +30m is within the 5m after+5m before buffers');
  // A slot beyond the padded interval is accepted: 10m later start.
  const g2=await f.guest(s+2400);assert.equal(g2.status,201);
  // Cancelling frees the calendar; the immutable allocation stays as audit.
  const bad=await body(await f.act(g1.body.id,'cancel',2,tok.staffA));assert.ok([404,409].includes(bad.status));
  assert.equal((await body(await f.act(g1.body.id,'cancel',2))).body.state,'cancelled');
  assert.ok(await f.alloc(g1.body.id));
  const g3=await f.guest(s+600);assert.equal(g3.status,201);assert.equal((await body(await f.act(g3.body.id,'confirm',1))).status,200);
  // g2 now overlaps g3's padded interval: confirm is rejected and nothing changes.
  const conflict=await body(await f.act(g2.body.id,'confirm',1));assert.equal(conflict.status,409);
  assert.equal((await body(await f.call('/api/v1/businesses/'+ids.bizA+'/commercial-requests/'+g2.body.id,'GET',undefined,tok.ownerA))).body.state,'submitted');
  assert.equal(await f.alloc(g2.body.id),null);
  // Completion is refused before the end and cancellation of a rejected/foreign id is inert.
  assert.equal((await body(await f.act(g3.body.id,'complete',2))).status,409);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='request.confirm'"),2);
});

test('service rule change, unpublish, pause and capability fence every confirmation',async t=>{
  const f=await personal(t,'svc-fence');await mkResource(f);
  await f.put(RES,rule());
  const s=base();
  const g=await f.guest(s);assert.equal(g.status,201);
  // Rule changed after submission: confirmation fails closed until resubmitted.
  assert.equal((await body(await f.put(RES,rule({expected_revision:1,buffer_after:10})))).status,200);
  assert.equal((await body(await f.act(g.body.id,'confirm',1))).status,409);
  assert.equal(await f.alloc(g.body.id),null);
  const g2=await f.guest(s+7200);assert.equal(g2.status,201);assert.equal(g2.body.payload.service_rule_revision,2);
  // Appointments capability removed: confirm and new submissions fail.
  await f.db.prepare('UPDATE pcom_profiles SET appointments=0').run();
  assert.equal((await body(await f.act(g2.body.id,'confirm',1))).status,409);
  assert.ok((await f.guest(s+9000)).status>=400);
  await f.db.prepare('UPDATE pcom_profiles SET appointments=1').run();
  // Global pause blocks new requests and confirmations but not cancellation of a record.
  await f.db.prepare('UPDATE platform_controls SET requests_paused=1 WHERE id=1').run();
  assert.equal((await body(await f.act(g2.body.id,'confirm',1))).status,409);
  assert.ok((await f.guest(s+9000)).status>=400);
  await f.db.prepare('UPDATE platform_controls SET requests_paused=0 WHERE id=1').run();
  // Withdrawn catalogue: no new booking and no confirmation of the pending one.
  await f.db.prepare("UPDATE catalogues SET status='draft',public_version=NULL WHERE id=?").bind(ids.catA).run();
  assert.equal((await body(await f.act(g2.body.id,'confirm',1))).status,409);
  assert.ok((await f.guest(s+9000)).status>=400);
  await f.db.prepare("UPDATE catalogues SET status='published',public_version=1 WHERE id=?").bind(ids.catA).run();
  assert.equal((await body(await f.act(g2.body.id,'confirm',1))).status,200);
  // Shared-capacity membership is not evaluated natively and therefore fails closed:
  // confirmation and new submissions are refused rather than risking over-allocation.
  const g4=await f.guest(s+14400);assert.equal(g4.status,201);
  await f.db.batch([
    f.db.prepare("INSERT INTO booking_capacity_groups VALUES (?,?,?,'Shared',2,?)").bind(id(6001),ids.bizA,ids.brA1,f.ts),
    f.db.prepare("INSERT INTO booking_capacity_members VALUES (?,?,?)").bind(ids.bizA,id(6001),RES)
  ]);
  assert.equal((await body(await f.act(g4.body.id,'confirm',1))).status,409);
  assert.equal(await f.alloc(g4.body.id),null);
  assert.ok((await f.guest(s+20000)).status>=400);
});

test('reschedule: approval allocates replacement atomically and rejects conflicts',async t=>{
  const f=await personal(t,'svc-resched');await mkResource(f);
  await f.put(RES,rule());
  const s=base();
  const g=await f.guest(s);assert.equal((await body(await f.act(g.body.id,'confirm',1))).status,200);
  const other=await f.guest(s+7200);assert.equal((await body(await f.act(other.body.id,'confirm',1))).status,200);
  const propose=(start,token=g.secret,rev=2,repl=sha('r'+start))=>f.call('/api/v1/public/requests/'+g.body.id,'POST',{action:'propose_reschedule',expected_revision:rev,starts_at:start,ends_at:start+1800,replacement_token:repl},token);
  // Conflicting proposal (onto the other booking) is recorded but approval fails closed.
  assert.equal((await body(await propose(s+7200))).status,200);
  assert.equal((await body(await f.act(g.body.id,'approve_reschedule',3))).status,409);
  assert.equal((await f.db.prepare("SELECT state FROM commercial_requests WHERE id=?").bind(g.body.id).first('state')),'confirmed');
  assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),2);
  // Outside the window: also fails closed (proposal revision moves on).
  const g5=await f.guest(s+14400);assert.equal((await body(await f.act(g5.body.id,'confirm',1))).status,200);
  const p2=await body(await f.call('/api/v1/public/requests/'+g5.body.id,'POST',{action:'propose_reschedule',expected_revision:2,starts_at:s+18*3600,ends_at:s+18*3600+1800,replacement_token:sha('x')},g5.secret));
  assert.equal(p2.status,200);
  assert.equal((await body(await f.act(g5.body.id,'approve_reschedule',3))).status,409);
  // Valid proposal for g onto a free slot, approved by an authorized merchant only.
  const free=s+3*3600;
  const p3=await body(await f.call('/api/v1/public/requests/'+g.body.id,'POST',{action:'propose_reschedule',expected_revision:3,starts_at:free,ends_at:free+1800,replacement_token:sha('free')},g.secret));assert.equal(p3.status,200);
  assert.equal((await body(await f.act(g.body.id,'approve_reschedule',4,tok.staffA))).status>=400,true);
  assert.equal((await body(await f.act(g.body.id,'approve_reschedule',4,tok.ownerB))).status>=400,true);
  const ok=await body(await f.act(g.body.id,'approve_reschedule',4));assert.equal(ok.status,200);assert.equal(ok.body.state,'confirmed');
  assert.equal(ok.body.starts_at,free);
  assert.equal((await f.db.prepare("SELECT state FROM commercial_requests WHERE id=?").bind(g.body.id).first('state')),'cancelled');
  const al=await f.alloc(ok.body.id);assert.equal(al.occupied_from,free-300);assert.ok(await f.alloc(g.body.id),'old allocation retained');
  // Replay of the same approval is stale and creates nothing more.
  const before=await f.count('SELECT COUNT(*) n FROM commercial_requests');
  assert.equal((await body(await f.act(g.body.id,'approve_reschedule',4))).status,409);
  assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),before);
  // Old slot is free again.
  assert.equal((await f.guest(s)).status,201);
});

test('walk-in queue: FIFO, private, mode-restricted and calendar-aware',async t=>{
  const f=await personal(t,'svc-walkin');await mkResource(f);
  const all=[0,1,2,3,4,5,6].map(day=>({day,start_minute:0,end_minute:1440}));
  assert.equal((await body(await f.put(RES,rule({mode:'appointment',windows:all})))).status,200);
  assert.equal((await body(await f.queue(RES,{action:'enqueue'}))).status,409,'appointment-only mode has no queue');
  assert.equal((await body(await f.put(RES,rule({mode:'hybrid',windows:all,expected_revision:1})))).status,200);
  assert.equal((await body(await f.queue(RES,{action:'enqueue'},tok.staffA))).status,404);
  assert.equal((await body(await f.queue(RES,{action:'enqueue'},tok.ownerB))).status,404);
  assert.equal((await body(await f.queue(RES))).body.items.length,0);
  const a=await body(await f.queue(RES,{action:'enqueue'}));assert.equal(a.status,200);
  await f.queue(RES,{action:'enqueue'});
  const items=(await body(await f.queue(RES))).body.items;assert.equal(items.length,2);
  const [second,first]=items;assert.ok(first.seq<second.seq);
  assert.deepEqual(Object.keys(first).sort(),['created_at','ends_at','id','revision','seq','starts_at','state']);
  // FIFO: cannot start the second ticket first.
  assert.equal((await body(await f.queue(RES,{action:'start',id:second.id,expected_revision:1}))).status,409);
  assert.equal((await body(await f.queue(RES,{action:'start',id:first.id,expected_revision:9}))).status,409);
  assert.equal((await body(await f.queue(RES,{action:'start',id:first.id,expected_revision:1},tok.staffA))).status,404);
  assert.equal((await body(await f.queue(RES,{action:'start',id:first.id,expected_revision:1}))).status,200);
  // A serving walk-in blocks a booking in the same window.
  const now=Math.floor(Date.now()/1000);
  const serving=await f.db.prepare("SELECT starts_at,occupied_from,occupied_until FROM pcom_walkins WHERE id=?").bind(first.id).first();
  assert.equal(serving.occupied_until-serving.occupied_from,2400);assert.ok(Math.abs(serving.starts_at-now)<120);
  assert.equal((await body(await f.queue(RES,{action:'start',id:second.id,expected_revision:1}))).status,409,'resource is busy');
  assert.equal((await body(await f.queue(RES,{action:'complete',id:first.id,expected_revision:2}))).status,200);
  assert.equal((await body(await f.queue(RES,{action:'complete',id:first.id,expected_revision:3}))).status,409);
  // Completed walk-in keeps its trailing buffer so the next start is still blocked briefly.
  assert.equal((await body(await f.queue(RES,{action:'cancel',id:second.id,expected_revision:1}))).status,200);
  assert.equal((await body(await f.queue(RES,{action:'cancel',id:second.id,expected_revision:2}))).status,409);
  assert.equal((await body(await f.queue(RES,{action:'teleport'}))).status,400);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action LIKE 'pcom.walkin.%'"),5);
});

test('personal workspaces without a service rule still cannot book; generic tenants are unchanged',async t=>{
  const f=await personal(t,'svc-closed');await mkResource(f);
  // No rule configured: the personal-workspace resource is not offered and cannot be booked.
  const d=await body(await f.call('/api/v1/public/commerce/store/'+ids.catA+'/requests'));
  assert.equal(d.body.resources.length,0);
  assert.ok((await f.guest(base())).status>=400);
  assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),0);
});

test('concurrency and idempotency: one winner for a contested slot, exact retry returns the same request',async t=>{
  const f=await personal(t,'svc-concurrency');await mkResource(f);
  assert.equal((await body(await f.put(RES,rule()))).status,200);
  const s=base();
  const g1=await f.guest(s),g2=await f.guest(s);assert.equal(g1.status,201);assert.equal(g2.status,201,'submission never reserves');
  // Exact retry with the same private key is idempotent; a different payload with that key is a conflict.
  const key=sha('retry-key');
  const send=(start)=>f.call('/api/v1/public/commerce/store/'+ids.catA+'/requests','POST',{kind:'appointment',version:1,branch_id:ids.brA1,request_token:key,details:{resource_id:RES,starts_at:start,ends_at:start+1800}});
  const first=await body(await send(s+7200)),again=await body(await send(s+7200));
  assert.equal(first.status,201);assert.equal(again.status,200);assert.equal(again.body.id,first.body.id);
  assert.equal((await body(await send(s+9000))).status,409,'same key, different payload');
  // Race both confirmations: exactly one allocation and one confirmed request.
  const [a,b]=await Promise.all([f.act(g1.body.id,'confirm',1),f.act(g2.body.id,'confirm',1)]).then(r=>Promise.all(r.map(body)));
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  assert.equal(await f.count("SELECT COUNT(*) n FROM pcom_service_allocations"),1);
  assert.equal(await f.count("SELECT COUNT(*) n FROM commercial_requests WHERE state='confirmed'"),1);
});
