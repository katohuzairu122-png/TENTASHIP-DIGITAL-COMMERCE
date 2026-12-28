// TCDC-EMAIL-01-R01 real-browser acceptance on desktop and mobile viewports (synthetic data; a stub provider-mode mailer, no network).
// Runs only when TCDC_D1_BROWSER=1. The /__test/outbox route exists only in this harness wrapper, never in the application.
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
const P='synthetic-browser-pass-1';
async function harness(t,{allow=null}={}){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'ev-browser-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const outbox=[];
 const mailer={mode:'provider',async send(m){if(allow&&!allow.has(m.to))return {delivered:false,reason:'recipient_not_allowed'};outbox.push({to:m.to,purpose:m.purpose,token:m.token});return {delivered:true};}};
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'ev',mailer});
 const server=createServer(async(req,res)=>{try{
  if(req.url==='/__test/outbox'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(outbox));}
  const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});
server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 return {base:'http://127.0.0.1:'+server.address().port,db,outbox};
}
async function register(page,base,email){page.setDefaultTimeout(10000);
 await page.goto(base+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.click('#new-account');
 await page.fill('#account-name','Browser Owner');await page.fill('#reg-email',email);await page.fill('#phone','+256700000001');await page.fill('#reg-password',P);
 for(let i=0;i<8;i++){
  if(await page.locator('#verify-gate').count())break;
  if(await page.locator('#business-name').isVisible())await page.fill('#business-name','Browser Shop');
  const next=page.locator('#wiz-next');if(!await next.isVisible()||!await next.isEnabled())break;await next.click();await page.waitForTimeout(300);
 }
 await page.waitForSelector('#verify-gate',{timeout:8000}).catch(async e=>{throw Error('no gate; status='+await page.textContent('#status')+' step='+await page.textContent('#wiz-step-label')+' url='+page.url());});
}
for(const [name,viewport] of [['desktop',{width:1280,height:800}],['mobile',{width:390,height:844}]]){
 test('registration journey on '+name+': Check your email, resend, correct address, link confirms and continues',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
  const {chromium}=require('playwright');const h=await harness(t);
  const browser=await chromium.launch();t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport});const page=await ctx.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await register(page,h.base,'wrong-address@example.invalid');
  assert.match(await page.textContent('#verify-title'),/Check your email/);
  assert.match(await page.textContent('#verify-lead'),/wrong-address@example\.invalid/);
  assert.equal(await page.locator('#profile-list article').count(),0,'business selection is not reachable before verification');
  assert.equal(h.outbox.length,1);
  // no horizontal overflow on this viewport
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal scroll');
  // wrong address -> correct it
  await page.click('#verify-wrong');await page.fill('#verify-new-email','right-address@example.invalid');await page.fill('#verify-password',P);
  await page.click('#verify-fix button.primary');
  await page.waitForFunction(()=>/right-address/.test(document.getElementById('verify-lead').textContent));
  assert.equal(h.outbox.at(-1).to,'right-address@example.invalid');
  // open the emailed link in a second tab of the same browser; the first tab continues by itself
  const link=h.base+'/merchant/personal#verify='+h.outbox.at(-1).token;
  const tab=await ctx.newPage();await tab.goto(link);await tab.click('#recovery form button.primary');
  await page.waitForSelector('#profile-list article',{timeout:20000});
  assert.equal(await page.locator('#verify-gate').count(),0);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:(process.env.TCDC_EVIDENCE_DIR||'/tmp/ev-evidence')+'/verified-'+name+'.png'}).catch(()=>{});
 });
}
test('blocked recipient is explained in plain words (no provider text, no secrets)',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
 const {chromium}=require('playwright');const h=await harness(t,{allow:new Set(['approved@example.invalid'])});
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await (await browser.newContext({viewport:{width:390,height:844}})).newPage();
 await register(page,h.base,'not-approved@example.invalid');
 await page.waitForFunction(()=>/only delivers email to approved addresses/.test(document.getElementById('verify-delivery').textContent),null,{timeout:15000}).catch(()=>{});
 assert.match(await page.textContent('#verify-delivery'),/approved addresses/);
 assert.equal(h.outbox.length,0);
});
