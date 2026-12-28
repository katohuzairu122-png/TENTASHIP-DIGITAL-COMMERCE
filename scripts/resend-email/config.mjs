// TCDC-EMAIL-01 shared offline generator for the Resend mode. Non-secret variables only: the API key is a Worker secret (TCDC_RESEND_API_KEY)
// that the Owner sets once per environment, with a DIFFERENT key for staging and production. It never passes through Git, workflow inputs or this file.
// Off unless TCDC_RESEND_EMAIL_ENABLED is exactly "true". Cannot be combined with the Cloudflare pilot mailer.
import {RESEND_FROM} from '../../cloudflare/rehearsal/resend-email-d1.mjs';
export const RESEND_SECRET='TCDC_RESEND_API_KEY';
export function configureResendEmail(cfg,env){
 const enable=env.TCDC_RESEND_EMAIL_ENABLED??'';
 if(enable===''||enable==='false')return false;
 if(enable!=='true')throw Error('resend enable flag must be true, false or unset');
 if((env.TCDC_PILOT_EMAIL_ENABLED??'')==='true')throw Error('resend and the Cloudflare pilot mailer cannot both be enabled');
 const origins={'restricted-staging-v1':'https://commerce-staging.tentaship.com','restricted-production-v1':'https://tentaship.uk','public-production-v1':'https://tentaship.uk'};
 const origin=origins[cfg.vars.TCDC_RUNTIME];
 if(!origin)throw Error('resend is not available for this runtime');
 if(cfg.send_email)throw Error('resend cannot share a configuration with the pilot send_email binding');
 Object.assign(cfg.vars,{TCDC_EMAIL_MODE:'resend',TCDC_EMAIL_FROM:RESEND_FROM,TCDC_PUBLIC_ORIGIN:origin});
 return true;
}
