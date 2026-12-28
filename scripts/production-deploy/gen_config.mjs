// Generates the reviewed RESTRICTED-PRODUCTION Wrangler config and the exact asset directory (count pinned in RELEASE.pin), and stages the VERIFIED prebuilt Worker bundle.
// Usage: TCDC_NAMESPACE=<32hex> TCDC_ACCESS_AUD=<aud> TCDC_ACCESS_ISSUER=https://<team>.cloudflareaccess.com ASSET_COUNT=<n> node gen_config.mjs <source-dir> <out-dir> <bundle.mjs>
// Reads tracked source only; writes no secret; contacts nothing. Omits `routes` on purpose: the custom domain is already attached and a deploy must not touch it.
// Refuses the staging database, any host other than tentaship.uk, and any runtime other than the two approved ones. restricted-production-v1 needs the Access audience/issuer;
// public-production-v1 (Owner-approved) needs only TCDC_NAMESPACE and never writes Access variables or pilot e-mail settings.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {configurePilotEmail} from '../pilot-email/config.mjs';
import {configureResendEmail} from '../resend-email/config.mjs';
const [src,out,bundle]=process.argv.slice(2);
const ns=process.env.TCDC_NAMESPACE||'',aud=process.env.TCDC_ACCESS_AUD||'',iss=process.env.TCDC_ACCESS_ISSUER||'';
const fail=m=>{console.error(m);process.exit(2)};
const c=JSON.parse(readFileSync(join(src,'cloudflare/production-deployment-contract.json'),'utf8')),STAGING_D1='124c227f-2cd6-4373-b02d-cc5f5eafe50e';
const mode=c.variables&&c.variables.TCDC_RUNTIME,isPublic=mode==='public-production-v1';
if(!src||!out||!bundle||!/^[a-f0-9]{32}$/.test(ns))fail('usage/format error: need dirs, bundle and TCDC_NAMESPACE (32 hex)');
if(mode!=='public-production-v1'&&mode!=='restricted-production-v1')fail('production contract runtime is not an approved production runtime');
if(!isPublic&&(!/^[A-Za-z0-9._-]{16,128}$/.test(aud)||!/^https:\/\/[a-z0-9-]{1,63}\.cloudflareaccess\.com$/.test(iss)))fail('restricted mode needs TCDC_ACCESS_AUD and TCDC_ACCESS_ISSUER (https://<team>.cloudflareaccess.com)');
if(isPublic&&process.env.TCDC_PILOT_EMAIL_ENABLED==='true')fail('pilot e-mail is restricted-mode only and is refused in the public runtime');
const w=c.worker,v=c.variables;
if(w.name!=='tentaship-commerce-production'||JSON.stringify(w.customDomains)!=='["tentaship.uk"]'||w.workers_dev||w.preview_urls)fail('production contract does not describe the approved Worker and domain');
if(c.bindings.DB.name!=='tentaship-commerce-db-production'||c.bindings.DB.id===STAGING_D1||c.bindings.MEDIA.name!=='tentaship-commerce-media-production')fail('production contract bindings are not the production resources');
if(v.TCDC_ENVIRONMENT!=='production'||v.TCDC_PUBLIC_HOST!=='tentaship.uk')fail('production contract variables are not the production runtime');
const m=/const allowed=new Set\(\[(.*?)\]\)/.exec(readFileSync(join(src,'cloudflare/worker.mjs'),'utf8'));
const allowed=[...m[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);
const want=Number(process.env.ASSET_COUNT||0);if(!want||allowed.length!==want||new Set(allowed).size!==allowed.length||allowed.some(f=>!/^[a-zA-Z0-9._-]+$/.test(f)))fail('expected '+want+' served assets, found '+allowed.length);
mkdirSync(join(out,'assets'),{recursive:true});mkdirSync(join(out,'worker'),{recursive:true});
for(const f of allowed)copyFileSync(join(src,'tcdc/static',f),join(out,'assets',f));
copyFileSync(bundle,join(out,'worker/index.mjs'));
const cfg={name:w.name,main:'./worker/index.mjs',no_bundle:true,compatibility_date:w.compatibilityDate,compatibility_flags:w.compatibilityFlags,
 workers_dev:false,preview_urls:false,
 d1_databases:[{binding:'DB',database_name:c.bindings.DB.name,database_id:c.bindings.DB.id}],
 r2_buckets:[{binding:'MEDIA',bucket_name:c.bindings.MEDIA.name}],
 assets:{binding:'ASSETS',directory:'./assets',run_worker_first:true},
 vars:{TCDC_ENVIRONMENT:v.TCDC_ENVIRONMENT,TCDC_RUNTIME:v.TCDC_RUNTIME,TCDC_EXPIRY_ENABLED:v.TCDC_EXPIRY_ENABLED,TCDC_PUBLIC_HOST:v.TCDC_PUBLIC_HOST,TCDC_NAMESPACE:ns,...(isPublic?{}:{TCDC_ACCESS_ISSUER:iss,TCDC_ACCESS_AUD:aud})},
 triggers:{crons:[]},observability:{enabled:false}};
try{if(!isPublic)configurePilotEmail(cfg,process.env,src);}catch{console.error('STOP: invalid pilot email configuration');process.exit(2);}
try{configureResendEmail(cfg,process.env);}catch{console.error('STOP: invalid resend email configuration');process.exit(2);}
writeFileSync(join(out,'wrangler.jsonc'),JSON.stringify(cfg,null,1)+'\n');
console.log(allowed.length+' assets; config written (no secrets, no routes)');
