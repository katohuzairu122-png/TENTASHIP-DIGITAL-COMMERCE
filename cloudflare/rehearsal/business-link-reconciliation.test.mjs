import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {normalizeBusinessLink} from './catalogue-authoring-d1.mjs';
import {renderMenuPage} from './menu-page-d1.mjs';
import {approvedQROrigin} from './storefront-qr-d1.mjs';
const id='a'.repeat(32),cat='b'.repeat(32),logo='/media/'+'c'.repeat(32),cover='/media/'+'d'.repeat(32),foreign='/media/'+'e'.repeat(32);
const entries=[{id,kind:'product',name:'Coffee',details:{media:[{kind:'image',url:logo,alt:'Logo'},{kind:'image',url:cover,alt:'Cover'}],price:{currency:'KWD',amount_minor:1500,minor_unit_digits:3}}}];
const input={logo,cover,gallery:[cover],updates:[{title:'<b>Latest</b>',body:'New <script> products'}]};
test('branding draft accepts only same-catalogue active existing image references',()=>{
 assert.deepEqual(normalizeBusinessLink(input,entries),input);
 for(const bad of [{...input,logo:foreign},{...input,cover:'https://example.invalid/x'},{...input,gallery:[cover,cover]},{...input,gallery:[null]},{...input,updates:[{title:'x',body:''}]},{...input,extra:1}])assert.throws(()=>normalizeBusinessLink(bad,entries));
 assert.throws(()=>normalizeBusinessLink(input,entries.map(e=>({...e,state:'archived'}))));
});
test('single storefront renders escaped published branding, curated gallery and updates only',()=>{
 const snap={id:cat,version:2,name:'Coffee',entries,groups:[],storefront:{business_link:input}};
 const html=renderMenuPage({snap,kind:'shop',id,profile:{description:'<i>About</i>',activity:'products',country:'KW'},basket:{endpoint:'/estimate',href:'/basket'}});
 assert.match(html,/class="business-cover" src="\/media\/d{32}"/);assert.match(html,/class="store-logo" src="\/media\/c{32}"/);
 assert.match(html,/href="#business-gallery"/);assert.match(html,/href="#business-updates"/);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script> products'));
 assert.match(html,/href="#business-about"/);assert.ok(html.includes('&lt;i&gt;About&lt;\/i&gt;'));assert.match(html,/id="order-now"/);
 const closed=renderMenuPage({snap:{...snap,entries:[],storefront:{business_link:{...input,logo:foreign}}},kind:'shop',id});
 assert.ok(!closed.includes('class="business-cover"')&&!closed.includes('href="#business-gallery"')&&!closed.includes(foreign)&&!closed.includes('id="order-now"'));
});
test('QR context links to existing public path without a tracking key or auto-submit',()=>{
 const snap={id:cat,version:1,name:'Coffee',entries,groups:[],qr_kind:'product',qr_context:'Public <Table>'};
 const html=renderMenuPage({snap,kind:'q',id,qrLink:'/shop/'+id+'/item/'+id});
 assert.ok(html.includes('/shop/'+id+'/item/'+id)&&html.includes('Public &lt;Table&gt;')&&!html.includes('data-basket-endpoint'));
 const bad=renderMenuPage({snap,kind:'q',id,qrLink:'https://evil.invalid/'});assert.ok(!bad.includes('evil.invalid'));
});
test('QR canonical origin allowlist preserves staging and production boundaries',()=>{
 assert.equal(approvedQROrigin('https://commerce-staging.tentaship.com','restricted-staging').origin,'https://commerce-staging.tentaship.com');
 assert.throws(()=>approvedQROrigin('https://tentaship.uk','restricted-staging'));
 assert.throws(()=>approvedQROrigin('https://evil.invalid','test'));assert.throws(()=>approvedQROrigin('https://a:b@tentaship.uk','public-production'));
});
test('print helpers validate public destinations, create SVG and vector multipage PDF',async()=>{
 const s=fs.readFileSync(new URL('../../tcdc/static/pcom-identity.js',import.meta.url),'utf8');
 const ctx={URL,Blob,L:s=>s};vm.createContext(ctx);vm.runInContext(s.slice(s.indexOf('function checkedQR('),s.indexOf('function downloadMarketing('))+'this.x={checkedQR,qrSVG,qrPackPDF};',ctx);
 const origin='https://tentaship.uk',matrix=Array.from({length:21},(_,i)=>Array.from({length:21},(_,j)=>(i+j)%2===0)); // geometry only, not a QR encoding
 const r=ctx.x.checkedQR({destination:origin+'/q/'+id,matrix},origin);
 assert.match(ctx.x.qrSVG(r),/viewBox="0 0 29 29"/);
 assert.throws(()=>ctx.x.checkedQR({destination:origin+'/q/'+id+'?secret=abc',matrix},origin));assert.throws(()=>ctx.x.checkedQR({destination:'https://evil.invalid/q/'+id,matrix},origin));
 const text=await ctx.x.qrPackPDF([r,r]).text();assert.match(text,/\/Count 2/);assert.match(text,/^%PDF-1.4/);assert.equal(text.slice(Number(text.match(/startxref\n(\d+)/)[1]),Number(text.match(/startxref\n(\d+)/)[1])+4),'xref');
 assert.throws(()=>ctx.x.qrPackPDF([]));
});
