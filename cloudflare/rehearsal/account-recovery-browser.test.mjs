// Real-browser recovery acceptance (synthetic data, synthetic mailer). Runs only when TCDC_D1_BROWSER=1.
// The /__test/outbox route exists only in this harness' HTTP wrapper, never in the application.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
import {syntheticMailer} from './email-d1.mjs';
test('account recovery browser acceptance',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'rec-browser'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run(); // legacy journey seeds an owner without a second factor; enforcement has dedicated tests
 const mailer=syntheticMailer();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'rec-browser',mailer});
 const server=createServer(async(req,res)=>{try{
  if(req.url==='/__test/outbox'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(mailer.outbox.map(({to,purpose,link})=>({to,purpose,link}))));}
  const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(503);res.end();}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const reg=async(e,p)=>{const r=await fetch(base+'/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:e,password:p})});assert.equal(r.status,201);};
 const V={e:'verify-owner@example.invalid',p:'synthetic-verify-pass-1'},R={e:'recover-owner@example.invalid',p:'synthetic-recover-pass-1'},NEW='synthetic-new-pass-9';
 await reg(V.e,V.p);await reg(R.e,R.p);
 const dir=process.env.TCDC_EVIDENCE_DIR||'/tmp/rec-evidence';
 let out;try{out=await promisify(execFile)('python',['scripts/recovery_browser.py',base,V.e,V.p,R.e,NEW,dir],{timeout:240000});}catch(e){console.log(e.stdout,e.stderr);throw e;}
 console.log(out.stdout);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM account_verifications').first('n'),2);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM account_security_events WHERE event='password_reset'").first('n'),1);
});
