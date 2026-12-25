// TCDC-UAT-04 session policy (migration 0044): 8 h absolute lifetime, 1 h inactivity window, recent-authentication gate. Synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
const cred={email:'policy-merchant@example.invalid',password:'synthetic-policy-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function world(t,name){
  const f=await makeFixture(t,name,{custody:randomBytes(32)});
  const req=(p,{method='GET',data,token}={})=>f.app(new Request('http://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined}));
  assert.equal((await req('/api/v1/pcom/register',{method:'POST',data:{...base,business_name:'Policy Cafe',request_key:'b'.repeat(32),...cred}})).status,201);
  const login=async()=>(await (await req('/api/v1/auth/login',{method:'POST',data:cred})).json()).access_token;
  const hash=async tk=>{const {hashToken}=await import('./commercial-d1.mjs');return hashToken(tk);};
  const row=async tk=>f.db.prepare('SELECT s.expires_at idle,l.* FROM sessions s JOIN session_lifetimes l ON l.token_hash=s.token_hash WHERE s.token_hash=?').bind(await hash(tk)).first();
  return {f,req,login,row,hash};
}
const now=()=>Math.floor(Date.now()/1000);
test('every new session gets an eight-hour ceiling and a first authentication stamp',async t=>{
  const {login,row}=await world(t,'sp-create');const tk=await login(),r=await row(tk);
  assert.equal(r.absolute_expires_at-r.started_at,28800);assert.equal(r.idle-r.started_at,3600);assert.ok(Math.abs(r.reauthenticated_at-r.started_at)<=1);
});
test('activity slides the inactivity deadline but never past the eight-hour ceiling; fresh sessions are not rewritten',async t=>{
  const {f,req,login,row,hash}=await world(t,'sp-slide');const tk=await login(),h=await hash(tk);
  const before=(await row(tk)).idle;await req('/api/v1/pcom/account',{token:tk});assert.equal((await row(tk)).idle,before,'no write inside five minutes of the last slide');
  await f.db.prepare('UPDATE sessions SET expires_at=unixepoch()+600 WHERE token_hash=?').bind(h).run();
  assert.equal((await req('/api/v1/pcom/account',{token:tk})).status,200);
  const slid=(await row(tk)).idle;assert.ok(slid>=now()+3590&&slid<=now()+3601,'idle window restored to one hour');
  await f.db.prepare('UPDATE session_lifetimes SET absolute_expires_at=unixepoch()+1200 WHERE token_hash=?').bind(h).run();
  await f.db.prepare('UPDATE sessions SET expires_at=unixepoch()+600 WHERE token_hash=?').bind(h).run();
  await req('/api/v1/pcom/account',{token:tk});const capped=await row(tk);assert.ok(capped.idle<=capped.absolute_expires_at,'never beyond the ceiling');assert.ok(capped.idle<=now()+1201);
});
test('an idle session and a session past its ceiling are refused, and an expired session is never revived',async t=>{
  const {f,req,login,row,hash}=await world(t,'sp-expire');const tk=await login(),h=await hash(tk);
  await f.db.prepare('UPDATE sessions SET expires_at=unixepoch()-1 WHERE token_hash=?').bind(h).run();
  assert.equal((await req('/api/v1/pcom/account',{token:tk})).status,401);assert.ok((await row(tk)).idle<now(),'touching an expired session does not extend it');
  const t2=await login(),h2=await hash(t2);
  await f.db.prepare('UPDATE session_lifetimes SET absolute_expires_at=unixepoch()+2 WHERE token_hash=?').bind(h2).run();
  await f.db.prepare('UPDATE sessions SET expires_at=unixepoch()+1000 WHERE token_hash=?').bind(h2).run();
  assert.equal((await req('/api/v1/pcom/account',{token:t2})).status,200);
  await new Promise(r=>setTimeout(r,2300));
  assert.equal((await req('/api/v1/pcom/account',{token:t2})).status,401,'the eight-hour ceiling ends the session even with constant activity');
});
test('sensitive actions need a password confirmation within ten minutes',async t=>{
  const {f,req,login,hash}=await world(t,'sp-reauth');const tk=await login(),h=await hash(tk);
  await f.db.prepare('UPDATE session_lifetimes SET reauthenticated_at=unixepoch()-700 WHERE token_hash=?').bind(h).run();
  assert.equal((await req('/api/v1/auth/session/status',{token:tk})).status,200);
  const s=await (await req('/api/v1/auth/session/status',{token:tk})).json();assert.equal(s.recently_confirmed,false);assert.equal(s.idle_timeout_seconds,3600);assert.equal(s.maximum_session_seconds,28800);
  const blocked=await req('/api/v1/auth/sessions/revoke-all',{method:'POST',data:{},token:tk});assert.equal(blocked.status,403);assert.deepEqual(await blocked.json(),{error:'reauthentication_required'});
  assert.equal((await req('/api/v1/auth/session/reauthenticate',{method:'POST',data:{password:'wrong-password-123'},token:tk})).status,401);
  assert.equal((await req('/api/v1/auth/sessions/revoke-all',{method:'POST',data:{},token:tk})).status,403,'a wrong password changes nothing');
  assert.equal((await req('/api/v1/auth/session/reauthenticate',{method:'POST',data:{password:cred.password},token:tk})).status,200);
  assert.equal((await (await req('/api/v1/auth/session/status',{token:tk})).json()).recently_confirmed,true);
  assert.equal((await req('/api/v1/auth/sessions/revoke-all',{method:'POST',data:{},token:tk})).status,200);
  assert.equal((await req('/api/v1/auth/session/status',{token:tk})).status,401,'revocation ends the session and removes its lifetime row');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM session_lifetimes l WHERE NOT EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=l.token_hash)').first()).n,0,'no orphan lifetime rows');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM session_lifetimes').first()).n,(await f.db.prepare('SELECT COUNT(*) n FROM sessions').first()).n);
});
test('confirmation belongs to one session and cannot be borrowed; anonymous callers get nothing',async t=>{
  const {f,req,login,hash}=await world(t,'sp-scope');const a=await login(),b=await login();
  await f.db.prepare('UPDATE session_lifetimes SET reauthenticated_at=unixepoch()-700').run();
  assert.equal((await req('/api/v1/auth/session/reauthenticate',{method:'POST',data:{password:cred.password},token:a})).status,200);
  assert.equal((await (await req('/api/v1/auth/session/status',{token:b})).json()).recently_confirmed,false,'the other session is still unconfirmed');
  assert.equal((await req('/api/v1/auth/session/reauthenticate',{method:'POST',data:{password:cred.password}})).status,401);
  assert.equal((await req('/api/v1/auth/session/status')).status,401);
  assert.ok(await hash(a)!==await hash(b));
});
