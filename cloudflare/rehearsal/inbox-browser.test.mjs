// R03I: chat-style Messages list: filter menu, search, unread, timestamps; no delivery/read receipts. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'inb-merchant@example.invalid',password:'synthetic-inb-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'inb-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'inb'});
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
test('R03I messages list',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});return r.json();};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const biz=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const cat=(await call('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok)).id;
 const ts=Math.floor(Date.now()/1000),sha=x=>randomBytes(16).toString('hex');
 const ins=async(name,state)=>{const id=sha();await db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at) VALUES (?,?,?,(SELECT id FROM branches WHERE business_id=? LIMIT 1),'product','store',?,1,?,?,?,?,?,?)").bind(id,biz,cat,biz,cat,sha(),sha(),JSON.stringify({lines:[{name,quantity:2}]}),state,ts,ts).run();return id;};
 const a=await ins('Samosa tray','submitted');await ins('Chapati pack','submitted');await ins('Old question','cancelled');
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 await page.locator('#simple-nav').getByRole('button',{name:'Messages',exact:true}).click();
 await page.getByRole('heading',{name:'Messages'}).waitFor();
 const rows=page.locator('.inbox-row');await rows.first().waitFor();
 assert.equal(await rows.count(),3);assert.equal(await page.locator('.inbox-row[data-unread]').count(),2);
 assert.ok((await page.locator('.inbox-time').first().innerText()).length>3,'timestamp shown');
 const text=await page.locator('#simple-view').innerText();assert.ok(!/delivered|seen by customer|read receipt/i.test(text),'no fabricated receipts');
 // filters live in the hamburger menu, closed by default
 assert.equal(await page.locator('.inbox-menu').isHidden(),true);
 await page.locator('.inbox-burger').click();await page.locator('.inbox-menu button[data-filter=history]').click();
 await page.locator('.inbox-row').first().waitFor();assert.equal(await page.locator('.inbox-row').count(),1);
 await page.locator('.inbox-burger').click();await page.locator('.inbox-menu button[data-filter=all]').click();await until(async()=>(await page.locator('.inbox-menu button[data-filter=all]').getAttribute('aria-pressed'))==='true'&&(await page.locator('.inbox-row').count())===3);
 // search
 await page.locator('.inbox-search').fill('chapati');assert.equal(await page.locator('.inbox-row').count(),1);
 await page.locator('.inbox-search').fill('');assert.equal(await page.locator('.inbox-row').count(),3);
 // opening a conversation clears unread on this device only
 await page.locator('.inbox-row',{hasText:'Samosa'}).locator('.inbox-item').click();
 await page.getByRole('button',{name:'Conversation with the customer'}).waitFor();
 assert.equal(await page.locator('.inbox-row[data-unread]').count(),1);
 const stored=await page.evaluate(()=>localStorage.getItem('tcdc.seen.v1'));assert.ok(stored&&stored.includes(a),'seen marker stores ids only');assert.ok(!/Samosa/.test(stored));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'fits viewport');
 assert.deepEqual(errors,[]);
});
