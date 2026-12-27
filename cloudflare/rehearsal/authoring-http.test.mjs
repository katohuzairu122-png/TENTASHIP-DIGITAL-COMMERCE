import {test} from 'node:test';
import {approve,approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
test('D1 private onboarding, catalogue publication, stock and public rendering',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'authoring'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run(); // legacy journey tests seed owners without a second factor; enforcement has dedicated tests (mfa-enforcement.test.mjs)
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'authoring'});
 const call=(p,method='GET',data,token)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
 async function ok(p,method,data,token,status=200){const r=await call(p,method,data,token);assert.equal(r.status,status,await r.clone().text());return r.json();}
 const profile={account_name:'Private account',phone:'+256000000000',business_name:'Synthetic shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32)},credentials={email:'author@example.invalid',password:'synthetic-password'};
 const reg=await ok('/api/v1/pcom/register','POST',{...profile,...credentials},null,201);
 const b=reg.profile.id,br=reg.profile.default_location.id;
 assert.equal(reg.profile.participation.local_capabilities.publication,false);
 assert.equal((await call('/api/v1/pcom/register','POST',{...profile,...credentials})).status,409);
 const {access_token:token}=await ok('/api/v1/auth/login','POST',credentials);
 assert.equal((await ok('/api/v1/pcom/account','GET',undefined,token)).phone,profile.phone);
 assert.equal((await ok('/api/v1/pcom/profiles','GET',undefined,token)).items.length,1);
 const p2={...profile,business_name:'Second shop',request_key:'b'.repeat(32)};
 const second=await ok('/api/v1/pcom/profiles','POST',p2,token,201);
 assert.equal((await ok('/api/v1/pcom/profiles','POST',p2,token)).id,second.id);
 assert.equal((await call('/api/v1/pcom/profiles','POST',{...p2,business_name:'Changed'},token)).status,409);
 const base='/api/v1/businesses/'+b;
 assert.equal((await ok(base+'/pcom/locations','GET',undefined,token)).items[0].id,br);
 const k=(await ok(base+'/catalogues','POST',{name:'<Synthetic catalogue>'},token,201)).id;
 const path=base+'/catalogues/'+k;
 const e=(await ok(path+'/entries','POST',{name:'Item',kind:'product'},token,201)).id;
 await ok(path+'/entries/'+e+'/details','PUT',{expected_revision:2,details:{price:{currency:'USD',amount_minor:200},description:'<script>private label is not copied</script>'}},token);
 assert.equal((await call(path+'/publish','POST',{expected_revision:3},token)).status,409);

 // STAGING-BRAND-03: exercise the actual native HTTP contract instead of browser mocks.
 const inbox=base+'/pcom/alerts',unread=inbox+'/unread',ent=base+'/pcom/entitlements';
 assert.deepEqual(await ok(unread,'GET',undefined,token),{items:[],unread:0,limit:100,unread_only:true,external_delivery:false});
 const now=Math.floor(Date.now()/1000),due='c'.repeat(32),future='d'.repeat(32),reminder='e'.repeat(32),foreign='f'.repeat(32);
 const alert=(id,tenant,kind,dueAt)=>db.prepare("INSERT INTO pcom_alerts VALUES (?,?,?,?,?,?,?,?)").bind(id,'fixture:'+id,tenant,kind,e,'synthetic',now,dueAt);
 await db.batch([alert(due,b,'order',now-1),alert(future,b,'order',now+3600),alert(reminder,b,'reminder',now-1),alert(foreign,second.id,'order',now-1)]);
 assert.equal((await call(unread)).status,401);
 assert.equal((await call(unread,'POST',{id:due},token)).status,405);
 let data=await ok(unread,'GET',undefined,token);
 assert.equal(data.unread,1);assert.deepEqual(data.items.map(a=>a.id),[due]);
 assert.equal(data.items[0].is_read,0);assert.equal(data.items[0].source_key,undefined);
 for(const id of [future,reminder,foreign])assert.equal((await call(inbox,'POST',{id},token)).status,404);
 assert.equal((await call(inbox,'POST',{id:42},token)).status,400);
 for(let attempt=0;attempt<2;attempt++){
  data=await ok(inbox,'POST',{id:due},token);assert.equal(data.unread,0);assert.equal(data.items[0].is_read,1);
 }
 assert.deepEqual((await ok(unread,'GET',undefined,token)).items,[]);
 const otherCred={email:'independent-reader@example.invalid',password:'synthetic-password'};
 const otherReg=await ok('/api/v1/pcom/register','POST',{...profile,...otherCred,account_name:'Independent reader',business_name:'Other tenant',phone:'+256000000001',request_key:'c'.repeat(32)},null,201);
 const {access_token:otherToken}=await ok('/api/v1/auth/login','POST',otherCred);
 assert.equal((await call(unread,'GET',undefined,otherToken)).status,404);
 assert.equal((await call(inbox,'POST',{id:due},otherToken)).status,404);
 assert.equal((await call(ent,'GET',undefined,otherToken)).status,404);
 const reader=(await db.prepare("SELECT user_id FROM memberships WHERE business_id=?").bind(otherReg.profile.id).first()).user_id;
 await db.prepare("INSERT INTO memberships VALUES (?,?,'manager',NULL)").bind(b,reader).run();
 assert.equal((await ok(unread,'GET',undefined,otherToken)).unread,1);
 assert.equal((await ok(inbox,'POST',{id:due},otherToken)).unread,0);
 assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM pcom_alert_reads WHERE alert_id=?").bind(due).first()).n,2);
 { // TCDC-FINAL-R01A: a new profile receives the explicit free-onboarding grant (no payment, no price) instead of a silent local compatibility pass.
  const e=await ok(ent,'GET',undefined,token);const {granted_at,...fo}=e.free_onboarding;assert.equal(typeof granted_at,'number');
  assert.deepEqual({...e,free_onboarding:fo},{tier:null,plan:'free_onboarding',revision:0,listing_limit:null,listings_used:1,orders_permitted_by_overlay:true,requests_permitted_by_overlay:true,scope:'synthetic_local_only',price:null,billing_live:false,payment_collected:false,legacy_local_compatibility:false,free_onboarding:{granted:true,active:true,policy_enabled:true}});}
 // Entitlement fixture only, never a merchant write or live tier assignment.
 await db.prepare("INSERT INTO pcom_entitlements VALUES (?,'display',1,unixepoch())").bind(b).run();
 data=await ok(ent,'GET',undefined,otherToken);
 {const {granted_at,...fo}=data.free_onboarding;assert.equal(typeof granted_at,'number');assert.deepEqual({...data,free_onboarding:fo},{tier:'display',plan:'operator_tier',revision:1,listing_limit:10,listings_used:1,orders_permitted_by_overlay:false,requests_permitted_by_overlay:false,scope:'synthetic_local_only',price:null,billing_live:false,payment_collected:false,legacy_local_compatibility:false,free_onboarding:{granted:true,active:false,policy_enabled:true}});}
 assert.equal((await call(ent,'PUT',{tier:'microbusiness'},token)).status,405);
 await db.prepare("DELETE FROM pcom_entitlements WHERE business_id=?").bind(b).run();
 const pcom=base+'/pcom',before=await ok(pcom,'GET',undefined,token);
 const change={...before.classification,workspace:'microbusiness',expected_revision:before.revision};
 assert.equal((await call(pcom,'PUT',change,otherToken)).status,404);
 assert.equal((await call(pcom,'PUT',{...change,country:'KW'},token)).status,409);
 assert.deepEqual(await ok(pcom,'GET',undefined,token),before);
 const changed=await ok(pcom,'PUT',change,token);
 assert.deepEqual(changed,{...before,revision:before.revision+1,classification:{...before.classification,workspace:'microbusiness'}});
 const ev=await db.prepare("SELECT snapshot FROM pcom_profile_events WHERE business_id=? AND revision=?").bind(b,changed.revision).first();
 assert.deepEqual(JSON.parse(ev.snapshot),changed);
 assert.equal((await call(pcom,'PUT',change,token)).status,409);
 assert.deepEqual(await ok(pcom,'GET',undefined,token),changed);

 const stock=base+'/branches/'+br+'/inventory';
 const i=await ok(stock,'POST',{catalogue_id:k,entry_id:e,on_hand:5,threshold:1},token,201);
 assert.equal(i.available,5);
 const n=await ok(stock+'/'+i.item_id+'/reconcile','POST',{expected_revision:1,on_hand:4,reason:'Count'},token);assert.equal(n.available,4);
 assert.equal((await call(stock+'/'+i.item_id+'/reconcile','POST',{expected_revision:1,on_hand:1,reason:'Stale'},token)).status,409);
 await ok(base+'/pcom/storefront','PUT',{catalogue_id:k,alias:'synthetic-author',expected_revision:0},token);
 assert.equal((await call('/shop/'+b)).status,404);
 // Synthetic operator approval fixture only. No merchant route can grant it.
 await db.prepare("UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1 WHERE business_id=?").bind(b).run();await approve(db,b);
 await ok(path+'/publish','POST',{expected_revision:3},token);
 assert.equal((await ok('/api/v1/public/catalogues/'+k)).version,1);
 const page=await call('/shop/'+b);assert.equal(page.status,200);const html=await page.text();assert.ok(html.includes('&lt;Synthetic catalogue&gt;'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes(profile.phone));

 // SWEEP-01C discovery acceptance.
 const discoveryPath=base+'/pcom/discovery';
 const discoveryPublic='/api/v1/public/discovery';

 const initialConsent=await ok(
   discoveryPath,'GET',undefined,token
 );
 assert.deepEqual(initialConsent,{
   enabled:false,revision:null
 });

 assert.equal(
   (await call(discoveryPath,'GET',undefined)).status,
   401
 );

 assert.deepEqual(
   await ok(discoveryPublic),
   {items:[],next_cursor:null}
 );

 // Managers may inspect consent but cannot change it.
 assert.deepEqual(
   await ok(discoveryPath,'GET',undefined,otherToken),
   initialConsent
 );

 assert.equal(
   (await call(discoveryPath,'PUT',{
     enabled:true,expected_revision:null
   },otherToken)).status,
   404
 );

 const enabled=await ok(discoveryPath,'PUT',{
   enabled:true,expected_revision:null
 },token);

 assert.equal(enabled.enabled,true);
 assert.match(enabled.revision,/^[a-f0-9]{32}$/);

 // Repeated identical requests are idempotent.
 assert.deepEqual(
   await ok(discoveryPath,'PUT',{
     enabled:true,expected_revision:enabled.revision
   },token),
   enabled
 );

 // Stale revisions must not modify consent.
 assert.equal(
   (await call(discoveryPath,'PUT',{
     enabled:false,expected_revision:null
   },token)).status,
   409
 );

 const discovered=await ok(discoveryPublic);

 assert.equal(discovered.items.length,1);
 assert.equal(discovered.items[0].path,'/shop/'+b);
 assert.equal(discovered.next_cursor,null);

 const serialized=JSON.stringify(discovered);

 assert.ok(!serialized.includes(profile.phone));
 assert.ok(!serialized.includes(otherCred.email));
 assert.ok(!serialized.includes(otherToken));

 const filtered=await ok(
   discoveryPublic+'?country=UG'
 );
 assert.equal(filtered.items.length,1);

 assert.equal(
   (await ok(discoveryPublic+'?country=KW')).items.length,
   0
 );

 assert.equal(
   (await ok(discoveryPublic+'?q=nonexistent-result')).items.length,
   0
 );

 assert.equal(
   (await call(discoveryPublic+'?country=invalid')).status,
   400
 );

 assert.equal(
   (await call(discoveryPublic+'?q=a&q=b')).status,
   400
 );

 assert.equal(
   (await call(discoveryPublic+'?unsupported=true')).status,
   400
 );

 assert.equal(
   (await call(discoveryPublic,'POST',{})).status,
   405
 );


 // SWEEP-01C bounded discovery input.
 assert.equal(
   (await call(
     discoveryPublic+'?q='+'a'.repeat(121)
   )).status,
   400
 );

 assert.equal(
   (await call(
     discoveryPublic+'?q='+'%20'.repeat(600)
   )).status,
   400
 );

 assert.equal(
   (await call(
     discoveryPublic+'?after=invalid'
   )).status,
   400
 );

 assert.equal(
   (await call(
     discoveryPublic+'?activity=unsupported'
   )).status,
   400
 );

 assert.equal(
   (await call(
     discoveryPublic+'?model=unsupported'
   )).status,
   400
 );

 // Existing audit timestamps have second-level resolution.
 await new Promise(resolve=>setTimeout(resolve,1100));

 const disabled=await ok(discoveryPath,'PUT',{
   enabled:false,
   expected_revision:enabled.revision
 },token);

 assert.equal(disabled.enabled,false);
 assert.notEqual(disabled.revision,enabled.revision);

 assert.deepEqual(
   await ok(discoveryPublic),
   {items:[],next_cursor:null}
 );

 // Withdrawal from discovery does not unpublish a storefront.
 assert.equal((await call('/shop/'+b)).status,200);

 assert.equal((await call('/discover')).status,200);
 assert.equal((await call('/assets/discovery.js')).status,200);


 // SWEEP-01C storefront QR acceptance.
 {
   const qrPath='/api/v1/businesses/'+b+'/pcom/storefront/qr';

   const anonymous=await call(qrPath);
   assert.equal(anonymous.status,401);


    const qrForeignCredentials = {
        ...otherCred,
        email: 'qr-isolation-' + crypto.randomUUID() + '@example.com'
    };

    const qrRegistration = await call(
        '/api/v1/auth/register',
        'POST',
        qrForeignCredentials
    );

    assert.equal(qrRegistration.status, 201);

    const {access_token: qrForeignToken} = await ok(
        '/api/v1/auth/login',
        'POST', qrForeignCredentials
    );

    assert.ok(qrForeignToken);
    assert.notEqual(qrForeignToken, token);

    const foreignStore = await call(
        '/api/v1/businesses/' + b + '/pcom/storefront',
        'GET', undefined, qrForeignToken
    );

    assert.equal(foreignStore.status, 404);

    const foreign = await call(
        qrPath, 'GET', undefined, qrForeignToken
    );

    assert.equal(foreign.status, 404);


   const wrongMethod=await call(
       qrPath,'POST',{},token
   );
   assert.equal(wrongMethod.status,405);

   const query=await call(
       qrPath+'?destination=https://example.invalid',
       'GET',undefined,token
   );
   assert.equal(query.status,400);

   const qr=await call(
       qrPath,'GET',undefined,token
   );

   assert.equal(qr.status,200);

   assert.match(
       qr.headers.get('content-type'),
       /^image\/svg\+xml/
   );

   assert.match(
       qr.headers.get('content-disposition'),
       /^attachment;/
   );

   assert.equal(
       qr.headers.get('cache-control'),
       'no-store'
   );

   const svg=await qr.text();

   assert.ok(svg.startsWith('<svg'));
   assert.ok(svg.includes('viewBox='));
   assert.ok(!svg.includes('<script'));
   assert.ok(!svg.includes(otherToken));
 }

 // SWEEP-01C discovery concurrency and withdrawal.
 {
   const endpoint='/api/v1/businesses/'+b+'/pcom/discovery';
   const before=await ok(endpoint,'GET',undefined,token);

   await new Promise(resolve=>setTimeout(resolve,1100));

   const payload={
     enabled:!before.enabled,
     expected_revision:before.revision
   };

   const attempts=await Promise.all([
     call(endpoint,'PUT',payload,token),
     call(endpoint,'PUT',payload,token)
   ]);

   assert.deepEqual(
     attempts.map(r=>r.status).sort((a,b)=>a-b),
     [200,409]
   );

   const current=await ok(endpoint,'GET',undefined,token);

   assert.equal(current.enabled,payload.enabled);
   assert.notEqual(current.revision,before.revision);

   const replay=await ok(endpoint,'PUT',{
     enabled:current.enabled,
     expected_revision:current.revision
   },token);

   assert.deepEqual(replay,current);

   if(!current.enabled){
     await new Promise(resolve=>setTimeout(resolve,1100));

     await ok(endpoint,'PUT',{
       enabled:true,
       expected_revision:current.revision
     },token);
   }

   const visible=await ok('/api/v1/public/discovery');

   assert.ok(visible.items.some(x=>x.path==='/shop/'+b));
 }

 const redirect=await call('/s/synthetic-author');assert.equal(redirect.status,302);assert.equal(redirect.headers.get('location'),'/shop/'+b);
 const qr=await ok(base+'/qr','POST',{catalogue_id:k,kind:'product',target_id:e,label:'Product link'},token,201);
 const head=await call('/q/'+qr.id,'HEAD');assert.equal(head.status,200);
 const scanned=await call('/q/'+qr.id);assert.equal(scanned.status,200);assert.ok((await scanned.text()).includes('Item'));
 assert.equal((await ok(base+'/qr/'+qr.id+'/analytics','GET',undefined,token)).total,1);
 await ok(base+'/qr/'+qr.id,'PATCH',{status:'disabled',expected_revision:1},token);
 assert.equal((await call('/q/'+qr.id)).status,404);
 const commerce=await call('/commerce/store/'+k);assert.equal(commerce.status,200);assert.ok((await commerce.text()).includes('/assets/commerce.js'));
 assert.equal((await call('/assets/commerce.js')).status,200);
 await ok(path+'/unpublish','POST',{},token);assert.equal((await call('/shop/'+b)).status,404);

 // SWEEP-01C publication withdrawal acceptance.
 {
   const result=await ok('/api/v1/public/discovery');

   assert.ok(!result.items.some(x=>x.path==='/shop/'+b));

   const qr=await call(
     '/api/v1/businesses/'+b+'/pcom/storefront/qr',
     'GET',undefined,token
   );

   assert.equal(qr.status,404);

   const consent=await ok(
     '/api/v1/businesses/'+b+'/pcom/discovery',
     'GET',undefined,token
   );

   assert.equal(consent.enabled,true);
 }

 assert.equal((await ok(base+'/overview','GET',undefined,token)).catalogues,1);
 assert.equal((await call('/merchant/personal')).status,200);
 const group=await ok(path+'/groups','POST',{name:'Collection',kind:'collection'},token,201);
 const v=await ok(path+'/entries','POST',{name:'Variant item',kind:'product'},token,201);
 await ok(path+'/collection-entries','POST',{collection_id:group.id,entry_id:v.id},token);
 let rev=(await ok(path,'GET',undefined,token)).revision;
 const details={price:{currency:'USD',amount_minor:500},variants:[{sku:'RED',options:{Colour:'Red'},amount_minor:600}]};
 await ok(path+'/entries/'+v.id+'/details','PUT',{expected_revision:rev,details},token);
 const vi=await ok(stock,'POST',{catalogue_id:k,entry_id:v.id,variant_sku:'RED',on_hand:2},token,201);assert.equal(vi.variant_key,'red');
 rev=(await ok(path,'GET',undefined,token)).revision;
 assert.equal((await call(path+'/entries/'+v.id+'/details','PUT',{expected_revision:rev,details:{...details,variants:[{sku:'RED',options:{Colour:'Blue'}}]}},token)).status,409);
 assert.equal((await call(stock+'/'+vi.item_id+'/reconcile','POST',{expected_revision:1,schedule:[{weekday:0,start_minute:0,end_minute:60}],reason:'Schedule'},token)).status,409);
 await ok(stock+'/'+vi.item_id+'/reconcile','POST',{expected_revision:1,schedule:null,reason:'Always open'},token);
 await ok(path+'/entries/'+v.id,'PATCH',{expected_revision:rev,name:'Updated variant'},token);

});
