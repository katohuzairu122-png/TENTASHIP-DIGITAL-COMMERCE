import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {initializeEnvironment,environmentMarker} from './environment-isolation-d1.mjs';
import {createMediaReader} from './r2-media-d1.mjs';
import {issueInstitutionalLocal,disableInstitutionalLocal} from './institutional-enrollment-d1.mjs';
import {authorizeInstitutionalFactorLocal,activateNamedAuthority} from './institutional-mfa-d1.mjs';
import {buildWorker} from '../worker-build.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=b=>createHash('sha256').update(b).digest('hex');
test('native workerd fetch, D1, private R2, static asset binding and persistent scheduled effects',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tcdc-worker-'));let mf;
 t.after(async()=>{if(mf)await mf.dispose();await rm(dir,{recursive:true,force:true});});
 const script=await buildWorker(),namespace=id(900),custody=randomBytes(32).toString('hex');
 const assetFiles=new Set(['orders.html','orders.js','requests.html','storefront.css']);
 function open(overrides={}){
  return new Miniflare({modules:true,script,compatibilityDate:'2025-04-01',compatibilityFlags:['nodejs_compat'],host:'127.0.0.1',port:0,
   d1Databases:{DB:'native-worker-db'},r2Buckets:{MEDIA:'native-worker-media'},d1Persist:join(dir,'d1'),r2Persist:join(dir,'r2'),
   bindings:{TCDC_ENVIRONMENT:'test',TCDC_RUNTIME:'isolated-worker-v1',TCDC_NAMESPACE:namespace,TCDC_MFA_CUSTODY:custody,TCDC_EXPIRY_ENABLED:'1',...overrides},
   serviceBindings:{ASSETS:async req=>{const name=new URL(req.url).pathname.slice(1);if(!assetFiles.has(name))return new Response(null,{status:404});return new Response(await readFile(new URL('../../tcdc/static/'+name,import.meta.url)));}}
  });
 }
 mf=open();let db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run(); // legacy journey tests seed owners without a second factor; enforcement has dedicated tests (mfa-enforcement.test.mjs)
 await initializeEnvironment(db,await mf.getR2Bucket('MEDIA'),namespace,'test');
 const call=(path,method='GET',d,token)=>mf.dispatchFetch('http://localhost'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})});
 async function ok(path,method,d,token,status=200){const r=await call(path,method,d,token);assert.equal(r.status,status,await r.clone().text());return r.json();}
 const credentials={email:'native-worker@example.invalid',password:'synthetic-password'};
 const user=await ok('/api/v1/auth/register','POST',credentials,null,201);
 let {access_token:token}=await ok('/api/v1/auth/login','POST',credentials);
 assert.match(token,/^[A-Za-z0-9_-]{43}$/);
 assert.equal((await call('/merchant/orders')).status,200);
 const isolationBucket=await mf.getR2Bucket('MEDIA');
 await isolationBucket.put(environmentMarker,id(901));
 assert.equal((await call('/merchant/orders')).status,503);
 await isolationBucket.put(environmentMarker,namespace);
 assert.equal((await call('/merchant/orders')).status,200);
 assert.equal((await call('/assets/orders.js')).status,200);
 assert.equal((await call('/worker.mjs')).status,404);
 assert.equal((await call('/api/v1/institutional/session')).status,401);
 const [b,k,br,e,i,media,hold]=Array.from({length:7},(_,n)=>id(n+1)),ts=Math.floor(Date.now()/1000);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==','base64');
 const snap={id:k,name:'Shop',entries:[{id:e,kind:'product',name:'Item',details:{media:[{kind:'image',url:'/media/'+media,alt:'Item'}]}}]};
 await db.batch([
 db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Native merchant',ts),
 db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,user.id),
 db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(br,b,'Branch','UTC'),
 db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
 db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,k,JSON.stringify(snap),ts,user.id),
 db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
 db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(i,b,k,e,''),
 db.prepare("INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,1)").bind(b,br,i),
 db.prepare("INSERT INTO inventory_reservations VALUES (?,?,?,?,?,1,'held',?,?)").bind(hold,b,br,i,'expired',ts-60,ts-1),
 db.prepare('INSERT INTO product_media_objects VALUES (?,?,?,?,?,?,?,?,?)').bind(media,b,k,e,Array.from(png),1,1,sha(png),ts)
 ]);
 const key=sha('tcdc:test:r2:'+namespace+':'+b+':'+media),bucket=await mf.getR2Bucket('MEDIA');
 assert.equal(await bucket.get(key),null);
 // Exercise actual D1 ACL and R2 conditional writes with synchronized misses.
 let misses=0,release;
 const barrier=new Promise(resolve=>{release=resolve;});
 const racingBucket={
  async get(k){const value=await bucket.get(k);if(!value&&k===key&&misses<2){if(++misses===2)release();await barrier;}return value;},
  put:(...args)=>bucket.put(...args)
 };
 const read=createMediaReader(db,racingBucket,namespace);
 const replicas=await Promise.all([read(media,null),read(media,null)]);
 assert.equal(misses,2);
 for(const replica of replicas)assert.deepEqual(Buffer.from(replica),png);
 assert.deepEqual(Buffer.from(await (await bucket.get(key)).arrayBuffer()),png);
 // Withdraw publication during replica IO; final ACL must reject the read.
 const withdrawingBucket={
  async get(k){const value=await bucket.get(k);await db.prepare("UPDATE catalogues SET status='draft',public_version=NULL WHERE id=?").bind(kCatalogue).run();return value;},
  put:(...args)=>bucket.put(...args)
 };
 const kCatalogue=k;
 await assert.rejects(createMediaReader(db,withdrawingBucket,namespace)(media,null),/not_found/);
 await db.prepare("UPDATE catalogues SET status='published',public_version=1 WHERE id=?").bind(k).run();
 await assert.rejects(createMediaReader(db,bucket,namespace)(media,id(999),token),/not_found/);
 // Unauthorized reads must not touch private storage.
 let storageCalls=0;
 const unavailable={get:async()=>{storageCalls++;throw Error('fixture outage');},put:async()=>{storageCalls++;throw Error('fixture outage');}};
 await assert.rejects(createMediaReader(db,unavailable,namespace)(media,id(999),token),/not_found/);
 assert.equal(storageCalls,0);
 await assert.rejects(createMediaReader(db,unavailable,namespace)(media,b,token),/media_unavailable/);
 assert.equal(storageCalls,1);
 const failedWrite={get:async()=>null,put:async()=>{throw Error('fixture write outage');}};
 await assert.rejects(createMediaReader(db,failedWrite,namespace)(media,b,token),/media_unavailable/);
 // Revoke the authenticated session during storage IO.
 const revokingBucket={
  async get(k){const value=await bucket.get(k);await db.prepare("DELETE FROM sessions").run();return value;},
  put:(...args)=>bucket.put(...args)
 };
 await assert.rejects(createMediaReader(db,revokingBucket,namespace)(media,b,token),/not_found/);
 ({access_token:token}=await ok('/api/v1/auth/login','POST',credentials));

 const pub=await call('/media/'+media);assert.equal(pub.status,200,await pub.clone().text());assert.equal(pub.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await pub.arrayBuffer()),png);
 assert.ok(await bucket.get(key));
 assert.equal((await call('/api/v1/businesses/'+b+'/images/'+media,'GET',undefined,'z'.repeat(43))).status,404);
 const queued=await ok('/api/v1/businesses/'+b+'/branches/'+br+'/inventory/expiry-jobs','POST',{limit:10},token,202);
 const worker=await mf.getWorker();await worker.scheduled({cron:'*/5 * * * *'});
 assert.equal(await db.prepare('SELECT state FROM jobs WHERE id=?').bind(queued.job_id).first('state'),'done');
 assert.equal(await db.prepare('SELECT state FROM inventory_reservations WHERE id=?').bind(hold).first('state'),'expired');
 await mf.dispose();mf=open();db=await mf.getD1Database('DB');
 assert.equal(await db.prepare('SELECT state FROM jobs WHERE id=?').bind(queued.job_id).first('state'),'done');
 const persistent=await mf.getR2Bucket('MEDIA');assert.deepEqual(Buffer.from(await (await persistent.get(key)).arrayBuffer()),png);
 const privatePath='/api/v1/businesses/'+b+'/images/'+media;
 assert.equal((await call(privatePath,'GET',undefined,token)).status,200);
 await persistent.put(key,Uint8Array.from([1,2,3]));
 assert.equal((await call('/media/'+media)).status,503);
 await db.prepare("UPDATE catalogues SET status='draft',public_version=NULL WHERE id=?").bind(k).run();
 assert.equal((await call('/media/'+media)).status,404);
 await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','1')").run();
 assert.equal((await call('/merchant/orders')).status,503);
 assert.equal((await call(privatePath,'GET',undefined,token)).status,503);
 await mf.dispose();mf=open({TCDC_ENVIRONMENT:'production'});
 assert.equal((await call('/merchant/orders')).status,503);
});


