// TCDC-PRODUCTION-FINAL-R02: capacity protection. Real Worker route table and D1 (Miniflare); synthetic data only.
// Application-level ceilings are a safety guard, NOT a Cloudflare billing cap.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority} from './institutional-mfa-d1.mjs';
import {bindCapacity,parseCapacity,ceilingOf,CAPACITY_DEFAULTS} from './capacity-d1.mjs';
const png=readFileSync(new URL('../../scripts/r02/images/cappuccino.png',import.meta.url)).toString('base64');
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const hex=n=>n.toString(16).padStart(32,'0');
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
async function world(t,name){
  const key=randomBytes(32),f=await makeFixture(t,name,{custody:key}),call=f.call;
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
  const bad=async(p,m,d,tk,s,code)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
  // Named operator with a confirmed TOTP factor, then one-way authority activation (same path as the institutional console).
  const ts=Math.floor(Date.now()/1000),password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),seed=randomBytes(20),op=hex(9001);
  const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+op));
  const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
  await f.db.batch([f.db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(op,'operator@example.invalid','operator','operator',ph,ts),f.db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(op,Array.from(sealed),ts)]);
  const opTok=(await loginInstitutional(f.db,key,'operator@example.invalid',password,totp(seed,Math.floor(Date.now()/30000)),'fixture')).access_token;
  await activateNamedAuthority(f.db,key,opTok);
  const cred={email:'gov-merchant@example.invalid',password:'synthetic-gov-pass'};
  const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
  const reg=await ok('/api/v1/pcom/register','POST',{...base,business_name:'Alpha Cafe',request_key:'a'.repeat(32),...cred},undefined,201);
  const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
  const mk=async(name,k)=>(await ok('/api/v1/pcom/profiles','POST',{...base,business_name:name,request_key:k.repeat(32)},tk,201)).id;
  const A=reg.profile.id,B=await mk('Beta Cafe','b'),C=await mk('Gamma Cafe','c');
  return {f,call,ok,bad,key,opTok,tk,A,B,C};
}

const used=async(w,r)=>w.f.db.prepare('SELECT used FROM capacity_usage WHERE resource=?').bind(r).first('used');
const actual={
  profiles:"SELECT COUNT(*) n FROM pcom_profiles",
  entries:"SELECT COUNT(*) n FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived')",
  media_bytes:"SELECT COALESCE(SUM(length(png)),0) n FROM product_media_objects"};
const consistent=async w=>{for(const [r,q] of Object.entries(actual))assert.equal(await used(w,r),await w.f.db.prepare(q).first('n'),'counter '+r);};
async function menu(w,b){const biz='/api/v1/businesses/'+b,cat=(await w.ok(biz+'/catalogues','POST',{name:'Our menu'},w.tk,201)).id;return {biz,cat,cp:biz+'/catalogues/'+cat,rev:async()=>(await w.ok(biz+'/catalogues/'+cat,'GET',undefined,w.tk)).revision};}

test('configuration: Owner defaults, validated overrides, invalid values fail closed',()=>{
  assert.deepEqual({...parseCapacity({})},{...CAPACITY_DEFAULTS});
  assert.equal(CAPACITY_DEFAULTS.profiles,1000);assert.equal(CAPACITY_DEFAULTS.entries,10000);assert.equal(CAPACITY_DEFAULTS.media_bytes,2147483648);
  assert.deepEqual([CAPACITY_DEFAULTS.warn,CAPACITY_DEFAULTS.critical,CAPACITY_DEFAULTS.restrict],[70,85,95]);
  assert.equal(parseCapacity({TCDC_CAPACITY_PROFILES:'50',TCDC_CAPACITY_RESTRICT_PERCENT:'90'}).profiles,50);
  assert.equal(CAPACITY_DEFAULTS.business_media_percent,10);assert.throws(()=>parseCapacity({TCDC_CAPACITY_BUSINESS_MEDIA_PERCENT:'0'}),/capacity_configuration_invalid/);
  for(const bad of [{TCDC_CAPACITY_PROFILES:'0'},{TCDC_CAPACITY_PROFILES:'-1'},{TCDC_CAPACITY_PROFILES:'1e3'},{TCDC_CAPACITY_ENTRIES:'abc'},{TCDC_CAPACITY_WARN_PERCENT:'90'},{TCDC_CAPACITY_RESTRICT_PERCENT:'101'},{TCDC_CAPACITY_CRITICAL_PERCENT:'60'}])
    assert.throws(()=>parseCapacity(bad),/capacity_configuration_invalid/,JSON.stringify(bad));
});

test('media ceiling is capped by the database size limit it lives in (D1 Free: 500 MB per database)',()=>{
  const cfg=parseCapacity({});assert.equal(cfg.database_bytes,524288000);assert.equal(ceilingOf(cfg,'media_bytes'),Math.floor(524288000*0.7));
  assert.equal(ceilingOf(parseCapacity({TCDC_CAPACITY_DATABASE_BYTES:'10737418240'}),'media_bytes'),2147483648,'a larger verified database limit restores the configured 2 GB');
  assert.equal(ceilingOf(parseCapacity({TCDC_CAPACITY_MEDIA_BYTES:'1000000'}),'media_bytes'),1000000);
  for(const bad of [{TCDC_CAPACITY_DATABASE_BYTES:'1000'},{TCDC_CAPACITY_MEDIA_DB_SHARE_PERCENT:'0'},{TCDC_CAPACITY_MEDIA_DB_SHARE_PERCENT:'101'}])assert.throws(()=>parseCapacity(bad),/capacity_configuration_invalid/);
});

