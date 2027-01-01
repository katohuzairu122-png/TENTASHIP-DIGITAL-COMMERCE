// TCDC-CUSTOMER-ORDER-R01 block 7: black-box security probes of the customer ordering surface against the LOCAL synthetic Worker (loopback only).
// Usage: node scripts/customer_order_security.mjs <serve-log-file> <out.json>. PASS = control held. FAIL = control missing (exit 1). NOTE = observation, never fails.
// This is a regression probe set written by the implementer, NOT an independent penetration test.
import {readFileSync,writeFileSync} from 'node:fs';
const lines=readFileSync(process.argv[2],'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const world=lines[0],seeded=lines.find(l=>l.catalogue&&l.entries);const base=world.base,biz=world.business,rows=[];let failed=0;
const rec=(kind,key,label,ok,detail='')=>{rows.push({kind,key,label,ok:!!ok,detail});if(kind==='PASS'&&!ok)failed++;console.log((kind==='NOTE'?'NOTE ':ok?'PASS ':'FAIL ')+key+' '+label+(detail?' — '+detail:''))};
const check=(key,label,ok,detail)=>rec('PASS',key,label,ok,ok?'':detail);const note=(key,label,detail)=>rec('NOTE',key,label,true,detail);
const f=async(p,o={})=>{let r;for(let i=0;i<3;i++){try{r=await fetch(base+p,{redirect:'manual',...o});break}catch(e){if(i===2)throw e}}// a server that rejects an oversized body early may close the kept-alive socket; retry is a harness artifact, not a product finding
 const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{}return {s:r.status,h:r.headers,t,j}};
const J=(p,m,b,tok,extra={})=>f(p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{}),...extra},body:b===undefined?undefined:(typeof b==='string'?b:JSON.stringify(b))});
const hex=n=>[...crypto.getRandomValues(new Uint8Array(n))].map(b=>b.toString(16).padStart(2,'0')).join('');
const shop=await f('/shop/'+biz);const endpoint=/data-basket-endpoint="([^"]+)"/.exec(shop.t)?.[1],version=Number(/data-version="(\d+)"/.exec(shop.t)?.[1]);
check('setup','menu exposes a quote endpoint and version',endpoint&&version,shop.s);
const entry=seeded.entries['Butter croissant'],ordersUrl=endpoint.replace(/\/quote$/,'/orders');
const line=(q=1,id=entry)=>({entry_id:id,variant_sku:null,quantity:q});
// --- estimate integrity
const q1=await J(endpoint,'POST',{version,lines:[line(2)],mode:'collection'});check('quote-ok','a normal estimate is accepted',q1.s===200,q1.s+' '+q1.t.slice(0,120));
const unit=750;const q2=await J(endpoint,'POST',{version,lines:[{...line(2),price_minor:1,unit_price:1,subtotal_minor:1}],mode:'collection'});
check('quote-tamper','client-supplied price fields are rejected or ignored; the server total is unchanged',q2.s>=400||JSON.stringify(q2.j?.totals)===JSON.stringify(q1.j?.totals),q2.s+' '+q2.t.slice(0,160));
for(const [k,body] of [['zero-qty',{version,lines:[line(0)]}],['negative-qty',{version,lines:[line(-1)]}],['huge-qty',{version,lines:[line(1e9)]}],['fraction-qty',{version,lines:[line(1.5)]}],['unknown-item',{version,lines:[line(1,'f'.repeat(32))]}],['duplicate-lines',{version,lines:[line(1),line(1)]}],['stale-version',{version:version+99,lines:[line(1)]}],['no-lines',{version,lines:[]}],['string-qty',{version,lines:[line('2')]}]])
 {const r=await J(endpoint,'POST',body);check('quote-'+k,'estimate refuses '+k.replace('-',' '),r.s>=400&&r.s<500,r.s+' '+r.t.slice(0,100));}
