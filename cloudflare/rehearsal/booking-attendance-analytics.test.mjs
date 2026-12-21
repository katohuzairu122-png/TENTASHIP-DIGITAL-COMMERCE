// F: tenant-scoped attendance analytics on the real authenticated route and real D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok} from './attendance-fixture.mjs';
import {localMidnight} from './booking-attendance-analytics-d1.mjs';

const iso=ms=>new Date(ms).toISOString().slice(0,10);
const DAY=86400;

test('local midnight honours branch timezone, including DST zones',()=>{
  assert.equal(localMidnight(2026,1,1,'UTC'),Date.UTC(2026,0,1)/1000);
  assert.equal(localMidnight(2026,1,1,'Asia/Tokyo'),Date.UTC(2026,0,1)/1000-9*3600);
  assert.equal(localMidnight(2026,7,1,'America/New_York'),Date.UTC(2026,6,1)/1000+4*3600);
  assert.equal(localMidnight(2026,1,1,'America/New_York'),Date.UTC(2026,0,1)/1000+5*3600);
});

test('attendance analytics: accuracy, filters, timezone basis, zero denominators, isolation and bounds',async t=>{
  const f=await makeFixture(t,'att-analytics');
  const today=Math.floor(Date.UTC(...(d=>[d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()])(new Date()))/1000);
  const D=today-3*DAY; // UTC midnight of day D
  const at=(base,h,m=0)=>base+h*3600+m*60;
  async function add(o,outcome){
    const b=await f.booking(o);
    if(outcome)await f.db.prepare('INSERT INTO booking_attendance_outcomes VALUES (?,?,?,?,1,NULL,?)').bind(o.business??ids.bizA,b.id,outcome,o.business===ids.bizB?ids.ownerB:ids.ownerA,f.ts).run();
    return b;
  }
  const ends=(h,base=D)=>({start:at(base,h)-1800,end:at(base,h)});
  // Branch A1 (UTC): appointments and a table.
  for(const [outcome] of [['attended'],['attended'],['attended'],['no_show'],[null],[null]])await add({...ends(12)},outcome);
  await add({kind:'table',resource:ids.resT,...ends(13)},'attended');
  await add({kind:'table',resource:ids.resT,state:'completed',...ends(14)},null);
  // Excluded: out of range, cancelled, future.
  await add({...ends(12,D-10*DAY)},'attended');
  await add({state:'cancelled',...ends(12)},null);
  await add({start:f.ts+3600,end:f.ts+7200},null);
  // Branch A2 (Asia/Tokyo, UTC+9): rooms. Base rows end 12:00 JST on day D-1 (03:00 UTC).
  const room={kind:'room',resource:ids.resR,branch:ids.brA2};
  await add({...room,...ends(3,D-DAY)},'attended');await add({...room,...ends(3,D-DAY)},'attended');await add({...room,...ends(3,D-DAY)},'no_show');
  // Boundary: 23:30 JST on D (14:30 UTC D) belongs to D; 00:30 JST on D+1 (15:30 UTC D) belongs to D+1.
  await add({...room,start:at(D,14,30)-1800,end:at(D,14,30)},null);
  await add({...room,start:at(D,15,30)-1800,end:at(D,15,30)},null);
  // Another tenant: must never be counted.
  await add({business:ids.bizB,catalogue:ids.catB,branch:ids.brB,resource:ids.resB,...ends(12)},'attended');
  const q=(data,token=tok.ownerA,biz=ids.bizA)=>f.call('/api/v1/businesses/'+biz+'/attendance-analytics','POST',data,token);
  const ok=async(data,token,biz)=>{const r=await q(data,token,biz);assert.equal(r.status,200,JSON.stringify(await r.clone().json()));return r.json();};
  const range={from:iso((D-2*DAY)*1000),to:iso((D+2*DAY)*1000)};
  // Overall (all three bookings kinds, both branches).
  const all=await ok(range);
  assert.deepEqual(all.indicators,{eligible:13,recorded:8,attended:6,no_show:2,awaiting:5,attendance_rate:{status:'available',value:75},no_show_rate:{status:'available',value:25},recording_coverage:{status:'available',value:61.54}});
  assert.equal(all.basis,'scheduled_end_time_branch_timezone');
  assert.equal(all.customer_data,false);assert.equal(all.penalties_applied,false);
  assert.deepEqual(all.by_kind.map(k=>[k.kind,k.eligible,k.attended,k.no_show,k.awaiting]),[['appointment',6,3,1,2],['room',5,2,1,2],['table',2,1,0,1]]);
  assert.deepEqual(all.by_branch.map(b=>[b.branch_id===ids.brA1?'A1':'A2',b.eligible,b.recorded]),[['A1',8,5],['A2',5,3]]);
  // Filters.
  const appt=await ok({...range,kind:'appointment'});
  assert.deepEqual([appt.indicators.eligible,appt.indicators.recorded,appt.indicators.attendance_rate.value,appt.indicators.recording_coverage.value],[6,4,75,66.67]);
  const a2=await ok({...range,branch_id:ids.brA2});assert.deepEqual([a2.indicators.eligible,a2.indicators.attended],[5,2]);
  const awaiting=await ok({...range,outcome:'awaiting'});
  assert.deepEqual([awaiting.indicators.eligible,awaiting.indicators.recorded,awaiting.indicators.attendance_rate.status,awaiting.indicators.recording_coverage.value],[5,0,'unavailable',0]);
  const att=await ok({...range,outcome:'attended'});assert.deepEqual([att.indicators.eligible,att.indicators.recording_coverage.value],[6,100]);
  const ns=await ok({...range,outcome:'no_show',kind:'room',branch_id:ids.brA2});assert.deepEqual([ns.indicators.eligible,ns.indicators.no_show_rate.value,ns.indicators.attendance_rate.value],[1,100,0]);
  // Timezone basis: Tokyo day D contains only the 23:30 JST booking; UTC branch unaffected.
  const day={from:iso(D*1000),to:iso(D*1000)};
  const tokyoD=await ok({...day,branch_id:ids.brA2});assert.equal(tokyoD.indicators.eligible,1);
  const tokyoNext=await ok({from:iso((D+DAY)*1000),to:iso((D+DAY)*1000),branch_id:ids.brA2});assert.equal(tokyoNext.indicators.eligible,1);
  // Zero denominators are unavailable, never zero or NaN.
  const empty=await ok({from:iso((D-40*DAY)*1000),to:iso((D-35*DAY)*1000)});
  assert.deepEqual(empty.indicators,{eligible:0,recorded:0,attended:0,no_show:0,awaiting:0,attendance_rate:{status:'unavailable',value:null},no_show_rate:{status:'unavailable',value:null},recording_coverage:{status:'unavailable',value:null}});
  assert.deepEqual(empty.by_kind,[]);
  // No customer-level disclosure.
  const raw=JSON.stringify(all);
  const rows=await f.db.prepare('SELECT id,request_hash FROM commercial_requests').all();
  for(const r of rows.results)assert.ok(!raw.includes(r.id)&&!raw.includes(r.request_hash));
  assert.ok(!/recorded_by|reason|customer_name|phone/.test(raw));
  // Tenant isolation: business B sees only its own booking; A is not leaked.
  const b=await ok(range,tok.ownerB,ids.bizB);assert.equal(b.indicators.eligible,1);assert.equal(b.by_branch[0].branch_id,ids.brB);
  for(const [label,token,biz] of [['owner B on A',tok.ownerB,ids.bizA],['owner A on B',tok.ownerA,ids.bizB],['staff',tok.staffA,ids.bizA],['expired',tok.expired,ids.bizA]]){
    const r=await q(range,token,biz);assert.equal(r.status,404,label);assert.deepEqual(await r.json(),{error:'not_found'},label);
  }
  assert.equal((await q(range,null)).status,401);
  assert.equal((await q(range,tok.managerA)).status,200);
  // Cross-business and malformed branch selection.
  for(const bad of [ids.brB,"x' OR '1'='1",'0'.repeat(32)]){const r=await q({...range,branch_id:bad});assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'invalid_analytics_filter'});}
  // Server-side validation and bounds.
  for(const [label,data] of [
    ['bad date',{from:'2026-13-01',to:'2026-13-02'}],['non-date',{from:'today',to:'today'}],['reversed',{from:range.to,to:range.from}],
    ['over 92 days',{from:iso((D-100*DAY)*1000),to:iso(D*1000)}],['bad kind',{...range,kind:'quote'}],['bad outcome',{...range,outcome:'late'}],['year range',{from:'1999-01-01',to:'1999-01-02'}]
  ])assert.equal((await q(data)).status,400,label);
  assert.equal((await q({...range,extra:1})).status,400);
  assert.equal((await q({from:range.from})).status,400);
  assert.equal((await f.call('/api/v1/businesses/'+ids.bizA+'/attendance-analytics?from=x','POST',range,tok.ownerA)).status,400);
  assert.equal((await q({from:iso((D-91*DAY)*1000),to:iso(D*1000)})).status,200,'exactly 92 days is accepted');
  // Read-only: analytics wrote nothing.
  assert.equal(await f.count("SELECT COUNT(*) n FROM identity_audit WHERE action LIKE '%attendance%'"),0);
});
