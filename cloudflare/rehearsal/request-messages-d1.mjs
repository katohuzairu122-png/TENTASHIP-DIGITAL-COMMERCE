// NEW-TDC-R03: bounded request message thread. Messages are immutable, never change request state/revision (so they cannot
// fence offers or consent), hold no contact data by design, are capped at 50 per request, idempotent by message_key, and
// are only open while the request is submitted/offered/accepted. Guest access = private tracking key; merchant = owner/manager.
import {createHash} from 'node:crypto';
import {AUTH,GUARD,atomic,hashToken,requireId} from './commercial-d1.mjs';
import {requestGate} from './booking-capacity-d1.mjs';
import {limitRequests,trustedOrigin} from './identity-d1.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const need=(ok,code)=>{if(!ok)throw Error(code);};
const OPEN="('submitted','offered','accepted')";
function check(body,key){
  need(typeof key==='string'&&/^[a-f0-9]{32}$/.test(key),'invalid_message');
  need(typeof body==='string'&&body.trim().length>=1&&[...body.trim()].length<=500&&!/[\x00-\x1f\x7f\ud800-\udfff]/u.test(body),'invalid_message');
  return body.trim();
}
const shape=r=>({items:r.map(m=>({author:m.author,body:m.body,created_at:m.created_at}))});
export async function guestMessages(db,request,secret){
  requireId(request);need(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret),'not_found');
  const r=await db.prepare("SELECT m.author,m.body,m.created_at FROM request_messages m JOIN commercial_requests r ON r.business_id=m.business_id AND r.id=m.request_id WHERE r.id=? AND r.request_hash=? AND "+GUARD+" ORDER BY m.seq LIMIT 50").bind(request,sha(secret)).all();
  need(await db.prepare("SELECT 1 x FROM commercial_requests WHERE id=? AND request_hash=?").bind(request,sha(secret)).first(),'not_found');
  return shape(r.results);
}
export async function merchantMessages(db,token,business,request){
  requireId(business);requireId(request);const h=await hashToken(token);
  const rows=await atomic(db,[
    db.prepare("SELECT 1 x FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(business,request,business,h),
    db.prepare("SELECT m.author,m.body,m.created_at FROM request_messages m WHERE m.business_id=? AND m.request_id=? AND EXISTS("+AUTH+") ORDER BY m.seq LIMIT 50").bind(business,request,business,h)
  ]);
  need(rows[0].results.length===1,'not_found');return shape(rows[1].results);
}
async function write(db,author,business,request,who,body,key){
  const text=check(body,key);
  const stmt=db.prepare("INSERT INTO request_messages(business_id,request_id,author,message_key,body,created_at) SELECT r.business_id,r.id,?,?,?,unixepoch() FROM commercial_requests r WHERE r.id=? AND "+who.sql+" AND r.state IN "+OPEN+" AND "+requestGate('r.business_id')+" AND "+GUARD+" ON CONFLICT(request_id,message_key) DO NOTHING").bind(author,key,text,request,...who.args);
  try{await atomic(db,[stmt]);}catch(e){if(/message limit/.test(String(e?.message)))throw Error('message_limit');throw e;}
  const m=await db.prepare("SELECT m.author,m.body FROM request_messages m WHERE m.request_id=? AND m.message_key=?").bind(request,key).first();
  need(m,'request_not_open');need(m.author===author&&m.body===text,'idempotency_conflict');
  return {posted:true};
}
export async function guestPostMessage(db,request,secret,d,ip){
  requireId(request);need(typeof secret==='string'&&/^[a-f0-9]{64}$/.test(secret),'not_found');
  await limitRequests(db,'request-message:'+trustedOrigin(ip),30);
  const h=sha(secret);
  need(await db.prepare("SELECT 1 x FROM commercial_requests WHERE id=? AND request_hash=?").bind(request,h).first(),'not_found');
  return write(db,'customer',null,request,{sql:'r.request_hash=?',args:[h]},d.body,d.message_key);
}
export async function merchantPostMessage(db,token,business,request,d){
  requireId(business);requireId(request);const h=await hashToken(token);
  need(await db.prepare("SELECT 1 x FROM commercial_requests r WHERE r.business_id=? AND r.id=? AND EXISTS("+AUTH+")").bind(business,request,business,h).first(),'not_found');
  return write(db,'merchant',business,request,{sql:'r.business_id=? AND EXISTS('+AUTH+')',args:[business,business,h]},d.body,d.message_key);
}
