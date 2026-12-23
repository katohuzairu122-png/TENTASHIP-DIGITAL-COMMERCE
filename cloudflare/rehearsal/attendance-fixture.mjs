// Shared synthetic fixture for attendance certification tests (test-only, no real data).
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createD1Application} from './application-d1.mjs';
export const id=n=>n.toString(16).padStart(32,'0');
export const sha=s=>createHash('sha256').update(s).digest('hex');
export const tok={ownerA:'a'.repeat(43),managerA:'b'.repeat(43),staffA:'c'.repeat(43),ownerB:'d'.repeat(43),expired:'e'.repeat(43),revoked:'f'.repeat(43)};
export const ids={bizA:id(1),bizB:id(2),ownerA:id(3),managerA:id(4),staffA:id(5),ownerB:id(6),brA1:id(7),brA2:id(8),brB:id(9),catA:id(10),catB:id(11),resA:id(12),resT:id(13),resR:id(14),resB:id(15)};
export async function makeFixture(t,name='attendance',options={}){
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:name}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  // Legacy tests seed owner sessions directly and sign in without a factor: the MFA enforcement policy is OFF in the fixture unless the test
  // opts in with { enforceMfa:true }. The migrated production schema ships with the policy ON (see migration 0037).
  const {enforceMfa=false,...appOptions}=options;
  if(!enforceMfa)await db.prepare('UPDATE merchant_mfa_policy SET enforce_privileged=0').run();
  const ts=Math.floor(Date.now()/1000);
  const user=(u,e)=>db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,e,'synthetic',ts);
  await db.batch([
    user(ids.ownerA,'ownera@example.invalid'),user(ids.managerA,'managera@example.invalid'),user(ids.staffA,'staffa@example.invalid'),user(ids.ownerB,'ownerb@example.invalid'),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(ids.bizA,'Merchant A',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(ids.bizB,'Merchant B',ts),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(ids.brA1,ids.bizA,'Branch A1','UTC'),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(ids.brA2,ids.bizA,'Branch A2','Asia/Tokyo'),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(ids.brB,ids.bizB,'Branch B','UTC'),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(ids.bizA,ids.ownerA),
    db.prepare("INSERT INTO memberships VALUES (?,?,'manager',NULL)").bind(ids.bizA,ids.managerA),
    db.prepare("INSERT INTO memberships VALUES (?,?,'staff',?)").bind(ids.bizA,ids.staffA,ids.brA1),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(ids.bizB,ids.ownerB),
    ...[['ownerA',ids.ownerA,3600],['managerA',ids.managerA,3600],['staffA',ids.staffA,3600],['ownerB',ids.ownerB,3600],['expired',ids.ownerA,-10],['revoked',ids.ownerA,3600]].map(([k,u,e])=>db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(tok[k]),u,ts+e)),
    ...[[ids.catA,ids.bizA],[ids.catB,ids.bizB]].map(([c,b])=>db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(c,b,'Catalogue')),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'appointment','Chair')").bind(ids.resA,ids.bizA,ids.catA,ids.brA1),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','Table')").bind(ids.resT,ids.bizA,ids.catA,ids.brA1),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'room','Room')").bind(ids.resR,ids.bizA,ids.catA,ids.brA2),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'appointment','Chair B')").bind(ids.resB,ids.bizB,ids.catB,ids.brB)
  ]);
  let n=1000;
  // Insert one request. Defaults: confirmed appointment in business A that ended an hour ago.
  async function booking(o={}){
    const c={business:ids.bizA,catalogue:ids.catA,branch:ids.brA1,kind:'appointment',state:'confirmed',resource:ids.resA,start:ts-7200,end:ts-3600,...o};
    const rid=c.id??id(++n),secret=(c.secret??rid.repeat(2)).slice(0,64);
    await db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) VALUES (?,?,?,?,?,'store',?,1,?,?,'{}','"+c.state+"',?,?,?,?,?)")
      .bind(rid,c.business,c.catalogue,c.branch,c.kind,c.catalogue,sha(secret),sha(rid),ts,ts,c.kind==='quote'||c.kind==='product'?null:c.resource,c.kind==='quote'||c.kind==='product'?null:c.start,c.kind==='quote'||c.kind==='product'?null:c.end).run();
    return {id:rid,secret};
  }
  const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=>'fixture',...appOptions});
  const call=(p,method='GET',data,t)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
  const record=(b,r,data,t)=>call('/api/v1/businesses/'+b+'/commercial-requests/'+r,'POST',{action:'record_attendance',...data},t);
  const count=async(sql,...a)=>(await db.prepare(sql).bind(...a).first('n'));
  return {mf,db,ts,app,call,record,booking,count};
}
