// Trusted offline recovery for an already copied, fresh synthetic database.
 // No route, no production target, no release/unquarantine function.
import {atomic,randomId} from './commercial-d1.mjs';
import {replicaKey} from './r2-media-d1.mjs';
import {environmentMarker} from './environment-isolation-d1.mjs';
import {inspectImage,imageMime} from './image-formats.mjs';
import {createHash,randomBytes} from 'node:crypto';
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
function need(x){if(!x)throw Error('offline_restore_rejected');}
export async function quarantineRestoredDatabase(db,{environment,sourceNamespace,destinationNamespace,migrations}){
 need(environment==='test'&&id(sourceNamespace)&&id(destinationNamespace)&&sourceNamespace!==destinationNamespace&&Array.isArray(migrations)&&
 [33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52].includes(migrations.length)&&
 migrations.every((m,i)=>
   m&&typeof m.name==='string'&&
   new RegExp('^'+String(i+1).padStart(4,'0')+'_[a-z0-9_]+\\.sql$').test(m.name)&&
   typeof m.digest==='string'&&
   /^[a-f0-9]{64}$/.test(m.digest)
 ));
 const src=await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace'").first();need(src?.value===sourceNamespace);
 // The caller must supply an offline copy; quarantine commits before inspection
 // or credential mutation so a failed check cannot make the clone usable.
 await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only') ON CONFLICT(key) DO UPDATE SET value='offline_only'").run();
 const actual=await db.prepare("SELECT version,sha256 FROM schema_migrations ORDER BY version").all();
 need(actual.results.length===migrations.length&&actual.results.every((r,i)=>r.version===migrations[i].name&&r.sha256===migrations[i].digest));
 const fk=await db.prepare('PRAGMA foreign_key_check').all();need(fk.results.length===0);
 const media=await db.prepare("SELECT id,png,sha256 FROM product_media_objects WHERE length(png)>1 ORDER BY id LIMIT 101").all();
 need(media.results.length<=100);
 for(const row of media.results){need(Array.isArray(row.png)&&row.png.length<=524288&&row.png.every(n=>Number.isInteger(n)&&n>=0&&n<=255));const b=Buffer.from(row.png);need(inspectImage(b)&&sha(b)===row.sha256);}
 const hashes=await db.prepare("SELECT request_hash FROM commerce_orders UNION SELECT request_hash FROM commercial_requests LIMIT 101").all();need(hashes.results.length<=100);
 const accounts=await db.prepare("SELECT id,revision FROM institutional_accounts WHERE state<>'disabled' LIMIT 101").all();need(accounts.results.length<=100);
 const used=new Set(hashes.results.map(x=>x.request_hash));
 const statements=[
 db.prepare("DELETE FROM sessions"),
 db.prepare("DELETE FROM institutional_sessions"),
 db.prepare("DELETE FROM institutional_mfa_factors"),
 db.prepare("UPDATE platform_credentials SET revoked_at=COALESCE(revoked_at,unixepoch())"),
 db.prepare("UPDATE integration_keys SET revoked_at=COALESCE(revoked_at,unixepoch())"),
 db.prepare("UPDATE identity_challenges SET consumed_at=COALESCE(consumed_at,unixepoch())"),
 db.prepare("UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,unixepoch())"),
 db.prepare("UPDATE staff_invitations SET state='revoked',closed_at=unixepoch() WHERE state='pending'"),
 db.prepare("UPDATE jobs SET state='dead',lease_until=NULL,lease_token=NULL,last_error='offline restore' WHERE state IN ('queued','running')")
 ];
 for(const a of accounts.results){
 statements.push(db.prepare("UPDATE institutional_accounts SET state='disabled',password_hash=NULL,enrollment_hash=NULL,enrollment_expires_at=NULL,revision=revision+1 WHERE id=? AND revision=?").bind(a.id,a.revision));
 statements.push(db.prepare("INSERT INTO institutional_identity_events VALUES (?,?,'offline_restore','account.disable',?,unixepoch())").bind(randomId(),a.id,a.revision+1));
 }
 for(const {request_hash:old} of hashes.results){
 let replacement;do{replacement=randomBytes(32).toString('hex');}while(used.has(replacement));used.add(replacement);
 for(const table of ['commerce_orders','commercial_requests'])statements.push(db.prepare("UPDATE "+table+" SET request_hash=? WHERE request_hash=?").bind(replacement,old));
 }
 statements.push(db.prepare("UPDATE system_metadata SET value=? WHERE key='worker_namespace' AND value=?").bind(destinationNamespace,sourceNamespace));
 await atomic(db,statements);
 need((await db.prepare('PRAGMA foreign_key_check').all()).results.length===0);
 return {status:'verified_offline',restore_quarantined:true,credentials_invalidated:true,guest_tracking_keys_invalidated:true,media_verified:media.results.length,activated:false};
}
export async function operationalSnapshot(db,environment){
 need(environment==='test');
 const r=await atomic(db,[
 db.prepare("SELECT EXISTS(SELECT 1 FROM system_metadata WHERE key='restore_quarantine') quarantined"),
 db.prepare("SELECT state,COUNT(*) n FROM jobs GROUP BY state"),
 db.prepare("SELECT COUNT(*) n FROM inventory_reservations WHERE state='held' AND expires_at<=unixepoch()"),
 db.prepare("SELECT COUNT(*) n FROM jobs WHERE state='running' AND lease_until<=unixepoch()")
 ]);
 return {scope:'isolated_local',quarantined:!!r[0].results[0].quarantined,jobs:Object.fromEntries(r[1].results.map(x=>[x.state,x.n])),expired_holds:r[2].results[0].n,stale_leases:r[3].results[0].n,provider_health_verified:false};
}

 // Offline only: caller supplies an isolated destination binding and keeps it stopped.
export async function reconstructQuarantinedMedia(db,bucket,{environment,namespace}){
 need(environment==='test'&&id(namespace));
 const check=async()=>{
  const rows=await db.prepare("SELECT key,value FROM system_metadata WHERE key IN ('worker_namespace','restore_quarantine')").all();
  const metadata=Object.fromEntries(rows.results.map(r=>[r.key,r.value]));
  need(metadata.worker_namespace===namespace&&metadata.restore_quarantine==='offline_only');
  const marker=await bucket.get(environmentMarker);
  need(marker&&marker.size===32&&await marker.text()===namespace);
 };
 await check();
 const rows=(await db.prepare("SELECT id,business_id,png,sha256 FROM product_media_objects WHERE length(png)>1 ORDER BY id LIMIT 101").all()).results;
 need(rows.length<=100);
 const verified=[];
 for(const row of rows){
  need(Array.isArray(row.png)&&row.png.length<=524288&&row.png.every(n=>Number.isInteger(n)&&n>=0&&n<=255));
  const bytes=Uint8Array.from(row.png);
  need(inspectImage(bytes)&&sha(bytes)===row.sha256);
  verified.push({key:await replicaKey(namespace,row.business_id,row.id),bytes,digest:row.sha256});
 }
 for(const {key,bytes,digest} of verified){
  await check();
  let copy=await bucket.get(key);
  if(!copy){
   await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:imageMime(bytes)}});
   copy=await bucket.get(key);
  }
  need(copy&&copy.size===bytes.length&&sha(Buffer.from(await copy.arrayBuffer()))===digest);
 }
 await check();
 return {media_verified:verified.length,restore_quarantined:true,activated:false};
}
