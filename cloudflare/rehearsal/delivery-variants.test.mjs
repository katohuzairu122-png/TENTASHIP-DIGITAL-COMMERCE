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
    db.prepare("INSERT INTO pcom_storefronts VALUES (?,?,1,'delivery-shop',?)").bind(b,k,ts),
    db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,0,1,?)').bind(b,ts),
    db.prepare('INSERT INTO delivery_zone_revisions VALUES (?,1,?,?,?)').bind(b,zones,u,ts)
  ]);
  const payload={version:1,lines:[{entry_id:e,variant_sku:'BLUE',quantity:1},{entry_id:e,variant_sku:'RED',quantity:1}],request_token:'1'.repeat(64),mode:'delivery',customer_name:'Synthetic customer',customer_phone:'+256000000000',delivery_destination:'Synthetic address',zone_code:'near',consent:{accepted:true,settings_revision:1,payment_method:'cash_on_delivery',currency:'USD',amount_minor:550,zone_code:'near'}};
  await assert.rejects(submitDeliveryCheckout(db,b,{...payload,consent:{...payload.consent,amount_minor:500}},'fixture'),/checkout_terms_changed/);
  await assert.rejects(submitDeliveryCheckout(db,b,{...payload,zone_code:'unknown'},'fixture'),/delivery_zone_unavailable/);
  const o=await submitDeliveryCheckout(db,b,payload,'fixture');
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
  await advanceDeliveryProgress(db,token,b,o.id,'ready',1);
  await assert.rejects(advanceDeliveryProgress(db,token,b,o.id,'dispatched',2),/delivery_unavailable/);
  await advanceDeliveryProgress(db,token,b,o.id,'dispatched',2,{zone_destination_verified:true});
  await advanceDeliveryProgress(db,token,b,o.id,'delivery_failed',3,{reason_code:'recipient_unavailable'});
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM pcom_delivery_failures').first('n'),1);
  await advanceDeliveryProgress(db,token,b,o.id,'dispatched',4,{zone_destination_verified:true});
  await advanceDeliveryProgress(db,token,b,o.id,'completed',5);
  assert.equal((await advanceDeliveryOrder(db,token,b,o.id,'fulfilled',4)).state,'fulfilled');
});
