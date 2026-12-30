// Owner-run administrator provisioning, activation, authority enable and recovery, end to end on a synthetic local D1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
import {buildPlan,reissueVerificationQuery} from '../../scripts/staging-exec-admin/plan.mjs';
import {render,literal} from '../../scripts/staging-exec-admin/recording-d1.mjs';
const base32=(s)=>{const a='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let v=0,b=0;const o=[];for(const c of s){v=(v<<5)|a.indexOf(c);b+=5;if(b>=8){b-=8;o.push((v>>>b)&255);}}return Buffer.from(o);};
const otp=(seed,n)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');};
test('literal rendering is injection-safe and strict',()=>{
  assert.equal(literal("o'brien"),"'o''brien'");assert.equal(literal(null),'NULL');assert.equal(literal(7),'7');
  assert.throws(()=>literal('a\u0000b'));assert.throws(()=>literal(1.5));assert.throws(()=>render('? ?',[1]));
});
test('owner-run provisioning to a working console, then recovery',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'adminaccess'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const custody=randomBytes(32);let ipn=0;const app=createD1Application({db,custody,environment:'test',origin:()=>'fixture'+(ipn++%50)});
  const call=async(p,d,tok,m)=>{const r=await app(new Request('http://127.0.0.1'+p,{method:m??(d===undefined?'GET':'POST'),headers:{...(tok?{Authorization:'Bearer '+tok}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})}));return {status:r.status,body:await r.json()};};
  const apply=async(p)=>{await db.batch(p.statements.map(s=>db.prepare(s)));return p.plan;};
  const email='owner@example.invalid',pw1='synthetic-owner-pass-1',pw2='synthetic-owner-pass-2';
  // All canonical administration and governance page URLs serve the corresponding shell.
  for(const path of ['/platform','/platform/profile','/platform/settings','/platform/administrators','/platform/businesses','/platform/verification','/platform/publication-reviews','/platform/lifecycle','/platform/reports','/platform/customer-cases','/platform/announcements','/platform/promotions','/platform/media','/platform/incidents','/platform/audit','/platform/infrastructure','/platform/governance','/platform/governance/incidents','/platform/governance/privacy','/platform/governance/policies','/platform/governance/audit']){
    const get=await app(new Request('http://127.0.0.1'+path));assert.equal(get.status,200,path);assert.match(get.headers.get('content-type'),/text\/html/);assert.match(await get.text(),/Administrator access/);
    const head=await app(new Request('http://127.0.0.1'+path,{method:'HEAD'}));assert.equal(head.status,200);assert.equal(await head.text(),'');
    assert.equal((await app(new Request('http://127.0.0.1'+path,{method:'POST'}))).status,405);
  }
  assert.equal((await app(new Request('http://127.0.0.1/platform/not-a-workspace'))).status,404);
  // No account yet: a clear generic failure, nothing leaked, and the public posture is readable.
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw1,code:'123456'})).status,401);
  assert.deepEqual((await call('/api/v1/institutional/status')).body,{named_authority:false,legacy_access_available:false});
  // 1. owner issues the account (hashes only in SQL).
  const issue=await buildPlan('issue',[email,'Platform owner','operator']);
  assert.ok(!issue.sql.includes(issue.plan.secret.value),'token must not appear in the applied SQL');
  const p1=await apply(issue);const id=p1.expected.id;
  assert.equal(await db.prepare('SELECT state FROM institutional_accounts WHERE id=?').bind(id).first('state'),'pending_enrollment');
  // 2. replace an exposed pending token. Two plans at the same revision may
  // race; only the winning token is valid and may be revealed by the owner tool.
  const replace=await buildPlan('reissue',[id,'1']), stale=await buildPlan('reissue',[id,'1']);
  assert.notEqual(replace.plan.secret.value,p1.secret.value);
  assert.ok(!replace.sql.includes(replace.plan.secret.value));
  await apply(replace);await apply(stale);
  assert.equal(await db.prepare(reissueVerificationQuery(replace.plan)).first('matched'),1);
  assert.equal(await db.prepare(reissueVerificationQuery(stale.plan)).first('matched'),0);
  assert.equal(await db.prepare('SELECT count(*) n FROM institutional_accounts WHERE email=?').bind(email).first('n'),1);
  assert.equal((await call('/api/v1/institutional/enrollment/confirm',{enrollment:p1.secret.value,password:pw1})).status,400);
  assert.equal((await call('/api/v1/institutional/enrollment/confirm',{enrollment:replace.plan.secret.value,password:pw1})).status,200);
  assert.equal((await call('/api/v1/institutional/enrollment/confirm',{enrollment:replace.plan.secret.value,password:pw1})).status,400);
  const after=await buildPlan('reissue',[id,'3']);await apply(after);
  assert.equal(await db.prepare(reissueVerificationQuery(after.plan)).first('matched'),0,'activated account must not be reissued');
  // password is not valid for sign-in until MFA exists; operator authority is also off.
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw1,code:'123456'})).status,401);
  // 3. owner authorizes MFA setup, owner sets up the authenticator.
  const auth=await apply(await buildPlan('authorize',[id]));
  const setup=await call('/api/v1/institutional/mfa/start',{email,password:pw1,authorization:auth.secret.value});assert.equal(setup.status,200);
  const seed=base32(setup.body.seed_base32),n=Math.floor(Date.now()/30000);
  assert.equal((await call('/api/v1/institutional/mfa/confirm',{email,password:pw1,confirmation:setup.body.confirmation,code:otp(seed,n)})).status,200);
  // 4. sign in with MFA; authority is not on yet, so platform reads are refused; only an operator can switch it on.
  const login=await call('/api/v1/institutional/login',{email,password:pw1,code:otp(seed,n+1)});assert.equal(login.status,200);const tok=login.body.access_token;
  assert.equal(login.body.platform_authority,false);
  assert.equal((await call('/api/v1/platform/controls',undefined,tok)).status,403);
  assert.equal((await call('/api/v1/institutional/authority/activate',{},undefined)).status,401);
  const on=await call('/api/v1/institutional/authority/activate',{},tok);assert.equal(on.status,200);assert.equal(on.body.mode,'named_mfa_v1');
  assert.equal((await call('/api/v1/institutional/authority/activate',{},tok)).status,409);
  assert.deepEqual((await call('/api/v1/institutional/status')).body,{named_authority:true,legacy_access_available:false});
  assert.equal((await call('/api/v1/platform/controls',undefined,tok)).status,200);
  assert.equal((await call('/api/v1/platform/publication-reviews',undefined,tok)).status,200);
  assert.equal((await call('/api/v1/platform/audit',undefined,tok)).status,200);
  // Owner delegation is not inherited from the existing operator role.
  assert.equal((await call('/api/v1/institutional/owner/administrators',undefined,tok)).status,403);
  await db.prepare("INSERT INTO system_metadata VALUES('institutional_owner_account_id',?)").bind(id).run(); // synthetic custody binding
  const owners=await call('/api/v1/institutional/owner/administrators',undefined,tok);assert.equal(owners.status,200);assert.equal(owners.body.owner_account_id,id);
  assert.equal((await call('/api/v1/institutional/owner/administrators',undefined)).status,401);
  assert.equal((await call('/api/v1/institutional/owner/administrators/change',{action:'revoke',account_id:id,expected_revision:3,reason:'self revoke test',password:pw1,code:'000000'},tok)).status,403);
  // This new access-provider workspace is not activated by either production composition.
  for(const env of ['restricted-production','public-production']){
    const prod=createD1Application({db,custody,environment:env,origin:()=> 'fixture',authorizeStaging:async()=> (env==='restricted-production'?'access:':'public:')+'a'.repeat(64)});
    const got=await prod(new Request('https://example.invalid/api/v1/institutional/owner/administrators',{headers:{Authorization:'Bearer '+tok}}));assert.equal(got.status,404);
  }

  const resetLimits=()=>db.prepare("DELETE FROM auth_limits").run();  // test harness only: the per-account limit (10 per 15 min) is exercised elsewhere
  await resetLimits();
  // 5. forgotten password: owner-run recovery keeps the authenticator, removes the old password and sessions, audit logged.
  const rec=await buildPlan('recover',[id,String(await db.prepare('SELECT revision FROM institutional_accounts WHERE id=?').bind(id).first('revision'))]);await apply(rec);
  assert.equal((await call('/api/v1/platform/controls',undefined,tok)).status,401,'old session must end');
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw1,code:'000000'})).status,401,'old password must stop working');
  assert.equal((await call('/api/v1/institutional/enrollment/confirm',{enrollment:rec.plan.secret.value,password:pw2})).status,200);
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw2,code:'000000'})).status,401,'recovered password alone is not enough');
  // The replay fence only accepts a counter above the last one used, within one step of now: wait for the next 30 s window.
  while(Math.floor(Date.now()/30000)<n+1)await new Promise(r=>setTimeout(r,500));
  const again=await call('/api/v1/institutional/login',{email,password:pw2,code:otp(seed,n+2)});assert.equal(again.status,200);
  assert.equal((await call('/api/v1/platform/controls',undefined,again.body.access_token)).status,200);
  await resetLimits();
  // 6. lost authenticator: factor removed, full re-enrolment required, never a bypass.
  const dev=await buildPlan('recover-device',[id,String(await db.prepare('SELECT revision FROM institutional_accounts WHERE id=?').bind(id).first('revision'))]);await apply(dev);
  assert.equal(await db.prepare('SELECT count(*) n FROM institutional_mfa_factors WHERE account_id=?').bind(id).first('n'),0);
  assert.equal((await call('/api/v1/institutional/enrollment/confirm',{enrollment:dev.plan.secret.value,password:pw1})).status,200);
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw1,code:'000000'})).status,401,'no factor, no sign-in');
  const a2=await apply(await buildPlan('authorize',[id]));const s2=await call('/api/v1/institutional/mfa/start',{email,password:pw1,authorization:a2.secret.value});assert.equal(s2.status,200);
  const seed2=base32(s2.body.seed_base32),m=Math.floor(Date.now()/30000);assert.notDeepEqual(seed2,seed);
  assert.equal((await call('/api/v1/institutional/mfa/confirm',{email,password:pw1,confirmation:s2.body.confirmation,code:otp(seed2,m)})).status,200);
  assert.equal((await call('/api/v1/institutional/login',{email,password:pw1,code:otp(seed2,m+1)})).status,200);
  // audit trail: events recorded for every owner-run and holder action, with no secrets.
  const ev=(await db.prepare('SELECT action FROM institutional_identity_events WHERE account_id=? ORDER BY revision').bind(id).all()).results.map(r=>r.action);
  assert.deepEqual(ev,['account.issue','account.reissue','account.enrollment_confirm','account.recover_password','account.enrollment_confirm','account.recover_device','account.enrollment_confirm']);
  // a merchant session can never be used as an institutional credential.
  const merchant=await call('/api/v1/pcom/register',{account_name:'M',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',business_name:'Zed',request_key:'z'.repeat(32),email:'m@example.invalid',password:'synthetic-merchant-pass'});
  const ml=await call('/api/v1/auth/login',{email:'m@example.invalid',password:'synthetic-merchant-pass'});
  if(ml.status===200){assert.equal((await call('/api/v1/platform/controls',undefined,ml.body.access_token)).status,401);assert.equal((await call('/api/v1/institutional/authority/activate',{},ml.body.access_token)).status,401);}
});

