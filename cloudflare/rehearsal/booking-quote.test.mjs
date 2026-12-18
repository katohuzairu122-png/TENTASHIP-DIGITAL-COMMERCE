import {createD1Application} from './application-d1.mjs';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {confirmWeightedBooking,proposeBookingReschedule,approveBookingReschedule} from './booking-capacity-d1.mjs';
import {submitQuoteRequest,authorizeQuoteConversion,convertAuthorizedQuote,revokeConversionConsent} from './quote-conversion-d1.mjs';
import {offerQuote} from './quote-offer-d1.mjs';
import {acceptQuote} from './commerce-lifecycle-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('weighted booking collision, reschedule and negotiated quote conversion',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'booking-quote'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,e,g,r1,r2,q1,q2]=Array.from({length:10},(_,i)=>id(i+1)),ts=Math.floor(Date.now()/1000),token='a'.repeat(43),secret1='1'.repeat(64),secret2='2'.repeat(64),replacement='3'.repeat(64),quoteSecret='4'.repeat(64);
  const snapshot={id:k,entries:[{id:e,kind:'product',name:'Item',details:{variants:[],price:{currency:'USD',amount_minor:100}}}]};
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,k,JSON.stringify(snapshot),ts,u),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','A')").bind(r1,b,k,branch),
    db.prepare("INSERT INTO booking_resources VALUES (?,?,?,?,'table','B')").bind(r2,b,k,branch),
    db.prepare('INSERT INTO booking_capacity_groups VALUES (?,?,?,?,?,?)').bind(g,b,branch,'Group',2,ts),
    ...[r1,r2].map(r=>db.prepare('INSERT INTO booking_capacity_members VALUES (?,?,?)').bind(b,g,r)),
    db.prepare('INSERT INTO booking_capacity_revisions VALUES (?,?,1,3,?,?,?)').bind(b,g,JSON.stringify({[r1]:2,[r2]:2}),u,ts),
    db.prepare("INSERT INTO request_modes VALUES (?,?,'table',1)").bind(b,k),
    db.prepare("INSERT INTO request_modes VALUES (?,?,'quote',1)").bind(b,k),
    db.prepare('INSERT INTO order_settings VALUES (?,?,1)').bind(b,k),
    ...[[q1,r1,secret1],[q2,r2,secret2]].map(([q,r,s])=>db.prepare("INSERT INTO commercial_requests(id,business_id,catalogue_id,branch_id,kind,destination_kind,destination_id,publication_version,request_hash,payload_hash,payload,state,created_at,updated_at,resource_id,starts_at,ends_at) VALUES (?,?,?,?,'table','store',?,1,?,?,'{}','submitted',?,?,?,?,?)").bind(q,b,k,branch,k,sha(s),sha(q),ts,ts,r,ts+3600,ts+7200))
  ]);
  const race=await Promise.allSettled([q1,q2].map(q=>confirmWeightedBooking(db,token,b,q,1)));
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(race.map(x=>x.reason?.message)));
  const winner=race.find(x=>x.status==='fulfilled').value.id,loser=winner===q1?q2:q1,guest=winner===q1?secret1:secret2;
  await proposeBookingReschedule(db,winner,guest,2,ts+7200,ts+10800,replacement);
  const moved=await approveBookingReschedule(db,token,b,winner,3);
  assert.equal(moved.state,'confirmed');
  assert.equal(await db.prepare('SELECT state FROM commercial_requests WHERE id=?').bind(winner).first('state'),'cancelled');
  assert.equal((await confirmWeightedBooking(db,token,b,loser,1)).state,'confirmed');
  const d={kind:'quote',version:1,branch_id:branch,request_token:quoteSecret,details:{requirements:'Synthetic terms',lines:[{entry_id:e,variant_sku:null,quantity:3}]}};
  const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'fixture'});
  const call=(p,method='GET',data,t)=>app(new Request('http://127.0.0.1'+p,{method,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}));
  async function ok(p,method,data,t,status=200){const r=await call(p,method,data,t);assert.equal(r.status,status,await r.clone().text());return r.json();}
  const config='/api/v1/businesses/'+b+'/catalogues/'+k,merchant='/api/v1/businesses/'+b+'/commercial-requests',pub='/api/v1/public/commerce/store/'+k+'/requests';
  const resources='/api/v1/businesses/'+b+'/booking-resources';
  const resource=await ok(resources,'POST',{catalogue_id:k,branch_id:branch,kind:'table',label:'C'},token,201);
  const discovery=await ok(pub,'GET');assert.ok(discovery.resources.some(x=>x.id===resource.id));assert.ok(discovery.modes.includes('table'));
  const booking={kind:'table',version:1,branch_id:branch,request_token:'6'.repeat(64),details:{resource_id:resource.id,starts_at:ts+14400,ends_at:ts+18000}};
  const created=await ok(pub,'POST',booking,null,201);
  assert.equal((await ok(pub,'POST',booking)).id,created.id);
  assert.equal((await ok(merchant+'/'+created.id,'POST',{action:'confirm',expected_revision:1},token)).state,'confirmed');
  assert.equal((await ok('/api/v1/public/requests/'+created.id+'/alerts','GET',undefined,booking.request_token)).items.length,0);
  assert.equal((await call('/requests/store/'+k)).status,200);
  const item=id(99);
  await db.batch([db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(item,b,k,e,''),db.prepare("INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,2)").bind(b,branch,item)]);
  await ok(config+'/request-modes','PUT',{kind:'product',enabled:true},token);
  const reservation={kind:'product',version:1,branch_id:branch,request_token:'7'.repeat(64),details:{entry_id:e,variant_sku:null,quantity:2}};
  const first=await ok(pub,'POST',reservation,null,201),secondHold=await ok(pub,'POST',{...reservation,request_token:'8'.repeat(64)},null,201);
  const holdRace=await Promise.all([first,secondHold].map(x=>call(merchant+'/'+x.id,'POST',{action:'confirm',expected_revision:1,ttl_seconds:600},token)));
  assert.equal(holdRace.filter(x=>x.status===200).length,1);assert.equal(holdRace.filter(x=>x.status===409).length,1);
  const held=await holdRace.find(x=>x.status===200).json();assert.equal(held.hold.state,'held');
  const released=await ok(merchant+'/'+held.id,'POST',{action:'cancel',expected_revision:2},token);assert.equal(released.hold.state,'released');
  assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(item).first('on_hand'),2);
  const stock='/api/v1/businesses/'+b+'/branches/'+branch+'/inventory',res=stock+'/'+item+'/reservations';
  const otherReservation=held.id===first.id?secondHold:first;
  await ok(merchant+'/'+otherReservation.id,'POST',{action:'confirm',expected_revision:1,ttl_seconds:600},token);
  const commercial=await db.prepare('SELECT hold_id FROM commercial_requests WHERE id=?').bind(otherReservation.id).first('hold_id');
  assert.equal((await call(res+'/'+commercial+'/release','POST',{},token)).status,409);
  // Advance the fixture's hold deadline without sleeping. Production code uses
  // database time; no client-provided clock.
  await db.prepare('UPDATE inventory_reservations SET created_at=unixepoch()-601,expires_at=unixepoch()-1 WHERE id=?').bind(commercial).run();
  const sweep=await Promise.all([1,2,3,4].map(()=>ok(stock+'/sweep','POST',{limit:1},token)));
  assert.equal(sweep.reduce((n,x)=>n+x.expired,0),1);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE reservation_id=? AND action='expire'").bind(commercial).first('n'),1);
  assert.equal((await ok(merchant+'/'+otherReservation.id,'GET',undefined,token)).hold.state,'expired');
  const internal=await ok(res,'POST',{request_key:'internal-hold',quantity:2,ttl_seconds:600},token);
  const repeat=await ok(res,'POST',{request_key:'internal-hold',quantity:2,ttl_seconds:600},token);assert.equal(repeat.id,internal.id);
  assert.equal((await call(res,'POST',{request_key:'internal-hold',quantity:1,ttl_seconds:600},token)).status,409);
  const consumed=await Promise.all([1,2].map(()=>ok(res+'/'+internal.id+'/consume','POST',{},token)));
  assert.ok(consumed.every(x=>x.state==='consumed'));
  assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(item).first('on_hand'),0);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM inventory_events WHERE reservation_id=? AND action='consume'").bind(internal.id).first('n'),1);
  assert.ok((await ok(stock+'/'+item+'/history','GET',undefined,token)).items.length>=4);
  await db.prepare('UPDATE inventory_stock SET on_hand=2,revision=revision+1 WHERE item_id=?').bind(item).run();
  const conversionSecret='9'.repeat(64),product=await ok(pub,'POST',{...reservation,request_token:conversionSecret},null,201);
  await ok(merchant+'/'+product.id,'POST',{action:'confirm',expected_revision:1,ttl_seconds:600},token);
  const cp='/api/v1/public/requests/'+product.id+'/conversion',mp=merchant+'/'+product.id+'/convert';
  assert.equal((await call(mp,'POST',{expected_revision:2},token)).status,409);
  assert.equal((await ok(cp,'GET',undefined,conversionSecret)).estimate.totals[0].amount_minor,200);
  assert.equal((await call(cp,'POST',{expected_revision:2,amount_minor:199,currency:'USD'},conversionSecret)).status,409);
  await ok(cp,'POST',{expected_revision:2,amount_minor:200,currency:'USD'},conversionSecret);
  const convertedProduct=await Promise.all([1,2,3,4].map(()=>ok(mp,'POST',{expected_revision:2},token)));
  assert.equal(new Set(convertedProduct.map(x=>x.id)).size,1);assert.equal(convertedProduct.filter(x=>x.created).length,1);
  assert.equal(convertedProduct[0].state,'accepted');
  assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(item).first('on_hand'),0);
  const allocation=JSON.parse(await db.prepare('SELECT allocations FROM order_allocation_receipts WHERE order_id=?').bind(convertedProduct[0].id).first('allocations'));
  assert.equal(allocation[0].quantity,2);
  assert.equal((await ok(cp,'GET',undefined,conversionSecret)).status,'converted');
  assert.equal((await ok(config+'/request-modes','GET',undefined,token)).quote,true);
  await ok(config+'/request-modes','PUT',{kind:'quote',enabled:false},token);
  assert.equal((await call(pub,'POST',d)).status,409);
  await ok(config+'/request-modes','PUT',{kind:'quote',enabled:true},token);
  const quote=await ok(pub,'POST',d,null,201);
  assert.equal((await call(pub,'POST',d)).status,200);
  assert.equal((await call('/api/v1/public/requests/'+quote.id,'GET',undefined,'0'.repeat(64))).status,404);
  assert.ok((await ok(merchant,'GET',undefined,token)).items.some(x=>x.id===quote.id));

  assert.equal((await submitQuoteRequest(db,k,d,'fixture')).created,false);
  await ok(merchant+'/'+quote.id,'POST',{action:'offer',expected_revision:1,offer:{amount_minor:100,currency:'USD',terms:'Offer',expires_at:ts+3600,line_amounts_minor:[100]}},token);
  await ok('/api/v1/public/requests/'+quote.id,'POST',{action:'accept',expected_revision:2},quoteSecret);
  await assert.rejects(convertAuthorizedQuote(db,token,b,quote.id,3),/quote_conversion_unavailable/);
  await assert.rejects(authorizeQuoteConversion(db,quote.id,quoteSecret,3,99,'USD'),/price_changed/);
  const preview=await ok('/api/v1/public/requests/'+quote.id+'/conversion','GET',undefined,quoteSecret);assert.equal(preview.status,'preview');assert.equal(preview.estimate.totals[0].amount_minor,100);
  const consent=await ok('/api/v1/public/requests/'+quote.id+'/conversion','POST',{expected_revision:3,amount_minor:100,currency:'USD'},quoteSecret);
  assert.equal(consent.estimate.lines[0].unit_amount_minor,33);
  assert.equal(consent.estimate.lines[0].unit_price_remainder_minor,1);
  const converted=await ok(merchant+'/'+quote.id+'/convert','POST',{expected_revision:3},token);
  assert.equal(converted.state,'submitted');
  assert.equal((await convertAuthorizedQuote(db,token,b,quote.id,3)).id,converted.id);
  assert.equal(await db.prepare('SELECT state FROM commercial_requests WHERE id=?').bind(quote.id).first('state'),'completed');
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_orders').first('n'),2);
  const secret='5'.repeat(64),second=await submitQuoteRequest(db,k,{...d,request_token:secret},'fixture');
  await offerQuote(db,token,b,second.id,1,{amount_minor:100,currency:'USD',terms:'Offer',expires_at:ts+3600,line_amounts_minor:[100]});
  await acceptQuote(db,second.id,secret,2);
  await authorizeQuoteConversion(db,second.id,secret,3,100,'USD');
  const revoked=await revokeConversionConsent(db,second.id,secret,3);
  assert.equal(revoked.request_revision,4);
  await assert.rejects(revokeConversionConsent(db,second.id,secret,3));
  await assert.rejects(convertAuthorizedQuote(db,token,b,second.id,4));
  assert.equal(await db.prepare('SELECT request_revision FROM reservation_conversions WHERE request_id=?').bind(second.id).first('request_revision'),3);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_orders').first('n'),2);
});
