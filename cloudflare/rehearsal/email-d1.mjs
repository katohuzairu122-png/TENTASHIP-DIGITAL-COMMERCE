// Email delivery abstraction (NEW-TDC-04). Three adapters, one interface: send({to,purpose,token,expires_at}).
// - disabledMailer: default. Nothing leaves the process; recovery stays unavailable until the Owner authorizes a provider.
// - syntheticMailer: development/test. Keeps messages in process memory only; never persisted, never logged.
// - cloudflareMailer: Cloudflare Email Service binding (env.EMAIL). Constructed only when explicitly configured.
//   NOT ACTIVATED: no send_email binding exists in the committed Worker configuration and this adapter has not been
//   exercised against the live service. Activation requires domain onboarding, a binding and Owner authorization.
// Links carry the secret in the URL fragment so it is never sent to the server in a request line or recorded in access logs.
const PURPOSES={verify_email:{fragment:'verify',subject:'Confirm your Tentaship Commerce email address',lead:'Confirm this email address for your merchant account.'},reset_password:{fragment:'recover',subject:'Reset your Tentaship Commerce password',lead:'Use this link to choose a new password. If you did not request it, ignore this message; your password is unchanged.'}};
// Security notices carry no secret and no link to act on: they only tell the account holder what happened.
const NOTICES={
  password_changed:{subject:'Your Tentaship Commerce password was changed',lead:'The password for your Tentaship Commerce account was just changed. All signed-in sessions were ended.'},
  password_reset_done:{subject:'Your Tentaship Commerce password was reset',lead:'The password for your Tentaship Commerce account was just reset using an email link. All signed-in sessions were ended.'},
  mfa_disabled:{subject:'Two-step verification was turned off on your Tentaship Commerce account',lead:'Two-step verification was just turned off for your Tentaship Commerce account. All signed-in sessions were ended.'},
  recovery_codes_regenerated:{subject:'New recovery codes were created for your Tentaship Commerce account',lead:'New recovery codes were just created for your Tentaship Commerce account. Your previous recovery codes no longer work.'}
};
export const NOTICE_PURPOSES=Object.freeze(Object.keys(NOTICES));
export function recoveryLink(base,purpose,token){
  const meta=PURPOSES[purpose];
  if(!meta||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||typeof base!=='string'||!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(base))throw Error('invalid_mail_message');
  return base+'/merchant/personal#'+meta.fragment+'='+token;
}
export function composeMessage(base,{to,purpose,token,expires_at,subject,text:body}){
  // R02K: customer order updates. Closed, secret-free text produced by the notification templates; no link, no tracking key, no HTML.
  if(purpose==='order_update'){
    if(typeof subject!=='string'||typeof body!=='string'||!subject||!body||subject.length>120||body.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(subject+body)||/https?:\/\//i.test(subject+body))throw Error('invalid_mail_message');
    return {to,subject,text:body};
  }
  if(NOTICES[purpose]){
    if(typeof base!=='string'||!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(base))throw Error('invalid_mail_message');
    const n=NOTICES[purpose];
    return {to,subject:n.subject,text:n.lead+'\n\nIf this was you, no action is needed.\n\nIf it was not you, reset your password now at '+base+'/merchant/personal and contact support. Tentaship will never ask you for your password, a verification code or a recovery code by email.\n',link:null};
  }
  const link=recoveryLink(base,purpose,token),meta=PURPOSES[purpose];
  const minutes=Math.max(1,Math.round((expires_at-Math.floor(Date.now()/1000))/60));
  const text=meta.lead+'\n\n'+link+'\n\nThis link works once and expires in about '+minutes+' minutes.\n';
  return {to,subject:meta.subject,text,link};
}
export const disabledMailer={mode:'disabled',async send(){return {delivered:false};}};
// Public commerce must always verify accounts. A configured Resend runtime also must
// retain the gate if credentials/configuration fail. No email is sent by this fallback;
// local/synthetic mailers remain unchanged. This cannot grant verified status.
export function enforceRuntimeEmailVerification(mailer,{publicProduction=false,configuredResend=false}={}){
  if((publicProduction||configuredResend)&&!(mailer?.mode==='provider'&&mailer.provider==='resend'))return {...disabledMailer,requireVerification:true};
  return mailer??disabledMailer;
}
export function syntheticMailer(base='https://tcdc.invalid',{requireVerification=false}={}){
  const outbox=[];
  return {mode:'synthetic',outbox,requireVerification,async send(m){const msg=composeMessage(base,m);outbox.push({to:msg.to,purpose:m.purpose,subject:msg.subject,link:msg.link,token:m.token});return {delivered:true};}};
}
export function cloudflareMailer(binding,{from,baseUrl}){
  if(typeof binding?.send!=='function'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from??''))throw Error('mailer_misconfigured');
  recoveryLink(baseUrl,'verify_email','A'.repeat(43));
  return {mode:'provider',async send(m){const msg=composeMessage(baseUrl,m);await binding.send({to:msg.to,from,subject:msg.subject,text:msg.text});return {delivered:true};}};
}
