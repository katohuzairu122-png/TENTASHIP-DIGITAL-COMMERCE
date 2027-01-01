// TCDC-CUSTOMER-ORDER-R02K: real channel adapters (Resend email, Twilio-compatible SMS, VAPID Web Push). No network: every provider call goes to an injected fake fetch.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {emailAdapter,twilioSmsAdapter,webPushAdapter,vapidJwt,pushEndpointAllowed,notifierFromEnv} from './notification-providers-d1.mjs';
import {resendMailer,RESEND_FROM} from './resend-email-d1.mjs';
import {disabledMailer} from './email-d1.mjs';
import {makeFixture,ids,sha} from './attendance-fixture.mjs';
const SID='AC'+'a'.repeat(32),TOKEN='t'.repeat(32);
const fakeFetch=(status=201,log=[])=>{const f=async(u,o)=>{log.push({u,o});return {status,async arrayBuffer(){return new ArrayBuffer(0);}};};f.log=log;return f;};
async function vapidKeys(){const k=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);const priv=await crypto.subtle.exportKey('jwk',k.privateKey),raw=new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey));return {priv,pub:Buffer.from(raw).toString('base64url'),publicKey:k.publicKey};}

test('defaults: with no environment every channel is disabled; partial or malformed settings also stay disabled',async()=>{
  const off=notifierFromEnv({});assert.deepEqual(Object.values(off).map(a=>a.mode),['disabled','disabled','disabled']);
  const half=notifierFromEnv({TCDC_SMS_ENABLED:'true',TCDC_SMS_ACCOUNT_SID:'nope'},{});assert.equal(half.sms.mode,'disabled');
  assert.equal(notifierFromEnv({TCDC_PUSH_ENABLED:'true',TCDC_VAPID_PRIVATE_JWK:'{not json'}).push.mode,'disabled');
  assert.equal(notifierFromEnv({TCDC_EMAIL_NOTIFICATIONS_ENABLED:'true'},{mailer:disabledMailer}).email.mode,'disabled','a disabled mailer cannot be enabled by a flag');
  assert.equal(notifierFromEnv({TCDC_SMS_ENABLED:'yes',TCDC_SMS_ACCOUNT_SID:SID,TCDC_SMS_AUTH_TOKEN:TOKEN,TCDC_SMS_FROM:'+15550000001'}).sms.mode,'disabled','only the exact value true enables');
});

test('email: reuses the Resend mailer with the closed order_update purpose; plain text; idempotent per outbox row; outcomes map to retry classes',async()=>{
  const f=fakeFetch(200),mailer=resendMailer({apiKey:'re_'+'x'.repeat(24),baseUrl:'https://tentaship.uk',fetchImpl:f,retryDelayMs:1});
  const a=emailAdapter(mailer);assert.equal(a.mode,'provider');
  const m={to:'Buyer@Example.com',id:'ob1',kind:'order_accepted',subject:'Order update',text:'The Shop has accepted your order.\nOrder reference: ABC123\nOpen My orders on the device where you ordered.'};
  assert.equal((await a.send(m)).outcome,'accepted');
  const body=JSON.parse(f.log[0].o.body);assert.equal(body.to[0],'buyer@example.com');assert.equal(body.from,RESEND_FROM);assert.ok(!('html' in body)&&!('headers' in body));assert.equal(body.subject,'Order update');
  const key1=f.log[0].o.headers['Idempotency-Key'];await a.send(m);assert.equal(f.log[1].o.headers['Idempotency-Key'],key1,'a retry of the same outbox row reuses the provider key');
  await a.send({...m,id:'ob2'});assert.notEqual(f.log[2].o.headers['Idempotency-Key'],key1);
  // secrets or links never leave: a message with a link or a control character is refused before any request
  const n=f.log.length;assert.equal((await a.send({...m,text:'see https://evil.example/x'})).outcome,'permanent_failure');assert.equal((await a.send({...m,subject:'x\u0000y'})).outcome,'permanent_failure');assert.equal(f.log.length,n);
  for(const [status,out] of [[429,'transient_failure'],[503,'transient_failure'],[422,'permanent_failure']]){const x=emailAdapter(resendMailer({apiKey:'re_'+'x'.repeat(24),baseUrl:'https://tentaship.uk',fetchImpl:fakeFetch(status),retryDelayMs:1}));assert.equal((await x.send(m)).outcome,out,String(status));}
  assert.equal((await emailAdapter(resendMailer({apiKey:'re_'+'x'.repeat(24),baseUrl:'https://tentaship.uk',fetchImpl:fakeFetch(200),allow:new Set(['other@example.com'])})).send(m)).outcome,'permanent_failure','an address outside the restricted allow-list is never sent to');
});

