'use strict';
// Loading indicator: the brand mark with its surrounding dots turning, shown while the page waits for the server.
(()=>{if(window.tcdcLoader||!window.fetch)return;window.tcdcLoader=true;let waiting=0,timer=0,box=null;const original=window.fetch.bind(window);
 function show(){const mark=document.querySelector('.tcdc-brand-mark');if(!mark||!document.body)return;if(!box){box=document.createElement('div');box.className='tcdc-loader';box.setAttribute('role','status');box.setAttribute('aria-label','Loading');const copy=mark.cloneNode(true);copy.setAttribute('width','76');copy.setAttribute('height','76');box.append(copy);document.body.append(box);}box.hidden=false;}
 // The optional background flag is visual only; native fetch still receives the same request.
 function settled(){if(--waiting===0){clearTimeout(timer);if(box)box.hidden=true;}}
 window.fetch=(...args)=>{if(args[1]?.tcdcBackground===true)return original(...args);if(++waiting===1)timer=setTimeout(show,250);try{return Promise.resolve(original(...args)).finally(settled);}catch(e){settled();throw e;}};
})();
const $=id=>document.getElementById(id);let credential='',operator=false,revision=0,epoch=0,adminView='trust-centre';
// Each operational workspace has a distinct canonical route. Authorization remains server-side.
const adminRoutes={"trust-centre": "/platform", "review-centre": "/platform/publication-reviews", "business-verification": "/platform/verification", "business-governance": "/platform/businesses", "reports-cases": "/platform/reports", "customer-cases": "/platform/customer-cases", "announcements-centre": "/platform/announcements", "promotion-panel": "/platform/promotions", "media-library": "/platform/media", "system-controls": "/platform/settings", "incident-centre": "/platform/incidents", "owner-administration": "/platform/administrators", "audit-centre": "/platform/audit", "infrastructure-centre": "/platform/infrastructure", "profile-centre": "/platform/profile", "lifecycle-centre": "/platform/lifecycle"};
let sessionProfile=null,ownerProfile=null;
function routeView(){return Object.keys(adminRoutes).find(k=>adminRoutes[k]===location.pathname)||'trust-centre';}
// Module headers (design TCDC-ADMIN-UX-R02): counts come only from responses already loaded; anything unread says so.
let facts={};
const NONE='--';
const show=v=>v===undefined||v===null?NONE:String(v);
const size=n=>n===undefined||n===null?NONE:n<1024?n+' B':n<1048576?Math.round(n/1024)+' KiB':(n/1048576).toFixed(1)+' MiB';
function goTo(target,focus){return()=>{if(location.pathname!==adminRoutes[target])history.pushState(null,'',adminRoutes[target]);adminNavigation(target,!focus);if(focus){const el=$(focus);if(el&&!el.closest('[hidden]')){el.tabIndex=el.tabIndex<0&&!el.matches('input,button,select,textarea')?-1:el.tabIndex;el.focus();el.scrollIntoView({block:'center'});}}};}
const usable=id=>{const el=$(id);return !!el&&!el.hidden;};
const MODULES={
 'trust-centre':['Dashboard','Operational health and outstanding work.',()=>[['Businesses',facts.counts?.businesses,'business-governance'],['Pending reviews',facts.counts?.pending_reviews,'review-centre'],['Live promotions',facts.live,'promotion-panel'],['Open incidents',facts.counts?.open_incidents,'incident-centre']],()=>[['Priority queue: customer reports',goTo('reports-cases')],['Business verification',goTo('business-verification')],['Publication review',goTo('review-centre')],['Customer escalation',goTo('customer-cases')]]],
 'business-governance':['Business management','Each business is reviewed on its own, including several under one account.',()=>[['All businesses',facts.counts?.businesses],['Verified',facts.counts?.verified,'business-verification'],['Published',facts.counts?.published],['Restricted',facts.counts?.suspended]],()=>[['Search and filter businesses',goTo('business-governance','business-search')],['Pause or restore a business',goTo('business-governance','businesses')],['Business verification',goTo('business-verification')],['Commerce lifecycle',goTo('lifecycle-centre')]]],
 'review-centre':['Approval centre','Verification is separate from publication. Routine catalogue updates stay with the merchant.',()=>[['Awaiting review',facts.reviews?.pending],['Approved',facts.reviews?.approved],['Returned',facts.reviews?.corrections]],()=>[['Review queue',goTo('review-centre','reviews')],['Business verification',goTo('business-verification')],['Decision history',goTo('audit-centre')]]],
 'reports-cases':['Customer protection','Reports, cases and incident response. Every status change is recorded.',()=>[['New reports',facts.counts?.open_reports],['Open cases',facts.counts?.unresolved_disputes,'customer-cases'],['Escalated',facts.counts?.escalated_disputes,'customer-cases'],['Open incidents',facts.counts?.open_incidents,'incident-centre']],()=>[['Customer reports',goTo('reports-cases','tc-reports')],['Customer cases',goTo('customer-cases')],['Incident register',goTo('incident-centre')]]],
 'announcements-centre':['Communications','Announcements and Discover promotions. At most five promotions are live, linking to Tentaship pages only.',()=>[[ 'Live promotions'+(facts.live===undefined?'':' (max '+facts.liveLimit+')'),facts.live,'promotion-panel'],['Drafts',facts.drafts,'promotion-panel'],['Announcements',facts.announcements],['Archived',facts.archived,'promotion-panel']],()=>[usable('promotion-panel')&&['Create promotion',()=>{goTo('promotion-panel')();$('promo-new').click();}],['Manage announcements',goTo('announcements-centre','an-title')],['Preview public display',()=>window.open('/discover','_blank','noopener')],usable('promotion-panel')&&['Withdraw or archive',goTo('promotion-panel','promo-list')]]],
 'media-library':['Media library','PNG up to 512 KiB; MP4 up to 2 MiB and 30 seconds. The server checks every file.',()=>[['Stored'+(facts.mediaLimit?' (max '+facts.mediaLimit+')':''),facts.media?.length],['Images',facts.media?.filter(m=>m.kind==='image').length],['Videos',facts.media?.filter(m=>m.kind==='video').length],['Storage used',facts.media&&size(facts.media.reduce((n,m)=>n+m.size_bytes,0))]],()=>[['Upload and validate',goTo('media-library','promo-file')],['Search media',goTo('media-library','media-search')]]],
 'audit-centre':['Audit and infrastructure','Measured values only. Secret values are never shown.',()=>[['Recent audit events',facts.audit],['Worker health',facts.health],['D1 size',facts.capacity&&size(facts.capacity.database_size_bytes)],['Product pictures (R2)',facts.capacity&&size(facts.capacity.usage?.media_bytes?.used)]],()=>[['Audit history',goTo('audit-centre','audit')],['Infrastructure and health',goTo('infrastructure-centre')]]],
 'system-controls':['Administrator settings','Identity, access and platform controls. Sign-in lasts up to 24 hours.',()=>[['Signed in as',sessionProfile?.label,'profile-centre'],['Authenticator',credential.startsWith('tcdc_inst_')?'Required':undefined],['Role',ownerProfile?'Founding owner':operator?'Operator':facts.role]],()=>{const link=t=>!$('admin-nav').querySelector('[data-admin-target='+t+']').hidden;return [link('profile-centre')&&['Account and authenticator',goTo('profile-centre')],link('owner-administration')&&['Administrators',goTo('owner-administration')],['Platform controls',goTo('system-controls','controls')],['Sign out of this session',()=>$('logout').click()]];}]
};
function renderModule(){
 const head=$('module-head'),def=MODULES[adminView];head.hidden=!def;if(!def)return;
 const [title,note,tiles,rows]=def;$('module-title').textContent=title;$('module-note').textContent=note;
 const t=$('module-tiles');t.textContent='';
 for(const [label,value,target] of tiles()){const linked=target&&target!==adminView&&!$('admin-nav').querySelector('[data-admin-target='+target+']').hidden;const el=element(linked?'a':'div','',t);el.className='module-tile';if(linked){el.href=adminRoutes[target];el.dataset.adminTarget=target;}element('span',label,el);element('b',show(value),el);}
 const r=$('module-rows');r.textContent='';for(const row of rows().filter(Boolean)){const b=element('button',row[0],r);b.type='button';b.className='module-row';b.onclick=row[1];}
}
function adminNavigation(target=routeView(),moveFocus=false){
 const nav=$('admin-nav'),workspace=$('workspace');if(workspace.hidden){nav.hidden=true;$('admin-bottom').hidden=true;return;}
 const panels=[...workspace.querySelectorAll(':scope > section[id]')];
 const permitted=panels.some(p=>p.id===target&&!p.hidden);
 if(!permitted){if(target!=='trust-centre'){$('status').textContent='This workspace is unavailable to your account.';$('status').dataset.state='error';}target='trust-centre';history.replaceState(null,'',adminRoutes[target]);}
 if(adminView==='profile-centre'&&target!==adminView){$('profile-password').value='';$('profile-code').value='';$('profile-reason').value='';}adminView=target;workspace.classList.add('admin-focus-mode');
 for(const panel of panels)panel.classList.toggle('admin-panel-off',panel.id!==target);
 for(const link of nav.querySelectorAll('[data-admin-target]')){const id=link.dataset.adminTarget;link.hidden=!panels.some(p=>p.id===id&&!p.hidden);if(id===target)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}
 for(const group of nav.querySelectorAll('.admin-nav-group'))group.classList.toggle('current',!!group.querySelector('[aria-current=page]'));
 for(const link of $('admin-bottom').querySelectorAll('a')){if(link.dataset.adminTarget===target)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}$('admin-bottom').hidden=false;renderModule();
 nav.hidden=false;const panel=$(target),heading=panel.querySelector('h2')||panel;document.title=heading.textContent+' | Tentaship Commerce';
 $('admin-menu-label').textContent=MODULES[target]?.[0]||heading.textContent;setAdminMenu(false);
 if(moveFocus){heading.tabIndex=-1;heading.focus({preventScroll:true});nav.parentElement.scrollIntoView({block:'start'});}
}
// R04: pull down at the top to refresh, without interrupting inputs or a pending action.
let refreshGesture=null,pullRefreshing=false;
document.addEventListener('touchstart',e=>{refreshGesture=null;if(e.touches.length!==1||window.scrollY>2||$('workspace').hidden||pullRefreshing||$('status').dataset.state==='pending'||e.target.closest('input,textarea,select,button,a,form,video,dialog'))return;refreshGesture={x:e.touches[0].clientX,y:e.touches[0].clientY};},{passive:true});
document.addEventListener('touchcancel',()=>{refreshGesture=null;},{passive:true});
document.addEventListener('touchend',e=>{const start=refreshGesture;refreshGesture=null;if(!start||!e.changedTouches.length||window.scrollY>2||pullRefreshing||$('workspace').hidden||$('status').dataset.state==='pending'||promoBusy||ownerBusy)return;const end=e.changedTouches[0],dy=end.clientY-start.y;if(dy<100||Math.abs(end.clientX-start.x)>dy/2)return;pullRefreshing=true;run(refresh).finally(()=>{pullRefreshing=false;});},{passive:true});
function setAdminMenu(open){$('admin-nav').classList.toggle('open',open);$('admin-menu').setAttribute('aria-expanded',String(open));}
$('admin-menu').onclick=()=>setAdminMenu(!$('admin-nav').classList.contains('open'));
$('admin-nav').addEventListener('keydown',e=>{if(e.key==='Escape'&&$('admin-nav').classList.contains('open')){setAdminMenu(false);$('admin-menu').focus();}});
function openAdminPage(e){const a=e.target.closest('[data-admin-target]');if(!a||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();const path=adminRoutes[a.dataset.adminTarget];if(!path)return; if(location.pathname!==path)history.pushState(null,'',path);adminNavigation(a.dataset.adminTarget,true);}
window.addEventListener('popstate',()=>adminNavigation(routeView(),true));
function filterAdminRecords(input,root,empty){const needle=$(input).value.trim().toLocaleLowerCase();let n=0;for(const row of $(root).querySelectorAll(':scope > [data-admin-record]')){row.hidden=!!needle&&!row.dataset.adminRecord.toLocaleLowerCase().includes(needle);if(!row.hidden)n++;}$(empty).hidden=n!==0;}
function filterAdminBusinesses(){filterAdminRecords('business-search','businesses','business-empty');filterAdminRecords('verification-search','tc-businesses','verification-empty');}
$('admin-nav').addEventListener('click',openAdminPage);$('admin-bottom').addEventListener('click',openAdminPage);
$('media-search').addEventListener('input',()=>{const q=$('media-search').value.trim().toLocaleLowerCase();for(const row of $('media-list').querySelectorAll('article'))row.hidden=!!q&&!row.querySelector('h3').textContent.toLocaleLowerCase().includes(q);});
$('tc-counts').addEventListener('click',openAdminPage);
$('workspace').addEventListener('click',e=>{if(e.target.closest('a[data-admin-target]')&&!e.target.closest('#tc-counts'))openAdminPage(e);});
$('business-search').addEventListener('input',filterAdminBusinesses);$('verification-search').addEventListener('input',filterAdminBusinesses);
async function namedLogin(email,password,code){const r=await fetch('/api/v1/institutional/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,code}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'invalid_credentials');return d.access_token;}
async function namedLogout(token){if(!token.startsWith('tcdc_inst_'))return;const r=await fetch('/api/v1/institutional/logout',{method:'POST',headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok&&r.status!==401)throw Error('Server sign-out could not be confirmed');}
async function namedStatus(token){const r=await fetch('/api/v1/institutional/session',{headers:{Authorization:'Bearer '+token},cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'platform_authentication_required');return d;}
function clear(){epoch++;setAdminMenu(false);credential='';operator=false;clearPromotionPanel();clearOwnerAdmin();$('credential').value='';$('named-login').reset();$('workspace').hidden=true;$('admin-nav').hidden=true;$('admin-bottom').hidden=true;facts={};$('module-head').hidden=true;$('admin-toolbar').hidden=true;$('access-panel').hidden=false;$('logout').hidden=true;$('authority-panel').hidden=true;adminView=routeView();sessionProfile=null;ownerProfile=null;clearProfile();$('workspace').classList.remove('admin-focus-mode');for(const p of $('workspace').querySelectorAll('.admin-panel-off'))p.classList.remove('admin-panel-off');$('admin-role').textContent='';$('business-search').value='';$('verification-search').value='';$('tc-ann').reset();$('an-preview').hidden=true;$('tc-ann').hidden=true;$('status').textContent='';$('status').removeAttribute('data-state');for(const id of ['overview','businesses','incidents','audit','reviews','review-detail','review-counts','tc-counts','tc-health','tc-businesses','tc-reports','tc-cases','tc-case-detail','tc-anns'])$(id).textContent='';for(const id of ['controls','incident'])$(id).reset();}
async function api(path,body,method='POST'){const current=epoch;const response=await fetch('/api/v1/platform/'+path,{method:body===undefined?'GET':method,cache:'no-store',headers:{Authorization:'Bearer '+credential,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(current!==epoch)throw Error('Access cleared');const data=await response.json();if(current!==epoch)throw Error('Access cleared');if(!response.ok){if(response.status===401){clear();$('status').textContent=friendly(Error('platform_authentication_required'));$('status').dataset.state='error';throw Error('platform_authentication_required');}throw Error(data.error||'Request failed');}return data;}
function element(tag,value,parent){const e=document.createElement(tag);e.textContent=value;parent.append(e);return e;}
const AUDIT_WORDS={'verification.verified':'Business verification badge granted','verification.revoked':'Business verification badge revoked','publication.review.approved':'Publication review approved','publication.review.corrections':'Publication review returned for corrections','publication.review.rejected':'Publication review rejected','announcement.publish':'Announcement published','announcement.withdraw':'Announcement withdrawn','promotion.publish':'Discovery promotion published','promotion.withdraw':'Discovery promotion withdrawn','promotion.archive':'Discovery promotion archived','promotion.create':'Discovery promotion draft created','promotion.edit':'Discovery promotion draft updated'};
function auditLabel(action){const key=String(action||'');return AUDIT_WORDS[key]||key.replace(/[._-]+/g,' ').replace(/^./,x=>x.toUpperCase())||'Administrative activity';}
function renderAudit(items,businesses){const root=$('audit'),names=new Map(businesses.map(b=>[b.id,b.name]));root.replaceChildren();if(!items.length){element('p','No administrative activity recorded.',root);return;}for(const r of items){const card=element('article','',root);card.className='audit-entry';element('h3',auditLabel(r.action),card);if(names.has(r.target))element('p',names.get(r.target),card);if(Number.isFinite(r.created_at))element('p',new Date(r.created_at*1000).toLocaleString(),card);if(r.reason)element('p',r.reason,card);const tech=element('details','',card);element('summary','Audit reference',tech);element('p','Event: '+r.seq+' · Action: '+r.action,tech);element('p','Reference: '+r.target+' · Administrator: '+r.actor,tech);}}
function actionRow(parent,heading,options,current,callback){const row=element('div','',parent);element('h3',heading,row);if(!operator)return;const form=element('form','',row);const select=element('select','',form);select.setAttribute('aria-label','New state');for(const option of options){const o=element('option',option,select);o.value=option;o.selected=option===current;}const reason=element('input','',form);reason.required=true;reason.maxLength=120;reason.placeholder='Reason (no personal information)';reason.setAttribute('aria-label','Reason');const button=element('button','Apply',form);form.addEventListener('submit',e=>{e.preventDefault();button.disabled=true;run(async()=>{try{await callback(select.value,reason.value);await refresh();}finally{button.disabled=false;}});});}
async function reviewCommerce(r,button){
 const current=epoch;let p;try{p=await api('pcom/'+r.id);}catch(e){if(e.message==='not_found'){button.disabled=true;element('p','No commerce profile registered.',button.parentNode);return;}throw e;}
 if(current!==epoch)return;
 const panel=element('section','',button.parentNode);button.disabled=true;
 element('h3','Commerce review: '+r.name,panel);const close=element('button','Close review',panel);close.type='button';close.onclick=()=>{panel.remove();button.disabled=false;button.focus();};element('p','This records synthetic eligibility flags only. It does not publish a business: publication approval is under Publication reviews.',panel);element('p','Synthetic local review only. Not proof of legal identity or production verification.',panel);
 element('p',Object.entries(p.classification).map(([k,v])=>k+': '+v).join(' · '),panel);
 const form=element('form','',panel),checks={};
 for(const [key,value] of Object.entries({...p.local_reviews,...p.local_capabilities})){const label=element('label','',form),input=element('input','',label);input.type='checkbox';input.checked=value;label.append(document.createTextNode(' '+key.replaceAll('_',' ')));checks[key]=input;}
 const reason=element('input','',form);reason.required=true;reason.maxLength=120;reason.setAttribute('aria-label','Review reason');reason.placeholder='Synthetic review reason';
 const save=element('button','Record local review',form);form.onsubmit=e=>{e.preventDefault();if(current!==epoch)return;if(!confirm('Record these local review decisions? This does not verify a real business.'))return;save.disabled=true;run(async()=>{try{await api('pcom/'+r.id,{...Object.fromEntries(Object.entries(checks).map(([k,v])=>[k,v.checked])),expected_revision:p.revision,reason:reason.value},'PUT');await refresh();}finally{save.disabled=false;}});};
}
async function refresh(){const current=epoch;const [o,c,b,i,a]=await Promise.all(['overview','controls','businesses','incidents','audit'].map(x=>api(x)));if(current!==epoch)return;operator=o.actor.role==='operator';if(credential.startsWith('tcdc_inst_')){sessionProfile=await namedStatus(credential);if(current!==epoch)return;}await refreshOwnerAdmin(current);renderProfile();let trustFailed=false;await Promise.all([reviewCentre(current),refreshPromotions(current).catch(e=>{if(current===epoch)$('promo-status').textContent=promotionError(e);}),trustPanel(current).catch(err=>{if(current!==epoch)return;trustFailed=true;$('tc-counts').textContent='Platform overview could not load: '+friendly(err);for(const id of ['tc-health','tc-businesses','tc-reports','tc-cases','tc-case-detail','tc-anns']){$(id).textContent='Unavailable. Pull down at the top of the page or reload to retry.';}$('tc-ann').hidden=true;})]);if(current!==epoch)return;revision=c.revision;facts.audit=a.items.length;facts.role=o.actor.role;try{facts.capacity=await api('capacity');}catch(_){facts.capacity=undefined;}if(current!==epoch)return;$('overview').textContent=JSON.stringify(o,null,2);$('orders').checked=!!c.orders_paused;$('requests').checked=!!c.requests_paused;for(const id of ['controls','incident'])for(const x of $(id).elements)x.disabled=!operator;$('businesses').textContent='';for(const r of b.items){const group=element('article','',$('businesses'));group.className='admin-record';group.dataset.adminRecord=r.name;actionRow(group,`${r.name} | ${r.governance_state} | ${r.licence_status}`,['normal','review','paused'],r.governance_state,(state,reason)=>api('businesses/'+r.id,{state,reason,expected_revision:r.revision}));if(operator){const button=element('button','Review commerce participation — '+r.name,group);button.type='button';button.onclick=()=>run(()=>reviewCommerce(r,button));}}$('incidents').textContent='';for(const r of i.items){if(r.state==='open')actionRow($('incidents'),`${r.title} | ${r.severity} | open`,['resolved'],'resolved',(_,reason)=>api('incidents/'+r.id,{reason,expected_revision:r.revision}));else element('p',`${r.title} | ${r.severity} | resolved`,$('incidents'));}renderAudit(a.items,b.items);$('workspace').hidden=false;$('access-panel').hidden=true;$('admin-toolbar').hidden=false;$('logout').hidden=true;$('admin-role').textContent=(sessionProfile?.label?sessionProfile.label+' · ':'')+(ownerProfile?'Founding owner':operator?'Operator · administrative actions available':String(o.actor.role)+' · read-only access');$('controls-mode').textContent=operator?'Changes require a reason and are recorded in audit history.':'Read-only: operator authority is required to change controls.';$('incident-mode').textContent=operator?'Open or resolve an incident with an auditable reason.':'Read-only: operator authority is required to change incidents.';filterAdminBusinesses();adminNavigation();return trustFailed?'partial':undefined;}
async function run(fn){const current=epoch;const status=$('status');status.dataset.state='pending';status.textContent='Working…';try{const result=await fn();if(current!==epoch||!$('authority-panel').hidden)return;status.dataset.state=result==='partial'?'error':result===false?'idle':'success';status.textContent=result==='partial'?'Some tools could not load. Review the message and refresh.':result===false?'Cancelled. No changes made.':'Updated';}catch(e){if(current!==epoch)return;status.dataset.state='error';status.textContent=friendly(e);}}
$('login').addEventListener('submit',e=>{e.preventDefault();const key=$('credential').value;clear();credential=key;run(refresh);});async function enterConsole(token,current,resumed){credential=token;try{const info=await namedStatus(token);if(current!==epoch)return;sessionProfile=info;if(!info.platform_authority){if(info.role==='operator'){$('authority-panel').hidden=false;$('admin-toolbar').hidden=false;$('logout').hidden=false;$('status').textContent='Signed in. One step left: turn on named authority.';return;}throw Error('authority_not_enabled');}if(!info.permissions.includes('overview.read'))throw Error('role_governance_only');return await refresh();}catch(err){if(current===epoch){clear();$('status').textContent=friendly(err);$('status').dataset.state='error';}if(!resumed)await namedLogout(token);throw err;}}
// A reload keeps the sign-in: the server hands the same unexpired session back to this page. Sign out ends it.
async function resumeLogin(){const current=epoch;let d;try{const r=await fetch('/api/v1/institutional/session/resume',{method:'POST',headers:{'X-TCDC-Resume':'1'},cache:'no-store'});d=await r.json();}catch(_){return;}if(current!==epoch||!d?.resumed||credential)return;await run(()=>enterConsole(d.access_token,current,true));}
$('named-login').addEventListener('submit',e=>{e.preventDefault();const email=$('institutional-email').value,password=$('institutional-password').value,code=$('institutional-code').value;clear();const current=epoch;run(async()=>{const token=await namedLogin(email,password,code);if(current!==epoch){await namedLogout(token);return;}await enterConsole(token,current);});});
$('logout').addEventListener('click',()=>{const token=credential;clear();const current=epoch;(async()=>{try{await namedLogout(token);if(current===epoch)$('status').textContent=token.startsWith('tcdc_inst_')?'Signed out':'Local access cleared; legacy key must be revoked by operator';}catch(e){if(current===epoch)$('status').textContent=friendly(e);}})();});$('controls').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('controls',{orders_paused:$('orders').checked,requests_paused:$('requests').checked,expected_revision:revision,reason:$('controlreason').value});$('controlreason').value='';await refresh();});});$('incident').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('incidents',{title:$('title').value,severity:$('severity').value,reason:$('incidentreason').value});$('incident').reset();await refresh();});});
const KIND={first_business:'First business publication',first_menu:'First menu publication',category_change:'Business category change'};
const STATE={pending:'Pending',approved:'Approved',corrections:'Corrections requested',rejected:'Rejected'};
function snapshotSummary(parent,d){
 const s=d.snapshot;element('p','Business: '+(s.business_name||d.business_name),parent);
 if(d.kind==='first_business')element('p','Declared category: '+s.activity,parent);
 if(d.kind==='category_change'){element('p','Requested change: '+s.from_activity+' to '+s.to_activity,parent);element('p','Active items today: '+JSON.stringify(s.active_entries||{})+'. Items that no longer fit are archived, never deleted.',parent);}
 if(d.kind==='first_menu'){const ul=element('ul','',parent);for(const e of s.menu.entries){const pr=e.details&&e.details.price?e.details.price.currency+' '+e.details.price.amount_minor+' (minor units)':'No price';element('li',e.name+' · '+e.kind+' · '+pr,ul);}element('p',s.menu.entries.length+' item(s) in the immutable menu snapshot.',parent);}
 const technical=element('details','',parent);element('summary','Technical evidence',technical);element('p','Snapshot reference: '+d.snapshot_sha256,technical);
}
async function openReview(id){
 const current=epoch,d=await api('publication-reviews/'+id);if(current!==epoch)return;
 const box=$('review-detail');box.textContent='';element('h3',(KIND[d.kind]||d.kind)+' — '+d.business_name,box);element('p','Status: '+(STATE[d.status]||d.status),box);if(d.profile_changed)element('p','The business details changed after this application was submitted. Return it for corrections so the merchant can submit the current details. The previous application cannot be approved safely.',box);
 snapshotSummary(box,d);
 const h=element('ul','',box);for(const e of d.events)element('li',new Date(e.created_at*1000).toISOString().slice(0,16).replace('T',' ')+' UTC · '+e.action+' · '+e.actor_kind+(e.reason?' · '+e.reason:''),h);
 if(operator&&d.status==='pending'){
  const f=element('form','',box),reason=element('input','',f);reason.required=true;reason.maxLength=120;reason.placeholder='Decision reason (no personal information)';reason.setAttribute('aria-label','Decision reason');
  for(const [decision,label] of [['approve','Approve'],['corrections','Return for corrections'],['reject','Reject']]){const b=element('button',label,f);b.type='button';if(decision==='approve'){b.className='primary';if(d.profile_changed){b.disabled=true;b.title='An updated application is required';}}b.onclick=()=>{if(!reason.reportValidity())return;if(!confirm(label+' this '+(KIND[d.kind]||'').toLowerCase()+'?'))return;b.disabled=true;let done=false;run(async()=>{try{await api('publication-reviews/'+id,{decision,expected_revision:d.revision,reason:reason.value});done=true;box.textContent='';await refresh();}finally{b.disabled=false;}}).then(()=>{if(done)$('status').textContent=({approve:d.kind==='first_business'?'Business approved. An in-app decision notice has been recorded. The merchant can submit the first menu for review.':d.kind==='first_menu'?'First menu approved. An in-app decision notice has been recorded. The merchant can now publish it.':'Category change approved. The merchant can review the updated catalogue.',corrections:'Returned to the merchant for corrections.',reject:'Rejected. The merchant sees it as not approved.'})[decision];});};}
 }
 box.focus();
}
async function reviewCentre(current){
 let d;try{d=await api('publication-reviews');}catch(e){if(current!==epoch)return;$('reviews').textContent='';$('review-detail').textContent='';$('review-counts').textContent=e.message==='platform_forbidden'?'Operator access is required to review publications.':'Review centre unavailable: '+e.message;return;}
 if(current!==epoch)return;
 facts.reviews=d.counts;$('review-counts').textContent='Pending '+d.counts.pending+' · Approved '+d.counts.approved+' · Corrections '+d.counts.corrections;
 const root=$('reviews');root.textContent='';
 if(!d.items.length)element('p','No publication reviews yet.',root);
 for(const r of d.items){const row=element('div','',root);row.className='review-row';element('strong',r.business_name,row);element('span',' · '+(KIND[r.kind]||r.kind)+' · '+(STATE[r.status]||r.status),row);const b=element('button','Review '+(r.kind==='first_menu'?'menu':r.kind==='category_change'?'category':'business')+' — '+r.business_name,row);b.type='button';b.onclick=()=>run(()=>openReview(r.id));}
}

