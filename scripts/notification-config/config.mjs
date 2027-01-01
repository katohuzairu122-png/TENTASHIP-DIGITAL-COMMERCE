// TCDC-CUSTOMER-ORDER-R02 offline generator for order-notification channels. Non-secret variables only.
// Off unless a flag is exactly "true". The VAPID private key is a Worker secret (TCDC_VAPID_PRIVATE_JWK) the Owner sets once per environment; it never
// passes through Git, workflow inputs or this file. SMS has no approved provider or spend limit: enabling it is refused here.
export const PUSH_SECRET='TCDC_VAPID_PRIVATE_JWK';
const ORIGINS={'restricted-staging-v1':'https://commerce-staging.tentaship.com'};
const b64u=/^[A-Za-z0-9_-]{87}$/;   // uncompressed P-256 public key: 65 bytes
const flag=(env,k)=>{const v=env[k]??'';if(v===''||v==='false')return false;if(v!=='true')throw Error(k+' must be true, false or unset');return true;};
export function configureNotifications(cfg,env){
 if(flag(env,'TCDC_SMS_ENABLED'))throw Error('SMS is not authorized: no provider or spend limit is approved');
 const out={email:false,push:false};
 if(flag(env,'TCDC_EMAIL_NOTIFICATIONS_ENABLED')){
  if(cfg.vars.TCDC_EMAIL_MODE!=='resend')throw Error('email notifications need the Resend mailer to be enabled first');
  cfg.vars.TCDC_EMAIL_NOTIFICATIONS_ENABLED='true';out.email=true;
 }
 if(flag(env,'TCDC_PUSH_ENABLED')){
  const origin=ORIGINS[cfg.vars.TCDC_RUNTIME];
  if(!origin)throw Error('push is not available for this runtime');
  if(!b64u.test(env.TCDC_VAPID_PUBLIC_KEY??''))throw Error('TCDC_VAPID_PUBLIC_KEY must be a base64url P-256 public key');
  Object.assign(cfg.vars,{TCDC_PUSH_ENABLED:'true',TCDC_VAPID_PUBLIC_KEY:env.TCDC_VAPID_PUBLIC_KEY,TCDC_VAPID_SUBJECT:origin});out.push=true;
 }
 return out;
}
