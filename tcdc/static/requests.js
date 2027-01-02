'use strict';(()=>{
const $=id=>document.getElementById(id),L=TCDC_I18N.tr;let catalogue=null,revision=null,tracking=null,pending=null,requestPosting=false,requestFinished=false;const match=location.pathname.match(/^\/requests\/(store|q)\/([a-f0-9]{32})$/),api=match?'/api/v1/public/commerce/'+match[1]+'/'+match[2]+'/requests':null;
async function call(url,method='GET',data=null,key=null){const res=await fetch(url,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(key?{Authorization:'Bearer '+key}:{})},...(data?{body:JSON.stringify(data)}:{})});const d=await res.json();if(!res.ok){const e=Error(d.error||'Request failed');e.status=res.status;throw e;}return d;}
function availableRequestModes(d){
 return d.modes.filter(m=>eligibleBranches(d,m).length>0&&(['appointment','table','room'].includes(m)||(m==='quote'&&d.entries.length>0)||(m==='product'&&d.entries.some(e=>e.kind==='product'))));
}
function eligibleBranches(d,mode){return ['appointment','table','room'].includes(mode)?d.branches.filter(b=>d.resources.some(r=>r.kind===mode&&r.branch_id===b.id)):d.branches;}
function options(id,rows){$(id).replaceChildren(...rows.map(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;return o;}));}
function updateVariant(){const entry=catalogue.entries.find(e=>e.id===$('entry').value);options('variant',entry?.variants.length?entry.variants.map(v=>[v,v]):[['',L('No variant')]]);const rule=entry?.quantity_rule;$('quantity-rule').textContent=rule&&(rule.minimum>1||rule.multiple>1)?`Minimum ${rule.minimum}; multiples of ${rule.multiple}.`:'';}
function bookingRule(){const resource=catalogue?.resources.find(r=>r.id===$('resource').value),r=resource?.booking_rule,max=resource?.max_capacity_units||1;$('capacity-fields').hidden=max<=1;$('capacity-units').max=String(max);$('capacity-units').value='1';$('capacity-units').disabled=max<=1;$('mobile-fields').hidden=r?.mode!=='mobile';const days=[L('Mon'),L('Tue'),L('Wed'),L('Thu'),L('Fri'),L('Sat'),L('Sun')],clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');$('booking-rule').textContent=r?`Allowed duration ${r.min_minutes}–${r.max_minutes} minutes. Weekly ${r.timezone||"UTC"} windows: ${r.windows.map(w=>days[w.day]+' '+clock(w.start_minute)+'–'+clock(w.end_minute)).join('; ')||'closed'}. ${r.mode?`Mode: ${r.mode}. Buffers: ${r.buffer_before} min before, ${r.buffer_after} min after. `:""}Closed dates: ${(r.closed_dates||[]).join(", ")||"none"}. Times entered below use your device time.`:'';}
function updateResource(){options('resource',catalogue.resources.filter(r=>r.kind===$('mode').value&&r.branch_id===$('branch').value).map(r=>[r.id,r.label]));bookingRule();}
function update(){const mode=$('mode').value,booking=['appointment','table','room'].includes(mode),previous=$('branch').value,branches=eligibleBranches(catalogue,mode);options('branch',branches.map(b=>[b.id,b.name]));if(branches.some(b=>b.id===previous))$('branch').value=previous;$('product').hidden=booking;$('booking').hidden=!booking;$('requirements-wrap').hidden=mode!=='quote';$('variant-wrap').hidden=false;$('quantity').max=mode==='quote'?1000000:100;$('contract-references').textContent=mode==='quote'?catalogue.entries.map(e=>e.name+': '+e.id+(e.variants.length?' (variants '+e.variants.join(', ')+')':'')).join(' | '):'';options('entry',catalogue.entries.filter(e=>mode!=='product'||e.kind==='product').map(e=>[e.id,e.name]));updateVariant();updateResource();}
let attendanceState=null;
function paintAttendance(){const I=TCDC_I18N;$('attendance-status').textContent=attendanceState?(attendanceState==='not_recorded'?I.t('att.guestNotRecorded'):I.t('att.guestRecorded',{state:I.t('att.'+attendanceState)}))+'. '+I.t('att.guestNote'):'';}
TCDC_I18N.onChange(paintAttendance);TCDC_I18N.mountSwitcher(document.getElementById('lang-slot'));
function paintRequestControls(){
 for(const [id,label] of [['request-back-menu','Back to menu'],['retry-request','Retry previous request'],['another-request','Start another request']])$(id).textContent=L(label);
 const advanced=$('contract-lines').closest('details')?.querySelector('summary');if(advanced)advanced.textContent=L('Multiple items (optional)');
}
TCDC_I18N.onChange(paintRequestControls);paintRequestControls();

if(match&&api){
 const back=$('request-back-menu');let href='/store/'+match[2];
 try{const ref=new URL(document.referrer);if(ref.origin===location.origin&&/^\/(?:shop|store)\/[a-f0-9]{32}(?:\/item\/[a-f0-9]{32})?$/.test(ref.pathname))href=ref.pathname;}catch{}
 back.href=href;back.hidden=false;
}

function resetTracking(){attendanceState=null;revision=null;tracking=null;$('authorize-order').hidden=true;$('conversion-status').textContent='';$('attendance-status').textContent='';$('accept').disabled=true;$('cancel').disabled=true;$('alerts').replaceChildren();}
async function track(action=null){const id=$('reference').value.trim().toLowerCase(),key=$('secret').value.trim().toLowerCase();if(!/^[a-f0-9]{32}$/.test(id)||!/^[a-f0-9]{64}$/.test(key))return $('status').textContent=L('Enter the complete reference and key.');try{if(action&&(!tracking||tracking.id!==id||tracking.key!==key||revision===null))throw Error(L('Refresh the request before changing it.'));$('accept').disabled=true;$('cancel').disabled=true;const d=await call('/api/v1/public/requests/'+id,action?'POST':'GET',action?{action,expected_revision:revision}:null,key);if(id!==$('reference').value.trim()||key!==$('secret').value.trim())return;revision=d.revision;tracking={id,key};$('status').textContent=L('Request ')+d.state+(d.hold?' — stock hold '+d.hold.state:'')+'. No payment taken.';paintCard(d,id,key).catch(()=>{});$('details').textContent=JSON.stringify({request:d.payload,starts_at:d.starts_at?new Date(d.starts_at*1000).toLocaleString():null,ends_at:d.ends_at?new Date(d.ends_at*1000).toLocaleString():null,offer:d.offer,hold:d.hold,history:d.history},null,2);$('accept').disabled=d.state!=='offered'||d.offer.expires_at<=Date.now()/1000;$('cancel').disabled=!['submitted','offered'].includes(d.state);$('authorize-order').hidden=!(d.kind==='quote'&&d.state==='accepted'&&!d.conversion);attendanceState=d.attendance?d.attendance.status:null;paintAttendance();$('conversion-status').textContent=d.conversion?.status==='converted'?L('Order reference: ')+d.conversion.order_id+' — use the same private tracking key on Track order.':d.conversion?.status==='authorized'?L('Order conversion authorized; awaiting merchant action.'):d.conversion?.status==='revoked'?L('Conversion authorization revoked.'):'';const alerts=await call('/api/v1/public/requests/'+id+'/alerts','GET',null,key);if(id!==$('reference').value.trim()||key!==$('secret').value.trim())return;$('alerts').replaceChildren(...alerts.items.map(a=>{const li=document.createElement('li');li.textContent=a.kind+' · '+a.state.replaceAll('_',' ')+' · '+new Date(a.due_at*1000).toLocaleString();return li;}));}catch(e){resetTracking();$('status').textContent=TCDC_I18N.errorText(e);}}
$('authorize-order').onclick=async()=>{if(!tracking)return;const {id,key}=tracking,btn=$('authorize-order');btn.disabled=true;try{const p='/api/v1/public/requests/'+id+'/conversion',v=await call(p,'GET',null,key);if(tracking?.id!==id||tracking?.key!==key)return;if(v.status!=='preview')throw Error(L('Refresh the request to see current conversion status.'));const t=v.estimate.totals[0],amount=(t.amount_minor/10**t.minor_unit_digits).toFixed(t.minor_unit_digits);if(!confirm(L('Authorize creation of an order for ')+t.currency+' '+amount+'? Merchant acceptance is required. No payment is taken.'))return;await call(p,'POST',{expected_revision:v.request_revision,amount_minor:t.amount_minor,currency:t.currency},key);if(tracking?.id===id&&tracking?.key===key)await track();}catch(e){if(tracking?.id===id&&tracking?.key===key)$('conversion-status').textContent=TCDC_I18N.errorText(e);}finally{btn.disabled=false;}};$('refresh').onclick=()=>track();$('accept').onclick=()=>track('accept');$('cancel').onclick=()=>track('cancel');for(const id of ['reference','secret'])$(id).oninput=()=>{resetTracking();$('details').textContent='';};
if(api)call(api).then(d=>{catalogue={...d,modes:availableRequestModes(d)};options('mode',catalogue.modes.map(k=>[k,({product:L('Product reservation'),appointment:L('Appointment'),table:L('Table booking'),room:L('Room booking'),quote:L('Quotation')})[k]]));options('branch',d.branches.map(b=>[b.id,b.name]));const requested=new URLSearchParams(location.hash.slice(1)).get('mode');if(catalogue.modes.includes(requested))$('mode').value=requested;$('new').hidden=false;$('submit').disabled=!catalogue.modes.length||!d.branches.length;update();if(!catalogue.modes.length)$('submission').textContent=L('No request modes enabled.');}).catch(e=>{$('new').hidden=false;$('submit').disabled=true;$('submission').textContent=TCDC_I18N.errorText(e);});
$('resource').onchange=bookingRule;$('mode').onchange=()=>update();$('branch').onchange=()=>updateResource();$('entry').onchange=()=>updateVariant();$('form').onsubmit=async ev=>{ev.preventDefault();if(!catalogue||!api||requestPosting||requestFinished)return;try{const kind=$('mode').value,branch_id=$('branch').value,details=kind==='quote'?($('contract-lines').value.trim()?{lines:JSON.parse($('contract-lines').value),requirements:$('requirements').value}:{entry_id:$('entry').value,quantity:Number($('quantity').value),requirements:$('requirements').value,variant_sku:$('variant').value||null}):kind==='product'?{entry_id:$('entry').value,variant_sku:$('variant').value||null,quantity:Number($('quantity').value)}:{resource_id:$('resource').value,starts_at:Math.floor(new Date($('start').value).getTime()/1000),ends_at:Math.floor(new Date($('end').value).getTime()/1000)};if(['appointment','table','room'].includes(kind)&&!$('capacity-fields').hidden){const units=Number($('capacity-units').value);if(!Number.isInteger(units)||units<1||units>Number($('capacity-units').max))throw Error(L('Choose a valid capacity amount.'));details.capacity_units=units;}if(kind==='appointment'&&!$('mobile-fields').hidden)details.mobile_destination={destination:$('mobile-address').value,phone:$('mobile-phone').value};const base={version:catalogue.version,kind,branch_id,details},fingerprint=JSON.stringify(base);
 if(!catalogue.modes.includes(kind)||!catalogue.branches.some(b=>b.id===branch_id))throw Error(L('Choose an available request type and branch.'));
 if(['appointment','table','room'].includes(kind)&&(!Number.isSafeInteger(details.starts_at)||!Number.isSafeInteger(details.ends_at)||details.ends_at<=details.starts_at||!catalogue.resources.some(r=>r.id===details.resource_id&&r.branch_id===branch_id&&r.kind===kind)))throw Error(L('Choose a resource and a valid start and end time.'));
 if(pending&&pending.fingerprint!==fingerprint){$('submission').textContent=L('The last request is unresolved. Retry it before starting another.');$('retry-request').hidden=false;return;}
 if(!confirm(L('Submit this request for business confirmation? No payment will be taken.')))return;
 if(!pending)pending={fingerprint,base,key:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};
 await executeRequest();
 }catch(e){$('submission').textContent=TCDC_I18N.errorText(e);}};
 async function executeRequest(){
  if(requestPosting||requestFinished||!pending)return;
  const attempt=pending;requestPosting=true;$('submit').disabled=true;$('retry-request').disabled=true;
  try{
   const d=await call(api,'POST',{...attempt.base,request_token:attempt.key});
   // Save the valid server reference before polling; a failed follow-up GET must not look like a failed submission.
   if(!/^[a-f0-9]{32}$/.test(d?.id))throw Error('invalid_response');
   $('reference').value=d.id;$('secret').value=attempt.key;keep(d.id,attempt.key);
   pending=null;requestFinished=true;$('form').hidden=true;$('retry-request').hidden=true;$('another-request').hidden=false;
   $('submission').textContent=L('Request submitted. Save the reference and private key below.');
   $('another-request').focus();$('mobile-address').value='';$('mobile-phone').value='';
   resetTracking();await track();
  }catch(e){
   // Definitive validation/authorization rejection permits correction. Ambiguous response retains the exact payload and key in this tab's memory.
   if(!requestFinished){if(!attempt.ambiguous&&[400,401,403,404,409,413,422,429].includes(e.status)){pending=null;$('retry-request').hidden=true;$('submission').textContent=TCDC_I18N.errorText(e);}
    else{attempt.ambiguous=true;$('retry-request').hidden=false;$('submission').textContent=L('The request outcome is uncertain. Retry the previous request with its original key before leaving this page.');}}
  }finally{requestPosting=false;$('submit').disabled=requestFinished||!catalogue?.modes.length||!catalogue?.branches.length;$('retry-request').disabled=false;}
 }
 $('retry-request').onclick=()=>executeRequest();
 $('another-request').onclick=()=>{if(!requestFinished||requestPosting)return;requestFinished=false;pending=null;$('form').reset();$('form').hidden=false;$('another-request').hidden=true;$('retry-request').hidden=true;$('submission').textContent='';update();$('submit').disabled=!catalogue?.modes.length||!catalogue?.branches.length;$('mode').focus();};


// Customer-facing "My requests" (session-only list of references held in this tab; keys never in URLs).
const MK='tcdc-requests',KIND={product:'Product reservation',appointment:'Appointment',table:'Table booking',room:'Room booking',quote:'Quotation'};
const LABEL={submitted:'Request sent',offered:'Quotation received',accepted:'Accepted',confirmed:'Confirmed',rejected:'Declined',cancelled:'Cancelled',expired:'Expired',completed:'Completed',converted:'Order created'};
function mine(){const out=[];try{out.push(...JSON.parse(sessionStorage.getItem(MK)||'[]'));for(let i=0;i<sessionStorage.length;i++){const k=sessionStorage.key(i);if(k.startsWith('tcdc-menu-req:'))for(const x of JSON.parse(sessionStorage.getItem(k)||'[]'))out.push({id:x.id,key:x.secret})}}catch{}const seen=new Set();return out.filter(x=>x&&/^[a-f0-9]{32}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.key)&&!seen.has(x.id)&&seen.add(x.id)).slice(0,10)}
function keep(id,key){const l=mine().filter(x=>x.id!==id);l.unshift({id,key});try{sessionStorage.setItem(MK,JSON.stringify(l.slice(0,10)))}catch{}}
function el(t,x,c){const n=document.createElement(t);if(x!=null)n.textContent=x;if(c)n.className=c;return n}
const money=(n,c)=>{try{const f=new Intl.NumberFormat(undefined,{style:'currency',currency:c});return f.format(n/10**f.resolvedOptions().maximumFractionDigits)}catch{return c+' '+n}};
async function paintCard(d,id,key){
  keep(id,key);$('myreq').hidden=false;const card=$('req-card');card.hidden=false;card.replaceChildren();
  const head=el('div',null,'oc-head'),left=el('div');left.append(el('strong',d.business_name||'Your business'),el('p',(KIND[d.kind]||'Request')+(d.subject_names?.length?' · '+d.subject_names.join(', '):''),'note'));
  const chip=el('span',LABEL[d.state]||d.state.replaceAll('_',' '),'chip chip-'+d.state);head.append(left,chip);card.append(head);
  if(d.starts_at)card.append(el('p','When: '+new Date(d.starts_at*1000).toLocaleString()+(d.ends_at?' – '+new Date(d.ends_at*1000).toLocaleTimeString():''),'note'));
  card.append(el('p','Reference: '+d.id,'note'));
  if(d.offer){const o=el('div',null,'req-offer');o.append(el('p','Quotation','note'),el('p',money(d.offer.amount_minor,d.offer.currency),'strong'),el('p',d.offer.terms),el('p','Valid until '+new Date(d.offer.expires_at*1000).toLocaleString(),'note'));card.append(o)}
  if(d.hold&&d.hold.state)card.append(el('p','Stock reservation: '+d.hold.state,'note'));
  // Conversation (existing guest messages engine)
  const box=el('div',null,'conversation');card.append(el('h2','Conversation'),box);
  async function thread(){const r=await fetch('/api/v1/public/requests/'+id+'/messages',{headers:{Authorization:'Bearer '+key},cache:'no-store'});box.replaceChildren();if(!r.ok){box.append(el('p','Messages are unavailable.','note'));return}
    const t=await r.json();if(!t.items.length)box.append(el('p','No messages yet.','note'));for(const m of t.items)box.append(el('p',(m.author==='merchant'?'Business: ':'You: ')+m.body,m.author==='merchant'?'msg-b':'msg-g'));
    if(['submitted','offered','accepted'].includes(d.state)){const f=el('form'),i=document.createElement('input');i.maxLength=500;i.required=true;i.setAttribute('aria-label','Message to the business');const b=el('button','Send message');b.type='submit';f.append(i,b);
      f.onsubmit=async ev=>{ev.preventDefault();b.disabled=true;const k=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');await fetch('/api/v1/public/requests/'+id+'/messages',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({body:i.value,message_key:k})}).catch(()=>{});await thread()};box.append(f)}}
  await thread().catch(()=>{});
  const acts=el('div',null,'oc-actions');
  if(d.state==='offered'&&d.offer.expires_at>Date.now()/1000){const a=el('button','Accept quotation','primary');a.type='button';a.onclick=()=>track('accept');acts.append(a)}
  if(['submitted','offered'].includes(d.state)){const c=el('button',d.kind==='quote'?'Cancel request':'Cancel request');c.type='button';c.onclick=()=>{if(confirm('Cancel this request?'))track('cancel')};acts.append(c)}
  const rf=el('button','Check status');rf.type='button';rf.onclick=()=>track();acts.append(rf);
  if(acts.children.length)card.append(acts);
  card.append(el('p','The business confirms requests. Rescheduling is not available online; send a message or cancel and submit a new request. No payment is taken by Tentaship.','note'));
  const list=$('myreq-list');list.replaceChildren();if(mine().length>1){list.append(el('h2','Your other requests'));for(const x of mine().filter(x=>x.id!==id)){const b=el('button','Request '+x.id.slice(0,8).toUpperCase(),'linklike');b.type='button';b.onclick=()=>{$('reference').value=x.id;$('secret').value=x.key;resetTracking();track()};list.append(b)}}
}
if(!api&&mine().length){const x=mine()[0];$('reference').value=x.id;$('secret').value=x.key;track()}
})();
