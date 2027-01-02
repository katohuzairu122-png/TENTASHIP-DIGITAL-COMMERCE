// R03L: account-wide notifications across a merchant's businesses. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
const require=createRequire(import.meta.url);
const cred={email:'ntf-merchant@example.invalid',password:'synthetic-ntf-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'ntf-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'ntf'});
 const server=createServer(async(req,res)=>{try{
  const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));
  const h={};for(const [k,v] of r.headers)if(k!=='set-cookie')h[k]=v;const sc=r.headers.getSetCookie?.();if(sc?.length)h['set-cookie']=sc;
  res.writeHead(r.status,h);res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const url='http://127.0.0.1:'+server.address().port;
 const reg=await fetch(url+'/api/v1/pcom/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,business_name:'Perspective Cafe',request_key:'b'.repeat(32),...cred})});
 assert.equal(reg.status,201);
 return {url,db};
}
async function signIn(page,url){
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
}
const until=async(fn,ms=8000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw new Error('condition not met in time');};
const skip={skip:process.env.TCDC_D1_BROWSER!=='1'};
test('R03L notifications across businesses',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));return {...j,http:r.status};};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const first=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const second=await call('/pcom/profiles','POST',{...base,business_name:'Second Shop',request_key:'e'.repeat(32)},tok);assert.equal(second.http,201,JSON.stringify(second));
 // a stranger's business must never appear
 const other=await call('/pcom/register','POST',{...base,business_name:'Stranger Shop',request_key:'f'.repeat(32),email:'stranger@example.invalid',password:'synthetic-stranger-pass'});assert.equal(other.http,201,JSON.stringify(other));
 const ts=Math.floor(Date.now()/1000);let n=0;
 const alert=(b,kind,state,age)=>db.prepare("INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)").bind('a'.repeat(31)+(n++),'t:'+n,b,kind,'1'.repeat(32),state,ts-age,ts-age).run();
 await alert(first,'order','submitted',30);await alert(second.id,'request','submitted',20);await alert(second.id,'fulfilment','ready',10);await alert(other.profile.id,'order','submitted',5);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 const box=page.locator('#account-notices');await box.waitFor({timeout:15000});
 await until(async()=>(await box.locator('[role=status]').innerText()).startsWith('3 '));
 const text=await box.innerText();assert.ok(text.includes('Second Shop')&&text.includes('Restore')===false);assert.ok(!text.includes('Stranger'),'no other account\'s business');
 assert.equal(await box.locator('.notice-item').count(),3);
 assert.equal(await page.locator('.business-card .unread-badge').count(),2);
 assert.ok(!/order · submitted|delivery_failed/.test(text),'plain wording, no codes');
 // open the right business and tab from a notification
 await box.locator('.notice-item',{hasText:'Customer request'}).click();
 await page.getByRole('heading',{name:'Messages'}).waitFor({timeout:10000});
 assert.equal(await page.locator('#simple-title').innerText(),'Second Shop');
 // back to the list, mark everything read
 await page.locator('#simple-nav').getByRole('button',{name:'More',exact:true}).click();await page.getByRole('button',{name:'My businesses',exact:true}).click();
 await page.locator('#account-notices').getByRole('button',{name:'Mark all as read'}).click();
 await until(async()=>(await page.locator('#account-notices [role=status]').innerText()).includes('Nothing new'));
 assert.equal((await call('/businesses/'+first+'/pcom/alerts/unread','GET',undefined,tok)).unread,0);
 assert.deepEqual(errors,[]);
});