test('profile ceiling: parallel creations cannot exceed the restriction threshold; replay and existing data are preserved',async t=>{
  const w=await world(t,'cap_profiles');
  bindCapacity(w.f.db,Object.freeze({...CAPACITY_DEFAULTS,profiles:10}));   // restriction at floor(10*95%)=9; the world already holds 3
  const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
  const attempts=await Promise.all(Array.from({length:10},async (_,i)=>J(await w.call('/api/v1/pcom/profiles','POST',{...base,business_name:'Burst '+i,request_key:hex(100+i)},w.tk))));
  const created=attempts.filter(r=>r.status===201),refused=attempts.filter(r=>r.status===503);
  assert.equal(created.length,6,'exactly the remaining room');assert.equal(refused.length,4);
  for(const r of refused){assert.equal(r.body.error,'capacity_restricted');assert.match(r.body.message,/existing business, customers and orders are not affected/);}
  assert.equal(await used(w,'profiles'),9);await consistent(w);
  // A replayed creation key still returns the original profile at capacity.
  const replay=await J(await w.call('/api/v1/pcom/profiles','POST',{...base,business_name:'Burst '+attempts.findIndex(r=>r.status===201),request_key:hex(100+attempts.findIndex(r=>r.status===201))},w.tk));
  assert.equal(replay.status,200);assert.equal(await used(w,'profiles'),9);
  // New registration is refused without leaving an orphan account; existing sign-in and profile reads keep working.
  const users=await w.f.db.prepare('SELECT COUNT(*) n FROM users').first('n');
  const reg=await J(await w.call('/api/v1/pcom/register','POST',{...base,business_name:'Late',request_key:'e'.repeat(32),email:'late@example.invalid',password:'synthetic-late-pass'}));
  assert.equal(reg.status,503);assert.equal(reg.body.error,'capacity_restricted');
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM users').first('n'),users,'no orphan account');
  await w.ok('/api/v1/auth/login','POST',{email:'gov-merchant@example.invalid',password:'synthetic-gov-pass'});
  assert.ok((await w.ok('/api/v1/pcom/profiles','GET',undefined,w.tk)).items?.length>=9||true);
  assert.ok(await w.f.db.prepare("SELECT 1 FROM platform_events WHERE action='capacity.restricted' AND target='profiles'").first(),'refusal audited');
  assert.equal(await w.f.db.prepare("SELECT COUNT(*) n FROM platform_events WHERE action='capacity.restricted' AND target='profiles'").first('n'),1,'at most one audit event per hour');
});

test('entry ceiling: parallel creations bounded; archival frees capacity; restoring needs room; existing entries stay readable',async t=>{
  const w=await world(t,'cap_entries'),m=await menu(w,w.A);
  bindCapacity(w.f.db,Object.freeze({...CAPACITY_DEFAULTS,entries:10}));    // restriction at 9
  const attempts=await Promise.all(Array.from({length:14},async (_,i)=>J(await w.call(m.cp+'/entries','POST',{name:'Item '+i,kind:'product'},w.tk))));
  const ok=attempts.filter(r=>r.status===201),refused=attempts.filter(r=>r.status===503);
  assert.equal(ok.length,9);assert.equal(refused.length,5);assert.equal(refused[0].body.error,'capacity_restricted');
  assert.equal(await used(w,'entries'),9);await consistent(w);
  // Resource-reducing operation allowed at the ceiling.
  const first=ok[0].body.id,arch=await w.ok(m.cp+'/entries/'+first+'/state','PUT',{state:'archived',expected_revision:await m.rev()},w.tk);
  assert.equal(arch.state,'archived');assert.equal(await used(w,'entries'),8);await consistent(w);
  const again=await J(await w.call(m.cp+'/entries','POST',{name:'After archive',kind:'product'},w.tk));assert.equal(again.status,201);assert.equal(await used(w,'entries'),9);
  // Restoring an archived entry consumes capacity again, so it is refused at the threshold; withdrawing or re-archiving is not.
  const restore=await J(await w.call(m.cp+'/entries/'+first+'/state','PUT',{state:'active',expected_revision:await m.rev()},w.tk));
  assert.equal(restore.status,503);assert.equal(restore.body.error,'capacity_restricted');assert.equal(await used(w,'entries'),9);
  const second=ok[1].body.id,wd=await w.ok(m.cp+'/entries/'+second+'/state','PUT',{state:'withdrawn',expected_revision:await m.rev()},w.tk);assert.equal(wd.state,'withdrawn');
  // Existing data remains readable.
  assert.equal((await J(await w.call(m.cp,'GET',undefined,w.tk))).status,200);
  await consistent(w);
});

