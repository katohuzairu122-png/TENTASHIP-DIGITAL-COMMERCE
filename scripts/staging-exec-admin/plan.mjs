// OWNER-RUN planner (no network). Usage:
//   node plan.mjs plan <outdir> issue <email> <label> <role>
//   node plan.mjs plan <outdir> authorize <accountId>
//   node plan.mjs plan <outdir> recover <accountId> <revision>
//   node plan.mjs plan <outdir> recover-device <accountId> <revision>
//   node plan.mjs reveal <outdir>      (prints the one-time secret once, then deletes plan.json)
import {mkdirSync,writeFileSync,readFileSync,rmSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {RecordingD1} from './recording-d1.mjs';
import {issueInstitutionalLocal,recoverInstitutionalLocal} from '../../cloudflare/rehearsal/institutional-enrollment-d1.mjs';
import {authorizeInstitutionalFactorLocal} from '../../cloudflare/rehearsal/institutional-mfa-d1.mjs';
export async function buildPlan(action,args){
  const db=new RecordingD1();let r,expected,secret;
  if(action==='issue'){const [email,label,role]=args;r=await issueInstitutionalLocal(db,email,label,role);expected={id:r.id,state:'pending_enrollment',revision:1};secret={name:'Enrolment token',value:r.enrollment,minutes:15,use:'Open the Activate tab on the administrator page and paste it with a new password.'};}
  else if(action==='authorize'){const [id]=args;r=await authorizeInstitutionalFactorLocal(db,id);expected={id,state:'pending_mfa',factor_state:'authorized'};secret={name:'MFA authorization code',value:r.authorization,minutes:10,use:'Open the Authenticator setup tab on the administrator page and paste it with your email and password.'};}
  else if(action==='recover'||action==='recover-device'){const [id,rev]=args;r=await recoverInstitutionalLocal(db,id,Number(rev),action==='recover-device');expected={id,state:'pending_enrollment',revision:Number(rev)+1,factor_state:action==='recover-device'?null:'unchanged'};secret={name:'Enrolment token',value:r.enrollment,minutes:15,use:'Open the Activate tab on the administrator page and set a new password.'+(action==='recover-device'?' Authenticator setup must then be repeated.':' Your existing authenticator still applies.')};}
  else throw Error('unknown_action');
  return {sql:db.sqlText(),statements:db.statements,plan:{action,expected,secret}};
}
const [mode,out,action,...rest]=process.argv.slice(2);
if(mode==='plan'||mode==='reveal'){
  try{
    if(mode==='plan'){const {sql,plan}=await buildPlan(action,rest);mkdirSync(out,{recursive:true});writeFileSync(join(out,'apply.sql'),sql);writeFileSync(join(out,'plan.json'),JSON.stringify(plan));try{chmodSync(join(out,'plan.json'),0o600);}catch{}console.log(JSON.stringify(plan.expected));}
    else if(mode==='reveal'){const p=JSON.parse(readFileSync(join(out,'plan.json'),'utf8'));console.log('\n'+p.secret.name+' (valid '+p.secret.minutes+' minutes, shown once):\n\n   '+p.secret.value+'\n\n'+p.secret.use+'\nDo not paste it into chat, email or Git.');rmSync(join(out,'plan.json'));rmSync(join(out,'apply.sql'));}
    else{console.error('usage error');process.exit(2);}
  }catch(e){console.error('STOP: '+(e.message==='institutional_enrollment_unavailable'||e.message==='transition_not_allowed'||e.message==='invalid_id'?'input rejected ('+e.message+')':'planner failed'));process.exit(1);}
}
