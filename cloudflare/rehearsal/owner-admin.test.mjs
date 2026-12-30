// Owner management uses real migrated D1; Node 24 SQLite is an explicit
// offline fallback for targeted source tests where Miniflare is unavailable.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,createCipheriv,randomBytes,scryptSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {listOwnerAdministrators,changeOwnerAdministrator} from './institutional-mfa-d1.mjs';
import {confirmInstitutionalEnrollment} from './institutional-enrollment-d1.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex'),pw='synthetic-owner-pass-1';
const OWNER='a'.repeat(32),OTHER='b'.repeat(32);
const otp=(seed,n)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');};
async function database(t){
 if(process.env.TCDC_OWNER_ADMIN_SQLITE_TEST==='1'){
   const {DatabaseSync}=await import('node:sqlite');const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
   sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE businesses(id TEXT PRIMARY KEY); CREATE TABLE system_metadata(key TEXT PRIMARY KEY,value TEXT); INSERT INTO system_metadata VALUES('product','TCDC'); CREATE TABLE auth_limits(bucket TEXT PRIMARY KEY,window_start INTEGER,attempts INTEGER);");
   for(const name of ['0012_platform.sql','0028_institutional_identity.sql','0029_institutional_mfa.sql'])sql.exec(readFileSync(new URL('../../migrations/'+name,import.meta.url),'utf8'));
   const db={prepare(q){const wrap=args=>({q,args,bind(...v){return wrap(v)},async first(key){const row=sql.prepare(q).all(...args.map(a=>Array.isArray(a)?Buffer.from(a):a))[0];return key?row?.[key]:row??null},async run(){const results=sql.prepare(q).all(...args.map(a=>Array.isArray(a)?Buffer.from(a):a));return {success:true,results,meta:{changes:sql.prepare('SELECT changes() n').get().n}}},async all(){return this.run()}});return wrap([])},async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};return db;
 }
 const {Miniflare}=await import('miniflare');const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'owneradmin'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));return db;
}
async function fixture(t,bound=true){
 const db=await database(t),key=randomBytes(32),seed=randomBytes(20),otherSeed=randomBytes(20),n=Math.floor(Date.now()/30000),token='tcdc_inst_'+randomBytes(32).toString('base64url'),otherToken='tcdc_inst_'+randomBytes(32).toString('base64url');
 const make=async(id,email,se,raw)=>{const salt=randomBytes(16);const digest=scryptSync(pw,salt,32,{N:16384,r:8,p:1,maxmem:32*1024*1024});const ph=salt.toString('hex')+':'+digest.toString('hex');const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));const blob=Buffer.concat([Buffer.from([1]),nonce,c.update(se),c.final(),c.getAuthTag()]);await db.prepare("INSERT INTO institutional_accounts VALUES(?,?,?,'operator','pending_mfa',?,NULL,NULL,1,unixepoch())").bind(id,email,'Synthetic '+id[0],ph).run();
 // SQLite and Miniflare both accept ArrayBuffer blob binding.
 await db.prepare("INSERT INTO institutional_mfa_factors VALUES(?,'confirmed',?,NULL,NULL,unixepoch(),?)").bind(id,Array.from(blob),n-1).run();
 await db.prepare("INSERT INTO institutional_sessions VALUES(?,?,1,unixepoch(),unixepoch()+900)").bind(sha(raw),id).run();};
 await make(OWNER,'owner@example.invalid',seed,token);await make(OTHER,'operator@example.invalid',otherSeed,otherToken);
 await db.prepare("INSERT INTO system_metadata VALUES('institutional_authority_mode','named_mfa_v1')").run();
 if(bound)await db.prepare("INSERT INTO system_metadata VALUES('institutional_owner_account_id',?)").bind(OWNER).run();
 const fresh=async()=>{const c=Math.floor(Date.now()/30000);await db.prepare("UPDATE institutional_mfa_factors SET last_counter=? WHERE account_id=?").bind(c-1,OWNER).run();return otp(seed,c);};
 const change=async(d,code=null)=>changeOwnerAdministrator(db,key,token,{reason:'Synthetic owner test',password:pw,code:code??await fresh(),...d},'fixture');
 return {db,key,seed,token,otherToken,n,change,fresh};
}
test('unbound operators and non-owner operators cannot list or issue; merchant tokens denied',async t=>{
 const {db,key,token,otherToken,change}=await fixture(t,false);
 await assert.rejects(listOwnerAdministrators(db,key,token),{message:'platform_forbidden'});
 await assert.rejects(change({action:'issue',email:'new@example.invalid',label:'New',role:'auditor'}),{message:'platform_forbidden'});
 await db.prepare("INSERT INTO system_metadata VALUES('institutional_owner_account_id',?)").bind(OWNER).run();
 await assert.rejects(listOwnerAdministrators(db,key,otherToken),{message:'platform_forbidden'});
 await assert.rejects(changeOwnerAdministrator(db,key,otherToken,{action:'issue'},'fixture'),{message:'platform_forbidden'});
 await assert.rejects(listOwnerAdministrators(db,key,'merchant-token'),{message:'platform_authentication_required'});
 const list=await listOwnerAdministrators(db,key,token);assert.equal(list.owner_account_id,OWNER);assert.equal(list.items.length,2);assert.ok(list.items.find(x=>x.id===OWNER).founding_owner);assert.ok(!JSON.stringify(list).includes('encrypted_seed'));assert.ok(!JSON.stringify(list).includes('password_hash'));
});
test('appoint, reissue, activate and authorize; token replay and duplicate prevented',async t=>{
 const {db,key,token,change,fresh}=await fixture(t);
 const invite={action:'issue',email:'new@example.invalid',label:'Delegate',role:'privacy_reviewer'};
 const code=await fresh();const issued=await change(invite,code);assert.equal(issued.state,'pending_enrollment');assert.equal(issued.enrollment.length,43);
 await assert.rejects(change({...invite,email:'replay@example.invalid'},code),{message:'invalid_credentials'});
 await assert.rejects(change(invite),{message:'platform_forbidden_or_stale'});
 const rep=await change({action:'reissue',account_id:issued.id,expected_revision:1});
 assert.notEqual(rep.enrollment,issued.enrollment);assert.equal(rep.revision,2);
 await assert.rejects(confirmInstitutionalEnrollment(db,issued.enrollment,'synthetic-delegate-password','fixture'),{message:'institutional_enrollment_unavailable'});
 const activated=await confirmInstitutionalEnrollment(db,rep.enrollment,'synthetic-delegate-password','fixture');assert.equal(activated.revision,3);
 const auth=await change({action:'authorize',account_id:issued.id,expected_revision:3});assert.equal(auth.authorization.length,43);
 await assert.rejects(change({action:'authorize',account_id:issued.id,expected_revision:3}),{message:'platform_forbidden_or_stale'});
 const list=await listOwnerAdministrators(db,key,token);const row=list.items.find(x=>x.id===issued.id);assert.equal(row.factor_state,'authorized');assert.equal(row.role,'privacy_reviewer');assert.ok(!JSON.stringify(list).includes(rep.enrollment));
 const audit=(await db.prepare("SELECT actor,action,target FROM platform_events WHERE target=? ORDER BY seq").bind(issued.id).all()).results;assert.deepEqual(audit.map(x=>x.action),['account.issue','account.reissue','factor.authorize']);assert.ok(audit.every(x=>x.actor==='institutional:'+OWNER));
});
test('role changes and revocation invalidate delegated sessions; owner protected; stale revisions fail',async t=>{
 const {db,key,token,otherToken,change}=await fixture(t);
 await assert.rejects(change({action:'revoke',account_id:OWNER,expected_revision:1}),{message:'platform_forbidden'});
 await assert.rejects(change({action:'role',account_id:OWNER,expected_revision:1,role:'auditor'}),{message:'platform_forbidden'});
 await assert.rejects(change({action:'role',account_id:OTHER,expected_revision:2,role:'auditor'}),{message:'platform_forbidden_or_stale'});
 const r=await change({action:'role',account_id:OTHER,expected_revision:1,role:'auditor'});assert.equal(r.revision,2);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM institutional_sessions WHERE account_id=?').bind(OTHER).first('n'),0);
 const x=await change({action:'revoke',account_id:OTHER,expected_revision:2});assert.equal(x.state,'disabled');
 assert.equal(await db.prepare('SELECT count(*) n FROM institutional_mfa_factors WHERE account_id=?').bind(OTHER).first('n'),0);
 await assert.rejects(listOwnerAdministrators(db,key,otherToken),{message:'platform_authentication_required'});
 assert.equal((await listOwnerAdministrators(db,key,token)).items.find(r=>r.id===OWNER).state,'pending_mfa');
});
test('wrong password, forbidden role, invalid id and quarantine fail closed',async t=>{
 const {db,change}=await fixture(t);
 const d={action:'issue',email:'new@example.invalid',label:'New',role:'auditor'};
 await assert.rejects(change({...d,password:'incorrect-password'}),{message:'invalid_credentials'});
 await assert.rejects(change({...d,role:'owner'}),{message:'invalid_admin_change'});
 await assert.rejects(change({action:'revoke',account_id:"x' OR 1=1",expected_revision:1}),{message:'invalid_admin_change'});
 await db.prepare("INSERT INTO system_metadata VALUES('restore_quarantine','offline_only')").run();
 await assert.rejects(change(d),{message:'platform_authentication_required'});
 assert.equal(await db.prepare('SELECT count(*) n FROM institutional_accounts').first('n'),2);
});
test('offline binding SQL cannot silently select or transfer the founding owner',async t=>{
 const {db,key,token}=await fixture(t,false);
 const source=readFileSync(new URL('../../scripts/staging-exec-admin/bind-owner.sh',import.meta.url),'utf8');
 const guard=source.match(/^GUARD="([^"]+)"$/m)[1],batch=source.split('cat >"$RUN/apply.sql" <<SQL\n')[1].split('\nSQL\n')[0];
 const apply=id=>db.batch(batch.replaceAll('$ID',id).replaceAll('$GUARD',guard).split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 await apply('c'.repeat(32));assert.ok((await db.prepare("SELECT value FROM system_metadata WHERE key='institutional_owner_account_id'").first())==null);
 await apply(OWNER);await apply(OTHER);
 assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='institutional_owner_account_id'").first('value'),OWNER);
 assert.equal(await db.prepare("SELECT count(*) n FROM platform_events WHERE action='owner.bind'").first('n'),1);
 assert.equal((await listOwnerAdministrators(db,key,token)).owner_account_id,OWNER);
});

