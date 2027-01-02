// Business Link R02 (provisional): anonymous followers and standalone logo/cover images. Real Worker route table and D1 (Miniflare); synthetic data only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {makeFixture} from './attendance-fixture.mjs';
import {renderMenuPage} from './menu-page-d1.mjs';
const png=readFileSync(new URL('../../scripts/r02/images/cappuccino.png',import.meta.url)).toString('base64');
const J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
async function world(t,name){
 const f=await makeFixture(t,name),call=f.call;
 const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
 const bad=async(p,m,d,tk,s,code)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
 const cred={email:'brand-owner@example.invalid',password:'synthetic-brand-pass'};
 const base={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
 const reg=await ok('/api/v1/pcom/register','POST',{...base,business_name:'Brand Cafe',request_key:'a'.repeat(32),...cred},undefined,201);
 const {access_token:tk}=await ok('/api/v1/auth/login','POST',cred);
 const b=reg.profile.id,biz='/api/v1/businesses/'+b,cat=(await ok(biz+'/catalogues','POST',{name:'Our menu'},tk,201)).id,cp=biz+'/catalogues/'+cat;
 return {f,call,ok,bad,tk,b,cat,cp,rev:async()=>(await ok(cp,'GET',undefined,tk)).revision};
}
test('logo and cover upload as owner-only draft images, selectable, never deletable while referenced',async t=>{
 const w=await world(t,'brand_up');
 const up=async(role,rev)=>J(await w.call(w.cp+'/brand-image','POST',{expected_revision:rev,role,base64:png},w.tk));
 const one=await up('logo',await w.rev());assert.equal(one.status,201,JSON.stringify(one.body));
 const two=await up('cover',await w.rev());assert.equal(two.status,201,JSON.stringify(two.body));
 const d=(await w.ok(w.cp,'GET',undefined,w.tk)).draft.storefront;
 assert.match(d.business_link.logo,/^\/media\/[a-f0-9]{32}$/);assert.match(d.business_link.cover,/^\/media\/[a-f0-9]{32}$/);assert.equal(d.brand_images.logo,d.business_link.logo);
 // stale revision, bad role, oversized/garbage payload, other tenant
 assert.equal((await up('logo',1)).status,409);assert.equal((await up('banner',await w.rev())).status,400);
 assert.equal((await J(await w.call(w.cp+'/brand-image','POST',{expected_revision:await w.rev(),role:'logo',base64:'AAAA'},w.tk))).status,400);
 assert.equal((await J(await w.call(w.cp+'/brand-image','POST',{expected_revision:await w.rev(),role:'logo',base64:png}))).status,401);
 // the normal design PUT may keep them (and nothing foreign)
 const link={...d.business_link};
 await w.ok(w.cp+'/business-link','PUT',{expected_revision:await w.rev(),business_link:link},w.tk);
 await w.bad(w.cp+'/business-link','PUT',{expected_revision:await w.rev(),business_link:{...link,logo:'/media/'+'f'.repeat(32)}},w.tk,400);
 // an hour later the draft still protects them from cleanup (trigger and query)
 await w.f.db.prepare('DROP TRIGGER product_media_immutable').run(); // test-only: age the synthetic rows past the one-hour guard
 await w.f.db.prepare('UPDATE product_media_objects SET created_at=created_at-7200').run();
 const c=await w.ok('/api/v1/businesses/'+w.b+'/media/cleanup','POST',{},w.tk);assert.equal(c.removed,0);
 const n=await w.f.db.prepare('SELECT COUNT(*) n FROM product_media_objects WHERE entry_id IN (\'brand-logo\',\'brand-cover\')').first('n');assert.equal(n,2);
 await assert.rejects(()=>w.f.db.prepare("DELETE FROM product_media_objects WHERE entry_id='brand-logo'").run(),/image in use or too new/);
});
test('public page renders only the recorded brand images; a forged design value is ignored',()=>{
 const logo='/media/'+'c'.repeat(32),cover='/media/'+'d'.repeat(32),forged='/media/'+'e'.repeat(32),cat='b'.repeat(32),id='a'.repeat(32);
 const snap={id:cat,version:1,name:'Coffee',entries:[],groups:[],storefront:{business_link:{logo,cover,gallery:[],updates:[]},brand_images:{logo,cover}}};
 const html=renderMenuPage({snap,kind:'shop',id});assert.ok(html.includes('class="store-logo" src="'+logo+'"')&&html.includes('class="business-cover" src="'+cover+'"'));
 const forgedHtml=renderMenuPage({snap:{...snap,storefront:{business_link:{logo:forged,cover,gallery:[],updates:[]},brand_images:{cover}}},kind:'shop',id});
 assert.ok(!forgedHtml.includes(forged));assert.ok(forgedHtml.includes('class="business-cover"'));
});
test('followers: anonymous, hashed, idempotent, published-only, aggregate count for owner',async t=>{
 const w=await world(t,'followers'),key=randomBytes(32).toString('hex'),other=randomBytes(32).toString('hex');
 await w.bad('/api/v1/public/followers','POST',{business_id:w.b,key},undefined,409,'follow_unavailable');
 await w.f.db.prepare("UPDATE catalogues SET status='published',public_version=1 WHERE business_id=?").bind(w.b).run();
 const r=await w.ok('/api/v1/public/followers','POST',{business_id:w.b,key},undefined,201);assert.equal(r.following,true);
 await w.ok('/api/v1/public/followers','POST',{business_id:w.b,key},undefined,201);await w.ok('/api/v1/public/followers','POST',{business_id:w.b,key:other},undefined,201);
 const rows=(await w.f.db.prepare('SELECT * FROM business_followers').all()).results;assert.equal(rows.length,2);
 assert.ok(rows.every(x=>x.key_hash!==key&&x.key_hash.length===64&&Object.keys(x).join()==='business_id,key_hash,created_at'));
 await w.bad('/api/v1/public/followers','POST',{business_id:w.b,key:'short'},undefined,400,'invalid_follow');
 await w.bad('/api/v1/public/followers','POST',{business_id:w.b,key,email:'x@example.invalid'},undefined,400);
 await w.bad('/api/v1/public/followers','POST',{business_id:'9'.repeat(32),key},undefined,409,'follow_unavailable');
 assert.equal((await w.ok('/api/v1/businesses/'+w.b+'/pcom/business-insights','GET',undefined,w.tk)).followers,2);
 await w.ok('/api/v1/public/followers/remove','POST',{business_id:w.b,key},undefined,200);
 assert.equal((await w.ok('/api/v1/businesses/'+w.b+'/pcom/business-insights','GET',undefined,w.tk)).followers,1);
 let limited=0;for(let i=0;i<40;i++){const x=await w.call('/api/v1/public/followers','POST',{business_id:w.b,key:randomBytes(32).toString('hex')});if(x.status===429)limited++;}assert.ok(limited>0,'rate limited');
});
