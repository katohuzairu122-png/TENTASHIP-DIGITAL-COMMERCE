// R03 closure (migration 0050): public profile, map link, catalogue order, stored decision notices, ordering preference. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'clos-merchant@example.invalid',password:'synthetic-clos-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'clos-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'clos'});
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
const until=async(fn,ms=12000)=>{const end=Date.now()+ms;for(;;){try{if(await fn())return;}catch{}if(Date.now()>end)throw Error('condition not met in time');await new Promise(r=>setTimeout(r,150));}};
test('R03 closure screens use the stored data',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const api=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));return {...j,http:r.status};};
 const tok=(await api('/auth/login','POST',cred)).access_token;
 const biz=(await api('/pcom/profiles','GET',undefined,tok)).items[0].id,B='/businesses/'+biz;
 const cat1=(await api(B+'/catalogues','POST',{name:'Menu'},tok)).id,cat2=(await api(B+'/catalogues','POST',{name:'Wholesale'},tok)).id;
 await api(B+'/catalogues/'+cat1+'/entries','POST',{name:'Loaf',kind:'product'},tok);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await signIn(page,url);
 // a stored decision exists before the merchant opens the business
 const uid=(await db.prepare('SELECT user_id FROM memberships WHERE business_id=?').bind(biz).first()).user_id;
 await db.prepare("INSERT INTO publication_reviews(id,business_id,kind,status,profile_revision,snapshot,snapshot_sha256,revision,request_hash,submitted_by,created_at) VALUES(?,?,'first_business','pending',1,'{}',?,1,'rh9',?,unixepoch())").bind('9'.repeat(32),biz,'0'.repeat(64),uid).run();
 await db.prepare("UPDATE publication_reviews SET status='corrections',decided_at=unixepoch(),decided_by='op',decision_reason='add a clearer photo' WHERE id=?").bind('9'.repeat(32)).run();
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('#access',{state:'hidden',timeout:10000}).catch(()=>{});
 // account-wide list shows the decision in its kind-specific wording (R04)
 await page.locator('#account-notices').waitFor({timeout:15000});
 await until(async()=>(await page.locator('#account-notices').innerText()).includes('Corrections requested'));
 await page.getByRole('button',{name:'Open business'}).first().click();
 await page.locator('#simple-nav').waitFor();
 // Home shows the stored decision with a read mark
 const stored=page.locator('.stored-notices [data-stored=corrections]');await stored.waitFor({timeout:10000});
 await stored.getByRole('button',{name:'Mark as read'}).click();
 await until(async()=>(await page.locator('.stored-notices').count())===0);
 assert.equal((await api(B+'/pcom/notices','GET',undefined,tok)).unread,0);
 // Public profile (More > Profile)
 const nav=page.locator('#simple-nav');await nav.getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('button',{name:/Business profile|Profile/}).first().click();
 await page.getByRole('heading',{name:'Business profile'}).waitFor();
 const prof=page.locator('form',{has:page.getByRole('heading',{name:'Public profile'})});
 await prof.getByLabel('Short description (shown on your menu page)').fill('Fresh bread baked every morning');
 await prof.getByLabel('Accent colour').selectOption('ocean');
 await prof.getByRole('button',{name:/^Save/}).click();
 await until(async()=>(await api(B+'/pcom/profile-details','GET',undefined,tok)).accent==='ocean');
 assert.equal((await api(B+'/pcom/profile-details','GET',undefined,tok)).description,'Fresh bread baked every morning');
 // Map link (More > Contact)
 await page.getByRole('button',{name:'Back to settings'}).click();
 await page.getByRole('button',{name:/Contact/}).first().click();
 await page.getByRole('heading',{name:'Contact and directions'}).waitFor();
 const ml=page.getByLabel('Google Maps link (optional)');await ml.fill('https://evil.example/maps/x');
 await page.getByRole('button',{name:/^Save business contact/i}).click();
 await page.getByText(/Only a Google Maps link/).waitFor({timeout:8000});
 await ml.fill('https://maps.app.goo.gl/Ab12Cd');await page.getByRole('button',{name:/^Save business contact/i}).click();
 await until(async()=>(await api(B+'/pcom/profile-details','GET',undefined,tok)).map_link==='https://maps.app.goo.gl/Ab12Cd');
 assert.equal((await api(B+'/pcom/profile-details','GET',undefined,tok)).description,'Fresh bread baked every morning','the contact save keeps the profile text');
 // Catalogue order: move Wholesale earlier
 await page.getByRole('button',{name:'Back to settings'}).click();
 await nav.getByRole('button',{name:/^(Catalogue|Products|Services)$/}).click();
 const all=page.getByRole('button',{name:'All catalogues'});if(await all.count())await all.first().click();
 await page.locator('.catalogue-card').first().waitFor();
 const names=()=>page.locator('.catalogue-card h4').allInnerTexts();
 const before=await names();assert.equal(before.length,2);
 const second=page.locator('.catalogue-card').nth(1);await second.getByRole('button',{name:'Manage'}).click();
 await second.getByRole('button',{name:'Move earlier'}).click();
 await until(async()=>JSON.stringify(await names())===JSON.stringify([before[1],before[0]]));
 assert.equal((await api(B+'/pcom/catalogue-order','GET',undefined,tok)).order.length,2);
 // Ordering preference: recorded, grants nothing
 await page.getByRole('button',{name:'All catalogues'}).first().click().catch(()=>{});
 await page.locator('.catalogue-card',{hasText:'Menu'}).getByRole('button',{name:'View catalogue'}).click();
 await nav.getByRole('button',{name:'Menu',exact:true}).click();await page.getByRole('heading',{name:'Your menu'}).waitFor();
 const wish=page.locator('form',{has:page.getByRole('heading',{name:'Ordering preferences'})});await wish.waitFor();
 await wish.getByLabel('I want to accept order requests').check();await wish.getByRole('button',{name:/^Save/}).click();
 await until(async()=>(await api(B+'/pcom/ordering-preference','GET',undefined,tok)).wants_orders===true);
 assert.equal((await db.prepare('SELECT orders FROM pcom_profiles WHERE business_id=?').bind(biz).first()).orders,0,'a wish switches nothing on');
 // The public page uses the profile after publication
 await db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?").bind(biz).run();await approve(db,biz);
 const cp=B+'/catalogues/'+cat1;await api(cp+'/publish','POST',{expected_revision:(await api(cp,'GET',undefined,tok)).revision},tok);
 await page.getByRole('button',{name:'Manage',exact:true}).click();await page.getByRole('button',{name:'Public view',exact:true}).click();await page.locator('iframe.preview-frame').waitFor();
 const doc=await page.locator('iframe.preview-frame').getAttribute('srcdoc');
 assert.ok(doc.includes('data-accent="ocean"')&&doc.includes('Fresh bread baked every morning'),'public page shows the saved description and accent');
 assert.deepEqual(errors,[]);
});
