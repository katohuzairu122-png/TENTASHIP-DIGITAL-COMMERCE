// TCDC-CUSTOMER-ORDER-R02K: real channel adapters behind the provider-independent notification interface (notifications-d1.mjs).
// Interface: adapter = {channel, mode:'provider', name, async send({to,kind,subject,text,id}) -> {outcome}} with outcome in
//   accepted | transient_failure | permanent_failure | channel_disabled.
// ALL THREE ARE OFF BY DEFAULT. `notifierFromEnv` enables a channel only when its explicit flag AND its credentials are present; any inconsistency leaves the
// channel disabled (never throws into request handling). No credential is stored in source, logged or returned; only the HTTP status is used.
//   email: reuses the existing Resend mailer (TCDC-EMAIL-01). Text only, fixed endpoint and sender, closed `order_update` purpose.
//   sms:   Twilio-compatible REST adapter. Fixed https host (api.twilio.com) from the environment; a compatible host can only be injected in code.
//          Activation costs money per message: needs the Owner's separate authorisation (TCDC_SMS_ENABLED=true plus secrets).
//   push:  standards-based Web Push (RFC 8030) with VAPID (RFC 8292). Payload-less "tickle": the service worker shows a fixed generic notice, so no order
//          data, name or key ever crosses the push service. Endpoints are restricted to known push-service hosts (no SSRF).
import {disabledAdapter,CHANNELS,pushEndpointAllowed} from './notifications-d1.mjs';
export {pushEndpointAllowed};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const b64u=b=>Buffer.from(b).toString('base64url');
const fromB64u=s=>new Uint8Array(Buffer.from(s,'base64url'));
// ---- email (Resend) ------------------------------------------------------------------------------------------------------------------------------------
const EMAIL_TRANSIENT=new Set(['provider_rate_limited','provider_unreachable','provider_unavailable','provider_paused','idempotency_conflict']);
export function emailAdapter(mailer){
  if(!mailer||mailer.mode!=='provider'||mailer.provider!=='resend'||typeof mailer.send!=='function')return disabledAdapter('email');
  return {channel:'email',mode:'provider',name:'resend',async send(m){
    // `token` only seeds the provider idempotency key so a retry of the same outbox row is never delivered twice.
    let r;try{r=await mailer.send({to:m.to,purpose:'order_update',subject:m.subject,text:m.text,token:String(m.id??m.kind)});}catch{return {outcome:'transient_failure'};}
    if(r?.delivered)return {outcome:'accepted'};
    return {outcome:EMAIL_TRANSIENT.has(r?.reason)?'transient_failure':'permanent_failure'};
  }};
}
// ---- SMS (Twilio-compatible) ---------------------------------------------------------------------------------------------------------------------------
const SID=/^AC[a-f0-9]{32}$/,E164=/^\+[1-9]\d{7,14}$/;
export const SMS_HOST='https://api.twilio.com';
export function twilioSmsAdapter({accountSid,authToken,from,fetchImpl=globalThis.fetch,baseUrl=SMS_HOST,timeoutMs=4000}={}){
  if(typeof accountSid!=='string'||!SID.test(accountSid)||typeof authToken!=='string'||authToken.length<16||authToken.length>128||typeof from!=='string'||!E164.test(from)||typeof fetchImpl!=='function'||!/^https:\/\/[a-z0-9.-]+$/.test(baseUrl))throw Error('sms_misconfigured');
  const auth='Basic '+Buffer.from(accountSid+':'+authToken).toString('base64');
  return {channel:'sms',mode:'provider',name:'provider',async send(m){
    if(!E164.test(m?.to??'')||typeof m.text!=='string'||!m.text||m.text.length>320)return {outcome:'permanent_failure'};
    const ac=new AbortController(),t=setTimeout(()=>ac.abort(),timeoutMs);
    try{
      const res=await fetchImpl(baseUrl+'/2010-04-01/Accounts/'+accountSid+'/Messages.json',{method:'POST',redirect:'manual',signal:ac.signal,headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded','User-Agent':'tentaship-commerce/1'},body:new URLSearchParams({To:m.to,From:from,Body:m.text}).toString()});
      try{await res.arrayBuffer();}catch{/* body is never read into logs */}
      if(res.status===200||res.status===201)return {outcome:'accepted'};
      if(res.status===429||res.status>=500)return {outcome:'transient_failure'};
      return {outcome:'permanent_failure'};
    }catch{return {outcome:'transient_failure'};}finally{clearTimeout(t);}
  }};
}
// ---- Web Push (VAPID, payload-less) --------------------------------------------------------------------------------------------------------------------
export async function vapidJwt({privateJwk,subject,audience,now=()=>Math.floor(Date.now()/1000)}){
  const key=await crypto.subtle.importKey('jwk',privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const head=b64u(JSON.stringify({typ:'JWT',alg:'ES256'})),body=b64u(JSON.stringify({aud:audience,exp:now()+12*3600,sub:subject}));
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(head+'.'+body));
  return head+'.'+body+'.'+b64u(sig);
}
export function webPushAdapter({publicKey,privateJwk,subject,fetchImpl=globalThis.fetch,timeoutMs=4000}={}){
  if(typeof publicKey!=='string'||!/^[A-Za-z0-9_-]{87}$/.test(publicKey)||fromB64u(publicKey)[0]!==4||!privateJwk||privateJwk.kty!=='EC'||privateJwk.crv!=='P-256'||typeof privateJwk.d!=='string'||typeof subject!=='string'||!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[a-z0-9.-]+)$/i.test(subject)||typeof fetchImpl!=='function')throw Error('push_misconfigured');
  const jwk={kty:'EC',crv:'P-256',x:privateJwk.x,y:privateJwk.y,d:privateJwk.d};
  return {channel:'push',mode:'provider',name:'provider',publicKey,async send(m){
    if(!pushEndpointAllowed(m?.to))return {outcome:'permanent_failure'};
    const ac=new AbortController(),t=setTimeout(()=>ac.abort(),timeoutMs);
    try{
      const jwt=await vapidJwt({privateJwk:jwk,subject,audience:new URL(m.to).origin});
      const res=await fetchImpl(m.to,{method:'POST',redirect:'manual',signal:ac.signal,headers:{Authorization:'vapid t='+jwt+', k='+publicKey,TTL:'3600',Urgency:'normal','Content-Length':'0'}});
      try{await res.arrayBuffer();}catch{/* ignore */}
      if(res.status===201||res.status===202||res.status===200)return {outcome:'accepted'};
      if(res.status===429||res.status>=500)return {outcome:'transient_failure'};
      return {outcome:'permanent_failure'};   // 404/410 = subscription gone; 400/401/403 = our credentials or request are wrong: retrying cannot help
    }catch{return {outcome:'transient_failure'};}finally{clearTimeout(t);}
  }};
}
// ---- environment wiring --------------------------------------------------------------------------------------------------------------------------------
// Each channel needs its own explicit switch. Staging and production never enable SMS or push by default; a missing or malformed value disables only that channel.
export function notifierFromEnv(env,{mailer=null,fetchImpl=globalThis.fetch}={}){
  const n=Object.fromEntries(CHANNELS.map(c=>[c,disabledAdapter(c)]));
  if(env.TCDC_EMAIL_NOTIFICATIONS_ENABLED==='true'){try{const a=emailAdapter(mailer);if(a.mode==='provider')n.email=a;}catch{/* stays disabled */}}
  if(env.TCDC_SMS_ENABLED==='true'){try{n.sms=twilioSmsAdapter({accountSid:env.TCDC_SMS_ACCOUNT_SID,authToken:env.TCDC_SMS_AUTH_TOKEN,from:env.TCDC_SMS_FROM,fetchImpl});}catch{/* stays disabled */}}
  if(env.TCDC_PUSH_ENABLED==='true'){try{n.push=webPushAdapter({publicKey:env.TCDC_VAPID_PUBLIC_KEY,privateJwk:JSON.parse(env.TCDC_VAPID_PRIVATE_JWK),subject:env.TCDC_VAPID_SUBJECT,fetchImpl});}catch{/* stays disabled */}}
  return n;
}
