// D1 is authoritative; R2 is an immutable private replica. No object-list or
// arbitrary key HTTP endpoint. Every read starts and ends at the D1 ACL.
import {GUARD,AUTH,hashToken,requireId} from './commercial-d1.mjs';
import {inspectImage,imageMime} from './image-formats.mjs';
const max=524288;
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),n=>n.toString(16).padStart(2,'0')).join('');
function need(v,code='media_unavailable'){if(!v)throw Error(code);}
function bytes(v){return v instanceof ArrayBuffer?new Uint8Array(v):v instanceof Uint8Array?v:Array.isArray(v)&&v.length<=max&&v.every(n=>Number.isInteger(n)&&n>=0&&n<=255)?Uint8Array.from(v):null;}
async function verify(v,digest){
 const b=bytes(v);need(b&&b.length<=max&&inspectImage(b)&&typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)&&await sha(b)===digest);return b;
}
export async function replicaKey(namespace,business,media){
 requireId(namespace);requireId(business);requireId(media);
 return sha(new TextEncoder().encode('tcdc:test:r2:'+namespace+':'+business+':'+media));
}
// R03B: R2-canonical custody for new media. The D1 metadata row (placeholder png) + product_media_r2 row reference a content-addressed private object
// (key = SHA-256 over namespace, business and image digest). Writes are idempotent; every read re-checks the D1 ACL, size, digest and PNG structure.
const STORE=new WeakMap();
export const bindMediaStore=(db,store)=>{STORE.set(db,store);return store;};
export const mediaStoreOf=db=>STORE.get(db)??null;
export async function r2ObjectKey(namespace,business,digest){
 requireId(namespace);requireId(business);need(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest));
 return sha(new TextEncoder().encode('tcdc:r2c:'+namespace+':'+business+':'+digest));
}
// Idempotent verified write: succeeds only if a read-back of the stored object has exactly the expected size and digest.
export async function putCanonical(bucket,key,bytes,digest){
 need(typeof bucket?.get==='function'&&typeof bucket?.put==='function','media_unavailable');
 try{
  let have=await bucket.get(key);
  if(!have){try{await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:imageMime(bytes)}});}catch{/* a concurrent identical writer is fine; verified below */}have=await bucket.get(key);}
  need(have&&have.size===bytes.length);await verify(await have.arrayBuffer(),digest);
 }catch{throw Error('media_unavailable');}
}
export function createMediaReader(db,bucket,namespace){
 requireId(namespace);need(typeof bucket?.get==='function'&&typeof bucket?.put==='function');
 return async(id,business,token)=>{
  requireId(id);if(business!==null)requireId(business);
  const hash=business===null?null:await hashToken(token);
  const scope=business===null?
   "EXISTS(SELECT 1 FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version JOIN json_each(v.snapshot,'$.entries') e JOIN json_each(e.value,'$.details.media') m WHERE c.business_id=o.business_id AND c.id=o.catalogue_id AND c.status='published' AND json_extract(e.value,'$.id')=o.entry_id AND json_extract(m.value,'$.kind')='image' AND (json_extract(m.value,'$.url')='/media/'||o.id OR json_extract(m.value,'$.thumb')='/media/'||o.id) AND NOT EXISTS(SELECT 1 FROM pcom_profiles p WHERE p.business_id=c.business_id AND p.publication=0))":
   "o.business_id=? AND EXISTS("+AUTH+")";
  const args=[id,...(business===null?[]:[business,business,hash])];
  const where=" FROM product_media_objects o WHERE o.id=? AND "+GUARD+" AND "+scope;
  const row=await db.prepare("SELECT o.business_id,o.png,o.sha256,r.r2_key,r.size_bytes"+where.replace("FROM product_media_objects o WHERE","FROM product_media_objects o LEFT JOIN product_media_r2 r ON r.id=o.id WHERE")).bind(...args).first();need(row,'not_found');
  if(row.r2_key){ // R2-canonical: no D1 bytes exist; fail closed on any missing, resized or altered object
   let out;try{const obj=await bucket.get(row.r2_key);need(obj&&obj.size===row.size_bytes&&obj.size<=max);out=await verify(await obj.arrayBuffer(),row.sha256);}catch{throw Error('media_unavailable');}
   const again=await db.prepare("SELECT o.sha256"+where).bind(...args).first();need(again&&again.sha256===row.sha256,'not_found');
   return out;
  }
  const canonical=await verify(row.png,row.sha256),key=await replicaKey(namespace,row.business_id,id);
  let copy;
  try{
   copy=await bucket.get(key);
   if(!copy){
     try {
      await bucket.put(key,canonical,{
       onlyIf:{etagDoesNotMatch:'*'},
       httpMetadata:{contentType:imageMime(canonical)}
      });
     } catch {
      // Another writer may have created the replica.
      // Accept only a subsequent verified read.
     }
     copy=await bucket.get(key);
    }
   need(copy&&copy.size===canonical.length&&copy.size<=max);
   copy=await verify(await copy.arrayBuffer(),row.sha256);
  }catch{throw Error('media_unavailable');}
  // Recheck publication/tenant authority after cross-service IO.
  const fresh=await db.prepare("SELECT o.sha256"+where).bind(...args).first();need(fresh&&fresh.sha256===row.sha256,'not_found');
  return copy;
 };
}

// Best-effort removal of the verified R2 replica of an image whose canonical database row was just deleted. A missing object is fine;
// a failed delete only leaves an unreferenced private replica that can never be served (every read re-checks the database row).
export function createMediaPurger(bucket,namespace,db=null){
 requireId(namespace);
 return async(business,ids,keys=[])=>{let purged=0;if(typeof bucket?.delete!=='function')return 0;
  // Content-addressed R2 objects may be shared by duplicated products: delete only when no remaining row references the key.
  for(const k of keys){try{if(db&&await db.prepare("SELECT 1 FROM product_media_r2 WHERE r2_key=?").bind(k).first())continue;await bucket.delete(k);purged++;}catch{/* kept private; never served */}}
  for(const id of ids){try{await bucket.delete(await replicaKey(namespace,business,id));purged++;}catch{/* kept private; never served */}}
  return purged;};
}