// ---- Administrator access: friendly messages, activation, authenticator setup, authority (no new endpoints beyond /institutional/*) ----
const MESSAGES={invalid_credentials:"We couldn't sign you in. Check your email, password and the 6-digit code from your authenticator app. Codes change every 30 seconds.",
 invalid_enrollment:"That activation code isn't valid or has expired. Ask the platform owner for a new one.",
 rate_limited:'Too many attempts. Wait 15 minutes, then try again.',
 institutional_unavailable:"Administrator access isn't available right now.",staging_access_denied:"Administrator access isn't available from this connection.",
 platform_authentication_required:'Your session has ended. Sign in again.',platform_forbidden:"Your role doesn't allow this action.",platform_forbidden_or_stale:'This was changed by someone else. Refresh and try again.',
 authority_not_enabled:'Named administrator authority is not turned on yet. An operator must sign in and turn it on.',role_governance_only:'Your role works in the Governance workspace.',
 stale_revision:'This was changed by someone else. Refresh and try again.',review_stale:'This review changed. Open it again before deciding.',stale_review:'The business details or review changed after submission. Open the review again. If the submission is outdated, return it for corrections so the merchant can submit the current details.',invalid_review_request:'Enter a short decision reason without personal information.',governance_stale:'This was changed by someone else. Refresh and try again.',
 invalid_admin_change:'Check the administrator details, role and reason.',transition_not_allowed:'That change is already in place.',not_found:'That item no longer exists.',invalid_request:'Please check what you entered and try again.'};
