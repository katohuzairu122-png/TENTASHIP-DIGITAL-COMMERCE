// Business Link R02 hardening (provisional): follower eligibility parity with the public storefront, idempotency, the 100,000 cap under concurrency,
// tenant isolation and rate limiting. Real Worker route table and D1 (Miniflare); synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
import {publicPersonalCatalogue} from './catalogue-authoring-d1.mjs';
import {publishPersonal,setState} from './follower-fixture.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const hex=()=>randomBytes(32).toString('hex');
async function world(t,name,email='hard-owner@example.invalid',req='b'){
 const f=await makeFixture(t,name),call=f.call;
 const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
 const cred={email,password:'synthetic-hard-pass'};
 const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
 const reg=await ok('/api/v1/pcom/register','POST',{...base,business_name:'Hard Cafe',request_key:req.repeat(32),...cred},undefined,201);
 const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
 const b=reg.profile.id,cat=(await ok('/api/v1/businesses/'+b+'/catalogues','POST',{name:'Our menu'},tk,201)).id;
 const follow=async(key,biz=b)=>J(await call('/api/v1/public/followers','POST',{business_id:biz,key}));
 const unfollow=async(key,biz=b)=>J(await call('/api/v1/public/followers/remove','POST',{business_id:biz,key}));
 const count=(biz=b)=>f.db.prepare('SELECT COUNT(*) n FROM business_followers WHERE business_id=?').bind(biz).first('n');
 return {f,call,ok,tk,b,cat,follow,unfollow,count};
}
test('a new follow needs the same eligibility as the public storefront; unfollow always works',async t=>{
 const w=await world(t,'fh_parity'),{db}=w.f,key=hex();
 const reachable=async()=>{try{await publicPersonalCatalogue(db,w.b);return true;}catch{return false;}};
 const expect=async(label,followOk)=>{assert.equal(await reachable(),followOk,label+' (storefront)');const r=await w.follow(hex());assert.equal(r.status,followOk?201:409,label+' '+JSON.stringify(r.body));if(!followOk)assert.equal(r.body.error,'follow_unavailable');};
 await expect('unpublished and unbound',false);
 await publishPersonal(db,w.b,w.cat);
 await expect('live',true);
 assert.equal((await w.follow(key)).status,201);
 const before=await w.count();
 await setState(db,w.b,w.cat,'suspended');await expect('suspended (publication revoked)',false);
 assert.equal((await w.follow(key)).status,409,'an existing key cannot be re-confirmed while suspended');assert.equal(await w.count(),before,'no row added while suspended');
 await setState(db,w.b,w.cat,'live');await expect('live again',true);
 await setState(db,w.b,w.cat,'withdrawn');await expect('withdrawn catalogue',false);
 // authorized unfollow still works while the storefront is withdrawn; a different key cannot remove someone else's row
 assert.equal((await w.unfollow(hex())).status,200);assert.equal(await w.count(),before+1,'another key removes nothing');
 assert.equal((await w.unfollow(key)).status,200);assert.equal(await w.count(),before,'the holder removed exactly one row');
 // quarantined (restored offline copy): no new follow
 await setState(db,w.b,w.cat,'live');await db.prepare("INSERT INTO system_metadata(key,value) VALUES ('restore_quarantine','1')").run();
 assert.equal((await w.follow(hex())).status,503,'quarantine fails closed (no follow recorded)');assert.equal(await w.count(),before);await db.prepare("DELETE FROM system_metadata WHERE key='restore_quarantine'").run();
});
test('following is idempotent for the same key, including retries of an interrupted request',async t=>{
 const w=await world(t,'fh_idem'),{db}=w.f,key=hex();await publishPersonal(db,w.b,w.cat);
 const rs=await Promise.all([1,2,3,4,5].map(()=>w.follow(key)));assert.ok(rs.every(r=>r.status===201));
 assert.equal(await w.count(),1,'one record for one key');
 const created=await db.prepare('SELECT created_at FROM business_followers').first('created_at');await w.follow(key);
 assert.equal(await db.prepare('SELECT created_at FROM business_followers').first('created_at'),created,'a retry never rewrites the record');
 assert.equal((await w.unfollow(key)).status,200);assert.equal((await w.unfollow(key)).status,200,'unfollow is idempotent');assert.equal(await w.count(),0);
});
test('the 100,000 cap holds under concurrent writes; retries of existing keys still succeed at capacity',async t=>{
 const w=await world(t,'fh_cap'),{db}=w.f,known=hex(),expired=hex();await publishPersonal(db,w.b,w.cat);
 assert.equal((await w.follow(known)).status,201);
 const old=await db.prepare("SELECT unixepoch('now','-25 months') n").first('n');
 const h=(await import('node:crypto')).createHash('sha256').update('follow:'+expired).digest('hex');
 await db.prepare('INSERT INTO business_followers VALUES (?,?,?)').bind(w.b,h,old).run();
 // test-only bulk fill: the per-row cap trigger is dropped and restored byte-for-byte so 99,997 synthetic hashes can be inserted quickly
 const trg=await db.prepare("SELECT sql FROM sqlite_master WHERE name='business_followers_limit'").first('sql');
 await db.prepare('DROP TRIGGER business_followers_limit').run();
 await db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<99997) INSERT INTO business_followers SELECT ?,lower(hex(randomblob(32))),unixepoch() FROM n").bind(w.b).run();
 await db.prepare(trg).run();assert.equal(await w.count(),99999);
 const racers=Array.from({length:6},hex),results=await Promise.all(racers.map(k=>w.follow(k)));
 assert.equal(results.filter(r=>r.status===201).length,1,'exactly one racer wins the last slot: '+JSON.stringify(results.map(r=>r.status)));
 assert.ok(results.filter(r=>r.status!==201).every(r=>r.status===409&&r.body.error==='follower_limit'));
 assert.equal(await w.count(),100000);
 assert.equal((await w.follow(known)).status,201,'an existing follower retrying at capacity is idempotent');
 const renewal=await J(await w.call('/api/v1/public/followers/renew','POST',{business_id:w.b,key:expired,expected_created_at:old}));assert.equal(renewal.status,200,'explicit renewal at capacity replaces only the expired row');assert.equal(await w.count(),100000);
 const winner=racers[results.findIndex(r=>r.status===201)];assert.equal((await w.follow(winner)).status,201);
 assert.equal(await w.count(),100000);
 assert.equal((await w.follow(hex())).status,409,'a new key is refused at capacity');
 assert.equal((await w.unfollow(known)).status,200);assert.equal((await w.follow(hex())).status,201,'unfollowing frees a slot');assert.equal(await w.count(),100000);
});
test('tenant isolation: keys, counts and removals never cross businesses',async t=>{
 const a=await world(t,'fh_tenant',  'tenant-a@example.invalid','a');await publishPersonal(a.f.db,a.b,a.cat);
 // second business in the same database
 const base={account_name:'Second owner',phone:'+256000000001',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'},cred={email:'tenant-b@example.invalid',password:'synthetic-hard-pass'};
 const reg=await a.ok('/api/v1/pcom/register','POST',{...base,business_name:'Other Cafe',request_key:'c'.repeat(32),...cred},undefined,201);
 const tkB=(await a.ok('/api/v1/auth/login','POST',cred)).access_token,bB=reg.profile.id,catB=(await a.ok('/api/v1/businesses/'+bB+'/catalogues','POST',{name:'Other menu'},tkB,201)).id;
 await publishPersonal(a.f.db,bB,catB);
 const key=hex();assert.equal((await a.follow(key)).status,201);
 assert.equal(await a.count(a.b),1);assert.equal(await a.count(bB),0,'a follow on A leaves B untouched');
 assert.equal((await a.follow(key,bB)).status,201,'the same browser key may follow B independently (hash is per business row)');
 assert.equal(await a.count(bB),1);
 assert.equal((await a.unfollow(key,bB)).status,200);assert.equal(await a.count(a.b),1,'removing from B does not remove A');assert.equal(await a.count(bB),0);
 const ins=async(tk,biz)=>J(await a.call('/api/v1/businesses/'+biz+'/pcom/business-insights','GET',undefined,tk));
 assert.equal((await ins(a.tk,a.b)).body.followers,1);
 assert.equal((await ins(a.tk,bB)).status,404,'owner A cannot read B');assert.equal((await ins(tkB,a.b)).status,404,'owner B cannot read A');
 assert.equal((await ins(undefined,a.b)).status,401,'anonymous cannot read');
 const stored=(await a.f.db.prepare('SELECT * FROM business_followers').all()).results;assert.ok(stored.every(r=>r.key_hash!==key));
});
test('follow and unfollow are rate limited per origin',async t=>{
 const w=await world(t,'fh_rate'),{db}=w.f;await publishPersonal(db,w.b,w.cat);
 let limited=0;for(let i=0;i<40;i++){if((await w.follow(hex())).status===429)limited++;}assert.ok(limited>=5,'follow limited ('+limited+')');
 let lim2=0;for(let i=0;i<10;i++){if((await w.unfollow(hex())).status===429)lim2++;}assert.ok(lim2>0,'unfollow shares the limit');
});

test('24-month consent: immutable retry, holder status, expiry, explicit renewal and aggregate count',async t=>{
 const w=await world(t,'fh_expiry'),{db}=w.f,key=hex();await publishPersonal(db,w.b,w.cat);
 const path='/api/v1/public/followers',post=async(s,k=key,extra={})=>J(await w.call(path+s,'POST',{business_id:w.b,key:k,...extra}));
 const old=await db.prepare("SELECT unixepoch('now','-25 months') n").first('n');
 const h=(await import('node:crypto')).createHash('sha256').update('follow:'+key).digest('hex');
 await db.prepare('INSERT INTO business_followers VALUES (?,?,?)').bind(w.b,h,old).run();
 const st=await post('/status');assert.equal(st.status,200);assert.equal(st.body.state,'expired');assert.equal(st.body.created_at,old);assert.equal(st.body.following,false);
 assert.deepEqual((await post('/status',hex())).body,{following:false,state:'missing'});
 assert.equal((await w.follow(key)).body.error,'follow_expired');assert.equal(await w.count(),1);
 assert.equal((await w.ok('/api/v1/businesses/'+w.b+'/pcom/business-insights','GET',undefined,w.tk)).followers,0);
 const stale=await post('/renew',key,{expected_created_at:old-1});assert.equal(stale.status,409);assert.equal(await db.prepare('SELECT created_at FROM business_followers WHERE business_id=?').bind(w.b).first('created_at'),old);
 await setState(db,w.b,w.cat,'suspended');assert.equal((await post('/renew',key,{expected_created_at:old})).status,409);
 assert.equal((await post('/status')).body.state,'expired');await setState(db,w.b,w.cat,'live');
 const rs=await Promise.all([1,2,3].map(()=>post('/renew',key,{expected_created_at:old})));assert.ok(rs.every(r=>r.status===200),JSON.stringify(rs));
 const current=rs[0].body.created_at;assert.ok(current>old);assert.ok(rs.every(r=>r.body.created_at===current));assert.equal(await w.count(),1);
 assert.equal((await post('/status')).body.state,'active');
 assert.equal((await w.ok('/api/v1/businesses/'+w.b+'/pcom/business-insights','GET',undefined,w.tk)).followers,1);
 assert.equal((await w.follow(key)).body.created_at,current);
 assert.equal((await post('/renew',key,{expected_created_at:0})).status,400);
 await setState(db,w.b,w.cat,'withdrawn');assert.equal((await w.unfollow(key)).status,200);
 assert.equal((await post('/status')).body.state,'missing');assert.equal(await w.count(),0);
 const leap=await db.prepare("SELECT unixepoch(unixepoch('2024-02-29T10:30:00Z'),'unixepoch','+24 months') n").first('n');
 assert.equal(leap,Date.parse('2026-03-01T10:30:00Z')/1000);
});
test('bounded synthetic expiry rehearsal: dry run, tenant scope, audit and no active deletion',async t=>{
 const w=await world(t,'fh_purge'),{db}=w.f;await publishPersonal(db,w.b,w.cat);
 const {rehearseFollowerExpiry}=await import('../../scripts/follower-expiry-rehearsal.mjs');
 const old=await db.prepare("SELECT unixepoch('now','-25 months') n").first('n'),now=await db.prepare('SELECT unixepoch() n').first('n');
 const other=await db.prepare('SELECT id FROM businesses WHERE id<>? LIMIT 1').bind(w.b).first('id');
 for(const [biz,at] of [[w.b,old],[w.b,old-1],[w.b,now],[other,old]])await db.prepare('INSERT INTO business_followers VALUES (?,?,?)').bind(biz,hex(),at).run();
 assert.deepEqual(await rehearseFollowerExpiry(db,{business:w.b,limit:1}),{eligible:1,deleted:0,executed:false});assert.equal(await w.count(),3);
 assert.deepEqual(await rehearseFollowerExpiry(db,{business:w.b,limit:1,execute:true}),{deleted:1,executed:true});assert.equal(await w.count(),2);assert.equal(await w.count(other),1);
 const e=await db.prepare("SELECT * FROM platform_events WHERE action='followers.expiry.rehearsal'").first();assert.equal(e.target,w.b);assert.equal(e.reason,'Expired follower records removed: 1');
 assert.equal((await rehearseFollowerExpiry(db,{business:w.b,limit:100,execute:true})).deleted,1);assert.equal(await w.count(),1);assert.equal(await w.count(other),1);
 assert.equal((await rehearseFollowerExpiry(db,{business:w.b,execute:true})).deleted,0);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM platform_events WHERE action='followers.expiry.rehearsal'").first('n'),2);
 await assert.rejects(rehearseFollowerExpiry(db,{business:w.b,limit:1001,execute:true}),/invalid_expiry_rehearsal/);
});
