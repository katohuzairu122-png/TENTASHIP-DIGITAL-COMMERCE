// BC-V: authenticated HTTP certification of booking attendance on the real routes,
// real D1 (Miniflare/workerd) and the complete 34-migration schema. No mocks.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok,id} from './attendance-fixture.mjs';

const rev=1;
async function json(r){return {status:r.status,body:await r.json()};}

test('attendance authorization matrix, tenant isolation and no disclosure',async t=>{
  const f=await makeFixture(t,'att-authz');
  const a=await f.booking(),other=await f.booking({business:ids.bizB,catalogue:ids.catB,branch:ids.brB,resource:ids.resB});
  const body={expected_revision:rev,outcome:'attended'};
  const outcomes=()=>f.count('SELECT COUNT(*) n FROM booking_attendance_outcomes');
  // Revoke a session via the real logout route.
  assert.equal((await f.call('/api/v1/auth/logout','POST',undefined,tok.revoked)).status,200);
  const denied=[
    ['staff',tok.staffA,ids.bizA,a.id],
    ['expired',tok.expired,ids.bizA,a.id],
    ['revoked',tok.revoked,ids.bizA,a.id],
    ['other tenant owner on A',tok.ownerB,ids.bizA,a.id],
    ['owner A on B path',tok.ownerA,ids.bizB,other.id],
    ['owner B with A request id on B path',tok.ownerB,ids.bizB,a.id],
    ['owner A with B request id on A path',tok.ownerA,ids.bizA,other.id]
  ];
  for(const [label,token,biz,req] of denied){
    const r=await json(await f.record(biz,req,body,token));
    assert.equal(r.status,409,label);
    assert.deepEqual(r.body,{error:'request_unavailable_or_stale'},label+' must disclose nothing');
  }
  assert.equal((await f.record(ids.bizA,a.id,body,undefined)).status,401);
  assert.equal((await f.record(ids.bizA,a.id,body,'short')).status,401);
  assert.equal(await outcomes(),0);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action LIKE 'booking.attendance.%'"),0);
  // Staff and cross-tenant reads reveal nothing.
  for(const [token,biz] of [[tok.staffA,ids.bizA],[tok.ownerB,ids.bizA],[tok.expired,ids.bizA]]){
    const r=await json(await f.call('/api/v1/businesses/'+biz+'/commercial-requests/'+a.id,'GET',undefined,token));
    assert.ok([404,409].includes(r.status));
    assert.deepEqual(Object.keys(r.body),['error']);
  }
  // Owner and manager are authorized; manager is business-wide.
  const table=await f.booking({kind:'table',resource:ids.resT}),room=await f.booking({kind:'room',resource:ids.resR,branch:ids.brA2,state:'completed'});
  const o=await json(await f.record(ids.bizA,a.id,body,tok.ownerA));
  assert.equal(o.status,200);assert.equal(o.body.outcome,'attended');
  assert.equal((await json(await f.record(ids.bizA,table.id,{expected_revision:rev,outcome:'no_show',reason:'  Did not arrive  '},tok.managerA))).status,200);
  assert.equal((await json(await f.record(ids.bizA,room.id,body,tok.ownerA))).status,200);
  assert.equal(await outcomes(),3);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action LIKE 'booking.attendance.%'"),3);
  // Reason is trimmed and the actor is the server-resolved session user, never the caller.
  const row=await f.db.prepare('SELECT reason,recorded_by FROM booking_attendance_outcomes WHERE request_id=?').bind(table.id).first();
  assert.equal(row.reason,'Did not arrive');assert.equal(row.recorded_by,ids.managerA);
});

