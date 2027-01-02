// R03M: compact editable opening hours and the central support card in Account settings. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'hrs-merchant@example.invalid',password:'synthetic-hrs-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'hrs-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'hrs'});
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
test('R03M opening hours and support',skip,async t=>{
 const {chromium}=require('playwright');const {url}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));return {...j,http:r.status};};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const biz=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 await page.locator('#simple-nav').getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('button',{name:/Opening hours|Hours/}).first().click();
 await page.getByRole('heading',{name:'Opening hours'}).waitFor();
 assert.equal(await page.locator('.hours-row').count(),7);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'fits viewport');
 // Sunday starts closed and hides its times; set Monday then copy it
 assert.equal(await page.locator('.hours-row[data-day="6"] input[type=time]').first().isHidden(),true);
 const mon=page.locator('.hours-row[data-day="0"]');await mon.locator('input[type=time]').nth(0).fill('09:30');await mon.locator('input[type=time]').nth(1).fill('17:00');
 await page.getByRole('button',{name:'Copy Monday to Tuesday–Friday'}).click();
 assert.equal(await page.locator('.hours-row[data-day="4"] input[type=time]').nth(0).inputValue(),'09:30');
 // closing before opening is explained and nothing is sent
 await mon.locator('input[type=time]').nth(1).fill('08:00');
 await page.getByRole('button',{name:/^Save/}).first().click();
 await page.getByText('closing time must be after opening time').waitFor({timeout:8000});
 await mon.locator('input[type=time]').nth(1).fill('17:00');await page.getByRole('button',{name:'Copy Monday to Tuesday–Friday'}).click();
 await page.getByRole('button',{name:/^Save/}).first().click();
 const saved=async()=>(await call('/businesses/'+biz+'/pcom/hours','GET',undefined,tok)).days;
 await until(async()=>{const d=await saved();return d&&d[0]&&d[0].open==='09:30';});
 const d=await saved();assert.equal(d[3].close,'17:00');assert.equal(d[6].closed,true);
 // support lives in Account settings; Help points to it
 await page.locator('#simple-nav').getByRole('button',{name:'More',exact:true}).click();await page.getByRole('button',{name:'Account settings',exact:true}).click();
 const card=page.locator('.support-card');await card.waitFor();
 assert.equal(await card.getByRole('link',{name:'Email Tentaship support'}).getAttribute('href'),'mailto:support@tentaship.uk?subject=Tentaship%20Commerce%20support');
 assert.equal(await card.getByRole('link',{name:'Open the Help centre'}).getAttribute('href'),'/help');
 assert.ok(!(await card.innerHTML()).includes(cred.email),'no account details in the support link');
 assert.deepEqual(errors,[]);
});
