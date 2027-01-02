import {APPROVE_SQL} from '../../cloudflare/rehearsal/approval-fixture.mjs';
// NEW-TDC-07-R02: local synthetic world for owner-experience acceptance. Seeds through the real Worker routes, serves over loopback, prints JSON.
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createMediaReader} from '../../cloudflare/rehearsal/r2-media-d1.mjs';
import {createD1Application} from '../../cloudflare/rehearsal/application-d1.mjs';
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'r02'},r2Buckets:{MEDIA:'r02media'}});
const db=await mf.getD1Database('DB');
for(const m of JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'r02',loadMedia:createMediaReader(db,await mf.getR2Bucket('MEDIA'),'1'.repeat(32))});
const server=createServer(async(req,res)=>{try{const r=await app(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end('x');}});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const call=async(p,m='GET',d,t,expect)=>{const r=await fetch(base+p,{method:m,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})});const j=await r.json().catch(()=>null);if(expect&&r.status!==expect)throw Error(p+' '+r.status+' '+JSON.stringify(j));return j;};
const img=n=>readFileSync('scripts/r02/images/'+n+'.png').toString('base64');
const cred={email:'r02-merchant@example.invalid',password:'synthetic-r02-password'};
const prof={account_name:'Synthetic owner',phone:'+256000000000',business_name:'The Coffee House',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:'a'.repeat(32)};
const reg=await call('/api/v1/pcom/register','POST',{...prof,...cred},undefined,201);
const b=reg.profile.id,br=reg.profile.default_location.id,biz='/api/v1/businesses/'+b;
await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
if(process.argv.includes('approved'))await db.prepare('UPDATE pcom_profiles SET contact_review=1,identity_review=1,eligibility_review=1,publication=1,orders=1,requests=1 WHERE business_id=?').bind(b).run();
if(!process.argv.includes('unapproved'))await db.prepare(APPROVE_SQL).bind(b).run();
const {access_token:tk}=await call('/api/v1/auth/login','POST',cred,undefined,200);
console.log(JSON.stringify({base,business:b,branch:br,token_note:'in-memory only',email:cred.email,password:cred.password}));
globalThis.__r02={call,tk,b,br,biz,img,db};
let seeded=null;
if(process.argv.includes('seed')){const {seed}=await import('./seed.mjs');seeded=await seed(globalThis.__r02);console.log(JSON.stringify(seeded));}
if(process.argv.includes('checkout')){
  // NEW-TDC-R03 fixture: a bound personal storefront with cash collection enabled and one ACCEPTED quotation, all via real routes.
  if(!seeded)throw Error('checkout fixture needs seed');const cat=seeded.catalogue;
  await db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,1,1,unixepoch())').bind(b).run();
  // NEW-TDC-R04 fixture: delivery zones, public WhatsApp contact and a public business location (synthetic values only).
  await call(biz+'/pcom/checkout','PUT',{collection:true,delivery:true,expected_revision:1,delivery_zones:[{code:'near',label:'Near (Hawalli)',currency:'KWD',amount_minor:500},{code:'far',label:'Far (Salmiya)',currency:'KWD',amount_minor:900}]},tk,200);
  await call(biz+'/pcom/contact','PUT',{expected_revision:0,whatsapp:'+965 5000 0000',show_whatsapp:true,address:'Hawalli, Kuwait',latitude_e6:29337500,longitude_e6:48028600,show_location:true},tk,200);
  const e=seeded.entries.Cappuccino,accepted=async(secret,note)=>{
    const conf=await call('/api/v1/public/commerce/store/'+cat+'/requests');
    const r=await call('/api/v1/public/commerce/store/'+cat+'/requests','POST',{kind:'quote',version:conf.version,branch_id:conf.branches[0].id,request_token:secret,details:{entry_id:e,quantity:2,requirements:'[Request order]',variant_sku:null}},undefined,201);
    const mv=await call(biz+'/commercial-requests/'+r.id,'GET',undefined,tk,200);
    await call(biz+'/commercial-requests/'+r.id,'POST',{action:'offer',expected_revision:mv.revision,offer:{currency:'KWD',amount_minor:2900,terms:'Two cappuccinos',expires_at:Math.floor(Date.now()/1000)+3600}},tk,200);
    await call('/api/v1/public/requests/'+r.id,'POST',{action:'accept',expected_revision:(await call('/api/v1/public/requests/'+r.id,'GET',undefined,secret,200)).revision},secret,200);
    if(note)await call(biz+'/commercial-requests/'+r.id+'/messages','POST',{body:note,message_key:'a'.repeat(32)},tk,200);
    return r.id;
  };
  const first=await accepted('7'.repeat(64),'Ready in ten minutes.'),second=await accepted('8'.repeat(64),null);
  console.log(JSON.stringify({checkout:{catalogue:cat,request:first,secret:'7'.repeat(64),request2:second,secret2:'8'.repeat(64),item:'Cappuccino'}}));
}
process.stdin.resume();
// Optional local expiry fixture: known synthetic holder key, never a live credential.
if(process.argv.includes('follower-expiry')){
 const key='e'.repeat(64);
 await db.prepare("INSERT INTO business_followers VALUES (?,?,unixepoch('now','-25 months'))").bind(b,createHash('sha256').update('follow:'+key).digest('hex')).run();
 console.log(JSON.stringify({follower_expiry_ready:true}));
}
