import {test} from 'node:test';
import {approve,approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {submitStoreOrder,submitCollectionCheckout,advanceCollectionOrder,advanceCollectionProgress} from './order-submit-d1.mjs';
import {acceptTrackedOrder} from './order-allocation-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('actual D1 schema: store submit, checkout consent, allocation and collection handover',async t=>{
  const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'order-submit'}});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
  const [u,b,k,branch,e,i]=Array.from({length:6},(_,i)=>id(i+1));
  const ts=Math.floor(Date.now()/1000),token='a'.repeat(43);
  const snapshot={id:k,name:'Shop',industry:'general',groups:[],collection_entries:[],enabled_modes:['display'],entries:[{id:e,kind:'product',name:'Item',category_id:null,details:{price:{currency:'USD',amount_minor:200,discount_minor:150,bulk:[{min_quantity:2,unit_amount_minor:100}]},variants:[]}}]};
  await db.batch([
    db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
    db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
    db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
    db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
    db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
    db.prepare('INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)').bind(b,k,JSON.stringify(snapshot),ts,u),
    db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Item',NULL)").bind(e,b,k),
    db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(i,b,k,e,''),
    db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,4)').bind(b,branch,i),
    db.prepare('INSERT INTO order_settings VALUES (?,?,1)').bind(b,k)
  ]);
  const payload={version:1,lines:[{entry_id:e,variant_sku:null,quantity:2}],request_token:'1'.repeat(64)};
  await db.prepare('UPDATE platform_controls SET orders_paused=1 WHERE id=1').run();
  await assert.rejects(submitStoreOrder(db,k,payload,'fixture'),/order_unavailable/);
  await db.prepare('UPDATE platform_controls SET orders_paused=0 WHERE id=1').run();
  const r=await Promise.all([submitStoreOrder(db,k,payload,'fixture'),submitStoreOrder(db,k,payload,'fixture')]);
  assert.equal(r.filter(x=>x.created).length,1);
  assert.equal(r[0].id,r[1].id);
  assert.equal(r[0].estimate.totals[0].amount_minor,200);
  await assert.rejects(submitStoreOrder(db,k,{...payload,lines:[{...payload.lines[0],quantity:1}]},'fixture'),/idempotency_conflict/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_order_events').first('n'),1);
  await db.batch([
    db.prepare("INSERT INTO pcom_profiles(business_id,legal_identity,workspace,operating_model,activity,country,revision,contact_review,identity_review,eligibility_review,publication,orders) VALUES (?,'individual','personal','home','products','UG',1,1,1,1,1,1)").bind(b),
    approveStatement(db,b),
    db.prepare("INSERT INTO pcom_storefronts VALUES (?,?,1,'synthetic-shop',?)").bind(b,k,ts),
    db.prepare('INSERT INTO pcom_checkout_settings VALUES (?,1,1,0,?)').bind(b,ts)
  ]);
  await assert.rejects(submitStoreOrder(db,k,{...payload,request_token:'2'.repeat(64)},'fixture'),/order_unavailable/);
  const checkout={...payload,request_token:'3'.repeat(64),mode:'collection',customer_name:'Synthetic customer',customer_phone:'+256000000000',delivery_destination:'',consent:{accepted:true,settings_revision:1,payment_method:'cash_on_collection',currency:'USD',amount_minor:200}};
  await assert.rejects(submitCollectionCheckout(db,b,{...checkout,consent:{...checkout.consent,amount_minor:199}},'fixture'),/checkout_terms_changed/);
  await db.prepare("CREATE TRIGGER checkout_test_fail BEFORE INSERT ON pcom_fulfilment_events BEGIN SELECT RAISE(ABORT,'test rollback'); END").run();
  await assert.rejects(submitCollectionCheckout(db,b,checkout,'fixture'));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM commerce_orders').first('n'),1);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM pcom_checkout_orders').first('n'),0);
  await db.prepare('DROP TRIGGER checkout_test_fail').run();
  const order=await submitCollectionCheckout(db,b,checkout,'fixture');
  assert.equal(order.created,true);
  assert.equal((await submitCollectionCheckout(db,b,checkout,'fixture')).created,false);
  assert.equal((await acceptTrackedOrder(db,token,b,order.id,branch,1)).state,'accepted');
  await advanceCollectionOrder(db,token,b,order.id,'in_progress',2);
  await advanceCollectionOrder(db,token,b,order.id,'ready',3);
  await assert.rejects(advanceCollectionOrder(db,token,b,order.id,'fulfilled',4),/order_unavailable/);
  await advanceCollectionProgress(db,token,b,order.id,'ready',1);
  await advanceCollectionProgress(db,token,b,order.id,'completed',2);
  assert.equal((await advanceCollectionOrder(db,token,b,order.id,'fulfilled',4)).state,'fulfilled');
  assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(i).first('on_hand'),2);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM pcom_fulfilment_events').first('n'),3);
});
