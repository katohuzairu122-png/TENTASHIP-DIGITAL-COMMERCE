// Read-only, independently scoped Cloudflare token; no email, address creation, billing action, or PII in output.
import {parsePilotRecipients} from '../../cloudflare/rehearsal/pilot-email-d1.mjs';
import {pathToFileURL} from 'node:url';
const ACCOUNT='b0ca727d821092e2e14720223ac07edb';
export async function verifyDestinations(env,fetcher=fetch){
 const flag=env.TCDC_PILOT_EMAIL_ENABLED??'';
 if(flag===''||flag==='false')return 0;
 if(flag!=='true')throw Error('pilot_email_verification_failed');
 const expected=new Set(parsePilotRecipients(env.TCDC_PILOT_EMAIL_RECIPIENTS));
 const token=env.TCDC_PILOT_EMAIL_READ_TOKEN;
 if(typeof token!=='string'||!token.trim())throw Error('pilot_email_verification_token_required');
 const auth={headers:{Authorization:'Bearer '+token.trim(),Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)};
 const limits=await fetcher('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/email/sending/limits',auth);
 if(!limits.ok)throw Error('pilot_email_limits_read_failed');
 const policy=await limits.json();
 if(policy.success!==true||policy.result?.recipient_mode!=='verified_only')throw Error('pilot_email_not_verified_only');
 const matched=new Set();
 for(let page=1;page<=100;page++){
  const url='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/email/routing/addresses?verified=true&per_page=50&page='+page;
  const res=await fetcher(url,{headers:{Authorization:'Bearer '+token.trim(),Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error('pilot_email_destination_read_failed');
  const body=await res.json();
  if(body.success!==true||!Array.isArray(body.result))throw Error('pilot_email_destination_read_failed');
  for(const d of body.result)if(typeof d.email==='string'&&typeof d.verified==='string'&&Number.isFinite(Date.parse(d.verified))&&expected.has(d.email.toLowerCase()))matched.add(d.email.toLowerCase());
  if(matched.size===expected.size)return matched.size;
  const pages=body.result_info?.total_pages;
  if(Number.isInteger(pages)?page>=pages:body.result.length<50)break;
 }
 throw Error('pilot_email_unverified_destination');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const n=await verifyDestinations(process.env);console.log(n?'Pilot email: verified '+n+' destinations (identities omitted)':'Pilot email disabled');}
 catch{console.error('STOP: pilot email destination verification failed; check protected settings and individually verified addresses');process.exitCode=1;}
}
