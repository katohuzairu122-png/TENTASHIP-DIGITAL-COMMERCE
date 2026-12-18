// Trusted offline recovery for an already copied, fresh synthetic database.
 // No route, no production target, no release/unquarantine function.
import {atomic,randomId} from './commercial-d1.mjs';
import {createHash,randomBytes} from 'node:crypto';
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
function need(x){if(!x)throw Error('offline_restore_rejected');}
export async function quarantineRestoredDatabase(db,{environment,sourceNamespace,destinationNamespace,migrations}){
 need(environment==='test'&&id(sourceNamespace)&&id(destinationNamespace)&&sourceNamespace!==destinationNamespace&&Array.isArray(migrations)&&migrations.length===33);
 const src=await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace'").first();need(src?.value===sourceNamespace);
 // The caller must supply an offline copy; quarantine commits before inspection
 // or credential mutation so a failed check cannot make the clone usable.
 await db.prepare("INSERT INTO system_metadata VALUES ('restore_quarantine','offline_only') ON CONFLICT(key) DO UPDATE SET value='offline_only'").run();
 const actual=await db.prepare("SELECT version,sha256 FROM schema_migrations ORDER BY version").all();
 need(actual.results.length===33&&actual.results.every((r,i)=>r.version===migrations[i].name&&r.sha256===migrations[i].digest));
 const fk=await db.prepare('PRAGMA foreign_key_check').all();need(fk.results.length===0);
 const media=await db.prepare("SELECT id,png,sha256 FROM product_media_objects ORDER BY id LIMIT 101").all();
 need(media.results.length<=100);
 for(const row of media.results){const b=Buffer.from(row.png);need(b.length>=8&&b.length<=524288&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&sha(b)===row.sha256);}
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
