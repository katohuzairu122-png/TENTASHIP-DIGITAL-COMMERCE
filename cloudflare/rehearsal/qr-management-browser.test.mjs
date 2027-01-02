// R03K: QR management: stable code, customisation, PNG decode, print sheet, independent Discover visibility. Synthetic data, real Chromium; runs only when TCDC_D1_BROWSER=1.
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
import {approve} from './approval-fixture.mjs';
const require=createRequire(import.meta.url);
const cred={email:'qrm-merchant@example.invalid',password:'synthetic-qrm-pass'};
const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
async function harness(t){
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'qrm-'+randomBytes(3).toString('hex')}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 // Synthetic harness only: sign-in must issue a full session (no MFA enrolment step) so the reload path is what is tested.
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'qrm'});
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
test('R03K QR management',skip,async t=>{
 const {chromium}=require('playwright');const {url,db}=await harness(t);
 const call=async(p,m='GET',d,tok)=>{const r=await fetch(url+'/api/v1'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>({}));return {...j,http:r.status};};
 const tok=(await call('/auth/login','POST',cred)).access_token;
 const biz=(await call('/pcom/profiles','GET',undefined,tok)).items[0].id;
 const cat=(await call('/businesses/'+biz+'/catalogues','POST',{name:'Menu'},tok)).id,cp='/businesses/'+biz+'/catalogues/'+cat;
 await call(cp+'/entries','POST',{name:'Item One',kind:'product'},tok);
 await db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?").bind(biz).run();await approve(db,biz);
 assert.ok((await call('/businesses/'+biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias:'qrm-cafe',expected_revision:0},tok)).http<300);
 const pub=await call(cp+'/publish','POST',{expected_revision:(await call(cp,'GET',undefined,tok)).revision},tok);assert.ok(pub.http<300,JSON.stringify(pub));
 const browser=await chromium.launch();t.after(()=>browser.close());
 const ctx=await browser.newContext({viewport:{width:375,height:850},acceptDownloads:true});const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(url+'/merchant/personal',{waitUntil:'domcontentloaded'});
 await page.fill('#email',cred.email);await page.fill('#password',cred.password);await page.click('#login button[type=submit]');
 await page.waitForSelector('#access',{state:'hidden',timeout:10000});
 await page.getByRole('button',{name:'Open business'}).first().click();
 await page.locator('#simple-nav').getByRole('button',{name:'Menu',exact:true}).click();
 const card=page.locator('.share-card');await card.waitFor({timeout:15000});
 // destination is shown in words
 assert.match(await card.locator('.qr-destination').innerText(),/This code opens: https?:\/\/.+\/b\/qrm-cafe/);
 // customise: dark blue, large, name shown; then save PNG and decode it
 await card.getByLabel('Code colour').selectOption('#0b3d91');await card.getByLabel('Size for saving and printing').selectOption('1200');
 const [dl]=await Promise.all([page.waitForEvent('download'),card.getByRole('button',{name:'Save as picture (PNG)'}).click()]);
 assert.equal(dl.suggestedFilename(),'menu-qr.png');
 const bytes=readFileSync(await dl.path());assert.equal(bytes.subarray(1,4).toString(),'PNG');
 const dp=await ctx.newPage();await dp.goto('about:blank');
 const decoded=await dp.evaluate(async([b64,src])=>{const s=document.createElement('script');s.textContent=src;document.head.append(s);const img=new Image();img.src='data:image/png;base64,'+b64;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const x=c.getContext('2d');x.drawImage(img,0,0);const r=jsQR(x.getImageData(0,0,c.width,c.height).data,c.width,c.height);return r?r.data:null;},[bytes.toString('base64'),readFileSync('node_modules/jsqr/dist/jsQR.js','utf8')]);
 assert.ok(decoded&&/\/shop\/[a-f0-9]{32}$/.test(decoded),'customised PNG still decodes to the stable business address: '+decoded);
 // the original SVG download is unchanged
 const [svg]=await Promise.all([page.waitForEvent('download'),card.getByRole('button',{name:'Download QR'}).click()]);assert.equal(svg.suggestedFilename(),'menu-qr.svg');
 // print sheet is built and removed again
 await page.evaluate(()=>{window.print=()=>{window.__sheet=!!document.querySelector('#qr-print img')&&document.body.classList.contains('printing-qr');dispatchEvent(new Event('afterprint'));};});
 await card.getByRole('button',{name:'Print QR sheet'}).click();await until(async()=>(await page.evaluate(()=>window.__sheet))!==undefined);
 assert.equal(await page.evaluate(()=>window.__sheet),true);assert.equal(await page.locator('#qr-print').count(),0);
 // visibility is independent: QR-only by default, Discover is a separate choice and the code keeps working
 await card.getByText('reachable only by your QR code or link').waitFor();
 await card.getByRole('button',{name:'Also list in Discover'}).click();
 await card.getByText('also listed in Discover').waitFor({timeout:8000});
 assert.equal((await call('/businesses/'+biz+'/pcom/discovery','GET',undefined,tok)).enabled,true);
 const still=await fetch(url+'/s/qrm-cafe');assert.equal(still.status,200,'direct link works regardless of Discover');
 // table and product codes: create, download, print, turn off (UWS-05: input, review by list, execute once, finish with a status)
 const ctxCard=page.locator('.context-qr');await ctxCard.waitFor();
 await ctxCard.getByLabel('Name on the code (for example Table 4)').fill('Table 7');
 await ctxCard.getByRole('button',{name:'Create code'}).click();
 await ctxCard.getByText('Table 7').first().waitFor({timeout:8000}).catch(async e=>{throw new Error(e.message+' STATUS='+await page.locator('[role=status],[role=alert]').allInnerTexts());});
 const made=(await call('/businesses/'+biz+'/qr','GET',undefined,tok)).items.filter(x=>x.kind==='table'&&x.label==='Table 7');assert.equal(made.length,1,'exactly one table code was created (no duplicate)');
 const row=page.locator('.context-qr-list li',{hasText:'Table 7'});
 const [tsvg]=await Promise.all([page.waitForEvent('download'),row.getByRole('button',{name:'Download code'}).click()]);assert.match(tsvg.suggestedFilename(),/^tentaship-code-[a-f0-9]{8}\.svg$/);
 assert.ok(readFileSync(await tsvg.path()).toString().startsWith('<svg'));
 await row.getByRole('button',{name:'Turn off'}).click();await page.locator('.context-qr-list li',{hasText:'Table 7'}).getByText('Off').waitFor({timeout:8000});
 assert.equal((await fetch(url+'/q/'+made[0].id)).status,404,'a turned-off code no longer opens the menu');
 assert.deepEqual(errors,[]);
});
