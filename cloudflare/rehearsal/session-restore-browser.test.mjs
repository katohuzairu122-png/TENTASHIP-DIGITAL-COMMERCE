// TCDC session-restore: a signed-in merchant must not see the sign-in form flash while a reload restores the session.
// Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1. Server behaviour is unchanged (see session-resume.test.mjs).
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
const cred={email:'restore-merchant@example.invalid',password:'synthetic-restore-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'restore-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'restore'});
 const server=createServer(async(req,res)=>{try{
  const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));
  const h={};for(const [k,v] of r.headers)if(k!=='set-cookie')h[k]=v;const sc=r.headers.getSetCookie?.();if(sc?.length)h['set-cookie']=sc;
  res.writeHead(r.status,h);res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const url='http://127.0.0.1:'+server.address().port;
 const reg=await fetch(url+'/api/v1/pcom/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,business_name:'Restore Cafe',request_key:'b'.repeat(32),...cred})});
 assert.equal(reg.status,201);
 return {url};
}
async function signIn(page,url){
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
}
const skip={skip:process.env.TCDC_D1_BROWSER!=='1'};
test('reload while resume is slow shows a neutral note, never the sign-in form, then the workspace',skip,async t=>{
 const {chromium}=require('playwright');const h=await harness(t);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:390,height:800}});const page=await ctx.newPage();page.setDefaultTimeout(10000);
 await signIn(page,h.url);
 await page.route('**/api/v1/auth/session/resume',async route=>{await new Promise(r=>setTimeout(r,1500));await route.continue();});
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForSelector('#session-restoring',{timeout:3000});
 assert.equal(await page.locator('#access').isVisible(),false,'sign-in form must not flash while the session is being restored');
 await page.waitForSelector('#session-restoring',{state:'hidden',timeout:8000});
 assert.equal(await page.locator('#access').isVisible(),false,'workspace, not the sign-in form, after the session is restored');
 assert.equal(await page.locator('#session-restoring').isVisible(),false);
});
test('with no session the form returns as soon as the server answers',skip,async t=>{
 const {chromium}=require('playwright');const h=await harness(t);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await (await browser.newContext()).newPage();page.setDefaultTimeout(10000);
 await page.goto(h.url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('#access',{state:'visible',timeout:5000});
 assert.equal(await page.locator('#session-restoring').isVisible(),false,'note is hidden once the form is shown');
});
test('if the server is too slow the form returns after 3 seconds and nothing is stuck',skip,async t=>{
 const {chromium}=require('playwright');const h=await harness(t);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await (await browser.newContext()).newPage();page.setDefaultTimeout(10000);
 await page.route('**/api/v1/auth/session/resume',async route=>{await new Promise(r=>setTimeout(r,6000));await route.fulfill({status:200,contentType:'application/json',body:'{"resumed":false}'});});
 await page.goto(h.url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.waitForSelector('#session-restoring',{timeout:2000});
 await page.waitForSelector('#access',{state:'visible',timeout:5000});
 assert.equal(await page.locator('#session-restoring').isVisible(),false);
});
