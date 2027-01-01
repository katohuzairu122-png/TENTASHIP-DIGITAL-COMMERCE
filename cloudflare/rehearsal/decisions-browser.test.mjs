// R03H: merchant review-decision notices, explicit publication and pre-publication ordering preferences. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'dec-merchant@example.invalid',password:'synthetic-dec-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'dec-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'dec'});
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
const skip={skip:process.env.TCDC_D1_BROWSER!=='1'};
test('R03H decisions are shown, approval never publishes, ordering can be set before publication',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const api=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));assert.ok(r.status<300,m+' '+p+' '+r.status+JSON.stringify(j));return j;};
 const tok=(await api('/auth/login','POST',cred)).access_token;
 const biz=(await api('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const cat=(await api('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok)).id,cp='/businesses/'+biz+'/catalogues/'+cat;
 await api(cp+'/entries','POST',{name:'Item One',kind:'product'},tok);
 await api('/businesses/'+biz+'/pcom/publication/reviews','POST',{kind:'first_business',request_key:'c'.repeat(32)},tok);
 // Simulate the operator decision at the data level (the operator API needs named institutional MFA, covered elsewhere).
 await db.prepare("UPDATE publication_reviews SET status='corrections',decided_at=unixepoch(),decision_reason='Add a clearer business name',revision=revision+1 WHERE business_id=?").bind(biz).run().catch(e=>{throw new Error('decision fixture: '+e.message)});
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 // Without the ordering capability the form is replaced by a plain explanation (server gate unchanged)
 await page.locator('#simple-nav').getByRole('button',{name:'Menu',exact:true}).click();
 await page.getByRole('heading',{name:'Your menu'}).waitFor();
 await page.getByText('Order requests become available once ordering is enabled').waitFor();
 // Migration 0050: before approval the page offers only the recorded wish (never the ordering switch itself)
 await page.locator('form',{hasText:'Ordering preferences'}).waitFor();
 assert.equal(await page.getByLabel('I want to accept order requests').count(),1);
 assert.equal(await page.getByText('This only records your wish').count(),1);
 await db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1 WHERE business_id=?').bind(biz).run();
 await page.locator('#simple-nav').getByRole('button',{name:'Home',exact:true}).click();await page.locator('#simple-nav').getByRole('button',{name:'Menu',exact:true}).click();
 await page.getByRole('heading',{name:'Your menu'}).waitFor();
 const note=page.locator('[data-decision="corrections"]');await note.waitFor();
 assert.match(await note.innerText(),/Corrections requested: your business.*Add a clearer business name/);
 // Ordering preference is available while still private, and it saves
 await page.getByText('only takes effect once you publish your menu').waitFor();
 const form=page.locator('form',{hasText:'Ordering preferences'});await form.waitFor();
 await form.getByLabel('Accept order requests').selectOption('yes');await form.getByRole('button',{name:'Save'}).click();
 await page.waitForTimeout(800);
 assert.equal((await api(cp+'/ordering','GET',undefined,tok)).enabled,true);
 // Now approve: still nothing is public
 await db.prepare("INSERT INTO publication_approvals SELECT business_id,1,1,0,activity,unixepoch() FROM pcom_profiles WHERE business_id=? ON CONFLICT(business_id) DO UPDATE SET business_approved=1,menu_gate=1,menu_approved=0").bind(biz).run();
 await api('/businesses/'+biz+'/pcom/publication/reviews','POST',{kind:'first_menu',catalogue_id:cat,request_key:'d'.repeat(32)},tok);
 await db.prepare("UPDATE publication_reviews SET status='approved',decided_at=unixepoch(),revision=revision+1 WHERE business_id=? AND status='pending'").bind(biz).run();
 await page.locator('#simple-nav').getByRole('button',{name:'Home',exact:true}).click();await page.locator('#simple-nav').getByRole('button',{name:'Menu',exact:true}).click();
 await page.locator('[data-decision="approved"]').waitFor();
 await page.getByText('Approval does not publish anything').waitFor();
 const pub=await fetch(url+'/store/'+cat);assert.notEqual(pub.status,200,'approval alone must not publish');
 assert.deepEqual(errors,[]);
});

