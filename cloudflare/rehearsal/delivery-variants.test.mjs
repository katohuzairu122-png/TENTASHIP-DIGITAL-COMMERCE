import {createD1Application} from './application-d1.mjs';
import {approve,approveStatement} from './approval-fixture.mjs';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {submitDeliveryCheckout,advanceDeliveryOrder} from './order-submit-d1.mjs';
import {advanceDeliveryProgress} from './delivery-progress-d1.mjs';
import {acceptTrackedOrder} from './order-allocation-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('D1 delivery zone consent, variant allocation and failed dispatch retry',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'delivery-variants'}});
  t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,e,blue,red]=Array.from({length:7},(_,i)=>id(i+1)),ts=Math.floor(Date.now()/1000),token='a'.repeat(43);
  const details={price:{currency:'USD',amount_minor:200,discount_minor:null,bulk:[]},variants:[{sku:'BLUE',options:{Color:'Blue'},amount_minor:300},{sku:'RED',options:{Color:'Red'},amount_minor:null}]};
  const snapshot={id:k,entries:[{id:e,kind:'product',name:'Item',details}]};
  const zones=JSON.stringify([{code:'near',label:'Near',currency:'USD',amount_minor:50}]);
  const schedule=JSON.stringify(Array.from({length:7},(_,weekday)=>({weekday,start_minute:0,end_minute:1440})));
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,k,JSON.stringify(snapshot),ts,u),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
    db.prepare('INSERT INTO product_details VALUES (?,?,?,?)').bind(b,k,e,JSON.stringify(details)),
    ...[[blue,'blue','Blue'],[red,'red','Red']].flatMap(([i,sku,color])=>[
      db.prepare('INSERT INTO inventory_items VALUES (?,?,?,?,?,?)').bind(i,b,k,e,sku,JSON.stringify({color:color.toLowerCase()})),
      db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand,schedule) VALUES (?,?,?,1,?)').bind(b,branch,i,schedule)
    ]),
    db.prepare('INSERT INTO order_settings VALUES (?,?,1)').bind(b,k),
    db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication,orders) VALUES (?,'individual','personal','home','products','UG',1,1,1,1,1,1)").bind(b),
    approveStatement(db,b),
    db.prepare("INSERT INTO pcom_storefronts VALUES (?,?,1,'delivery-shop',?)").bind(b,k,ts),
    db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,0,1,?)').bind(b,ts),
    db.prepare('INSERT INTO delivery_zone_revisions VALUES (?,1,?,?,?)').bind(b,zones,u,ts)
  ]);
  const payload={version:1,lines:[{entry_id:e,variant_sku:'BLUE',quantity:1},{entry_id:e,variant_sku:'RED',quantity:1}],request_token:'1'.repeat(64),mode:'delivery',customer_name:'Synthetic customer',customer_phone:'+256000000000',delivery_destination:'Synthetic address',zone_code:'near',consent:{accepted:true,settings_revision:1,payment_method:'cash_on_delivery',currency:'USD',amount_minor:550,zone_code:'near'}};
  await assert.rejects(submitDeliveryCheckout(db,b,{...payload,consent:{...payload.consent,amount_minor:500}},'fixture'),/checkout_terms_changed/);
  await assert.rejects(submitDeliveryCheckout(db,b,{...payload,zone_code:'unknown'},'fixture'),/delivery_zone_unavailable/);
  const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'fixture'});
  const call=(p,d,t)=>app(new Request('http://127.0.0.1'+p,{method:d===undefined?'GET':'POST',headers:{...(t?{Authorization:'Bearer '+t}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:JSON.stringify(d)})}));
  const shop='/api/v1/public/pcom/storefront/'+b;
  const cfg='/api/v1/businesses/'+b+'/pcom/checkout';
  const update=await app(new Request('http://127.0.0.1'+cfg,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({collection:true,delivery:true,expected_revision:1,delivery_zones:[{code:'near',label:'Near',currency:'USD',amount_minor:50}]})}));
  assert.equal(update.status,200,await update.clone().text());assert.equal((await update.json()).revision,2);
  payload.consent.settings_revision=2;
  const quote=await call(shop+'/quote',{version:1,lines:payload.lines,mode:'delivery',zone_code:'near'});
  assert.equal(quote.status,200,await quote.clone().text());assert.equal((await quote.json()).checkout.amount_minor,550);
  const created=await call(shop+'/orders',payload);
  assert.equal(created.status,201,await created.clone().text());const o=await created.json();
  assert.equal(o.checkout.customer_phone,undefined);
  const customer='/api/v1/public/orders/'+o.id,merchant='/api/v1/businesses/'+b+'/orders/'+o.id;
  const recovered=await call(shop+'/recover',{},payload.request_token);assert.equal(recovered.status,200);assert.equal((await recovered.json()).id,o.id);
  assert.equal((await call(customer+'/pcom-checkout',undefined,'2'.repeat(64))).status,404);
  const privateRecord=await call(merchant+'/pcom-checkout',undefined,token);assert.equal(privateRecord.status,200);assert.equal((await privateRecord.json()).customer_phone,payload.customer_phone);
  const guestRecord=await call(customer+'/pcom-checkout',undefined,payload.request_token);assert.equal(guestRecord.status,200);assert.equal((await guestRecord.json()).delivery_destination,undefined);
  assert.equal(o.estimate.totals[0].amount_minor,500);
  assert.equal((await db.prepare('SELECT zone_code FROM checkout_zone_agreements WHERE order_id=?').bind(o.id).first()).zone_code,'near');
  assert.equal((await submitDeliveryCheckout(db,b,payload,'fixture')).created,false);
  await db.prepare("UPDATE inventory_stock SET schedule='[]' WHERE item_id=?").bind(red).run();
  await assert.rejects(acceptTrackedOrder(db,token,b,o.id,branch,1),/order_allocation_unavailable/);
  assert.equal(await db.prepare('SELECT SUM(on_hand) AS n FROM inventory_stock').first('n'),2);
  await db.prepare('UPDATE inventory_stock SET schedule=? WHERE item_id=?').bind(schedule,red).run();
  assert.equal((await acceptTrackedOrder(db,token,b,o.id,branch,1)).state,'accepted');
  assert.equal(await db.prepare('SELECT SUM(on_hand) AS n FROM inventory_stock').first('n'),0);
  await advanceDeliveryOrder(db,token,b,o.id,'in_progress',2);
  await advanceDeliveryOrder(db,token,b,o.id,'ready',3);
  assert.equal((await call(merchant+'/pcom-checkout',{state:'ready',expected_revision:1},token)).status,200);
  await assert.rejects(advanceDeliveryProgress(db,token,b,o.id,'dispatched',2),/delivery_unavailable/);
  await advanceDeliveryProgress(db,token,b,o.id,'dispatched',2,{zone_destination_verified:true});
  assert.equal((await call(merchant+'/pcom-checkout',{state:'delivery_failed',expected_revision:3,reason_code:'recipient_unavailable'},token)).status,200);
  const guestFailure=await (await call(customer+'/pcom-checkout',undefined,payload.request_token)).json();
  assert.equal(guestFailure.delivery_attempt_failures[0].reason_code,undefined);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM pcom_delivery_failures').first('n'),1);
  await advanceDeliveryProgress(db,token,b,o.id,'dispatched',4,{zone_destination_verified:true});
  await advanceDeliveryProgress(db,token,b,o.id,'completed',5);
  assert.equal((await advanceDeliveryOrder(db,token,b,o.id,'fulfilled',4)).state,'fulfilled');
  const finance=merchant+'/finance',payment={action:'offline_receipt',amount_minor:550,currency:'USD',request_key:'9'.repeat(64)};
  const receipt=await call(finance,payment,token);assert.equal(receipt.status,200,await receipt.clone().text());
  assert.equal((await receipt.json()).declared_received_minor,550);

  // SWEEP-01C native reconciliation acceptance.

  const reconciliationPath=merchant+'/reconcile';

  const externalTotals={
    currency:'USD',
    external_received_minor:550,
    external_refunded_minor:0
  };

  const beforeResponse=await call(finance,undefined,token);
  assert.equal(beforeResponse.status,200);
  const beforeReconciliation=await beforeResponse.json();

  const matching=await call(
    reconciliationPath,externalTotals,token
  );

  assert.equal(
    matching.status,200,await matching.clone().text()
  );

  const matched=await matching.json();

  assert.equal(matched.matches_declarations,true);
  assert.equal(matched.receipt_difference_minor,0);
  assert.equal(matched.refund_difference_minor,0);
  assert.equal(matched.money_moved,false);
  assert.equal(matched.provider_verified,false);

  const discrepancy=await call(
    reconciliationPath,{
      ...externalTotals,
      external_received_minor:600,
      external_refunded_minor:25
    },token
  );

  assert.equal(
    discrepancy.status,200,
    await discrepancy.clone().text()
  );

  const difference=await discrepancy.json();

  assert.equal(difference.matches_declarations,false);
  assert.equal(difference.receipt_difference_minor,50);
  assert.equal(difference.refund_difference_minor,25);

  const invalidCurrency=await call(
    reconciliationPath,{
      ...externalTotals,currency:'KWD'
    },token
  );

  assert.equal(invalidCurrency.status,400);

  const invalidRefund=await call(
    reconciliationPath,{
      ...externalTotals,
      external_refunded_minor:551
    },token
  );

  assert.equal(invalidRefund.status,400);

  const anonymous=await call(
    reconciliationPath,externalTotals
  );

  assert.equal(anonymous.status,401);

  const repeated=await call(
    reconciliationPath,externalTotals,token
  );

  assert.equal(repeated.status,200);
  assert.deepEqual(await repeated.json(),matched);

  const afterResponse=await call(finance,undefined,token);
  assert.equal(afterResponse.status,200);
  const afterReconciliation=await afterResponse.json();

  assert.deepEqual(
    afterReconciliation,beforeReconciliation
  );

  console.log(
    'PASS: Native reconciliation and unchanged finance view'
  );


  assert.equal((await call(finance,payment,token)).status,200);
  assert.equal((await call(finance,{...payment,request_key:'8'.repeat(64)},token)).status,409);
  const guestFinance=await (await call(customer+'/finance',undefined,payload.request_token)).json();
  assert.equal(guestFinance.amount_due_minor,550);assert.equal(guestFinance.events.length,1);
  assert.equal((await call('/merchant/finance')).status,200);
  assert.equal((await call('/track-finance')).status,200);
  assert.equal((await call('/assets/finance.js')).status,200);
  // A separate returned delivery has its own immutable failure and receipt.
  await db.prepare("UPDATE inventory_stock SET on_hand=1,revision=revision+1 WHERE business_id=?").bind(b).run();
  const returned=await call(shop+'/orders',{...payload,request_token:'7'.repeat(64)});assert.equal(returned.status,201,await returned.clone().text());const ro=await returned.json();
  const rp='/api/v1/businesses/'+b+'/orders/'+ro.id;
  await acceptTrackedOrder(db,token,b,ro.id,branch,1);
  await advanceDeliveryOrder(db,token,b,ro.id,'in_progress',2);
  await advanceDeliveryOrder(db,token,b,ro.id,'ready',3);
  await advanceDeliveryProgress(db,token,b,ro.id,'ready',1);
  const body={expected_revision:4,expected_fulfilment_revision:4,returned_to_stock:true,reason:'Returned to branch'};
  assert.equal((await call(rp+'/compensate',body,token)).status,409);
  await advanceDeliveryProgress(db,token,b,ro.id,'dispatched',2,{zone_destination_verified:true});
  await advanceDeliveryProgress(db,token,b,ro.id,'delivery_failed',3,{reason_code:'recipient_unavailable'});
  const races=await Promise.all([1,2,3].map(()=>call(rp+'/compensate',body,token)));
  assert.equal(races.filter(x=>x.status===200).length,1,JSON.stringify(await Promise.all(races.map(x=>x.clone().text()))));
  assert.equal(races.filter(x=>x.status===409).length,2);
  assert.equal(await db.prepare('SELECT SUM(on_hand) n FROM inventory_stock').first('n'),2);
  assert.equal(await db.prepare('SELECT state FROM pcom_fulfilment_progress WHERE order_id=?').bind(ro.id).first('state'),'cancelled');
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM pcom_fulfilment_events WHERE order_id=? AND state='cancelled'").bind(ro.id).first('n'),1);

});