function friendly(e){const code=String(e&&e.message||e);if(MESSAGES[code])return MESSAGES[code];if(/failed to fetch|networkerror|load failed/i.test(code))return "Can't reach the service. Check your connection and try again.";if(/^[a-z_]+$/.test(code))return 'That did not work. Try again, and contact the platform owner if it continues.';return code;}
async function post(path,body,token){const r=await fetch('/api/v1/institutional/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),cache:'no-store'});let d={};try{d=await r.json();}catch(_){}if(!r.ok)throw Error(d.error||'request_failed');return d;}
function showTab(name){for(const b of document.querySelectorAll('.access-tabs button'))b.setAttribute('aria-pressed',String(b.dataset.tab===name));for(const id of ['signin','activate','mfa','reset'])$('tab-'+id).hidden=id!==name;$('status').textContent='';}
for(const b of document.querySelectorAll('.access-tabs button'))b.addEventListener('click',()=>showTab(b.dataset.tab));
if(location.hash==='#activate')showTab('activate');
$('activate-form').addEventListener('submit',e=>{e.preventDefault();const code=$('activation-code').value.trim(),p1=$('activation-password').value,p2=$('activation-password2').value;if(p1!==p2){$('status').textContent='The two passwords do not match.';return;}if([...p1].length<12){$('status').textContent='Use at least 12 characters.';return;}
 (async()=>{try{await post('enrollment/confirm',{enrollment:code,password:p1});$('activate-form').reset();$('status').textContent='Password set. Next: Authenticator setup. Ask the owner for an authorization code if you do not have one.';showTab('mfa');$('status').textContent='Password set. Next, set up your authenticator.';}catch(err){$('status').textContent=friendly(err);}})();});
let mfaCtx=null;
$('mfa-start-form').addEventListener('submit',e=>{e.preventDefault();const email=$('mfa-email').value.trim(),password=$('mfa-password').value,authorization=$('mfa-authorization').value.trim();
 (async()=>{try{const d=await post('mfa/start',{email,password,authorization});mfaCtx={email,password,confirmation:d.confirmation};$('mfa-seed').textContent=d.seed_base32.replace(/(.{4})/g,'$1 ').trim();$('mfa-account').textContent=email;$('mfa-start-form').hidden=true;$('mfa-confirm-form').hidden=false;$('mfa-start-form').reset();$('mfa-code').focus();$('status').textContent='Add the key to your authenticator app, then enter the first code.';}catch(err){$('status').textContent=friendly(err);}})();});
$('mfa-confirm-form').addEventListener('submit',e=>{e.preventDefault();if(!mfaCtx)return;const code=$('mfa-code').value.trim();
 (async()=>{try{await post('mfa/confirm',{email:mfaCtx.email,password:mfaCtx.password,confirmation:mfaCtx.confirmation,code});const email=mfaCtx.email;mfaCtx=null;$('mfa-seed').textContent='';$('mfa-confirm-form').reset();$('mfa-confirm-form').hidden=true;$('mfa-start-form').hidden=false;showTab('signin');$('institutional-email').value=email;$('status').textContent='Authenticator confirmed. Sign in with your password and a fresh code.';$('institutional-code').focus();}catch(err){$('status').textContent=friendly(err);}})();});
$('authority-enable').addEventListener('click',()=>{if(!credential)return;if(!confirm('Turn on named administrator authority? This is one-way and retires all legacy synthetic keys.'))return;const current=epoch;
 (async()=>{try{await post('authority/activate',{},credential);if(current!==epoch)return;$('authority-panel').hidden=true;await refresh();$('status').textContent='Named authority is on. Console ready.';}catch(err){$('status').textContent=friendly(err);}})();});
(async()=>{try{const r=await fetch('/api/v1/institutional/status',{cache:'no-store'});if(!r.ok){$('legacy-access').hidden=false;return;}const d=await r.json();$('legacy-access').hidden=!d.legacy_access_available;}catch(_){}})();

// MVP-FINAL-04: overview, verification, reports, cases, announcements. All server text is rendered with textContent.
function btn(parent,label,fn){const b=element('button',label,parent);b.type='button';b.onclick=()=>{if(b.disabled)return;b.disabled=true;const current=epoch;return run(async()=>{try{const result=await fn();if(current!==epoch)return;if(result===false)return false;await trustPanel(current);}finally{b.disabled=false;}});};return b;}
async function trustPanel(current){
 const [o,biz,rep,dis,ann]=await Promise.all(['trust-overview','trust-businesses','reports','disputes','announcements'].map(x=>api(x)));if(current!==epoch)return;
 facts.counts=o.counts;facts.announcements=ann.items.length;facts.health=o.health.every(x=>x.status!=='incomplete'&&x.status!=='active')?'Responding':'Needs attention';$('tc-counts').textContent='';
 const h=$('tc-health');h.textContent='';for(const x of o.health){const li=element('li','',h);li.className='r02-row no-chev';li.dataset.status=x.status;const ic=element('span','',li);ic.className='r02-ico';ic.setAttribute('aria-hidden','true');const tx=element('span','',li);tx.className='r02-txt';element('b',x.label,tx);element('small',x.status.replaceAll('_',' ')+' — '+x.evidence,tx);const st=element('span',['ok','operational','responding','current','clear','open'].includes(x.status)?'\u2713':x.status==='not_measured'?'?':'!',li);st.className='r02-state';}
 const bx=$('tc-businesses');bx.textContent='';
 for(const b of biz.items){const row=element('article','',bx);row.className='admin-record';row.dataset.adminRecord=b.name;element('strong',b.name,row);element('p','Verification: '+(b.verification==='verified'?'Verified':b.verification==='revoked'?'Badge revoked':'Not yet verified'),row);element('p','Publication approval: '+(b.publication===1?'Approved':'Not approved')+' · '+(b.live?'Storefront published':'Storefront not published'),row);element('p',b.open_reports+' open reports · '+b.open_cases+' open cases',row);
  if(operator){btn(row,b.verification==='verified'?'Revoke badge':'Verify business',()=>{const reason=prompt('Reason (max 200 characters). This badge does not approve trading or publication.');if(!reason)return false;return api('verification/'+b.id,{status:b.verification==='verified'?'revoked':'verified',expected_revision:b.verification_revision,reason});});if(b.publication!==1){const review=element('button','Open publication approvals',row);review.type='button';review.onclick=goTo('review-centre');}}}
 const rp=$('tc-reports');rp.textContent='';if(!rep.items.length)element('p','No reports.',rp);
 for(const r of rep.items){const row=element('div','',rp);element('strong',r.business_name,row);element('span',' · '+r.target+' · '+r.reason+' · '+r.status,row);if(r.detail)element('p',r.detail,row);
  if(operator&&r.status==='open'){for(const d of ['actioned','dismissed'])btn(row,d==='actioned'?'Mark actioned':'Dismiss',async()=>{const reason=prompt('Reason');if(!reason)return false;await api('reports/'+r.id,{decision:d,expected_revision:r.revision,reason})});}}
 const cs=$('tc-cases');cs.textContent='';if(!dis.items.length)element('p','No cases.',cs);
 for(const d of dis.items){const row=element('div','',cs);element('strong',d.business_name,row);element('span',' · '+d.kind+' · '+d.reason.replaceAll('_',' ')+' · '+d.status.replaceAll('_',' '),row);btn(row,'Open case',()=>caseDetail(d.id));}
 $('tc-ann').hidden=!operator;const an=$('tc-anns');an.textContent='';
 for(const a of ann.items){const row=element('div','',an);element('strong',a.title,row);element('span',' · '+a.audience+' · '+a.status,row);element('p',a.body,row);
  if(operator&&a.status==='draft')btn(row,'Publish',()=>api('announcements/'+a.id,{action:'publish',expected_revision:a.revision}));
  if(operator&&a.status==='published')btn(row,'Withdraw',()=>api('announcements/'+a.id,{action:'withdraw',expected_revision:a.revision}));}
 filterAdminBusinesses();
}
async function caseDetail(id){const d=await api('disputes/'+id),box=$('tc-case-detail');box.textContent='';element('h4','Case: '+d.business_name+' — '+d.status.replaceAll('_',' '),box);
 const ol=element('ol','',box);for(const e of d.events)element('li',e.actor+': '+e.body,ol);element('p',d.notice,box);
 if(operator&&['open','merchant_responded','escalated'].includes(d.status)){const f=element('form','',box),t=element('textarea','',f);t.required=true;t.maxLength=1000;t.setAttribute('aria-label','Outcome note');const s=element('button','Record outcome and resolve',f);f.onsubmit=e=>{e.preventDefault();run(async()=>{await api('disputes/'+id,{action:'resolve',body:t.value,expected_revision:d.revision});box.textContent='';await trustPanel(epoch)})};}
 box.focus();}
$('an-prev').addEventListener('click',()=>{const a=$('an-aud'),pv=$('an-preview');$('an-pv-t').textContent=$('an-title').value||'(no title)';$('an-pv-a').textContent='Audience: '+a.options[a.selectedIndex].text;$('an-pv-b').textContent=$('an-body').value;pv.hidden=false;});
$('tc-ann').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('announcements',{audience:$('an-aud').value,title:$('an-title').value,body:$('an-body').value});e.target.reset();$('an-preview').hidden=true;await trustPanel(epoch)})});