test('R04 merchant fixed loader and automatic in-app approval on returning to dashboard',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const api=async(p,m='GET',d,token)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});assert.ok(r.ok,p+' '+r.status);return r.json();};
 const token=(await api('/auth/login','POST',cred)).access_token;
 const biz=(await api('/pcom/profiles','GET',undefined,token)).items[0].id,urlPath='/businesses/'+biz;
 const review=await api(urlPath+'/pcom/publication/reviews','POST',{kind:'first_business',request_key:'e'.repeat(32)},token);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await signIn(page,url);await page.locator('#account-notices').waitFor({timeout:15000});
 // Hold the Home overview response: publication and notices must be requested
 // before it completes (one network wave, rather than the old sequential waterfall).
 let release;const held=new Promise(r=>{release=r;});
 await page.route('**/api/v1'+urlPath+'/overview',async route=>{await held;await route.continue();});
 const publication=page.waitForRequest('**/api/v1'+urlPath+'/pcom/publication',{timeout:10000});
 const notices=page.waitForRequest('**/api/v1'+urlPath+'/pcom/notices',{timeout:10000});
 try{await page.getByRole('button',{name:'Open business'}).first().click();await Promise.all([publication,notices]);}finally{release();}
 await page.locator('#simple-view').getByText('Publication approval: Waiting for review',{exact:false}).waitFor();
 await page.unroute('**/api/v1'+urlPath+'/overview');
 // Inspect real CSS in merchant runtime against the actual cloned mark, including reduced motion.
 const animations=async()=>page.evaluate(()=>{const mark=document.querySelector('.tcdc-brand-mark'),box=document.createElement('div');box.className='tcdc-loader';const copy=mark.cloneNode(true);box.append(copy);document.body.append(box);const arr=[getComputedStyle(copy.querySelector('circle[r="17"]')).animationName,getComputedStyle(copy.querySelector('g[fill="none"] path')).animationName,getComputedStyle(copy.querySelector('g[fill="#33EDC7"] > path')).animationName,getComputedStyle(mark.querySelector('circle[r="17"]')).animationName];box.remove();return arr;});
 assert.deepEqual(await animations(),['tcdc-orbit','none','none','none']);
 await page.emulateMedia({reducedMotion:'reduce'});assert.deepEqual(await animations(),['none','none','none','none']);await page.emulateMedia({reducedMotion:'no-preference'});
 // Synthetic decision fixture only; production operator authorization is exercised in admin_access_acceptance.py.
 await db.batch([db.prepare("UPDATE publication_reviews SET status='approved',decided_at=unixepoch(),decision_reason='Synthetic approval',revision=revision+1 WHERE id=?").bind(review.id),db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,revision=revision+1 WHERE business_id=?').bind(biz),db.prepare('INSERT INTO publication_approvals SELECT business_id,1,1,0,activity,unixepoch() FROM pcom_profiles WHERE business_id=?').bind(biz)]);
 await page.waitForTimeout(5100); // Clear the foreground-check debounce, regardless of browser focus events.
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.locator('.stored-notices').getByText('Your business has been approved.',{exact:false}).waitFor({timeout:15000});
 assert.match(await page.locator('.stored-notices').innerText(),/Submit your first menu for approval before going live/);
 assert.match(await page.locator('#simple-view').innerText(),/Publication approval: Approved/);
 assert.equal((await api(urlPath+'/pcom/publication','GET',undefined,token)).can_publish,false);
 await page.locator('.stored-notices').getByRole('button',{name:'Mark as read'}).click();
 await page.locator('.stored-notices').waitFor({state:'detached'});
 assert.equal((await api(urlPath+'/pcom/notices','GET',undefined,token)).unread,0);
 assert.deepEqual(errors,[]);
});
