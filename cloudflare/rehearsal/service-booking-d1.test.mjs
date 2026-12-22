import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {serviceRule} from './service-rules-d1.mjs';
import {submitServiceBooking,confirmServiceBooking} from './service-booking-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
const business=id(1),other=id(2),owner=id(3),manager=id(4),staff=id(5),otherOwner=id(6),branch=id(7),otherBranch=id(8),catalogue=id(9),otherCatalogue=id(10),resource=id(11),otherResource=id(12),entry=id(13),otherEntry=id(14),newEntry=id(15);
const tokens={owner:'a'.repeat(43),manager:'b'.repeat(43),staff:'c'.repeat(43),other:'d'.repeat(43),expired:'e'.repeat(43)};
const calendar=(revision=0,extra={})=>({entry_id:entry,timezone:'UTC',mode:'appointment',duration:60,buffer_before:10,buffer_after:10,windows:Array.from({length:7},(_,day)=>({day,start_minute:0,end_minute:1440})),closed_dates:[],expected_revision:revision,...extra});
async function fixture(t,name){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:name}});
 t.after(()=>mf.dispose());
 const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const now=Math.floor(Date.now()/1000),start=Math.ceil((now+7200)/60)*60;
 const snapshot=(k,e)=>JSON.stringify({id:k,entries:[{id:e,kind:'service',name:'Synthetic service',details:{}}]});
 await db.batch([
  ...[owner,manager,staff,otherOwner].map((u,i)=>db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'user'+i+'@example.invalid','synthetic',now)),
  ...[[business,branch,catalogue,resource,entry,owner],[other,otherBranch,otherCatalogue,otherResource,otherEntry,otherOwner]].flatMap(([b,br,c,r,e,u])=>[
   db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Synthetic merchant '+b,now),
   db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(br,b,'Branch','UTC'),
   db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
   db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(c,b,'Catalogue'),
   db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,c,snapshot(c,e),now,u),
   db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'service','Synthetic service',NULL)").bind(e,b,c),
   db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'appointment','Chair')").bind(r,b,c,br),
   db.prepare("INSERT INTO request_modes VALUES (?,?,'appointment',1)").bind(b,c),
   db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication,appointments) VALUES (?,'individual','personal','physical','services','GB',1,1,1,1,1,1)").bind(b)
  ]),
  db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'service','Second service',NULL)").bind(newEntry,business,catalogue),
  db.prepare("INSERT INTO memberships VALUES (?,?,'manager',NULL)").bind(business,manager),
  db.prepare("INSERT INTO memberships VALUES (?,?,'staff',?)").bind(business,staff,branch),
  ...[[owner,tokens.owner,3600],[manager,tokens.manager,3600],[staff,tokens.staff,3600],[otherOwner,tokens.other,3600],[owner,tokens.expired,-1]].map(([u,k,ttl])=>db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(k),u,now+ttl))
 ]);
 const count=(sql,...a)=>db.prepare(sql).bind(...a).first('n');
 let n=1000;
 const data=(offset=0,extra={})=>({kind:'appointment',version:1,branch_id:branch,request_token:id(++n).repeat(2),details:{resource_id:resource,starts_at:start+offset,ends_at:start+offset+3600,service_rule_revision:1},...extra});
 const submit=d=>submitServiceBooking(db,catalogue,d,'fixture');
 const confirm=(q,token=tokens.owner,b=business,rev=1)=>confirmServiceBooking(db,token,b,q,rev);
 return {db,start,data,submit,confirm,count,snapshot};
}
test('rule revision race: one configuration, one audit; denied actors cannot read or write',async t=>{
 const f=await fixture(t,'service-rules');
 for(const k of [tokens.staff,tokens.expired,tokens.other]){
  await assert.rejects(serviceRule(f.db,k,business,resource),/not_found/);
  await assert.rejects(serviceRule(f.db,k,business,resource,calendar()),/not_found/);
 }
 await assert.rejects(serviceRule(f.db,tokens.owner,business,otherResource,calendar()),/not_found/);
 // Hold both authorized reads at a barrier to force a genuine stale CAS.
 let seen=0,release;const barrier=new Promise(resolve=>{release=resolve;});
 const concurrent={prepare:s=>f.db.prepare(s),batch:async statements=>{
  const result=await f.db.batch(statements);
  if(seen<2){seen++;if(seen===2)release();await barrier;}
  return result;
 }};
 const outcomes=await Promise.allSettled([serviceRule(concurrent,tokens.owner,business,resource,calendar()),serviceRule(concurrent,tokens.manager,business,resource,calendar(0,{duration:45}))]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 assert.match(outcomes.find(x=>x.status==='rejected').reason.message,/service_rule_changed/);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.configure'"),1);
 assert.equal((await serviceRule(f.db,tokens.owner,business,resource)).revision,1);
 await assert.rejects(serviceRule(f.db,tokens.owner,business,resource,calendar(1,{entry_id:newEntry})),/service_binding_immutable/);
 await assert.rejects(serviceRule(f.db,tokens.owner,business,resource,calendar(1,{entry_id:otherEntry})),/service_binding_immutable/);
 assert.equal((await serviceRule(f.db,tokens.manager,business,resource,calendar(1))).revision,2);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.configure'"),2);
});
test('idempotent service submission; buffered competing confirmations allocate once',async t=>{
 const f=await fixture(t,'service-race');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const d=f.data(),first=await f.submit(d);
 assert.equal(first.created,true);assert.deepEqual(await f.submit(d),{id:first.id,created:false});
 await assert.rejects(f.submit({...d,details:{...d.details,starts_at:d.details.starts_at+60,ends_at:d.details.ends_at+60}}),/idempotency_conflict/);
 const second=await f.submit(f.data(3600)); // no direct overlap, but buffers do.
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),0);
 for(const k of [tokens.other,tokens.staff,tokens.expired])await assert.rejects(f.confirm(first.id,k),/service_booking_unavailable_or_stale/);
 await assert.rejects(f.confirm(first.id,tokens.other,other),/service_booking_unavailable_or_stale/);
 const results=await Promise.allSettled([f.confirm(first.id),f.confirm(second.id,tokens.manager)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(results.map(x=>x.reason?.message)));
 const winning=results.find(x=>x.status==='fulfilled').value;
 assert.equal(winning.state,'confirmed');assert.equal(winning.revision,2);
 const allocation=await f.db.prepare('SELECT * FROM pcom_service_allocations WHERE request_id=?').bind(winning.id).first();
 const starts=winning.id===first.id?f.start:f.start+3600;
 assert.deepEqual([allocation.occupied_from,allocation.occupied_until,allocation.rule_revision],[starts-600,starts+4200,1]);
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),1);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.confirm'"),1);
 assert.equal(await f.count("SELECT COUNT(*) n FROM commercial_request_events WHERE state='confirmed'"),1);
 await assert.rejects(f.confirm(winning.id),/service_booking_unavailable_or_stale/);
 await assert.rejects(f.db.prepare('UPDATE pcom_service_allocations SET occupied_until=occupied_until+60 WHERE request_id=?').bind(winning.id).run(),/immutable service allocation/);
 // The booking exactly adjacent to the padded interval does not collide.
 const adjacent=await f.submit(f.data(starts-f.start+4800));
 assert.equal((await f.confirm(adjacent.id)).state,'confirmed');
});
test('live rule, publication, profile, governance and shared-capacity gates fail closed',async t=>{
 const f=await fixture(t,'service-gates');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const original=f.data(),q=await f.submit(original);
 await serviceRule(f.db,tokens.owner,business,resource,calendar(1));
 await assert.rejects(f.confirm(q.id),/service_booking_unavailable_or_stale/);
 await assert.rejects(f.submit(f.data(7200)),/service_booking_unavailable_or_stale/);
 const v2=()=>{const d=f.data(7200);d.details.service_rule_revision=2;return d;};
 const newQ=await f.submit(v2());
 await f.db.prepare("UPDATE pcom_profiles SET appointments=0 WHERE business_id=?").bind(business).run();
 await assert.rejects(f.confirm(newQ.id),/service_booking_unavailable_or_stale/);
 await assert.rejects(f.submit(v2()),/service_booking_unavailable_or_stale/);
 await f.db.prepare("UPDATE pcom_profiles SET appointments=1 WHERE business_id=?").bind(business).run();
 await f.db.prepare("UPDATE platform_controls SET requests_paused=1 WHERE id=1").run();
 await assert.rejects(f.confirm(newQ.id),/service_booking_unavailable_or_stale/);
 await f.db.prepare("UPDATE platform_controls SET requests_paused=0 WHERE id=1").run();
 await f.db.prepare("UPDATE catalogues SET public_version=NULL,status='draft' WHERE id=?").bind(catalogue).run();
 await assert.rejects(f.confirm(newQ.id),/service_booking_unavailable_or_stale/);
 await f.db.prepare("UPDATE catalogues SET public_version=1,status='published' WHERE id=?").bind(catalogue).run();
 await f.db.prepare('INSERT INTO booking_capacity_groups VALUES (?,?,?,?,?,?)').bind(id(99),business,branch,'Shared',2,Math.floor(Date.now()/1000)).run();
 await assert.rejects(f.confirm(newQ.id),/service_booking_unavailable_or_stale/);
 await assert.rejects(f.submit(v2()),/service_booking_unavailable_or_stale/);
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),0);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.confirm'"),0);
 // A committed request is still recoverable after the eligibility changes.
 assert.deepEqual(await f.submit(original),{id:q.id,created:false});
});
test('legacy bookings and overrunning walk-ins block native allocation',async t=>{
 const f=await fixture(t,'service-occupancy');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const q=await f.submit(f.data());
 const now=Math.floor(Date.now()/1000);
 await f.db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) VALUES (?,?,?,?,'appointment','store',?,1,?,?,'{}','confirmed',?,?,?,?,?)").bind(id(999),business,catalogue,branch,catalogue,sha('legacy'),sha('legacy-input'),now,now,resource,f.start-1800,f.start-300).run();
 await assert.rejects(f.confirm(q.id),/service_booking_unavailable_or_stale/); // before-buffer overlap
 await f.db.prepare("UPDATE commercial_requests SET state='cancelled' WHERE id=?").bind(id(999)).run();
 await f.db.prepare("INSERT INTO pcom_walkins(id,business_id,resource_id,state,created_at,starts_at,ends_at,occupied_from,occupied_until) VALUES (?,?,?,'serving',?,?,?,?,?)").bind(id(998),business,resource,now,now-7200,now-3600,now-7800,now-3000).run();
 await assert.rejects(f.confirm(q.id),/service_booking_unavailable_or_stale/);
 await f.db.prepare("UPDATE pcom_walkins SET state='completed' WHERE id=?").bind(id(998)).run();
 assert.equal((await f.confirm(q.id)).state,'confirmed');
});
test('revoked session or changed rule between preflight and transactional confirmation leaves no witness',async t=>{
 const f=await fixture(t,'service-recheck');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const q=await f.submit(f.data());
 // The preflight read has completed when the mutation batch is invoked.
 // This proxy schedules an actual D1 commit before that batch; it does not
 // simulate any SQL result or replace the storage binding.
 const revoked={prepare:s=>f.db.prepare(s),batch:async statements=>{
  await f.db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(sha(tokens.manager)).run();
  return f.db.batch(statements);
 }};
 await assert.rejects(confirmServiceBooking(revoked,tokens.manager,business,q.id,1),/service_booking_unavailable_or_stale/);
 const changed={prepare:s=>f.db.prepare(s),batch:async statements=>{
  await serviceRule(f.db,tokens.owner,business,resource,calendar(1,{buffer_before:20}));
  return f.db.batch(statements);
 }};
 await assert.rejects(confirmServiceBooking(changed,tokens.owner,business,q.id,1),/service_booking_unavailable_or_stale/);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.confirm'"),0);
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),0);
 assert.equal(await f.db.prepare('SELECT state FROM commercial_requests WHERE id=?').bind(q.id).first('state'),'submitted');
});
test('invalid input, rule window, mode, tenant and version are rejected before submission',async t=>{
 const f=await fixture(t,'service-submit-refusals');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const d=f.data();
 for(const input of [
  {...d,branch_id:otherBranch},
  {...d,version:2},
  {...d,details:{...d.details,resource_id:otherResource}},
  {...d,details:{...d.details,capacity_units:2}},
  {...d,details:{...d.details,ends_at:d.details.ends_at+60}}
 ])await assert.rejects(f.submit(input));
 const closed=new Date(f.start*1000).toISOString().slice(0,10);
 await serviceRule(f.db,tokens.owner,business,resource,calendar(1,{closed_dates:[closed]}));
 const later=f.data();later.details.service_rule_revision=2;
 await assert.rejects(f.submit(later),/outside_service_window/);
 await serviceRule(f.db,tokens.owner,business,resource,calendar(2,{mode:'mobile'}));
 later.details.service_rule_revision=3;
 await assert.rejects(f.submit(later),/service_booking_unavailable_or_stale/);
 assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),0);
});
test('injected event failure rolls back confirmation, allocation and authorization witness together',async t=>{
 const f=await fixture(t,'service-rollback');
 await serviceRule(f.db,tokens.owner,business,resource,calendar());
 const q=await f.submit(f.data());
 await f.db.prepare("CREATE TRIGGER fixture_reject_confirmation BEFORE INSERT ON commercial_request_events WHEN NEW.state='confirmed' BEGIN SELECT RAISE(ABORT,'fixture confirmation failure'); END").run();
 await assert.rejects(f.confirm(q.id),/fixture confirmation failure/);
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),0);
 assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.confirm'"),0);
 assert.equal(await f.db.prepare('SELECT state FROM commercial_requests WHERE id=?').bind(q.id).first('state'),'submitted');
 await f.db.prepare('DROP TRIGGER fixture_reject_confirmation').run();
 assert.equal((await f.confirm(q.id)).state,'confirmed');
});