// Founding-owner-only admin management. All checks are repeated in the Worker.
// Never persist a password, OTP or newly issued code in browser storage.
let ownerRoles={},ownerBusy=false,ownerExpiry=null,ownerSecretExpiry=null;
const ownerRoleLabels={operator:'Platform operator (no owner provisioning)',auditor:'Auditor (read only)',incident_responder:'Incident responder',privacy_reviewer:'Privacy reviewer',audit_reviewer:'Audit reviewer'};
function clearOwnerSecret(){clearTimeout(ownerSecretExpiry);ownerSecretExpiry=null;$('owner-secret-value').textContent='';$('owner-secret-instructions').textContent='';$('owner-secret').hidden=true;}
function clearOwnerAdmin(){clearTimeout(ownerExpiry);ownerExpiry=null;ownerRoles={};ownerProfile=null;$('profile-edit').reset();$('profile-edit').hidden=true;ownerBusy=false;$('owner-administration').hidden=true;$('owner-admin-list').textContent='';$('owner-search').value='';$('owner-count').textContent='';$('owner-empty').hidden=true;$('owner-admin-status').textContent='';$('owner-step-up').reset();$('owner-invite').reset();$('owner-invite-role').textContent='';$('owner-role-description').textContent='';clearOwnerSecret();}
async function ownerApi(change){const current=epoch;const r=await fetch('/api/v1/institutional/owner/administrators'+(change?'/change':''),{method:change?'POST':'GET',headers:{Authorization:'Bearer '+credential,...(change?{'Content-Type':'application/json'}:{})},...(change?{body:JSON.stringify(change)}:{}),cache:'no-store'});const d=await r.json();if(current!==epoch)throw Error('Access cleared');if(!r.ok)throw Error(d.error||'request_failed');return d;}
function ownerRolesSelect(select,value){select.textContent='';for(const k of Object.keys(ownerRoles)){const o=element('option',ownerRoleLabels[k]||k,select);o.value=k;o.selected=k===value;}if(!value)select.value='audit_reviewer';}
function showOwnerRole(){const k=$('owner-invite-role').value;$('owner-role-description').textContent=(ownerRoles[k]||[]).join(', ');}
function adminButton(parent,label,action,d){const b=element('button',label,parent);b.type='button';b.onclick=()=>ownerChange(action,d());return b;}
async function refreshOwnerAdmin(current){clearOwnerSecret();$('owner-step-up').reset();if(!operator||!credential.startsWith('tcdc_inst_')){clearOwnerAdmin();return;}let d;try{d=await ownerApi();}catch(err){if(current!==epoch)return;clearOwnerAdmin();if(!['platform_forbidden','not_found'].includes(err.message))$('status').textContent=friendly(err);return;}if(current!==epoch)return;
 clearTimeout(ownerExpiry);ownerExpiry=setTimeout(()=>{if(current===epoch){clearOwnerAdmin();renderProfile();adminNavigation();}},Math.max(0,(d.session_expires_at-Date.now()/1000)*1000));
 ownerRoles=d.roles;ownerProfile=d.items.find(x=>x.founding_owner)||null;$('owner-count').textContent=d.items.length+' / 1,000 administrator records · '+d.items.filter(x=>x.state!=='disabled').length+' not revoked';const selected=$('owner-invite-role').value;ownerRolesSelect($('owner-invite-role'),selected||'audit_reviewer');showOwnerRole();const list=$('owner-admin-list');list.textContent='';
 for(const a of d.items){const row=element('section','',list);row.className='admin-record';row.dataset.adminRecord=[a.label,a.email,a.role,a.state].join(' ');element('h4',a.label+(a.founding_owner?' — Founding owner':''),row);element('p',a.email+' · '+(ownerRoleLabels[a.role]||a.role),row);
 const state=a.state==='disabled'?'Revoked':a.state==='pending_enrollment'?'Awaiting activation':a.factor_state==='confirmed'?'MFA confirmed':'Awaiting authenticator';element('p',state+' · Active sessions: '+a.live_sessions,row);
 if(a.founding_owner||a.state==='disabled')continue;const target=()=>({account_id:a.id,expected_revision:a.revision});
 if(a.state==='pending_enrollment')adminButton(row,'Replace activation code','reissue',target);
 if(a.state==='pending_mfa'&&a.factor_state!=='confirmed'){const btn=adminButton(row,'Authorize authenticator','authorize',target);if(a.setup_expires_at&&a.setup_expires_at>Date.now()/1000){btn.disabled=true;element('p','A setup authorization is still valid. Retry after it expires.',row);}}
 const select=element('select','',row);select.setAttribute('aria-label','New role for '+a.label);ownerRolesSelect(select,a.role);
 const change=adminButton(row,'Change role','role',()=>({...target(),role:select.value}));change.disabled=true;select.addEventListener('change',()=>{change.disabled=select.value===a.role;});adminButton(row,'Revoke access permanently','revoke',target);
 }
 $('owner-administration').hidden=false;filterAdminRecords('owner-search','owner-admin-list','owner-empty');
}
async function ownerChange(action,fields){
 if(ownerBusy||$('owner-administration').hidden)return;const form=$('owner-step-up');if(!form.reportValidity())return;
 if(!confirm(action==='revoke'?'Permanently revoke this administrator and end all their sessions?':'Confirm this administrator access change?'))return;
 const current=epoch,body={action,...fields,password:$('owner-password').value,code:$('owner-code').value,reason:$('owner-reason').value};form.reset();clearOwnerSecret();ownerBusy=true;$('owner-admin-status').textContent='Applying access change…';
 try{const out=await ownerApi(body);if(current!==epoch)return;if(action==='issue')$('owner-invite').reset();await refreshOwnerAdmin(current);if(current!==epoch||$('owner-administration').hidden)return;
 if(out.enrollment||out.authorization){$('owner-secret-value').textContent=out.enrollment||out.authorization;$('owner-secret-instructions').textContent=out.enrollment?'Give this code privately to the appointed administrator. It expires in 15 minutes.':'Give this code privately to the appointed administrator. It expires in 10 minutes.';$('owner-secret').hidden=false;ownerSecretExpiry=setTimeout(clearOwnerSecret,Math.max(0,((out.enrollment_expires_at||out.setup_expires_at)-Date.now()/1000)*1000));}
 $('owner-admin-status').textContent='Access change verified. Use a fresh authenticator code for any further change.';
 }catch(err){if(current===epoch)$('owner-admin-status').textContent=friendly(err);}finally{if(current===epoch)ownerBusy=false;}
}
$('owner-step-up').addEventListener('submit',e=>e.preventDefault());
$('owner-invite-role').addEventListener('change',showOwnerRole);
$('owner-invite').addEventListener('submit',e=>{e.preventDefault();ownerChange('issue',{email:$('owner-invite-email').value,label:$('owner-invite-label').value,role:$('owner-invite-role').value});});
$('owner-secret-clear').addEventListener('click',clearOwnerSecret);

