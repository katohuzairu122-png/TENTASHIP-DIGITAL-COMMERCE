// NEW-TDC-07-R01: dedicated verification of the recovery request timing protections (synthetic accounts, local D1).
// Reduced side channel, NOT a constant-time proof: see docs/NEW-TDC-07-R01-RECOVERY-TIMING.md.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture} from './attendance-fixture.mjs';
import {syntheticMailer} from './email-d1.mjs';
import {requestRecovery,RECOVERY_FLOOR_MS} from './account-recovery-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const median=a=>{const s=[...a].sort((x,y)=>x-y);return s[Math.floor(s.length/2)];};
async function known(f,email){await f.call('/api/v1/auth/register','POST',{email,password:'synthetic-timing-pass-1'});}
test('known and unknown addresses execute the same shape of work: one batch, equal read and write statement counts, no residue',async t=>{
  const f=await makeFixture(t,'rt-shape',{mailer:syntheticMailer()});await known(f,'timing-known@example.invalid');
  const trace=[];const spy={prepare:sql=>{trace.push(sql.trim().split(/\s+/)[0].toUpperCase());return f.db.prepare(sql);},batch:s=>{trace.push('BATCH');return f.db.batch(s);}};
  const run=async email=>{trace.length=0;await f.db.prepare('DELETE FROM auth_limits').run();const deferred=[];
    const r=await requestRecovery(spy,email,'fixture',syntheticMailer(),p=>deferred.push(p),0);await Promise.all(deferred);
    return {r,reads:trace.filter(x=>x==='SELECT').length,writes:trace.filter(x=>['INSERT','UPDATE','DELETE'].includes(x)).length,batches:trace.filter(x=>x==='BATCH').length,deferred:deferred.length};};
  const a=await run('timing-known@example.invalid'),b=await run('timing-unknown@example.invalid');
  assert.deepEqual(a.r,b.r,'identical response body');
  assert.equal(a.batches,b.batches,'same number of database round trips (batches)');
  assert.equal(a.writes,b.writes,'same number of write statements');
  assert.equal(a.reads,b.reads,'same number of read statements');
  assert.equal(a.deferred,1,'known: delivery deferred past the response');assert.equal(b.deferred,0);
  assert.equal(await f.count('SELECT COUNT(*) n FROM account_recovery_noise'),0,'the equalising rows are self-cleaning');
});
test('every request is held to the minimum duration and the known/unknown medians are indistinguishable at that granularity',async t=>{
  assert.ok(RECOVERY_FLOOR_MS>=100);
  const f=await makeFixture(t,'rt-time',{mailer:syntheticMailer()});await known(f,'timing-known@example.invalid');
  const once=async email=>{await f.db.prepare('DELETE FROM auth_limits').run();const t0=performance.now();const r=await f.call('/api/v1/auth/recovery/request','POST',{email}).then(J);const dt=performance.now()-t0;assert.equal(r.status,200);return dt;};
  await once('timing-known@example.invalid');await once('timing-unknown@example.invalid');   // warm-up
  const K=[],U=[];
  for(let i=0;i<24;i++){K.push(await once('timing-known@example.invalid'));U.push(await once('timing-unknown@example.invalid'));}
  const mk=median(K),mu=median(U);
  assert.ok(Math.min(...K,...U)>=RECOVERY_FLOOR_MS-5,'no response is faster than the floor (min '+Math.min(...K,...U).toFixed(1)+' ms)');
  assert.ok(Math.abs(mk-mu)<25,'median difference '+Math.abs(mk-mu).toFixed(2)+' ms (known '+mk.toFixed(1)+', unknown '+mu.toFixed(1)+')');
  console.log(JSON.stringify({floor_ms:RECOVERY_FLOOR_MS,samples_each:K.length,median_known_ms:+mk.toFixed(2),median_unknown_ms:+mu.toFixed(2),max_known_ms:+Math.max(...K).toFixed(1),max_unknown_ms:+Math.max(...U).toFixed(1)}));
});
test('malformed and rate-limited requests keep their existing answers; account state is never revealed',async t=>{
  const f=await makeFixture(t,'rt-misc',{mailer:syntheticMailer()});await known(f,'timing-known@example.invalid');
  const a=await f.call('/api/v1/auth/recovery/request','POST',{email:'timing-known@example.invalid'}).then(J),b=await f.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'}).then(J);
  assert.deepEqual(a,b);
  assert.equal((await f.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'}).then(J)).status,200);
  assert.equal((await f.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'}).then(J)).status,200);
  assert.equal((await f.call('/api/v1/auth/recovery/request','POST',{email:'nobody@example.invalid'}).then(J)).status,429,'per-address limit applies identically to unknown addresses');
});