test('native service HTTP acceptance: configuration, bypass prevention, authorization and concurrent confirmation',async t=>{
 const {createD1Application}=await import('./application-d1.mjs');
 const f=await fixture(t,'service-http-acceptance');

 const app=createD1Application({
  db:f.db,
  custody:new Uint8Array(32),
  environment:'test',
  origin:()=> 'service-http-fixture'
 });

 async function call(method,path,token='',data){
  const headers={};
  if(token)headers.authorization='Bearer '+token;
  if(data!==undefined)headers['content-type']='application/json';
  const response=await app(new Request('http://127.0.0.1'+path,{
   method,
   headers,
   ...(data===undefined?{}:{body:JSON.stringify(data)})
  }));
  return {status:response.status,body:await response.json()};
 }

 const config='/api/v1/businesses/'+business+'/booking-resources/'+resource+'/service-rule';
 const store='/api/v1/public/commerce/store/'+catalogue+'/requests';
 const merchant=q=>'/api/v1/businesses/'+business+'/commercial-requests/'+q;
 const guest=q=>'/api/v1/public/requests/'+q;

 // Configuration read and authorization.
 const initial=await call('GET',config,tokens.owner);
 assert.equal(initial.status,200);
 assert.equal(initial.body.revision,0);

 for(const token of [tokens.staff,tokens.other,tokens.expired]){
  assert.equal((await call('GET',config,token)).status,404);
  assert.equal((await call('PUT',config,token,calendar())).status,404);
 }

 const configured=await call('PUT',config,tokens.owner,calendar());
 assert.equal(configured.status,200);
 assert.equal(configured.body.revision,1);

 assert.equal((await call('PUT',config,tokens.owner,calendar())).status,409);

 // Missing revision must not enter the generic engine.
 const omitted=f.data();
 delete omitted.details.service_rule_revision;

 const bypass=await call('POST',store,'',omitted);
 assert.equal(bypass.status,400);
 assert.equal(await f.count('SELECT COUNT(*) n FROM commercial_requests'),0);

 // Stale revision.
 const stale=f.data();
 stale.details.service_rule_revision=2;

 assert.equal((await call('POST',store,'',stale)).status,409);

 // Invalid service duration.
 const invalid=f.data();
 invalid.details.ends_at+=60;

 assert.equal((await call('POST',store,'',invalid)).status,400);

 // Valid native submission and idempotent replay.
 const d=f.data();
 const first=await call('POST',store,'',d);
 assert.equal(first.status,201,JSON.stringify(first.body));

 const replay=await call('POST',store,'',d);
 assert.equal(replay.status,200);
 assert.equal(replay.body.id,first.body.id);

 // Guest request isolation.
 assert.equal((await call('GET',guest(first.body.id),d.request_token)).status,200);

 const deniedGuest=await call('GET',guest(first.body.id),'f'.repeat(64));
 assert.ok(deniedGuest.status>=400);

 // Native rescheduling remains closed.
 const reschedule=await call('POST',guest(first.body.id),d.request_token,{
  action:'propose_reschedule',
  expected_revision:1,
  starts_at:d.details.starts_at+7200,
  ends_at:d.details.ends_at+7200,
  replacement_token:'f'.repeat(64)
 });
 assert.equal(reschedule.status,409);

 // Competing buffered intervals.
 const second=await call('POST',store,'',f.data(3600));
 assert.equal(second.status,201,JSON.stringify(second.body));

 const action={action:'confirm',expected_revision:1};

 for(const token of [tokens.staff,tokens.other,tokens.expired]){
  const denied=await call('POST',merchant(first.body.id),token,action);
  assert.ok(denied.status>=400);
 }

 const outcomes=await Promise.all([
  call('POST',merchant(first.body.id),tokens.owner,action),
  call('POST',merchant(second.body.id),tokens.manager,action)
 ]);

 assert.equal(outcomes.filter(x=>x.status===200).length,1,JSON.stringify(outcomes));
 assert.equal(outcomes.filter(x=>x.status===409).length,1);

 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),1);

 assert.equal(await f.count(
  "SELECT COUNT(*) n FROM commercial_requests WHERE state='confirmed'"
 ),1);

 assert.equal(await f.count(
  "SELECT COUNT(*) n FROM identity_audit WHERE action='pcom.service.confirm'"
 ),1);

 const winner=outcomes.find(x=>x.status===200).body;

 const unsupported=await call('POST',merchant(winner.id),tokens.owner,{
  action:'cancel',
  expected_revision:winner.revision
 });

 assert.equal(unsupported.status,409);
 assert.equal(await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),1);
});