test('attendance validation, eligibility, duplicates and immutable lifecycle/financial state',async t=>{
  const f=await makeFixture(t,'att-validate');
  const ok=await f.booking();
  const status=async(r,data)=>(await f.record(ids.bizA,r,data,tok.ownerA)).status;
  // Malformed input never reaches the domain.
  for(const [label,data] of [
    ['invalid outcome',{expected_revision:1,outcome:'late'}],
    ['missing outcome',{expected_revision:1}],
    ['zero revision',{expected_revision:0,outcome:'attended'}],
    ['fractional revision',{expected_revision:1.5,outcome:'attended'}],
    ['string revision',{expected_revision:'1',outcome:'attended'}],
    ['blank reason',{expected_revision:1,outcome:'attended',reason:'   '}],
    ['oversized reason',{expected_revision:1,outcome:'no_show',reason:'x'.repeat(1001)}],
    ['control character reason',{expected_revision:1,outcome:'no_show',reason:'a\u0000b'}],
    ['numeric reason',{expected_revision:1,outcome:'no_show',reason:7}]
  ])assert.equal(await status(ok.id,data),400,label);
  assert.equal((await f.record(ids.bizA,ok.id,{expected_revision:1,outcome:'attended',recorded_by:ids.staffA},tok.ownerA)).status,400,'caller-supplied actor');
  assert.equal(await status('not-an-id',{expected_revision:1,outcome:'attended'}),404,'malformed id never matches a route');
  assert.equal(await f.count('SELECT COUNT(*) n FROM booking_attendance_outcomes'),0);
  // Boundary: exactly 1,000 code points is accepted.
  const edge=await f.booking();
  assert.equal(await status(edge.id,{expected_revision:1,outcome:'no_show',reason:'é'.repeat(1000)}),200);
  // Stale revision is rejected without side effects.
  const stale=await f.booking();
  assert.equal(await status(stale.id,{expected_revision:2,outcome:'attended'}),409);
  // Ineligible records: future, wrong state, wrong kind, unknown id.
  const bad=[
    await f.booking({start:f.ts+3600,end:f.ts+7200}),
    await f.booking({state:'cancelled'}),await f.booking({state:'rejected'}),await f.booking({state:'submitted'}),
    await f.booking({kind:'quote',state:'submitted'}),await f.booking({kind:'product',state:'confirmed'})
  ];
  for(const b of bad)assert.equal(await status(b.id,{expected_revision:1,outcome:'attended'}),409);
  assert.equal(await status(id(999999),{expected_revision:1,outcome:'attended'}),409);
  // No lifecycle, allocation, inventory, order or finance mutation by recording.
  const snap=async()=>JSON.stringify((await Promise.all([
    f.db.prepare('SELECT * FROM commercial_requests ORDER BY id').all(),
    f.db.prepare('SELECT * FROM pcom_service_allocations').all(),
    f.db.prepare('SELECT COUNT(*) n FROM inventory_events').first(),f.db.prepare('SELECT COUNT(*) n FROM inventory_reservations').first(),f.db.prepare('SELECT COUNT(*) n FROM inventory_stock').first(),
    f.db.prepare('SELECT COUNT(*) n FROM commerce_orders').first(),f.db.prepare('SELECT COUNT(*) n FROM order_finance_events').first(),
    f.db.prepare('SELECT COUNT(*) n FROM commercial_request_events').first()])).map(x=>x.results??x));
  const before=await snap();
  assert.equal(await status(ok.id,{expected_revision:1,outcome:'no_show',reason:'Customer absent'}),200);
  assert.equal(await snap(),before);
  // Duplicate recording (either outcome) is rejected; the record is permanent.
  assert.equal(await status(ok.id,{expected_revision:1,outcome:'no_show'}),409);
  assert.equal(await status(ok.id,{expected_revision:1,outcome:'attended'}),409);
  assert.equal(await f.db.prepare('SELECT outcome FROM booking_attendance_outcomes WHERE request_id=?').bind(ok.id).first('outcome'),'no_show');
  // A permanently recorded booking cannot be cancelled afterwards.
  const cancel=await f.call('/api/v1/businesses/'+ids.bizA+'/commercial-requests/'+ok.id,'POST',{action:'cancel',expected_revision:1},tok.ownerA);
  assert.equal(cancel.status,409);
  assert.equal(await f.db.prepare('SELECT state FROM commercial_requests WHERE id=?').bind(ok.id).first('state'),'confirmed');
  // Direct table mutation is impossible (immutability triggers).
  await assert.rejects(f.db.prepare("UPDATE booking_attendance_outcomes SET outcome='attended' WHERE request_id=?").bind(ok.id).run());
  await assert.rejects(f.db.prepare('DELETE FROM booking_attendance_outcomes WHERE request_id=?').bind(ok.id).run());
});

test('concurrent recording yields exactly one outcome and one audit row; failures roll back atomically',async t=>{
  const f=await makeFixture(t,'att-concurrent');
  const b=await f.booking();
  const calls=await Promise.all(Array.from({length:10},(_,i)=>f.record(ids.bizA,b.id,{expected_revision:1,outcome:i%2?'attended':'no_show'},i%2?tok.ownerA:tok.managerA)));
  const codes=calls.map(r=>r.status).sort();
  assert.equal(codes.filter(c=>c===200).length,1,JSON.stringify(codes));
  assert.equal(codes.filter(c=>c===409).length,9);
  assert.equal(await f.count('SELECT COUNT(*) n FROM booking_attendance_outcomes WHERE request_id=?',b.id),1);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE target_id=? AND action LIKE 'booking.attendance.%'",b.id),1);
  // Atomic rollback: a late failure in the batch leaves no audit row and no outcome.
  const r=await f.booking();
  await f.db.prepare("CREATE TRIGGER attendance_fail BEFORE INSERT ON booking_attendance_outcomes BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END").run();
  const failed=await f.record(ids.bizA,r.id,{expected_revision:1,outcome:'attended'},tok.ownerA);
  assert.equal(failed.status,503);
  assert.deepEqual(await failed.json(),{error:'storage_unavailable'});
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE target_id=?",r.id),0);
  assert.equal(await f.count('SELECT COUNT(*) n FROM booking_attendance_outcomes WHERE request_id=?',r.id),0);
  await f.db.prepare('DROP TRIGGER attendance_fail').run();
  assert.equal((await f.record(ids.bizA,r.id,{expected_revision:1,outcome:'attended'},tok.ownerA)).status,200);
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE target_id=?",r.id),1);
  // Every audit row corresponds to exactly one outcome (no orphans, no duplicates).
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit a WHERE a.action LIKE 'booking.attendance.%' AND NOT EXISTS(SELECT 1 FROM booking_attendance_outcomes o WHERE o.request_id=a.target_id AND o.recorded_by=a.actor_id)"),0);
});