test('founder self-profile rename requires fresh MFA, preserves role and identity, audits and ends sessions',async t=>{
 const {db,key,token,otherToken,change}=await fixture(t);
 const self={action:'profile',account_id:OWNER,expected_revision:1,label:'Updated owner'};
 await assert.rejects(change({...self,account_id:OTHER}),{message:'platform_forbidden'});
 await assert.rejects(changeOwnerAdministrator(db,key,otherToken,self,'fixture'),{message:'platform_forbidden'});
 await assert.rejects(change({...self,password:'incorrect-password'}),{message:'invalid_credentials'});
 await assert.rejects(change({...self,expected_revision:2}),{message:'platform_forbidden_or_stale'});
 const r=await change(self);assert.equal(r.revision,2);assert.equal(r.event,'account.profile_change');
 const row=await db.prepare('SELECT label,email,role,state FROM institutional_accounts WHERE id=?').bind(OWNER).first();
 assert.equal(row.label,'Updated owner');assert.equal(row.email,'owner@example.invalid');assert.equal(row.role,'operator');assert.equal(row.state,'pending_mfa');
 assert.equal(await db.prepare('SELECT count(*) n FROM institutional_sessions WHERE account_id=?').bind(OWNER).first('n'),0);
 assert.equal(await db.prepare("SELECT count(*) n FROM institutional_mfa_factors WHERE account_id=? AND state='confirmed'").bind(OWNER).first('n'),1);
 assert.equal(await db.prepare("SELECT count(*) n FROM platform_events WHERE action='account.profile_change' AND target=? AND actor=?").bind(OWNER,'institutional:'+OWNER).first('n'),1);
 assert.equal(await db.prepare("SELECT value FROM system_metadata WHERE key='institutional_owner_account_id'").first('value'),OWNER);
 await assert.rejects(listOwnerAdministrators(db,key,token),{message:'platform_authentication_required'});
});

test('administrator directory supports more than five independent accounts and targeted revocation',async t=>{
 const {db,key,token,change}=await fixture(t);
 const added=[];
 for(let i=0;i<6;i++)added.push(await change({action:'issue',email:'delegate'+i+'@example.invalid',label:'Delegate '+i,role:'auditor'}));
 assert.equal((await listOwnerAdministrators(db,key,token)).items.length,8);
 await change({action:'revoke',account_id:added[3].id,expected_revision:1});
 const all=(await listOwnerAdministrators(db,key,token)).items;
 assert.equal(all.filter(x=>x.state==='disabled').length,1);
 assert.equal(all.find(x=>x.id===added[3].id).state,'disabled');
 assert.equal(all.find(x=>x.id===OWNER).founding_owner,true);
});
