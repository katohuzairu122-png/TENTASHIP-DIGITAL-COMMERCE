// TCDC-PROMO-P2: administrator promotions API. Real Worker route table and D1 (Miniflare); synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority} from './institutional-mfa-d1.mjs';
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
const hex=n=>n.toString(16).padStart(32,'0');
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
async function world(t,name){
  const key=randomBytes(32),f=await makeFixture(t,name,{custody:key}),call=f.call;
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
  const bad=async(p,m,d,tk,s,code)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
  const ts=Math.floor(Date.now()/1000),password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex');
  const account=async(role,n)=>{
    const seed=randomBytes(20),id=hex(n),email=role+n+'@example.invalid',nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));
    const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
    await f.db.batch([f.db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(id,email,role,role,ph,ts),f.db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(id,Array.from(sealed),ts)]);
    return {id,token:(await loginInstitutional(f.db,key,email,password,totp(seed,Math.floor(Date.now()/30000)),'fixture')).access_token};
  };
  const op=await account('operator',9001),aud=await account('auditor',9002),rev=await account('privacy_reviewer',9003);
  await activateNamedAuthority(f.db,key,op.token);
  const cred={email:'promo-merchant@example.invalid',password:'synthetic-promo-pass'};
  const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
  await ok('/api/v1/pcom/register','POST',{...base,business_name:'Alpha Cafe',request_key:'a'.repeat(32),...cred},undefined,201);
  const {access_token:merchant}=await ok('/api/v1/auth/login','POST',cred);
  let m=0;
  // Stand-in for the upload block (P3): media metadata rows are inserted directly; bytes would live only in private R2.
  const media=async(kind='image',by=op.id)=>{const id=hex(0x5000+(++m));await f.db.prepare('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,kind,kind==='video'?'video/mp4':'image/png',1000,'a'.repeat(64),hex(0x7000+m)+hex(0x7000+m),1280,720,kind==='video'?21000:null,'Synthetic picture',by,ts).run();return id;};
  const P='/api/v1/platform/promotions';
  const body=(over={})=>({title:'Welcome to Tentaship',body:'Find independent businesses near you.',button_label:'Explore',target_path:'/discover',poster_id:null,position:1,reason:'Launch promotion',...over});
  return {f,ok,bad,op,aud,rev,merchant,media,P,body};
}

test('only a named-MFA operator may use the promotions API; every other credential is refused and nothing is written',async t=>{
  const w=await world(t,'promo-auth'),{bad,P}=w,img=await w.media();
  const id=hex(1),full={...w.body({media_id:img}),expected_revision:1},tx={expected_revision:1,reason:'x'};
  const calls=[['GET',P],['POST',P,w.body({media_id:img})],['GET',P+'/'+id],['PUT',P+'/'+id,full],['POST',P+'/'+id+'/publish',tx],['POST',P+'/'+id+'/withdraw',tx],['POST',P+'/'+id+'/archive',tx]];
  for(const [m,p,d] of calls){
    await bad(p,m,d,undefined,401);                                            // no credential
    await bad(p,m,d,w.merchant,401);                                           // a merchant session is another credential domain
    for(const tk of [w.aud.token,w.rev.token])await bad(p,m,d,tk,403,'platform_forbidden');  // auditor and privacy reviewer lack pcom.write
  }
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotions').first('n'),0);
  assert.equal(await w.f.db.prepare("SELECT COUNT(*) n FROM platform_events WHERE action LIKE 'promotion.%'").first('n'),0);
});

test('create, read and list a draft; storage internals never leave the server',async t=>{
  const w=await world(t,'promo-create'),{ok,P}=w,img=await w.media();
  const c=await ok(P,'POST',w.body({media_id:img}),w.op.token,201);
  assert.equal(c.state,'draft');assert.equal(c.revision,1);assert.equal(c.media.kind,'image');assert.equal(c.media.alt_text,'Synthetic picture');
  assert.deepEqual(c.events.map(e=>[e.action,e.revision,e.actor_account_id]),[['create',1,w.op.id]]);
  const text=JSON.stringify(await ok(P,'GET',undefined,w.op.token));assert.ok(!/r2_key|sha256/.test(text)&&!/a{64}/.test(text),'no storage internals');
  const l=await ok(P,'GET',undefined,w.op.token);assert.equal(l.promotions.length,1);assert.equal(l.live,0);assert.equal(l.live_limit,5);
  assert.equal((await ok(P+'/'+c.id,'GET',undefined,w.op.token)).id,c.id);
  await w.bad(P+'/'+hex(404),'GET',undefined,w.op.token,404,'not_found');
});

test('validation: internal targets only, bounded text, media pairing and exact body shape',async t=>{
  const w=await world(t,'promo-validate'),{bad,P}=w,img=await w.media(),vid=await w.media('video'),poster=await w.media();
  const b=o=>w.body({media_id:img,...o});
  for(const target of ['https://evil.example/x','//evil.example','/\\evil.example','javascript:alert(1)','discover','/discover?x=1','/shop/abc','/s/-bad-','/merchant/..','/a:b',''])
    await bad(P,'POST',b({target_path:target}),w.op.token,400,'invalid_promotion');
  for(const ok of ['/discover','/help','/track-order','/track-request','/merchant/personal','/shop/'+hex(7),'/s/my-cafe'])
    await w.ok(P,'POST',b({target_path:ok,position:2}),w.op.token,201);
  await bad(P,'POST',b({title:''}),w.op.token,400);
  await bad(P,'POST',b({title:'x'.repeat(81)}),w.op.token,400);
  await bad(P,'POST',b({body:'y'.repeat(241)}),w.op.token,400);
  await bad(P,'POST',b({button_label:'z'.repeat(31)}),w.op.token,400);
  await bad(P,'POST',b({title:'bad\u0000title'}),w.op.token,400);
  await bad(P,'POST',b({reason:''}),w.op.token,400);
  await bad(P,'POST',b({position:0}),w.op.token,400);
  await bad(P,'POST',b({position:100}),w.op.token,400);
  await bad(P,'POST',b({media_id:'nothex'}),w.op.token,400);
  await bad(P,'POST',b({media_id:hex(0xdead)}),w.op.token,409,'promotion_unavailable_or_stale');           // unknown media
  await bad(P,'POST',{...b(),extra:1},w.op.token,400);                                                      // unknown field
  await bad(P,'POST',b({media_id:vid}),w.op.token,400,'invalid_promotion');                                 // video needs a poster
  await bad(P,'POST',b({media_id:vid,poster_id:vid}),w.op.token,400,'invalid_promotion');                   // poster must be an image
  await bad(P,'POST',b({poster_id:poster}),w.op.token,400,'invalid_promotion');                             // an image takes no poster
  const v=await w.ok(P,'POST',b({media_id:vid,poster_id:poster}),w.op.token,201);
  assert.equal(v.media.kind,'video');assert.equal(v.media.duration_ms,21000);assert.equal(v.poster_id,poster);
  assert.equal(await w.f.db.prepare("SELECT COUNT(*) n FROM promotions WHERE target_path LIKE 'http%' OR target_path LIKE '//%'").first('n'),0);
});

test('lifecycle: revision-checked publish, withdraw, draft-only edit, final archive and a hard limit of five live',async t=>{
  const w=await world(t,'promo-life'),{ok,bad,P}=w,img=await w.media();
  const mk=async n=>ok(P,'POST',w.body({media_id:img,position:n,title:'Promo '+n}),w.op.token,201);
  const a=await mk(1);
  await bad(P+'/'+a.id+'/publish','POST',{expected_revision:2,reason:'x'},w.op.token,409,'promotion_unavailable_or_stale');   // stale
  const pub=await ok(P+'/'+a.id+'/publish','POST',{expected_revision:1,reason:'Go live'},w.op.token);
  assert.equal(pub.state,'published');assert.equal(pub.revision,2);assert.ok(pub.published_at>0);
  await bad(P+'/'+a.id+'/publish','POST',{expected_revision:2,reason:'again'},w.op.token,409);                                  // not a draft
  await bad(P+'/'+a.id,'PUT',{...w.body({media_id:img,title:'Edit live'}),expected_revision:2},w.op.token,409);                 // live content never changes in place
  const wd=await ok(P+'/'+a.id+'/withdraw','POST',{expected_revision:2,reason:'Fix wording'},w.op.token);
  assert.equal(wd.state,'draft');assert.equal(wd.published_at,null);
  const ed=await ok(P+'/'+a.id,'PUT',{...w.body({media_id:img,title:'Edited title'}),expected_revision:3},w.op.token);
  assert.equal(ed.title,'Edited title');assert.equal(ed.revision,4);
  await bad(P+'/'+a.id,'PUT',{...w.body({media_id:img}),expected_revision:3},w.op.token,409);                                   // stale edit
  await ok(P+'/'+a.id+'/publish','POST',{expected_revision:4,reason:'Republish'},w.op.token);
  // limit of five live at once
  const ids=[a.id];for(let n=2;n<=5;n++){const p=await mk(n);await ok(P+'/'+p.id+'/publish','POST',{expected_revision:1,reason:'Live'},w.op.token);ids.push(p.id);}
  assert.equal((await ok(P,'GET',undefined,w.op.token)).live,5);
  const sixth=await mk(6);
  await bad(P+'/'+sixth.id+'/publish','POST',{expected_revision:1,reason:'Too many'},w.op.token,409,'promotion_live_limit');
  assert.equal((await ok(P+'/'+sixth.id,'GET',undefined,w.op.token)).state,'draft');
  // archive frees a slot and is final
  const ar=await ok(P+'/'+ids[0]+'/archive','POST',{expected_revision:5,reason:'Retire'},w.op.token);assert.equal(ar.state,'archived');
  await ok(P+'/'+sixth.id+'/publish','POST',{expected_revision:1,reason:'Now fits'},w.op.token);
  for(const [p,m,d] of [[ids[0]+'/publish','POST',{expected_revision:6,reason:'x'}],[ids[0]+'/withdraw','POST',{expected_revision:6,reason:'x'}],[ids[0],'PUT',{...w.body({media_id:img}),expected_revision:6}]])
    await bad(P+'/'+p,m,d,w.op.token,409,'promotion_unavailable_or_stale');
  await bad(P+'/'+ids[0]+'/delete','POST',{},w.op.token,404);                                                                   // there is no delete route
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotions').first('n'),6,'nothing was ever deleted');
});

test('every change is attributed: promotion events and platform audit rows are written atomically and only once',async t=>{
  const w=await world(t,'promo-audit'),{ok,bad,P,f}=w,img=await w.media();
  const base=await f.db.prepare('SELECT COUNT(*) n FROM platform_events').first('n');
  const c=await ok(P,'POST',w.body({media_id:img}),w.op.token,201);
  await ok(P+'/'+c.id+'/publish','POST',{expected_revision:1,reason:'Go live'},w.op.token);
  await bad(P+'/'+c.id+'/publish','POST',{expected_revision:1,reason:'Replay'},w.op.token,409);                                  // replay changes nothing
  await ok(P+'/'+c.id+'/withdraw','POST',{expected_revision:2,reason:'Pause'},w.op.token);
  const d=await ok(P+'/'+c.id,'GET',undefined,w.op.token);
  assert.deepEqual(d.events.map(e=>[e.action,e.revision,e.actor_account_id]),[['create',1,w.op.id],['publish',2,w.op.id],['withdraw',3,w.op.id]]);
  const rows=(await f.db.prepare("SELECT actor,action,target,reason FROM platform_events WHERE action LIKE 'promotion.%' ORDER BY rowid").all()).results;
  assert.deepEqual(rows.map(r=>r.action),['promotion.create','promotion.publish','promotion.withdraw']);
  assert.ok(rows.every(r=>r.actor==='institutional:'+w.op.id&&r.target===c.id));
  assert.equal(await f.db.prepare('SELECT COUNT(*) n FROM platform_events').first('n'),base+3,'exactly one audit row per real change');
  await assert.rejects(f.db.prepare("UPDATE promotion_events SET action='edit'").run(),/append-only/);
  await assert.rejects(f.db.prepare('DELETE FROM promotions').run(),/retained/);
});
