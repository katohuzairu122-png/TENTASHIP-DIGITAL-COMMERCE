// Exits 0 only when the complete, explicit release-gate set is passed with evidence.
// The required keys deliberately live here as an independent allowlist: removing or
// substituting a row in GATES.json must never lower the number of mandatory gates.
import {readFileSync} from 'node:fs';
const REQUIRED=Object.freeze([
  'ci_green_on_pinned_commit',
  'owner_release_approval_recorded',
  'staging_migrations_0047_0049_applied_and_accepted',
  'production_backup_verified',
  'credential_rotation_completed',
  'public_or_restricted_runtime_security_verified',
  'real_device_and_accessibility_acceptance',
  'legal_and_privacy_text_approved',
  'support_email_configured',
  'cloudflare_free_tier_usage_reviewed'
]);
const file=process.argv[2]||new URL('./GATES.json',import.meta.url).pathname;
const stop=message=>{console.error('STOP: production deployment is disabled; '+message);process.exit(1);};
let g;
try { g=JSON.parse(readFileSync(file,'utf8')).gates; }
catch { stop('release gate register is unreadable or malformed'); }
if(!g||typeof g!=='object'||Array.isArray(g))stop('release gate register must be an object');
const missing=REQUIRED.filter(k=>!Object.hasOwn(g,k));
const unexpected=Object.keys(g).filter(k=>!REQUIRED.includes(k));
if(missing.length||unexpected.length)stop('release gate register does not match the mandatory set ('+
  missing.length+' missing: '+missing.join(', ')+'; '+unexpected.length+' unexpected gate(s))');
const open=REQUIRED.filter(k=>{
  const v=g[k];
  return !v||typeof v!=='object'||Array.isArray(v)||v.status!=='passed'||
    typeof v.evidence!=='string'||v.evidence.trim().length<8;
});
if(open.length)stop(open.length+' mandatory gate(s) not passed: '+open.join(', '));
console.log('all '+REQUIRED.length+' release gates passed');
