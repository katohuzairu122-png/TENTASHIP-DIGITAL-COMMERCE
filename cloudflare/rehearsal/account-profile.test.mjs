import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
test('R03D one account profile: edit, validate, isolate between accounts, pre-fill nothing back into businesses',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'acct'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'acct'});
 const call=(p,method='GET',data,token)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
 const ok=async(p,m,d,tk,s=200)=>{const r=await call(p,m,d,tk);assert.equal(r.status,s,await r.clone().text());return r.json();};
 const base={business_name:'Shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
 const mk=async(n,email,key)=>{const cr={email,password:'synthetic-password'};await ok('/api/v1/pcom/register','POST',{...base,account_name:n,phone:'+256000000001',request_key:key.repeat(32),...cr},null,201);return (await ok('/api/v1/auth/login','POST',cr)).access_token;};
 const a=await mk('Alice','alice@example.invalid','a'),b=await mk('Bob','bob@example.invalid','b');
 const upd=await ok('/api/v1/pcom/account','PUT',{account_name:'Alice Updated',phone:'+256700000002'},a);
 assert.equal(upd.account_name,'Alice Updated');assert.equal(upd.phone,'+256700000002');
 assert.equal((await ok('/api/v1/pcom/account','GET',undefined,a)).account_name,'Alice Updated');
 assert.equal((await ok('/api/v1/pcom/account','GET',undefined,b)).account_name,'Bob','another account is untouched');
 for(const bad of [{account_name:'',phone:'+256700000002'},{account_name:'X',phone:'0700000002'},{account_name:'X',phone:'+12'},{account_name:'X\u0000',phone:'+256700000002'}])
  assert.equal((await call('/api/v1/pcom/account','PUT',bad,a)).status,400,JSON.stringify(bad));
 assert.equal((await call('/api/v1/pcom/account','PUT',{account_name:'X',phone:'+256700000002'})).status,401);
 assert.equal((await call('/api/v1/pcom/account','PUT',{account_name:'X',phone:'+256700000002',role:'owner'},a)).status,400,'unknown fields are refused');
 const profiles=await ok('/api/v1/pcom/profiles','GET',undefined,a);assert.equal(profiles.items.length,1,'no business was created or changed');
});
