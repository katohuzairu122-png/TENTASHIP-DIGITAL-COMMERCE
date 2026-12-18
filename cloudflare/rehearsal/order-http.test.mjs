import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createD1Application} from './application-d1.mjs';
const id=n=>n.toString(16).padStart(32,'0'),sha=s=>createHash('sha256').update(s).digest('hex');
test('D1 HTTP store order, existing merchant inbox and guest tracking',async t=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("disabled",{status:404})}}',compatibilityDate:'2025-04-01',host:'127.0.0.1',port:0,d1Databases:{DB:'order-http'}});
 t.after(()=>mf.dispose());const db=await mf.getD1Database('DB');
 for(const m of JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'})))await db.batch(m.statements.map(s=>db.prepare(s)));
 const [u,b,k,branch,e,i,other]=Array.from({length:7},(_,n)=>id(n+1)),ts=Math.floor(Date.now()/1000),token='a'.repeat(43),secret='1'.repeat(64);
 const snapshot={id:k,name:'Shop',entries:[{id:e,kind:'product',name:'Synthetic item',details:{price:{currency:'USD',amount_minor:200,discount_minor:null,bulk:[]},variants:[]}}]};
 await db.batch([
  db.prepare('INSERT INTO users VALUES (?,?,?,?)').bind(u,'owner@example.invalid','synthetic',ts),
  db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(b,'Merchant',ts),
  db.prepare('INSERT INTO businesses VALUES (?,?,?)').bind(other,'Other',ts),
  db.prepare("INSERT INTO memberships VALUES (?,?,'owner',NULL)").bind(b,u),
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token),u,ts+3600),
  db.prepare('INSERT INTO branches VALUES (?,?,?,?)').bind(branch,b,'Branch','UTC'),
  db.prepare("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,'general','published',1)").bind(k,b,'Catalogue'),
  db.prepare("INSERT INTO catalogue_versions VALUES (?,?,1,?,?,?)").bind(b,k,JSON.stringify(snapshot),ts,u),
  db.prepare("INSERT INTO catalogue_entries VALUES (?,?,?,'product','Synthetic item',NULL)").bind(e,b,k),
  db.prepare("INSERT INTO inventory_items VALUES (?,?,?,?,?,'{}')").bind(i,b,k,e,''),
  db.prepare('INSERT INTO inventory_stock(business_id,branch_id,item_id,on_hand) VALUES (?,?,?,4)').bind(b,branch,i),
  db.prepare('INSERT INTO order_settings VALUES (?,?,1)').bind(b,k)
 ]);
 const app=createD1Application({db,custody:randomBytes(32),environment:'test',origin:()=> 'fixture'});
 const server=createServer(async(req,res)=>{try{const input=new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})});const r=await app(input);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(503);res.end();}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port,call=(p,d,t)=>fetch(base+p,{method:d===undefined?'GET':'POST',headers:{...(t?{Authorization:'Bearer '+t}:{}),...(d===undefined?{}:{'Content-Type':'application/json'})},...(d===undefined?{}:{body:typeof d==='string'?d:JSON.stringify(d)})});
 const store='/api/v1/public/commerce/store/'+k,merchant='/api/v1/businesses/'+b+'/orders',basket={version:1,lines:[{entry_id:e,variant_sku:null,quantity:2}]};
 assert.equal((await call(store+'/quote','{"version":1,"lines":[{"entry_id":"'+e+'","quantity":1,"quantity":2,"variant_sku":null}]}')).status,400);
 const estimate=await call(store+'/quote',basket);assert.equal(estimate.status,200);assert.equal((await estimate.json()).totals[0].amount_minor,400);
 const created=await call(store+'/orders',{...basket,request_token:secret});assert.equal(created.status,201);const o=await created.json();
 assert.equal((await call(store+'/orders',{...basket,request_token:secret})).status,200);
 const guest='/api/v1/public/orders/'+o.id;
 assert.equal((await call(guest,undefined,'2'.repeat(64))).status,404);
 assert.equal((await call(merchant,undefined)).status,401);
 assert.equal((await call('/api/v1/businesses/'+other+'/orders',undefined,token)).status,404);
 const list=await call(merchant,undefined,token);assert.equal(list.status,200);const item=(await list.json()).items[0];assert.equal(item.estimate.lines[0].name,'Synthetic item');assert.equal(item.request_hash,undefined);
 for(const p of ['/merchant/orders','/track-order','/assets/orders.js','/assets/track.js','/assets/storefront.css'])assert.equal((await call(p)).status,200,p);
 assert.equal((await call('/assets/../institutional-mfa-d1.mjs')).status,404);
 if(process.env.TCDC_D1_BROWSER==='1'){
   const py=String.raw`import sys
from playwright.sync_api import sync_playwright, expect
base,b,token,branch,order,secret=sys.argv[1:]
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 page=browser.new_page()
 page.goto(base+'/merchant/orders')
 page.locator('#business').fill(b)
 page.locator('#session').fill(token)
 page.locator('#branch').fill(branch)
 page.locator('#connect').click()
 expect(page.locator('#inbox')).to_contain_text('Synthetic item')
 page.get_by_role('button',name='accepted',exact=True).click()
 expect(page.locator('#inbox h2')).to_contain_text('accepted')
 page.goto(base+'/track-order')
 page.locator('#reference').fill(order)
 page.locator('#secret').fill(secret)
 page.locator('#refresh').click()
 expect(page.locator('#status')).to_contain_text('accepted')
 browser.close()
`;
   await promisify(execFile)('python',['-c',py,base,b,token,branch,o.id,secret],{timeout:60000});
 }else{
   const accepted=await call(merchant+'/'+o.id+'/transition',{state:'accepted',branch_id:branch,expected_revision:1},token);
   assert.equal(accepted.status,200,await accepted.clone().text());
 }
 assert.equal((await (await call(guest,undefined,secret)).json()).state,'accepted');
 assert.equal((await call(guest+'/cancel',{expected_revision:2},secret)).status,409);
 assert.equal((await (await call(guest+'/alerts',undefined,secret)).json()).items.length,0);
 assert.equal(await db.prepare('SELECT on_hand FROM inventory_stock WHERE item_id=?').bind(i).first('on_hand'),2);
 const s2='3'.repeat(64),second=await (await call(store+'/orders',{...basket,request_token:s2})).json(),cancel='/api/v1/public/orders/'+second.id+'/cancel';
 assert.equal((await (await call(cancel,{expected_revision:1},s2)).json()).state,'cancelled');
 assert.equal((await call(cancel,{expected_revision:1},s2)).status,200);
 assert.equal(await db.prepare("SELECT COUNT(*) n FROM commerce_order_events WHERE order_id=? AND state='cancelled'").bind(second.id).first('n'),1);
});
