// Generates the reviewed restricted-staging Wrangler config + the exact asset directory (count pinned in RELEASE.pin), and stages the VERIFIED prebuilt Worker bundle.
// Usage: TCDC_NAMESPACE=<32hex> TCDC_ACCESS_AUD=<aud> node gen_config.mjs <extracted-source-dir> <out-dir> <verified-bundle.mjs>
// Reads tracked source only; writes no secret; contacts nothing. The two live values come from the environment and are not committed.
// Deliberately omits `routes`: the custom domain is already attached and verified, so deploy must not re-register or touch it.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {configurePilotEmail} from '../pilot-email/config.mjs';
import {configureResendEmail} from '../resend-email/config.mjs';
import {configureNotifications} from '../notification-config/config.mjs';
const [src,out,bundle]=process.argv.slice(2);
const ns=process.env.TCDC_NAMESPACE||'',aud=process.env.TCDC_ACCESS_AUD||'';
if(!src||!out||!bundle||!/^[a-f0-9]{32}$/.test(ns)||!/^[A-Za-z0-9._-]{16,128}$/.test(aud)){console.error('usage/format error: need dirs, bundle, TCDC_NAMESPACE (32 hex), TCDC_ACCESS_AUD');process.exit(2)}
const c=JSON.parse(readFileSync(join(src,'cloudflare/staging-deployment-contract.json'),'utf8'));
const m=/const allowed=new Set\(\[(.*?)\]\)/.exec(readFileSync(join(src,'cloudflare/worker.mjs'),'utf8'));
const allowed=[...m[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);
const want=Number(process.env.ASSET_COUNT||0);if(!want||allowed.length!==want||new Set(allowed).size!==allowed.length||allowed.some(f=>!/^[a-zA-Z0-9._-]+$/.test(f))){console.error('expected '+want+' served assets, found '+allowed.length);process.exit(3)}
mkdirSync(join(out,'assets'),{recursive:true});mkdirSync(join(out,'worker'),{recursive:true});
for(const f of allowed)copyFileSync(join(src,'tcdc/static',f),join(out,'assets',f));
copyFileSync(bundle,join(out,'worker/index.mjs'));
const w=c.worker,v=c.variables;
const cfg={name:w.name,main:'./worker/index.mjs',no_bundle:true,compatibility_date:w.compatibilityDate,compatibility_flags:w.compatibilityFlags,
 workers_dev:false,preview_urls:false,
 d1_databases:[{binding:'DB',database_name:c.bindings.DB.name,database_id:c.bindings.DB.id}],
 r2_buckets:[{binding:'MEDIA',bucket_name:c.bindings.MEDIA.name}],
 assets:{binding:'ASSETS',directory:'./assets',run_worker_first:true},
 vars:{TCDC_ENVIRONMENT:v.TCDC_ENVIRONMENT,TCDC_RUNTIME:v.TCDC_RUNTIME,TCDC_EXPIRY_ENABLED:v.TCDC_EXPIRY_ENABLED,TCDC_STAGING_HOST:v.TCDC_STAGING_HOST,TCDC_ACCESS_ISSUER:v.TCDC_ACCESS_ISSUER,TCDC_NAMESPACE:ns,TCDC_ACCESS_AUD:aud},
 triggers:{crons:[]},observability:{enabled:false}};
try{configurePilotEmail(cfg,process.env,src);}catch{console.error('STOP: invalid pilot email configuration');process.exit(2);}
try{configureResendEmail(cfg,process.env);}catch{console.error('STOP: invalid resend email configuration');process.exit(2);}
try{configureNotifications(cfg,process.env);}catch(e){console.error('STOP: invalid notification configuration: '+e.message);process.exit(2);}
writeFileSync(join(out,'wrangler.jsonc'),JSON.stringify(cfg,null,1)+'\n');
console.log(allowed.length+' assets; config written (no secrets, no routes)');
