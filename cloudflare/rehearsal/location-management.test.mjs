import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
test('owner location rename and irreversible retirement with database guards',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'locations'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'locations'});
 const call=(p,method='GET',data,token)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
 async function ok(p,method,data,token,status=200){const r=await call(p,method,data,token);assert.equal(r.status,status,await r.clone().text());return r.json();}
 const profile=(key,name)=>({account_name:'Synthetic owner',phone:'+256000000000',business_name:name,legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:key.repeat(32)});
 const cred=email=>({email,password:'synthetic-password-1'});
 const reg=await ok('/api/v1/pcom/register','POST',{...profile('a','Shop A'),...cred('a@example.invalid')},null,201);
 const other=await ok('/api/v1/pcom/register','POST',{...profile('b','Shop B'),...cred('b@example.invalid')},null,201);
 const {access_token:ta}=await ok('/api/v1/auth/login','POST',cred('a@example.invalid'));
 const {access_token:tb}=await ok('/api/v1/auth/login','POST',cred('b@example.invalid'));
 const b=reg.profile.id,def=reg.profile.default_location.id,base='/api/v1/businesses/'+b+'/pcom/locations';
 const second=await ok(base,'POST',{kind:'warehouse',private_label:'Back room',timezone:'Africa/Kampala'},ta,201);
 const third=await ok(base,'POST',{kind:'physical_shop',private_label:'Stall',timezone:'Africa/Kampala'},ta,201);
 assert.equal(second.retired,false);
 // rename: owner only, label only, audited, same value refused
 const renamed=await ok(base+'/'+second.id+'/rename','POST',{private_label:'Storeroom'},ta);
 assert.equal(renamed.private_label,'Storeroom');assert.equal(renamed.id,second.id);
 assert.equal((await call(base+'/'+second.id+'/rename','POST',{private_label:'Storeroom'},ta)).status,409);
 assert.equal((await call(base+'/'+second.id+'/rename','POST',{private_label:'  '},ta)).status,400);
 assert.equal((await call(base+'/'+second.id+'/rename','POST',{private_label:'X'})).status,401);
 assert.equal((await call(base+'/'+second.id+'/rename','POST',{private_label:'Hijack'},tb)).status,409,'another owner cannot rename');
 assert.equal((await ok(base,'GET',undefined,ta)).items.find(x=>x.id===second.id).private_label,'Storeroom');
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM identity_audit WHERE business_id=? AND action='pcom.location.rename'").bind(b).first('n'),1);
 // retirement guards
 assert.equal((await call(base+'/'+def+'/retire','POST',{},ta)).status,409,'default location cannot retire');
 assert.equal((await call(base+'/'+third.id+'/retire','POST',{},tb)).status,409,'another owner cannot retire');
 assert.equal((await call(base+'/'+third.id+'/retire','POST',{})).status,401);
 // a location with an operational record is protected by the database even if the application check were bypassed
 const k=(await ok('/api/v1/businesses/'+b+'/catalogues','POST',{name:'Synthetic catalogue'},ta,201)).id;
 await db.prepare("INSERT INTO booking_resources(id,business_id,catalogue_id,branch_id,kind,label) VALUES (?,?,?,?,'table','T1')").bind('f'.repeat(32),b,k,third.id).run();
 assert.equal((await call(base+'/'+third.id+'/retire','POST',{},ta)).status,409,'in-use location cannot retire');
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM pcom_location_retirements').first('n'),0);
 // unused location retires irreversibly
 const retired=await ok(base+'/'+second.id+'/retire','POST',{},ta);
 assert.equal(retired.retired,true);
 assert.equal((await call(base+'/'+second.id+'/retire','POST',{},ta)).status,409,'already retired');
 assert.equal((await call(base+'/'+second.id+'/rename','POST',{private_label:'Again'},ta)).status,409,'retired location is frozen');
 assert.equal((await ok(base,'GET',undefined,ta)).items.find(x=>x.id===second.id).retired,true);
 await assert.rejects(db.prepare('DELETE FROM pcom_location_retirements').run(),/immutable/);
 await assert.rejects(db.prepare('UPDATE pcom_location_retirements SET retired_at=1').run(),/immutable/);
 // no new stock, QR, resources or staff may attach to a retired location
 await assert.rejects(db.prepare("INSERT INTO booking_resources(id,business_id,catalogue_id,branch_id,kind,label) VALUES (?,?,?,?,'room','R1')").bind('e'.repeat(32),b,k,second.id).run(),/location retired/);
 await assert.rejects(db.prepare("INSERT INTO inventory_stock(business_id,branch_id,item_id) VALUES (?,?,?)").bind(b,second.id,'d'.repeat(32)).run(),/location retired/);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM identity_audit WHERE business_id=? AND action='pcom.location.retire'").bind(b).first('n'),1);
 // the other business is unaffected
 assert.equal((await ok('/api/v1/businesses/'+other.profile.id+'/pcom/locations','GET',undefined,tb)).items.every(x=>!x.retired),true);
});