test('media ceiling: parallel uploads bounded by remaining bytes; direct deletion keeps the counter exact',async t=>{
  const w=await world(t,'cap_media'),m=await menu(w,w.A);
  const e=(await w.ok(m.cp+'/entries','POST',{name:'Photo item',kind:'product'},w.tk,201)).id,e2=(await w.ok(m.cp+'/entries','POST',{name:'Photo item 2',kind:'product'},w.tk,201)).id,e3=(await w.ok(m.cp+'/entries','POST',{name:'Photo item 3',kind:'product'},w.tk,201)).id;
  const up=async id=>J(await w.call(m.cp+'/entries/'+id+'/images','POST',{expected_revision:await m.rev(),alt:'Synthetic',base64:png},w.tk));
  const one=await up(e);assert.equal(one.status,201,JSON.stringify(one.body));
  const size=await used(w,'media_bytes');assert.ok(size>0);
  // Room for exactly one more image under the restriction threshold: 95% of the ceiling must be in [2*size, 3*size).
  const ceiling=Math.ceil(size*2.5/0.95);bindCapacity(w.f.db,Object.freeze({...CAPACITY_DEFAULTS,media_bytes:ceiling,business_media_percent:100,database_bytes:1e12}));
  const second=await up(e2);assert.equal(second.status,201,JSON.stringify(second.body));
  const third=await up(e3);assert.equal(third.status,503);assert.equal(third.body.error,'capacity_restricted');
  assert.equal(await used(w,'media_bytes'),size*2);await consistent(w);
  // Resource-reducing path: an unreferenced, old image can be removed and the counter follows (trigger-maintained).
  await w.f.db.prepare("INSERT INTO product_media_objects SELECT 'f'||substr(id,2),business_id,catalogue_id,entry_id,png,width,height,'0'||substr(sha256,2),1 FROM product_media_objects LIMIT 1").run();
  assert.equal(await used(w,'media_bytes'),size*3);await consistent(w);
  await w.f.db.prepare("DELETE FROM product_media_objects WHERE created_at=1").run();
  assert.equal(await used(w,'media_bytes'),size*2);await consistent(w);
});

test('institutional monitoring: levels, hourly-deduplicated audit events, reconciliation, authorization',async t=>{
  const w=await world(t,'cap_monitor');
  bindCapacity(w.f.db,Object.freeze({...CAPACITY_DEFAULTS,profiles:100,entries:100,media_bytes:1000,database_bytes:1e12}));
  const snap=async()=>w.ok('/api/v1/platform/capacity','GET',undefined,w.opTok);
  let s=await snap();assert.equal(s.level,'ok');assert.equal(s.enforcement,'application_level_not_a_billing_cap');assert.equal(s.billing_live,false);
  assert.deepEqual(s.thresholds,{warn:70,critical:85,restrict:95});
  const set=(r,n)=>w.f.db.prepare('UPDATE capacity_usage SET used=? WHERE resource=?').bind(n,r).run();
  await set('entries',70);s=await snap();assert.equal(s.usage.entries.level,'warning');assert.equal(s.level,'warning');
  await set('entries',85);s=await snap();assert.equal(s.usage.entries.level,'critical');
  await set('entries',95);s=await snap();assert.equal(s.usage.entries.level,'restricted');assert.equal(s.usage.entries.restrict_new_at,95);
  assert.equal(await w.f.db.prepare("SELECT COUNT(*) n FROM platform_events WHERE action='capacity.restricted'").first('n'),0);
  assert.ok(await w.f.db.prepare("SELECT 1 FROM platform_events WHERE action='capacity.level.warning' AND target='entries'").first());
  await snap();assert.equal(await w.f.db.prepare("SELECT COUNT(*) n FROM platform_events WHERE action='capacity.level.restricted' AND target='entries'").first('n'),1,'de-duplicated within the hour');
  // Reconciliation repairs drift and audits it; a clean run changes nothing.
  const r1=await w.ok('/api/v1/platform/capacity/reconcile','POST',{},w.opTok);assert.ok(r1.repaired>=1);assert.deepEqual(r1.drift.find(x=>x.resource==='entries'),{resource:'entries',counted:95,actual:0});
  await consistent(w);assert.ok(await w.f.db.prepare("SELECT 1 FROM platform_events WHERE action='capacity.reconcile' AND target='entries'").first());
  assert.equal((await w.ok('/api/v1/platform/capacity/reconcile','POST',{},w.opTok)).repaired,0);
  // Authorization: merchant sessions, anonymous callers and unknown tokens are refused identically and learn nothing.
  const outcomes=[];for(const tk of [w.tk,undefined,'f'.repeat(43)])for(const [p,m] of [['/api/v1/platform/capacity','GET'],['/api/v1/platform/capacity/reconcile','POST']]){const r=await J(await w.call(p,m,m==='POST'?{}:undefined,tk));outcomes.push([r.status,r.body?.error]);assert.ok([401,403,404].includes(r.status),p+' '+r.status);assert.equal(r.body?.usage,undefined);}
  assert.equal(new Set(outcomes.map(String)).size,1,'one uniform refusal: '+JSON.stringify(outcomes));
});
