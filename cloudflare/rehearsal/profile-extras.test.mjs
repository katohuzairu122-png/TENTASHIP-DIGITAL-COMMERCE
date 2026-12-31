import {createD1Application} from './application-d1.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {renderMenuPage} from './menu-page-d1.mjs';
import {mapLink} from './profile-extras-d1.mjs';
test('R03 closure: profile details, catalogue order, decision notices, ordering preference',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'extras'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'extras'});
 const call=(p,method='GET',data,token)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
 const ok=async(p,m,d,tk,s=200)=>{const r=await call(p,m,d,tk);assert.equal(r.status,s,await r.clone().text());return r.json();};
 const base={legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',phone:'+256000000001'};
 const mk=async(email,key)=>{const cr={email,password:'synthetic-password'};const r=await ok('/api/v1/pcom/register','POST',{...base,account_name:'N',business_name:'Original '+key,request_key:key.repeat(32),...cr},null,201);return {id:r.profile.id,tk:(await ok('/api/v1/auth/login','POST',cr)).access_token};};
 const a=await mk('a@example.invalid','a'),b=await mk('b@example.invalid','b');
 const P='/api/v1/businesses/'+a.id+'/pcom/';
 // --- profile details
 assert.deepEqual(await ok(P+'profile-details','GET',undefined,a.tk),{revision:0,description:null,accent:'ink',map_link:null});
 const put=await ok(P+'profile-details','PUT',{expected_revision:0,description:'  Fresh bread <b>daily</b>  ',accent:'forest',map_link:'https://maps.app.goo.gl/AbC123'},a.tk);
 assert.equal(put.revision,1);assert.equal(put.description,'Fresh bread <b>daily</b>','stored as plain text; escaped on output');assert.equal(put.accent,'forest');
 assert.equal((await call(P+'profile-details','PUT',{expected_revision:0,description:null,accent:'ink',map_link:null},a.tk)).status,409,'stale revision refused');
 for(const bad of [{accent:'neon'},{map_link:'http://maps.app.goo.gl/x'},{map_link:'https://evil.example/maps/x'},{map_link:'https://www.google.com/search?q=x'},{map_link:'https://user:pw@www.google.com/maps/x'},{description:'x'.repeat(301)},{description:'bad\u0000'}])
  assert.equal((await call(P+'profile-details','PUT',{expected_revision:1,description:null,accent:'ink',map_link:null,...bad},a.tk)).status,400,JSON.stringify(bad));
 assert.equal((await call(P+'profile-details','GET',undefined,b.tk)).status>=400,true,'another account cannot read');
 assert.equal((await call(P+'profile-details','PUT',{expected_revision:1,description:'x',accent:'ink',map_link:null},b.tk)).status>=400,true,'another account cannot write');
 assert.equal((await ok(P+'profile-details','GET',undefined,a.tk)).description,'Fresh bread <b>daily</b>');
 assert.equal(mapLink('https://www.google.com/maps/place/Kampala'),'https://www.google.com/maps/place/Kampala');assert.equal(mapLink(''),null);
 const html=renderMenuPage({snap:{id:'1'.repeat(32),version:'1',name:'S',entries:[],groups:[]},kind:'shop',id:a.id,businessName:'S',profile:{description:'Fresh bread <b>daily</b>',accent:'forest'}});
 assert.ok(html.includes('data-accent="forest"')&&html.includes('Fresh bread &lt;b&gt;daily&lt;/b&gt;')&&!html.includes('<b>daily</b>'),'description is escaped, accent comes from the palette');
 assert.ok(renderMenuPage({snap:{id:'1'.repeat(32),version:'1',name:'S',entries:[],groups:[]},kind:'shop',id:a.id,businessName:'S',profile:{description:null,accent:'"><script>'}}).includes('data-accent="ink"'),'unknown accent falls back');
 // --- catalogue order
 const mkcat=async n=>(await ok('/api/v1/businesses/'+a.id+'/catalogues','POST',{name:n},a.tk,201)).id;
 const c1=await mkcat('One'),c2=await mkcat('Two'),c3=await mkcat('Three');
 assert.deepEqual((await ok(P+'catalogue-order','GET',undefined,a.tk)).order,[]);
 assert.deepEqual((await ok(P+'catalogue-order','PUT',{order:[c3,c1,c2]},a.tk)).order,[c3,c1,c2]);
 assert.deepEqual((await ok(P+'catalogue-order','PUT',{order:[c2,c3]},a.tk)).order,[c2,c3],'a new order replaces the old one');
 for(const bad of [[c1,c1],['0'.repeat(32)],['nope']])assert.equal((await call(P+'catalogue-order','PUT',{order:bad},a.tk)).status,400,JSON.stringify(bad));
 const bc=(await ok('/api/v1/businesses/'+b.id+'/catalogues','POST',{name:'Theirs'},b.tk,201)).id;
 assert.equal((await call(P+'catalogue-order','PUT',{order:[bc]},a.tk)).status,400,'another business catalogue is refused');
 assert.equal((await call(P+'catalogue-order','GET',undefined,b.tk)).status>=400,true);
 // --- decision notices come from a trigger; nothing before a decision
 assert.deepEqual(await ok(P+'notices','GET',undefined,a.tk),{unread:0,items:[]});
 const uid=(await db.prepare('SELECT user_id FROM memberships WHERE business_id=?').bind(a.id).first()).user_id;
 await db.prepare("INSERT INTO publication_reviews(id,business_id,kind,status,profile_revision,snapshot,snapshot_sha256,revision,request_hash,submitted_by,created_at) VALUES(?,?,'first_business','pending',1,'{}',?,1,?,?,unixepoch())").bind('7'.repeat(32),a.id,'0'.repeat(64),'rh1',uid).run();
 assert.equal((await ok(P+'notices','GET',undefined,a.tk)).unread,0,'a pending review makes no notice');
 await db.prepare("UPDATE publication_reviews SET status='corrections',decided_at=unixepoch(),decided_by='op',decision_reason='fix photo' WHERE id=?").bind('7'.repeat(32)).run();
 const n1=await ok(P+'notices','GET',undefined,a.tk);assert.equal(n1.unread,1);assert.equal(n1.items[0].outcome,'corrections');assert.equal(n1.items[0].kind,'first_business');
 assert.equal(JSON.stringify(n1).includes('fix photo'),false,'the administrator reason is not copied into the notice');
 assert.equal((await call(P+'notices','GET',undefined,b.tk)).status>=400,true,'another account cannot read');
 assert.equal((await ok('/api/v1/businesses/'+b.id+'/pcom/notices','GET',undefined,b.tk)).items.length,0,'and sees none of its own');
 assert.equal((await call(P+'notices','POST',{id:'7'.repeat(32)},b.tk)).status>=400,true);
 const n2=await ok(P+'notices','POST',{id:'7'.repeat(32)},a.tk,200);assert.equal(n2.unread,0);assert.equal(n2.items[0].is_read,true);
 assert.equal((await ok(P+'notices','POST',{id:'7'.repeat(32)},a.tk)).unread,0,'marking twice is harmless');
 await assert.rejects(()=>db.prepare("UPDATE decision_notices SET outcome='approved'").run(),/immutable/);
 await assert.rejects(()=>db.prepare("DELETE FROM decision_notices").run(),/immutable/);
 // --- ordering preference
 assert.deepEqual(await ok(P+'ordering-preference','GET',undefined,a.tk),{revision:0,wants_orders:false});
 assert.deepEqual(await ok(P+'ordering-preference','PUT',{expected_revision:0,wants_orders:true},a.tk),{revision:1,wants_orders:true});
 assert.equal((await call(P+'ordering-preference','PUT',{expected_revision:0,wants_orders:false},a.tk)).status,409);
 assert.equal((await call(P+'ordering-preference','PUT',{expected_revision:1,wants_orders:'yes'},a.tk)).status,400);
 assert.equal((await db.prepare('SELECT orders FROM pcom_profiles WHERE business_id=?').bind(a.id).first()).orders,0,'a preference grants nothing');
 assert.equal((await call(P+'ordering-preference','PUT',{expected_revision:1,wants_orders:false},b.tk)).status>=400,true);
});
