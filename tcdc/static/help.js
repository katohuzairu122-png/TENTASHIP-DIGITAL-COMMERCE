'use strict';(()=>{
// Customer Help and safety: reports, cases, announcements and versioned policy previews. Credentials (order key, case key) stay in this tab's
// memory/sessionStorage and are sent only in an Authorization header, never in a URL. All server text is rendered as text.
const $=id=>document.getElementById(id),CASE='tcdc-case',ORDER='tcdc-order-track';
const SECTIONS=['home','report-business','report-order','report-booking','case','contact','terms','privacy','merchant-terms','prohibited','country-addendum','procedures'];
const ERR={rate_limited_or_unavailable:'Too many requests. Please wait a minute and try again.',not_found:'We could not find that. Check the reference and key.',dispute_exists:'A case already exists for this order or booking.',report_unavailable:'That business or product is not currently listed.',dispute_stale:'This case changed. Refresh and try again.',invalid_report:'Please check the details.',invalid_dispute:'Please check the details.'};
const say=m=>{$('status').textContent=m};
function el(t,x,c){const n=document.createElement(t);if(x!=null)n.textContent=x;if(c)n.className=c;return n}
function read(k){try{return JSON.parse(sessionStorage.getItem(k)||'null')}catch{return null}}
function keep(k,v){try{sessionStorage.setItem(k,JSON.stringify(v))}catch{}}
async function call(path,method,body,key){
  const r=await fetch(path,{method,headers:{...(key?{Authorization:'Bearer '+key}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const d=await r.json().catch(()=>null);if(!r.ok)throw Error(ERR[d&&d.error]||'Something went wrong. Please try again.');return d;
}
function show(){
  const h=(location.hash||'#home').slice(1),name=SECTIONS.includes(h)?h:'home';
  for(const s of SECTIONS)$(s).hidden=s!==name;
  const legal=['terms','privacy','merchant-terms','prohibited','country-addendum','procedures'].includes(name);$('draft-banner').hidden=!legal&&name!=='home';
  if(name==='report-order'){const o=read(ORDER);if(o){$('ro-id').value=o.id;$('ro-key').value=o.secret;$('ro-who').textContent='Using the order you are viewing in this tab.'}}
  if(name==='case'){const c=read(CASE);if(c&&!$('cs-id').value){$('cs-id').value=c.id;$('cs-key').value=c.key}}
  $(name).querySelector('h1,h2').setAttribute('tabindex','-1');$(name).querySelector('h1,h2').focus({preventScroll:false});
}
function render(d,id,key){
  $('case-view').hidden=false;$('cv-status').textContent='Status: '+d.status.replaceAll('_',' ');$('cv-next').textContent=d.next;$('cv-notice').textContent=d.notice;
  const ol=$('cv-events');ol.replaceChildren();const WHO={customer:'You',merchant:'The business',administrator:'Tentaship administrator'};
  for(const e of d.events){const li=el('li');li.append(el('strong',WHO[e.actor]+': '),document.createTextNode(e.body),el('span',' · '+new Date(e.created_at*1000).toISOString().slice(0,16).replace('T',' ')+' UTC','note'));ol.append(li)}
  const a=$('cv-actions');a.replaceChildren();
  if(['open','merchant_responded'].includes(d.status)){const b=el('button','Ask an administrator to review');b.type='button';b.onclick=()=>act(id,key,{action:'escalate',expected_revision:d.revision});a.append(b)}
  if(['open','merchant_responded','escalated'].includes(d.status)){
    const f=el('form'),t=el('textarea');t.maxLength=1000;t.rows=3;t.required=true;t.setAttribute('aria-label','Add a message');const s=el('button','Add message');s.type='submit';f.append(t,s);f.onsubmit=e=>{e.preventDefault();act(id,key,{action:'message',body:t.value,expected_revision:d.revision})};a.append(f);
    const c=el('button','Close this case');c.type='button';c.onclick=()=>{if(confirm('Close this case? You will not be able to add messages.'))act(id,key,{action:'close',expected_revision:d.revision})};a.append(c)}
}
async function open(id,key){try{const d=await call('/api/v1/public/disputes/'+id,'GET',null,key);keep(CASE,{id,key});render(d,id,key);paintCard(d);say('')}catch(e){$('case-view').hidden=true;say(e.message)}}
function paintCard(d){const c=$('case-card');c.hidden=false;$('cc-ref').textContent='Case '+d.reference;$('cc-status').textContent=STATUS[d.status]||d.status;$('cc-next').textContent='Next: '+d.next}
const STATUS={open:'Waiting for the business',merchant_responded:'Merchant response received',escalated:'With a Tentaship administrator',resolved:'Outcome recorded',closed:'Closed'};
async function act(id,key,body){try{const d=await call('/api/v1/public/disputes/'+id,'POST',body,key);render(d,id,key);say('Updated.')}catch(e){say(e.message)}}
async function submitCase(kind,prefix){
  try{const d=await call('/api/v1/public/disputes','POST',{kind,subject_id:$(prefix+'-id').value.trim(),tracking_key:$(prefix+'-key').value.trim(),reason:$(prefix+'-reason').value,detail:$(prefix+'-detail').value},null);
    keep(CASE,{id:d.id,key:d.case_key});location.hash='#case';$('case-new').hidden=false;$('cn-id').textContent=d.id;$('cn-key').textContent=d.case_key;$('cs-id').value=d.id;$('cs-key').value=d.case_key;await open(d.id,d.case_key);say(d.key_notice)}catch(e){say(e.message)}
}
$('f-report').onsubmit=async e=>{e.preventDefault();try{const body={business_id:$('rb-id').value.trim(),reason:$('rb-reason').value,detail:$('rb-detail').value};const item=$('rb-item').value.trim();if(item)body.entry_id=item;const d=await call('/api/v1/public/reports','POST',body);say(d.message);e.target.reset()}catch(x){say(x.message)}};
$('f-order').onsubmit=e=>{e.preventDefault();submitCase('order','ro')};
$('f-booking').onsubmit=e=>{e.preventDefault();submitCase('booking','rk')};
$('f-case').onsubmit=e=>{e.preventDefault();$('case-new').hidden=true;open($('cs-id').value.trim(),$('cs-key').value.trim())};
addEventListener('hashchange',show);
// Prefill from a "Report this business" link: /help?business=<id>&item=<id>#report-business (identifiers only).
const q=new URLSearchParams(location.search);if(/^[a-f0-9]{32}$/.test(q.get('business')||''))$('rb-id').value=q.get('business');if(/^[a-f0-9]{32}$/.test(q.get('item')||''))$('rb-item').value=q.get('item');
show();
{const c=read(CASE);if(c)call('/api/v1/public/disputes/'+c.id,'GET',null,c.key).then(paintCard).catch(()=>{});}
fetch('/api/v1/public/announcements',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{const box=$('announcements');for(const a of(d&&d.items)||[]){const p=el('div',null,'panel');p.setAttribute('role','note');p.append(el('strong',a.title),el('p',a.body));box.append(p)}}).catch(()=>{});
})();