test('administrator sign-in lasts 24 hours and can be resumed after a reload until sign out',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',d1Databases:{DB:'admin-resume'}});t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const custody=randomBytes(32),app=createD1Application({db,custody,environment:'test',origin:()=>'resume'});
  const send=(path,headers={},data)=>app(new Request('http://127.0.0.1/api/v1/institutional/'+path,{method:'POST',headers:{...headers,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
  const id='7'.repeat(32),seed=randomBytes(20),password='synthetic-resume-pass',salt=randomBytes(16),ts=Math.floor(Date.now()/1000);
  const hash=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',custody,nonce);
  c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
  await db.batch([db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(id,'resume@example.invalid','Resume','operator',hash,ts),db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(id,Array.from(sealed),ts)]);
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const mac=createHmac('sha1',seed).update(counter).digest(),o=mac[19]&15;
  const login=await send('login',{},{email:'resume@example.invalid',password,code:String((mac.readUInt32BE(o)&0x7fffffff)%1000000).padStart(6,'0')});
  assert.equal(login.status,200);const token=(await login.json()).access_token,set=login.headers.get('set-cookie');
  assert.match(set,/^tcdc_admin=tcdc_inst_/);assert.match(set,/HttpOnly/);assert.match(set,/SameSite=Strict/);assert.match(set,/Max-Age=86400/);
  assert.equal(await db.prepare('SELECT expires_at-issued_at n FROM institutional_sessions').first('n'),86400);
  const cookie={Cookie:'tcdc_admin='+token};
  assert.equal((await send('session/resume',cookie)).status,400);                       // the non-simple header is required
  const back=await send('session/resume',{...cookie,'X-TCDC-Resume':'1'});assert.deepEqual(await back.json(),{resumed:true,access_token:token});
  assert.deepEqual(await (await send('session/resume',{'X-TCDC-Resume':'1'})).json(),{resumed:false});
  const out=await send('logout',{Authorization:'Bearer '+token},{});assert.equal(out.status,200);assert.match(out.headers.get('set-cookie'),/^tcdc_admin=;.*Max-Age=0/);
  assert.deepEqual(await (await send('session/resume',{...cookie,'X-TCDC-Resume':'1'})).json(),{resumed:false});
});
