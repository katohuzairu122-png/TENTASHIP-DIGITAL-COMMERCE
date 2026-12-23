// NEW-TDC-06: migration upgrade rehearsal. A local D1 at 0034 holding synthetic data is upgraded through 0035 and 0036.
// Each migration is applied as one atomic batch. This is a local Miniflare rehearsal; no remote database is touched.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createD1Application} from './application-d1.mjs';
import {randomBytes} from 'node:crypto';
import {passwordHash} from './identity-d1.mjs';
import {hashToken} from './commercial-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
test('upgrade 0034 -> 0036 preserves accounts and sessions, adds recovery and MFA, and an existing account keeps working without MFA',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'upgrade'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  const migs=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
  const apply=m=>db.batch(m.statements.map(s=>db.prepare(s)));
  for(const m of migs.filter(m=>m.name<'0035'))await apply(m);
  const tables=async()=>new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results.map(r=>r.name));
  assert.ok(!(await tables()).has('account_challenges')&&!(await tables()).has('merchant_mfa_factors'),'pre-upgrade schema lacks the new tables');
  const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'upgrade'});
  const call=(p,m,b,tok)=>app(new Request('http://127.0.0.1'+p,{method:m,headers:{...(b?{'Content-Type':'application/json'}:{}),...(tok?{Authorization:'Bearer '+tok}:{})},...(b?{body:JSON.stringify(b)}:{})}));
  const E='legacy@example.invalid',P='legacy-synthetic-pass-1';
  // Pre-upgrade state written directly (the 0036-aware application cannot run against a 0034 schema, by design).
  const uid='a'.repeat(32),before=randomBytes(32).toString('base64url');
  await db.batch([db.prepare('INSERT INTO users VALUES (?,?,?,unixepoch())').bind(uid,E,await passwordHash(P)),db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+3600)').bind(await hashToken(before),uid)]);
  const users=(await db.prepare('SELECT id,email,password_hash FROM users').all()).results;
  // Upgrade, one atomic batch per migration, in order.
  for(const m of migs.filter(m=>m.name>='0035'))await apply(m);
  assert.deepEqual((await db.prepare('SELECT id,email,password_hash FROM users').all()).results,users,'accounts untouched');
  const after=await tables();for(const n of ['account_challenges','account_verifications','account_security_events','merchant_mfa_factors','merchant_mfa_recovery_codes','merchant_mfa_events'])assert.ok(after.has(n),n);
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
  assert.equal((await J(await call('/api/v1/auth/account','GET',null,before))).body.mfa.enrolled,false,'pre-upgrade session still valid');
  assert.equal((await J(await call('/api/v1/auth/login','POST',{email:E,password:P}))).status,200,'existing account signs in without MFA');
});