test('merchant read model and customer tracking disclosure',async t=>{
  const f=await makeFixture(t,'att-disclosure');
  const done=await f.booking(),later=await f.booking({start:f.ts+3600,end:f.ts+7200}),cancelled=await f.booking({state:'cancelled'}),product=await f.booking({kind:'product'});
  const merchant=async(r,token=tok.ownerA)=>json(await f.call('/api/v1/businesses/'+ids.bizA+'/commercial-requests/'+r,'GET',undefined,token));
  const guest=async b=>json(await f.call('/api/v1/public/requests/'+b.id,'GET',undefined,b.secret));
  // Merchant states.
  assert.equal((await merchant(done.id)).body.attendance.status,'awaiting_recording');
  assert.equal((await merchant(done.id)).body.attendance.eligible,true);
  assert.equal((await merchant(later.id)).body.attendance.status,'not_yet_eligible');
  assert.equal((await merchant(cancelled.id)).body.attendance.status,'unavailable');
  assert.equal((await merchant(product.id)).body.attendance,undefined);
  // Customer: three-value disclosure, no merchant metadata, before and after recording.
  for(const b of [done,later,cancelled])assert.deepEqual((await guest(b)).body.attendance,{status:'not_recorded'});
  assert.equal((await guest(product)).body.attendance,undefined);
  const secretReason='INTERNAL-NOTE-do-not-disclose';
  assert.equal((await f.record(ids.bizA,done.id,{expected_revision:1,outcome:'no_show',reason:secretReason},tok.ownerA)).status,200);
  const g=await guest(done);
  assert.equal(g.status,200);assert.deepEqual(g.body.attendance,{status:'no_show'});
  const raw=JSON.stringify(g.body);
  for(const leak of [secretReason,ids.ownerA,'recorded_by','recorded_at','reason','ownera@example.invalid',tok.ownerA])assert.ok(!raw.includes(leak),'guest leak: '+leak);
  const m=(await merchant(done.id)).body.attendance;
  assert.deepEqual({status:m.status,outcome:m.outcome,reason:m.reason,permanent:m.permanent,role:m.recorded_by_role,eligible:m.eligible},{status:'no_show',outcome:'no_show',reason:secretReason,permanent:true,role:'owner',eligible:false});
  assert.ok(Number.isSafeInteger(m.recorded_at));
  // The merchant list carries status only, never the reason.
  const list=await json(await f.call('/api/v1/businesses/'+ids.bizA+'/commercial-requests','GET',undefined,tok.ownerA));
  assert.ok(!JSON.stringify(list.body).includes(secretReason));
  // Guest credentials can neither read merchant metadata nor run attendance commands.
  assert.ok([404,409,401].includes((await f.call('/api/v1/businesses/'+ids.bizA+'/commercial-requests/'+done.id,'GET',undefined,done.secret)).status));
  const cmd=await f.call('/api/v1/public/requests/'+later.id,'POST',{action:'record_attendance',expected_revision:1,outcome:'attended'},later.secret);
  assert.equal(cmd.status,400);
  assert.equal((await f.call('/api/v1/public/requests/'+later.id,'POST',{action:'record_attendance',expected_revision:1},later.secret)).status,409);
  assert.equal((await f.record(ids.bizA,later.id,{expected_revision:1,outcome:'attended'},later.secret)).status,401);
  // Another customer's key cannot read this booking; wrong key returns not found.
  assert.equal((await f.call('/api/v1/public/requests/'+done.id,'GET',undefined,later.secret)).status,404);
  // Visibility creates no penalty: state, revision, finance and orders are untouched.
  const req=await f.db.prepare('SELECT state,revision FROM commercial_requests WHERE id=?').bind(done.id).first();
  assert.deepEqual({...req},{state:'confirmed',revision:1});
  assert.equal(await f.count('SELECT COUNT(*) n FROM order_finance_events'),0);
  assert.equal(await f.count('SELECT COUNT(*) n FROM commerce_orders'),0);
  // Guest tracking of an unrelated customer's cancel path keeps working independent of attendance.
  assert.equal((await guest(later)).status,200);
});
