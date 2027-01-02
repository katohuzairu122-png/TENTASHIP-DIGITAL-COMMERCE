// BL-R01 navigation: account controls are summoned from More inside a business. Real browser (TCDC_BROWSER), synthetic data; runs only when TCDC_D1_BROWSER=1. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'nav-merchant@example.invalid',password:'synthetic-nav-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'nav-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'nav'});
 const server=createServer(async(req,res)=>{try{
  const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));
  const h={};for(const [k,v] of r.headers)if(k!=='set-cookie')h[k]=v;const sc=r.headers.getSetCookie?.();if(sc?.length)h['set-cookie']=sc;
  res.writeHead(r.status,h);res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(String(e));}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const url='http://127.0.0.1:'+server.address().port;
 const reg=await fetch(url+'/api/v1/pcom/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,business_name:'Perspective Cafe',request_key:'b'.repeat(32),...cred})});
 assert.equal(reg.status,201);
 const reg2=await fetch(url+'/api/v1/pcom/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,business_name:'Other Tenant Bakery',request_key:'c'.repeat(32),email:'nav-other@example.invalid',password:'synthetic-other-pass'})});
 assert.equal(reg2.status,201);
 return {url,db};
}

async function signIn(page,url){
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:15000});await page.waitForSelector('#profile-list',{state:'visible',timeout:15000});
}
const until=async(fn,ms=8000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw new Error('condition not met in time');};
const skip={skip:process.env.TCDC_D1_BROWSER!=='1'};
const VIEWPORTS=[[1280,800,'desktop'],[768,1024,'tablet'],[390,844,'mobile']];
const LOCALES={en:{more:'More',names:['My businesses','Account settings','Sign out']},fr:{},ar:{}};
test('Account controls are summoned from More inside a business',skip,async t=>{
 const engine=process.env.TCDC_BROWSER||'chromium';const pw=require('playwright')[engine];
 const out=process.env.TCDC_EVIDENCE_DIR||'/tmp/nav-evidence';(await import('node:fs')).mkdirSync(out,{recursive:true});
 const {url,db}=await harness(t);
 const browser=await pw.launch(engine==='chromium'?{args:['--no-sandbox']}:{});t.after(()=>browser.close());
 const overflow=p=>p.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth);
 const ctx=await browser.newContext({viewport:{width:1280,height:800}});
 const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await signIn(page,url);   // one sign-in: later passes resume the same server session after a reload (login is rate limited)
 const landed=()=>until(async()=>await page.locator('#profile-list').isVisible()||await page.locator('#simple-nav').isVisible(),20000);
 const toList=async()=>{if(await page.locator('#profile-list').isVisible())return;await page.locator('#simple-nav button').last().click();await page.locator('#simple-workspace .settings-group[role=group]').last().locator('button.r02-row').nth(0).click();await page.waitForSelector('#profile-list',{state:'visible',timeout:15000});};
 for(const loc of ['en','fr','ar'])for(const [w,h,label] of VIEWPORTS){
  await page.setViewportSize({width:w,height:h});await page.evaluate(l=>localStorage.setItem('tcdc.locale',l),loc);await page.reload({waitUntil:'domcontentloaded'});await landed();
  const tag=loc+' '+label;
  assert.equal(await page.evaluate(()=>document.documentElement.dir),loc==='ar'?'rtl':'ltr',tag+' direction');
  await toList();
  // business list: the bar is shown with Account and Sign out; no self-link to My businesses
  assert.ok(await page.locator('#session-actions').isVisible(),tag+' bar visible on list');
  assert.ok(await page.locator('#open-account').isVisible()&&await page.locator('#sign-out').isVisible(),tag+' Account and Sign out reachable on list');
  assert.ok(await page.locator('#back-profiles').isHidden(),tag+' no self-link on the list');
  const listText=await page.locator('#profile-list').innerText();
  assert.ok(listText.includes('Perspective Cafe')&&!listText.includes('Other Tenant Bakery'),tag+' isolation on list');
  await page.locator('#profile-list article.business-card').first().locator('button').first().click();
  await page.waitForSelector('#simple-nav',{state:'visible',timeout:15000});
  assert.ok(await page.locator('#session-actions').isHidden(),tag+': bar hidden inside business');
  assert.ok(!(await page.locator('#simple-workspace').innerText()).includes('Other Tenant Bakery'),tag+' isolation in workspace');
  await page.locator('#simple-nav button').last().click();   // More is the last tab
  const rows=page.locator('#simple-workspace .settings-group[role=group]').last().locator('button.r02-row');
  assert.equal(await rows.count(),3,tag+': three account rows');
  assert.ok(await overflow(page),tag+': no horizontal overflow');
  await page.screenshot({path:`${out}/nav-more-${loc}-${label}-${engine}.png`});
  await rows.nth(1).click();await page.waitForSelector('#account-security',{state:'visible',timeout:15000});
  assert.ok(await page.locator('#session-actions').isVisible()&&await page.locator('#sign-out').isVisible()&&await page.locator('#back-profiles').isVisible(),tag+' bar on account screen');
  assert.ok(await overflow(page),tag+': account screen no overflow');
  if(loc==='en'&&label==='mobile')await page.screenshot({path:`${out}/nav-account-en-mobile-${engine}.png`});
  await page.locator('#back-profiles').click();await page.waitForSelector('#profile-list',{state:'visible'});
 }
 assert.deepEqual(errors,[],'no script errors');await ctx.close();
});
test('Sign-out via More ends the session and a reload does not resume it; expiry returns to sign-in',skip,async t=>{
 const engine=process.env.TCDC_BROWSER||'chromium';const pw=require('playwright')[engine];
 const {url,db}=await harness(t);const browser=await pw.launch(engine==='chromium'?{args:['--no-sandbox']}:{});t.after(()=>browser.close());
 // sign out through More
 let page=await (await browser.newContext({viewport:{width:390,height:844}})).newPage();
 await signIn(page,url);await page.locator('#profile-list article.business-card').first().locator('button').first().click();await page.waitForSelector('#simple-nav',{state:'visible'});
 await page.locator('#simple-nav button').last().click();
 const so=page.locator('#simple-workspace button.r02-row',{hasText:/^Sign out$/});
 await so.dblclick();   // duplicate activation must be harmless
 await page.waitForSelector('#access',{state:'visible',timeout:10000});
 assert.equal(await db.prepare('SELECT count(*) n FROM sessions').first('n'),0,'session revoked server-side');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1200);
 assert.ok(await page.locator('#access').isVisible(),'reload after sign-out shows sign-in');
 // expiry: server drops the session while the workspace is open
 await signIn(page,url);await page.locator('#profile-list article.business-card').first().locator('button').first().click();await page.waitForSelector('#simple-nav',{state:'visible'});
 await db.prepare('DELETE FROM sessions').run();
 await page.locator('#simple-nav button',{hasText:/Orders/}).first().click();
 await page.waitForSelector('#access',{state:'visible',timeout:10000});
 const st=await page.locator('#status').textContent();assert.match(st,/session ended/i,'plain-language message shown, got: '+st);
});
