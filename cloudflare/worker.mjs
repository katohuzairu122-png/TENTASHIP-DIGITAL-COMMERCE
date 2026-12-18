// Native Workers entrypoint, deliberately local-only until release approval.
import {Buffer} from 'node:buffer';
import {createD1Core} from './rehearsal/application-core-d1.mjs';
import {createMediaReader} from './rehearsal/r2-media-d1.mjs';
import {runExpiryTick} from './rehearsal/expiry-jobs-d1.mjs';
import {assertEnvironment} from './rehearsal/environment-isolation-d1.mjs';
const unavailable=()=>new Response(JSON.stringify({error:'runtime_unavailable'}),{status:503,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function assertBindings(env){
 if(env.TCDC_ENVIRONMENT!=='test'||env.TCDC_RUNTIME!=='isolated-worker-v1'||!(/^[a-f0-9]{32}$/.test(env.TCDC_NAMESPACE??''))||!(/^[a-f0-9]{64}$/.test(env.TCDC_MFA_CUSTODY??''))||typeof env.DB?.prepare!=='function'||typeof env.DB?.batch!=='function'||typeof env.MEDIA?.get!=='function'||typeof env.MEDIA?.put!=='function'||typeof env.ASSETS?.fetch!=='function')throw Error('isolated_worker_bindings_required');
}
const allowed=new Set(['governance.html','governance.js','platform.html','platform.js','requests.html','requests.js','commerce.js','pcom-identity.html','pcom-identity.js','merchant.css','finance.html','finance.js','orders.html','orders.js','track.html','track.js','storefront.css']);
export default {
 async fetch(req,env){
  try{
   assertBindings(env);
   await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
   const custody=Buffer.from(env.TCDC_MFA_CUSTODY,'hex');
   const app=createD1Core({db:env.DB,custody,environment:'test',origin:()=> 'isolated-worker',loadMedia:createMediaReader(env.DB,env.MEDIA,env.TCDC_NAMESPACE),loadAsset:async file=>{
    if(!allowed.has(file))throw Error('asset_unavailable');
    const asset=await env.ASSETS.fetch(new Request('https://assets.internal/'+file,{method:'GET'}));
    if(asset.status!==200)throw Error('asset_unavailable');
    return asset.arrayBuffer();
   }});
   return await app(req);
  }catch{return unavailable();}
 },
 async scheduled(event,env){
  assertBindings(env);
   await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
  if(env.TCDC_EXPIRY_ENABLED!=='1'||event.cron!=='*/5 * * * *')throw Error('isolated_expiry_disabled');
  const result=await runExpiryTick(env.DB,'test',{maxJobs:10,leaseSeconds:30});
  console.log(JSON.stringify({event:'tcdc_expiry_tick',processed:result.processed,completed:result.outcomes.filter(x=>x==='completed').length,failed:result.outcomes.filter(x=>x==='failed').length,lease_lost:result.outcomes.filter(x=>x==='lease_lost').length}));
 }
};
