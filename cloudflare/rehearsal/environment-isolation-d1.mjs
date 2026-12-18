// Fail closed on misplaced DB or bucket bindings. Never provision markers from
// a request, never automatically activate an uninitialized database.
import {atomic,GUARD} from './commercial-d1.mjs';
const marker='tcdc-private-environment-v1';
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
export async function assertEnvironment(db,bucket,namespace){
 if(!id(namespace))throw Error('environment_mismatch');
 const r=await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace' AND "+GUARD).first();
 if(r?.value!==namespace)throw Error('environment_mismatch');
 const object=await bucket.get(marker);
 if(!object||object.size!==32||await object.text()!==namespace)throw Error('environment_mismatch');
}
// Trusted offline rehearsal setup only, not exported from HTTP or cron.
export async function initializeEnvironment(db,bucket,namespace,environment){
 if(environment!=='test'||!id(namespace))throw Error('isolated_setup_required');
 const previous=await db.prepare("SELECT value FROM system_metadata WHERE key='worker_namespace'").first();
 if(previous&&previous.value!==namespace)throw Error('environment_mismatch');
 const current=await bucket.get(marker);
 if(current&&(current.size!==32||await current.text()!==namespace))throw Error('environment_mismatch');
 if(!current)await bucket.put(marker,namespace,{onlyIf:{etagDoesNotMatch:'*'}});
 const verified=await bucket.get(marker);
 if(!verified||verified.size!==32||await verified.text()!==namespace)throw Error('environment_mismatch');
 await atomic(db,[db.prepare("INSERT INTO system_metadata SELECT 'worker_namespace',? WHERE "+GUARD+" ON CONFLICT(key) DO NOTHING").bind(namespace)]);
 await assertEnvironment(db,bucket,namespace);
}
export const environmentMarker=marker;
