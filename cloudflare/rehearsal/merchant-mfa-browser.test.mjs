// Real-browser merchant MFA acceptance (synthetic account). Runs only when TCDC_D1_BROWSER=1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
test('merchant MFA browser acceptance',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'mfa-browser'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'mfa-browser'});
 const server=createServer(async(req,res)=>{try{const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end('x');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port,E='mfa-ui@example.invalid',P='synthetic-mfa-ui-pass-1';
 const r=await fetch(base+'/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:E,password:P})});assert.equal(r.status,201);
 const E2='mfa-owner-ui@example.invalid';
 assert.equal((await fetch(base+'/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:E2,password:P})})).status,201);
 const uid2=await db.prepare('SELECT id FROM users WHERE email=?').bind(E2).first('id'),biz='a'.repeat(32);
 await db.batch([db.prepare('INSERT INTO businesses VALUES (?,?,unixepoch())').bind(biz,'Synthetic UI Co'),db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(biz,uid2)]);
 const dir=process.env.TCDC_EVIDENCE_DIR||'/tmp/mfa-evidence';
 let out;try{out=await promisify(execFile)('python',['scripts/mfa_browser.py',base,E,P,dir,E2],{timeout:240000});}catch(e){console.log(e.stdout,e.stderr);throw e;}
 console.log(out.stdout);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM merchant_mfa_factors').first('n'),1,'first account factor removed after disable; the owner account enrolled under enforcement');
 assert.ok(await db.prepare("SELECT COUNT(*) n FROM merchant_mfa_events WHERE event='mfa_enrolled'").first('n')>=1);
});