test('sms: Twilio-compatible request shape, fixed host, strict inputs, status mapping',async()=>{
  const f=fakeFetch(201),a=twilioSmsAdapter({accountSid:SID,authToken:TOKEN,from:'+15550000001',fetchImpl:f});
  assert.equal((await a.send({to:'+256700000001',text:'The Shop says your order is ready.'})).outcome,'accepted');
  const c=f.log[0];assert.equal(c.u,'https://api.twilio.com/2010-04-01/Accounts/'+SID+'/Messages.json');assert.equal(c.o.method,'POST');assert.equal(c.o.redirect,'manual');
  assert.equal(c.o.headers.Authorization,'Basic '+Buffer.from(SID+':'+TOKEN).toString('base64'));
  const p=new URLSearchParams(c.o.body);assert.equal(p.get('To'),'+256700000001');assert.equal(p.get('From'),'+15550000001');assert.match(p.get('Body'),/ready/);
  assert.equal((await a.send({to:'0700000001',text:'x'})).outcome,'permanent_failure');assert.equal(f.log.length,1,'a bad number makes no request');
  for(const [s,o] of [[429,'transient_failure'],[500,'transient_failure'],[400,'permanent_failure'],[401,'permanent_failure']])assert.equal((await twilioSmsAdapter({accountSid:SID,authToken:TOKEN,from:'+15550000001',fetchImpl:fakeFetch(s)}).send({to:'+256700000001',text:'x'})).outcome,o);
  assert.equal((await twilioSmsAdapter({accountSid:SID,authToken:TOKEN,from:'+15550000001',fetchImpl:async()=>{throw Error('net');}}).send({to:'+256700000001',text:'x'})).outcome,'transient_failure');
  assert.throws(()=>twilioSmsAdapter({accountSid:'bad',authToken:TOKEN,from:'+15550000001'}),/sms_misconfigured/);
  assert.throws(()=>twilioSmsAdapter({accountSid:SID,authToken:TOKEN,from:'+15550000001',baseUrl:'http://plain.example'}),/sms_misconfigured/);
  const env={TCDC_SMS_ENABLED:'true',TCDC_SMS_ACCOUNT_SID:SID,TCDC_SMS_AUTH_TOKEN:TOKEN,TCDC_SMS_FROM:'+15550000001'};assert.equal(notifierFromEnv(env,{fetchImpl:f}).sms.mode,'provider');
});

test('web push: VAPID JWT is a valid ES256 signature; payload-less request; endpoint allow-list; status mapping',async()=>{
  const {priv,pub,publicKey}=await vapidKeys(),f=fakeFetch(201),a=webPushAdapter({publicKey:pub,privateJwk:priv,subject:'mailto:ops@example.invalid',fetchImpl:f});
  const ep='https://fcm.googleapis.com/fcm/send/abc123';assert.equal((await a.send({to:ep,id:'x'})).outcome,'accepted');
  const c=f.log[0];assert.equal(c.u,ep);assert.equal(c.o.body,undefined,'no payload: nothing about the order crosses the push service');assert.equal(c.o.redirect,'manual');assert.equal(c.o.headers.TTL,'3600');
  const m=/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(c.o.headers.Authorization);assert.ok(m,'VAPID header shape');assert.equal(m[4],pub);
  const claims=JSON.parse(Buffer.from(m[2],'base64url'));assert.equal(claims.aud,'https://fcm.googleapis.com');assert.equal(claims.sub,'mailto:ops@example.invalid');assert.ok(claims.exp>Date.now()/1000&&claims.exp<=Date.now()/1000+86400);
  assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,Buffer.from(m[3],'base64url'),new TextEncoder().encode(m[1]+'.'+m[2])),'signature verifies with the public key');
  assert.ok(!JSON.stringify(c).includes(priv.d),'the private key never leaves');
  for(const bad of ['http://fcm.googleapis.com/x','https://evil.example/x','https://user:pw@fcm.googleapis.com/x','https://fcm.googleapis.com:8443/x','https://push.example.invalid/x','https://169.254.169.254/x'])assert.equal(pushEndpointAllowed(bad),false,bad);
  for(const ok of ['https://fcm.googleapis.com/fcm/send/a','https://updates.push.services.mozilla.com/wpush/v2/a','https://web.push.apple.com/a','https://wns2-par02p.notify.windows.com/w/a'])assert.equal(pushEndpointAllowed(ok),true,ok);
  const n=f.log.length;assert.equal((await a.send({to:'https://evil.example/x'})).outcome,'permanent_failure');assert.equal(f.log.length,n,'an endpoint outside the allow-list makes no request');
  for(const [s,o] of [[410,'permanent_failure'],[404,'permanent_failure'],[403,'permanent_failure'],[429,'transient_failure'],[503,'transient_failure']])assert.equal((await webPushAdapter({publicKey:pub,privateJwk:priv,subject:'mailto:ops@example.invalid',fetchImpl:fakeFetch(s)}).send({to:ep})).outcome,o,String(s));
  assert.throws(()=>webPushAdapter({publicKey:'short',privateJwk:priv,subject:'mailto:a@b.cd'}),/push_misconfigured/);
  const jwt=await vapidJwt({privateJwk:{kty:'EC',crv:'P-256',x:priv.x,y:priv.y,d:priv.d},subject:'mailto:a@b.cd',audience:'https://x.example',now:()=>1000});assert.equal(JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).exp,1000+12*3600);
  const env={TCDC_PUSH_ENABLED:'true',TCDC_VAPID_PUBLIC_KEY:pub,TCDC_VAPID_PRIVATE_JWK:JSON.stringify(priv),TCDC_VAPID_SUBJECT:'mailto:ops@example.invalid'};assert.equal(notifierFromEnv(env).push.mode,'provider');
});

