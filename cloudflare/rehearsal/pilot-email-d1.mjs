// Restricted pilot only. Explicit destination allowlist, independent of Cloudflare plan.
// The Access allowlist is an additional constraint; mail never grants application authority.
import {cloudflareMailer} from './email-d1.mjs';
export const PILOT_FROM='support@tentaship.uk';
const EMAIL=/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
export function parsePilotRecipients(raw){
 let list;
 try{if(typeof raw!=='string'||raw.length>8192)throw Error();list=JSON.parse(raw);}catch{throw Error('pilot_email_recipients_invalid');}
 if(!Array.isArray(list)||list.length<1||list.length>20||!list.every(x=>typeof x==='string'&&x.length<=254&&EMAIL.test(x))||new Set(list).size!==list.length)throw Error('pilot_email_recipients_invalid');
 return list;
}
export function pilotMailer(env,access){
 const mode=env.TCDC_EMAIL_MODE??'';
 if(mode===''||mode==='disabled')return undefined;
 // No legacy unrestricted provider mode, no public runtime, no cross-host recovery links.
 if(mode!=='cloudflare-pilot'||!access||!['restricted-staging-v1','restricted-production-v1'].includes(env.TCDC_RUNTIME))throw Error('pilot_email_misconfigured');
 if(env.TCDC_PUBLIC_ORIGIN!=='https://'+access.host||env.TCDC_EMAIL_FROM!==PILOT_FROM)throw Error('pilot_email_misconfigured');
 const list=parsePilotRecipients(env.TCDC_PILOT_EMAIL_RECIPIENTS);
 if(!(access.emails instanceof Set)||list.some(x=>!access.emails.has(x)))throw Error('pilot_email_misconfigured');
 const approved=new Set(list),provider=cloudflareMailer(env.EMAIL,{from:PILOT_FROM,baseUrl:env.TCDC_PUBLIC_ORIGIN});
 return {mode:'provider',async send(message){
  // No email to a non-pilot address, even if the Cloudflare account later upgrades.
  // Do not return different API status to the requester; recovery code suppresses send failures.
  if(typeof message?.to!=='string'||!approved.has(message.to.toLowerCase()))return {delivered:false};
  return provider.send({...message,to:message.to.toLowerCase()});
 }};
}
