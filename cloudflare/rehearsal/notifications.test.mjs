// TCDC-CUSTOMER-ORDER-R02K: notification outbox, consent, verification, de-duplication, retry and provider gate. Synthetic adapters only; no network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok,sha} from './attendance-fixture.mjs';
import {syntheticAdapter,disabledNotifier,dispatchDue,backoff,render} from './notifications-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0');
const est={totals:[{currency:'UGX',amount_minor:3000,minor_unit_digits:0}],lines:[{name:'Secret Coffee',quantity:1,subtotal_minor:3000,currency:'UGX'}]};
let n=7000;const ts=()=>Math.floor(Date.now()/1000);
async function world(t,name,notifier){
  const f=await makeFixture(t,name,{notifier});
  const order=async(b=ids.bizA)=>{const oid=id(++n),secret=(oid+oid).slice(0,64);
    await f.db.prepare("INSERT INTO commerce_orders VALUES (?,?,?,?,'store',?,1,?,?,?,'ctx','submitted',1,?,?)").bind(oid,b,b===ids.bizA?ids.catA:ids.catB,b===ids.bizA?ids.brA1:ids.brB,b===ids.bizA?ids.catA:ids.catB,sha(secret),sha(oid+'p'),JSON.stringify(est),ts(),ts()).run();return {id:oid,secret};};
  const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
  const api=(o,p,m='GET',d,s=o.secret)=>f.call('/api/v1/public/orders/'+o.id+'/notifications'+p,m,d,s).then(J);
  return {f,order,api};
}
const codeOf=sink=>/is (\d{6})\./.exec(sink.at(-1).text)[1];
const setState=(f,o,s)=>f.db.prepare("UPDATE commerce_orders SET state=?,revision=revision+1 WHERE id=?").bind(s,o.id).run();
const outbox=(f,o)=>f.db.prepare("SELECT event,status,attempts FROM notification_outbox WHERE order_id=? ORDER BY created_at,event").bind(o.id).all().then(r=>r.results);

test('provider gate: with no adapter every channel is unavailable and nothing is stored',async t=>{
  const w=await world(t,'ntf-off',disabledNotifier()),o=await w.order();
  const r=await w.api(o,'','POST',{channel:'email',destination:'a@example.invalid',consent:true});assert.equal(r.status,409);assert.equal(r.body.error,'channel_unavailable');
  assert.equal((await w.f.db.prepare("SELECT COUNT(*) n FROM order_notification_subscriptions").first()).n,0);
  const l=await w.api(o,'');assert.equal(l.status,200);assert.ok(l.body.channels.every(c=>c.available===false&&c.status==='off'));
});

test('consent, verification, masking, wrong key, guess cap',async t=>{
  const sink=[],w=await world(t,'ntf-consent',{email:syntheticAdapter('email',sink),sms:syntheticAdapter('sms',sink),push:disabledNotifier().push}),o=await w.order(),other=await w.order();
  assert.equal((await w.api(o,'','POST',{channel:'email',destination:'a@example.invalid',consent:false})).status,400,'consent is required');
  assert.equal((await w.api(o,'','POST',{channel:'email',destination:'not-an-address',consent:true})).status,400);
  assert.equal((await w.api(o,'','POST',{channel:'sms',destination:'0771234567',consent:true})).status,400,'E.164 only');
  assert.equal((await w.api(o,'','POST',{channel:'push',destination:'https://push.example.invalid/x',consent:true})).status,409,'push adapter disabled');
  assert.equal((await w.api(o,'','POST',{channel:'email',destination:'a@example.invalid',consent:true},other.secret)).status,404,'another order key cannot subscribe');
  assert.equal((await w.api(o,'','POST',{channel:'email',destination:'a@example.invalid',consent:true},'0'.repeat(64))).status,404,'wrong key');
  const sub=await w.api(o,'','POST',{channel:'email',destination:'Alice@Example.invalid',consent:true});assert.equal(sub.status,201);assert.equal(sub.body.destination,'a***@example.invalid');
  assert.equal(sink.length,1);assert.equal(sink[0].to,'alice@example.invalid');assert.ok(!sink[0].text.includes(o.secret),'no tracking key in a message');
  assert.equal((await w.api(o,'')).body.channels.find(c=>c.channel==='email').status,'needs_code');
  // unverified destinations receive nothing
  await setState(w.f,o,'accepted');assert.equal((await outbox(w.f,o)).length,0);
  const good=codeOf(sink),bad=String((Number(good)+1)%1000000).padStart(6,'0');
  assert.equal((await w.api(o,'/verify','POST',{channel:'email',code:bad})).status,400);
  assert.equal((await w.api(o,'/verify','POST',{channel:'email',code:good},other.secret)).status,404);
  assert.equal((await w.api(o,'/verify','POST',{channel:'email',code:good})).body.status,'on');
  assert.equal((await w.api(o,'/verify','POST',{channel:'email',code:good})).status,400,'a code works once');
  // guess cap: a fresh code cannot be brute-forced
  const o2=await w.order();await w.api(o2,'','POST',{channel:'sms',destination:'+256700000001',consent:true});const real=codeOf(sink);
  const wrong=String((Number(real)+7)%1000000).padStart(6,'0');let okCount=0;
  for(let i=0;i<12;i++)if((await w.api(o2,'/verify','POST',{channel:'sms',code:wrong})).status===200)okCount++;
  assert.equal(okCount,0);assert.equal((await w.api(o2,'/verify','POST',{channel:'sms',code:real})).status,400,'locked after the attempt ceiling, even with the right code');
});

