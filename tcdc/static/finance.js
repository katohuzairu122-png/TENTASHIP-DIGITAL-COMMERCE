'use strict';(()=>{const $=id=>document.getElementById(id),KEY='tcdc-order-track';
function el(t,x){const n=document.createElement(t);n.textContent=x;return n}
const merchant=location.pathname==='/merchant/finance';
if(merchant){$('pay-card').hidden=true;$('merchant-note').hidden=false;return}
let v=null;try{v=JSON.parse(sessionStorage.getItem(KEY)||'null')}catch{}
if(!v||!/^[a-f0-9]{32}$/.test(v.id||'')||!/^[a-f0-9]{64}$/.test(v.secret||'')){$('pay-sub').textContent='Open your order first, then choose View payment summary.';return}
const fmt=(n,c,d)=>c+' '+(n/10**d).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g,',');
fetch('/api/v1/public/orders/'+v.id+'/finance',{headers:{Authorization:'Bearer '+v.secret},cache:'no-store'}).then(r=>r.ok?r.json():Promise.reject()).then(async f=>{
  const o=await fetch('/api/v1/public/orders/'+v.id,{headers:{Authorization:'Bearer '+v.secret},cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  const d=f.minor_unit_digits,rows=$('pay-rows'),add=(k,x,b)=>{const r=document.createElement('div');if(b)r.className='strong';r.append(el('dt',k),el('dd',x));rows.append(r)};
  $('pay-sub').textContent=(o?.business_name||'Your business')+' · Order #'+f.order_id.slice(0,8).toUpperCase();
  add('Product subtotal',fmt(f.subtotal_minor,f.currency,d));add('Delivery',f.delivery_fee_minor?fmt(f.delivery_fee_minor,f.currency,d):'None');
  add('Total amount',fmt(f.amount_due_minor,f.currency,d),true);
  add('Payment method',f.fulfilment.mode==='delivery'?'Cash on delivery':f.fulfilment.mode==='collection'?'Cash on collection':'Agreed with the business');
  const net=f.net_declared_minor,st=f.declared_refunded_minor>0?'Refund recorded by the business':net>=f.amount_due_minor&&f.amount_due_minor>0?'Payment recorded by the business':net>0?'Part payment recorded by the business':['cancelled','rejected'].includes(f.order_state)?'No payment due':'Awaiting payment';
  add('Payment status',st);rows.hidden=false;$('pay-note').hidden=false;
  const ul=$('pay-events');for(const e of f.events)ul.append(el('li',(e.event_kind==='offline_refund'?'Refund recorded: ':'Payment recorded: ')+fmt(e.amount_minor,f.currency,d)+' · '+new Date(e.created_at*1000).toLocaleDateString()));
}).catch(()=>{$('pay-sub').textContent='Payment summary unavailable for this order.'});
})();
