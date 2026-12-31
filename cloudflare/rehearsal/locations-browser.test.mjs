// R03J: plain delivery settings (no JSON or minor units) and the optional Google Maps check link. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
import {approve} from './approval-fixture.mjs';
const require=createRequire(import.meta.url);
const cred={email:'loc-merchant@example.invalid',password:'synthetic-loc-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'loc-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'loc'});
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
test('R03J delivery card and map link',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));return {status:r.status,...j};};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const biz=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const cat=(await call('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok)).id;
 await db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1 WHERE business_id=?").bind(biz).run();await approve(db,biz);
 const sf=await call('/businesses/'+biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'loc-cafe',expected_revision:0},tok);assert.ok(sf.status<300,JSON.stringify(sf));
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 await page.locator('#simple-nav').getByRole('button',{name:/^(Catalogue|Products|Services)$/}).click();
 await page.getByRole('button',{name:'Publishing and storefront settings'}).click();
 const card=page.locator('.delivery-card');await card.waitFor();
 const text=await card.innerText();assert.ok(!/JSON|minor units|amount_minor/i.test(text),'no technical terms');
 assert.equal(await page.getByText('Geographic delivery zones').count(),0);
 await card.getByLabel('You can deliver to customers').check();await card.getByLabel('Delivery currency').selectOption('UGX');
 await card.getByLabel('Standard delivery fee').fill('5000');
 await card.getByRole('button',{name:'Add delivery area'}).click();
 await card.getByLabel('Area name').first().fill('Ntinda Market');await card.getByLabel('Fee for this area').first().fill('3000');
 await card.getByRole('button',{name:'Save delivery settings'}).click();
 await until(async()=>(await page.locator('#status').innerText()).includes('Delivery settings saved'));
 const saved=await call('/businesses/'+biz+'/pcom/checkout','GET',undefined,tok);
 assert.equal(saved.delivery,true);assert.equal(saved.delivery_fee_minor,5000);assert.equal(saved.delivery_currency,'UGX');
 assert.deepEqual(saved.delivery_zones.map(z=>[z.code,z.label,z.amount_minor]),[['ntinda-market','Ntinda Market',3000]]);
 // an incomplete area is explained in plain words and nothing is saved
 const c2=page.locator('.delivery-card');await c2.getByRole('button',{name:'Add delivery area'}).click();
 await c2.getByLabel('Area name').last().fill('Kololo');await c2.getByRole('button',{name:'Save delivery settings'}).click();
 await page.getByText('Enter a fee for each delivery area').waitFor();
 assert.equal((await call('/businesses/'+biz+'/pcom/checkout','GET',undefined,tok)).delivery_zones.length,1);
 // Contact: the Maps link is built from the address with the fixed template and carries the consent wording
 await page.locator('#simple-nav').getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('button',{name:/Contact/}).first().click();
 await page.getByLabel('Business address (optional)').fill('Plot 4, Kampala Road');
 const href=await page.getByRole('link',{name:/Google Maps/}).getAttribute('href');
 assert.equal(href,'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent('Plot 4, Kampala Road'));
 assert.equal(await page.getByRole('link',{name:/Google Maps/}).getAttribute('rel'),'noopener noreferrer');
 await page.getByText('you agree that customers can see your business address').waitFor();
 assert.deepEqual(errors,[]);
});