// --- order submission
const consentOf=q=>({settings_revision:q.j.checkout.settings_revision,payment_method:q.j.checkout.payment_method,currency:q.j.checkout.currency,amount_minor:q.j.checkout.amount_minor,accepted:true});
const goodOrder=(tok,q=q1)=>({version,lines:[line(2)],mode:'collection',consent:consentOf(q),customer_name:'Synthetic Probe',customer_phone:'+256700000001',delivery_destination:'',request_token:tok});
const hasCheckout=!!q1.j?.checkout;note('checkout-mode','this storefront returns a checkout block',String(hasCheckout));
const t1=hex(32);
const noConsent=await J(ordersUrl,'POST',{...goodOrder(t1),consent:undefined});check('order-no-consent','an order without consent is refused',noConsent.s>=400&&noConsent.s<500,noConsent.s+' '+noConsent.t.slice(0,120));
const badAmt=await J(ordersUrl,'POST',{...goodOrder(t1),consent:{...consentOf(q1),amount_minor:1}});check('order-bad-amount','an order whose consent amount was altered is refused',badAmt.s>=400&&badAmt.s<500,badAmt.s+' '+badAmt.t.slice(0,120));
const badTok=await J(ordersUrl,'POST',{...goodOrder('short')});check('order-weak-token','a short or guessable tracking key is refused',badTok.s>=400&&badTok.s<500,badTok.s+' '+badTok.t.slice(0,100));
const o1=await J(ordersUrl,'POST',goodOrder(t1));check('order-create','a valid order is created',o1.s===201,o1.s+' '+o1.t.slice(0,160));
const o1b=await J(ordersUrl,'POST',goodOrder(t1));check('order-idempotent','repeating the same submission returns the same order and creates no duplicate',(o1b.s===200||o1b.s===201)&&o1b.j?.id===o1.j?.id,o1b.s+' '+o1b.t.slice(0,120));
const o1c=await J(ordersUrl,'POST',{...goodOrder(t1),lines:[line(3)],consent:consentOf(await J(endpoint,'POST',{version,lines:[line(3)],mode:'collection'}))});check('order-idem-conflict','the same key with different content is refused',o1c.s===409||o1c.s===400,o1c.s+' '+o1c.t.slice(0,120));
check('order-no-secret-echo','the order response never echoes the private tracking key',!o1.t.includes(t1),'');
// --- tracking
const id=o1.j?.id;const trackUrl='/api/v1/public/orders/'+id;
const tOk=await J(trackUrl,'GET',undefined,t1);check('track-ok','the right key shows the order',tOk.s===200,tOk.s);
const t2=hex(32);await J(ordersUrl,'POST',goodOrder(t2));
for(const [k,tok,u] of [['no-key',null,trackUrl],['wrong-key',hex(32),trackUrl],['other-order-key',t2,trackUrl],['malformed-key','x',trackUrl],['guessed-id',t1,'/api/v1/public/orders/'+'0'.repeat(32)]]){const r=await J(u,'GET',undefined,tok);check('track-'+k,'tracking refuses '+k.replaceAll('-',' '),r.s>=400&&r.s<500&&!/Synthetic Probe|croissant/i.test(r.t),r.s+' '+r.t.slice(0,80));}
const qKey=await f(trackUrl+'?token='+t1);check('track-key-in-url','the private key in a URL query is NOT accepted',qKey.s>=400,qKey.s);
const wrong=await J(trackUrl,'GET',undefined,hex(32)),none=await J('/api/v1/public/orders/'+'0'.repeat(32),'GET',undefined,hex(32));
check('track-uniform','wrong key and unknown id give the same status (no order-existence oracle)',wrong.s===none.s,wrong.s+' vs '+none.s);
const cancelBad=await J(trackUrl+'/cancel','POST',{expected_revision:1},hex(32));check('cancel-wrong-key','cancelling with the wrong key is refused',cancelBad.s>=400&&cancelBad.s<500,cancelBad.s);
// --- headers
for(const [k,p,tok] of [['menu','/shop/'+biz],['track-page','/track-order'],['track-api',trackUrl,t1],['quote-api',endpoint]]){const r=k==='quote-api'?await J(endpoint,'POST',{version,lines:[line(1)]}):await J(p,'GET',undefined,tok);
 const h=Object.fromEntries(r.h);check('hdr-nosniff-'+k,k+' sets X-Content-Type-Options: nosniff',/nosniff/i.test(h['x-content-type-options']||''),JSON.stringify(h['x-content-type-options']));
 if(k==='menu'||k==='track-page')check('hdr-csp-'+k,k+' sets a Content-Security-Policy without unsafe-eval',!!h['content-security-policy']&&!/unsafe-eval/.test(h['content-security-policy']),h['content-security-policy']||'missing');
 if(k==='track-api'||k==='quote-api'||k==='track-page')check('hdr-nostore-'+k,k+' is not cached (no-store)',/no-store/i.test(h['cache-control']||''),h['cache-control']||'missing');
 if(k==='track-page')check('hdr-referrer',k+' sends no referrer (header or meta tag)',/no-referrer|same-origin|strict-origin/.test(h['referrer-policy']||'')||/<meta name="referrer" content="no-referrer"/.test(r.t),h['referrer-policy']||'missing');}
// --- merchant boundary
const anon=await f('/api/v1/businesses/'+biz+'/orders');check('merchant-anon','merchant order list refuses anonymous callers',anon.s===401||anon.s===403,anon.s);
const badTokMerchant=await J('/api/v1/businesses/'+biz+'/orders','GET',undefined,hex(32));check('merchant-bad-token','merchant order list refuses a made-up token',badTokMerchant.s===401||badTokMerchant.s===403,badTokMerchant.s);
const oe='other-'+hex(4)+'@example.invalid',opw='synthetic-other-password';
const other=await J('/api/v1/pcom/register','POST',{account_name:'Other owner',phone:'+256000000002',business_name:'Other Shop',legal_identity:'individual',workspace:'personal',operating_model:'home',activity:'products',country:'UG',timezone:'Africa/Kampala',request_key:hex(16),email:oe,password:opw});
const olog=other.s===201?await J('/api/v1/auth/login','POST',{email:oe,password:opw}):null,otk=olog?.j?.access_token;
if(otk){const ob=other.j.profile.id,mine=await J('/api/v1/businesses/'+ob+'/orders','GET',undefined,otk);check('tenant-own-ok','a second merchant can read their own (empty) order list',mine.s===200,mine.s);
 for(const [k,u,m,b] of [['list','/api/v1/businesses/'+biz+'/orders','GET'],['detail','/api/v1/businesses/'+biz+'/orders/'+id,'GET'],['accept','/api/v1/businesses/'+biz+'/orders/'+id+'/transition','POST',{state:'accepted',expected_revision:1,branch_id:world.branch}],['overview','/api/v1/businesses/'+biz+'/overview','GET'],['stock','/api/v1/businesses/'+biz+'/branches/'+world.branch+'/inventory','GET'],['catalogues','/api/v1/businesses/'+biz+'/catalogues','GET']]){const r=await J(u,m,b,otk);check('tenant-'+k,'another merchant cannot '+k+' this business ('+m+')',(r.s===403||r.s===404)&&!/Synthetic Probe|croissant/i.test(r.t),r.s+' '+r.t.slice(0,80));}}
