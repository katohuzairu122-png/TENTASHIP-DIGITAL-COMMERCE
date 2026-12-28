// TCDC-EMAIL-01: Resend delivery adapter for account email (verification, recovery, security notices).
// Same interface as the other mailers: send({to,purpose,token?,expires_at?}) -> {delivered, reason?}. `mode` is 'provider' so that the existing
// account_security_events delivery CHECK (synthetic|disabled|provider) keeps accepting its rows.
// Security properties (all covered by resend-email.test.mjs):
//  - The API key is read once from the Worker secret, validated by shape, and appears only in the Authorization header of the one fixed HTTPS endpoint.
//    It is never logged, never part of an error, a result or a response.
//  - Plain-text messages only: no HTML, so no tracking pixel and no rewritten links (Resend open/click tracking apply to HTML). The domain-level tracking
//    switches must also stay OFF (owner check in docs/TCDC-EMAIL-01-RESEND.md).
//  - Fixed sender, fixed endpoint (no caller-supplied URL), bounded timeout, one retry for transient faults protected by an Idempotency-Key, and a small
//    circuit breaker so a provider outage or a revoked key cannot slow every request.
//  - Staging and restricted modes only deliver to the Access allow-list.
import {createHash} from 'node:crypto';
import {composeMessage,NOTICE_PURPOSES} from './email-d1.mjs';
export const RESEND_ENDPOINT='https://api.resend.com/emails';
export const RESEND_FROM='Tentaship Commerce <accounts@mail.tentaship.uk>';
export const PRODUCTION_ORIGIN='https://tentaship.uk';
const KEY=/^re_[A-Za-z0-9_]{16,120}$/;
const ADDRESS=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;
const PURPOSE=/^[a-z_]{3,40}$/;
const idem=(purpose,to,token,at)=>createHash('sha256').update(token?'resend-idem:'+token:'resend-notice:'+purpose+':'+to+':'+Math.floor(at/60000)).digest('hex').slice(0,64);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function resendMailer({apiKey,from=RESEND_FROM,baseUrl,fetchImpl=globalThis.fetch,timeoutMs=4000,retryDelayMs=250,allow=null,log=()=>{},now=()=>Date.now()}={}){
  if(typeof apiKey!=='string'||!KEY.test(apiKey)||from!==RESEND_FROM||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<500||timeoutMs>10000)throw Error('resend_misconfigured');
  if(allow!==null&&!(allow instanceof Set))throw Error('resend_misconfigured');
  composeMessage(baseUrl,{to:'a@b.cd',purpose:'verify_email',token:'A'.repeat(43),expires_at:Math.floor(now()/1000)+60});
  const breaker={fails:0,openUntil:0};
  const trip=(ms)=>{breaker.openUntil=now()+ms;};
  const outcome=(reason,purpose,status)=>{try{log({event:'email_delivery_failed',purpose,reason,status:status??null});}catch{/* logging is best effort and carries no address, token or key */}return {delivered:false,reason};};
  async function attempt(body,key){
    const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),timeoutMs);
    try{
      const res=await fetchImpl(RESEND_ENDPOINT,{method:'POST',redirect:'manual',signal:ac.signal,headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':key,'User-Agent':'tentaship-commerce/1'},body});
      // The response body is never read into logs; only the status is used.
      try{await res.arrayBuffer();}catch{/* ignore */}
      return res.status;
    }finally{clearTimeout(timer);}
  }
  return {mode:'provider',provider:'resend',async send(m){
    const purpose=m?.purpose,to=typeof m?.to==='string'?m.to.trim().toLowerCase():'';
    if(typeof purpose!=='string'||!PURPOSE.test(purpose)||!ADDRESS.test(to)||to.length>254)return outcome('invalid_message','invalid');
    if(allow&&!allow.has(to))return {delivered:false,reason:'recipient_not_allowed'};
    if(now()<breaker.openUntil)return outcome('provider_paused',purpose);
    let msg;try{msg=composeMessage(baseUrl,{...m,to});}catch{return outcome('invalid_message',purpose);}
    // Text only. No `html`, no tracking options, no attachments, no caller-controlled headers.
    const body=JSON.stringify({from,to:[to],subject:msg.subject,text:msg.text,tags:[{name:'purpose',value:purpose}]});
    const key=idem(purpose,to,NOTICE_PURPOSES.includes(purpose)?null:m.token,now());
    let status=null;
    for(let i=0;i<2;i++){
      try{status=await attempt(body,key);}catch{status=null;}
      if(status!==null&&status>=200&&status<300){breaker.fails=0;return {delivered:true};}
      if(status===429)return outcome('provider_rate_limited',purpose,429);
      if(status===401||status===403){trip(300000);return outcome('provider_credential_rejected',purpose,status);}
      if(status===409)return outcome('idempotency_conflict',purpose,409);
      if(status!==null&&status>=400&&status<500)return outcome('provider_rejected',purpose,status);
      if(i===0)await sleep(retryDelayMs);
    }
    if(++breaker.fails>=5){trip(60000);breaker.fails=0;}
    return outcome(status===null?'provider_unreachable':'provider_unavailable',purpose,status);
  }};
}
// Worker wiring. Any inconsistency throws; the Worker then runs with the disabled mailer (recovery unavailable) instead of failing every request.
export function resendMailerFromEnv(env,access,{fetchImpl,log}={}){
  const staging=env.TCDC_ENVIRONMENT==='staging',production=env.TCDC_ENVIRONMENT==='production';
  const publicRuntime=env.TCDC_RUNTIME==='public-production-v1';
  if(staging){if(env.TCDC_RUNTIME!=='restricted-staging-v1'||!access||!(access.emails instanceof Set))throw Error('resend_misconfigured');}
  else if(production){if(!['public-production-v1','restricted-production-v1'].includes(env.TCDC_RUNTIME)||(!publicRuntime&&(!access||!(access.emails instanceof Set))))throw Error('resend_misconfigured');}
  else throw Error('resend_misconfigured');
  const origin=staging?'https://'+access.host:PRODUCTION_ORIGIN;
  if(env.TCDC_PUBLIC_ORIGIN!==origin||env.TCDC_EMAIL_FROM!==RESEND_FROM)throw Error('resend_misconfigured');
  // Staging and restricted production are protected by Access: mail goes only to the Access allow-list. The public runtime serves registered users.
  const allow=publicRuntime?null:new Set([...access.emails].map(x=>x.toLowerCase()));
  return resendMailer({apiKey:env.TCDC_RESEND_API_KEY,baseUrl:origin,fetchImpl,allow,log});
}
