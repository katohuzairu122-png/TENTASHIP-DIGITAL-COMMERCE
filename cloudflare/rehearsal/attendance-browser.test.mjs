// Real-browser attendance acceptance against the real HTTP route table and static assets (synthetic data only).
// Runs only when TCDC_D1_BROWSER=1 (needs Python Playwright + Chromium). Evidence directory: TCDC_EVIDENCE_DIR (not committed).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
test('attendance browser acceptance',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'att-browser'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run(); // legacy journey seeds an owner without a second factor; enforcement has dedicated tests
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'att-browser'});
 const server=createServer(async(req,res)=>{try{const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(503);res.end();}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(p,method='GET',data,token)=>{const r=await fetch(base+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})});assert.ok(r.status<300,p+' '+r.status);return r.json();};
 const cred={email:'att-owner@example.invalid',password:'synthetic-password'};
 const reg=await call('/api/v1/pcom/register','POST',{account_name:'Synthetic owner',phone:'+256000000000',business_name:'Synthetic services',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'services',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32),...cred});
 const b=reg.profile.id,br=reg.profile.default_location.id,{access_token:token}=await call('/api/v1/auth/login','POST',cred);
 const cat=(await call('/api/v1/businesses/'+b+'/catalogues','POST',{name:'Services'},token)).id;
 const res='1'.repeat(32);await db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'appointment','Chair')").bind(res,b,cat,br).run();
 const ts=Math.floor(Date.now()/1000),secrets={};
 const ins=async(name,state,start,end,kind='appointment',resource=res)=>{const rid=sha(name).slice(0,32),secret=sha('s'+name);secrets[name]={id:rid,secret};
  await db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) VALUES (?,?,?,?,?,'store',?,1,?,?,'{}',?,?,?,?,?,?)").bind(rid,b,cat,br,kind,cat,sha(secret),sha(rid),state,ts,ts,resource,start,end).run();};
 const tableRes='2'.repeat(32),roomRes='3'.repeat(32);
 await db.batch([db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','Table')").bind(tableRes,b,cat,br),db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'room','Room')").bind(roomRes,b,cat,br)]);
 await ins('past-table','confirmed',ts-7200,ts-3600,'table',tableRes);await ins('past-room','confirmed',ts-7200,ts-3600,'room',roomRes);
 await ins('past-a','confirmed',ts-7200,ts-3600);await ins('past-b','confirmed',ts-14400,ts-10800);await ins('future','confirmed',ts+3600,ts+7200);
 const dir=process.env.TCDC_EVIDENCE_DIR||'/tmp/att-evidence';
 let out;try{out=await promisify(execFile)('python',['scripts/attendance_browser.py',base,cred.email,cred.password,secrets['past-a'].id,secrets['past-a'].secret,secrets['past-b'].id,secrets['future'].id,dir],{timeout:240000});}catch(e){console.log(e.stdout);throw e;}
 

 console.log(out.stdout);
 const rows=await db.prepare('SELECT request_id,outcome FROM booking_attendance_outcomes ORDER BY outcome').all();
 assert.equal(rows.results.length,3);assert.deepEqual(rows.results.map(r=>r.outcome).sort(),['attended','attended','no_show']);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM commercial_requests WHERE state='confirmed'").first('n'),5);
});
