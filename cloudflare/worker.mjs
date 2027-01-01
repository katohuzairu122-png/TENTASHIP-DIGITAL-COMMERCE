// Native Workers entrypoint. Local rehearsal or explicit Access-gated synthetic staging only.
import {cacheControlFor,relabelStatic,environmentOf} from './response-policy.mjs';
import {Buffer} from 'node:buffer';
import {createD1Core} from './rehearsal/application-core-d1.mjs';
import {createMediaReader,createMediaPurger,bindMediaStore} from './rehearsal/r2-media-d1.mjs';
import {runExpiryTick} from './rehearsal/expiry-jobs-d1.mjs';
import {assertEnvironment} from './rehearsal/environment-isolation-d1.mjs';
import {pilotMailer} from './rehearsal/pilot-email-d1.mjs';
import {resendMailerFromEnv} from './rehearsal/resend-email-d1.mjs';
import {disabledMailer,enforceRuntimeEmailVerification} from './rehearsal/email-d1.mjs';
import {ringFromEnv} from './rehearsal/mfa-core-d1.mjs';
import {parseCapacity} from './rehearsal/capacity-d1.mjs';
import {notifierFromEnv} from './rehearsal/notification-providers-d1.mjs';
import {createStagingBoundary,stagingConfig} from './staging-access.mjs';
import {createPublicBoundary,publicConfig} from './public-access.mjs';
const unavailable=()=>new Response(JSON.stringify({error:'runtime_unavailable'}),{status:503,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function assertBindings(env){
 const local=env.TCDC_ENVIRONMENT==='test'&&env.TCDC_RUNTIME==='isolated-worker-v1';
 const staging=env.TCDC_ENVIRONMENT==='staging'&&env.TCDC_RUNTIME==='restricted-staging-v1';
 const production=env.TCDC_ENVIRONMENT==='production'&&env.TCDC_RUNTIME==='restricted-production-v1';
 const publicProduction=env.TCDC_ENVIRONMENT==='production'&&env.TCDC_RUNTIME==='public-production-v1';
 if(staging||production)stagingConfig(env);
 if(publicProduction)publicConfig(env);
 if((!local&&!staging&&!production&&!publicProduction)||!(/^[a-f0-9]{32}$/.test(env.TCDC_NAMESPACE??''))||!(/^[a-f0-9]{64}$/.test(env.TCDC_MFA_CUSTODY??''))||typeof env.DB?.prepare!=='function'||typeof env.DB?.batch!=='function'||typeof env.MEDIA?.get!=='function'||typeof env.MEDIA?.put!=='function'||typeof env.ASSETS?.fetch!=='function')throw Error('isolated_worker_bindings_required');
}
const allowed=new Set(['app.webmanifest','app-sw.js','app-install.js','app-192.png','app-512.png','discovery.html','discovery.js','help.html','help.js','transactions-native.html','transactions.js','governance.html','governance.js','platform.html','platform.js','requests.html','requests.js','commerce.js','pcom-identity.html','pcom-identity.js','merchant.css','finance.html','finance.js','orders.html','orders.js','track.html','track.js','storefront.css','customer-shell.js','i18n.js','i18n-attendance.js','i18n-shell.js','i18n-messages.js']);
export default {
 async fetch(req,env,ctx){
  try{
   assertBindings(env);
   const staging=env.TCDC_ENVIRONMENT==='staging'||env.TCDC_RUNTIME==='restricted-production-v1';
   const publicProduction=env.TCDC_ENVIRONMENT==='production'&&env.TCDC_RUNTIME==='public-production-v1';
   let authorizeStaging=null,denialStage=null;
   if(staging){
    const verify=createStagingBoundary(env,{onDenied:stage=>{denialStage=stage;}});
    authorizeStaging=async req=>{
      const origin=await verify(req);
      if(origin===null)return null;
      await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
      return origin;
    };
   }else if(publicProduction){
     const verify=createPublicBoundary(env);
     authorizeStaging=async req=>{
       const origin=await verify(req);
       if(origin===null)return null;
       await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
       return origin;
     };
   }else await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
   const custody=Buffer.from(env.TCDC_MFA_CUSTODY,'hex');
   // Default off. A reviewed pilot binding may send only to explicitly verified, Access-allowed destinations.
   // TCDC_EMAIL_MODE=resend (TCDC-EMAIL-01): real delivery through Resend. Any configuration problem degrades to the disabled mailer (recovery
   // unavailable) instead of failing the whole site. The verification gate below remains mandatory for public commerce and configured Resend.
   let mailer;
   if(env.TCDC_EMAIL_MODE==='resend'){
    try{mailer=resendMailerFromEnv(env,staging?stagingConfig(env):null,{log:e=>console.warn(JSON.stringify(e))});}catch{mailer=disabledMailer;}
   }else mailer=pilotMailer(env,staging?stagingConfig(env):null);
   mailer=enforceRuntimeEmailVerification(mailer,{publicProduction,configuredResend:env.TCDC_EMAIL_MODE==='resend'});
   // R03B: new media is R2-canonical unless the Owner explicitly sets TCDC_MEDIA_STORE=d1 (rollback switch; existing R2 objects stay readable either way).
   bindMediaStore(env.DB,{bucket:env.MEDIA,namespace:env.TCDC_NAMESPACE,mode:env.TCDC_MEDIA_STORE==='d1'?'d1':'r2'});
   const app=createD1Core({db:env.DB,custody,notifier:notifierFromEnv(env,{mailer}),capacity:parseCapacity(env),mfaRing:ringFromEnv(env,custody),mailer,defer:ctx&&typeof ctx.waitUntil==='function'?p=>ctx.waitUntil(p):null,environment:publicProduction?'public-production':env.TCDC_ENVIRONMENT==='production'?'restricted-production':staging?'restricted-staging':'test',authorizeStaging,origin:()=> 'isolated-worker',loadMedia:createMediaReader(env.DB,env.MEDIA,env.TCDC_NAMESPACE),purgeReplicas:createMediaPurger(env.MEDIA,env.TCDC_NAMESPACE,env.DB),loadAsset:async file=>{
    if(!allowed.has(file))throw Error('asset_unavailable');
    const asset=await env.ASSETS.fetch(new Request('https://assets.internal/'+file,{method:'GET'}));
    if(asset.status!==200)throw Error('asset_unavailable');
    return relabelStatic(file,await asset.arrayBuffer(),environmentOf(env));
   }});
   const response=await app(req);
   if(!staging&&!publicProduction)return response;
   const headers=new Headers(response.headers);headers.set('Cache-Control',cacheControlFor(req.method,new URL(req.url).pathname,response.status,response.headers.get('content-type')));if(staging)headers.set('X-Robots-Tag','noindex, nofollow, noarchive');headers.set('Referrer-Policy','no-referrer');
   // Coarse stage only; never emit token, claim values, email or key material.
   if(denialStage!==null&&response.status===403){
    headers.set('X-TCDC-Access-Stage',denialStage);
    headers.set('Content-Type','application/json; charset=utf-8');
    headers.delete('Content-Length');
    return new Response(req.method==='HEAD'?null:JSON.stringify({error:'staging_access_denied',stage:denialStage}),{status:403,headers});
   }
   return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }catch{return unavailable();}
 },
 async scheduled(event,env){
  assertBindings(env);
  if(env.TCDC_ENVIRONMENT!=='test')throw Error('restricted_staging_scheduler_disabled');
   await assertEnvironment(env.DB,env.MEDIA,env.TCDC_NAMESPACE);
  if(env.TCDC_EXPIRY_ENABLED!=='1'||event.cron!=='*/5 * * * *')throw Error('isolated_expiry_disabled');
  const result=await runExpiryTick(env.DB,'test',{maxJobs:10,leaseSeconds:30});
  console.log(JSON.stringify({event:'tcdc_expiry_tick',processed:result.processed,completed:result.outcomes.filter(x=>x==='completed').length,failed:result.outcomes.filter(x=>x==='failed').length,lease_lost:result.outcomes.filter(x=>x==='lease_lost').length}));
 }
};