if(otk){const mtk=(await J('/api/v1/auth/login','POST',{email:world.email,password:world.password})).j?.access_token;const ord=await J('/api/v1/businesses/'+biz+'/orders/'+id,'GET',undefined,mtk);
 const acc=await J('/api/v1/businesses/'+biz+'/orders/'+id+'/transition','POST',{state:'accepted',expected_revision:ord.j?.revision,branch_id:world.branch},mtk);note('owner-accept','control: the owner accepts the order',String(acc.s));
 const body=()=>({action:'offline_receipt',amount_minor:100,currency:ord.j?.currency||'KWD',request_key:hex(32)});
 const cross=await J('/api/v1/businesses/'+biz+'/orders/'+id+'/finance','POST',body(),otk),own=await J('/api/v1/businesses/'+biz+'/orders/'+id+'/finance','POST',body(),mtk);
 check('tenant-finance-control','control: the same declaration is valid for the owner (proves the request body is well formed)',own.s>=200&&own.s<300,own.s+' '+own.t.slice(0,100));
 const view=await J('/api/v1/businesses/'+biz+'/orders/'+id+'/finance','GET',undefined,mtk);note('finance-view','owner finance view after both attempts',view.t.slice(0,300));
 check('tenant-finance','another merchant cannot record a payment declaration on this business (refused, and only the owner declaration exists)',[403,404,409].includes(cross.s)&&(view.t.match(/offline_receipt/g)||[]).length===1,cross.s+' '+cross.t.slice(0,100)+' receipts='+(view.t.match(/offline_receipt/g)||[]).length);}
else note('cross-tenant','second merchant could not sign in for the cross-tenant probe',String(other.s)+' '+(olog?.s||''));
// --- body handling
const big=await f(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,lines:[line(1)],pad:'x'.repeat(300000)})});check('body-oversize','an oversized public body is refused',big.s===413||big.s===400,big.s);
const dup=await J(endpoint,'POST','{"version":'+version+',"version":'+version+',"lines":[]}');check('body-dup-keys','duplicate JSON keys are refused',dup.s===400,dup.s);
const notj=await f(endpoint,{method:'POST',headers:{'Content-Type':'text/plain'},body:'x'});check('body-content-type','a non-JSON content type is refused',notj.s>=400&&notj.s<500,notj.s);
const getOrders=await f(ordersUrl);check('method-get-orders','GET on the order-creation endpoint is not an order',getOrders.s>=400,getOrders.s);
// --- abuse
const burst=[];for(let i=0;i<60;i++)burst.push(J(endpoint,'POST',{version,lines:[line(1)]}).then(r=>r.s));const codes=await Promise.all(burst);const limited=codes.filter(c=>c===429).length;
note('rate-limit-estimate','60 rapid estimate requests from one loopback client',limited?limited+' were limited (429)':'none limited: estimates are read-only calculations and are not throttled by the application');
const spam=await Promise.all(Array.from({length:40},()=>J(ordersUrl,'POST',goodOrder(hex(32))).then(r=>r.s)));const made=spam.filter(c=>c===201).length;
check('order-rate-limit','a burst of 40 orders from one client is throttled (HTTP 429 after about 30 per 15 minutes per client address)',spam.some(c=>c===429),made+' accepted, none limited');
note('order-spam','per-client throttle only',made+' accepted, '+spam.filter(c=>c===429).length+' limited. The per-client limiter (auth_limits) is supplemented by per-business and global buckets and a trigger-enforced open-order cap per business (migration 0051, R02F); edge (Cloudflare) rate limiting is still not configured or verified.');
note('browser-storage','My orders keeps the private key in localStorage when ticked','a page-script attack (XSS) could read it; mitigated by escaped output, CSP and the ability to Forget. The box is ticked by default (Owner decision, R02); the customer is told, can opt out, remove one order, or forget all, and entries expire after 30 days');
writeFileSync(process.argv[3],JSON.stringify({rows,failed},null,1));
console.log(failed?`SECURITY PROBES: ${failed} FAILED`:'SECURITY PROBES: all controls held');process.exit(failed?1:0);