test('public native service discovery and availability enforce live booking eligibility',async t=>{
 const {
  discoverNativeServices,
  nativeServiceAvailability
 }=await import('./service-booking-d1.mjs');

 const f=await fixture(t,'native-discovery');

 const discovery=()=>discoverNativeServices(f.db,catalogue);

 const input=f.data();

 const availability={
  branch_id:branch,
  version:input.version,
  ...input.details
 };

 const check=(d=availability,k=catalogue)=>
  nativeServiceAvailability(f.db,k,d,'discovery-fixture');

 // No native rule means no discoverable native service.
 assert.equal((await discovery()).services.length,0);

 await serviceRule(f.db,tokens.owner,business,resource,calendar());

 const result=await discovery();

 assert.equal(result.services.length,1);

 const item=result.services[0];

 assert.equal(item.id,entry);
 assert.equal(item.resource_id,resource);
 assert.equal(item.branch_id,branch);
 assert.equal(item.service_rule_revision,1);
 assert.equal(item.version,1);
 assert.equal(item.duration,60);
 assert.equal(item.booking_engine,'native_service');

 for(const key of [
  'business_id','snapshot','request_hash',
  'payload_hash','customer_id','audit'
 ]){
  assert.equal(Object.hasOwn(item,key),false);
 }

 assert.equal(
  (await discoverNativeServices(f.db,otherCatalogue)).services.length,
  0
 );

 assert.deepEqual(await check(),{
  available:true,
  advisory:true,
  reservation_created:false
 });

 assert.equal(
  await f.count('SELECT COUNT(*) n FROM commercial_requests'),
  0
 );

 assert.equal(
  await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),
  0
 );

 // Cross-tenant and stale revision checks.
 await assert.rejects(
  check(availability,otherCatalogue),
  /service_unavailable/
 );

 await assert.rejects(
  check({...availability,service_rule_revision:2}),
  /service_unavailable/
 );

 await assert.rejects(
  check({...availability,version:2}),
  /service_unavailable/
 );

 await assert.rejects(
  check({...availability,branch_id:otherBranch}),
  /service_unavailable/
 );

 // Invalid duration.
 await assert.rejects(
  check({...availability,ends_at:availability.ends_at+60}),
  /service_duration_restricted/
 );

 // Submitted requests do not reserve capacity.
 const submitted=await f.submit(input);

 assert.equal((await check()).available,true);

 await f.confirm(submitted.id);

 // Confirmed allocations and buffers prevent conflicting slots.
 assert.equal((await check()).available,false);

 const adjacent={
  ...availability,
  starts_at:availability.starts_at+3600,
  ends_at:availability.ends_at+3600
 };

 assert.equal((await check(adjacent)).available,false);

 const clear={
  ...availability,
  starts_at:availability.starts_at+4800,
  ends_at:availability.ends_at+4800
 };

 assert.equal((await check(clear)).available,true);

 // Publication revocation takes effect immediately.
 await f.db.prepare(
  'UPDATE pcom_profiles SET publication=0, orders=0, appointments=0, requests=0 WHERE business_id=?'
 ).bind(business).run();

 assert.equal((await discovery()).services.length,0);

 await assert.rejects(check(),/service_unavailable/);

 assert.equal(
  await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),
  1
 );
});

