// R03N: automated accessibility scan (axe-core) of the main merchant screens at phone, Pixel-7 emulation and desktop sizes. Not a WCAG certification. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createD1Application} from './application-d1.mjs';
const require=createRequire(import.meta.url);
const cred={email:'a11y-merchant@example.invalid',password:'synthetic-a11y-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'a11y-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'a11y'});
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
const AXE=()=>readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8');
test('R03N accessibility scan of the merchant screens',skip,async t=>{
 const pw=require('playwright');const {url}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});return {...(await r.json().catch(()=>({}))),http:r.status};};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const biz=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 await call('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok);await call('/businesses/'+biz+'/catalogues','POST',{name:'Wholesale'},tok);
 const browser=await pw.chromium.launch();t.after(()=>browser.close());
 const report=[];
 for(const [label,opts] of [['phone-375',{viewport:{width:375,height:850}}],['pixel7-emulated',pw.devices['Pixel 7']],['desktop-1280',{viewport:{width:1280,height:800}}]]){
  const ctx=await browser.newContext(opts);const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const scan=async name=>{await page.evaluate(AXE());const r=await page.evaluate(async()=>{const x=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations']});return x.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,help:v.help}));});for(const v of r)report.push({label,screen:name,...v});};
  await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});await page.waitForSelector('#login');await scan('sign-in');
  await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
  await page.waitForSelector('#access',{state:'hidden',timeout:10000});await page.locator('#profile-list .business-card').first().waitFor();await scan('my-businesses');
  await page.getByRole('button',{name:'Open business'}).first().click();await page.locator('#simple-nav').waitFor();await scan('home');
  const nav=page.locator('#simple-nav');
  await nav.getByRole('button',{name:/^(Catalogue|Products|Services)$/}).click();await page.getByRole('heading',{name:'Your catalogues'}).waitFor();await scan('catalogue-cards');
  await nav.getByRole('button',{name:'Menu',exact:true}).click();await page.getByRole('heading',{name:'Your menu'}).waitFor();await scan('menu');
  await nav.getByRole('button',{name:'Messages',exact:true}).click();await page.getByRole('heading',{name:'Messages'}).waitFor();await scan('messages');
  await nav.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('heading',{name:'Business settings'}).waitFor();await scan('settings');
  await page.locator('#simple-nav').getByRole('button',{name:'More',exact:true}).click();await page.getByRole('button',{name:'Account settings',exact:true}).click();await page.locator('.support-card').waitFor();await scan('account');
  assert.deepEqual(errors,[],label);await ctx.close();
 }
 // control: the scanner must catch a deliberate defect, otherwise an empty report proves nothing
 {const ctx=await browser.newContext();const page=await ctx.newPage();await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});await page.evaluate(AXE());
  const ids=await page.evaluate(async()=>{const i=document.createElement('img');i.src='data:,';document.body.append(i);const x=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a']},resultTypes:['violations']});return x.violations.map(v=>v.id);});
  assert.ok(ids.includes('image-alt'),'scanner control must flag a missing alt text');await ctx.close();}
 console.log('A11Y_REPORT '+JSON.stringify(report));
 const blocking=report.filter(v=>['critical','serious'].includes(v.impact));
 assert.deepEqual(blocking,[],'critical or serious accessibility violations: '+JSON.stringify(blocking));
});