test('outbox: created in the state-change transaction, de-duplicated, sent once, receipts append-only, message body is minimal',async t=>{
  const sink=[],w=await world(t,'ntf-flow',{email:syntheticAdapter('email',sink),sms:disabledNotifier().sms,push:disabledNotifier().push}),o=await w.order();
  await w.api(o,'','POST',{channel:'email',destination:'c@example.invalid',consent:true});await w.api(o,'/verify','POST',{channel:'email',code:codeOf(sink)});sink.length=0;
  await setState(w.f,o,'accepted');await setState(w.f,o,'in_progress');await setState(w.f,o,'accepted');   // same state again: de-duplicated
  assert.deepEqual((await outbox(w.f,o)).map(x=>x.event).sort(),['accepted','in_progress']);
  const notifier={email:syntheticAdapter('email',sink),sms:disabledNotifier().sms,push:disabledNotifier().push};
  assert.deepEqual(await dispatchDue(w.f.db,notifier),{claimed:2,sent:2,retried:0,dead:0,suppressed:0});
  assert.equal(sink.length,2);for(const m of sink){assert.ok(!m.text.includes(o.secret)&&!m.text.includes('Secret Coffee')&&!/UGX|3000/.test(m.text),'no key, item or price in an external message');assert.match(m.text,/Order reference: [0-9A-F]{6}/);}
  assert.deepEqual(await dispatchDue(w.f.db,notifier),{claimed:0,sent:0,retried:0,dead:0,suppressed:0},'nothing is sent twice');
  await assert.rejects(()=>w.f.db.prepare("UPDATE notification_receipts SET outcome='accepted'").run(),/immutable/);await assert.rejects(()=>w.f.db.prepare("DELETE FROM notification_receipts").run(),/immutable/);
  assert.equal((await w.f.db.prepare("SELECT COUNT(*) n FROM notification_receipts WHERE outcome='accepted'").first()).n,2);
  const s=await w.f.call('/api/v1/businesses/'+ids.bizA+'/notifications/summary','GET',undefined,tok.ownerA).then(r=>r.json());assert.equal(s.counts.sent,2);assert.ok(!JSON.stringify(s).includes('c@example'));
  assert.equal((await w.f.call('/api/v1/businesses/'+ids.bizB+'/notifications/summary','GET',undefined,tok.ownerA)).status,404,'tenant scoped');
});

test('retry with back-off, dead after five attempts, permanent failure, revocation and closed channels',async t=>{
  const sink=[],ok=syntheticAdapter('email',sink),w=await world(t,'ntf-retry',{email:ok,sms:disabledNotifier().sms,push:disabledNotifier().push}),o=await w.order();
  await w.api(o,'','POST',{channel:'email',destination:'d@example.invalid',consent:true});await w.api(o,'/verify','POST',{channel:'email',code:codeOf(sink)});
  await setState(w.f,o,'ready');
  const flaky={email:syntheticAdapter('email',[],{fail:'transient'}),sms:disabledNotifier().sms,push:disabledNotifier().push};
  let clock=ts();const now=()=>clock;
  const seen=[];for(let i=0;i<5;i++){seen.push(await dispatchDue(w.f.db,flaky,{now}));clock+=backoff(i+1)+1;}
  assert.deepEqual(seen.map(x=>[x.retried,x.dead]),[[1,0],[1,0],[1,0],[1,0],[0,1]]);
  assert.equal((await outbox(w.f,o))[0].status,'dead');assert.equal((await w.f.db.prepare("SELECT COUNT(*) n FROM notification_receipts").first()).n,5);
  // not due yet: back-off is honoured
  const o2=await w.order();await w.api(o2,'','POST',{channel:'email',destination:'e@example.invalid',consent:true});await w.api(o2,'/verify','POST',{channel:'email',code:codeOf(sink)});await setState(w.f,o2,'accepted');
  const t0=ts();await dispatchDue(w.f.db,flaky,{now:()=>t0});assert.equal((await dispatchDue(w.f.db,flaky,{now:()=>t0+1})).claimed,0,'waits for back-off');
  // permanent failure: dead immediately; revoked subscription: suppressed, nothing sent
  const o3=await w.order();await w.api(o3,'','POST',{channel:'email',destination:'f@example.invalid',consent:true});await w.api(o3,'/verify','POST',{channel:'email',code:codeOf(sink)});await setState(w.f,o3,'rejected');
  const perm={email:syntheticAdapter('email',[],{fail:'permanent'}),sms:disabledNotifier().sms,push:disabledNotifier().push};
  const o4=await w.order();await w.api(o4,'','POST',{channel:'email',destination:'g@example.invalid',consent:true});await w.api(o4,'/verify','POST',{channel:'email',code:codeOf(sink)});await setState(w.f,o4,'ready');
  assert.equal((await w.api(o4,'/revoke','POST',{channel:'email'})).body.status,'off');before:sink.length=0;
  const r=await dispatchDue(w.f.db,perm,{now:()=>ts()+10});assert.equal(r.dead,1);assert.equal(r.suppressed,1);assert.equal(sink.length,0);
  assert.deepEqual(await dispatchDue(w.f.db,disabledNotifier(),{now:()=>ts()+10000}).then(x=>x.sent),0);
  assert.ok(render('ready','Bakery','ABC123').text.includes('ready'));assert.throws(()=>render('bogus','x','y'),/invalid_event/);
});