// Test-only TOTP: no real account, seed, credential, or shared environment.
function fixtureTotp(encoded,counter){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0;const bytes=[];
 for(const ch of encoded){const n=alphabet.indexOf(ch);assert.ok(n>=0);value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;bytes.push((value>>>bits)&255);}}
 const seed=Buffer.from(bytes),b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));
 const mac=createHmac('sha1',seed).update(b).digest(),offset=mac[19]&15;seed.fill(0);
 return String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
test('STAGING-04A/B/C native Worker authored variants, media, named synthetic review, reservations and orders',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tcdc-04ab-'));let mf;
 t.after(async()=>{if(mf)await mf.dispose();await rm(dir,{recursive:true,force:true});});
 const script=await buildWorker(),namespace=id(902),custody=randomBytes(32).toString('hex');
 function open(){return new Miniflare({modules:true,script,compatibilityDate:'2025-04-01',compatibilityFlags:['nodejs_compat'],host:'127.0.0.1',port:0,
  d1Databases:{DB:'acceptance-db'},r2Buckets:{MEDIA:'acceptance-media'},d1Persist:join(dir,'d1'),r2Persist:join(dir,'r2'),
  bindings:{TCDC_ENVIRONMENT:'test',TCDC_RUNTIME:'isolated-worker-v1',TCDC_NAMESPACE:namespace,TCDC_MFA_CUSTODY:custody,TCDC_EXPIRY_ENABLED:'0'},
  serviceBindings:{ASSETS:async req=>{const name=new URL(req.url).pathname.slice(1);if(!['pcom-identity.html','pcom-identity.js'].includes(name))return new Response(null,{status:404});return new Response(await readFile(new URL('../../tcdc/static/'+name,import.meta.url)));}}
 });}
 mf=open();let db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run(); // legacy journey tests seed owners without a second factor; enforcement has dedicated tests (mfa-enforcement.test.mjs)
 await initializeEnvironment(db,await mf.getR2Bucket('MEDIA'),namespace,'test');
 const call=(p,method='GET',d,token)=>mf.dispatchFetch('http://localhost'+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})});
 async function ok(p,method,d,token,status=200){const r=await call(p,method,d,token);assert.equal(r.status,status,await r.clone().text());return r.json();}
 const credentials={email:'staging-04ab@example.invalid',password:'synthetic-password'};
 const profile={account_name:'Acceptance fixture',phone:'+256000000000',business_name:'Synthetic acceptance',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32)};
 const registered=await ok('/api/v1/pcom/register','POST',{...profile,...credentials},null,201);
 const b=registered.profile.id,branch=registered.profile.default_location.id,{access_token:token}=await ok('/api/v1/auth/login','POST',credentials);
 const base='/api/v1/businesses/'+b;
 const catalogue=await ok(base+'/catalogues','POST',{name:'Synthetic footwear'},token,201),k=catalogue.id,path=base+'/catalogues/'+k;
 const e=(await ok(path+'/entries','POST',{name:'Synthetic shoe',kind:'product'},token,201)).id,entry=path+'/entries/'+e;
 const details={description:'Synthetic only',price:{currency:'UGX',amount_minor:45000},variants:[{sku:'S40',options:{Size:'40'},amount_minor:50000},{sku:'S41',options:{Size:'41'},amount_minor:null}]};
 await ok(entry+'/details','PUT',{expected_revision:2,details},token);
 const base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==',upload={expected_revision:3,alt:'Synthetic photo',base64};
 assert.equal((await call(entry+'/images','POST',upload)).status,401);
 assert.equal((await call(entry+'/images','POST',{...upload,base64:'AAAA'},token)).status,400);
 const image=await ok(entry+'/images','POST',upload,token,201);
 assert.equal(image.width,1);assert.equal(image.revision,4);
 assert.equal((await call(entry+'/images','POST',upload,token)).status,409);
 assert.equal((await call('/media/'+image.id)).status,404);
 const privatePath=base+'/images/'+image.id;
 const privateImage=await call(privatePath,'GET',undefined,token);assert.equal(privateImage.status,200);
 const imageBytes=Buffer.from(await privateImage.arrayBuffer());assert.equal(sha(imageBytes),await db.prepare('SELECT sha256 FROM product_media_objects WHERE id=?').bind(image.id).first('sha256'));
 assert.equal((await call(privatePath,'GET',undefined,'z'.repeat(43))).status,404);
 const changed={...details,description:'Saved after photo',media:[{kind:'image',url:image.url,alt:'Synthetic photo'}]};
 const bad={...changed,media:[{kind:'image',url:'/media/'+id(999),alt:'Foreign'}]};
 assert.equal((await call(entry+'/details','PUT',{expected_revision:4,details:bad},token)).status,409);
 await ok(entry+'/details','PUT',{expected_revision:4,details:changed},token);
 const stock=base+'/branches/'+branch+'/inventory';
 const item=await ok(stock,'POST',{catalogue_id:k,entry_id:e,variant_sku:'S40',on_hand:5,threshold:1},token,201),i=item.item_id;
 assert.equal(item.available,5);
 assert.equal((await call(entry+'/details','PUT',{expected_revision:5,details:{...changed,variants:[{sku:'S40',options:{Size:'39'}}]}},token)).status,409);
 assert.equal((await call(path+'/publish','POST',{expected_revision:5},token)).status,409);
 assert.equal((await call(path+'/ordering','PUT',{enabled:true},token)).status,409);
 // The disposable fixture exercises the real trusted enrollment, MFA, named
 // authority and review contracts instead of directly changing eligibility.
 const instEmail='staging-04c-operator@example.invalid',instPassword=randomBytes(24).toString('base64url');
 const issued=await issueInstitutionalLocal(db,instEmail,'Synthetic STAGING-04C operator','operator');
 assert.equal(issued.access_enabled,false);
 const inst='/api/v1/institutional';
 const enrollment=await ok(inst+'/enrollment/confirm','POST',{enrollment:issued.enrollment,password:instPassword});
 assert.equal(enrollment.access_enabled,false);
 const authorization=(await authorizeInstitutionalFactorLocal(db,issued.id)).authorization;
 const instCredentials={email:instEmail,password:instPassword};
 const factor=await ok(inst+'/mfa/start','POST',{...instCredentials,authorization});
 const counter=Math.floor(Date.now()/30000);
 const confirmed=await ok(inst+'/mfa/confirm','POST',{...instCredentials,confirmation:factor.confirmation,code:fixtureTotp(factor.seed_base32,counter-1)});
 assert.equal(confirmed.login_required,true);
 const loginBody={...instCredentials,code:fixtureTotp(factor.seed_base32,counter)};
 const namedLogin=await ok(inst+'/login','POST',loginBody),operatorToken=namedLogin.access_token;
 assert.equal(namedLogin.platform_authority,false);
 assert.equal((await call(inst+'/login','POST',loginBody)).status,401);
 const reviewPath='/api/v1/platform/pcom/'+b;
 assert.equal((await call(reviewPath,'GET',undefined,operatorToken)).status,403);
 const activated=await activateNamedAuthority(db,Buffer.from(custody,'hex'),operatorToken);
 assert.equal(activated.production_authorized,false);
 let currentReview=await ok(reviewPath,'GET',undefined,operatorToken);
 assert.equal(currentReview.local_capabilities.publication,false);
 // A legacy operator capability change is not an approval: enabling publication needs a completed review first.
 const legacy={expected_revision:currentReview.revision,contact_review:true,identity_review:true,eligibility_review:true,publication:true,orders:false,appointments:false,requests:false,reason:'Synthetic bypass attempt'};
 const bypass=await call(reviewPath,'PUT',legacy,operatorToken);assert.equal(bypass.status,409);assert.equal((await bypass.json()).error,'review_required');
 const decide=async(kind,extra={})=>{const r=await ok(base+'/pcom/publication/reviews','POST',{kind,request_key:(kind==='first_menu'?'e':'d').repeat(40),...extra},token,201);await ok('/api/v1/platform/publication-reviews/'+r.id,'POST',{decision:'approve',expected_revision:r.revision,reason:'Synthetic review'},operatorToken);};
 await decide('first_business');
 currentReview=await ok(reviewPath,'GET',undefined,operatorToken);
 const review={expected_revision:currentReview.revision,contact_review:true,identity_review:true,eligibility_review:true,publication:true,orders:true,appointments:false,requests:true,reason:'Synthetic fixture review only'};
 assert.equal((await call(reviewPath,'PUT',review,token)).status,401);
 assert.equal((await call(reviewPath,'PUT',{...review,contact_review:false},operatorToken)).status,409);
 const approved=await ok(reviewPath,'PUT',review,operatorToken);
 assert.equal(approved.local_capabilities.publication,true);
 assert.equal(approved.local_capabilities.orders,true);
 assert.equal(approved.production_authorized,false);
 assert.equal(approved.payment_enabled,false);
 assert.equal((await call(reviewPath,'PUT',review,operatorToken)).status,409);
 await decide('first_menu',{catalogue_id:k});
 await ok(path+'/publish','POST',{expected_revision:5},token);
 await ok(path+'/ordering','PUT',{enabled:true},token);
 assert.equal((await call('/media/'+image.id)).status,200);
 // Reopen both native storage bindings, then verify persisted content and stock.
 await mf.dispose();mf=open();db=await mf.getD1Database('DB');
 const draft=await ok(path,'GET',undefined,token);
 assert.equal(draft.draft.entries[0].details.description,'Saved after photo');
 assert.equal(draft.draft.entries[0].details.variants.find(v=>v.sku==='S40').amount_minor,50000);
 assert.equal(draft.draft.entries[0].details.media[0].url,image.url);
 const reopened=await call(privatePath,'GET',undefined,token);assert.equal(reopened.status,200);assert.deepEqual(Buffer.from(await reopened.arrayBuffer()),imageBytes);
 const stockItem=stock+'/'+i;
 assert.equal((await ok(stockItem,'GET',undefined,token)).available,5);
 const reservation=stockItem+'/reservations',holdBody={quantity:2,request_key:'synthetic-hold',ttl_seconds:600};
 const hold=await ok(reservation,'POST',holdBody,token);
 assert.equal((await ok(reservation,'POST',holdBody,token)).id,hold.id);
 assert.equal((await call(reservation,'POST',{...holdBody,quantity:3},token)).status,409);
 assert.equal((await call(reservation,'POST',{...holdBody,request_key:'oversell',quantity:4},token)).status,409);
 const held=await ok(stockItem,'GET',undefined,token);assert.equal(held.available,3);assert.equal(held.reserved,2);
 assert.equal((await call(stockItem+'/reconcile','POST',{expected_revision:held.revision,on_hand:1,reason:'Below reservation'},token)).status,409);
 const store='/api/v1/public/commerce/store/'+k;
 const basket={version:1,lines:[{entry_id:e,variant_sku:'S40',quantity:3}]},guestSecret='1'.repeat(64);
 assert.equal((await ok(store+'/quote','POST',basket)).totals[0].amount_minor,150000);
 const order=await ok(store+'/orders','POST',{...basket,request_token:guestSecret},null,201);
 assert.equal((await ok(store+'/orders','POST',{...basket,request_token:guestSecret})).id,order.id);
 const competing=await ok(store+'/orders','POST',{...basket,request_token:'2'.repeat(64)},null,201);
 const accept=o=>call(base+'/orders/'+o.id+'/transition','POST',{state:'accepted',expected_revision:1,branch_id:branch},token);
 const decisions=await Promise.all([accept(order),accept(competing)]);
 assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409]);
 const winner=decisions[0].status===200?order:competing,winnerSecret=winner.id===order.id?guestSecret:'2'.repeat(64),loser=winner.id===order.id?competing:order;
 const after=await ok(stockItem,'GET',undefined,token);assert.equal(after.on_hand,2);assert.equal(after.reserved,2);assert.equal(after.available,0);
 const guest='/api/v1/public/orders/'+winner.id;
 assert.equal((await ok(guest,'GET',undefined,winnerSecret)).state,'accepted');
 assert.equal((await call(guest,'GET',undefined,'3'.repeat(64))).status,404);
 assert.equal((await call(guest+'/cancel','POST',{expected_revision:2},winnerSecret)).status,409);
 await ok(reservation+'/'+hold.id+'/release','POST',{},token);
 assert.equal((await ok(stockItem,'GET',undefined,token)).available,2);
 const transition=base+'/orders/'+winner.id+'/transition';
 for(const [state,expected_revision] of [['in_progress',2],['ready',3],['fulfilled',4]])assert.equal((await ok(transition,'POST',{state,expected_revision},token)).state,state);
 assert.equal((await ok(base+'/orders/'+loser.id+'/transition','POST',{state:'rejected',expected_revision:1},token)).state,'rejected');
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM order_allocation_receipts WHERE business_id=?').bind(b).first('n'),1);
 assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(i).first('on_hand'),2);
 assert.equal((await ok(guest,'GET',undefined,winnerSecret)).state,'fulfilled');
 // Close synthetic capability at the same audited boundary, withdrawing the
 // catalogue; verify private content persists and the operator session ends.
 const disabled=await ok(reviewPath,'PUT',{...review,expected_revision:approved.revision,publication:false,orders:false,requests:false,reason:'Synthetic acceptance closed'},operatorToken);
 assert.equal(disabled.local_capabilities.publication,false);
 assert.equal(disabled.local_capabilities.orders,false);
 assert.equal((await call('/media/'+image.id)).status,404);
 assert.equal((await call(privatePath,'GET',undefined,token)).status,200);
 assert.equal((await ok(path,'GET',undefined,token)).status,'draft');
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM pcom_profile_events WHERE business_id=? AND action='review'").bind(b).first('n'),3);
 await ok(inst+'/logout','POST',{},operatorToken);
 assert.equal((await call(reviewPath,'GET',undefined,operatorToken)).status,401);
 const account=await db.prepare('SELECT revision FROM institutional_accounts WHERE id=?').bind(issued.id).first();
 assert.equal((await disableInstitutionalLocal(db,issued.id,account.revision)).state,'disabled');
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM institutional_sessions').first('n'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM institutional_mfa_factors').first('n'),0);
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
});