// TCDC-PROMO-P4. All mutations use the existing named-MFA operator API.
const PROMO_FIXED=new Set(['/discover','/help','/track-order','/track-request','/merchant/personal']);
const PROMO_PATH=/^\/(?:shop\/[a-f0-9]{32}|s\/[a-z0-9][a-z0-9-]{1,38}[a-z0-9])$/;
const PROMO_ID=/^[a-f0-9]{32}$/;
const PHOTO_TARGET_BYTES=480*1024;
let mediaURLs=[],mediaSequence=0,promoMedia=[],promoEdit=null,promoBusy=false,promoSequence=0,promoURLs=[];
function promotionError(e){
 const msgs={invalid_promotion:'Check the promotion details, destination and poster image.',invalid_promotion_media:'Unsupported media. Use a photo or a short H.264 MP4.',unreadable_photo:'This photo could not be read. Try a JPEG or PNG.',promotion_live_limit:'Five promotions are already live. Withdraw one first.',promotion_media_limit:'The media library is full. Reuse an existing file.',promotion_unavailable_or_stale:'This promotion changed. Refresh and try again.',platform_forbidden:'Named operator access is required.',media_unavailable:'Media is unavailable. Try again.'};
 return msgs[e?.message]||friendly(e);
}
function promoAllowed(){return operator&&credential.startsWith('tcdc_inst_')&&!$('promotion-panel').hidden;}
function clearMediaPreview(){mediaSequence++;$('media-preview').replaceChildren();$('media-preview').hidden=true;for(const u of mediaURLs)URL.revokeObjectURL(u);mediaURLs=[];}
function openPromoEditor(){$('promo-editor').hidden=false;$('promo-new').hidden=true;}
function clearPromoPreview(){promoSequence++;$('promo-preview').replaceChildren();$('promo-preview').hidden=true;for(const u of promoURLs)URL.revokeObjectURL(u);promoURLs=[];}
function syncPromoFields(){
 const selected=promoMedia.find(m=>m.id===$('promo-media').value),video=selected?.kind==='video';
 $('promo-poster-wrap').hidden=!video;$('promo-poster').required=video;if(!video)$('promo-poster').value='';
 const sf=$('promo-target').value==='storefront';$('promo-storefront-wrap').hidden=!sf;$('promo-storefront').required=sf;if(!sf)$('promo-storefront').value='';
}
function resetPromoForm(){promoEdit=null;$('promo-form').reset();$('promo-form-title').textContent='Create a promotion';$('promo-save').textContent='Save draft';$('promo-editor').hidden=true;$('promo-new').hidden=false;syncPromoFields();clearPromoPreview();}
function clearPromotionPanel(){
 promoMedia=[];promoBusy=false;resetPromoForm();$('promo-upload').reset();$('promo-list').replaceChildren();$('promo-count').textContent='';$('promo-drafts').textContent='';$('promo-media-count').textContent='';$('promo-status').textContent='';$('media-status').textContent='';$('media-list').replaceChildren();clearMediaPreview();
 for(const id of ['promo-media','promo-poster'])$(id).replaceChildren(new Option(id==='promo-media'?'Choose uploaded media':'Choose an image',''));
 $('promotion-panel').hidden=true;$('media-library').hidden=true;
}
function populatePromoMedia(list){
 const a=$('promo-media').value,b=$('promo-poster').value;promoMedia=list;
 $('promo-media').replaceChildren(new Option('Choose uploaded media',''));
 $('promo-poster').replaceChildren(new Option('Choose an image',''));
 for(const m of list){const label=m.alt_text+' · '+(m.kind==='video'?'Video':'Image')+' · '+m.id.slice(0,8);$('promo-media').append(new Option(label,m.id));if(m.kind==='image')$('promo-poster').append(new Option(label,m.id));}
 $('promo-media').value=a;$('promo-poster').value=b;syncPromoFields();
}
function promoData(requireReason=true){
 const path=$('promo-target').value==='storefront'?$('promo-storefront').value.trim():$('promo-target').value;
 if(!PROMO_FIXED.has(path)&&!PROMO_PATH.test(path))throw Error('invalid_promotion');
 const media=promoMedia.find(m=>m.id===$('promo-media').value),poster=$('promo-poster').value;
 if(!media||(media.kind==='video'&&!promoMedia.some(m=>m.kind==='image'&&m.id===poster)))throw Error('invalid_promotion');
 const d={title:$('promo-title-input').value.trim(),body:$('promo-body').value.trim(),button_label:$('promo-button').value.trim(),target_path:path,media_id:media.id,poster_id:media.kind==='video'?poster:null,position:Number($('promo-position').value),reason:$('promo-reason').value.trim()};
 if(!d.title||!d.button_label||!Number.isInteger(d.position)||d.position<1||d.position>99||(requireReason&&!d.reason))throw Error('invalid_promotion');
 return d;
}
async function promoTask(fn){
 if(!promoAllowed()||promoBusy)return;
 const current=epoch;promoBusy=true;$('promo-status').textContent='Working…';
 // Disable action buttons while a request is pending. Server revision/authority is still decisive.
 const buttons=[...document.querySelectorAll('#promotion-panel button,#media-library button')].map(b=>[b,b.disabled]);for(const [b] of buttons)b.disabled=true;
 try{await fn(current);if(current===epoch&&$('promo-status').textContent==='Working…')$('promo-status').textContent='Updated.';}
 catch(e){if(current===epoch)$('promo-status').textContent=promotionError(e);}
 finally{if(current===epoch){promoBusy=false;for(const [b,was] of buttons)b.disabled=was;}}
}
async function refreshPromotions(current){
 if(!operator||!credential.startsWith('tcdc_inst_')){clearPromotionPanel();return;}
 $('promotion-panel').hidden=false;$('media-library').hidden=false;
 const [p,m]=await Promise.all([api('promotions'),api('promotion-media')]);if(current!==epoch||!promoAllowed())return;
 facts.live=p.live;facts.liveLimit=p.live_limit;facts.drafts=p.promotions.filter(x=>x.state==='draft').length;facts.archived=p.promotions.filter(x=>x.state==='archived').length;facts.media=m.media;facts.mediaLimit=m.limit;
 populatePromoMedia(m.media);renderMediaList(m.media);renderModule();$('promo-drafts').textContent='Drafts: '+p.promotions.filter(x=>x.state==='draft').length;$('promo-media-count').textContent=m.media.length+' / '+m.limit+' media files stored.';
 $('promo-count').textContent='Live: '+p.live+' / '+p.live_limit;
 const root=$('promo-list');root.replaceChildren();if(!p.promotions.length)element('p','No promotions yet.',root);
 for(const item of p.promotions){
  const row=element('article','',root);row.className='panel promo-admin-item';
  element('h4',item.title,row);element('p',({draft:'Draft',published:'Published',archived:'Archived'})[item.state]+' · Position '+item.position,row);if(item.body)element('p',item.body,row);
  const actions=element('div','',row);actions.className='promo-actions';
  const preview=element('button','Preview',actions);preview.type='button';preview.onclick=()=>promoTask(()=>renderPromoPreview({...item,media_id:item.media.id}));
  if(item.state==='draft'){const edit=element('button','Edit draft',actions);edit.type='button';edit.onclick=()=>{if(promoAllowed()&&!promoBusy)editPromo(item);};}
  if(item.state!=='archived'){
   const form=element('form','',row);form.onsubmit=e=>e.preventDefault();
   const l=element('label','Reason for this change',form),reason=document.createElement('input');reason.maxLength=120;reason.required=true;l.append(reason);
   const buttons=element('div','',form);buttons.className='promo-actions';
   for(const action of item.state==='published'?['withdraw','archive']:['publish','archive']){
    const b=element('button',action[0].toUpperCase()+action.slice(1),buttons);b.type='button';if(action==='publish'){b.className='primary';b.disabled=p.live>=p.live_limit;}
    b.onclick=()=>{if(!form.reportValidity()||!reason.value.trim()||!confirm(action[0].toUpperCase()+action.slice(1)+' "'+item.title+'"?'+(action==='archive'?' Archiving is permanent.':'')))return;
      promoTask(async current=>{await api('promotions/'+item.id+'/'+action,{expected_revision:item.revision,reason:reason.value.trim()});if(current!==epoch)return;if(promoEdit?.id===item.id)resetPromoForm();await refreshPromotions(current);if(current===epoch)$('promo-status').textContent=action==='publish'?'Published on Discover.':action==='withdraw'?'Withdrawn from Discover.':'Archived.';});};
   }
  }
 }
}
function renderMediaList(list){
 clearMediaPreview();const root=$('media-list');root.replaceChildren();if(!list.length)element('p','No media yet.',root);
 for(const m of list){
  const row=element('article','',root);row.className='panel promo-admin-item';element('h3',m.alt_text,row);
  element('p',(m.kind==='video'?'Video':'Image')+(m.width?' · '+m.width+' × '+m.height:'')+' · '+(m.in_use?'Used in '+m.in_use:'Not used'),row);
  const actions=element('div','',row);actions.className='promo-actions';
  const view=element('button','View',actions);view.type='button';view.onclick=()=>promoTask(()=>viewMedia(m));
  const use=element('button','Use in a new promotion',actions);use.type='button';use.onclick=()=>{if(!promoAllowed()||promoBusy)return;resetPromoForm();openPromoEditor();$('promo-media').value=m.id;syncPromoFields();history.pushState(null,'',adminRoutes['promotion-panel']);adminNavigation('promotion-panel',true);};
 }
}
async function mediaObjectURL(m,current,token){
 if(!PROMO_ID.test(m.id))throw Error('media_unavailable');
 const r=await fetch('/api/v1/platform/promotion-media/'+m.id,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
 if(current!==epoch)throw Error('Access cleared');
 if(r.status===401){clear();throw Error('platform_authentication_required');}if(!r.ok)throw Error('media_unavailable');
 const type=m.kind==='image'?'image/png':'video/mp4';if(r.headers.get('content-type')!==type)throw Error('media_unavailable');
 const blob=await r.blob();if(current!==epoch)throw Error('Access cleared');return URL.createObjectURL(blob);
}
async function viewMedia(m){
 clearMediaPreview();const seq=mediaSequence,current=epoch,url=await mediaObjectURL(m,current,credential);
 if(seq!==mediaSequence){URL.revokeObjectURL(url);return;}mediaURLs.push(url);
 const root=$('media-preview'),node=element(m.kind==='video'?'video':'img','',root);node.className='promo-visual';
 if(m.kind==='video'){node.controls=true;node.playsInline=true;node.setAttribute('aria-label',m.alt_text);}else node.alt=m.alt_text;
 node.src=url;element('p',m.alt_text,root);root.hidden=false;root.focus();
}
// The server accepts only an 8-bit PNG up to 512 KiB and 1600 px a side: redraw any photo to fit before upload.
async function fitPhoto(file){
 let bitmap;try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});}catch(_){throw Error('unreadable_photo');}
 try{
  let scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
  for(let attempt=0;attempt<8;attempt++){
   const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const context=canvas.getContext('2d',{alpha:false});context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
   const blob=await new Promise(done=>canvas.toBlob(done,'image/png'));if(!blob)break;
   if(blob.size<=PHOTO_TARGET_BYTES)return blob;
   scale*=Math.min(0.9,Math.sqrt(PHOTO_TARGET_BYTES/blob.size));
  }
  throw Error('unreadable_photo');
 }finally{bitmap.close();}
}
function editPromo(item){
 resetPromoForm();promoEdit={id:item.id,revision:item.revision};$('promo-form-title').textContent='Edit draft';$('promo-save').textContent='Save changes';openPromoEditor();
 $('promo-title-input').value=item.title;$('promo-body').value=item.body;$('promo-button').value=item.button_label;$('promo-media').value=item.media.id;$('promo-position').value=item.position;
 $('promo-target').value=PROMO_FIXED.has(item.target_path)?item.target_path:'storefront';if(!PROMO_FIXED.has(item.target_path))$('promo-storefront').value=item.target_path;
 syncPromoFields();$('promo-poster').value=item.poster_id||'';$('promo-title-input').focus();
}
async function renderPromoPreview(d){
 clearPromoPreview();const seq=promoSequence,current=epoch,token=credential,media=promoMedia.find(m=>m.id===d.media_id);if(!media||!PROMO_ID.test(media.id))throw Error('invalid_promotion');
 async function object(m){
  const r=await fetch('/api/v1/platform/promotion-media/'+m.id,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
  if(current!==epoch||seq!==promoSequence)throw Error('Access cleared');
  if(r.status===401){clear();throw Error('platform_authentication_required');}if(!r.ok)throw Error('media_unavailable');
  const type=m.kind==='image'?'image/png':'video/mp4';if(r.headers.get('content-type')!==type)throw Error('media_unavailable');
  const blob=await r.blob();if(current!==epoch||seq!==promoSequence)throw Error('Access cleared');
  const u=URL.createObjectURL(blob);promoURLs.push(u);return u;
 }
 try{
  const src=await object(media);let poster=null;if(media.kind==='video'){const img=promoMedia.find(m=>m.id===d.poster_id&&m.kind==='image');if(!img)throw Error('invalid_promotion');poster=await object(img);}
  if(current!==epoch||seq!==promoSequence)return;
  const root=$('promo-preview'),m=element(media.kind==='video'?'video':'img','',root);m.className='promo-visual';
  if(media.kind==='video'){m.controls=true;m.playsInline=true;m.preload='metadata';m.poster=poster;m.setAttribute('aria-label',media.alt_text);}else m.alt=media.alt_text;
  m.addEventListener('error',()=>{if(current!==epoch||seq!==promoSequence)return;
   if(media.kind==='video'&&poster){const image=document.createElement('img');image.className='promo-visual';image.alt=media.alt_text;m.replaceWith(image);image.src=poster;$('promo-status').textContent='Video cannot play in this browser. Poster shown; test video playback on a supported device.';}
   else $('promo-status').textContent='The media could not be displayed.';
  },{once:true});m.src=src;element('h3',d.title,root);if(d.body)element('p',d.body,root);element('p',d.button_label+' → '+d.target_path,root);root.hidden=false;root.focus();
 }catch(e){if(current===epoch&&seq===promoSequence){clearPromoPreview();throw e;}}
}
new MutationObserver(()=>{$('media-status').textContent=$('promo-status').textContent;}).observe($('promo-status'),{childList:true});
$('promo-new').onclick=()=>{if(!promoAllowed()||promoBusy)return;resetPromoForm();openPromoEditor();$('promo-title-input').focus();};
$('promo-refresh').onclick=()=>promoTask(refreshPromotions);
$('promo-upload').onsubmit=e=>{e.preventDefault();if(!e.target.reportValidity())return;const file=$('promo-file').files[0],alt=$('promo-alt').value.trim();if(!file||!alt)return;
 promoTask(async current=>{
  const kind=/\.mp4$/i.test(file.name)?'video':file.type.startsWith('image/')||/\.(png|jpe?g|webp)$/i.test(file.name)?'image':null;
  if(!kind||(kind==='video'&&file.size>2*1024*1024))throw Error('invalid_promotion_media');
  const source=kind==='image'?await fitPhoto(file):file;if(current!==epoch)return;
  const bytes=new Uint8Array(await source.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));if(current!==epoch)return;
  const m=await api('promotion-media',{kind,alt,base64:btoa(binary)});if(current!==epoch)return;$('promo-upload').reset();$('promo-status').textContent=m.reused?'Existing media selected.':'Media uploaded. You can use it in a promotion.';try{await refreshPromotions(current);}catch(e){if(current===epoch)$('promo-status').textContent='Media saved. The media list could not refresh; pull down or reload to see the saved file. Do not upload it again.';return;}if(current!==epoch)return;
  const selected=promoMedia.find(x=>x.id===$('promo-media').value);if(kind==='image'&&selected?.kind==='video')$('promo-poster').value=m.id;else $('promo-media').value=m.id;syncPromoFields();$('promo-status').textContent=m.reused?'Existing media selected.':'Media uploaded.';
 });};
