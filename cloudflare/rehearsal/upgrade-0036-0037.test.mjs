// NEW-TDC-07-R01: upgrade rehearsal 0036 -> 0037 on a local Miniflare D1 holding synthetic data. No remote database is touched.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
import {passwordHash} from './identity-d1.mjs';
import {hashToken} from './commercial-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('upgrade 0036 -> 0037 keeps sessions and factors, enforces mandatory MFA for privileged accounts and blocks a rolled-back runtime from bypassing a factor',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'up37'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  const migs=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
  const apply=m=>db.batch(m.statements.map(s=>db.prepare(s)));
  for(const m of migs.filter(m=>m.name<'0037'))await apply(m);
  const has=async n=>!!(await db.prepare("SELECT 1 x FROM sqlite_master WHERE name=?").bind(n).first());
  assert.ok(!(await has('merchant_mfa_policy'))&&!(await has('sessions_require_mfa_proof')),'pre-upgrade schema lacks 0037');
  const P='legacy-synthetic-pass-1',h=await passwordHash(P),biz='b'.repeat(32);
  const U={owner:'1'.repeat(32),withFactor:'2'.repeat(32),staff:'3'.repeat(32)};
  const tokens={owner:randomBytes(32).toString('base64url'),withFactor:randomBytes(32).toString('base64url')};
  await db.batch([
    db.prepare("INSERT INTO businesses(id,name,created_at) VALUES (?,?,unixepoch())").bind(biz,'Legacy shop'),db.prepare("INSERT INTO branches VALUES (?,?,?,'UTC')").bind('c'.repeat(32),biz,'Branch'),
    ...Object.entries({owner:'owner',withFactor:'owner',staff:'staff'}).flatMap(([k,role])=>[db.prepare('INSERT INTO users VALUES (?,?,?,unixepoch())').bind(U[k],k+'@example.invalid',h),db.prepare('INSERT INTO memberships VALUES (?,?,?,?)').bind(biz,U[k],role,role==='staff'?'c'.repeat(32):null)]),
    db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+3600)').bind(await hashToken(tokens.owner),U.owner),
    db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+3600)').bind(await hashToken(tokens.withFactor),U.withFactor),
  ]);
  await db.prepare("INSERT INTO merchant_mfa_factors(user_id,state,encrypted_seed,last_counter,created_at,confirmed_at) VALUES (?,'confirmed',?,0,unixepoch(),unixepoch())").bind(U.withFactor,new Uint8Array(49)).run();
  await apply(migs.find(m=>m.name.startsWith('0037')));
  for(const n of ['merchant_mfa_policy','merchant_mfa_enrol_sessions','merchant_mfa_login_proofs','merchant_mfa_custody_events','account_recovery_noise','sessions_require_mfa_proof'])assert.ok(await has(n),n);
  assert.equal(await db.prepare('SELECT enforce_privileged FROM merchant_mfa_policy WHERE id=1').first('enforce_privileged'),1,'enforcement default ON');
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM sessions').first('n')),2,'existing sessions untouched');
  // Rolled-back (pre-0037) runtime: inserting a session for a factor holder without a proof is refused by the database itself.
  await assert.rejects(db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+60)').bind(await hashToken(randomBytes(32).toString('base64url')),U.withFactor).run(),/mfa_proof_required/);
  await db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+60)').bind(await hashToken(randomBytes(32).toString('base64url')),U.staff).run();
  // Current runtime: privileged account without a factor is limited to enrolment only; staff signs in normally.
  const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'up37'});
  const call=(p,m,b,tok)=>app(new Request('http://127.0.0.1'+p,{method:m,headers:{...(b?{'Content-Type':'application/json'}:{}),...(tok?{Authorization:'Bearer '+tok}:{})},...(b?{body:JSON.stringify(b)}:{})}));
  const o=await J(await call('/api/v1/auth/login','POST',{email:'owner@example.invalid',password:P}));
  assert.equal(o.status,200);assert.equal(o.body.scope,'mfa_enrolment_only');
  assert.equal((await call('/api/v1/businesses/'+biz+'/booking-resources','GET',null,o.body.access_token)).status,404,'enrolment token has no business authority');
  const s=await J(await call('/api/v1/auth/login','POST',{email:'staff@example.invalid',password:P}));assert.equal(s.status,200);assert.notEqual(s.body.scope,'mfa_enrolment_only');
  const f=await J(await call('/api/v1/auth/login','POST',{email:'withFactor@example.invalid',password:P}));assert.equal(f.status,401,'factor holder must present a code');
});
