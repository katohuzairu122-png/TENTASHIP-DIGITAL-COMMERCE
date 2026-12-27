// Shared offline generator. Explicit protected Environment inputs, never commit recipient identities.
import {parsePilotRecipients,PILOT_FROM} from '../../cloudflare/rehearsal/pilot-email-d1.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
export function configurePilotEmail(cfg,env,src){
 const enable=env.TCDC_PILOT_EMAIL_ENABLED??'';
 if(enable===''||enable==='false')return false;
 if(enable!=='true')throw Error('pilot email enable flag must be true, false or unset');
 const hosts={'restricted-staging-v1':'commerce-staging.tentaship.com','restricted-production-v1':'tentaship.uk'};
 const host=hosts[cfg.vars.TCDC_RUNTIME];
 if(!host||!existsSync(join(src,'cloudflare/rehearsal/pilot-email-d1.mjs')))throw Error('pilot email requires the restricted, reviewed pilot source');
 const recipients=parsePilotRecipients(env.TCDC_PILOT_EMAIL_RECIPIENTS);
 cfg.send_email=[{name:'EMAIL',allowed_destination_addresses:recipients,allowed_sender_addresses:[PILOT_FROM]}];
 Object.assign(cfg.vars,{TCDC_EMAIL_MODE:'cloudflare-pilot',TCDC_EMAIL_FROM:PILOT_FROM,TCDC_PUBLIC_ORIGIN:'https://'+host,TCDC_PILOT_EMAIL_RECIPIENTS:JSON.stringify(recipients)});
 return true;
}
