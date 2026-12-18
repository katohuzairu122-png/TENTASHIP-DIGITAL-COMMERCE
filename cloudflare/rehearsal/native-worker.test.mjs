import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {initializeEnvironment,environmentMarker} from './environment-isolation-d1.mjs';
import {createMediaReader} from './r2-media-d1.mjs';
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
