// OWNER-RUN planner for a synthetic merchant password reset (restricted staging). No network. Modes:
//   node plan.mjs plan   <outdir> <accountId> <email> <currentStoredHash>   -> apply.sql (hash only) + new.pw (mode 600, never printed here)
//   node plan.mjs reveal <outdir>                                            -> prints the new password ONCE, then deletes it
//   node plan.mjs check  <storedHash>                                        -> reads NEW_PW / OLD_PW from the environment; prints only match booleans
// The password is generated locally with crypto.randomInt. Hash format matches cloudflare/rehearsal/identity-d1.mjs (scrypt N=16384 r=8 p=1, 16-byte salt).
import {randomBytes,randomInt,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
const derive=promisify(scrypt);
const VALID=/^[a-f0-9]{32}:[a-f0-9]{64}$/;
export async function hashPassword(password,salt=randomBytes(16).toString('hex')){
  const r=await derive(password,Buffer.from(salt,'hex'),32,{N:16384,r:8,p:1,maxmem:32*1024*1024});
  return salt+':'+r.toString('hex');
}
export async function matches(password,stored){
  if(typeof password!=='string'||!VALID.test(stored))return false;
  const computed=await hashPassword(password,stored.split(':')[0]);
  return computed.length===stored.length&&timingSafeEqual(Buffer.from(computed),Buffer.from(stored));
}
export function generatePassword(){
  const sets=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789','-_.!#%+='];   // no look-alike characters
  const all=sets.join(''),pick=s=>s[randomInt(s.length)];
  const chars=sets.map(pick);while(chars.length<28)chars.push(pick(all));
  for(let i=chars.length-1;i>0;i--){const j=randomInt(i+1);[chars[i],chars[j]]=[chars[j],chars[i]];}
  return chars.join('');
}
const q=v=>"'"+String(v).replaceAll("'","''")+"'";
export function buildSql(id,email,oldHash,newHash){
  const GUARD="EXISTS (SELECT 1 FROM system_metadata WHERE key='product' AND value='TCDC') AND NOT EXISTS (SELECT 1 FROM system_metadata WHERE key='restore_quarantine')";
  const applied=`EXISTS (SELECT 1 FROM users WHERE id=${q(id)} AND password_hash=${q(newHash)})`;
  return [
    `UPDATE users SET password_hash=${q(newHash)} WHERE id=${q(id)} AND email=${q(email)} AND password_hash=${q(oldHash)} AND ${GUARD};`,
    `DELETE FROM sessions WHERE user_id=${q(id)} AND ${applied};`,
    `DELETE FROM merchant_mfa_enrol_sessions WHERE user_id=${q(id)} AND ${applied};`,
    `DELETE FROM merchant_mfa_login_proofs WHERE user_id=${q(id)} AND ${applied};`,
    `UPDATE account_challenges SET consumed_at=unixepoch() WHERE user_id=${q(id)} AND consumed_at IS NULL AND ${applied};`,
    `INSERT INTO account_security_events(user_id,event,delivery,created_at) SELECT ${q(id)},'password_reset',NULL,unixepoch() WHERE ${applied};`,
    ''
  ].join('\n');
}
if(process.argv[1]&&process.argv[1].endsWith('plan.mjs')){
  const [mode,a,b,c,d]=process.argv.slice(2);
  try{
    if(mode==='plan'){
      if(!/^[a-f0-9]{32}$/.test(b)||!/^[^\s'";]+@[^\s'";]+$/.test(c)||!VALID.test(d))throw Error('input rejected');
      const pw=generatePassword(),nh=await hashPassword(pw);
      mkdirSync(a,{recursive:true});writeFileSync(join(a,'apply.sql'),buildSql(b,c,d,nh));writeFileSync(join(a,'new.pw'),pw,{mode:0o600});
      console.log('planned: hash-only SQL written; new password stored privately (not shown)');
    }else if(mode==='reveal'){
      const p=join(a,'new.pw');console.log('\nNew password (shown once, 28 characters). Store it in a password manager now:\n\n   '+readFileSync(p,'utf8')+'\n');rmSync(p);
    }else if(mode==='check'){
      console.log(JSON.stringify({new_matches:await matches(process.env.NEW_PW||'',a),old_matches:process.env.OLD_PW?await matches(process.env.OLD_PW,a):null}));
    }else{console.error('usage error');process.exit(2);}
  }catch(e){console.error('STOP: '+e.message);process.exit(1);}
}
