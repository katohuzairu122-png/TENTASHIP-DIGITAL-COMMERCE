// CI prerequisite gate for the staging deploy workflow (fail closed). Pure function + tiny CLI; no network.
//   node ci_gate.mjs <check-runs.json> <workflow-runs.json> <sha> [role]      exit 0 = green, 2 = only PENDING (nothing failed or missing; safe to wait), 1 = failed/missing/unusable evidence
// check-runs.json   = GET /commits/{sha}/check-runs   (total_count, check_runs[{name,status,conclusion,details_url}])
// workflow-runs.json = GET /actions/runs?head_sha={sha} (workflow_runs[{id,path}])
// Excluded from the evaluation: ONLY check runs that belong to a run of the staging-deploy workflow itself (matched by workflow path and by the
// run id inside details_url). Without this the workflow waits for its own unfinished "authorize" job and can never pass.
import {readFileSync} from 'node:fs';
export const SELF_WORKFLOW='.github/workflows/staging-deploy.yml';
// The manual deploy workflows never block each other or themselves (the production workflow reuses this gate).
const DEPLOY_WORKFLOWS=new Set([SELF_WORKFLOW,'.github/workflows/production-deploy.yml']);
// Checks that CI always produces on a code commit (path-filtered extras such as the PostgreSQL and Windows jobs are still evaluated when present).
export const REQUIRED=['Local acceptance (Python 3.13)','Local acceptance (Python 3.11)','browser','escrow (ubuntu-latest)','escrow (windows-latest)','atomic-probe','d1-runtime','runtime','container','release-package'];
const GREEN=['success','skipped','neutral'];
export function evaluate(checks,runs,sha){
  const fail=(m,category='FAILED')=>({ok:false,category,message:m});
  if(!checks||!Array.isArray(checks.check_runs)||typeof checks.total_count!=='number')return fail('check-runs response is malformed');
  if(checks.total_count!==checks.check_runs.length)return fail('check-runs are paginated or truncated ('+checks.check_runs.length+' of '+checks.total_count+'); refusing');
  if(!runs||!Array.isArray(runs.workflow_runs))return fail('workflow-runs response is malformed; cannot identify this workflow\'s own checks');
  const own=new Set(runs.workflow_runs.filter(r=>r&&DEPLOY_WORKFLOWS.has(r.path)).map(r=>String(r.id)));
  const ownOf=c=>{const m=/\/actions\/runs\/(\d+)\//.exec(String(c.details_url||''));return !!m&&own.has(m[1]);};
  const notOwn=checks.check_runs.filter(c=>!ownOf(c)),excluded=checks.check_runs.length-notOwn.length;
  // A re-run or re-dispatch of the same workflow job creates a NEWER check run with the same name; the newest one is the verdict (GitHub's own rule), so
  // an old cancelled or failed attempt cannot block a later green one. Keyed by workflow file + check name so two workflows can never mask each other.
  const pathOf=new Map(runs.workflow_runs.filter(r=>r).map(r=>[String(r.id),r.path])),runOf=c=>{const m=/\/actions\/runs\/(\d+)\//.exec(String(c.details_url||''));return m?m[1]:null;};
  const latest=new Map();notOwn.forEach((c,i)=>{const k=(pathOf.get(runOf(c))||'?')+'|'+c.name,r=[Number.isFinite(Number(c.id))?Number(c.id):-1,i],o=latest.get(k);if(!o||r[0]>o.r[0]||(r[0]===o.r[0]&&r[1]>o.r[1]))latest.set(k,{c,r});});
  const considered=[...latest.values()].map(x=>x.c),superseded=notOwn.length-considered.length;
  const missing=REQUIRED.filter(n=>!considered.some(c=>c.name===n));
  if(missing.length)return fail('required checks missing on '+sha.slice(0,7)+': '+missing.join(', ')+' (CI has not started for this commit, or the check names changed)','MISSING');
  const notDone=considered.filter(c=>c.status!=='completed'),broken=considered.filter(c=>c.status==='completed'&&(!GREEN.includes(c.conclusion)||(REQUIRED.includes(c.name)&&c.conclusion!=='success')));
  const show=l=>l.map(c=>c.name+'='+(c.conclusion||c.status)).join(', ');
  if(broken.length)return fail('checks failed on '+sha.slice(0,7)+': '+show(broken)+(notDone.length?' (also still running: '+show(notDone)+')':'')+'. Fix CI on this commit; waiting will not help.');
  if(notDone.length)return fail(notDone.length+' check(s) still running on '+sha.slice(0,7)+': '+show(notDone)+'. Nothing has failed yet; wait for them to finish and re-run (or let the workflow wait).','PENDING');
  return {ok:true,message:sha.slice(0,7)+': '+considered.length+' check runs, all green ('+REQUIRED.length+' required present; '+excluded+' of this workflow excluded, '+superseded+' superseded by a newer run)'};
}
if(process.argv[1]&&process.argv[1].endsWith('ci_gate.mjs')){
  const [checksFile,runsFile,sha,role]=process.argv.slice(2);let r;
  try{r=evaluate(JSON.parse(readFileSync(checksFile,'utf8')),JSON.parse(readFileSync(runsFile,'utf8')),sha||'unknown');}catch(e){r={ok:false,category:'EVIDENCE',message:'unreadable CI evidence ('+String(e.message).slice(0,120)+')'};}
  const where=role?(' ['+role+']'):'';
  if(r.ok)console.log(r.message+where);
  else{const line='['+r.category+']'+where+' '+r.message;console.error(line);if(process.env.GITHUB_ACTIONS)console.error('::error title=CI prerequisite not met ('+r.category+')::'+line.replace(/[\r\n]+/g,' '));}
  process.exit(r.ok?0:(r.category==='PENDING'?2:1));
}