$('promo-form').addEventListener('input',()=>{syncPromoFields();clearPromoPreview();});
$('promo-form').addEventListener('change',()=>{syncPromoFields();clearPromoPreview();});
$('promo-cancel').onclick=()=>{if(!promoBusy)resetPromoForm();};
$('promo-preview-button').onclick=()=>promoTask(()=>renderPromoPreview(promoData(false)));
$('promo-form').onsubmit=e=>{e.preventDefault();if(!e.target.reportValidity())return;promoTask(async current=>{const d=promoData();if(promoEdit)await api('promotions/'+promoEdit.id,{...d,expected_revision:promoEdit.revision},'PUT');else await api('promotions',d);if(current!==epoch)return;resetPromoForm();await refreshPromotions(current);if(current===epoch)$('promo-status').textContent='Draft saved. Preview it and publish when ready.';});};

$('owner-search').addEventListener('input',()=>filterAdminRecords('owner-search','owner-admin-list','owner-empty'));
function clearProfile(){for(const id of ['profile-label','profile-email','profile-role','profile-note'])$(id).textContent='';$('profile-edit').reset();$('profile-edit').hidden=true;$('profile-centre').hidden=true;}
function renderProfile(){if(!sessionProfile){clearProfile();return;}$('profile-centre').hidden=false;$('profile-label').textContent=sessionProfile.label||'Named administrator';$('profile-email').textContent=sessionProfile.email||'Not returned';$('profile-role').textContent=ownerProfile?'Founding owner · '+(ownerRoleLabels[sessionProfile.role]||sessionProfile.role):(ownerRoleLabels[sessionProfile.role]||sessionProfile.role);$('profile-edit').hidden=!ownerProfile;$('profile-note').textContent=ownerProfile?'Manage your own display name. Administrator appointments are in Administrators.':'Your account is managed by the founding owner. Contact the owner for identity changes.';if(ownerProfile)$('profile-new-label').value=ownerProfile.label;}
$('profile-edit').onsubmit=async e=>{e.preventDefault();if(!ownerProfile||ownerBusy||!e.target.reportValidity())return;if(!confirm('Save your profile and end all your current administrator sessions?'))return;const current=epoch,body={action:'profile',account_id:ownerProfile.id,expected_revision:ownerProfile.revision,label:$('profile-new-label').value,password:$('profile-password').value,code:$('profile-code').value,reason:$('profile-reason').value};e.target.reset();ownerBusy=true;$('status').textContent='Saving profile…';try{await ownerApi(body);if(current!==epoch)return;clear();$('status').textContent='Profile saved. Sign in again with a fresh authenticator code.';}catch(err){if(current===epoch){$('status').textContent=friendly(err);renderProfile();}}finally{if(current===epoch)ownerBusy=false;}};
resumeLogin();