test('public native service discovery and availability HTTP routes',async t=>{
 const {createD1Application}=await import('./application-d1.mjs');

 const f=await fixture(t,'native-discovery-http');

 await serviceRule(f.db,tokens.owner,business,resource,calendar());

 const app=createD1Application({
  db:f.db,
  custody:new Uint8Array(32),
  environment:'test',
  origin:()=> 'native-discovery-http'
 });

 const path='/api/v1/public/commerce/store/'+catalogue+'/services';

 const response=await app(new Request('http://127.0.0.1'+path));

 assert.equal(response.status,200);

 const result=await response.json();

 assert.equal(result.services.length,1);
 assert.equal(result.services[0].resource_id,resource);

 const input=f.data();

 const body={
  branch_id:branch,
  version:input.version,
  ...input.details
 };

 async function availability(d){
  return app(new Request(
   'http://127.0.0.1'+path+'/availability',{
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify(d)
   }
  ));
 }

 const valid=await availability(body);

 assert.equal(valid.status,200);
 assert.equal((await valid.json()).available,true);

 const stale=await availability({
  ...body,service_rule_revision:2
 });

 assert.equal(stale.status,409);

 const invalid=await availability({
  ...body,ends_at:body.ends_at+60
 });

 assert.equal(invalid.status,400);

 const submitted=await f.submit(input);

 await f.confirm(submitted.id);

 const occupied=await availability(body);

 assert.equal(occupied.status,200);
 assert.equal((await occupied.json()).available,false);

 assert.equal(
  await f.count('SELECT COUNT(*) n FROM pcom_service_allocations'),
  1
 );
});
