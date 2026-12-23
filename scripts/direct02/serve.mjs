// TCDC-UAT-02: local synthetic world for the publication-approval acceptance. Three PRIVATE businesses under one account, a synthetic named
// operator for the review console, and private draft products seeded through the real routes. Loopback only; no provider; no real data.
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes,scryptSync,createCipheriv} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {approve} from '../../cloudflare/rehearsal/approval-fixture.mjs';
import {createMediaReader} from '../../cloudflare/rehearsal/r2-media-d1.mjs';
import {createD1Application} from '../../cloudflare/rehearsal/application-d1.mjs';
import {activateNamedAuthority,loginInstitutional} from '../../cloudflare/rehearsal/institutional-mfa-d1.mjs';
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'direct02'},r2Buckets:{MEDIA:'direct02media'}});
const db=await mf.getD1Database('DB');
for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
// The Worker's overview counts the migration ledger; the local Miniflare world applies the SQL files without Wrangler's ledger table.
await db.prepare('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY)').run();
await db.prepare("INSERT OR IGNORE INTO schema_migrations VALUES ('0040_publication_governance.sql')").run();
const key=randomBytes(32);
const app=createD1Application({db,custody:key,environment:'test',origin:()=>'direct02',loadMedia:createMediaReader(db,await mf.getR2Bucket('MEDIA'),'1'.repeat(32))});
const server=createServer(async(req,res)=>{try{const r=await app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end('error');}});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const call=async(p,m='GET',d,t,expect)=>{const r=await fetch(base+p,{method:m,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>null);if(expect&&r.status!==expect)throw Error(m+' '+p+' '+r.status+' '+JSON.stringify(j));return j;};
const img=n=>readFileSync('scripts/r02/images/'+n+'.png').toString('base64');
await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
// Synthetic named operator (confirmed TOTP factor, authority activated). The seed is printed for the local acceptance script only.
const ts=Math.floor(Date.now()/1000),password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex'),seed=randomBytes(20),op='9'.repeat(32);
const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+op));
await db.batch([db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(op,'operator@example.invalid','operator','operator',ph,ts),db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(op,Array.from(Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()])),ts)]);
const {createHmac}=await import("node:crypto");const code=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');};
const tok=(await loginInstitutional(db,key,'operator@example.invalid',password,code(Math.floor(Date.now()/30000)),'direct02')).access_token;await activateNamedAuthority(db,key,tok);
const cred={email:'direct02-merchant@example.invalid',password:'synthetic-direct02-password'};
const base0={account_name:'Synthetic owner',phone:'+256000000000',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala'};
const reg=await call('/api/v1/pcom/register','POST',{...base0,business_name:'Alpha Coffee House',request_key:'a'.repeat(32),...cred},undefined,201);
const {access_token:tk}=await call('/api/v1/auth/login','POST',cred,undefined,200);
const beta=await call('/api/v1/pcom/profiles','POST',{...base0,business_name:'Beta Boutique',activity:'mixed',request_key:'b'.repeat(32)},tk,201);
const gamma=await call('/api/v1/pcom/profiles','POST',{...base0,business_name:'Gamma Repairs',activity:'services',request_key:'c'.repeat(32)},tk,201);
const A=reg.profile.id,seedItems=async(b,items,catName)=>{const biz='/api/v1/businesses/'+b,cat=(await call(biz+'/catalogues','POST',{name:catName},tk,201)).id,cp=biz+'/catalogues/'+cat,rev=async()=>(await call(cp,'GET',undefined,tk,200)).revision,out={};
  for(const [name,desc,price,pic] of items){const e=(await call(cp+'/entries','POST',{name,kind:'product'},tk,201)).id;out[name]=e;await call(cp+'/entries/'+e+'/details','PUT',{expected_revision:await rev(),details:{description:desc,price:{currency:'KWD',amount_minor:price},specifications:{Availability:'In stock'}}},tk,200);await call(cp+'/entries/'+e+'/images','POST',{expected_revision:await rev(),alt:name,base64:img(pic)},tk,201);}return {catalogue:cat,entries:out};};
const alpha=await seedItems(A,[['Cappuccino','Espresso with steamed milk.',1500,'cappuccino'],['Butter croissant','Freshly baked pastry.',750,'croissant'],['Iced latte','Cold milk and espresso.',1750,'iced-latte']],'Our menu');
const betaSeed=await seedItems(beta.id,[['Silk scarf','Hand-finished scarf.',4500,'cake']],'Boutique range');
const gammaSeed=await seedItems(gamma.id,[['Phone screen repair','Same-day repair.',9000,'cake']],'Repair services');
// Approve (synthetic stand-in for the institutional review), bind a stable storefront address and publish each business.
for(const [b,alias,cat] of [[A,'alpha-coffee',alpha.catalogue],[beta.id,'beta-boutique',betaSeed.catalogue],[gamma.id,'gamma-repairs',gammaSeed.catalogue]]){
  const biz='/api/v1/businesses/'+b,cp=biz+'/catalogues/'+cat;
  await db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();await approve(db,b);
  const sf=await call(biz+'/pcom/storefront','GET',undefined,tk,200);await call(biz+'/pcom/storefront','PUT',{catalogue_id:cat,alias,expected_revision:sf.revision},tk,200);
  const dc=await call(biz+'/pcom/discovery','GET',undefined,tk,200);await call(biz+'/pcom/discovery','PUT',{enabled:true,expected_revision:dc.revision},tk,200);
  await call(cp+'/publish','POST',{expected_revision:(await call(cp,'GET',undefined,tk,200)).revision},tk,200);
}
console.log(JSON.stringify({base,merchant:cred,businesses:{alpha:A,beta:beta.id,gamma:gamma.id},aliases:{alpha:'alpha-coffee',beta:'beta-boutique',gamma:'gamma-repairs'},items:{alpha:'Cappuccino',beta:'Silk scarf',gamma:'Phone screen repair'}}));
process.stdin.resume();
