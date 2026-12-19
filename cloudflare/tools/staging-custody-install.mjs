// Explicit owner-workstation one-time staging-only replacement. No credential
// extraction, direct database writes, additional secret, or production target.
import {timingSafeEqual} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readEscrow,recoverCustody,fingerprint,hidden} from './staging-custody.mjs';
const account='/accounts/b0ca727d821092e2e14720223ac07edb';
const worker='tentaship-commerce-staging',base=account+'/workers/scripts/'+worker;
const host='commerce-staging.tentaship.com',dbId='124c227f-2cd6-4373-b02d-cc5f5eafe50e',r2='tentaship-commerce-media-staging';
const appId='6e675103-7ffd-41db-a607-7059c07f9687',policyId='41924e07-6331-4142-9827-7cd135f1d743',appPath=account+'/access/apps/'+appId;
const priorVersion='08269755-4969-4ce2-9c1f-f35876472424',priorDeployment='3bb0be93-0e9a-4d0c-bc70-2ce8400e233d';
const oldEtag='c8373849501007c08a9a82565d54baaf14a5688f92fb2468d0db6e55d257b79e';
const custody='TCDC_MFA_CUSTODY',secretNames=[custody,'TCDC_STAGING_ACCESS_EMAILS'];
const expectedBindings={ASSETS:'assets',DB:'d1',MEDIA:'r2_bucket',TCDC_ACCESS_AUD:'plain_text',TCDC_ACCESS_ISSUER:'plain_text',TCDC_ENVIRONMENT:'plain_text',TCDC_EXPIRY_ENABLED:'plain_text',TCDC_MFA_CUSTODY:'secret_text',TCDC_NAMESPACE:'plain_text',TCDC_RUNTIME:'plain_text',TCDC_STAGING_ACCESS_EMAILS:'secret_text',TCDC_STAGING_HOST:'plain_text'};
const counts=['institutional_accounts','institutional_mfa_factors','institutional_sessions','institutional_identity_events','institutional_auth_events','commerce_orders','pcom_checkout_orders','commercial_requests','inventory_reservations','catalogue_versions','reservation_conversions','order_allocation_receipts'];
const queryPath=account+'/d1/database/'+dbId+'/query';
const countSQL='SELECT '+[...counts.map(t=>'(SELECT COUNT(*) FROM '+t+') AS '+t),"(SELECT COUNT(*) FROM system_metadata WHERE key='institutional_authority_mode') AS mode","(SELECT COUNT(*) FROM pcom_profiles WHERE publication<>0 OR orders<>0 OR requests<>0) AS enabled_profiles","(SELECT COUNT(*) FROM schema_migrations) AS migrations"].join(',');
const expect=(ok,code='staging_preflight_failed')=>{if(!ok)throw Error(code);};
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const canonical=x=>JSON.stringify(sortValue(x));
function sortValue(x){if(Array.isArray(x))return x.map(sortValue);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,sortValue(x[k])]));return x;}
function normalizeBindings(rows){return [...rows].sort((a,b)=>a.name.localeCompare(b.name));}
function assertVersion(v){
 const res=v?.resources,b=res?.bindings,rt=res?.script_runtime;
 expect(uuid(v?.id)&&Number.isInteger(v?.number)&&res?.script?.etag===oldEtag&&Array.isArray(b)&&b.length===12);
 const names=Object.fromEntries(b.map(x=>[x.name,x.type]));expect(canonical(names)===canonical(expectedBindings));
 const get=name=>b.find(x=>x.name===name);
 expect(get('DB').database_id===dbId&&get('MEDIA').bucket_name===r2&&get('TCDC_ENVIRONMENT').text==='staging'&&get('TCDC_RUNTIME').text==='restricted-staging-v1'&&get('TCDC_EXPIRY_ENABLED').text==='0'&&get('TCDC_STAGING_HOST').text===host);
 expect(rt?.assets?.html_handling==='none'&&rt.assets.raw_run_worker_first===true&&rt.assets.serve_directly===false&&rt.assets.base_path==='/'&&rt.compatibility_date==='2025-04-01'&&canonical(rt.compatibility_flags)===canonical(['nodejs_compat'])&&rt.usage_model==='standard');
}
function active(deployments){
 const d=deployments?.deployments?.[0],v=d?.versions;
 expect(uuid(d?.id)&&Array.isArray(v)&&v.length===1&&v[0].percentage===100&&uuid(v[0].version_id));return {id:d.id,version:v[0].version_id};
}
async function stagingState(api,email){
 const [deploys,versions,sub,schedules,application,policies,domains,secrets,db,fk]=await Promise.all([
  api('GET',base+'/deployments'),api('GET',base+'/versions'),api('GET',base+'/subdomain'),api('GET',base+'/schedules'),
  api('GET',appPath),api('GET',appPath+'/policies'),api('GET',account+'/workers/domains?service='+worker),
  api('GET',base+'/secrets'),api('POST',queryPath,{sql:countSQL,params:[]}),api('POST',queryPath,{sql:'PRAGMA foreign_key_check',params:[]})]);
 const current=active(deploys),latest=versions?.items?.[0];
 expect(uuid(latest?.id)&&Number.isInteger(latest?.number));
 expect(sub?.enabled===false&&sub?.previews_enabled===false&&Array.isArray(schedules?.schedules)&&schedules.schedules.length===0);
 expect(application?.type==='self_hosted'&&application.domain===host&&application.session_duration==='1h'&&Array.isArray(policies)&&policies.length===1);
 const policy=policies[0];expect(policy.id===policyId&&policy.decision==='allow'&&Array.isArray(policy.include)&&policy.include.length===1&&Object.keys(policy.include[0]).length===1&&policy.include[0].email?.email?.toLowerCase()===email&&Array.isArray(policy.exclude)&&policy.exclude.length===0&&Array.isArray(policy.require)&&policy.require.length===0);
 expect(Array.isArray(domains)&&domains.length===1&&domains[0].hostname===host&&domains[0].service===worker);
 expect(Array.isArray(secrets)&&secrets.length===2&&secrets.every(s=>s.type==='secret_text')&&canonical(secrets.map(s=>s.name).sort())===canonical([...secretNames].sort()));
 const row=db?.[0]?.results?.[0];expect(row&&db[0].success===true&&counts.every(k=>row[k]===0)&&row.mode===0&&row.enabled_profiles===0&&row.migrations===33&&fk?.[0]?.success===true&&Array.isArray(fk[0].results)&&fk[0].results.length===0,'staging_database_not_empty_or_integrity_failed');
 const v=await api('GET',base+'/versions/'+current.version);assertVersion(v);expect(v.id===current.version);
 return {current,latest,version:v,bindings:normalizeBindings(v.resources.bindings),runtime:v.resources.script_runtime,policy,application:{type:application.type,domain:application.domain,session_duration:application.session_duration},domains,sub,schedules};
}
export async function installCustody(api,key,email,expectedFingerprint){
 expect(Buffer.isBuffer(key)&&key.length===32&&fingerprint(key)===expectedFingerprint&&typeof email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'recovered_key_or_tester_invalid');
 const before=await stagingState(api,email);
 expect(before.current.id===priorDeployment&&before.current.version===priorVersion&&before.latest.id===priorVersion,'staging_version_changed');
 // Do not retry this mutation. A timeout may mean Cloudflare already applied it.
 try{
  await api('PUT',base+'/secrets',{name:custody,type:'secret_text',text:key.toString('hex')});
  const after=await stagingState(api,email);
  const candidate=after.latest;
  expect(candidate.id!==priorVersion&&candidate.number===before.latest.number+1);
  // Verify a newly created version even if the API left it off traffic.
  const next=await api('GET',base+'/versions/'+candidate.id);assertVersion(next);
  expect(next.id===candidate.id&&canonical(normalizeBindings(next.resources.bindings))===canonical(before.bindings)&&canonical(next.resources.script_runtime)===canonical(before.runtime));
  expect(canonical(after.policy)===canonical(before.policy)&&canonical(after.application)===canonical(before.application)&&canonical(after.domains)===canonical(before.domains)&&canonical(after.sub)===canonical(before.sub)&&canonical(after.schedules)===canonical(before.schedules));
  if(after.current.version===priorVersion&&after.current.id===priorDeployment)return {status:'UPLOADED_NOT_ACTIVE',fingerprint:expectedFingerprint,version:candidate.id,deployment:after.current.id};
  expect(after.current.version===candidate.id&&after.current.id!==priorDeployment&&canonical(after.bindings)===canonical(before.bindings)&&canonical(after.runtime)===canonical(before.runtime));
  return {status:'REPLACEMENT_ACTIVE',fingerprint:expectedFingerprint,version:candidate.id,deployment:after.current.id};
 }catch{throw Error('installation_outcome_uncertain_do_not_retry');}
}
function liveApi(token){
 const auth='Bearer '+token.toString('ascii');
 return async(method,path,body)=>{
  // Fixed HTTPS API origin, no redirects. Errors never include request or response bodies.
  const url=new URL('https://api.cloudflare.com/client/v4'+path);
  expect(url.origin==='https://api.cloudflare.com'&&url.pathname.startsWith('/client/v4'+account+'/'));
  const opts={method,headers:{Authorization:auth,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(30000)};
  if(body!==undefined)opts.body=JSON.stringify(body);
  const response=await fetch(url,opts);if(!response.ok)throw Error('cloudflare_api_request_failed');
  const data=await response.json();if(data.success!==true)throw Error('cloudflare_api_request_failed');return data.result;
 };
}
async function main(){
 const [primary,recovery,id,attest,...extra]=process.argv.slice(2);
 expect(primary&&recovery&&/^[a-f0-9]{32}$/.test(id??'')&&attest==='--attest-independent-recovery'&&!extra.length,'usage_install_primary_recovery_fingerprint_attestation');
 // The operator attests the second file is independently stored; a distinct file
 // alone cannot prove independence. Refuse both the same path and hard links.
 const aa=await fs.realpath(primary),bb=await fs.realpath(recovery),sa=await fs.stat(aa),sb=await fs.stat(bb);
 expect(aa!==bb&&(sa.ino!==sb.ino||sa.dev!==sb.dev),'independent_copy_required');
 const a=await readEscrow(primary),b=await readEscrow(recovery);let p,key,copy,emailBytes,token;
 try{
  p=await hidden('Escrow passphrase: ');key=recoverCustody(a,p);copy=recoverCustody(b,p);
  expect(fingerprint(key)===id&&timingSafeEqual(key,copy),'independent_recovery_mismatch');
  emailBytes=await hidden('Exact approved staging Access tester email: ');
  const email=emailBytes.toString('ascii').trim().toLowerCase();
  token=await hidden('Scoped Cloudflare API token (local terminal only): ');expect(token.length>=20&&token.length<=128&&/^[A-Za-z0-9_-]+$/.test(token.toString('ascii')),'invalid_api_token_format');
  const result=await installCustody(liveApi(token),key,email,id);
  console.log(JSON.stringify(result)); // only nonsecret identifiers and disposition
  if(result.status!=='REPLACEMENT_ACTIVE')process.exitCode=2;
 }finally{p?.fill(0);key?.fill(0);copy?.fill(0);emailBytes?.fill(0);token?.fill(0);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{
 const safe=new Set(['staging_preflight_failed','staging_version_changed','staging_database_not_empty_or_integrity_failed','recovered_key_or_tester_invalid','cloudflare_api_request_failed','installation_outcome_uncertain_do_not_retry','usage_install_primary_recovery_fingerprint_attestation','independent_copy_required','independent_recovery_mismatch','invalid_api_token_format','custody_escrow_invalid','interactive_private_terminal_required','cancelled']);
 console.error(safe.has(e.message)?e.message:'custody_installation_stopped');process.exitCode=1;
});
