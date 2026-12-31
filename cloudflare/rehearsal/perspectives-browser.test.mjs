// R03G: Manage / Private preview / Public view, and one set of product counters. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
const cred={email:'persp-merchant@example.invalid',password:'synthetic-persp-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'persp-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'persp'});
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
test('R03G perspectives: counters agree, private preview shows the draft, public view never does',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const api=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));assert.ok(r.status<300,m+' '+p+' '+r.status+JSON.stringify(j));return j;};
 const tok=(await api('/auth/login','POST',cred)).access_token;
 const biz=(await api('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const cat=(await api('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok)).id,cp='/businesses/'+biz+'/catalogues/'+cat;
 const ids={};for(const n of ['Draft Alpha','Draft Beta','Draft Gamma'])ids[n]=(await api(cp+'/entries','POST',{name:n,kind:'product'},tok)).id;
 const soldOut={description:'',sku:'',specifications:{Availability:'Temporarily unavailable'},attributes:{},variants:[],media:[],price:null};
 await api(cp+'/entries/'+ids['Draft Gamma']+'/details','PUT',{expected_revision:(await api(cp,'GET',undefined,tok)).revision,details:soldOut},tok);
 const browser=await chromium.launch();t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:375,height:850}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));const requests=[];page.on('request',r=>requests.push(r.url()));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 const nav=page.locator('#simple-nav'),counts=()=>page.locator('[data-counts]').first().innerText();
 await nav.getByRole('button',{name:/^(Catalogue|Products|Services)$/}).click();
 await page.getByRole('button',{name:'Public view'}).waitFor();
 for(const v of ['Manage','Private preview','Public view'])assert.equal(await page.getByRole('button',{name:v,exact:true}).count(),1,v);
 const manageCounts=await counts();assert.match(manageCounts,/^3 products · 2 available · 1 sold out/);
 await nav.getByRole('button',{name:'Menu',exact:true}).click();await page.getByRole('heading',{name:'Your menu'}).waitFor();
 assert.equal((await counts()).split(' · ').slice(0,3).join(' · '),manageCounts.split(' · ').slice(0,3).join(' · '),'Menu and Catalogue show the same counters');
 // Public view of an unpublished menu: nothing public, no draft, no private preview request
 const before=requests.length;await page.getByRole('button',{name:'Public view',exact:true}).click();
 await page.locator('[data-state=not-public]').waitFor();
 assert.equal(await page.locator('iframe').count(),0);assert.ok(!(await page.content()).includes('Draft Alpha'));
 assert.ok(!requests.slice(before).some(u=>u.includes('/preview')),'public view must not call the private preview');
 // Private preview shows the draft to the signed-in merchant
 await page.getByRole('button',{name:'Private preview',exact:true}).click();await page.locator('iframe.preview-frame').waitFor();
 assert.ok((await page.locator('iframe.preview-frame').getAttribute('srcdoc')).includes('Draft Alpha'));
 // Publish, then add a new draft item: public view shows the published menu only
 await db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?").bind(biz).run();await approve(db,biz);
 await api(cp+'/publish','POST',{expected_revision:(await api(cp,'GET',undefined,tok)).revision},tok);
 await api(cp+'/entries','POST',{name:'Draft Delta',kind:'product'},tok);
 await page.getByRole('button',{name:'Manage',exact:true}).click();await page.getByRole('button',{name:'Public view',exact:true}).click();
 await page.locator('iframe.preview-frame').waitFor();
 const publicDoc=await page.locator('iframe.preview-frame').getAttribute('srcdoc');
 assert.ok(publicDoc.includes('Draft Alpha'),'published item is public');assert.ok(!publicDoc.includes('Draft Delta'),'an unpublished draft never appears in the public view');
 await page.getByRole('button',{name:'Private preview',exact:true}).click();await page.locator('iframe.preview-frame').waitFor();
 assert.ok((await page.locator('iframe.preview-frame').getAttribute('srcdoc')).includes('Draft Delta'),'the private preview shows the draft');
 assert.deepEqual(errors,[]);
});