test('integration: push subscription needs no code, the public config exposes only the public key, and a state change sends a payload-less push',async t=>{
  const {priv,pub}=await vapidKeys(),f=fakeFetch(201);
  const notifier={...notifierFromEnv({}),push:webPushAdapter({publicKey:pub,privateJwk:priv,subject:'mailto:ops@example.invalid',fetchImpl:f})};
  const fx=await makeFixture(t,'ntf-prov',{notifier});
  const oid='a'.repeat(32),secret=('b'.repeat(64)),est={totals:[{currency:'UGX',amount_minor:3000,minor_unit_digits:0}],lines:[{name:'Coffee',quantity:1,subtotal_minor:3000,currency:'UGX'}]};
  await fx.db.prepare("INSERT INTO commerce_orders VALUES (?,?,?,?,'store',?,1,?,?,?,'ctx','submitted',1,?,?)").bind(oid,ids.bizA,ids.catA,ids.brA1,ids.catA,sha(secret),sha(oid+'p'),JSON.stringify(est),Math.floor(Date.now()/1000),Math.floor(Date.now()/1000)).run();
  const cfg=await fx.call('/api/v1/public/notifications/config','GET');assert.equal(cfg.status,200);const cb=await cfg.json();assert.equal(cb.push.public_key,pub);assert.ok(!JSON.stringify(cb).includes(priv.d));
  const off=await makeFixture(t,'ntf-prov-off',{notifier:notifierFromEnv({})});assert.equal((await (await off.call('/api/v1/public/notifications/config','GET')).json()).push,null);
  const bad=await fx.call('/api/v1/public/orders/'+oid+'/notifications','POST',{channel:'push',destination:'https://evil.example/x',consent:true},secret);assert.equal(bad.status,400,'endpoint outside the push services is refused');
  const ok=await fx.call('/api/v1/public/orders/'+oid+'/notifications','POST',{channel:'push',destination:'https://fcm.googleapis.com/fcm/send/xyz',consent:true},secret);
  assert.equal(ok.status,201);const b=await ok.json();assert.equal(b.status,'on');assert.equal(b.destination,'this device');
  assert.equal(f.log.length,0,'subscribing sends nothing');
  await fx.db.prepare("UPDATE commerce_orders SET state='accepted',revision=revision+1 WHERE id=?").bind(oid).run();
  const {dispatchDue}=await import('./notifications-d1.mjs');const r=await dispatchDue(fx.db,notifier);assert.equal(r.sent,1);
  assert.equal(f.log.length,1);assert.equal(f.log[0].u,'https://fcm.googleapis.com/fcm/send/xyz');assert.equal(f.log[0].o.body,undefined);
  assert.equal((await fx.db.prepare("SELECT adapter,outcome FROM notification_receipts").first()).outcome,'accepted');
});
