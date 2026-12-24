import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
import {issueInstitutionalLocal,disableInstitutionalLocal} from './institutional-enrollment-d1.mjs';
import {authorizeInstitutionalFactorLocal} from './institutional-mfa-d1.mjs';
test('loopback HTTP D1 composition: bounded decoder, enrollment, authorization and fail-closed quarantine',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'application'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const key=randomBytes(32);
 assert.throws(()=>createD1Application({db,custody:key,environment:'production',origin:()=> 'local'}));
 const app=createD1Application({db,custody:key,environment:'test',origin:()=> 'loopback'});
 const server=createServer(async (req,res)=>{
  try{const input=new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})});
  const r=await app(input);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(503);res.end();}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port,post=(p,d)=>fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json'},body:typeof d==='string'?d:JSON.stringify(d)});
 const prefix='/api/v1/institutional/',a=await issueInstitutionalLocal(db,'runtime@example.invalid','Runtime','operator'),password='synthetic-password';
 const duplicate=await post(prefix+'enrollment/confirm','{"enrollment":"bad","enroll\\u006dent":"'+a.enrollment+'","password":"'+password+'"}');
 assert.equal(duplicate.status,400);
 assert.equal((await post(prefix+'enrollment/confirm',' '.repeat(17000))).status,400);
 const good=await post(prefix+'enrollment/confirm',{enrollment:a.enrollment,password});
 assert.equal(good.status,200);assert.equal(good.headers.get('cache-control'),'no-store');assert.equal((await good.json()).access_enabled,false);
 assert.equal((await post(prefix+'enrollment/confirm',{enrollment:a.enrollment,password})).status,400);
 assert.equal((await post(prefix+'mfa/start',{email:'runtime@example.invalid',password,authorization:'x'.repeat(43)})).status,401);
 const auth=await authorizeInstitutionalFactorLocal(db,a.id);
 const setup=await post(prefix+'mfa/start',{email:'runtime@example.invalid',password,authorization:auth.authorization});
 assert.equal(setup.status,200);assert.equal((await setup.json()).access_enabled,false);
 assert.equal((await post(prefix+'mfa/start',{email:'runtime@example.invalid',password,authorization:auth.authorization})).status,401);
 assert.equal((await fetch(base+prefix+'session')).status,401);
 assert.equal((await post(prefix+'authority/activate',{})).status,401); // intentional owner route (admin access recovery): requires a named operator session
 assert.equal((await app(new Request('https://example.invalid'+prefix+'session'))).status,403);
 await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','1')").run();
 assert.equal((await fetch(base+prefix+'session')).status,503);
 await db.prepare("DELETE FROM system_metadata WHERE key='restore_quarantine'").run();
 await disableInstitutionalLocal(db,a.id,2);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM institutional_mfa_factors').first('n')),0);
});
