import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash,createHmac,createCipheriv,randomBytes,scryptSync} from 'node:crypto';
import {assignLicencePlanLocal} from './licence-plan-d1.mjs';
import {loginInstitutional,activateNamedAuthority,changeNamedControls,logoutInstitutional} from './institutional-mfa-d1.mjs';
import {changePlatformControls} from './finance-governance-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
function code(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
test('D1 licence quotas, named MFA replay fence and authority transition',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'licence-mfa'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [b,op,reader,legacy]=Array.from({length:4},(_,i)=>id(i+1)),ts=Math.floor(Date.now()/1000),key=randomBytes(32),password='synthetic-password',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),admin='tcdc_admin_'+'a'.repeat(43);
  const seeds=[randomBytes(20),randomBytes(20)];
  function encrypted(account,seed){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+account));return Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);}
  await db.batch([
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    ...[id(5),id(6)].map((x,i)=>db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(x,b,'Branch '+i,'UTC')),
    ...[[op,'operator'],[reader,'auditor']].flatMap(([a,role],i)=>[
      db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(a,role+'@example.invalid',role,role,ph,ts),
      db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(a,Array.from(encrypted(a,seeds[i])),ts)
    ]),
    db.prepare("INSERT INTO platform_credentials VALUES (?,'Synthetic operator','operator',?,?,NULL,?)").bind(legacy,sha(admin),ts+3600,ts)
  ]);
  await assert.rejects(assignLicencePlanLocal(db,b,'issue',0,'local_os','Test',{plan_id:'starter',days:30}),/licence_unavailable/);
  assert.equal((await assignLicencePlanLocal(db,b,'issue',0,'local_os','Test',{plan_id:'growth',days:30})).revision,1);
  await assert.rejects(assignLicencePlanLocal(db,b,'change_plan',1,'local_os','Test',{plan_id:'starter'}),/licence_unavailable/);
  const plans=await Promise.allSettled(['white_label','enterprise'].map(plan_id=>assignLicencePlanLocal(db,b,'change_plan',1,'local_os','Test',{plan_id})));
  assert.equal(plans.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM licence_events').first('n'),2);
  const otp=code(seeds[0],Math.floor(Date.now()/30000));
  const race=await Promise.allSettled([1,2].map(()=>loginInstitutional(db,key,'operator@example.invalid',password,otp,'fixture')));
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(race.map(x=>x.reason?.message)));
  const token=race.find(x=>x.status==='fulfilled').value.access_token;
  await assert.rejects(changeNamedControls(db,key,token,0,true,false,'Before activation'));
  const readerToken=(await loginInstitutional(db,key,'auditor@example.invalid',password,code(seeds[1],Math.floor(Date.now()/30000)),'fixture')).access_token;
  await assert.rejects(activateNamedAuthority(db,key,readerToken));
  assert.equal((await activateNamedAuthority(db,key,token)).legacy_revoked,1);
  await assert.rejects(changePlatformControls(db,admin,0,true,false,'Legacy denied'));
  await assert.rejects(changeNamedControls(db,key,readerToken,0,true,false,'Auditor denied'));
  await assert.rejects(changeNamedControls(db,randomBytes(32),token,0,true,false,'Wrong key'));
  assert.equal((await changeNamedControls(db,key,token,0,true,false,'Test')).revision,1);
  await assert.rejects(changeNamedControls(db,key,token,0,false,false,'Stale'));
  await assert.rejects(assignLicencePlanLocal(db,b,'change_plan',2,'local_os','Legacy denied',{plan_id:'growth'}));
  await logoutInstitutional(db,key,token);
  await assert.rejects(changeNamedControls(db,key,token,1,false,false,'Revoked'));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM platform_events').first('n'),2);
});
