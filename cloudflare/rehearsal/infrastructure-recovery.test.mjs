import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {mkdtemp,cp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,createHash} from 'node:crypto';
import {replicaKey} from './r2-media-d1.mjs';
import {buildWorker} from '../worker-build.mjs';
import {initializeEnvironment,environmentMarker} from './environment-isolation-d1.mjs';
import {quarantineRestoredDatabase,operationalSnapshot,reconstructQuarantinedMedia} from './recovery-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=x=>createHash('sha256').update(x).digest('hex');
test('isolated configuration, offline clone recovery, credential invalidation and aggregate operations',async t=>{
 const cfg=JSON.parse(await readFile(new URL('../infra-contract.json',import.meta.url),'utf8'));
 assert.equal(cfg.deployment.authorized,false);assert.equal(cfg.deployment.resourceIds,null);assert.equal(cfg.network.remote,false);assert.equal(cfg.schedule.enabled,false);
 const dir=await mkdtemp(join(tmpdir(),'tcdc-recovery-')),script=await buildWorker();let mf;
 t.after(async()=>{if(mf)await mf.dispose();await rm(dir,{recursive:true,force:true});});
 const ns=id(900),restored=id(901),secret=randomBytes(32).toString('hex');
 function open(name,namespace){
 return new Miniflare({modules:true,script,compatibilityDate:cfg.compatibilityDate,compatibilityFlags:cfg.compatibilityFlags,host:cfg.network.host,port:0,d1Databases:{DB:'recovery-db'},d1Persist:join(dir,name,'d1'),r2Buckets:{MEDIA:'recovery-media'},r2Persist:join(dir,name,'r2'),bindings:{TCDC_ENVIRONMENT:'test',TCDC_RUNTIME:cfg.runtime,TCDC_NAMESPACE:namespace,TCDC_MFA_CUSTODY:secret,TCDC_EXPIRY_ENABLED:'0'},serviceBindings:{ASSETS:async()=>new Response('fixture')}});
 }
 mf=open('source',ns);let db=await mf.getD1Database('DB');
 const migrations=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
 await db.prepare('CREATE TABLE schema_migrations(version TEXT PRIMARY KEY,sha256 TEXT NOT NULL,applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)').run();
 for(const m of migrations)await db.batch([...m.statements.map(s=>db.prepare(s)),db.prepare('INSERT INTO schema_migrations(version,sha256) VALUES (?,?)').bind(m.name,m.digest)]);
 await initializeEnvironment(db,await mf.getR2Bucket('MEDIA'),ns,'test');
 const [u,b,k,br,order,request,inst,job]=Array.from({length:8},(_,i)=>id(i+1)),ts=Math.floor(Date.now()/1000),token='a'.repeat(43),guest='b'.repeat(64);
 await db.batch([
 db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'recovery@example.invalid','synthetic',ts),
 db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Recovery',ts),
 db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
 db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(br,b,'Branch','UTC'),
 db.prepare("INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,'general')").bind(k,b,'Catalogue'),
 db.prepare("INSERT INTO commerce_orders(id,business_id,catalogue_id,branch_id,destination_kind,destination_id,publication_version,request_hash,payload_hash,snapshot,context_label,state,created_at,updated_at) VALUES (?,?,?,?,'store',?,1,?,?,'{}','','submitted',?,?)").bind(order,b,k,br,k,sha(guest),sha('payload'),ts,ts),
 db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at) VALUES (?,?,?,?,'quote','store',?,1,?,?,'{}','submitted',?,?)").bind(request,b,k,br,k,sha(guest),sha('request'),ts,ts),
 db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,'operator','pending_mfa',?,NULL,NULL,1,?)").bind(inst,'institution@example.invalid','Synthetic','synthetic',ts),
 db.prepare("INSERT INTO jobs(id,kind,payload,state,available_at,created_at) VALUES (?,'inventory.expire_branch','{}','queued',?,?)").bind(job,ts,ts)
 ]);
 const entry=id(20),media=id(21),item=id(22),hold=id(23);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==','base64');
 await db.batch([
 db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(entry,b,k),
 db.prepare('INSERT INTO product_media_objects VALUES (?,?,?,?,?,?,?,?,?)').bind(media,b,k,entry,Array.from(png),1,1,sha(png),ts),
 db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(item,b,k,entry,''),
 db.prepare("INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,5)").bind(b,br,item),
 db.prepare("INSERT INTO inventory_reservations VALUES (?,?,?,?,?,1,'held',?,?)").bind(hold,b,br,item,'recovery-fixture',ts-60,ts+3600)
 ]);
 const sourceKey=await replicaKey(ns,b,media),destinationKey=await replicaKey(restored,b,media);
 assert.notEqual(sourceKey,destinationKey);
 await (await mf.getR2Bucket('MEDIA')).put(sourceKey,Uint8Array.from(png));
 const commercialState=async database=>Promise.all([
 database.prepare('SELECT id,state,payload_hash,snapshot FROM commerce_orders WHERE id=?').bind(order).first(),
 database.prepare('SELECT id,state,payload_hash,payload FROM commercial_requests WHERE id=?').bind(request).first(),
 database.prepare('SELECT * FROM inventory_stock WHERE item_id=?').bind(item).first(),
 database.prepare('SELECT * FROM inventory_reservations WHERE id=?').bind(hold).first()
 ]);
 const before=await commercialState(db);
 const sourceReport=await operationalSnapshot(db,'test');assert.equal(sourceReport.jobs.queued,1);assert.equal(sourceReport.quarantined,false);
 assert.equal((await mf.dispatchFetch('http://localhost/merchant/orders')).status,200);
 await mf.dispose();mf=null;
 // Copy only after stopping the runtime. This is a local synthetic snapshot,
 // not a Cloudflare D1 export, Time Travel recovery or online file copy.
 await cp(join(dir,'source','d1'),join(dir,'restore','d1'),{recursive:true,errorOnExist:true,force:false});
 mf=open('restore',restored);db=await mf.getD1Database('DB');
 assert.equal((await mf.dispatchFetch('http://localhost/merchant/orders')).status,503);
 const result=await quarantineRestoredDatabase(db,{environment:'test',sourceNamespace:ns,destinationNamespace:restored,migrations});
 assert.equal(result.media_verified,1);
 assert.deepEqual(await commercialState(db),before);
 const canonical=await db.prepare('SELECT png,sha256 FROM product_media_objects WHERE id=?').bind(media).first();
 assert.deepEqual(Buffer.from(canonical.png),png);assert.equal(canonical.sha256,sha(png));
 const destinationBucket=await mf.getR2Bucket('MEDIA');
 assert.equal(await destinationBucket.get(sourceKey),null);
 assert.equal(await destinationBucket.get(destinationKey),null);
 assert.equal((await mf.dispatchFetch('http://localhost/media/'+media)).status,503);
 assert.equal(result.activated,false);assert.equal(result.restore_quarantined,true);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM sessions').first('n'),0);
 assert.equal(await db.prepare('SELECT state FROM institutional_accounts WHERE id=?').bind(inst).first('state'),'disabled');
 const a=await db.prepare('SELECT request_hash FROM commerce_orders WHERE id=?').bind(order).first('request_hash'),r=await db.prepare('SELECT request_hash FROM commercial_requests WHERE id=?').bind(request).first('request_hash');
 assert.equal(a,r);assert.notEqual(a,sha(guest));
 assert.equal((await operationalSnapshot(db,'test')).jobs.dead,1);
 await (await mf.getR2Bucket('MEDIA')).put(environmentMarker,restored);
 assert.equal((await mf.dispatchFetch('http://localhost/merchant/orders')).status,503);
 assert.equal((await mf.dispatchFetch('http://localhost/api/v1/public/orders/'+order,{headers:{Authorization:'Bearer '+guest}})).status,503);
 assert.equal((await mf.dispatchFetch('http://localhost/media/'+media)).status,503);
 assert.equal(await destinationBucket.get(destinationKey),null);
 const options={environment:'test',namespace:restored};
 await assert.rejects(reconstructQuarantinedMedia(db,destinationBucket,{...options,namespace:ns}));
 await assert.rejects(reconstructQuarantinedMedia(db,destinationBucket,{...options,environment:'production'}));
 assert.deepEqual(await reconstructQuarantinedMedia(db,destinationBucket,options),{media_verified:1,restore_quarantined:true,activated:false});
 assert.equal((await reconstructQuarantinedMedia(db,destinationBucket,options)).media_verified,1);
 assert.deepEqual(Buffer.from(await (await destinationBucket.get(destinationKey)).arrayBuffer()),png);
 assert.equal(await destinationBucket.get(sourceKey),null);
 assert.equal((await mf.dispatchFetch('http://localhost/media/'+media)).status,503);
 await destinationBucket.put(destinationKey,Uint8Array.from([1,2,3]));
 await assert.rejects(reconstructQuarantinedMedia(db,destinationBucket,options));
 assert.deepEqual(Buffer.from(await (await destinationBucket.get(destinationKey)).arrayBuffer()),Buffer.from([1,2,3]));
 assert.equal((await operationalSnapshot(db,'test')).quarantined,true);
 await mf.dispose();mf=open('source',ns);db=await mf.getD1Database('DB');
 assert.deepEqual(await commercialState(db),before);
 assert.deepEqual(Buffer.from(await (await (await mf.getR2Bucket('MEDIA')).get(sourceKey)).arrayBuffer()),png);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM sessions').first('n'),1);
 assert.equal(await db.prepare('SELECT request_hash FROM commerce_orders WHERE id=?').bind(order).first('request_hash'),sha(guest));
 assert.equal((await mf.dispatchFetch('http://localhost/merchant/orders')).status,200);
});
