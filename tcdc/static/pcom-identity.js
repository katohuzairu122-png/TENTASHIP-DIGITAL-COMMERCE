'use strict';(()=>{
const L=TCDC_I18N.tr,LC=TCDC_I18N.trc;
const thumbCache=new Map();
const $=id=>document.getElementById(id), status=t=>{$('status').textContent=LC(t);};let token=null,mode='register',selected=null,busy=false,key=null;
const node=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=LC(t);if(tag==='button'&&busy)lockButton(n);return n;};
const newKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
const pendingReads=new Map();let readEpoch=0;
 function api(path,method='GET',body,retried=false){if(method!=='GET'){readEpoch++;pendingReads.clear();return apiRequest(path,method,body,retried);}if(!token||!path.startsWith('/businesses/'))return apiRequest(path,method,body,retried);const k=readEpoch+':'+path;const prior=pendingReads.get(k);if(prior)return prior;const p=apiRequest(path,method,body,retried).finally(()=>{if(pendingReads.get(k)===p)pendingReads.delete(k);});pendingReads.set(k,p);return p;}
 async function apiRequest(path,method='GET',body,retried=false,background=false){const headers={},session=token;if(session)headers.Authorization='Bearer '+session;if(body!==undefined)headers['Content-Type']='application/json';let r;try{r=await fetch('/api/v1'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',...(background?{tcdcBackground:true}:{})});}catch{throw Error('network_unreachable');}let j;try{j=await r.json();}catch{throw Error('network_unreachable');}if(!r.ok){
  // Sensitive actions ask for the password again (policy: confirmed within the last 10 minutes). The password is used once and never stored.
  if(r.status===403&&j.error==='reauthentication_required'&&token===session&&token&&!retried&&!background){const pw=await askPassword();if(pw===null)throw Error('reauthentication_cancelled');await api('/auth/session/reauthenticate','POST',{password:pw});return api(path,method,body,true);}
  // Business routes answer 404 (not 401) to an unknown session so ids cannot be probed; confirm the session before blaming the section.
  if(r.status===404&&j.error==='not_found'&&token&&token===session&&!background&&path.startsWith('/businesses/')){let dead=false;try{const pr=await fetch('/api/v1/auth/session/status',{headers:{Authorization:'Bearer '+session},cache:'no-store'});dead=pr.status===401;}catch{}if(dead&&token===session){reset();status(L('Your session ended. Sign in again to continue.'));throw Error('authentication_required');}}
  if(r.status===401&&token&&token===session&&j.error==='authentication_required'){reset();status(L('Your session ended. Sign in again to continue.'));}
  throw Error(j.error||L('Request failed'));}return j;}
function askPassword(){return new Promise(res=>{const d=node('dialog');d.className='reauth';d.setAttribute('aria-labelledby','reauth-title');const f=node('form');const h=node('h3',L('Confirm it is you'));h.id='reauth-title';const pw=node('input');pw.type='password';pw.autocomplete='current-password';pw.required=true;pw.maxLength=256;pw.setAttribute('aria-label',L('Password'));const ok=node('button',L('Confirm'));ok.type='submit';ok.className='primary';const no=node('button',L('Cancel'));no.type='button';f.append(h,node('p',L('For your security, enter your password again to continue.')),pw,ok,no);d.append(f);document.body.append(d);const done=v=>{try{d.close();}catch{}d.remove();res(v);};f.onsubmit=e=>{e.preventDefault();done(pw.value);};no.onclick=()=>done(null);d.addEventListener('cancel',e=>{e.preventDefault();done(null);});d.showModal();pw.focus();});}
// Only the selected signed-in task panel is visible; authentication and authorization remain server-owned.
function signedInScreen(screen,moveFocus=true){
 $('open-account').hidden=false;const ls=$('lang-slot');if(screen==='account')$('account-language').append(ls);
 document.body.classList.add('pcom-signed-in');$('pcom-page-title').textContent=TCDC_I18N.t('shell.pageWorkspace');
 $('session-actions').hidden=screen==='simple-workspace';$('back-profiles').hidden=screen==='profiles';
 for(const id of ['profiles','simple-workspace','locations','setup','account'])$(id).hidden=id!==screen;
 if(moveFocus){const heading=$({profiles:'profiles-title','simple-workspace':'simple-title',locations:'locations-title',setup:'setup-title',account:'account-title'}[screen]);heading.focus({preventScroll:true});window.scrollTo(0,0);}
}
function reset(){readEpoch++;pendingReads.clear();document.getElementById('account-notices')?.remove();try{stopOrderRefresh();}catch{}stopVerifyPoll();pendingName='';$('recovery-slot').replaceChildren();photosFor='';$('access').querySelector('.auth-alt').after($('lang-slot'));thumbCache.clear();document.body.classList.remove('pcom-signed-in');$('pcom-page-title').textContent=TCDC_I18N.t('shell.pageStart');$('session-actions').hidden=true;$('back-profiles').hidden=true;token=null;selected=null;key=null;mode='register';$('password').value='';$('reg-password').value='';$('phone').value='';wizReset();$('account-name').value='';$('account-name').readOnly=false;$('phone').readOnly=false;$('setup').hidden=true;$('profiles').hidden=true;$('locations').hidden=true;$('simple-workspace').hidden=true;$('account').hidden=true;$('simple-view').replaceChildren();active=null;$('access').hidden=false;$('profile-list').replaceChildren();$('location-list').replaceChildren();$('account-list').replaceChildren();}
function lockButton(b){if(!b.disabled){b.disabled=true;b.dataset.busyLock='1';}}
// Perceived performance: the tapped button shows it is working at once, before the server answers.
let lastPressed=null;document.addEventListener?.('click',e=>{lastPressed=e.target.closest?e.target.closest('button'):null;},true);
async function run(f){if(busy)return;busy=true;const pressed=lastPressed;lastPressed=null;pressed?.setAttribute('aria-busy','true');document.querySelectorAll('button').forEach(lockButton);status('');try{await f();}catch(e){if(e.message==='email_verification_required'&&token){try{verifyGate(await api('/auth/account'),false);return;}catch{}}if(!token&&mode==='register'&&e.message==='account_unavailable'){status(L('Account creation could not be completed. If you already have an account, sign in or reset your password.'));return;}if(!token&&e.message==='authentication_required')return;/* session already reset with its own message */status(TCDC_I18N.errorText(e)+(['invalid_recovery_token','rate_limited','mfa_required','invalid_credentials','network_unreachable','reauthentication_cancelled','reauthentication_required','reauthentication_unavailable'].includes(e.message)?'':' — '+L('Refresh the workspace before retrying a stale change.')));}finally{busy=false;pressed?.removeAttribute('aria-busy');document.querySelectorAll('[data-busy-lock]').forEach(b=>{delete b.dataset.busyLock;b.disabled=false;});}}
function showForm(m){mode=m;key=newKey();wizStart();if(m==='profile'||m==='first')signedInScreen('setup');else{$('access').hidden=true;$('setup').hidden=false;}$('setup-title').focus({preventScroll:true});window.scrollTo(0,0);}
function accountSecurity(){
 const a=node('article');a.className='record tcdc-profile-card';a.id='account-security';a.append(node('h3',L('Account security')));
 const f=node('form');f.className='merchant-form';
 const mk=(label,auto)=>{const l=node('label',label),i=document.createElement('input');i.type='password';i.required=true;i.minLength=12;i.maxLength=128;i.autocomplete=auto;l.append(i);f.append(l);return i;};
 const cur=mk(L('Current password'),'current-password'),next=mk(L('New password (12–128 characters)'),'new-password');
 const save=node('button',L('Change password'));save.className='primary';f.append(save);
 f.onsubmit=e=>{e.preventDefault();run(async()=>{await api('/auth/password','POST',{current_password:cur.value,new_password:next.value});cur.value='';next.value='';reset();status(L('Password changed. All sessions were ended; sign in again.'));});};
 const all=node('button',L('End all sessions'));all.type='button';
 all.onclick=()=>run(async()=>{if(!confirm(L('End every session of this account, including this one?')))return;await api('/auth/sessions/revoke-all','POST',{});reset();status(L('All sessions were ended; sign in again.'));});
 const ver=node('p');ver.id='email-verification';const verBtn=node('button',L('Send verification email'));verBtn.type='button';verBtn.hidden=true;
 api('/auth/account').then(d=>{ver.textContent=d.email+' — '+(d.email_verified?L('Email verified'):L('Email not yet verified'));verBtn.hidden=d.email_verified;}).catch(()=>{});
 verBtn.onclick=()=>run(async()=>{const r=await api('/auth/verify-email/request','POST',{});status(r.delivery==='disabled'?L('Email delivery is not enabled in this environment.'):L('Verification email requested. Check your inbox.'));});

 // Two-step verification (TOTP). Secrets and recovery codes are kept only in the DOM while displayed and cleared on sign-out.
 const mfa=node('section');mfa.id='mfa-panel';mfa.append(node('h4',L('Two-step verification')));const mst=node('p');mst.id='mfa-status';mfa.append(mst);
 const mbox=node('div');mfa.append(mbox);
 const mfield=(label,type,auto,max)=>{const l=node('label',label),i=document.createElement('input');i.type=type;i.required=true;i.autocomplete=auto;if(max)i.maxLength=max;l.append(i);return {l,i};};
 const renderMfa=()=>api('/auth/account').then(d=>{const m=d.mfa||{};mbox.replaceChildren();
  mst.textContent=m.enrolled?L('Two-step verification is on.')+' '+L('Recovery codes left')+': '+m.recovery_codes_remaining:(m.required_for_role?L('Two-step verification is required for owner and manager accounts.'):L('Two-step verification is off.'));
  const f2=node('form');
  if(!m.enrolled){const pw=mfield(L('Current password'),'password','current-password',128);const go=node('button',L('Set up two-step verification'));go.className='primary';f2.append(pw.l,go);
   f2.onsubmit=e=>{e.preventDefault();run(async()=>{const r=await api('/auth/mfa/start','POST',{password:pw.i.value});pw.i.value='';mbox.replaceChildren();
    const sec=node('p',L('Enter this secret in your authenticator app, then enter the 6-digit code.'));const code=node('code',r.seed_base32);code.id='mfa-secret';
    const cf=node('form');const c=mfield(L('6-digit code'),'text','one-time-code',6);c.i.inputMode='numeric';const ok=node('button',L('Confirm two-step verification'));ok.className='primary';cf.append(c.l,ok);
    cf.onsubmit=ev=>{ev.preventDefault();run(async()=>{const x=await api('/auth/mfa/confirm','POST',{code:c.i.value});const upgraded=!!x.access_token;if(upgraded)token=x.access_token;mbox.replaceChildren();const w=node('p',L('Save these recovery codes now. They are shown once and each works one time.'));const ul=node('ul');ul.id='mfa-recovery-codes';for(const k of x.recovery_codes)ul.append(node('li',k));mbox.append(w,ul);const done=node('button',L('I saved the codes'));done.type='button';done.onclick=()=>{mbox.replaceChildren();if(upgraded)run(()=>list());else renderMfa();};mbox.append(done);status(L('Two-step verification is on.'));});};
    mbox.append(sec,code,cf);c.i.focus();});};
  }else if(m.required_for_role){f2.append(node('p',L('Two-step verification is required for owner and manager accounts, so it cannot be turned off here.')));}else{const pw=mfield(L('Current password'),'password','current-password',128),c=mfield(L('Authenticator or recovery code'),'text','one-time-code',16);const off=node('button',L('Turn off two-step verification'));f2.append(pw.l,c.l,off);
   f2.onsubmit=e=>{e.preventDefault();run(async()=>{await api('/auth/mfa/disable','POST',{password:pw.i.value,code:c.i.value});reset();status(L('Two-step verification is off. All sessions were ended; sign in again.'));});};}
  mbox.append(f2);
  if(m.enrolled){const rg=node('form');rg.id='mfa-regen';const h=node('h4',L('New recovery codes'));const np=node('p',L('Creating new recovery codes immediately stops all your current ones from working.'));
   const pw=mfield(L('Current password'),'password','current-password',128),c=mfield(L('Authenticator or recovery code'),'text','one-time-code',16);const go=node('button',L('Create new recovery codes'));rg.append(h,np,pw.l,c.l,go);
   rg.onsubmit=e=>{e.preventDefault();run(async()=>{const x=await api('/auth/mfa/recovery-codes','POST',{password:pw.i.value,code:c.i.value});pw.i.value='';c.i.value='';rg.replaceChildren();
    const w=node('p',L('Save these new recovery codes now. They are shown once, each works one time, and your old codes no longer work.'));const ul=node('ul');ul.id='mfa-recovery-codes';for(const k of x.recovery_codes)ul.append(node('li',k));rg.append(w,ul);status(L('New recovery codes created. Old codes are no longer valid.'));});};
   mbox.append(rg);}}).catch(()=>{});
 renderMfa();
 a.append(ver,verBtn,f,all);const m=node('article');m.className='record tcdc-profile-card';m.id='account-mfa';m.append(mfa);return [a,m];
}
// Enrolment-only session (owner/manager without a factor): the server accepts nothing but two-step setup, so only that card is shown.
// One account profile for every business: name and phone. Businesses keep their own identity, currency, locations and catalogues.
function accountProfile(){
 const a=node('article');a.className='record tcdc-profile-card';a.id='account-profile';a.append(node('h3',L('Your account details')),node('p',L('These details are shared by all your businesses and used to pre-fill a new one. Each business keeps its own name, currency, locations and catalogues.')));
 const f=node('form');f.className='merchant-form';
 const mk=(label,type,auto,max)=>{const l=node('label',label),i=document.createElement('input');i.type=type;i.required=true;i.maxLength=max;i.autocomplete=auto;l.append(i);f.append(l);return i;};
 const nm=mk(L('Your name'),'text','name',120),ph=mk(L('Phone number (with country code, like +256…)'),'tel','tel',16);
 const save=node('button',L('Save account details'));save.className='primary';f.append(save);
 api('/pcom/account').then(d=>{nm.value=d.account_name||'';ph.value=d.phone||'';if(!d.enrolled)a.hidden=true;}).catch(()=>{});
 f.onsubmit=e=>{e.preventDefault();run(async()=>{const d=await api('/pcom/account','PUT',{account_name:nm.value.trim(),phone:ph.value.trim().replace(/[\s()-]/g,'')});nm.value=d.account_name;ph.value=d.phone;status(L('Account details saved.'));});};
 a.append(f);return a;
}
// R03M: support lives in Account settings (one place for every business). No data about the person or a business is placed in the email link.
function supportCard(){
 const c=node('section');c.className='record support-card';c.setAttribute('aria-label',L('Help and support'));
 c.append(node('h3',L('Help and support')),node('p',L('Guides, policies and how to report a problem are in the Help centre. For anything else, email Tentaship support. Do not send passwords or private access codes.')));
 const help=node('a',L('Open the Help centre'));help.href='/help';help.target='_blank';help.rel='noopener';help.className='button-link';
 const mail=node('a',L('Email Tentaship support'));mail.href='mailto:support@tentaship.uk?subject='+encodeURIComponent('Tentaship Commerce support');mail.className='button-link';
 c.append(help,mail,node('p',L('Support applies to your account and all your businesses.')));
 return c;
}
function accountScreen(){const root=$('account-list');root.replaceChildren();root.append(accountProfile(),...accountSecurity(),supportCard());signedInScreen('account');}
function enrolmentOnly(){const root=$('profile-list');root.replaceChildren();const n=node('p',L('Set up two-step verification to continue. Your session can do nothing else until it is on.'));n.id='mfa-required-notice';root.append(n,accountSecurity()[1]);signedInScreen('profiles');$('back-profiles').hidden=true;$('open-account').hidden=true;}
// R03L: account-wide notifications. Combines each business's own unread alerts (existing per-business route, tenant-checked server side);
// At most ten businesses are read when the list is opened or revisited. Read marks are per person.
const ALERT_KIND={order:'Order',request:'Customer request',fulfilment:'Delivery update',reminder:'Appointment reminder',decision:'Review decision'};
const ALERT_TAB={order:'orders',request:'quotations',fulfilment:'orders',reminder:'appointments',decision:'menu'};
const alertText=a=>a.kind==='decision'&&a.reviewKind?reviewDecisionText(a.reviewKind,a.state):L(ALERT_KIND[a.kind]||'Update')+' · '+a.state.replaceAll('_',' ');
let accountNoticeEpoch=0;

async function accountNotices(profiles){
 const request=++accountNoticeEpoch,session=token;
 const mine=profiles.filter(p=>['owner','manager'].includes(p.role)).slice(0,10);if(!mine.length){document.getElementById('account-notices')?.remove();return;}
 const [got,gotN]=await Promise.all([
  Promise.allSettled(mine.map(p=>api('/businesses/'+p.id+'/pcom/alerts/unread'))),
  Promise.allSettled(mine.map(p=>api('/businesses/'+p.id+'/pcom/notices')))
 ]);
 if(request!==accountNoticeEpoch||!session||token!==session||$('profiles').hidden)return;
 document.getElementById('account-notices')?.remove();
 const rows=[];let failed=0;
 got.forEach((g,i)=>{if(g.status!=='fulfilled'){failed++;return;}for(const a of g.value.items||[])if(!a.is_read)rows.push({p:mine[i],a});});
 const counts=new Map(mine.map((p,i)=>[p.id,got[i].status==='fulfilled'?got[i].value.unread:0]));
 // R03H: stored administrator decisions are part of the same list (their own read marks).
 gotN.forEach((g,i)=>{if(g.status!=='fulfilled'){failed++;return;}for(const n of g.value.items||[])if(!n.is_read){rows.push({p:mine[i],notice:true,a:{id:n.id,kind:'decision',reviewKind:n.kind,state:n.outcome,due_at:n.created_at,is_read:false}});counts.set(mine[i].id,(counts.get(mine[i].id)||0)+1);}});
 for(const card of document.querySelectorAll('#profile-list .business-card')){card.querySelector('.unread-badge')?.remove();const n=counts.get(card.dataset.business)||0;if(n){const b=node('span',n+' '+L('new'));b.className='chip chip-new unread-badge';card.querySelector('.biz-top')?.append(b);}}
 const box=node('section');box.id='account-notices';box.className='record account-notices';box.setAttribute('aria-label',L('Notifications across your businesses'));
 const total=[...counts.values()].reduce((x,y)=>x+y,0);
 box.append(node('h3',L('Notifications across your businesses')));
 const sum=node('p',total?total+' '+L('unread'):L('Nothing new.'));sum.setAttribute('role','status');box.append(sum);
 if(failed)box.append(node('p',L('Some businesses could not be checked. Open them to see their notifications.')));
 rows.sort((x,y)=>y.a.due_at-x.a.due_at);
 const list=node('ul');list.className='notice-list';
 for(const {p,a} of rows.slice(0,15)){const li=node('li');const b=node('button');b.type='button';b.className='notice-item';b.append(node('b',p.name),node('span',alertText(a)),node('small',new Date(a.due_at*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})));b.onclick=()=>run(()=>openWorkspace(p,a.reviewKind==='first_business'||a.reviewKind==='category_change'?'home':ALERT_TAB[a.kind]||'home'));li.append(b);list.append(li);}
 box.append(list);
 if(rows.length)action(box,L('Mark all as read'),async()=>{for(const {p,a,notice} of rows)await api('/businesses/'+p.id+(notice?'/pcom/notices':'/pcom/alerts'),'POST',{id:a.id});await accountNotices(profiles);status(L('All notifications marked as read.'));});
 $('add-profile').before(box);
}
async function list(preferred,moveFocus=true){const d=await api('/pcom/profiles');const root=$('profile-list');root.replaceChildren();for(const p of d.items){const a=node('article');a.className='record tcdc-profile-card business-card';a.dataset.business=p.id;const st=p.publication_status||'draft';
  const icon=node('span',[...String(p.name)][0]||'•');icon.className='biz-icon';icon.setAttribute('aria-hidden','true');
  const chip=node('span',L(STATUS_LABEL[st]||'Draft'));chip.className='status-chip chip-'+st;
  const text=node('div');text.className='biz-text';text.append(node('h3',p.name),node('p',(p.role==='owner'?L('Owner'):L('Manager'))+' · '+L(ACTIVITY_LABEL[p.participation.classification.activity]||'Products')));
  const top=node('div');top.className='biz-top';top.append(icon,text,chip);a.append(top);const badge=node('p',L('Business verification')+': '+verificationText(p.verification_status)+' · '+L('Publication approval')+': '+L(REVIEW_TEXT[p.business_review_status]||'Not submitted'));badge.className='note';a.append(badge);
  const row=node('div');row.className='biz-actions';
  if(['owner','manager'].includes(p.role)){const open=node('button',L('Open business'));open.type='button';open.className='primary';open.onclick=()=>run(()=>openWorkspace(p));row.append(open);}
  a.append(row);root.append(a);}
 if(!d.items.length)root.append(node('p',L('No PCOM profiles yet. Create one to begin.')));if(preferred){const p=d.items.find(x=>x.id===preferred);if(p){await openWorkspace(p,loadWs()?.p===p.id?loadWs().t:undefined);return;}}active=null;selected=null;view().replaceChildren();$('location-list').replaceChildren();signedInScreen('profiles',moveFocus);accountNotices(d.items).catch(()=>{});}
async function locations(p,moveFocus=true){selected=p;const d=await api('/businesses/'+p.id+'/pcom/locations');$('location-profile').textContent=p.name;const root=$('location-list');root.replaceChildren();for(const l of d.items){const a=node('article');a.className='record';if(l.retired)a.dataset.retired='1';a.append(node('h3',l.private_label==='Default operational location'?L('Main location'):l.private_label),node('p',L((LOCATION_KINDS.find(k=>k[0]===l.kind)||[0,l.kind.replaceAll('_',' ')])[1])+' · '+l.timezone.replaceAll('_',' ')+(l.is_default?' · '+L('Default'):'')+(l.retired?' · '+L('Retired'):'')),node('p',L('Private to your business')));
 if(p.role==='owner'&&!l.retired){const nm=field(a,L('Location name (private)'),l.private_label);nm.maxLength=120;nm.setAttribute('aria-label',L('Location name (private)')+': '+l.private_label);
  action(a,L('Save name'),async()=>{if(!nm.value.trim()||nm.value.trim()===l.private_label)return;await api('/businesses/'+p.id+'/pcom/locations/'+l.id+'/rename','POST',{private_label:nm.value});await locations(p,false);status(L('Location name saved.'));});
  if(!l.is_default){let armed=false;const rb=node('button',L('Retire location'));rb.type='button';rb.className='danger';rb.onclick=()=>run(async()=>{if(!armed){armed=true;rb.textContent=L('Confirm: retire this location (cannot be undone)');status(L('A location with stock, QR codes, bookings, orders, requests or staff cannot be retired.'));return;}await api('/businesses/'+p.id+'/pcom/locations/'+l.id+'/retire','POST',{});await locations(p,false);status(L('Location retired.'));});a.append(rb);}else a.append(node('p',L('The default location cannot be retired.')));}
 root.append(a);}if(d.legacy_branches_require_review)root.append(node('p',L('Existing legacy locations require a separate privacy review.')));$('location-form').hidden=p.role!=='owner'||d.legacy_branches_require_review;if(active&&tab==='locations'){$('locations').hidden=false;if(moveFocus)$('locations-title').focus({preventScroll:true});}else signedInScreen('locations',moveFocus);}
let photosFor='',stockQuery='',active=null,tab='home',catId='',locId='',productionOnly=false,entryQuery='',entryLimit=25,editing='',catFilter='all',advOpen=false,lastCurrency='',previewing=null,catPicked=false,catCards=false,catManage='',catArmed='',publicViewing=false;
const view=()=>$('simple-view');
const base=()=>'/businesses/'+active.id;
function action(parent,label,fn){const b=node('button',label);b.type='button';b.onclick=()=>run(fn);parent.append(b);return b;}
// Decode locally; fall back to the browser image element when bitmap decoding is unavailable.
async function decodePhoto(file){
 if(typeof createImageBitmap==='function'){try{return await createImageBitmap(file);}catch{}}
 const url=URL.createObjectURL(file);
 try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;});
 return {width:img.naturalWidth,height:img.naturalHeight,source:img,close:()=>URL.revokeObjectURL(url)};
 }catch(e){URL.revokeObjectURL(url);throw e;}
}
// R02B: a <=320 px companion thumbnail (same format preference, <=64 KiB) travels with the picture; it is looked up by the picture's base64 string.
const THUMBS=new Map();const type_of=b=>b&&b.type;
async function makeThumb(canvas,key){
 try{const f=Math.min(1,320/canvas.width,320/canvas.height),t=node('canvas');t.width=Math.max(1,Math.floor(canvas.width*f));t.height=Math.max(1,Math.floor(canvas.height*f));t.getContext('2d',{alpha:false}).drawImage(canvas,0,0,t.width,t.height);
  for(const [type,q] of [['image/webp',0.75],['image/jpeg',0.78]]){const blob=await new Promise(r=>t.toBlob(r,type,q));if(blob&&blob.type===type&&blob.size<=60*1024){THUMBS.set(key,await imageData(blob));if(THUMBS.size>40)THUMBS.delete(THUMBS.keys().next().value);return;}}
 }catch{/* no thumbnail: the full picture is used */}
}
// A server that only accepts PNG (the local Python fallback) refuses WebP/JPEG; keep a lazy PNG of the same picture and retry once with it (no thumbnail).
const PNG_FALLBACK=new Map();
async function postPicture(url,getRev,name,b64){
 try{return await api(url,'POST',uploadBody(await getRev(),name,b64));}
 catch(e){const f=PNG_FALLBACK.get(b64);if(!f||!/upload|raster|image/i.test(String(e&&e.message)))throw e;const png=await f();if(!png)throw e;return api(url,'POST',{expected_revision:await getRev(),alt:name,base64:png});}
}
const uploadBody=(rev,name,b64)=>({expected_revision:rev,alt:name,base64:b64,...(THUMBS.has(b64)?{thumbnail_base64:THUMBS.get(b64)}:{})});
// Decode supported raster formats in the browser and send a metadata-free bounded WebP, JPEG or PNG.
async function browserPhoto(file){
 if(!file)throw Error(L('Choose a PNG or JPEG photo first.'));
 if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error(L('Choose a PNG, JPEG or WebP photo.'));
 if(file.size===0||file.size>25*1024*1024)throw Error(L('The selected photo is empty or larger than 25 MB. Choose a smaller photo.'));
 let bitmap;
 try{bitmap=await decodePhoto(file);}catch{throw Error(L('This photo could not be decoded. Choose a different PNG, JPEG or WebP.'));}
 try{
  if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>120e6)throw Error(L('Photo dimensions are too large. Choose a smaller photo.'));
  // Phone photos are large: fit them inside 1024 px, then shrink in small steps until the PNG fits the server budget.
  // The server still validates, decodes and canonically re-encodes every upload.
  let scale=Math.min(1,1024/bitmap.width,1024/bitmap.height);
  const canvas=node('canvas');
  for(let attempt=0;attempt<14;attempt++){
   canvas.width=Math.max(1,Math.floor(bitmap.width*scale));canvas.height=Math.max(1,Math.floor(bitmap.height*scale));
   const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error(L('Photo processing is unavailable in this browser.'));
   ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap.source||bitmap,0,0,canvas.width,canvas.height);
   // R02B: smallest of WebP, JPEG (browsers that cannot encode WebP fall through) and PNG fallback; the server re-validates and rebuilds every file.
   let out=null;
   for(const [type,q] of [['image/webp',0.82],['image/jpeg',0.85],['image/png',undefined]]){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,type,q));
    if(blob&&blob.type===type&&blob.size<=480*1024){out=blob;break;}
   }
   if(out){const data=await imageData(out);await makeThumb(canvas,data);if(type_of(out)!=='image/png')PNG_FALLBACK.set(data,async()=>{let f=1;for(let i=0;i<14;i++){const c=node('canvas');c.width=Math.max(1,Math.floor(canvas.width*f));c.height=Math.max(1,Math.floor(canvas.height*f));c.getContext('2d',{alpha:false}).drawImage(canvas,0,0,c.width,c.height);const png=await new Promise(r=>c.toBlob(r,'image/png'));if(png&&png.size<=480*1024)return imageData(png);f*=0.85;}return null;});if(PNG_FALLBACK.size>10)PNG_FALLBACK.delete(PNG_FALLBACK.keys().next().value);return data;}
   scale*=0.85;
  }
  throw Error(L('The converted photo is too large. Select a smaller photo.'));
 }finally{bitmap.close();}
}
function field(form,label,value='',choices=null,type='text'){const l=node('label',label),n=node(choices?'select':'input');if(choices){for(const [v,t] of choices){const o=node('option',t);o.value=v;n.append(o);}}else n.type=type;n.value=value;n.setAttribute('aria-label',label);l.append(n);form.append(l);return n;}
function form(parent,title,fields,handler){const f=node('form');f.className='merchant-form';f.append(node('h3',title));const inputs=fields.map(x=>field(f,...x));const b=node('button',L('Save'));b.className='primary';b.setAttribute('aria-label','Save '+title.toLowerCase());f.append(b);f.onsubmit=e=>{e.preventDefault();run(async()=>{await handler(inputs.map(x=>x.value));await renderSimple();status(L('Saved.'));});};parent.append(f);}
const currencies=['UGX','USD','KWD','EUR','GBP','AED','SAR','QAR','JPY','INR','BDT','KES'];
const digits=c=>c==='KWD'?3:['UGX','JPY'].includes(c)?0:2;
function minor(raw,c){const n=digits(c),m=raw.trim().match(/^(\d{1,13})(?:\.(\d{1,3}))?$/);if(!m||(m[2]||'').length>n)throw Error('Enter a valid '+c+' amount with at most '+n+' decimal places');const value=Number(m[1])*10**n+Number((m[2]||'').padEnd(n,'0'));if(!Number.isSafeInteger(value)||value>1e12)throw Error(L('Amount exceeds limit'));return value;}
function major(value,c){const n=digits(c),scale=10**n;return String(Math.floor(value/scale))+(n?'.'+String(value%scale).padStart(n,'0'):'');}
function details(old,changes={}){const p=old.price;return {description:old.description||'',sku:old.sku||'',specifications:old.specifications||{},attributes:old.attributes||{},variants:old.variants||[],media:old.media||[],...(old.production?{production:old.production}:{}),price:p?{currency:p.currency,amount_minor:p.amount_minor,discount_minor:p.discount_minor,bulk:p.bulk}:null,...changes};}
const yesNo=[['yes',L('Enabled')],['no',L('Disabled')]];
const ACCENT_CHOICES=()=>[['ink',L('Teal (default)')],['forest',L('Green')],['ocean',L('Blue')],['plum',L('Purple')],['sunset',L('Orange')]];
const orderTransitions={submitted:['accepted','rejected','cancelled'],accepted:['in_progress'],in_progress:['ready'],ready:['fulfilled']};
async function imageData(file){if(!file||file.size>524288||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error(L('Select a PNG, JPEG or WebP up to 512 KiB'));let binary='';for(const byte of new Uint8Array(await file.arrayBuffer()))binary+=String.fromCharCode(byte);return btoa(binary);}
function windowRows(f,windows,dayKey){const root=node('div');root.className='window-rows';f.append(root);function add(w={}){const row=node('fieldset');row.className='window-row';const legend=node('legend',L('Availability window'));row.append(legend);const day=field(row,L('Day'),String(w[dayKey]??0),[L('Monday'),L('Tuesday'),L('Wednesday'),L('Thursday'),L('Friday'),L('Saturday'),L('Sunday')].map((x,i)=>[String(i),x]));const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');const start=field(row,L('Start (HH:MM)'),clock(w.start_minute??540));const end=field(row,L('End (HH:MM; 24:00 allowed)'),clock(w.end_minute??1020));const remove=node('button',L('Remove window'));remove.type='button';remove.onclick=()=>row.remove();row.append(remove);row.readWindow=()=>{const parse=v=>{if(!/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(v))throw Error(L('Use HH:MM'));const [h,m]=v.split(':').map(Number);return h*60+m;};return {[dayKey]:Number(day.value),start_minute:parse(start.value),end_minute:parse(end.value)};};root.append(row);}windows.forEach(add);const b=node('button',L('Add availability window'));b.type='button';b.onclick=()=>add();f.append(b);return ()=>Array.from(root.children,x=>x.readWindow());}
function customForm(parent,title,build,handler){const f=node('form');f.className='merchant-form';f.append(node('h4',title));const read=build(f);const save=node('button',L('Save'));save.className='primary';save.setAttribute('aria-label','Save '+title.toLowerCase());f.append(save);f.onsubmit=e=>{e.preventDefault();run(async()=>{await handler(await read());await renderSimple();status(L('Saved.'));});};parent.append(f);}
function showPhotoFeedback(target,message,kind){
 target.hidden=false;target.dataset.state=kind;target.textContent=message;
 if(kind!=='pending')target.scrollIntoView({block:'nearest',inline:'nearest'});
}
function photoError(e){
 const messages={invalid_upload:L('The photo was not accepted. Select a valid PNG or JPEG up to 512 KiB.'),invalid_raster:L('The prepared image format was rejected. Try a different PNG or JPEG.'),encoded_image_size_limit:L('The prepared image is too large. Select a smaller photo.'),catalogue_unavailable:L('This catalogue changed or is no longer editable. Reopen the catalogue and try again.'),entry_media_limit:L('The product or business has reached its photo limit.'),invalid_name:L('Enter a photo description of at most 200 characters.'),storage_unavailable:L('Photo storage is temporarily unavailable. Reopen the catalogue before retrying.'),invalid_product_details:L('The product details exceed their allowed size.')};
 const key=e?.message;
 return Object.hasOwn(messages,key)?messages[key]:(key||L('Photo could not be saved. Reopen the catalogue before retrying.'));
}

const CURRENCY_BY_COUNTRY={UG:'UGX',KW:'KWD',KE:'KES',AE:'AED',SA:'SAR',QA:'QAR',IN:'INR',BD:'BDT',GB:'GBP',JP:'JPY',US:'USD'};
// TCDC-UAT-01: beginner-first catalogue. One product list, one add/edit form and one action menu replace the former stacked
// forms. Authorization, revision checks and publication stay server-owned; the draft revision is never shown to the merchant.
const SOLD_OUT='Temporarily unavailable';
const isSoldOut=e=>e.details?.specifications?.Availability===SOLD_OUT;
const groupDigits=s=>{const [i,f]=s.split('.');return i.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(f?'.'+f:'');};
const priceText=e=>{const p=e.details?.price;return p?p.currency+' '+groupDigits(major(p.amount_minor,p.currency)):L('Request price');};
const businessCurrency=(entries,cls)=>entries.map(e=>e.details?.price?.currency).find(Boolean)||lastCurrency||CURRENCY_BY_COUNTRY[cls.country]||'USD';
const whole=v=>{if(!/^\d{1,9}$/.test(v.trim()))throw Error(L('Enter a whole number for quantity.'));return Number(v.trim());};
async function freshEntry(path,id){const c=await api(path);return {revision:c.revision,entry:c.draft.entries.find(e=>e.id===id)};}
const putDetails=(path,id,revision,old,changes)=>api(path+'/entries/'+id+'/details','PUT',{expected_revision:revision,details:details(old,changes)});
// Thumbnails are authenticated fetches drawn to a canvas (the page CSP blocks blob: and data: images). One at a time, cached per session.
let thumbChain=Promise.resolve();
function productThumb(entry,size=56,biz=null){
 const m=(entry.details?.media||[]).find(x=>x.kind==='image'&&/^\/media\/[a-f0-9]{32}$/.test(x.url));
 return mediaThumb(m,size,biz);
}
function mediaThumb(m,size=56,bizPath=null){
 const box=node('span');box.className='p-thumb';box.setAttribute('aria-hidden','true');
 if(!m){box.classList.add('empty');box.textContent='\u{1F4F7}';return box;}
 const c=node('canvas');c.width=c.height=size*2;box.append(c);
 const cached=thumbCache.get(m.url);if(cached){c.getContext('2d').putImageData(cached,0,0);return box;}
 const biz=bizPath||base();
 thumbChain=thumbChain.then(async()=>{
  if(!c.isConnected)return;
  try{
   const res=await fetch('/api/v1'+biz+'/images/'+m.url.slice(7),{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!res.ok)return;
   const bmp=await decodePhoto(await res.blob());
   try{const ctx=c.getContext('2d'),s=Math.min(bmp.width,bmp.height);ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bmp.source||bmp,(bmp.width-s)/2,(bmp.height-s)/2,s,s,0,0,c.width,c.height);thumbCache.set(m.url,ctx.getImageData(0,0,c.width,c.height));}finally{bmp.close();}
  }catch{/* a missing thumbnail never blocks product management */}
 });
 return box;
}
function previewFile(file,target){if(!file||file.size===0||file.size>25*1024*1024){target.replaceChildren(node('p',L('Choose a smaller photo.')));return Promise.resolve();}return decodePhoto(file).then(bitmap=>{try{if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>120e6)throw Error('photo_dimensions');const c=node('canvas'),w=Math.min(240,bitmap.width),h=Math.max(1,Math.round(bitmap.height*w/bitmap.width));c.width=w;c.height=h;c.setAttribute('role','img');c.setAttribute('aria-label',L('Selected picture preview'));c.getContext('2d').drawImage(bitmap.source||bitmap,0,0,w,h);target.replaceChildren(c);}finally{bitmap.close();}}).catch(()=>target.replaceChildren(node('p',L('Picture selected.'))));}
// The publish contract only accepts a draft catalogue, so updating a live menu withdraws and republishes it back to back.
// Publishing a live menu is an atomic republish: a new immutable version replaces the old one and the menu is never withdrawn in between.
async function publishDraft(path){const c=await api(path);await api(path+'/publish','POST',{expected_revision:c.revision});}
const ACTIVITY_LABEL={products:'Products',services:'Services',mixed:'Products and services',quotations:'Quotations'};
const STATUS_LABEL={published:'Published',under_review:'Under review',draft:'Draft',corrections:'Corrections requested',rejected:'Rejected',suspended:'Suspended'};
// UAT-04Q: a product can carry several photos (server limit PRODUCT_PHOTO_LIMIT, proposed 5). The first photo is the cover.
const PHOTO_LIMIT=5;
// Replaces the COVER only; other photos stay. A full set must be trimmed in Manage photos first, so nothing is lost on failure.
async function replacePicture(path,id,name,b64){
 let cur=await freshEntry(path,id);if(!cur.entry)throw Error('not_found');
 const before=(cur.entry.details?.media||[]).length;
 if(before>=PHOTO_LIMIT)throw Error('entry_media_limit');
 await postPicture(path+'/entries/'+id+'/images',()=>cur.revision,name,b64);
 cur=await freshEntry(path,id);const media=cur.entry.details?.media||[];
 const added=media[media.length-1],rest=media.slice(0,-1),next=[added,...rest.slice(before?1:0)];
 if(next.length!==media.length||next[0]!==media[0])await putDetails(path,id,cur.revision,cur.entry.details,{media:next});
}
// Appends one more photo (never replaces).
async function addPhoto(path,id,name,b64){
 const cur=await freshEntry(path,id);if(!cur.entry)throw Error('not_found');
 if((cur.entry.details?.media||[]).length>=PHOTO_LIMIT)throw Error('entry_media_limit');
 await postPicture(path+'/entries/'+id+'/images',()=>cur.revision,name,b64);
}
// Product photos screen: cover first, reorder, replace description, remove, add from gallery or camera with per-file progress.
// Reordering, alt text and removal are one validated PUT of references that already exist; removal detaches the photo from the draft only
// (stored image objects are immutable so published versions keep working).
async function photoManager(root,x,entry){
 const {path,url}=x;
 const back=node('button',L('Back to products'));back.type='button';back.className='link-back';back.onclick=()=>run(async()=>{photosFor='';await renderSimple();});
 const cur=await freshEntry(path,entry.id);if(!cur.entry){photosFor='';await renderSimple();return;}
 const media=(cur.entry.details?.media||[]).filter(m=>m.kind==='image');
 const sec=node('section');sec.className='photo-manager';sec.setAttribute('aria-label',L('Product photos'));
 const prog=node('p');prog.setAttribute('role','status');prog.className='photo-progress';
 sec.append(back,node('h3',L('Product photos')),node('p',cur.entry.name),node('p',L('The first photo is the cover customers see first. Proposed maximum: ')+PHOTO_LIMIT+' '+L('photos per product.')));
 const grid=node('ul');grid.className='photo-grid';
 const clean=list=>list.map(({kind,url,alt})=>({kind,url,alt}));
 const save=changes=>run(async()=>{const c=await freshEntry(path,entry.id);await putDetails(path,entry.id,c.revision,c.entry.details,{media:clean(changes.media)});await renderSimple();});
 media.forEach((m,i)=>{
  const li=node('li');li.className='photo-card';li.append(mediaThumb(m,88,url));
  const t=node('p',i===0?L('Cover photo'):L('Photo')+' '+(i+1));t.className='photo-label';li.append(t);
  const alt=node('input');alt.type='text';alt.maxLength=200;alt.value=m.alt||'';alt.setAttribute('aria-label',L('Photo description')+' '+(i+1));alt.autocomplete='off';
  const bar=node('div');bar.className='photo-actions';
  const mv=(label,to)=>{const b=node('button',label);b.type='button';b.onclick=()=>{const next=[...media];const [it]=next.splice(i,1);next.splice(to,0,it);save({media:next});};bar.append(b);};
  if(i>0)mv(L('Make cover'),0);if(i>0)mv(L('Move earlier'),i-1);if(i<media.length-1)mv(L('Move later'),i+1);
  const rm=node('button',L('Remove'));rm.type='button';rm.className='danger';rm.onclick=()=>{if(!confirm(L('Remove this photo from the product?')))return;save({media:media.filter((_,k)=>k!==i)});};bar.append(rm);
  li.append(alt,bar);grid.append(li);m.__alt=alt;
 });
 sec.append(grid);
 if(!media.length)sec.append(node('p',L('No photos yet. Add the first one below.')));
 const room=PHOTO_LIMIT-media.length;
 if(room>0){
  const addBox=node('div');addBox.className='photo-add';
  const mk=(label,capture)=>{const inp=document.createElement('input');inp.type='file';inp.accept='image/png,image/jpeg,image/webp';inp.hidden=true;if(capture)inp.setAttribute('capture','environment');else inp.multiple=true;inp.setAttribute('aria-label',label);
   inp.onchange=()=>run(async()=>{const files=[...inp.files].slice(0,room);inp.value='';let ok=0;
    for(let k=0;k<files.length;k++){prog.textContent=L('Uploading')+' '+(k+1)+' / '+files.length+'…';try{await addPhoto(path,entry.id,cur.entry.name,await browserPhoto(files[k]));ok++;prog.textContent=L('Photo saved.')+' '+ok+' / '+files.length;}catch(e){prog.textContent=TCDC_I18N.errorText(e);break;}}
    await renderSimple();status(ok?(ok===1?L('Photo added.'):ok+' '+L('photos added.')):prog.textContent);});
   const b=node('button',label);b.type='button';b.onclick=()=>inp.click();addBox.append(inp,b);};
  mk(L('Choose from gallery'),false);mk(L('Take a photo'),true);sec.append(addBox);
 }else sec.append(node('p',L('You have reached the photo limit. Remove a photo to add another.')));
 sec.append(prog);
 if(active.role==='owner'){
  const cl=node('button',L('Free up unused photo storage'));cl.type='button';cl.className='link-button';cl.setAttribute('aria-describedby','photo-clean-note');
  const note=node('p',L('Removes photos that no product, menu version or review uses and that are older than one hour. Photos on live or earlier menus are never removed.'));note.id='photo-clean-note';note.className='hint';
  cl.onclick=()=>run(async()=>{const r=await api(url+'/media/cleanup','POST',{});prog.textContent=r.removed?(r.removed+' '+L('unused photos removed.')+(r.more?' '+L('Run it again to remove more.'):'')):L('Nothing to remove.');});
  sec.append(cl,note);
 }
 const done=node('button',L('Save photos'));done.type='button';done.className='primary';
 done.onclick=()=>run(async()=>{const next=media.map(m=>({...m,alt:(m.__alt.value||'').trim().slice(0,200)||cur.entry.name}));
  const changed=next.some((m,i)=>m.alt!==media[i].alt);
  if(changed){const c=await freshEntry(path,entry.id);await putDetails(path,entry.id,c.revision,c.entry.details,{media:next.map(({kind,url,alt})=>({kind,url,alt}))});}
  photosFor='';await renderSimple();status(L('Photos saved to your draft. Update your menu to show them to customers.'));});
 sec.append(done);root.append(sec);
}
async function shareProduct(e,x){
 const item=x.sf?.items?.find(i=>i.id===e.id),href=item?item.path:(x.d.status==='published'?'/store/'+x.catId:null);
 if(!href)throw Error(L('Add this product to your menu first, then share it.'));
 const full=new URL(href,window.location.origin).href;
 if(navigator.share){try{await navigator.share({title:e.name,url:full});return;}catch(er){if(er?.name==='AbortError')return;}}
 if(navigator.clipboard){await navigator.clipboard.writeText(full);status(L('Link copied.'));return;}
 status(full);
}
function productMenu(row,e,x){
 const {path}=x,btn=node('button','\u22EE');btn.type='button';btn.className='kebab';btn.setAttribute('aria-label',L('Actions for ')+e.name);btn.setAttribute('aria-haspopup','true');btn.setAttribute('aria-expanded','false');
 const menu=node('div');menu.className='p-menu';menu.hidden=true;menu.setAttribute('role','group');menu.setAttribute('aria-label',L('Actions for ')+e.name);
 {const ttl=node('p',L('Product actions')+' · '+e.name);ttl.className='sheet-title';menu.append(ttl);}
 const item=(label,fn)=>{const b=node('button',label);b.type='button';b.onclick=()=>run(async()=>{await fn();});menu.append(b);return b;};
 const done=async note=>{await renderSimple();status(note);};
 item(L('Edit product'),async()=>{editing=e.id;await renderSimple();});
 item(L('Manage photos'),async()=>{photosFor=e.id;await renderSimple();});
 item(L('Update stock'),async()=>{stockQuery=e.name;tab='stock';await renderSimple();});
 const pick=document.createElement('input');pick.type='file';pick.accept='image/png,image/jpeg,image/webp';pick.hidden=true;pick.setAttribute('aria-label',L('Change picture')+': '+e.name);
 pick.onchange=()=>run(async()=>{const f=pick.files[0];if(!f)return;await replacePicture(path,e.id,e.name,await browserPhoto(f));await done(L('Picture saved to your draft. Update your menu to show it to customers.'));});
 menu.append(pick);item(L('Change picture'),async()=>{pick.click();});
 const state=e.state||'active',setState=async st=>{const c=await api(path);await api(path+'/entries/'+e.id+'/state','PUT',{state:st,expected_revision:c.revision});};
 const mayPublish=x.canPublish&&x.d.status==='published';
 item(L('Preview as customer'),async()=>{previewing=e.id;await renderSimple();});
 if(state==='active'){
 item(isSoldOut(e)?L('Mark as available'):L('Mark as sold out'),async()=>{
  const cur=await freshEntry(path,e.id);if(!cur.entry)throw Error('not_found');const old=cur.entry.details||{};
  const next=isSoldOut(e)?'In stock':SOLD_OUT;
  await putDetails(path,e.id,cur.revision,old,{specifications:{...old.specifications,Availability:next}});
  // Sold-out items are refused at order time immediately; the live menu is refreshed in the same step when the merchant may publish.
  let shown=false;if(mayPublish){try{await publishDraft(path);shown=true;}catch{shown=false;}}
  await done(isSoldOut(e)?(shown?L('Marked as available. Customers see the update.'):L('Marked as available. Update your menu to show it to customers.')):(shown?L('Marked as sold out. Customers can no longer order it.'):L('Marked as sold out. Customers cannot order it. Update your menu to show it.')));
 });
 if(x.live&&!x.live.has(e.id)||!x.live&&x.d.status!=='published')if(x.canPublish)item(L('Add to menu'),async()=>{await publishDraft(path);await done(L('Saved and added to your menu.'));});
 item(L('Remove from menu'),async()=>{await setState('withdrawn');await done(L('Removed from your menu. Customers can no longer see or order it. Your history is kept.'));});
 }
 if(state==='withdrawn')item(L('Return to menu'),async()=>{await setState('active');if(mayPublish)await publishDraft(path);await done(mayPublish?L('Back on your menu.'):L('Restored. Update your menu to show it to customers.'));});
 if(state==='archived')item(L('Restore product'),async()=>{await setState('active');await done(L('Restored to your products. Update your menu to show it to customers.'));});
 else item(L('Archive product'),async()=>{if(!confirm(L('Archive this product? It leaves your menu and product list. Orders, stock and history are kept.')))return;await setState('archived');await done(L('Archived. Orders, stock and history are kept.'));});
 item(L('Duplicate product'),async()=>{
  const c=await api(path);const made=await api(path+'/entries/'+e.id+'/duplicate','POST',{expected_revision:c.revision});
  editing=made.id;await done(L('Copy created with its pictures. Change the details, then save. Stock is not copied.'));
 });
 item(L('Share product'),()=>shareProduct(e,x));
 btn.onclick=()=>{const open=menu.hidden;for(const m of document.querySelectorAll('.p-menu')){m.hidden=true;}for(const k of document.querySelectorAll('.kebab')){k.setAttribute('aria-expanded','false');}menu.hidden=!open;btn.setAttribute('aria-expanded',String(open));if(open)menu.querySelector('button')?.focus();};
 const closeB=node('button',L('Close menu'));closeB.type='button';closeB.className='sheet-close';closeB.onclick=()=>{menu.hidden=true;btn.setAttribute('aria-expanded','false');btn.focus();};menu.append(closeB);
 menu.onkeydown=ev=>{if(ev.key==='Escape'){menu.hidden=true;btn.setAttribute('aria-expanded','false');btn.focus();}};
 row.append(btn,menu);
}
function variantRows(box,variants){
 const rows=[];
 const add=(v={})=>{
  const fs=node('fieldset');fs.className='variant-row';fs.append(node('legend',L('Variation')));
  const names=Object.keys(v.options||{}),rest=Object.fromEntries(names.slice(2).map(k=>[k,v.options[k]]));
  const r={fs,rest,sku:field(fs,L('SKU'),v.sku||''),k1:field(fs,L('Option name (e.g. Size)'),names[0]||''),v1:field(fs,L('Option value'),names[0]?v.options[names[0]]:''),k2:field(fs,L('Second option name (optional)'),names[1]||''),v2:field(fs,L('Second option value (optional)'),names[1]?v.options[names[1]]:''),price:field(fs,L('Variant price (blank: base price)'),v.amount_minor==null?'':v.__major||'')};
  const rm=node('button',L('Remove variation'));rm.type='button';rm.onclick=()=>{fs.remove();rows.splice(rows.indexOf(r),1);};fs.append(rm);rows.push(r);box.append(fs);return r;
 };
 for(const v of variants)add(v);
 return {add,read:(cur,hasBase)=>rows.flatMap(r=>{
  const g=x=>x.value.trim();if(![r.sku,r.k1,r.v1,r.k2,r.v2,r.price].some(g))return [];
  if(!g(r.sku)||!g(r.k1)||!g(r.v1)||Boolean(g(r.k2))!==Boolean(g(r.v2))||g(r.k2).toLowerCase()===g(r.k1).toLowerCase())throw Error(L('Use distinct option names and complete values'));
  if(g(r.price)&&!hasBase)throw Error(L('Set a base price first'));
  return [{sku:g(r.sku),options:{[g(r.k1)]:g(r.v1),...(g(r.k2)?{[g(r.k2)]:g(r.v2)}:{}),...r.rest},amount_minor:g(r.price)?minor(g(r.price),cur):null}];
 }),hasPrices:()=>rows.some(r=>r.price.value.trim())};
}
// The single add/edit form: picture, name, optional price and description, availability, then two save actions. Specialist settings are collapsed.
function productEditor(root,x,entry){
 const {url,classification,entries}=x,isNew=!entry,old=entry?.details||{},oldPrice=old.price,act=classification.activity;let path=x.path;
 const f=node('form');f.className='merchant-form product-editor';
 const back=node('button',L(act==='services'?'Back to services':'Back to products'));back.type='button';back.className='link-back';back.onclick=()=>run(async()=>{editing='';await renderSimple();});
 f.append(back,node('h3',isNew?L(act==='services'?'Add service':'Add product'):L(entry?.kind==='service'?'Edit service':'Edit product')));
 const cur0=oldPrice?.currency||businessCurrency(entries,classification);
 const pic=node('label');pic.className='pic-drop';
 const picIn=document.createElement('input');picIn.type='file';picIn.accept='image/png,image/jpeg,image/webp';picIn.className='visually-hidden';picIn.setAttribute('aria-label',L('Product picture'));
 const prompt=node('span',isNew?L('Add a picture'):L('Change picture'));prompt.className='pic-prompt';const hint=node('span',L('Take a photo or choose from gallery'));hint.className='pic-hint';
 const prev=node('span');prev.className='p-preview';if(entry&&(old.media||[]).length)prev.append(productThumb(entry,96));
 pic.append(picIn,prev,prompt,hint);f.append(pic);
 picIn.onchange=()=>{const file=picIn.files[0];if(file){prompt.textContent=L('Change picture');previewFile(file,prev);}};
 const name=field(f,L(act==='services'||entry?.kind==='service'?'Service name':'Product name'),entry?.name||'');name.required=true;name.maxLength=120;name.placeholder=L('e.g. Men’s shoes');
 const price=field(f,L('Price (')+cur0+')',oldPrice?major(oldPrice.amount_minor,oldPrice.currency):'');price.inputMode='decimal';price.placeholder=L('Leave blank if negotiable');
 const dl=node('label',L('Short description (optional)')),desc=node('textarea');desc.rows=3;desc.maxLength=300;desc.value=old.description||'';desc.setAttribute('aria-label',L('Short description (optional)'));desc.placeholder=L('Sizes, colours or other details');dl.append(desc);f.append(dl);
 const sw=node('label');sw.className='switch';const avail=document.createElement('input');avail.type='checkbox';avail.setAttribute('role','switch');avail.checked=isNew?true:!isSoldOut(entry);avail.setAttribute('aria-label',L('Available for sale'));sw.append(avail,node('span',L('Available for sale')));f.append(sw);
 // Specialist settings: collapsed by default and never required.
 const more=node('button',L('More options'));more.type='button';more.className='more-toggle';more.setAttribute('aria-expanded','false');
 const adv=node('div');adv.className='editor-advanced';adv.hidden=true;more.onclick=()=>{adv.hidden=!adv.hidden;more.setAttribute('aria-expanded',String(!adv.hidden));};f.append(more,adv);
 const currency=field(adv,L('Currency'),cur0,currencies.map(c=>[c,c]));
 currency.onchange=()=>{const t=L('Price (')+currency.value+')';price.setAttribute('aria-label',t);if(price.parentElement)price.parentElement.firstChild.nodeValue=t;};
 const kind=act==='mixed'&&isNew?field(adv,L('Type'),'product',[['product',L('Product')],['service',L('Service')]]):{value:entry?entry.kind:act==='services'?'service':'product'};
 const isProduct=()=>kind.value==='product';
 const qty=isNew?field(adv,L('Quantity in stock (optional — tracks stock)'),''):null;if(qty)qty.inputMode='numeric';
 if(!isNew)adv.append(node('p',L('Stock quantities are managed under More › Stock and availability.')));
 const sku=field(adv,L('SKU (optional)'),old.sku||'');sku.maxLength=64;
 const wording=field(adv,L('Availability wording shown to customers'),isSoldOut({details:old})?'In stock':old.specifications?.Availability||'In stock',[['In stock',L('In stock')],['Ask the seller',L('Ask the seller')]]);
 adv.append(node('h4',L('Variations')));const vbox=node('div');adv.append(vbox);
 const vars=variantRows(vbox,(old.variants||[]).map(v=>({...v,__major:v.amount_minor==null||!oldPrice?'':major(v.amount_minor,oldPrice.currency)})));
 const addv=node('button',L('Add variation'));addv.type='button';addv.onclick=()=>{vars.add().sku.focus();};adv.append(addv);
 const out=node('p');out.setAttribute('role','status');out.setAttribute('aria-live','polite');out.className='quick-status';
 async function save(mode){
  const nm=name.value.trim();if(!nm){out.textContent=L('Enter an item name.');name.focus();return;}
  const cur=currency.value;let priceDoc=null,onHand=null,variants,b64=null;
  try{
   const changedCur=oldPrice&&oldPrice.currency!==cur;
   if(changedCur&&(oldPrice.discount_minor!=null||(oldPrice.bulk||[]).length||vars.hasPrices()))throw Error(L('Remove currency-specific discounts, bulk prices and variant prices in advanced settings first'));
   if(price.value.trim()!=='')priceDoc={currency:cur,amount_minor:minor(price.value,cur),discount_minor:oldPrice?.discount_minor??null,bulk:oldPrice?.bulk||[]};
   variants=vars.read(cur,Boolean(priceDoc));
   if(qty&&qty.value.trim()!==''&&isProduct())onHand=whole(qty.value);
   if(picIn.files[0])b64=await browserPhoto(picIn.files[0]);
  }catch(e){out.textContent=TCDC_I18N.errorText(e);return;}
  const production=null;
  const changes=base=>({description:desc.value.trim(),sku:sku.value.trim(),specifications:{...(base.specifications||{}),Availability:avail.checked?wording.value:SOLD_OUT},price:priceDoc,variants,...(production?{production}:base.production?{production:null}:{})});
  lastCurrency=cur;out.textContent=L('Saving…');
  const rev=async()=>(await api(path)).revision;let id=entry?.id||null,stage=L('creating the item');
  try{
   if(isNew){
    if(!path){stage=L('creating your catalogue');const c=await api(url+'/catalogues','POST',{name:L('My products')});catId=c.id;path=url+'/catalogues/'+c.id;}
    id=(await api(path+'/entries','POST',{name:nm,kind:kind.value})).id;
    stage=L('saving details');await putDetails(path,id,await rev(),{},changes({}));
    if(b64){stage=L('saving the picture');await postPicture(path+'/entries/'+id+'/images',rev,nm,b64);}
    if(onHand!==null){stage=L('setting the stock quantity');const locs=await api(url+'/pcom/locations'),loc=locs.items.find(l=>l.is_default)||locs.items[0];if(!loc)throw Error('not_found');await api(url+'/branches/'+loc.id+'/inventory','POST',{catalogue_id:catId,entry_id:id,on_hand:onHand,threshold:0});}
   }else{
    let c=await freshEntry(path,id);if(!c.entry)throw Error('not_found');
    if(nm!==c.entry.name){stage=L('saving the name');await api(path+'/entries/'+id,'PATCH',{name:nm,expected_revision:c.revision});c=await freshEntry(path,id);}
    stage=L('saving details');await putDetails(path,id,c.revision,c.entry.details||{},changes(c.entry.details||{}));
    if(b64){stage=L('saving the picture');await replacePicture(path,id,nm,b64);}
   }
  }catch(e){
   const msg=id&&isNew?L('Item saved, but there was a problem ')+stage+L('. It is open so you can finish it. ')+TCDC_I18N.errorText(e):TCDC_I18N.errorText(e);
   if(id&&isNew){editing=id;await renderSimple();status(msg);}else out.textContent=msg;return;
  }
  if(mode==='preview'){previewing=id;editing='';await renderSimple();status(L('Saved to your draft. This is how customers will see it. Nothing is published yet.'));return;}
  let note=mode==='publish'?L('Saved and added to your menu.'):L('Saved to your catalogue.');
  if(mode==='publish'){try{await publishDraft(path);}catch(e){note=L('Saved to your catalogue, but the menu was not published: ')+TCDC_I18N.errorText(e);}}
  editing='';await renderSimple();status(note);
 }
 const bar=node('div');bar.className='quick-actions';
 for(const [mode,label,cls] of [...(x.canPublish?[['publish',L('Save & publish'),'primary']]:[]),['draft',L('Save as draft'),x.canPublish?'':'primary'],['preview',L('Save & preview'),'']]){const b=node('button',label);b.type='button';if(cls)b.className=cls;b.onclick=()=>run(()=>save(mode));bar.append(b);}
 f.onsubmit=e=>{e.preventDefault();run(()=>save(x.canPublish?'publish':'draft'));};
 if(!x.canPublish&&x.pub)f.append(node('p',L('Customers cannot see your products until Tentaship approves your business and first menu. Keep preparing them privately; see Review status under My products.')));
 f.append(bar,out);root.append(f);name.focus({preventScroll:true});
}
// UAT-02: merchant-visible review status. Only the first business publication, the first complete menu and a category change are reviewed.
async function loadPublication(url){try{return await api(url+'/pcom/publication');}catch{return null;}}
function verificationText(state){return L(state==='verified'?'Verified':state==='revoked'?'Badge revoked':state==='not_verified'?'Not yet verified':'Verification unavailable');}
function businessStatusLine(root,pub){const box=node('p',L('Business verification')+': '+verificationText(pub.verification_status)+' · '+L('Publication approval')+': '+L(REVIEW_TEXT[pub.business]||'Not submitted'));box.className='note';root.append(box);}
const REVIEW_TEXT={approved:'Approved',pending:'Waiting for review',corrections:'Corrections requested',rejected:'Not approved',not_submitted:'Not submitted',locked:'Opens after business approval',not_required:'Not required',suspended:'Suspended',effective:'Unchanged'};
// UAT-04J: the owner can send the required review straight from the preview or the menu bar (same authoritative endpoint and request keys).
function reviewButtons(parent,x){
 const {url,pub,catId}=x;if(!pub||active.role!=='owner')return 0;let n=0;
 const send=(label,body,note)=>{n++;action(parent,label,async()=>{await api(url+'/pcom/publication/reviews','POST',{...body,request_key:newKey()});previewing=null;await renderSimple();status(note);});};
 if(pub.can_submit?.first_business)send(pub.business==='corrections'||pub.business==='rejected'?L('Resubmit business for review'):L('Submit business for review'),{kind:'first_business'},L('Submitted. You can keep preparing products privately while Tentaship reviews your business.'));
 if(pub.can_submit?.first_menu&&catId)send(pub.menu==='corrections'||pub.menu==='rejected'?L('Resubmit menu for review'):L('Submit menu for review'),{kind:'first_menu',catalogue_id:catId},L('Submitted. Tentaship will review your first menu; later menu updates need no review.'));
 return n;
}
// R03J: plain delivery settings. Fees are typed in ordinary currency units and converted exactly; zone codes are generated, never typed.
const CHECKOUT_CURRENCIES=['UGX','KES','USD','EUR','GBP','KWD','AED','SAR','QAR','INR','BDT','JPY'];
const zoneCode=(label,used)=>{let base=label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||'area',c=base,n=2;while(used.has(c))c=base+'-'+(n++);used.add(c);return c;};
function deliveryCard(parent,url,check,dfltCur){
 const box=node('section');box.className='record delivery-card';box.append(node('h4',L('Collection and delivery')),node('p',L('Customers pay cash. Tentaship does not take any payment online.')));
 const f=node('form');f.className='merchant-form';
 const col=field(f,L('Customers can collect from you'),'',null,'checkbox');col.checked=!!check.collection;col.setAttribute('role','switch');
 const del=field(f,L('You can deliver to customers'),'',null,'checkbox');del.checked=!!check.delivery;del.setAttribute('role','switch');
 const cur0=check.delivery_currency||(check.delivery_zones?.[0]?.currency)||dfltCur,cur=field(f,L('Delivery currency'),CHECKOUT_CURRENCIES.includes(cur0)?cur0:'USD',CHECKOUT_CURRENCIES.map(c=>[c,c]));
 const fee=field(f,L('Standard delivery fee'),check.delivery_fee_minor?major(check.delivery_fee_minor,cur.value):'');fee.inputMode='decimal';fee.placeholder=L('Leave blank for free delivery');
 const zbox=node('fieldset');zbox.className='zone-rows';zbox.append(node('legend',L('Delivery areas with their own fee (optional)')));f.append(zbox);
 const addRow=(z={})=>{const row=node('div');row.className='zone-row';const nm=field(row,L('Area name'),z.label||''),amt=field(row,L('Fee for this area'),z.amount_minor!=null?major(z.amount_minor,z.currency||cur.value):'');nm.maxLength=60;amt.inputMode='decimal';const rm=node('button',L('Remove area'));rm.type='button';rm.onclick=()=>row.remove();row.append(rm);row._code=z.code||'';zbox.append(row);};
 for(const z of check.delivery_zones||[])addRow(z);
 const more=node('button',L('Add delivery area'));more.type='button';more.onclick=()=>addRow();f.append(more);
 const save=node('button',L('Save delivery settings'));save.className='primary';f.append(save);
 f.onsubmit=e=>{e.preventDefault();run(async()=>{
  const c=cur.value,body={collection:col.checked,delivery:del.checked,expected_revision:check.revision};
  const flat=fee.value.trim();body.delivery_fee_minor=flat?minor(flat,c):0;body.delivery_currency=body.delivery_fee_minor?c:null;
  const used=new Set(),zones=[];for(const row of zbox.querySelectorAll('.zone-row')){const [nm,amt]=row.querySelectorAll('input');const label=nm.value.trim();if(!label&&!amt.value.trim())continue;if(!label)throw Error(L('Give each delivery area a name.'));if(!amt.value.trim())throw Error(L('Enter a fee for each delivery area, or 0 for free.'));const code=row._code&&!used.has(row._code)?(used.add(row._code),row._code):zoneCode(label,used);zones.push({code,label,currency:c,amount_minor:minor(amt.value,c)});}
  body.delivery_zones=zones;
  await api(url+'/pcom/checkout','PUT',body);await renderSimple();status(L('Delivery settings saved.'));});};
 box.append(f);parent.append(box);
}
// R04: decisions are stored atomically by migration 0050. Approval never publishes anything.
const REVIEW_KIND={first_business:'your business',first_menu:'your first menu',category_change:'your category change'};
function reviewDecisionText(kind,outcome){
 const what=L(REVIEW_KIND[kind]||'your request');
 if(outcome==='approved'){
  const message={first_business:'Your business has been approved. Submit your first menu for approval before going live.',first_menu:'Your first menu has been approved. Check publication status and publish when ready.',category_change:'Your business category change has been approved.'}[kind];
  return L(message||'Approved')+(message?'':': '+what);
 }
 return (outcome==='corrections'?L('Corrections requested'):L('Not approved'))+': '+what;
}

// R03H: unread stored administrator decisions (migration 0050) with a per-person read mark. The fuller history stays in decisionNotices below.
async function storedNotices(parent,url){renderStoredNotices(parent,url,await api(url+'/pcom/notices').catch(()=>null));}
function renderStoredNotices(parent,url,d){
 if(!d||!d.unread)return;
 const box=node('section');box.className='record stored-notices';box.setAttribute('aria-label',L('New review decisions'));box.append(node('h4',L('New review decisions')));
 for(const n of d.items.filter(x=>!x.is_read)){
  const line=reviewDecisionText(n.kind,n.outcome);
  const row=node('p',line+' · '+new Date(n.created_at*1000).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}));row.dataset.stored=n.outcome;
  action(row,L('Mark as read'),async()=>{await api(url+'/pcom/notices','POST',{id:n.id});await renderSimple();});box.append(row);
 }
 parent.append(box);
}
// R03H: a recorded wish to take order requests; it grants nothing and never switches ordering on.
async function orderingWish(root,url){
 let cur=await api(url+'/pcom/ordering-preference').catch(()=>null);if(!cur)return;
 customForm(root,L('Ordering preferences'),f=>{
  const sw=field(f,L('I want to accept order requests'),'',null,'checkbox');sw.checked=cur.wants_orders;sw.setAttribute('role','switch');
  f.append(node('p',L('This only records your wish. Order requests can be switched on after your business is approved.')));
  return ()=>({expected_revision:cur.revision,wants_orders:sw.checked});
 },async d=>{cur=await api(url+'/pcom/ordering-preference','PUT',d);status(L('Saved.'));});
}
function decisionNotices(parent,pub,opts={}){
 const decided=(pub?.reviews||[]).filter(r=>r.decided_at&&['approved','corrections','rejected'].includes(r.status)).sort((a,b)=>b.decided_at-a.decided_at).slice(0,3);
 if(!decided.length)return 0;
 const box=node('section');box.className='record decision-notices';box.setAttribute('aria-label',L('Review decisions'));box.append(node('h4',L('Review decisions')));
 for(const r of decided){
  const when=new Date(r.decided_at*1000).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
  const line=reviewDecisionText(r.kind,r.status);
  const p=node('p',line+' · '+when+(r.decision_reason&&r.status!=='approved'?' — '+r.decision_reason:''));p.dataset.decision=r.status;box.append(p);
 }
 if(decided.some(r=>r.status==='approved'))box.append(node('p',L('Approval does not publish anything. You choose when to publish your menu.')));
 if(opts.after)opts.after(box);
 parent.append(box);return decided.length;
}
function publicationPanel(root,x){
 const {url,pub,catId}=x,box=node('section');box.className='record review-panel';box.setAttribute('aria-label',L('Review status'));
 box.append(node('h4',L('Review status')));businessStatusLine(box,pub);
 const dl=node('dl');dl.className='review-list';
 const row=(label,value,kind)=>{const r=(pub.reviews||[]).find(v=>v.kind===kind&&['corrections','rejected'].includes(v.status)&&v.status===value&&v.decision_reason);dl.append(node('dt',label),node('dd',L(REVIEW_TEXT[value]||value)+(r?' — '+r.decision_reason:'')));};
 row(L('Business'),pub.business,'first_business');row(L('First menu'),pub.menu,'first_menu');row(L('Category'),pub.category,'category_change');
 box.append(dl,node('p',L('Products, prices, stock and menu updates never need review.')));
 const acts=node('div');acts.className='quick-actions';
 const send=(label,body,note)=>action(acts,label,async()=>{await api(url+'/pcom/publication/reviews','POST',{...body,request_key:newKey()});await renderSimple();status(note);});
 if(active.role==='owner'){
  const fix=['corrections','rejected'].some(k=>[pub.business,pub.menu,pub.category].includes(k));if(fix)box.append(node('p',L('Read the note above, make the changes, then send it again. Your products stay private and nothing is lost.')));
  if(pub.can_submit?.first_business)send(pub.business==='corrections'||pub.business==='rejected'?L('Resubmit business for review'):L('Submit business for review'),{kind:'first_business'},L('Submitted. You can keep preparing products privately while Tentaship reviews your business.'));
  if(pub.can_submit?.first_menu&&catId)send(pub.menu==='corrections'||pub.menu==='rejected'?L('Resubmit menu for review'):L('Submit menu for review'),{kind:'first_menu',catalogue_id:catId},L('Submitted. Tentaship will review your first menu; later menu updates need no review.'));
 }
 box.append(acts);
 if(active.role==='owner'&&pub.can_submit?.category_change){
  const f=node('form');f.className='merchant-form';const l=node('label',L('Change business category')),sel=document.createElement('select');sel.setAttribute('aria-label',L('Change business category'));
  for(const k of Object.keys(ACTIVITY_LABEL))if(k!==pub.activity){const o=node('option',L(ACTIVITY_LABEL[k]));o.value=k;sel.append(o);}
  l.append(sel);const go=node('button',L('Request category change'));f.append(l,go,node('p',L('Your current category stays in effect until Tentaship approves the change. Products that no longer fit are archived, not deleted.')));
  f.onsubmit=e=>{e.preventDefault();run(async()=>{await api(url+'/pcom/publication/reviews','POST',{kind:'category_change',requested_activity:sel.value,request_key:newKey()});await renderSimple();status(L('Category change submitted for review.'));});};box.append(f);
 }
 root.append(box);
}
// Draft preview rendered by the real customer renderer on the server (escaped, no scripts). Draft pictures are drawn from authenticated fetches.
async function drawPictures(frame,url){
 const doc=frame.contentDocument;if(!doc)return;
 const seen=new WeakSet();
 // Draft pictures need the merchant's session, so each <img> is swapped for an authenticated canvas. Dialogs and the photo gallery are
 // built later by the page script, so new images are handled as they appear.
 const one=async img=>{
  if(seen.has(img))return;seen.add(img);
  const m=/^\/media\/([a-f0-9]{32})$/.exec(img.getAttribute('src')||'');if(!m)return;
  try{
   const res=await fetch('/api/v1'+url+'/images/'+m[1],{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!res.ok)return;
   const bmp=await decodePhoto(await res.blob());
   try{const c=doc.createElement('canvas');c.width=320;c.height=240;const sc=Math.max(320/bmp.width,240/bmp.height),w=bmp.width*sc,h=bmp.height*sc;c.getContext('2d').drawImage(bmp.source||bmp,(320-w)/2,(240-h)/2,w,h);c.className=img.className;c.setAttribute('role','img');c.setAttribute('aria-label',img.alt||'');c.style.width='100%';c.style.height=img.closest('.g-thumbs')?'100%':'auto';c.style.objectFit='cover';if(img.isConnected)img.replaceWith(c);}finally{bmp.close();}
  }catch{/* a missing picture never blocks the preview */}
 };
 const sweep=()=>{for(const img of [...doc.querySelectorAll('img')])one(img);};
 sweep();
 try{new MutationObserver(sweep).observe(doc.body,{childList:true,subtree:true});}catch{/* the first sweep is still done */}
}
// R03G: one definition of the product counters, used by Manage, Private preview and Public view.
// available = active and not marked sold out; onMenu = active items that are on the live published menu.
function productCounts(entries,live){
 const c={products:0,available:0,soldOut:0,removed:0,archived:0,onMenu:0,notOnMenu:0};
 for(const e of entries){const st=e.state||'active';
  if(st==='archived'){c.archived++;continue;}
  c.products++;
  if(st==='withdrawn'){c.removed++;continue;}
  if(isSoldOut(e))c.soldOut++;else c.available++;
  if(live){if(live.has(e.id))c.onMenu++;else c.notOnMenu++;}
 }
 return c;
}
function countsLine(c,menuLive){
 const p=node('p');p.className='p-counts';p.dataset.counts='1';p.setAttribute('role','status');
 const parts=[c.products+' '+L(c.products===1?'product':'products'),c.available+' '+L('available'),c.soldOut+' '+L('sold out')];
 if(c.removed)parts.push(c.removed+' '+L('removed from menu'));
 if(menuLive)parts.push(c.onMenu+' '+L('on your live menu'));
 p.textContent=parts.join(' · ');return p;
}
// Manage / Private preview / Public view. Private preview is the draft rendered for the signed-in merchant only;
// Public view fetches the page exactly as an anonymous customer receives it, so a draft can never appear there.
function perspectiveBar(parent,current){
 const bar=node('div');bar.className='segmented perspective-bar';bar.setAttribute('role','group');bar.setAttribute('aria-label',L('View as'));
 for(const [v,t] of [['manage',L('Manage')],['private',L('Private preview')],['public',L('Public view')]]){
  const b=node('button',t);b.type='button';b.dataset.perspective=v;b.setAttribute('aria-pressed',String(v===current));
  b.onclick=()=>run(async()=>{previewing=v==='private'?'menu':null;publicViewing=v==='public';await renderSimple();});bar.append(b);
 }
 parent.append(bar);return bar;
}
async function publicView(root,x){
 const {d,catId,sf}=x,bound=Boolean(sf?.configured&&sf.catalogue_id===catId),target=bound?(sf.public?sf.path:null):(d?.status==='published'?'/store/'+catId:null);
 const shell=node('div');shell.className='preview-shell public-view';shell.setAttribute('role','region');shell.setAttribute('aria-label',L('Public view'));
 perspectiveBar(shell,'public');root.append(shell);
 if(!target){
  const m=node('p',L('Customers cannot see this menu yet. Nothing here is public until it is approved and published.'));m.className='preview-note';m.dataset.state='not-public';shell.append(m);return;
 }
 const note=node('p',L('Public view — this is the page exactly as a customer who is not signed in receives it.'));note.className='preview-note';shell.append(note);
 let html;
 try{const res=await fetch(target,{credentials:'omit',cache:'no-store'});if(!res.ok)throw Error('public_view_unavailable');html=await res.text();}
 catch{const m=node('p',L('The public page could not be loaded right now. Try again in a moment.'));m.className='preview-note';shell.append(m);return;}
 const frame=document.createElement('iframe');frame.className='preview-frame';frame.title=L('Public customer view');frame.setAttribute('sandbox','allow-same-origin');frame.dataset.mode='desktop';
 frame.srcdoc=html.replace('<head>','<head><base target="_blank">');
 const a=node('a',L('Open published menu'));a.href=target;a.target='_blank';a.rel='noopener';a.className='link-button';
 const stage=node('div');stage.className='preview-stage';stage.append(frame);shell.append(a,stage);fitPreview(stage,frame);addEventListener('resize',()=>{if(stage.isConnected)fitPreview(stage,frame);});
}
async function previewView(root,x,id){
 const {url,path}=x,whole=id==='menu';
 const back=node('button',L('Back'));back.type='button';back.className='link-back';back.onclick=()=>run(async()=>{previewing=null;await renderSimple();});
 const r=await api(path+(whole?'':'/entries/'+id)+'/preview');
 const note=node('p',whole?L('Menu preview — this is how customers will see your menu. Nothing is published by previewing.'):L('Product preview — this is how customers will see this item. Nothing is published by previewing.'));note.className='preview-note';
 const frame=document.createElement('iframe');frame.className='preview-frame';frame.title=whole?L('Customer menu preview'):L('Customer product preview');frame.setAttribute('sandbox','allow-same-origin');
 frame.srcdoc=r.html.replace('<head>','<head><base target="_blank">');frame.onload=()=>{drawPictures(frame,url);};
 const shell=node('div');shell.className='preview-shell';shell.setAttribute('role','region');shell.setAttribute('aria-label',L('Customer preview'));shell.append(back,node('h3',whole?L('Menu preview'):L('Product preview')));if(whole)perspectiveBar(shell,'private');shell.append(note);root.append(shell);
 const bar=node('div');bar.className='quick-actions';
 const modes=node('div');modes.className='segmented';modes.setAttribute('role','group');modes.setAttribute('aria-label',L('Preview size'));for(const [m,t] of [['desktop',L('Desktop')],['mobile',L('Mobile')]]){const mb=action(modes,t,async()=>{frame.dataset.mode=m;for(const k of modes.querySelectorAll('button'))k.setAttribute('aria-pressed',String(k===mb));fitPreview(stage,frame);});mb.setAttribute('aria-pressed',String(m==='desktop'));}frame.dataset.mode='desktop';
 if(x.canPublish)action(bar,x.d?.status==='published'?L('Update menu with latest changes'):L('Publish menu'),async()=>{await publishDraft(path);previewing=null;await renderSimple();status(L('Menu published. Customers now see the latest items.'));});
 else if(x.pub){bar.append(node('p',L('Publishing needs a one-time approval from Tentaship. Your products stay private until then.')));if(!reviewButtons(bar,x)&&active.role!=='owner')bar.append(node('p',L('Ask the business owner to submit the review.')));}
 action(bar,L('Keep editing'),async()=>{previewing=null;await renderSimple();});
 // UAT-05C: when a menu is already live, offer its real public link (a new tab; the preview itself stays side-effect free).
 {const bound=x.sf?.configured&&x.sf.catalogue_id===x.catId,target=bound?(x.sf.public?x.sf.path:null):(x.d?.status==='published'?'/store/'+x.catId:null);
  if(target){const a=node('a',L('Open published menu'));a.href=target;a.target='_blank';a.rel='noopener';a.className='link-button';bar.append(a);}}
 const stage=node('div');stage.className='preview-stage';stage.append(frame);shell.append(bar,modes,stage);
 fitPreview(stage,frame);addEventListener('resize',()=>{if(stage.isConnected)fitPreview(stage,frame);});
}
// UAT-04M: Desktop renders the real page at a 1100px-wide layout scaled to fit (so it differs visibly from Mobile on a phone); Mobile is a 390px layout.
function fitPreview(stage,frame){
 const w=Math.max(280,stage.clientWidth||320),desktop=frame.dataset.mode==='desktop',h=Math.max(360,innerHeight-(desktop?300:340));
 if(desktop&&w<1100){const k=w/1100;frame.style.width='1100px';frame.style.height=Math.round(h/k)+'px';frame.style.transform='scale('+k+')';frame.style.transformOrigin='top left';stage.style.height=h+'px';}
 else{frame.style.width='';frame.style.height=h+'px';frame.style.transform='';frame.style.transformOrigin='';stage.style.height='';}
}
// R03F: each catalogue is its own card. Reordering is not offered: the server keeps no catalogue order (needs an Owner-approved migration).
async function catalogueCards(root,x){
 const {url,classification}=x,svc=classification.activity==='services';
 // R03F: the owner's saved card order (migration 0050); catalogues without a saved position keep their usual order after the others.
 const saved=(await api(url+'/pcom/catalogue-order').catch(()=>({order:[]}))).order||[];
 const cats=[...x.cats].sort((a,b)=>{const i=saved.indexOf(a.id),j=saved.indexOf(b.id);return (i<0?1e6:i)-(j<0?1e6:j);});
 const move=(id,by)=>run(async()=>{const ids=cats.map(c=>c.id),i=ids.indexOf(id),j=i+by;if(j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];await api(url+'/pcom/catalogue-order','PUT',{order:ids});await renderSimple();status(L('Catalogue order saved.'));});
 const head=node('div');head.className='p-head';head.append(node('h3',L('Your catalogues')));
 const add=node('form');add.className='merchant-form';const nl=node('label',L('New catalogue name')),ni=document.createElement('input');ni.type='text';ni.required=true;ni.maxLength=120;nl.append(ni);const ab=node('button',L('Create catalogue'));ab.className='primary';add.append(nl,ab);
 add.onsubmit=e=>{e.preventDefault();run(async()=>{const c=await api(url+'/catalogues','POST',{name:ni.value.trim()});catId=c.id;catPicked=true;catCards=false;editing='';await renderSimple();status(L('Catalogue created.'));});};
 root.append(head);
 const list=node('ul');list.className='p-list catalogue-cards';
 for(const c of cats){
  const li=node('li');li.className='record catalogue-card';li.dataset.catalogue=c.id;
  const st=c.status==='published'?L('Published'):L('Not published');
  li.append(node('h4',c.name),node('p',st));
  const row=node('div');row.className='p-actions';
  const open=(then)=>run(async()=>{catId=c.id;catPicked=true;catCards=false;editing=then==='add'?'new':'';catManage='';await renderSimple();});
  const viewBtn=node('button',L('View catalogue'));viewBtn.type='button';viewBtn.onclick=()=>open('view');
  const addp=node('button',L(svc?'Add service':'Add product'));addp.type='button';addp.onclick=()=>open('add');
  const mg=node('button',L('Manage'));mg.type='button';mg.setAttribute('aria-expanded',String(catManage===c.id));mg.onclick=()=>run(async()=>{catManage=catManage===c.id?'':c.id;catArmed='';await renderSimple();});
  row.append(viewBtn,addp,mg);li.append(row);
  if(catManage===c.id){
   const panel=node('div');panel.className='catalogue-manage';
   const rf=node('form');rf.className='merchant-form';const rl=node('label',L('Catalogue name')),ri=document.createElement('input');ri.type='text';ri.required=true;ri.maxLength=120;ri.value=c.name;rl.append(ri);const rs=node('button',L('Save name'));rs.className='primary';rf.append(rl,rs);
   rf.onsubmit=e=>{e.preventDefault();run(async()=>{const nm=ri.value.trim();if(nm&&nm!==c.name)await api(url+'/catalogues/'+c.id,'PATCH',{expected_revision:c.revision,name:nm});catManage='';await renderSimple();status(L('Catalogue name saved.'));});};
   panel.append(rf);
   if(cats.length>1){const pos=cats.findIndex(k=>k.id===c.id),mv=node('div');mv.className='quick-actions';
    const up=node('button',L('Move earlier'));up.type='button';up.disabled=pos===0;up.onclick=()=>move(c.id,-1);
    const dn=node('button',L('Move later'));dn.type='button';dn.disabled=pos===cats.length-1;dn.onclick=()=>move(c.id,1);mv.append(up,dn);panel.append(mv);}
   if(cats.length>1){const arch=node('button',catArmed===c.id?L('Confirm: archive this catalogue (cannot be undone)'):L('Archive catalogue'));arch.type='button';arch.className='danger';
    arch.onclick=()=>run(async()=>{if(catArmed!==c.id){catArmed=c.id;await renderSimple();return;}await api(url+'/catalogues/'+c.id+'/archive','POST',{expected_revision:c.revision});if(catId===c.id)catId='';catManage='';catArmed='';await renderSimple();status(L('Catalogue archived. It is no longer shown to customers.'));});panel.append(arch);}
   else panel.append(node('p',L('Your only catalogue cannot be archived. Create another one first.')));
   li.append(panel);
  }
  list.append(li);
 }
 root.append(list,add);
}
async function catalogueHome(root,x){
 const {url,path,d,catId}=x,entries=d.draft.entries;
 const [sf,pub]=await Promise.all([path?api(url+'/pcom/storefront').catch(()=>null):Promise.resolve(null),loadPublication(url)]);
 const bound=Boolean(sf&&sf.configured&&sf.catalogue_id===catId),live=bound&&sf.public?new Set(sf.items.map(i=>i.id)):null;
 const canPublish=typeof pub?.can_publish==='boolean'?pub.can_publish:Boolean(active.participation.local_capabilities?.publication);
 x={...x,entries,sf,live,bound,pub,canPublish};
 if(publicViewing&&path)return publicView(root,x);
 if(previewing!==null)return previewView(root,x,previewing);
 if(photosFor){const target=entries.find(e=>e.id===photosFor);if(target)return photoManager(root,x,target);photosFor='';}
 if(editing){const target=editing==='new'?null:entries.find(e=>e.id===editing);if(editing==='new'||target)return productEditor(root,x,target||null);editing='';}
 if(path)perspectiveBar(root,'manage');
 const head=node('div');head.className='p-head';head.append(node('h3',L(x.classification.activity==='services'?'My services':'My products')));if(path&&x.cats){const all=node('button',L('All catalogues'));all.type='button';all.className='link-back';all.onclick=()=>run(async()=>{catCards=true;catManage='';await renderSimple();});head.append(all);}
 const add=node('button',L(x.classification.activity==='services'?'Add service':'Add product'));add.type='button';add.className='primary';add.onclick=()=>run(async()=>{editing='new';await renderSimple();});head.append(add);root.append(head);
 if(!entries.length){
  const empty=node('section');empty.className='record p-empty';empty.append(node('h4',L(x.classification.activity==='services'?'Add your first service':'Add your first product')),node('p',L('A picture, a name and a price is all you need. It takes about 30 seconds.')));root.append(empty);
 }else{
  const live1=d.status==='published';
  const bar=node('div');bar.className='p-menu-status';bar.append(node('span',live1?L('Your menu is live.'):L('Your menu is not published yet.')));
  if(canPublish)action(bar,live1?L('Update menu with latest changes'):L('Publish menu'),async()=>{await publishDraft(path);await renderSimple();status(L('Menu published. Customers now see the latest items.'));});
  else if(pub){bar.append(node('span',L('Publishing needs approval first.')));reviewButtons(bar,x);}
  if(path)action(bar,L('Preview menu'),async()=>{previewing='menu';await renderSimple();});
  root.append(bar);root.append(countsLine(productCounts(entries,live),Boolean(live)));
  if(pub)publicationPanel(root,x);
  const sq=node('input');sq.type='search';sq.value=entryQuery;sq.className='p-search';sq.placeholder=L('Search your products');sq.setAttribute('aria-label',L('Search your products'));
  const chips=node('div');chips.className='p-chips';chips.setAttribute('role','group');chips.setAttribute('aria-label',L('Filter products'));
  const box=node('ul');box.className='p-list';const foot=node('p');foot.className='p-foot';foot.setAttribute('role','status');
  const paint=()=>{
   box.replaceChildren();const q=entryQuery.toLowerCase();
   const match=entries.filter(e=>(!q||e.name.toLowerCase().includes(q))&&((catFilter==='archived')===((e.state||'active')==='archived'))&&(catFilter==='all'||catFilter==='archived'||(catFilter==='sold')===isSoldOut(e)));
   for(const e of match.slice(0,entryLimit)){
    const li=node('li');li.className='p-row';const main=node('button');main.type='button';main.className='p-main';main.setAttribute('aria-label',L('Edit product')+': '+e.name);main.onclick=()=>run(async()=>{editing=e.id;await renderSimple();});
    const text=node('span');text.className='p-text';const nm=node('span',e.name);nm.className='p-name';const pr=node('span',priceText(e));pr.className='p-price';
    const stText=[e.state==='archived'?L('Archived'):e.state==='withdrawn'?L('Removed from menu'):isSoldOut(e)?L('Sold out'):L('Available'),live&&(e.state||'active')==='active'?(live.has(e.id)?L('On menu'):L('Not on menu yet')):null].filter(Boolean).join(' · ');const st=node('span',stText);st.className='p-status '+(isSoldOut(e)?'sold':'ok');
    text.append(nm,pr,st);main.append(productThumb(e),text);li.append(main);productMenu(li,e,x);box.append(li);
   }
   foot.textContent=match.length?match.length+' '+(match.length===1?L('product'):L('products')):L('No products match your search.');
   if(match.length>entryLimit){const li=node('li'),more=node('button',L('Show more items')+' ('+(match.length-entryLimit)+')');more.type='button';more.onclick=()=>{entryLimit+=25;paint();};li.append(more);box.append(li);}
  };
  for(const [v,label] of [['all',L('All products')],['available',L('Available')],['sold',L('Sold out')],...(entries.some(e=>e.state==='archived')?[['archived',L('Archived')]]:[])]){const b=node('button',label);b.type='button';b.setAttribute('aria-pressed',String(catFilter===v));b.onclick=()=>{catFilter=v;for(const k of chips.children)k.setAttribute('aria-pressed',String(k===b));entryLimit=25;paint();};chips.append(b);}
  sq.oninput=()=>{entryQuery=sq.value.trim();entryLimit=25;paint();};
  root.append(sq,chips,box,foot);paint();
 }
 await catalogueSettings(root,x);
}
async function catalogueSettings(root,x){
const {url,path,d,classification}=x;
if(!path)return;
const adv=node('section');adv.hidden=!advOpen;adv.className='advanced-settings';const advToggle=node('button',L('Publishing and storefront settings'));advToggle.type='button';advToggle.setAttribute('aria-expanded',String(advOpen));advToggle.onclick=()=>{advOpen=!advOpen;adv.hidden=!advOpen;advToggle.setAttribute('aria-expanded',String(advOpen));};root.append(advToggle,adv);
const sf=await api(url+'/pcom/storefront');
adv.append(node('h3',L('Permanent storefront')),node('p',L('Reserve a storefront link for this catalogue. Published content only. The first catalogue binding is permanent; old aliases stay reserved.')));
if(active.role==='owner'&&(!sf.configured||sf.catalogue_id===catId)){form(adv,L('Storefront address'),[[L('Short address (lowercase letters, digits, hyphens)'),sf.alias||'']],([alias])=>api(url+'/pcom/storefront','PUT',{catalogue_id:catId,alias,expected_revision:sf.revision}));}
if(sf.configured){const discovery=await api(url+'/pcom/discovery');adv.append(node('p',discovery.enabled?L('Discovery enabled when storefront is published.'):L('Not listed in public discovery. Direct published links remain available.')));if(active.role==='owner')form(adv,L('Public discovery'),[[L('List business and published items in public search'),discovery.enabled?'yes':'no',yesNo]],([v])=>api(url+'/pcom/discovery','PUT',{enabled:v==='yes',expected_revision:discovery.revision}));const check=await api(url+'/pcom/checkout');deliveryCard(adv,url,check,businessCurrency(d.draft.entries,classification));adv.append(node('p',sf.public?L('Published storefront'):L('Private storefront — publish to enable links')));if(sf.public){for(const [label,href] of [[L('Permanent link'),sf.path],[L('Short link'),sf.alias_path],...sf.items.map(x=>[x.name,x.path])]){const line=node('p'),a=node('a',label+' — '+href);a.href=href;line.append(a);if(label===L('Permanent link')||label===L('Short link')){const full=new URL(href,window.location.origin).href;const input=field(line,L('Shareable ')+label.toLowerCase(),full);input.readOnly=true;action(line,L('Copy ')+label.toLowerCase(),async()=>{if(!navigator.clipboard)throw Error(L('Select and copy the displayed address.'));await navigator.clipboard.writeText(full);status(L('Link copied.'));});}adv.append(line);}action(adv,L('Download storefront QR'),async()=>{const response=await fetch('/api/v1'+url+'/pcom/storefront/qr',{headers:{Authorization:'Bearer '+token}});if(!response.ok)throw Error(L('QR unavailable'));const blob=await response.blob(),href=URL.createObjectURL(blob),a=node('a',L('Download'));a.href=href;a.download='tentaship-storefront.svg';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);});}}
form(adv,L('Rename catalogue'),[[L('Name'),d.name]],([name])=>api(path,'PATCH',{name,expected_revision:d.revision}));
adv.append(node('p',L('Publishing shares this draft with guests; it does not activate payments. Institutional eligibility applies.')));
action(adv,L('Publish current draft'),async()=>{await api(path+'/publish','POST',{expected_revision:d.revision});await renderSimple();status(L('Published. Open your storefront and share the direct link or QR.'));});
if(d.status==='published'){const a=node('a',L('Open published catalogue'));a.href='/store/'+catId;adv.append(a);action(adv,L('Withdraw catalogue'),async()=>{if(!confirm(L('Withdraw this catalogue from public access?')))return;await api(path+'/unpublish','POST',{});await renderSimple();status(L('Withdrawn.'));});}
const ordering=await api(path+'/ordering');form(adv,L('Customer ordering'),[[L('Order requests'),ordering.enabled?'yes':'no',yesNo]],([v])=>api(path+'/ordering','PUT',{enabled:v==='yes'}));
const modes=await api(path+'/request-modes');if(['quotations','mixed','products','services'].includes(classification.activity))form(adv,L('Customer quotation requests'),[[L('Quotations'),modes.quote?'yes':'no',yesNo]],([v])=>api(path+'/request-modes','PUT',{kind:'quote',enabled:v==='yes'}));if(['services','mixed'].includes(classification.activity))form(adv,L('Customer appointment requests'),[[L('Appointments'),modes.appointment?'yes':'no',yesNo]],([v])=>api(path+'/request-modes','PUT',{kind:'appointment',enabled:v==='yes'}));
form(adv,L('Create catalogue'),[[L('Catalogue name')]],async([name])=>{catId=(await api(url+'/catalogues','POST',{name})).id;});
}
function shareCard(root,{full,target,url}){
 const c=node('section');c.className='record share-card';c.setAttribute('aria-label',L('Share your business'));
 c.append(node('h3',L('Share your business')),node('p',active.name));
 const img=node('canvas');img.setAttribute('role','img');img.setAttribute('aria-label',L('QR code that opens ')+active.name+L(' menu directly'));img.width=240;img.height=240;img.className='share-qr';c.append(img);
 const dest=node('p',L('This code opens: ')+new URL(target,window.location.origin).href);dest.className='qr-destination';c.append(dest);
 const opts=node('fieldset');opts.className='qr-options';opts.append(node('legend',L('Customise your code')));
 const qrColor=field(opts,L('Code colour'),'#000000',[['#000000',L('Black')],['#0b3d91',L('Dark blue')],['#14532d',L('Dark green')],['#7f1d1d',L('Dark red')]]);
 const qrSize=field(opts,L('Size for saving and printing'),'768',[['512',L('Small')],['768',L('Medium')],['1200',L('Large')]]);
 const showName=field(opts,L('Show the business name under the code'),'',null,'checkbox');showName.checked=true;
 qrColor.onchange=()=>redraw();showName.onchange=()=>redraw();opts.append(node('p',L('Only dark colours on white are offered so phones can always scan the code. The code itself never changes.')));c.append(opts);
 const inp=field(c,L('Shareable menu link'),full);inp.readOnly=true;
 const qr=async()=>{const r=await fetch('/api/v1'+url+'/pcom/storefront/qr',{headers:{Authorization:'Bearer '+token}});if(!r.ok)throw Error(L('QR unavailable'));return r.blob();};
 let qrShape=null;const paintQr=(cv,size,color,caption)=>{const x=cv.getContext('2d'),extra=caption?Math.round(size*.14):0;cv.width=size;cv.height=size+extra;x.setTransform(1,0,0,1,0,0);x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.save();x.scale(size/qrShape.vb[2],size/qrShape.vb[3]);x.fillStyle=color;x.fill(new Path2D(qrShape.d));x.restore();if(caption){x.fillStyle='#000';x.font='600 '+Math.round(size*.06)+'px system-ui,sans-serif';x.textAlign='center';x.fillText(caption.slice(0,40),size/2,size+Math.round(extra*.62));}};
 const redraw=()=>{if(qrShape)paintQr(img,240,qrColor.value,showName.checked?active.name:'');};
 qr().then(async b=>{const doc=new DOMParser().parseFromString(await b.text(),'image/svg+xml'),vb=(doc.documentElement.getAttribute('viewBox')||'').split(' ').map(Number),d=doc.querySelector('path')?.getAttribute('d');if(vb.length!==4||!d||!/^[Mhvz0-9 .\-]+$/.test(d))throw Error('bad');qrShape={vb,d};redraw();}).catch(()=>{img.setAttribute('aria-label',L('QR unavailable'));});
 action(c,L('Copy link'),async()=>{if(!navigator.clipboard)throw Error(L('Select and copy the displayed address.'));await navigator.clipboard.writeText(full);status(L('Link copied.'));});
 action(c,L('Download QR'),async()=>{const blob=await qr(),href=URL.createObjectURL(blob),a2=node('a',L('Download'));a2.href=href;a2.download='menu-qr.svg';a2.click();setTimeout(()=>URL.revokeObjectURL(href),1000);});
 action(c,L('Save as picture (PNG)'),async()=>{if(!qrShape)throw Error(L('QR unavailable'));const cv=document.createElement('canvas');paintQr(cv,Number(qrSize.value),qrColor.value,showName.checked?active.name:'');const blob=await new Promise(r=>cv.toBlob(r,'image/png'));const href=URL.createObjectURL(blob),a2=node('a',L('Download'));a2.href=href;a2.download='menu-qr.png';a2.click();setTimeout(()=>URL.revokeObjectURL(href),1000);});
 action(c,L('Print QR sheet'),async()=>{if(!qrShape)throw Error(L('QR unavailable'));const cv=document.createElement('canvas');paintQr(cv,Number(qrSize.value),qrColor.value,showName.checked?active.name:'');const sheet=node('div');sheet.id='qr-print';const pic=document.createElement('img');pic.alt=L('QR code that opens ')+active.name+L(' menu directly');pic.src=cv.toDataURL('image/png');sheet.append(pic,node('p',L('Scan to see our menu')),node('p',full));document.body.append(sheet);document.body.classList.add('printing-qr');const done=()=>{sheet.remove();document.body.classList.remove('printing-qr');removeEventListener('afterprint',done);};addEventListener('afterprint',done);if(typeof print==='function')print();else done();});
 // R03K: visibility is independent of the code. A published menu is always reachable by its QR/link; Discover listing is a separate owner choice.
 if(active.role==='owner')api(url+'/pcom/discovery').then(dv=>{const box=node('div');box.className='qr-visibility';box.append(node('h4',L('Who can find your menu')));const status2=node('p',dv.enabled?L('Your menu is reachable by your QR code or link, and is also listed in Discover.'):L('Your menu is reachable only by your QR code or link. It is not listed in Discover.'));box.append(status2);
  const b=node('button',dv.enabled?L('Stop listing in Discover'):L('Also list in Discover'));b.type='button';b.onclick=()=>run(async()=>{await api(url+'/pcom/discovery','PUT',{enabled:!dv.enabled,expected_revision:dv.revision});await renderSimple();status(dv.enabled?L('Removed from Discover. Your QR code and link still work.'):L('Listed in Discover.'));});box.append(b);c.append(box);}).catch(()=>{});
 const wa=node('a',L('Share on WhatsApp'));wa.className='button-link';wa.href='https://wa.me/?text='+encodeURIComponent(active.name+' — '+full);wa.target='_blank';wa.rel='noopener noreferrer';c.append(wa);
 const pv=node('a',L('Preview menu'));pv.className='button-link';pv.href=target;pv.target='_blank';pv.rel='noopener';c.append(pv);
 c.append(node('p',L('This link and QR code stay the same when you change products, prices, pictures or menu content. Sharing on WhatsApp opens WhatsApp, outside Tentaship.')));
 root.append(c);
}
// Business Link: existing QR destinations and existing aggregate counts. No new transaction engine.
// The only encoded data is a public /q/{id} address; no customer/merchant credentials.
function checkedQR(record,origin){
 const u=new URL(record.destination),m=record.matrix;
 if(u.origin!==origin||!/^\/q\/[a-f0-9]{32}$/.test(u.pathname)||u.search||u.hash||u.username||u.password||!Array.isArray(m)||m.length<21||m.length>177||(m.length-21)%4!==0||!m.every(r=>Array.isArray(r)&&r.length===m.length&&r.every(v=>typeof v==='boolean')))throw Error(L('QR unavailable'));
 return {destination:u.href,matrix:m};
}
function qrSVG(record){const m=record.matrix,n=m.length+8;let d='';m.forEach((r,y)=>r.forEach((v,x)=>{if(v)d+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';}));return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+n+' '+n+'" width="768" height="768" shape-rendering="crispEdges"><rect width="'+n+'" height="'+n+'" fill="#fff"/><path fill="#000" d="'+d+'"/></svg>';}
function paintMarketingQR(canvas,record,size=768){const m=record.matrix,n=m.length+8,unit=Math.max(1,Math.floor(size/n));canvas.width=canvas.height=unit*n;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';m.forEach((row,y)=>row.forEach((v,x)=>{if(v)ctx.fillRect((x+4)*unit,(y+4)*unit,unit,unit);}));}
// Small vector PDF, one public QR per A4 page. ASCII URLs only; no remote service, canvas
// or uploaded document. Preserve four white modules and use integral module coordinates.
function qrPackPDF(records){
 if(!records.length||records.length>12)throw Error(L('Select one to twelve QR codes.'));
 const objects=['',''];const add=s=>(objects.push(s),objects.length);const pages=[];const font=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
 for(const r of records){
  if(!/^https?:\/\/[A-Za-z0-9.:[\]-]+\/q\/[a-f0-9]{32}$/.test(r.destination))throw Error(L('QR unavailable'));
  const m=r.matrix,n=m.length+8,unit=Math.max(1,Math.floor(420/n)),w=n*unit,x=Math.floor((595-w)/2),y=280;
  let content='1 1 1 rg 0 0 595 842 re f\n0 0 0 rg\n';
  m.forEach((row,iy)=>row.forEach((v,ix)=>{if(v)content+=(x+(ix+4)*unit)+' '+(y+(n-5-iy)*unit)+' '+unit+' '+unit+' re f\n';}));
  content+='BT /F1 24 Tf 64 765 Td (Scan to open the business menu) Tj ET\nBT /F1 10 Tf 64 224 Td ('+r.destination.replace(/[()\\]/g,'\\$&')+') Tj ET\n';
  const stream=add('<< /Length '+content.length+' >>\nstream\n'+content+'endstream');
  pages.push(add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 '+font+' 0 R >> >> /Contents '+stream+' 0 R >>'));
 }
 objects[0]='<< /Type /Catalog /Pages 2 0 R >>';objects[1]='<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map(p=>p+' 0 R').join(' ')+'] >>';
 let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((v,i)=>{offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+v+'\nendobj\n';});const xref=pdf.length;
 pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return new Blob([pdf],{type:'application/pdf'});
}
function downloadMarketing(blob,name){const href=URL.createObjectURL(blob),a=node('a');a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);}
async function qrMarketing(root,url,sf){
 if(!sf.public||!['owner','manager'].includes(active.role))return;
 const section=node('details');section.className='record marketing-qr';section.append(node('summary',L('QR and marketing materials')));root.append(section);
 const body=node('div');section.append(body);let armed=false;
 const load=async()=>{body.replaceChildren();const [q,b]=await Promise.all([api(url+'/qr'),api(url+'/pcom/locations')]);b.items=(b.items||[]).filter(v=>!v.retired).map(v=>({id:v.id,name:v.private_label||v.label||L('Location')}));const rows=q.items.filter(r=>r.catalogue_id===sf.catalogue_id),items=sf.items.filter(r=>r.kind==='product');
 const f=node('form');f.className='merchant-form';f.append(node('h4',L('Create a QR code')));
 const choices=[['business',L('Menu QR')],...(items.length?[['product',L('Product QR')]]:[]),...(b.items.length?[['table',L('Table QR')]]:[])];
 const kind=field(f,L('QR type'),'business',choices),name=field(f,L('Public QR label'),'');name.required=true;name.maxLength=120;
 const item=field(f,L('Published product'),items[0]?.id||'',items.map(v=>[v.id,v.name])),branch=field(f,L('Table location'),b.items[0]?.id||'',b.items.map(v=>[v.id,v.name]));
 const sync=()=>{item.parentElement.hidden=kind.value!=='product';branch.parentElement.hidden=kind.value!=='table';};kind.onchange=sync;sync();
 f.append(node('p',L('Table labels are public context only; they do not verify location or authorize ordering.')));
 const create=node('button',L('Create QR code'));create.type='submit';f.append(create);body.append(f);
 f.onsubmit=e=>{e.preventDefault();if(armed||!name.value.trim())return;const payload={catalogue_id:sf.catalogue_id,kind:kind.value,label:name.value.trim(),...(kind.value==='product'?{target_id:item.value}:kind.value==='table'?{branch_id:branch.value}:{})};
 if(rows.some(r=>r.kind===payload.kind&&r.label===payload.label&&(r.target_id??null)===(payload.target_id??null)&&(r.branch_id??null)===(payload.branch_id??null))){status(L('A matching QR code already exists.'));return;}
 if(!confirm(L('Create this permanent public QR destination?')))return;armed=true;run(async()=>{try{await api(url+'/qr','POST',payload);await load();status(L('QR code created.'));}catch(e){status(L('Creation not confirmed. Reload QR codes before trying again.'));}});};
 const chosen=new Set();const selection=node('fieldset');selection.append(node('legend',L('Choose up to 12 active codes for a PDF print pack')));body.append(selection);
 const fetchQR=async id=>checkedQR(await api(url+'/qr/'+id+'/print'),location.origin);
 for(const r of rows){const row=node('article');row.className='record';const h=node('h4',r.label);h.setAttribute('data-user','');row.append(h,node('p',L(r.kind)+' · '+L(r.status)));selection.append(row);
  if(r.status==='active'){const sel=field(row,L('Include in print pack'),'',null,'checkbox');sel.onchange=()=>{if(sel.checked&&chosen.size>=12){sel.checked=false;status(L('Select one to twelve QR codes.'));return;}if(sel.checked)chosen.add(r.id);else chosen.delete(r.id);};
   const panel=node('div');row.append(panel);
   action(row,L('Preview QR'),async()=>{const data=await fetchQR(r.id);panel.replaceChildren();const cv=node('canvas');cv.className='share-qr';cv.setAttribute('role','img');cv.setAttribute('aria-label',L('Public QR code'));paintMarketingQR(cv,data,320);const address=node('p',data.destination);address.dir='ltr';panel.append(cv,address);});
   action(row,L('Copy public link'),async()=>{const data=await fetchQR(r.id);await navigator.clipboard.writeText(data.destination);status(L('Link copied.'));});
   action(row,L('Download SVG'),async()=>downloadMarketing(new Blob([qrSVG(await fetchQR(r.id))],{type:'image/svg+xml'}),'tentaship-qr.svg'));
   action(row,L('Download PNG'),async()=>{const data=await fetchQR(r.id),cv=node('canvas');paintMarketingQR(cv,data);const blob=await new Promise(v=>cv.toBlob(v,'image/png'));if(!blob)throw Error(L('QR unavailable'));downloadMarketing(blob,'tentaship-qr.png');});
  }
  if(r.status!=='retired'){const next=r.status==='active'?'disabled':'active';action(row,L(next==='disabled'?'Disable QR':'Enable QR'),async()=>{if(!confirm(L('Change availability of this public QR code?')))return;await api(url+'/qr/'+r.id,'PATCH',{status:next,expected_revision:r.revision});await load();status(L('QR code updated.'));});
   action(row,L('Retire QR'),async()=>{if(!confirm(L('Retire this QR code permanently?')))return;await api(url+'/qr/'+r.id,'PATCH',{status:'retired',expected_revision:r.revision});await load();status(L('QR code updated.'));});}
 }
 action(body,L('Download PDF print pack'),async()=>{if(!chosen.size)throw Error(L('Select one to twelve QR codes.'));const data=[];for(const id of chosen)data.push(await fetchQR(id));downloadMarketing(qrPackPDF(data),'tentaship-qr-print-pack.pdf');status(L('Print pack ready.'));});
 armed=false;};
 section.ontoggle=()=>{if(section.open)run(load);};
}
async function businessInsights(root,url){
 const details=node('details');details.className='record';details.append(node('summary',L('Business insights')));const panel=node('div');details.append(panel);root.append(details);
 const load=async()=>{panel.replaceChildren();const d=await api(url+'/pcom/business-insights');panel.append(node('h4',L('Last 7 UTC calendar days')),node('p',L('QR requests')+': '+d.qr_requests),node('p',L('Orders submitted')+': '+d.orders_submitted),node('p',L('Followers')+': '+d.followers),node('p',L('QR requests can include repeat scans. Orders are not attributed to QR codes. No unique visitor or conversion rate is measured.')),node('p',L('Followers are anonymous browser keys, not people: one person can follow from several browsers, and nothing is sent to followers.')));action(panel,L('Refresh'),load);};
 details.ontoggle=()=>{if(details.open)run(load);};
}
// Save to the existing versioned catalogue design. It stays a draft until the
// merchant separately previews/publishes through existing publication controls.
function businessAppearance(root,x){
 if(active.role!=='owner')return;
 const {path,d}=x,link=d.draft.storefront?.business_link??{},images=[];
 const seen=new Set();
 for(const e of d.draft.entries.filter(e=>!e.state||e.state==='active'))for(const m of e.details?.media??[])if(m.kind==='image'&&/^\/media\/[a-f0-9]{32}$/.test(m.url)&&!seen.has(m.url)){seen.add(m.url);images.push({url:m.url,name:e.name+' — '+(m.alt||e.name)});}
 const area=node('details');area.className='record business-appearance';area.append(node('summary',L('Business appearance')));root.append(area);
 const f=node('form');f.className='merchant-form';area.append(f);
 const options=[['',L('None')],...images.map(m=>[m.url,m.name])];
 const logo=field(f,L('Logo'),link.logo||'',options),cover=field(f,L('Cover image'),link.cover||'',options);
 f.append(node('p',L('Choose existing catalogue images, or upload a logo or cover image. Images stay private until the menu is published.')));
 for(const [role,text] of [['logo',L('Upload a logo')],['cover',L('Upload a cover image')]]){
  const row=node('div');row.className='brand-upload';const fi=node('input');fi.type='file';fi.accept='image/png,image/jpeg,image/webp';fi.setAttribute('aria-label',text);
  const up=node('button',text);up.type='button';
  up.onclick=()=>{if(busy)return;if(!fi.files[0]){status(L('Choose a PNG or JPEG photo first.'));return;}
   if(!confirm(L('Save this image as a private draft? Publishing is a separate action.')))return;
   run(async()=>{const b64=await browserPhoto(fi.files[0]);await api(path+'/brand-image','POST',{expected_revision:d.revision,role,base64:b64});await renderSimple();status(L('Image saved as a private draft. Preview before publishing.'));view().querySelector('.business-appearance summary')?.focus();});};
  row.append(fi,up);f.append(row);}
 const gallery=node('fieldset');gallery.append(node('legend',L('Gallery images (up to 12)')));
 const galleryRows=[];
 for(const m of images){const l=node('label'),cb=node('input');cb.type='checkbox';cb.checked=(link.gallery??[]).includes(m.url);l.append(cb,node('span',m.name));gallery.append(l);galleryRows.push([cb,m.url]);cb.onchange=()=>{if(galleryRows.filter(([c])=>c.checked).length>12){cb.checked=false;status(L('Choose up to 12 gallery images.'));}};}
 if(!images.length)gallery.append(node('p',L('Add images to catalogue products first.')));
 f.append(gallery);
 const tbl=node('fieldset');tbl.append(node('legend',L('Table ordering')));const tcl=node('label'),tcb=node('input');tcb.type='checkbox';tcb.checked=link.table_ordering===true;tcl.append(tcb,node('span',L('Let customers order from table codes. Off unless you turn it on.')));tbl.append(tcl,node('p',L('Customers see their total and confirm it before anything is sent. They pay you directly. A table code does not prove that someone is at the table. This takes effect when you publish the menu.')));f.append(tbl);
 const updates=node('details');updates.append(node('summary',L('Business updates')));f.append(updates);
 const fields=[];for(let i=0;i<5;i++){const row=node('fieldset');row.append(node('legend',L('Update')+' '+(i+1)));const title=field(row,L('Title'),link.updates?.[i]?.title||'');title.maxLength=80;const label=node('label',L('Update text')),text=node('textarea');text.value=link.updates?.[i]?.body||'';text.maxLength=300;label.append(text);row.append(label);updates.append(row);fields.push([title,text]);}
 const save=node('button',L('Save appearance draft'));save.type='submit';save.className='primary';f.append(save);
 const preview=node('button',L('Preview saved draft'));preview.type='button';preview.onclick=()=>run(async()=>{previewing='menu';await renderSimple();});f.append(preview);
 f.onsubmit=e=>{e.preventDefault();if(busy)return;const data={...(tcb.checked?{table_ordering:true}:{}),logo:logo.value||null,cover:cover.value||null,gallery:galleryRows.filter(([c])=>c.checked).map(([,u])=>u),updates:fields.filter(([t,b])=>t.value.trim()||b.value.trim()).map(([t,b])=>({title:t.value.trim(),body:b.value.trim()}))};
 if(data.updates.some(v=>!v.title||!v.body)){status(L('Enter a title and text for each update.'));return;}
 if(!confirm(L('Save these changes as a private draft? Publishing is a separate action.')))return;
 run(async()=>{await api(path+'/business-link','PUT',{expected_revision:d.revision,business_link:data});await renderSimple();status(L('Appearance draft saved. Preview before publishing.'));view().querySelector('.business-appearance summary')?.focus();});};
}
async function menuView(root,x){
 const {url,path,d,catId}=x;const [sf,modes,p,pub]=await Promise.all([api(url+'/pcom/storefront'),api(path+'/request-modes'),api(url+'/pcom'),loadPublication(url)]);
 const canPublish=typeof pub?.can_publish==='boolean'?pub.can_publish:Boolean(p.local_capabilities?.publication);
 if(publicViewing)return publicView(root,{...x,sf,pub,canPublish});
 if(previewing!==null)return previewView(root,{...x,sf,pub,canPublish},previewing);
 const live=d.status==='published';
 const bound=sf.configured&&sf.catalogue_id===catId,target=bound?sf.path:'/store/'+catId,liveIds=bound&&sf.public?new Set(sf.items.map(i=>i.id)):null;
 perspectiveBar(root,'manage');
 root.append(node('h3',L('Your menu')),node('p',live?L('Your menu is live. Customers can browse it without an account.'):L('Your menu is not published yet. Customers cannot see it.')),countsLine(productCounts(d.draft.entries,liveIds),Boolean(liveIds)));
 businessAppearance(root,x);
 if(bound&&sf.public){shareCard(root,{full:new URL(sf.business_link_path||sf.alias_path||sf.path,window.location.origin).href,target:sf.path,url});await qrMarketing(root,url,sf);await businessInsights(root,url);}
 else if(live){const a=node('a',L('Preview customer menu'));a.href=target;a.target='_blank';a.rel='noopener';root.append(a);const full=new URL(target,window.location.origin).href,inp=field(root,L('Shareable menu link'),full);inp.readOnly=true;action(root,L('Copy link'),async()=>{if(!navigator.clipboard)throw Error(L('Select and copy the displayed address.'));await navigator.clipboard.writeText(full);status(L('Link copied.'));});}
 if(!bound)root.append(node('p',L('For a permanent short link and QR code, reserve a storefront address in Catalogue › Publishing and storefront settings.')),(()=>{const b=node('button',L('Set up your business link'));b.type='button';b.onclick=()=>{advOpen=true;tab='catalogue';editing='';run(renderSimple);};return b;})());
 await storedNotices(root,url);if(pub)decisionNotices(root,pub);
 action(root,L('Preview menu'),async()=>{previewing='menu';await renderSimple();});
 // R03H: ordering preferences can be set while the menu is still private; they take effect only once the menu is published.
 {const ord=await api(path+'/ordering').catch(()=>null);if(ord&&active.role==='owner'&&!p.local_capabilities?.orders){root.append(node('p',L('Order requests become available once ordering is enabled for your business.')));await orderingWish(root,url);}else if(ord&&active.role==='owner'){if(!live)root.append(node('p',L('You can set how customers order now. It only takes effect once you publish your menu.')));form(root,L('Ordering preferences'),[[L('Accept order requests'),ord.enabled?'yes':'no',yesNo]],([v])=>api(path+'/ordering','PUT',{enabled:v==='yes'}));}}
 if(canPublish){action(root,live?L('Update menu with latest changes'):L('Publish menu'),async()=>{await api(path+'/publish','POST',{expected_revision:d.revision});await renderSimple();status(L('Menu published. Customers now see the latest items.'));});}
 else root.append(node('p',L('Publication approval is required before customers can see your menu. You can keep preparing items now.')));
 if(pub)publicationPanel(root,{url,path,catId,pub});
 if(live)action(root,L('Withdraw menu'),async()=>{if(!confirm(L('Withdraw this menu from public access?')))return;await api(path+'/unpublish','POST',{});await renderSimple();status(L('Withdrawn.'));});
 if(!modes.quote)root.append(node('p',L('Customers cannot send you questions or offers yet. Turn on Customer requests below.')));
 form(root,L('Customer requests'),[[L('Availability questions, offers and quotations'),modes.quote?'yes':'no',yesNo]],([v])=>api(path+'/request-modes','PUT',{kind:'quote',enabled:v==='yes'}));
 root.append(node('p',L('Customers reply and negotiate under Messages. No payment is taken online.')));
}
// R04: merchant contact/location settings and external hand-off links. Free wa.me / Google Maps links only; Tentaship does not send, receive or record the chat.
const COORD=(v,max)=>{const t=String(v).trim();if(!t)return null;if(!/^-?\d{1,3}(\.\d{1,6})?$/.test(t))throw Error(L('Enter coordinates as decimal degrees, for example 29.3375.'));const n=Math.round(Number(t)*1e6);if(Math.abs(n)>max*1e6)throw Error(L('Coordinates are out of range.'));return n;};
async function renderContact(root,url){
 const c=await api(url+'/pcom/contact');let det=await api(url+'/pcom/profile-details').catch(()=>null),mapIn=null;
 root.append(node('h3',L('Contact and directions')),node('p',L('Optional. Customers see your WhatsApp number and directions only if you switch them on. Chats happen in WhatsApp, not in Tentaship, and no paid service is used. These details are separate from your private stock locations. Home-based? Leave directions off.')));
 customForm(root,L('Business contact and location'),f=>{
  const DIAL=[['UG','Uganda','256'],['KE','Kenya','254'],['TZ','Tanzania','255'],['RW','Rwanda','250'],['BI','Burundi','257'],['SS','South Sudan','211'],['CD','DR Congo','243'],['ET','Ethiopia','251'],['NG','Nigeria','234'],['GH','Ghana','233'],['ZA','South Africa','27'],['EG','Egypt','20'],['AE','United Arab Emirates','971'],['SA','Saudi Arabia','966'],['KW','Kuwait','965'],['QA','Qatar','974'],['IN','India','91'],['BD','Bangladesh','880'],['GB','United Kingdom','44'],['FR','France','33'],['DE','Germany','49'],['US','United States / Canada','1']];
  const known=(c.whatsapp||'').replace(/^\+/,''),hit=[...DIAL].sort((x,y)=>y[2].length-x[2].length).find(x=>known.startsWith(x[2]));
  const home=active.participation.classification.country,dflt=hit?hit[2]:(DIAL.find(x=>x[0]===home)||DIAL[0])[2];
  const cc=field(f,L('Country code for WhatsApp'),dflt,DIAL.map(x=>[x[2],x[1]+' (+'+x[2]+')']));
  const wa=field(f,L('WhatsApp number (without the country code)'),hit?known.slice(hit[2].length):'');wa.type='tel';wa.inputMode='numeric';wa.autocomplete='off';wa.maxLength=16;wa.placeholder=L('For example: 700 123 456');
  const swa=field(f,L('Show WhatsApp to customers'),'',null,'checkbox');
  const waValue=()=>{const raw=wa.value.replace(/[\s\-().]/g,'');if(!raw)return null;if(!/^\d{5,13}$/.test(raw))throw Error(L('Enter the WhatsApp number using digits only, without the country code.'));const national=raw.replace(/^0+/,'');const full='+'+cc.value+national;if(!/^\+[1-9]\d{7,14}$/.test(full))throw Error(L('That WhatsApp number does not look complete. Check the country code and the digits.'));return full;};
  swa.checked=!!c.show_whatsapp;swa.setAttribute('role','switch');
  const ad=field(f,L('Business address (optional)'),c.address||''),lat=field(f,L('Latitude (optional)'),c.latitude_e6==null?'':String(c.latitude_e6/1e6)),lon=field(f,L('Longitude (optional)'),c.longitude_e6==null?'':String(c.longitude_e6/1e6));
  lat.parentElement.hidden=true;lon.parentElement.hidden=true;
  const pin=node('p');const paintPin=()=>{pin.textContent=lat.value&&lon.value?L('A map pin is saved for this business.'):L('No map pin yet. You can type the address or add a pin.');};paintPin();
  const consent=node('div');consent.hidden=true;const agree=field(consent,L('I agree to save this device\'s current position as my business map pin.'),'',null,'checkbox');
  const grab=node('button',L('Capture current position'));grab.type='button';grab.setAttribute('aria-disabled','true');agree.onchange=()=>{grab.setAttribute('aria-disabled',String(!agree.checked));};
  grab.onclick=()=>{if(!agree.checked||grab.getAttribute('aria-disabled')==='true')return;if(!navigator.geolocation){status(L('Location is not available on this device. Type the address instead.'));return;}navigator.geolocation.getCurrentPosition(p=>{lat.value=p.coords.latitude.toFixed(6);lon.value=p.coords.longitude.toFixed(6);paintPin();consent.hidden=true;status(L('Pin captured. Save to keep it.'));},()=>status(L('Location permission was not given. Type the address instead.')),{timeout:15000,maximumAge:0});};
  consent.append(grab);
  const here=node('button',L('Add or update map pin'));here.type='button';here.setAttribute('aria-expanded','false');here.onclick=()=>{consent.hidden=!consent.hidden;here.setAttribute('aria-expanded',String(!consent.hidden));};
  const clr=node('button',L('Remove map pin'));clr.type='button';clr.onclick=()=>{lat.value='';lon.value='';paintPin();};
  f.append(pin,here,clr,consent);
  const sl=field(f,L('Show location and directions to customers'),'',null,'checkbox');
  sl.checked=!!c.show_location;sl.setAttribute('role','switch');
  // R03J: optional Google Maps check link, built from the address or pin with the same fixed template the Worker uses. Nothing is stored or sent to Google by Tentaship.
  const mapLine=node('p'),mapA=node('a',L('Check this place on Google Maps (opens a new tab)'));mapA.target='_blank';mapA.rel='noopener noreferrer';mapA.className='link-button';mapLine.append(mapA);
  const paintMap=()=>{const la=lat.value.trim(),lo=lon.value.trim(),ad2=ad.value.trim();const q=la&&lo&&/^-?\d{1,3}(\.\d{1,6})?$/.test(la)&&/^-?\d{1,3}(\.\d{1,6})?$/.test(lo)?Number(la).toFixed(6)+','+Number(lo).toFixed(6):ad2?encodeURIComponent(ad2):'';mapLine.hidden=!q;if(q)mapA.href='https://www.google.com/maps/search/?api=1&query='+q;};
  ad.oninput=paintMap;mapA.onclick=paintMap;mapA.onfocus=paintMap;paintMap();f.append(mapLine);
  // R03J: optional Google Maps link pasted by the owner; stored with the business profile and shown instead of the automatic place link.
  if(det&&active.role==='owner'){mapIn=field(f,L('Google Maps link (optional)'),det.map_link||'','', 'url');mapIn.maxLength=300;mapIn.placeholder='https://maps.app.goo.gl/…';f.append(node('p',L('Paste a link from Google Maps. Customers who open your location get this link. Leave it empty to use the automatic one.')));}
  f.append(node('p',L('Switching this on means you agree that customers can see your business address and a Google Maps link. Leave it off if you work from home.')));
  return ()=>({expected_revision:c.revision,whatsapp:waValue(),show_whatsapp:swa.checked,address:ad.value.trim()||null,latitude_e6:COORD(lat.value,90),longitude_e6:COORD(lon.value,180),show_location:sl.checked});
 },async d=>{if(mapIn){const v=mapIn.value.trim();if(v){let u=null;try{u=new URL(v);}catch{}const h=u?.hostname.toLowerCase()||'';if(!u||u.protocol!=='https:'||u.username||u.password||u.port||!(((h==='www.google.com'||h==='google.com'||h==='maps.google.com')&&(u.pathname==='/maps'||u.pathname.startsWith('/maps/')))||(h==='maps.app.goo.gl'&&u.pathname.length>1)||(h==='goo.gl'&&u.pathname.startsWith('/maps/'))))throw Error('invalid_profile');}}const r=await api(url+'/pcom/contact','PUT',d);c.revision=r.revision;if(mapIn){const link=mapIn.value.trim()||null;if((det.map_link||null)!==link)det=await api(url+'/pcom/profile-details','PUT',{expected_revision:det.revision,description:det.description,accent:det.accent,map_link:link});}return r;});
}
// Opens an external service only after an explicit second step that names the destination.
function externalLink(parent,label,destination,fetchUrl){
 const b=node('button',label);b.type='button';const out=node('span');parent.append(b,out);
 b.onclick=()=>run(async()=>{const u=await fetchUrl();out.replaceChildren();const a=node('a',L('Continue to ')+destination);a.href=u;a.target='_blank';a.rel='noopener noreferrer';out.append(node('span',' '+L('This opens ')+destination+L(' in a new tab and shares the details in the link with it. '))),out.append(a);});
}
// UAT-04G: plain order groups over the existing lifecycle states (no new states); bounded 30 s refresh only while the Orders tab is visible and idle.
const ORDER_FILTERS=[['all','All'],['new','New'],['confirmed','Confirmed'],['processing','Processing'],['completed','Completed'],['cancelled','Cancelled']];
const ORDER_GROUP={submitted:'new',accepted:'confirmed',in_progress:'processing',ready:'processing',fulfilled:'completed',rejected:'cancelled',cancelled:'cancelled'};
// R02D: plain next-step and status wording for merchant order cards.
const ORDER_ACTION={accepted:'Accept order',in_progress:'Start preparing',ready:'Mark ready',fulfilled:'Mark completed',rejected:'Decline order',cancelled:'Cancel order'};
const PAY_PLAIN=s=>s==='unrecorded'?'Not paid yet (the customer pays the business)':String(s||'').replaceAll('_',' ');
const FUL_PLAIN=s=>({pending:'Not ready yet',ready:'Ready',dispatched:'On its way',completed:'Handed over',delivery_failed:'Delivery failed'})[s]||String(s||'').replaceAll('_',' ');
const orderRef=o=>'#'+o.id.slice(-6).toUpperCase();
const ORDER_LABEL={submitted:'New',accepted:'Confirmed',in_progress:'Being prepared',ready:'Ready',fulfilled:'Completed',rejected:'Declined',cancelled:'Cancelled'};
// R01J: unanswered-order reminder. Derived at read time from the order's own created_at; nothing is stored, sent or scheduled. 30 minutes is a PROVISIONAL threshold pending Owner approval.
const OVERDUE_MINUTES=30;
const waitedMinutes=o=>Math.max(0,Math.floor((Date.now()/1000-o.created_at)/60));
const ageText=m=>m<1?'<1 min':m<60?m+' min':m<2880?Math.floor(m/60)+' h':Math.floor(m/1440)+' d';
const overdueOrders=items=>items.filter(o=>o.state==='submitted'&&waitedMinutes(o)>=OVERDUE_MINUTES);
function overdueNote(root,items){const n=overdueOrders(items).length;if(!n)return;const p=node('p',L('New orders waiting over 30 minutes for your answer: ')+n+'. '+L('Reminders appear here while the app is open. Tentaship does not send email, SMS or push messages.'));p.className='overdue-note';p.setAttribute('role','status');root.append(p);}
let orderFilter='all',orderTimer=null;
function stopOrderRefresh(){if(orderTimer){clearInterval(orderTimer);orderTimer=null;}}
function startOrderRefresh(){stopOrderRefresh();orderTimer=setInterval(()=>{if(tab!=='orders'||!token||busy||document.visibilityState!=='visible'||!active){if(tab!=='orders')stopOrderRefresh();return;}const ae=document.activeElement;if(ae&&view().contains(ae)&&['INPUT','TEXTAREA','SELECT'].includes(ae.tagName))return;run(renderSimple);},30000);}
async function renderOrders(root,url){const ls=await api(url+'/pcom/locations');const locations=(ls.items||[]).filter(l=>!l.retired);const d=await api(url+'/orders');root.append(node('h3',L('Orders')),node('p',L('Latest 100 orders. This list refreshes by itself every 30 seconds. No payment is taken.')));
const bar=node('div');bar.className='segmented order-filters';bar.setAttribute('role','group');bar.setAttribute('aria-label',L('Filter orders'));
for(const [k,t] of ORDER_FILTERS){const n=k==='all'?d.items.length:d.items.filter(o=>ORDER_GROUP[o.state]===k).length;const b=node('button',L(t)+' ('+n+')');b.type='button';b.dataset.filter=k;b.setAttribute('aria-pressed',String(orderFilter===k));b.onclick=()=>run(async()=>{orderFilter=k;await renderSimple();});bar.append(b);}
root.append(bar);overdueNote(root,d.items);action(root,L('Refresh now'),renderSimple);
if(d.items.some(o=>o.production))action(root,productionOnly?L('Show all orders'):L('Show made-to-order only'),async()=>{productionOnly=!productionOnly;await renderSimple();});else productionOnly=false;
startOrderRefresh();
const items=d.items.filter(o=>(orderFilter==='all'||ORDER_GROUP[o.state]===orderFilter)&&(!productionOnly||o.production));if(!items.length)root.append(node('p',productionOnly?L('No made-to-order requests in the latest 100 orders.'):orderFilter==='all'?L('No orders yet.'):L('No orders in this group.')));{const need=items.filter(o=>o.state==='submitted').length;if(orderFilter==='all'&&need){items.sort((x,y)=>(x.state==='submitted'?0:1)-(y.state==='submitted'?0:1));const h=node('h4',L('Needs attention')+' ('+need+')');h.className='needs-attention';root.append(h);}}
for(const o of items){const a=node('article');a.className='record';a.append(node('h4',L('Order ')+orderRef(o)+' · '+L(ORDER_LABEL[o.state]||o.state.replaceAll('_',' '))));{const tot=o.estimate.totals[0],w=waitedMinutes(o),bits=[];if(tot)bits.push(tot.currency+' '+major(tot.amount_minor,tot.currency));if(o.state==='submitted')bits.push(L('Waiting ')+ageText(w));const sm=node('p',bits.join(' · '));sm.className='summary';if(bits.length)a.append(sm);}if(typeof o.context_label==='string'&&o.context_label.startsWith('Table: '))a.append(node('p',L('Table: ')+o.context_label.slice(7)));if(o.state==='submitted'){const w=waitedMinutes(o),late=w>=OVERDUE_MINUTES,wp=node('p',L('Waiting for your answer: ')+ageText(w)+(late?' · '+L('Please reply soon.'):''));if(late)wp.className='overdue';a.append(wp);}if(o.production)a.append(node('p',L('Made to order · ')+(o.production.estimated_ready_at?L('Estimated ready: ')+new Date(o.production.estimated_ready_at*1000).toLocaleString():L('Estimated lead time: ')+o.production.estimated_lead_time_days+' days after acceptance')+' (not guaranteed)'));for(const l of o.estimate.lines)a.append(node('p',l.name+' × '+l.quantity+(l.production?' · Made to order':'')));for(const t of o.estimate.totals)a.append(node('p',t.currency+' '+major(t.amount_minor,t.currency)+' estimated subtotal'));let checkout=null;try{checkout=await api(url+'/orders/'+o.id+'/pcom-checkout');}catch(e){if(e.message!=='not_found')throw e;}if(checkout){{const links=()=>api(url+'/orders/'+o.id+'/contact-links','POST',{});externalLink(a,L('Message customer on WhatsApp'),'WhatsApp',async()=>{const r=await links();if(!r.customer)throw Error(L('This customer phone number cannot be used for WhatsApp.'));return r.customer.whatsapp[checkout.mode];});if(checkout.mode==='delivery')externalLink(a,L('Open delivery location in Google Maps'),'Google Maps',async()=>(await links()).navigation.url);}a.append(node('p',checkout.customer_name+' · '+checkout.customer_phone),node('p',checkout.delivery_destination||L('Collection — agree handover privately')),node('p',L(PAY_PLAIN(checkout.payment_status))+' · '+L(FUL_PLAIN(checkout.fulfilment.state))),node('p',L('Delivery fee ')+checkout.currency+' '+major(checkout.delivery_fee_minor,checkout.currency)+' · Total '+checkout.currency+' '+major(checkout.amount_minor,checkout.currency)),node('p',L('Failed delivery attempts: ')+checkout.delivery_attempt_failures.length),node('p',checkout.delivery_zone?L('Selected zone: ')+checkout.delivery_zone.label+' (verify destination before dispatch)':''));if(o.state==='ready'){const f=checkout.fulfilment,next=({pending:'ready',ready:checkout.mode==='delivery'?'dispatched':'completed',dispatched:'completed'})[f.state];if(f.state==='dispatched')form(a,L('Record failed delivery attempt'),[[L('Reason'),'recipient_unavailable',[['recipient_unavailable',L('Recipient unavailable')],['address_unreachable',L('Address unreachable')],['transport_issue',L('Transport issue')],['other',L('Other')]]]],([reason_code])=>api(url+'/orders/'+o.id+'/pcom-checkout','POST',{state:'delivery_failed',reason_code,expected_revision:f.revision}));if(next)action(a,L('Fulfilment: ')+next,async()=>{const zoned=next==='dispatched'&&checkout.delivery_zone;if(zoned&&!confirm(L('I have verified the destination is in ')+checkout.delivery_zone.label+' and the agreed delivery price is correct.'))return;await api(url+'/orders/'+o.id+'/pcom-checkout','POST',{state:next,expected_revision:f.revision,...(zoned?{zone_destination_verified:true}:{})});await renderSimple();});}}if(['accepted','in_progress','ready','fulfilled'].includes(o.state)){const finance=await api(url+'/orders/'+o.id+'/finance');a.append(node('p',L('Recorded received: ')+finance.currency+' '+major(finance.declared_received_minor,finance.currency)+' · Remaining: '+major(finance.collectible_amount_minor,finance.currency)));if(finance.collectible_amount_minor>0){let pendingReceipt=null;form(a,L('Record payment already received'),[[L('Amount in ')+finance.currency,major(finance.collectible_amount_minor,finance.currency)]],([raw])=>{const n=minor(raw,finance.currency);if(n<=0||n>finance.collectible_amount_minor)throw Error(L('Enter an amount within the remaining balance.'));if(!confirm(L('Confirm this payment was already received outside Tentaship. No money will be transferred.')))throw Error(L('Receipt not recorded.'));if(!pendingReceipt||pendingReceipt.amount!==n)pendingReceipt={amount:n,key:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};return api(url+'/orders/'+o.id+'/finance','POST',{action:'offline_receipt',amount_minor:n,currency:finance.currency,request_key:pendingReceipt.key});});}}for(const state of orderTransitions[o.state]||[]){if(checkout&&state==='fulfilled'&&checkout.fulfilment.state!=='completed')continue;if(state==='accepted'&&!o.branch_id&&locations.length){form(a,L('Accept order'),[[L('Stock location'),locations.find(l=>l.is_default)?.id||locations[0].id,locations.map(l=>[l.id,l.private_label])]],([branch_id])=>api(url+'/orders/'+o.id+'/transition','POST',{state,expected_revision:o.revision,branch_id}));}else action(a,L(ORDER_ACTION[state]||state.replaceAll('_',' ')),async()=>{await api(url+'/orders/'+o.id+'/transition','POST',{state,expected_revision:o.revision});await renderSimple();status(L('Order updated.'));});}root.append(a);}}
// Request conversation (migration 0038): bounded, immutable, private to the customer and the business. Messages never change the request.
function conversation(a,url,r){
 const box=node('div'),open=['submitted','offered','accepted'].includes(r.state),b=node('button',L('Conversation with the customer'));b.type='button';box.className='conversation';
 async function load(){
  let t;try{t=await api(url+'/commercial-requests/'+r.id+'/messages');}catch(e){box.replaceChildren(node('p',L('Could not load the conversation.')));b.disabled=false;return;}
  box.replaceChildren();if(!t.items.length)box.append(node('p',L('No messages yet.')));
  for(const m of t.items)box.append(node('p',(m.author==='merchant'?L('You: '):L('Customer: '))+m.body));
  if(!open)return;
  const f=node('form'),i=node('input'),s=node('button',L('Send reply'));i.maxLength=500;i.required=true;i.setAttribute('aria-label',L('Reply to the customer'));s.type='submit';f.append(i,s);
  f.addEventListener('submit',async ev=>{ev.preventDefault();s.disabled=true;try{await api(url+'/commercial-requests/'+r.id+'/messages','POST',{body:i.value,message_key:newKey().slice(0,32)});await load();}catch(e){s.disabled=false;box.append(node('p',L('The reply could not be sent. Try again.')));}});
  box.append(f);
 }
 b.addEventListener('click',()=>{b.disabled=true;load();});a.append(b,box);
}
function quoteCard(root,url,r){
  const a=node('article');a.className='record';a.append(node('h4',L('Quotation ')+r.id.slice(0,8)+' · '+r.state));
  const lines=r.payload.lines||[r.payload];for(const l of lines)a.append(node('p',(l.name||l.label||L('Requested item'))+' × '+l.quantity));
  a.append(node('p',r.payload.requirements||L('No additional requirements.')));
  {const co=[...(r.history||[])].reverse().find(h=>h.details?.counteroffer);if(r.state==='submitted'&&co)a.append(node('p',L('Customer counter-offer: ')+co.details.counteroffer.currency+' '+major(co.details.counteroffer.amount_minor,co.details.counteroffer.currency)+(co.details.counteroffer.terms?' · '+co.details.counteroffer.terms:'')));}
  if(r.offer)a.append(node('p',r.offer.currency+' '+major(r.offer.amount_minor,r.offer.currency)+' · '+r.offer.terms),node('p',L('Offer expires ')+new Date(r.offer.expires_at*1000).toLocaleString()));
  if(['submitted','offered'].includes(r.state))customForm(a,L('Send quotation'),f=>{
    const currency=field(f,L('Currency'),r.offer?.currency||lastCurrency||CURRENCY_BY_COUNTRY[active.participation.classification.country]||'UGX',currencies.map(c=>[c,c])),terms=field(f,L('Terms'),r.offer?.terms||''),days=field(f,L('Valid for days'),'7');
    const prices=lines.map((l,i)=>field(f,L('Total for ')+(l.name||l.label||'item '+(i+1)),r.offer?major((r.offer.line_amounts_minor||[r.offer.amount_minor])[i],r.offer.currency):''));
    return ()=>{const amounts=prices.map(p=>minor(p.value,currency.value)),total=amounts.reduce((a,b)=>a+b,0),n=Number(days.value);if(!Number.isInteger(n)||n<1||n>30||total<1||!Number.isSafeInteger(total)||total>1e12)throw Error(L('Enter positive total and validity of 1–30 days.'));return {action:'offer',expected_revision:r.revision,offer:{currency:currency.value,amount_minor:total,terms:terms.value,expires_at:Math.floor(Date.now()/1000)+n*86400-60,...(r.payload.lines?{line_amounts_minor:amounts}:{})}};};
  },d=>api(url+'/commercial-requests/'+r.id,'POST',d));
  conversation(a,url,r);
  if(r.state==='submitted')action(a,L('Reject request'),async()=>{await api(url+'/commercial-requests/'+r.id,'POST',{action:'reject',expected_revision:r.revision});await renderSimple();});
  if(r.state==='accepted'&&r.conversion?.status==='authorized')action(a,L('Create order from authorized quotation'),async()=>{await api(url+'/commercial-requests/'+r.id+'/convert','POST',{expected_revision:r.revision});tab='orders';await renderSimple();status(L('Order created. Review before accepting.'));});
  if(r.state==='accepted'&&r.conversion?.status!=='authorized')a.append(node('p',L('Awaiting customer order authorization. Cash checkout quotations may require explicit checkout on the customer side.')));
  if(r.conversion?.status==='converted')a.append(node('p',L('Converted order ')+r.conversion.order_id.slice(0,8)));
  root.append(a);
}
async function renderQuotations(root,url){
 root.append(node('h3',L('Quotations')),node('p',L('Send a priced offer. The customer must accept and authorize conversion before an order can be created. No payment is taken.')));
 action(root,L('Refresh quotations'),renderSimple);
 const items=(await api(url+'/commercial-requests')).items.filter(r=>r.kind==='quote');
 if(!items.length)root.append(node('p',L('No quotation requests in the latest 100 requests.')));
 for(const r of items)quoteCard(root,url,r);
}

// TCDC-FINAL-R01C: one merchant inbox over the existing authoritative records (commercial requests and their message threads, plus orders needing action). No messaging store of its own; no external delivery.
const INBOX_FILTERS=[['all','All'],['unread','Unread'],['new','Needs reply'],['quote','Quotations'],['booking','Bookings'],['question','Questions'],['order','New orders'],['history','History']];
let inboxFilter='all',inboxQuery='';
const REQUEST_LABEL={quote:'Quotation',appointment:'Appointment',table:'Table booking',room:'Room booking',product:'Product question'};
// R03I: chat-style list. Unread = still needs a reply AND not opened on this device (ids only, kept in this browser, cleared on sign-out).
// No delivery or read receipts exist for customers, so none are shown.
const SEEN_KEY='tcdc.seen.v1';
const seenSet=biz=>{try{return new Set((JSON.parse(localStorage.getItem(SEEN_KEY)||'{}')[biz]||[]).filter(x=>/^[a-f0-9]{32}$/.test(x)));}catch{return new Set();}};
const markSeen=(biz,id)=>{try{const all=JSON.parse(localStorage.getItem(SEEN_KEY)||'{}'),cur=new Set(all[biz]||[]);cur.add(id);all[biz]=[...cur].slice(-500);localStorage.setItem(SEEN_KEY,JSON.stringify(all));}catch{}};
const stamp=t=>t?new Date(t*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
async function renderInbox(root,url,prod){
 const head=node('div');head.className='inbox-head';head.append(node('h3',L('Messages')));
 const burger=node('button','\u2630');burger.type='button';burger.className='inbox-burger';burger.setAttribute('aria-label',L('Filter messages'));burger.setAttribute('aria-haspopup','true');burger.setAttribute('aria-expanded','false');
 head.append(burger);root.append(head);
 const sw=document.createElement('input');sw.type='search';sw.className='inbox-search';sw.maxLength=60;sw.setAttribute('aria-label',L('Search messages'));sw.placeholder=L('Search messages');sw.value=inboxQuery;root.append(sw);
 const menu=node('div');menu.className='inbox-menu';menu.hidden=true;menu.setAttribute('role','group');menu.setAttribute('aria-label',L('Filter messages'));root.append(menu);
 burger.onclick=()=>{menu.hidden=!menu.hidden;burger.setAttribute('aria-expanded',String(!menu.hidden));};
 const btns=INBOX_FILTERS.map(([v,t])=>{const b=action(menu,L(t),async()=>{inboxFilter=v;await renderSimple();});b.setAttribute('aria-pressed',String(inboxFilter===v));b.dataset.filter=v;return [v,t,b];});
 action(menu,L('Refresh messages'),renderSimple);
 root.append(node('p',L('Replies stay in the same conversation as the request. No email or text messages are sent.')));
 const reqs=(await api(url+'/commercial-requests')).items,orders=prod?(await api(url+'/orders')).items.filter(o=>o.state==='submitted'):[];
 const group=r=>r.kind==='quote'?'quote':['appointment','table','room'].includes(r.kind)?'booking':'question';
 const seen=seenSet(active.id);
 const all=[...reqs.map(r=>({id:r.id,t:r.updated_at||r.created_at||0,g:group(r),open:r.state==='submitted',r,title:L(REQUEST_LABEL[r.kind]||r.kind)+' '+r.id.slice(0,8),preview:(r.payload?.lines?.[0]?.name||r.payload?.requirements||r.payload?.note||r.payload?.label||'')+'',sub:r.state.replaceAll('_',' ')})),...orders.map(o=>({id:o.id,t:o.created_at||0,g:'order',open:true,o,title:L('New order')+' '+o.id.slice(0,8),preview:L('Waiting for you to accept or reject.'),sub:''}))];
 for(const x of all)x.unread=x.open&&!seen.has(x.id);
 const inGroup=(x,v)=>v==='all'||(v==='new'?x.open:v==='history'?!x.open:v==='unread'?x.unread:x.g===v);
 for(const [v,t,b] of btns)b.textContent=L(t)+' ('+all.filter(x=>inGroup(x,v)).length+')';
 const q=()=>sw.value.trim().toLowerCase();
 const list=node('ul');list.className='inbox-list';list.setAttribute('aria-label',L('Messages'));
 const summary=node('p');summary.className='inbox-summary';summary.setAttribute('role','status');
 root.append(summary,list);
 const draw=()=>{
  inboxQuery=sw.value;list.replaceChildren();
  const rows=all.filter(x=>inGroup(x,inboxFilter)&&(!q()||(x.title+' '+x.preview+' '+x.sub).toLowerCase().includes(q()))).sort((a,b)=>(b.unread-a.unread)||(b.open-a.open)||(b.t-a.t));
  const unread=all.filter(x=>x.unread).length;
  summary.textContent=(unread?unread+' '+L('unread on this device')+' · ':'')+(all.filter(x=>x.open).length?all.filter(x=>x.open).length+' '+L('waiting for your reply or decision'):L('Nothing is waiting for you.'));
  if(!rows.length){list.append(node('li',L('No messages in this view.')));return;}
  for(const x of rows){
   const li=node('li');li.className='inbox-row';li.dataset.kind=x.g;if(x.unread)li.dataset.unread='1';
   const hd=node('button');hd.type='button';hd.className='inbox-item';hd.setAttribute('aria-expanded','false');
   const dot=node('span');dot.className='inbox-dot';dot.setAttribute('aria-hidden','true');
   const tx=node('span');tx.className='inbox-text';const t1=node('b',x.title+(x.unread?' · '+L('Unread'):''));const t2=node('small',(x.preview||x.sub).slice(0,80));tx.append(t1,t2);
   const tm=node('time',stamp(x.t));tm.className='inbox-time';if(x.t)tm.dateTime=new Date(x.t*1000).toISOString();
   hd.append(dot,tx,tm);li.append(hd);
   const body=node('div');body.className='inbox-body';body.hidden=true;li.append(body);
   let built=false;
   hd.onclick=()=>{const show=body.hidden;body.hidden=!show;hd.setAttribute('aria-expanded',String(show));if(!show)return;markSeen(active.id,x.id);li.removeAttribute('data-unread');t1.textContent=x.title;
    if(built)return;built=true;
    if(x.o){body.append(node('p',L('Waiting for you to accept or reject.')));action(body,L('Open orders'),async()=>{tab='orders';await renderSimple();});return;}
    const r=x.r;
    if(r.kind==='quote'){quoteCard(body,url,r);return;}
    body.append(node('p',L(REQUEST_LABEL[r.kind]||r.kind)+' · '+x.sub));
    const lines=r.payload?.lines||[r.payload||{}];for(const l of lines)if(l.name||l.label)body.append(node('p',(l.name||l.label)+(l.quantity?' × '+l.quantity:'')));
    if(r.payload?.requirements||r.payload?.note)body.append(node('p',r.payload.requirements||r.payload.note));
    conversation(body,url,r);
    if(x.g==='booking')action(body,L('Manage booking'),async()=>{tab='appointments';await renderSimple();});
   };
   list.append(li);
  }
 };
 sw.oninput=draw;draw();
}
// Attendance (merchant only): strings come from the shared localization registry (i18n.js / i18n-attendance.js).
const ATT=new Proxy({},{get:(_,k)=>typeof k==='string'?TCDC_I18N.t('att.'+k):undefined});
const attErr=code=>({request_unavailable_or_stale:ATT.stale,not_found:ATT.denied,authentication_required:ATT.denied,invalid_request:ATT.invalid_request,storage_unavailable:ATT.storage_unavailable})[code];
const attWhen=(t,tz)=>TCDC_I18N.dateTime(t,tz);
function attendanceRecord(parent,att,tz){
 const box=node('div');box.className='attendance-record';box.setAttribute('role','group');box.setAttribute('aria-label',ATT.recordLabel);
 box.append(node('p',TCDC_I18N.t('att.line',{state:ATT[att.outcome||att.status]})));
 if(att.recorded_at)box.append(node('p',att.recorded_by_role?TCDC_I18N.t('att.recordedBy',{when:attWhen(att.recorded_at,tz),role:att.recorded_by_role}):TCDC_I18N.t('att.recordedAt',{when:attWhen(att.recorded_at,tz)})));
 if(att.reason)box.append(node('p',TCDC_I18N.t('att.reasonLine',{reason:att.reason})));
 box.append(node('p',ATT.permanent));
 parent.append(box);
}
// Accessible modal confirmation. Native <dialog> traps focus; Escape and Cancel close it.
function confirmAttendance(opener,outcome,submit,done){
 const dlg=document.createElement('dialog');dlg.className='attendance-dialog';dlg.setAttribute('aria-labelledby','attendance-dialog-title');dlg.setAttribute('aria-describedby','attendance-dialog-warning');
 const title=node('h3',TCDC_I18N.t('att.confirmTitle',{action:outcome==='attended'?ATT.markAttended:ATT.markNoShow}));title.id='attendance-dialog-title';
 const warning=node('p',ATT.warning);warning.id='attendance-dialog-warning';
 const label=node('label',ATT.reasonLabel),reason=document.createElement('textarea');reason.maxLength=1000;reason.rows=3;label.append(reason);
 const counter=node('p','0 / 1000');counter.setAttribute('aria-live','polite');reason.oninput=()=>{counter.textContent=reason.value.length+' / 1000';};
 const msg=node('p','');msg.setAttribute('role','alert');
 const ok=document.createElement('button');ok.type='button';ok.textContent=outcome==='attended'?ATT.confirmAttended:ATT.confirmNoShow;ok.className='primary';
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent=ATT.cancel;
 let sending=false;
 const close=()=>{if(sending)return;dlg.close();};
 cancel.onclick=close;dlg.addEventListener('cancel',e=>{e.preventDefault();close();});
 dlg.addEventListener('close',()=>{dlg.remove();if(opener.isConnected)opener.focus();});
 ok.onclick=async()=>{
  if(sending)return;sending=true;ok.disabled=cancel.disabled=reason.disabled=true;dlg.setAttribute('aria-busy','true');msg.textContent=ATT.saving;
  let rec;
  try{rec=await submit(reason.value.trim()||undefined);}
  catch(e){sending=false;dlg.removeAttribute('aria-busy');msg.textContent=attErr(e.message)||ATT.stale;cancel.disabled=false;
   if(e.message==='request_unavailable_or_stale'||e.message==='not_found'){cancel.textContent=ATT.closeRefresh;cancel.onclick=()=>{dlg.close();renderSimple();};}else{ok.disabled=false;reason.disabled=false;}return;}
  sending=false;dlg.close();await done(rec);
 };
 // Keep Tab/Shift+Tab inside the dialog in every engine (some engines hand focus to browser chrome).
 dlg.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();return;}if(e.key!=='Tab')return;const f=[...dlg.querySelectorAll('textarea,button')].filter(x=>!x.disabled);e.preventDefault();if(!f.length)return;const i=f.indexOf(document.activeElement);const next=i<0?(e.shiftKey?f.length-1:0):(i+(e.shiftKey?-1:1)+f.length)%f.length;f[next].focus();});
 dlg.append(title,warning,label,counter,msg,ok,cancel);document.body.append(dlg);dlg.showModal();reason.focus();
}
function attendanceControls(parent,r,url,tz){
 const att=r.attendance;if(!att)return;
 const line=node('p',TCDC_I18N.t('att.line',{state:ATT[att.outcome||att.status]||ATT.unavailable}));line.className='attendance-state';parent.append(line);
 if(att.status==='not_yet_eligible')parent.append(node('p',ATT.not_yet_eligible));
 if(att.status==='attended'||att.status==='no_show'){
  action(parent,ATT.showRecord,async()=>{const v=await api(url+'/commercial-requests/'+r.id);attendanceRecord(parent,v.attendance,tz);});
  return;
 }
 if(att.status!=='awaiting_recording')return;
 for(const [outcome,label] of [['attended',ATT.markAttended],['no_show',ATT.markNoShow]]){
  const b=node('button',label);b.type='button';b.onclick=()=>confirmAttendance(b,outcome,
   // Rejects on any server refusal so the dialog can report it; success is shown only after the permanent record is committed.
   reason=>api(url+'/commercial-requests/'+r.id,'POST',{action:'record_attendance',expected_revision:r.revision,outcome,...(reason?{reason}:{})}),
   async rec=>{await renderSimple();$('simple-title').focus();status(TCDC_I18N.t('att.recordedToast',{state:ATT[rec.outcome]}));});
  parent.append(b);
 }
}
async function renderAttendance(root,url){
 root.append(node('h3',ATT.heading),node('p',ATT.intro+' '+ATT.noPenalty));
 const ls=((await api(url+'/pcom/locations')).items||[]).filter(l=>!l.retired);
 await renderBookingAttendance(root,url);
 const today=new Date(),iso=d=>d.toISOString().slice(0,10),start=new Date(today.getTime()-29*86400000);
 const f=node('form');f.className='merchant-form';f.append(node('h4',ATT.filters));
 const from=field(f,ATT.from,iso(start),null,'date'),to=field(f,ATT.to,iso(today),null,'date');
 const branch=field(f,ATT.location,'',[['',ATT.allLocations],...ls.map(l=>[l.id,l.private_label])]);
 const kind=field(f,ATT.bookingType,'',[['',ATT.allTypes],['appointment',ATT.appointment],['table',ATT.table],['room',ATT.room]]);
 const outcome=field(f,ATT.outcome,'',[['',ATT.allOutcomes],['attended',ATT.attended],['no_show',ATT.no_show],['awaiting',ATT.awaitingOpt]]);
 const go=node('button',ATT.show);go.className='primary';f.append(go);
 const out=node('div');out.setAttribute('aria-live','polite');out.id='attendance-results';
 f.onsubmit=e=>{e.preventDefault();run(async()=>{
  out.replaceChildren(node('p',ATT.loading));out.setAttribute('aria-busy','true');
  try{
   const body={from:from.value,to:to.value,...(branch.value?{branch_id:branch.value}:{}),...(kind.value?{kind:kind.value}:{}),...(outcome.value?{outcome:outcome.value}:{})};
   const d=await api(url+'/attendance-analytics','POST',body);out.replaceChildren();
   const i=d.indicators,val=m=>m.status==='available'?TCDC_I18N.number(m.value)+'%':ATT.unavailableValue,N=TCDC_I18N.number;
   if(i.eligible===0){out.append(node('p',ATT.empty));return;}
   const grid=node('div');grid.className='metrics';
   for(const [label,value] of [[ATT.eligible,N(i.eligible)],[ATT.recorded,N(i.recorded)],[ATT.attended,N(i.attended)],[ATT.no_show,N(i.no_show)],[ATT.awaiting,N(i.awaiting)],[ATT.attendanceRate,val(i.attendance_rate)],[ATT.noShowRate,val(i.no_show_rate)],[ATT.coverage,val(i.recording_coverage)]]){const m=node('div');m.className='metric';m.append(node('span',label),node('strong',String(value)));grid.append(m);}
   out.append(grid);
   const table=(title,rows,name)=>{const wrap=node('div');wrap.className='analytics-scroll';const t=node('table');t.className='analytics-table';t.append(node('caption',title));const h=node('tr');for(const c of [name,ATT.colEligible,ATT.colAttended,ATT.colNoShow,ATT.colAwaiting,ATT.colRate])h.append(Object.assign(node('th',c),{scope:'col'}));t.append(h);for(const r of rows){const tr=node('tr');for(const c of [r.label,N(r.eligible),N(r.attended),N(r.no_show),N(r.awaiting),val(r.attendance_rate)])tr.append(node('td',String(c)));t.append(tr);}wrap.append(t);return wrap;};
   out.append(table(ATT.byType,d.by_kind.map(k=>({...k,label:ATT[k.kind]||k.kind})),ATT.colType),table(ATT.byLocation,d.by_branch.map(b=>({...b,label:ls.find(l=>l.id===b.branch_id)?.private_label||b.name||ATT.location})),ATT.colLocation));
  }catch(e){out.replaceChildren(node('p',({not_found:ATT.denied,invalid_analytics_filter:ATT.checkFilters,authentication_required:ATT.denied})[e.message]||ATT.loadFailed));}
  finally{out.removeAttribute('aria-busy');}
 });};
 root.append(f,out);
}
// Table and room bookings share the appointment attendance controls (merchant-only; no new authority).
async function renderBookingAttendance(root,url){
 const items=(await api(url+'/commercial-requests')).items.filter(r=>r.kind==='table'||r.kind==='room');
 const box=node('section');box.className='record';box.append(node('h4',ATT.bookings));
 if(!items.length)return;
 for(const r of items){const a=node('article');a.className='record';const tz=r.payload?.timezone||'UTC';a.append(node('h5',TCDC_I18N.t('att.booking',{kind:ATT[r.kind],id:r.id.slice(0,8),state:r.state})));if(r.starts_at)a.append(node('p',attWhen(r.starts_at,tz)+' – '+attWhen(r.ends_at,tz)+' ('+tz+')'));attendanceControls(a,r,url,tz);box.append(a);}
 root.append(box);
}
async function renderAppointments(root,url){
 root.append(node('h3',L('Appointments and walk-ins')),node('p',L('Service schedules use the merchant time zone. Existing confirmed appointments remain protected. Latest 100 commercial requests.')));action(root,L('Refresh appointments'),renderSimple);
 const requests=(await api(url+'/commercial-requests')).items.filter(r=>r.kind==='appointment');if(!requests.length)root.append(node('p',L('No appointment requests yet.')));
 for(const r of requests){const a=node('article');a.className='record';const tz=r.payload?.timezone||'UTC',fmt=t=>new Date(t*1000).toLocaleString(undefined,{timeZone:tz,timeZoneName:'short'});a.append(node('h4',L('Appointment ')+r.id.slice(0,8)+' · '+r.state),node('p',r.payload?.label||L('Appointment resource')),node('p',fmt(r.starts_at)+' – '+fmt(r.ends_at)+' ('+tz+')'));if(r.payload?.service_mode==='mobile'&&['submitted','confirmed'].includes(r.state))action(a,L('Reveal private destination'),async()=>{const v=await api(url+'/commercial-requests/'+r.id+'/mobile-destination');a.append(node('p',v.destination+' · '+v.phone));});attendanceControls(a,r,url,tz);const actions=r.state==='submitted'?['confirm','reject']:r.state==='confirmed'?['cancel',...(r.ends_at<=Date.now()/1000?['complete']:[])]:[];for(const x of actions)action(a,x,async()=>{await api(url+'/commercial-requests/'+r.id,'POST',{action:x,expected_revision:r.revision});await renderSimple();status(L('Appointment updated.'));});root.append(a);}
 const cats=(await api(url+'/catalogues')).items.filter(c=>c.status!=='archived'),ls=((await api(url+'/pcom/locations')).items||[]).filter(l=>!l.retired);
 if(cats.length&&ls.length)form(root,L('Create appointment resource'),[[L('Catalogue'),cats[0].id,cats.map(c=>[c.id,c.name])],[L('Location'),ls[0].id,ls.map(l=>[l.id,l.private_label])],[L('Public resource label (no private address)')]],([catalogue_id,branch_id,label])=>api(url+'/booking-resources','POST',{catalogue_id,branch_id,label,kind:'appointment'}));
 for(const r of (await api(url+'/booking-resources')).items.filter(r=>r.kind==='appointment')){
  const a=node('article');a.className='record';a.append(node('h4',r.label));root.append(a);const path=url+'/pcom/services/'+r.id,cat=cats.find(c=>c.id===r.catalogue_id);let rule;try{rule=await api(path);}catch(e){if(e.message!=='not_found')throw e;a.append(node('p',L('Service schedule settings are not available in this runtime. Appointment requests and attendance are unaffected.')));continue;}if(!cat){a.append(node('p',L('Catalogue unavailable.')));continue;}const entries=(await api(url+'/catalogues/'+cat.id)).draft.entries.filter(e=>e.kind==='service');
  if(!entries.length){a.append(node('p',L('Add a service to this catalogue before configuring the personal service schedule.')));continue;}
  const bound=entries.find(e=>e.id===rule.entry_id);if(rule.entry_id&&!bound){a.append(node('p',L('Bound service is absent from the draft. Restore it before accepting new requests.')));}else{
   customForm(a,L('Service schedule'),f=>{const item=field(f,L('Service'),rule.entry_id||entries[0].id,(rule.entry_id?[bound]:entries).map(e=>[e.id,e.name]));const mode=field(f,L('Service mode'),rule.mode||'appointment',[['appointment',L('Appointment only')],['walk_in',L('Walk-ins only')],['hybrid',L('Appointments and walk-ins')]].concat(rule.mode==='mobile'?[['mobile',L('Mobile appointments')]]:[]));const tz=field(f,L('Business time zone (IANA)'),rule.timezone||ls.find(l=>l.id===r.branch_id)?.timezone||'UTC');const duration=field(f,L('Service duration in minutes'),String(rule.duration||30));const before=field(f,L('Preparation buffer (minutes)'),String(rule.buffer_before??0));const after=field(f,L('Cleanup / travel buffer (minutes)'),String(rule.buffer_after??0));const closed=field(f,L('Closed local dates (YYYY-MM-DD, comma separated)'),(rule.closed_dates||[]).join(', '));const windows=windowRows(f,rule.windows||[],'day');return ()=>({entry_id:item.value,mode:mode.value,timezone:tz.value,duration:amount(duration.value),buffer_before:amount(before.value),buffer_after:amount(after.value),closed_dates:closed.value.split(',').map(s=>s.trim()).filter(Boolean),windows:windows(),expected_revision:rule.revision});},d=>api(path,'PUT',d));
  }
  if(rule.revision){const q=await api(path+'/walkins');a.append(node('h4',L('Walk-in queue')),node('p',L('Confirmed appointments take priority. No customer names or addresses are collected.')));if(['walk_in','hybrid'].includes(q.mode))action(a,L('Add anonymous walk-in ticket'),async()=>{await api(path+'/walkins','POST',{action:'enqueue'});await renderSimple();});for(const ticket of q.items){const row=node('div');row.className='record';row.append(node('p',L('Ticket ')+ticket.id.slice(0,8)+' · '+ticket.state));for(const act of ticket.state==='waiting'?[...(['walk_in','hybrid'].includes(q.mode)?['start']:[]),'cancel']:ticket.state==='serving'?['complete']:[]){action(row,act,async()=>{await api(path+'/walkins','POST',{action:act,id:ticket.id,expected_revision:ticket.revision});await renderSimple();});}a.append(row);}}
 }
}

const amount=v=>{if(!/^\d{1,13}$/.test(v)||Number(v)>1e12)throw Error(L('Enter a valid whole minor-unit amount'));return Number(v);};
async function openWorkspace(p,restoreTab){view().replaceChildren();active=p;tab=restoreTab||'home';catId='';catPicked=false;catCards=false;catManage='';catArmed='';publicViewing=false;locId='';editing='';previewing=null;catFilter='all';entryQuery='';entryLimit=25;thumbCache.clear();$('simple-title').textContent=p.name;signedInScreen('simple-workspace');await renderSimple();}
const SUBTABS={discover:'home',locations:'more',stock:'more',alerts:'more',growth:'more',plan:'more',profile:'more',history:'more',help:'more',contact:'more',hours:'more',cases:'more',notices:'more',attendance:'appointments'};
const WS_KEY='tcdc.workspace.v1';
const saveWs=()=>{try{if(active)localStorage.setItem(WS_KEY,JSON.stringify({p:active.id,t:tab}));}catch{}};
const loadWs=()=>{try{const v=JSON.parse(localStorage.getItem(WS_KEY)||'null');return v&&/^[a-f0-9]{32}$/.test(v.p)&&/^[a-z_]{1,24}$/.test(v.t)?v:null;}catch{return null;}};
const clearWs=()=>{try{localStorage.removeItem(WS_KEY);localStorage.removeItem(SEEN_KEY);}catch{}};
let historyReplay=false;const workspaceTabs=new Set(['home','discover','catalogue','menu','orders','appointments','quotations','more','locations','stock','alerts','growth','plan','profile','history','help','contact','hours','cases','notices','attendance']);
 window.addEventListener('popstate',e=>{const w=e.state?.tcdcWorkspace;if(!active||!w||w.p!==active.id||!workspaceTabs.has(w.t)||busy)return;historyReplay=true;run(async()=>{try{tab=w.t;editing='';previewing=null;await renderSimple();}finally{historyReplay=false;}});});
 let homeReviewFingerprint='',lastReviewCheck=0,reviewCheckPending=false;
const reviewFingerprint=p=>p?JSON.stringify([p.business_id,p.verification_status,p.business,p.menu,p.category,p.can_publish,(p.reviews||[]).map(r=>[r.id,r.revision,r.status])]):'';
async function refreshReviewState(returning=false){
 if(!token||busy||document.hidden||reviewCheckPending||Date.now()-lastReviewCheck<5000)return;
 const session=token,profile=active,home=profile&&tab==='home'&&!$('simple-workspace').hidden,profiles=!$('profiles').hidden&&$('profile-list').querySelector('.business-card');
 if(!home&&!(returning&&profiles))return;
 lastReviewCheck=Date.now();reviewCheckPending=true;
 try{
  if(home){
   const p=await apiRequest('/businesses/'+profile.id+'/pcom/publication','GET',undefined,false,true);
   if(token!==session||active!==profile||tab!=='home'||busy||document.hidden||$('simple-workspace').hidden)return;
   if(reviewFingerprint(p)!==homeReviewFingerprint)await run(renderSimple);
  }else if(profiles&&token===session&&!busy&&!$('profiles').hidden)await run(()=>list(undefined,false));
 }catch{/* Next navigation or foreground check retries. A failed check never implies approval. */}
 finally{reviewCheckPending=false;}
}
setInterval(()=>{refreshReviewState();},60000);
window.addEventListener('focus',()=>{refreshReviewState(true);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshReviewState(true);});
async function renderSimple(){saveWs();const clock=()=>typeof performance!=='undefined'&&performance.now?performance.now():Date.now(),started=clock();if(active&&!historyReplay&&typeof history?.pushState==='function'){const w={p:active.id,t:tab};if(history.state?.tcdcWorkspace?.p!==w.p||history.state?.tcdcWorkspace?.t!==w.t)history.pushState({...history.state,tcdcWorkspace:w},'');}
 const root=view();root.setAttribute('aria-busy','true');
 const loading=node('div');loading.className='loading skeleton';loading.setAttribute('role','status');loading.setAttribute('aria-label',L('Loading…'));for(let i=0;i<3;i++)loading.append(node('div'));
 const work=renderTab();root.append(loading);
 try{await work;}catch(e){
  if(['unauthorized','invalid_session'].includes(e.message))throw e;
  const keep=root.dataset.module;root.replaceChildren();root.dataset.module=keep;
  const box=node('section');box.className='record panel-error';box.setAttribute('role','alert');
  box.append(node('h3',L('This section could not load')),node('p',e.message==='not_found'?L('This section is not available for this business or on the current service version. Your other sections are not affected.'):TCDC_I18N.errorText(e)),node('p',L('Nothing was changed. You can try again.')));
  action(box,L('Try again'),renderSimple);root.append(box);if(token)status('');
 }finally{loading.remove();root.removeAttribute('aria-busy');try{if(typeof performance!=='undefined')performance.measure?.('tcdc-workspace-render',{start:started,end:clock()});}catch{}}
}
// MVP-FINAL-01/02/04: opening hours, customer cases and platform notices. Existing APIs only; server text is rendered as text.
async function renderHours(root,url){
 const h=await api(url+'/pcom/hours'),NAMES=[L('Monday'),L('Tuesday'),L('Wednesday'),L('Thursday'),L('Friday'),L('Saturday'),L('Sunday')];
 root.append(node('h3',L('Opening hours')),node('p',L('Shown to customers for information. They do not stop orders or requests.')));
 if(h.verified)root.append(node('p',L('Your business has a Tentaship verification badge. Only an administrator can change it.')));
 // R03M: one compact row per day (switch + two times); closed days hide their times; quick buttons copy a day to the others.
 customForm(root,L('Weekly hours (your local time)'),f=>{
  const grid=node('div');grid.className='hours-grid';
  const rows=NAMES.map((n,d)=>{const cur=h.days&&h.days[d],row=node('div');row.className='hours-row';row.dataset.day=String(d);
   row.append(node('strong',n));
   const closed=field(row,L('Closed'),'',null,'checkbox'),open=field(row,L('Opens'),cur&&!cur.closed?cur.open:'08:00',null,'time'),close=field(row,L('Closes'),cur&&!cur.closed?cur.close:'18:00',null,'time');
   open.setAttribute('aria-label',n+' — '+L('opens'));close.setAttribute('aria-label',n+' — '+L('closes'));closed.setAttribute('aria-label',n+' — '+L('closed'));
   closed.checked=cur?!!cur.closed:d===6;
   const sync=()=>{open.parentElement.hidden=closed.checked;close.parentElement.hidden=closed.checked;};closed.onchange=sync;sync();
   grid.append(row);return {d,closed,open,close,sync};});
  f.append(grid);
  const quick=node('div');quick.className='quick-actions';
  const copy=(label,from,to)=>{const b=node('button',label);b.type='button';b.onclick=()=>{const src=rows[from];for(const r of rows.filter(x=>to.includes(x.d))){r.closed.checked=src.closed.checked;r.open.value=src.open.value;r.close.value=src.close.value;r.sync();}status(L('Copied. Save to keep the changes.'));};quick.append(b);};
  copy(L('Copy Monday to Tuesday–Friday'),0,[1,2,3,4]);copy(L('Copy Monday to every day'),0,[1,2,3,4,5,6]);
  f.append(quick,node('p',L('Each day has one opening window that ends before midnight.')));
  return ()=>{for(const r of rows)if(!r.closed.checked&&r.open.value&&r.close.value&&r.close.value<=r.open.value)throw Error(NAMES[r.d]+': '+L('closing time must be after opening time.'));return {expected_revision:h.revision,days:rows.map(r=>r.closed.checked?{day:r.d,closed:true}:{day:r.d,closed:false,open:r.open.value,close:r.close.value})};};
 },d=>api(url+'/pcom/hours','PUT',d));
}
async function renderCases(root,url){
 const d=await api(url+'/disputes');
 root.append(node('h3',L('Customer cases')),node('p',L('Customers can open a case about an order or booking. Reply promptly; an administrator only steps in if the case is not resolved. Tentaship does not promise a refund.')),node('p',d.needs_response+' '+L('waiting for your reply')));
 const list=node('div');list.className='more-list';
 if(!d.items.length)list.append(node('p',L('No cases.')));
 for(const c of d.items)action(list,c.kind+' · '+c.reason.replaceAll('_',' ')+' · '+c.status.replaceAll('_',' '),async()=>{const v=await api(url+'/disputes/'+c.id);box.replaceChildren(node('h4',v.kind+' · '+v.status.replaceAll('_',' ')));const ol=node('ol');for(const e of v.events)ol.append(node('li',e.actor+': '+e.body));box.append(ol);
  if(['open','merchant_responded','escalated'].includes(v.status))customForm(box,L('Reply to the customer'),f=>{const t=field(f,L('Your reply'),'');return ()=>({expected_revision:v.revision,body:t.value});},async x=>{await api(url+'/disputes/'+c.id+'/respond','POST',x);tab='cases';await renderSimple();});});
 const box=node('div');box.setAttribute('tabindex','-1');root.append(list,box);
}
async function renderNotices(root,url){
 const d=await api(url+'/announcements');root.append(node('h3',L('Notices from Tentaship')));
 if(!d.items.length)root.append(node('p',L('No notices.')));
 for(const a of d.items){const c=node('div');c.className='more-card';c.append(node('strong',a.title),node('p',a.body));root.append(c);}
}
// TCDC-FINAL-R01B: one Business settings hub (profile, locations, contact and directions, notifications, plan, history, help). Reuses existing views and APIs only.
async function renderSettings(root,url,classification,prod,svc){
 if(tab==='more'){
  root.append(node('h3',L('Business settings')));
  const groups=node('div');groups.className='settings-groups more-list';
  const grp=title=>{const sec=node('section');sec.className='settings-group';sec.setAttribute('role','group');const h=node('h4',title);h.id='sg-'+title.toLowerCase();sec.setAttribute('aria-labelledby',h.id);const ul=node('div');ul.className='r02-rows';sec.append(h,ul);groups.append(sec);return ul;};
  const row=(ul,label,fn)=>{const b=node('button',label);b.type='button';b.className='r02-row';b.onclick=()=>run(fn);ul.append(b);return b;};
  const go=(ul,label,t)=>row(ul,label,async()=>{tab=t;await renderSimple();});
  const biz=grp(L('Business'));go(biz,L('Business profile'),'profile');go(biz,L('Locations'),'locations');go(biz,L('Contact and directions'),'contact');go(biz,L('Opening hours'),'hours');if(prod)go(biz,L('Stock and availability'),'stock');
  const com=grp(L('Communication'));go(com,L('Customer cases'),'cases');go(com,L('Notices from Tentaship'),'notices');go(com,L('Notifications'),'alerts');
  const man=grp(L('Management'));go(man,L('Plan'),'plan');go(man,L('History'),'history');go(man,L('Help'),'help');
  // The account controls live here (summoned), not in an always-visible bar. They call the same handlers as the app bar.
  const acc=grp(L('Account'));for(const [label,id] of [[L('My businesses'),'back-profiles'],[L('Account settings'),'open-account'],[L('Sign out'),'sign-out']]){const b=node('button',label);b.type='button';b.className='r02-row';b.onclick=()=>$(id).click();acc.append(b);}
  root.append(groups);return;
 }
 if(tab==='profile'){
  const p=await api(url+'/pcom');active.participation=p;
  root.append(node('h3',L('Business profile')));
  const dl=node('dl');dl.className='review-list';
  for(const [k,v] of [[L('Business name'),active.name],[L('Category'),L(ACTIVITY_LABEL[p.classification.activity]||p.classification.activity)],[L('Workspace'),p.classification.workspace],[L('Country'),p.classification.country]])dl.append(node('dt',k),node('dd',v));
  root.append(dl);
  const pub=await loadPublication(url);if(pub)publicationPanel(root,{url,pub,catId:''});
  if(active.role==='owner')form(root,L('Business name'),[[L('Business name'),active.name]],async([name])=>{const r=await api(url+'/pcom/name','PUT',{name:name.trim()});active.name=r.name;});
  if(active.role==='owner'){let cur=await api(url+'/pcom/profile-details');
   customForm(root,L('Public profile'),f=>{
    const ds=field(f,L('Short description (shown on your menu page)'),cur.description||'');ds.maxLength=300;ds.placeholder=L('For example: Fresh bread baked every morning.');
    const ac=field(f,L('Accent colour'),cur.accent,ACCENT_CHOICES());
    f.append(node('p',L('The colour is chosen from a ready-made list and used for buttons and filters on your menu page. Your description is shown as plain text.')));
    return ()=>({expected_revision:cur.revision,description:ds.value.trim()||null,accent:ac.value,map_link:cur.map_link});
   },async d=>{cur=await api(url+'/pcom/profile-details','PUT',d);status(L('Public profile saved.'));});}
  if(active.role==='owner')form(root,L('Change workspace'),[[L('Workspace'),p.classification.workspace,[['personal',L('Personal')],['microbusiness',L('Microbusiness')],['business',L('Business')],['enterprise',L('Enterprise')]]]],async([workspace])=>{const next=await api(url+'/pcom','PUT',{...p.classification,workspace,expected_revision:p.revision});active.participation=next;});
  return;
 }
 if(tab==='plan'||tab==='growth'){
  const e=await api(url+'/pcom/entitlements'),box=node('section');box.className='record plan-card';box.dataset.plan=e.plan;
  box.append(node('h3',L('Your plan')));
  if(e.plan==='free_onboarding'){
   box.append(node('p',L('Free to start')),node('p',L('Your business is on the free plan. No card or payment details are collected and there is no paid subscription.')));
   const dl=node('dl');dl.className='review-list';
   dl.append(node('dt',L('Listings')),node('dd',e.listing_limit==null?String(e.listings_used):e.listings_used+' / '+e.listing_limit),node('dt',L('Orders')),node('dd',e.orders_permitted_by_overlay?L('Allowed'):L('Not allowed')),node('dt',L('Requests and quotations')),node('dd',e.requests_permitted_by_overlay?L('Allowed'):L('Not allowed')));
   box.append(dl,node('p',L('Paid plans are not available. Free limits can change; your orders and history are always kept.')));
  }else if(e.plan==='operator_tier'){
   box.append(node('p',L('Plan set by Tentaship')),node('p',(e.listing_limit==null?String(e.listings_used):e.listings_used+' / '+e.listing_limit)+' '+L('listings')));
  }else{
   box.append(node('p',L('No active plan')),node('p',L('You can keep preparing items privately. New listings, orders and requests are paused until Tentaship turns the free plan on for your business.')));
  }
  root.append(box);
  if(prod)action(root,L('All order history'),async()=>{tab='orders';await renderSimple();});if(svc)action(root,L('All appointment history'),async()=>{tab='appointments';await renderSimple();});
  return;
 }
 if(tab==='history'){
  root.append(node('h3',L('History')),node('p',L('Review decisions and recent alerts. Orders, requests and stock keep their own history in their own tabs.')));
  const pub=await loadPublication(url);const rv=node('section');rv.className='record';rv.append(node('h4',L('Review decisions')));
  const items=(pub&&pub.reviews)||[];if(!items.length)rv.append(node('p',L('No reviews yet.')));
  for(const r of items.slice(0,20))rv.append(node('p',L(({first_business:'Business',first_menu:'First menu',category_change:'Category'})[r.kind]||r.kind)+' · '+L(REVIEW_TEXT[r.status]||r.status)+(r.decision_reason?' — '+r.decision_reason:'')));
  root.append(rv);
  const al=await api(url+'/pcom/alerts'),ar=node('section');ar.className='record';ar.append(node('h4',L('Recent alerts')));
  if(!al.items.length)ar.append(node('p',L('No alerts yet.')));
  for(const a of al.items.slice(0,20))ar.append(node('p',alertText(a)+' · '+new Date(a.due_at*1000).toLocaleString()));
  root.append(ar);return;
 }
 if(tab==='help'){
  root.append(node('h3',L('Help')));
  {const sp=node('article');sp.className='record';sp.append(node('h4',L('Questions for Tentaship?')),node('p',L('Support is in Account settings and covers all your businesses.')));action(sp,L('Open Account settings'),async()=>{$('open-account').click();});root.append(sp);}
  for(const [h,t] of [[L('Sold out or removed items'),L('Mark an item sold out from its menu. Remove it from your menu to hide it. Nothing is deleted and your history is kept.')],[L('Publishing'),L('Your business and first menu are checked once by Tentaship. Later products, prices, stock and menu updates never need review.')],[L('Customers and messages'),L('Customer questions, quotations and bookings appear under Messages. Alerts are shown here only; no email or text messages are sent.')],[L('Your plan'),L('The free plan has no card, no payment and no subscription.')]]){const a=node('article');a.className='record';a.append(node('h4',h),node('p',t));root.append(a);}
  return;
 }
}
// Inline SVG (not a CSS image) so the strict Content-Security-Policy cannot block the icons; decorative only.
const NAV_ICONS={home:'M3 11l9-8 9 8v10h-6v-6H9v6H3z',catalogue:'M4 5h16v14H4zM8 9h8M8 13h8',menu:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',orders:'M12 3l9 9-9 9-9-9z',appointments:'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',quotations:'M3 6h18v12H3zM3 6l9 7 9-7',more:'M4 7h16M4 12h16M4 17h16'};
function navIcon(b,v){
 if(typeof document.createElementNS!=='function')return;
 const NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','nav-ico');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 const path=document.createElementNS(NS,'path');path.setAttribute('d',NAV_ICONS[v]||NAV_ICONS.menu);svg.append(path);b.append(svg);
}
async function renderTab(){const root=view();if(tab!=='orders')stopOrderRefresh();root.replaceChildren();root.dataset.module=tab;$('locations').hidden=true;const trail=node('div');trail.className='workspace-breadcrumb';const back=action(trail,L('My businesses'),()=>list());back.className='link-back';back.setAttribute('aria-label',L('Back to My businesses'));trail.append(node('span',' / '+active.name));root.append(trail);const nav=$('simple-nav');nav.replaceChildren();if(SUBTABS[tab]==='more'&&tab!=='more'){const bk=node('button',L('Back to settings'));bk.type='button';bk.className='link-back';bk.onclick=()=>run(async()=>{tab='more';await renderSimple();});root.append(bk);}const url=base();const classification=active.participation.classification;const N=k=>TCDC_I18N.t('shell.'+k);const prod=['products','mixed'].includes(classification.activity),svc=['services','mixed'].includes(classification.activity),quote=classification.activity==='quotations';const catLabel=classification.activity==='products'?L('Products'):classification.activity==='services'?L('Services'):N('catalogue');const tabs=[['home',N('home')],['catalogue',catLabel],['menu',L('Menu')],...(prod?[['orders',N('orders')]]:[]),...(svc?[['appointments',N('appointments')]]:[]),['quotations',quote?L('Quotations'):L('Messages')],['more',L('More')]];const shown=SUBTABS[tab]||tab;if(!tabs.some(([v])=>v===shown))tabs.splice(tabs.length-1,0,[tab,tab==='orders'?N('orders'):N('appointments')]);for(const [v,t] of tabs){const b=action(nav,t,async()=>{tab=v;editing='';await renderSimple();});navIcon(b,v);if(shown===v)b.setAttribute('aria-current','page');}
if(tab==='locations'){$('simple-workspace').append($('locations'));await locations(active);return;}
 if(tab==='home'||tab==='discover'){const switcher=node('div');switcher.className='segmented';for(const [v,label] of [['home','Dashboard'],['discover','Discover']]){const b=action(switcher,L(label),async()=>{tab=v;await renderSimple();});b.setAttribute('aria-pressed',String(tab===v));}root.append(switcher);}
 if(tab==='discover'){const search=node('form'),q=node('input'),submit=node('button',L('Search')),results=node('section');q.type='search';q.maxLength=120;q.placeholder=L('Search businesses');q.setAttribute('aria-label',L('Search businesses'));submit.type='submit';const country=node('input');country.maxLength=2;country.placeholder=L('Country code');country.setAttribute('aria-label',L('Country code'));const activity=node('select');for(const [v,label] of [['','All activities'],['products','Products'],['services','Services'],['mixed','Products and services'],['quotations','Quotations']]){const o=node('option',L(label));o.value=v;activity.append(o);}search.append(q,country,activity,submit);const featured=node('section');root.append(featured,search,results);let cursor=null;const safeLink=(label,path)=>{const a=node('a',label);if(typeof path==='string'&&/^\/(?!\/)[a-zA-Z0-9/_-]+$/.test(path)){a.href=path;a.target='_blank';a.rel='noopener';}return a;};async function find(more=false){if(!more){cursor=null;results.replaceChildren();}results.querySelector('[data-discover-more]')?.remove();const params=new URLSearchParams({q:q.value.trim(),country:country.value.trim().toUpperCase(),activity:activity.value});if(cursor)params.set('after',cursor);const response=await fetch('/api/v1/public/discovery?'+params,{cache:'no-store'});if(!response.ok)throw Error('network_unreachable');const data=await response.json();for(const b of data.items){const card=node('article');card.className='record';card.append(safeLink(b.name,b.path),node('p',b.country+' · '+b.activity));results.append(card);}cursor=data.next_cursor;if(cursor){const next=action(results,L('Load more'),()=>find(true));next.dataset.discoverMore='1';}if(!results.children.length)results.append(node('p',L('No businesses match yet')));}search.onsubmit=e=>{e.preventDefault();run(()=>find());};await Promise.all([find(),(async()=>{try{const r=await fetch('/api/v1/public/promotions',{cache:'no-store'});if(!r.ok)return;const d=await r.json();for(const p of (d.promotions||[]).slice(0,5)){if(!/^\/promo-media\/[a-f0-9]{32}$/.test(p.media_url)||!['image','video'].includes(p.kind))continue;const card=node('article');card.className='record';const media=node(p.kind==='video'?'video':'img');media.src=p.media_url;if(p.kind==='video'){media.controls=true;media.preload='none';media.playsInline=true;}else{media.alt=p.alt_text||'';media.loading='lazy';}media.className='promo-visual';card.append(media,node('h3',p.title),node('p',p.body||''),safeLink(p.button_label,p.target_path));featured.append(card);}}catch{}})()]);return;}
 if(tab==='home'){const [eligibility,store,d,alerts,catalogues,hp,notices]=await Promise.all([api(url+'/pcom'),api(url+'/pcom/storefront'),api(url+'/overview'),api(url+'/pcom/alerts/unread'),api(url+'/catalogues'),loadPublication(url),api(url+'/pcom/notices').catch(()=>null)]);const unreadAlerts=alerts.unread;const setup=node('section');setup.className='record setup-card';const cl=catalogues.items.filter(c=>c.status!=='archived');const steps=[[L('Add your first product or service'),cl.length>0,()=>{tab='catalogue';editing='new';}],[L('Reserve your storefront address'),Boolean(store.configured),()=>{tab='catalogue';catId=store.catalogue_id||'';}],[L('Business approved for publishing'),Boolean(eligibility.local_capabilities.publication),()=>{tab='catalogue';}],[L('Menu published'),Boolean(store.public),()=>{tab='menu';}]];const done=steps.filter(x=>x[1]).length;setup.append(node('h3',L('Set up your storefront')),node('p',done+' / '+steps.length+' '+L('steps done')));const bar=node('progress');bar.max=steps.length;bar.value=done;bar.setAttribute('aria-label',L('Setup progress'));setup.append(bar);const ol=node('ol');ol.className='setup-steps';for(const [t,ok] of steps){const li=node('li',(ok?'✓ ':'○ ')+t);li.dataset.done=ok?'1':'0';ol.append(li);}setup.append(ol);const nx=steps.find(x=>!x[1]);if(nx)action(setup,nx[0],async()=>{nx[2]();await renderSimple();});else if(store.public){const a=node('a',L('Open customer storefront'));a.href=store.path;setup.append(a);}{homeReviewFingerprint=reviewFingerprint(hp);renderStoredNotices(root,url,notices);if(hp){businessStatusLine(root,hp);decisionNotices(root,hp);if(active.role==='owner'&&hp.can_submit?.first_business){action(root,hp.business==='corrections'||hp.business==='rejected'?L('Resubmit business for review'):L('Submit business for review'),async()=>{await api(url+'/pcom/publication/reviews','POST',{kind:'first_business',request_key:newKey()});await renderSimple();status(L('Submitted. You can keep preparing products privately while Tentaship reviews your business.'));});}}}root.append(setup);if(d.attention.new_orders>0){try{overdueNote(root,(await api(url+'/orders')).items);}catch{}}const g=node('div');g.className='metrics';root.dataset.dashboard=classification.activity;root.append(node('h3',prod&&!svc?L('Your product dashboard'):svc&&!prod?L('Your service dashboard'):quote?L('Your quotation dashboard'):L('Your business dashboard')));const tiles=prod&&!svc?[[L('Published menus'),d.published_catalogues],[L('New orders'),d.attention.new_orders],[L('Customer questions'),d.attention.new_requests],[L('Low stock'),d.attention.low_stock],[L('Unread alerts'),unreadAlerts]]:svc&&!prod?[[L('Published services'),d.published_catalogues],[L('New booking requests'),d.attention.new_requests],[L('Unread alerts'),unreadAlerts]]:quote?[[L('Published catalogues'),d.published_catalogues],[L('New quotation requests'),d.attention.new_requests],[L('Unread alerts'),unreadAlerts]]:[[L('Published catalogues'),d.published_catalogues],[L('New orders'),d.attention.new_orders],[L('New requests'),d.attention.new_requests],[L('Low stock'),d.attention.low_stock],[L('Unread alerts'),unreadAlerts]];for(const [label,n] of tiles){const m=node('div');m.className='metric';m.append(node('span',label),node('strong',n));g.append(m);}root.append(g);if(unreadAlerts>0)action(root,L('Open alerts'),async()=>{tab='alerts';await renderSimple();});
 if(prod||svc){const add=action(root,L(svc&&!prod?'Add service':'Add product'),async()=>{tab='catalogue';editing='new';await renderSimple();});add.classList.add('primary');add.style.width='100%';}
 {const list=node('ul');list.className='r02-rows';const row=(title,sub,fn,href)=>{const li=node('li'),a=node(href?'a':'button');a.className='r02-row';if(href)a.href=href;else a.type='button';const ic=node('span');ic.className='r02-ico';ic.setAttribute('aria-hidden','true');const tx=node('span');tx.className='r02-txt';tx.append(node('b',title),node('small',sub));a.append(ic,tx);if(fn)a.onclick=()=>run(fn);li.append(a);list.append(li);};
  if(store.public&&store.path)row(L('View storefront'),L('Preview your published menu'),null,store.path);
  row(L('Messages'),L('Requests and replies'),async()=>{tab='quotations';await renderSimple();});
  row(L('Business settings'),L('Location, contact and opening hours'),async()=>{tab='more';await renderSimple();});
  root.append(list);}
 return;}
if(['more','profile','plan','growth','history','help'].includes(tab)){await renderSettings(root,url,classification,prod,svc);return;}
if(tab==='contact'){await renderContact(root,url);return;}if(tab==='hours'){await renderHours(root,url);return;}if(tab==='cases'){await renderCases(root,url);return;}if(tab==='notices'){await renderNotices(root,url);return;}if(tab==='alerts'){const d=await api(url+'/pcom/alerts/unread');root.append(node('h3',L('Alerts (')+d.unread+' unread)'),node('p',L('Local inbox. Refresh for new events; no email, SMS or push delivery. Latest 100 unread events; mark read to reveal older unread events.')));action(root,L('Refresh alerts'),renderSimple);if(d.items.some(x=>!x.is_read))action(root,L('Mark all shown as read'),async()=>{for(const x of d.items.filter(y=>!y.is_read))await api(url+'/pcom/alerts','POST',{id:x.id});await renderSimple();});for(const a of d.items){const row=node('article');row.className='record';row.append(node('h4',alertText(a)),node('p',L('Reference ')+a.subject_id.slice(0,8)+' · '+new Date(a.due_at*1000).toLocaleString()));if(!a.is_read)action(row,L('Mark read'),async()=>{await api(url+'/pcom/alerts','POST',{id:a.id});await renderSimple();});root.append(row);}return;}
if(tab==='orders'){await renderOrders(root,url);return;}const svcNav=(cur)=>{const bar=node('div');bar.className='segmented';bar.setAttribute('role','group');bar.setAttribute('aria-label',L('Appointment views'));for(const [v,t] of [['appointments',L('Schedule')],['attendance',ATT.tab]]){const b=action(bar,t,async()=>{tab=v;await renderSimple();});if(v===cur)b.setAttribute('aria-pressed','true');else b.setAttribute('aria-pressed','false');}root.append(bar);};if(tab==='appointments'){svcNav('appointments');await renderAppointments(root,url);return;}if(tab==='attendance'){svcNav('attendance');await renderAttendance(root,url);return;}if(tab==='quotations'){if(quote)await renderQuotations(root,url);else await renderInbox(root,url,prod);return;}
const cats=(await api(url+'/catalogues')).items.filter(c=>c.status!=='archived');
if(!cats.length){
 // Beginners never configure a catalogue first: the default one is created when the first product is saved.
 if(tab==='catalogue'){await catalogueHome(root,{url,path:'',d:{status:'draft',draft:{entries:[]}},catId:'',cats,classification});return;}
 root.append(node('p',L('Add your first product to create your menu.')));action(root,L('Add product'),async()=>{tab='catalogue';editing='new';await renderSimple();});return;
}
catId=cats.some(c=>c.id===catId)?catId:cats[0].id;
if(tab==='catalogue'&&((cats.length>1&&!catPicked)||catCards)){await catalogueCards(root,{url,cats,classification});return;}
if(cats.length>1&&tab!=='catalogue'){const picker=field(root,L('Catalogue'),catId,cats.map(c=>[c.id,c.name]));picker.onchange=()=>run(async()=>{catId=picker.value;editing='';await renderSimple();});}
const path=url+'/catalogues/'+catId,d=await api(path);
if(tab==='menu'){await menuView(root,{url,path,d,catId,classification});return;}
if(tab==='catalogue'){await catalogueHome(root,{url,path,d,catId,cats,classification});return;}

const locationsData=await api(url+'/pcom/locations');if(locationsData.legacy_branches_require_review){root.append(node('p',L('Legacy locations require privacy review.')));return;}const ls=locationsData.items.filter(l=>!l.retired);if(!ls.length)return;locId=ls.some(l=>l.id===locId)?locId:ls.find(l=>l.is_default)?.id||ls[0].id;const lp=field(root,L('Private operational location'),locId,ls.map(l=>[l.id,l.private_label]));lp.onchange=()=>run(async()=>{locId=lp.value;await renderSimple();});const stockPath=url+'/branches/'+locId+'/inventory',stock=await api(stockPath);// UAT-04D: compact, searchable stock list. Adjustment forms open on request; schedules sit under "advanced". Server rules (no negative stock, live holds, revisions) are unchanged.
const stockQ=field(root,L('Search products'),stockQuery);stockQ.type='search';stockQ.autocomplete='off';stockQ.maxLength=80;
const listBox=node('div');listBox.className='stock-list';root.append(listBox);
const mine=stock.items.filter(i=>i.catalogue_id===catId);
const entryOf=i=>d.draft.entries.find(e=>e.id===i.entry_id);
const stockState=i=>i.available<=0?['out',L('Out of stock')]:(i.low_stock&&i.threshold>0)?['low',L('Low stock')]:['ok',L('In stock')];
const paintStock=()=>{
 listBox.replaceChildren();const q=stockQuery.trim().toLowerCase();
 const rows=mine.filter(i=>!q||((entryOf(i)?.name||'')+' '+(i.variant_key||'')).toLowerCase().includes(q));
 if(!mine.length){listBox.append(node('p',L('No products are tracked yet. Use "Start tracking a product" below.')));return;}
 if(!rows.length){listBox.append(node('p',L('No products match your search.')));return;}
 for(const i of rows.slice(0,50)){
  const e=entryOf(i),a=node('article');a.className='record stock-row';
  const head=node('div');head.className='stock-head';
  const txt=node('div');txt.className='stock-text';const [st,stLabel]=stockState(i);
  const chip=node('span',stLabel);chip.className='chip chip-'+st;
  txt.append(node('h3',e?.name||L('Product')),node('p',(i.variant_key?i.variant_key+' · ':'')+i.available+' '+L('available')),chip);
  head.append(e?productThumb(e,48):node('span'),txt);a.append(head);
  const panel=node('div');panel.hidden=true;let built=false;
  const open=node('button',L('Adjust stock'));open.type='button';open.setAttribute('aria-expanded','false');
  open.onclick=()=>{panel.hidden=!panel.hidden;open.setAttribute('aria-expanded',String(!panel.hidden));if(panel.hidden||built)return;built=true;
   form(panel,L('Update stock'),[[L('On hand'),String(i.on_hand)],[L('Reason')]],([n,reason])=>api(stockPath+'/'+i.item_id+'/reconcile','POST',{expected_revision:i.revision,on_hand:amount(n),reason}));
   panel.append(node('p',i.reserved+' '+L('reserved for open requests')));
   const adv=node('div');adv.hidden=true;const advBtn=node('button',L('Advanced: availability times'));advBtn.type='button';advBtn.setAttribute('aria-expanded','false');
   advBtn.onclick=()=>{adv.hidden=!adv.hidden;advBtn.setAttribute('aria-expanded',String(!adv.hidden));if(adv.hidden||adv.dataset.built)return;adv.dataset.built='1';
    customForm(adv,L('Stock availability (location local time)'),f=>{const mode=field(f,L('Availability mode'),i.schedule===null?'always':'weekly',[['always',L('Always available')],['weekly',L('Weekly windows (empty = closed)')]]);const windows=windowRows(f,i.schedule||[],'weekday');const reason=field(f,L('Reason'));return ()=>({expected_revision:i.revision,schedule:mode.value==='always'?null:windows(),reason:reason.value});},payload=>api(stockPath+'/'+i.item_id+'/reconcile','POST',payload));};
   panel.append(advBtn,adv);};
  a.append(open,panel);listBox.append(a);
 }
 if(rows.length>50)listBox.append(node('p',L('Showing the first 50. Search to narrow the list.')));
};
stockQ.oninput=()=>{stockQuery=stockQ.value;paintStock();};paintStock();
const entries=d.draft.entries.filter(e=>e.kind==='product'&&!e.details?.production).flatMap(e=>e.details?.variants?.length?e.details.variants.map(v=>[JSON.stringify([e.id,v.sku]),e.name+' / '+v.sku]):[[JSON.stringify([e.id,'']),e.name]]);if(entries.length){const startBtn=node('button',L('Start tracking a product'));startBtn.type='button';startBtn.setAttribute('aria-expanded','false');const startBox=node('div');startBox.hidden=true;startBtn.onclick=()=>{startBox.hidden=!startBox.hidden;startBtn.setAttribute('aria-expanded',String(!startBox.hidden));};root.append(startBtn,startBox);form(startBox,L('Start tracking a product'),[[L('Product'),entries[0][0],entries],[L('Quantity'),'0'],[L('Low-stock alert level (advanced)'),'0']],([key,n,threshold])=>{const [entry_id,variant_sku]=JSON.parse(key);return api(stockPath,'POST',{catalogue_id:catId,entry_id,variant_sku,on_hand:amount(n),threshold:amount(threshold)});});}if(stock.truncated)root.append(node('p',L('Stock list is incomplete. Contact support for assistance.')));}

// ---- Beginner onboarding wizard: presentation over the existing registration/profile APIs (no backend change). ----
const COUNTRIES=['DZ','AO','BJ','BW','BF','BI','CM','CV','CF','TD','KM','CG','CD','CI','DJ','EG','GQ','ER','SZ','ET','GA','GM','GH','GN','GW','KE','LS','LR','LY','MG','MW','ML','MR','MU','MA','MZ','NA','NE','NG','RW','ST','SN','SC','SL','SO','ZA','SS','SD','TZ','TG','TN','UG','ZM','ZW','AE','SA','IN','GB','US','CA','FR','DE'];
const TZ={UG:'Africa/Kampala',KE:'Africa/Nairobi',TZ:'Africa/Dar_es_Salaam',RW:'Africa/Kigali',BI:'Africa/Bujumbura',ET:'Africa/Addis_Ababa',SO:'Africa/Mogadishu',SS:'Africa/Juba',SD:'Africa/Khartoum',NG:'Africa/Lagos',GH:'Africa/Accra',SN:'Africa/Dakar',CI:'Africa/Abidjan',CM:'Africa/Douala',ZA:'Africa/Johannesburg',ZM:'Africa/Lusaka',ZW:'Africa/Harare',MW:'Africa/Blantyre',MZ:'Africa/Maputo',BW:'Africa/Gaborone',NA:'Africa/Windhoek',AO:'Africa/Luanda',EG:'Africa/Cairo',MA:'Africa/Casablanca',DZ:'Africa/Algiers',TN:'Africa/Tunis',LY:'Africa/Tripoli',MG:'Indian/Antananarivo',MU:'Indian/Mauritius',AE:'Asia/Dubai',SA:'Asia/Riyadh',IN:'Asia/Kolkata',GB:'Europe/London',FR:'Europe/Paris',DE:'Europe/Berlin'};
// EMAIL-01-R02: registration creates the account only. The first business is a separate, later operation (mode 'first'), reached after the
// address is confirmed (and two-step verification is on). Additional businesses use mode 'profile'.
const WIZ={register:['account'],first:['contact','business','setup','review'],profile:['business','setup','review']};
let pendingName='';
let wstep=0,tzManual=false;
const ICON={products:'M4 8h16l-1 12H5zM8 8a4 4 0 0 1 8 0',services:'M14 6a4 4 0 0 0 4 4l-9 9a2 2 0 0 1-3-3l9-9a4 4 0 0 0-1-1z',mixed:'M4 4h7v7H4zM13 13h7v7h-7zM13 4h7v7h-7zM4 13h7v7H4z',quotations:'M5 4h14v16l-4-3H5z',home:'M4 11 12 4l8 7v9H4z',mobile:'M3 14h13v4H3zM16 11h3l2 3v4h-5zM7 20a1.5 1.5 0 1 0 0-.1M18 20a1.5 1.5 0 1 0 0-.1',online:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',physical:'M4 9l2-5h12l2 5M5 9v11h14V9M9 20v-6h6v6',multiple:'M3 10l2-4h6l2 4M13 10l2-4h6l2 4M4 10v10h7V10M14 10v10h7V10',individual:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21a7 7 0 0 1 14 0',sole_proprietor:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21a7 7 0 0 1 14 0M18 6l3 3',partnership:'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM15 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M13 20a6 6 0 0 1 8 0',company:'M4 21V4h10v17M14 9h6v12M7 8h4M7 12h4M7 16h4',organization:'M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6'};
const CHOICES={
 activity:{select:'activity',title:'What does your business offer?',opts:[['products','Products','Items you sell, such as food, clothes or devices.'],['services','Services','Work you do for customers, such as repairs or beauty.'],['mixed','Products and services','Both of the above.'],['quotations','Quotes on request','You agree the price with each customer.']]},
 legal:{select:'legal',title:'Who owns this business? (you declare this)',opts:[['individual','Just me','An individual.'],['sole_proprietor','Sole proprietor','You trade in your own name.'],['partnership','Partnership','Owned with one or more partners.'],['company','Company','A registered company.'],['organization','Organization','A group, club or non-profit.']]},
 operating:{select:'operating',title:'How do you operate?',opts:[['home','From home','You work from home.'],['mobile','On the move','You travel to customers.'],['online','Online only','Customers find you online.'],['physical','Shop or premises','You have one place of business.'],['multiple','Several places','More than one location.']]}
};
function choiceGroup(host,def){host.replaceChildren();const sel=$(def.select),h=node('p',L(def.title));h.className='choice-title';h.id='ct-'+def.select;host.append(h);const row=node('div');row.className='choice-row';row.setAttribute('role','radiogroup');row.setAttribute('aria-labelledby',h.id);host.append(row);
 const paint=()=>{for(const b of row.children){const on=b.dataset.v===sel.value;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}};
 for(const [v,t,d] of def.opts){const b=node('button');b.type='button';b.setAttribute('role','radio');b.dataset.v=v;const ic=document.createElementNS('http://www.w3.org/2000/svg','svg');ic.setAttribute('viewBox','0 0 24 24');ic.setAttribute('aria-hidden','true');ic.setAttribute('class','choice-ico');const pa=document.createElementNS('http://www.w3.org/2000/svg','path');pa.setAttribute('d',ICON[v]||ICON.products);ic.append(pa);b.append(ic,node('strong',L(t)),node('span',L(d)));
  b.onclick=()=>{sel.value=v;paint();};
  b.onkeydown=e=>{const k={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key];if(!k)return;e.preventDefault();const all=[...row.children],n=all[(all.indexOf(b)+k+all.length)%all.length];sel.value=n.dataset.v;paint();n.focus();};row.append(b);}
 paint();}
function buildChoices(){choiceGroup($('choice-activity'),CHOICES.activity);choiceGroup($('choice-legal'),CHOICES.legal);choiceGroup($('choice-operating'),CHOICES.operating);}
function countryName(c){try{return new Intl.DisplayNames([TCDC_I18N.locale||'en'],{type:'region'}).of(c)||c;}catch{return c;}}
function buildCountries(){const sel=$('country'),cur=sel.value||guessCountry();sel.replaceChildren();const o0=new Option(L('Choose your country'),'');sel.append(o0);for(const c of COUNTRIES.slice().sort((a,b)=>countryName(a).localeCompare(countryName(b))))sel.append(new Option(countryName(c),c));sel.value=cur;}
function browserZone(){try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}}
function guessCountry(){const z=browserZone();for(const [c,t] of Object.entries(TZ))if(t===z)return c;return 'UG';}
function suggestZone(){const z=TZ[$('country').value];if(z&&!tzManual)$('timezone').value=z;paintTzHint();}
function paintTzHint(){$('tz-hint').textContent=L('Suggested automatically from your country. Change it if your business runs on a different time zone.');}
function wizReset(){wstep=0;tzManual=false;$('legal').value='individual';$('operating').value='home';$('activity').value='products';$('workspace').value='personal';$('business-name').value='';$('reg-email').value='';$('reg-name').value='';$('country').value=guessCountry();$('timezone').value=TZ[$('country').value]||browserZone()||'Africa/Kampala';buildChoices();}
function wizStart(){wstep=0;tzManual=false;buildChoices();buildCountries();if(!$('timezone').value||!tzManual){$('timezone').value=TZ[$('country').value]||browserZone()||$('timezone').value||'Africa/Kampala';}paintTzHint();wizPaint();}
const STEP_TITLE={account:'Create your account',contact:'Your details',business:'Tell us about your business',setup:'Ownership and location',review:'Review and create'};
function wizPaint(){const seq=WIZ[mode]||WIZ.register,cur=seq[wstep];document.querySelectorAll('#profile-form fieldset[data-step]').forEach(f=>{f.hidden=f.dataset.step!==cur;});
 $('wiz-step-label').textContent=L('Step ')+(wstep+1)+L(' of ')+seq.length;const bar=$('wiz-bar');bar.replaceChildren();seq.forEach((_,i)=>{const d=node('span');if(i<=wstep)d.className='on';bar.append(d);});$('wiz-step-label').hidden=bar.hidden=seq.length===1;
 $('setup-title').textContent=mode==='profile'&&cur==='business'?L('Add another business'):L(STEP_TITLE[cur]);{const fn=$('free-note');fn.hidden=!(mode==='register'&&cur==='account');fn.textContent=L('Free to get started. No subscription or payment card required.');}$('wiz-back').hidden=wstep===0;$('wiz-next').textContent=wstep===seq.length-1?(mode==='register'?L('Create account'):L('Create private business')):L('Continue');
 if(cur==='review'){const dl=$('wiz-summary');dl.replaceChildren();const row=(k,v)=>{dl.append(node('dt',k),node('dd',v));};const opt=(d)=>L(d.opts.find(o=>o[0]===$(d.select).value)[1]);
  if(mode==='first'){row(L('Name'),$('account-name').value);row(L('Phone number'),$('phone').value+' '+L('(declared, not verified)'));}
  row(L('Business name'),$('business-name').value);row(L('Offers'),opt(CHOICES.activity));row(L('Ownership'),opt(CHOICES.legal)+' '+L('(declared, not verified)'));row(L('How you operate'),opt(CHOICES.operating));row(L('Country'),countryName($('country').value));row(L('Time zone'),$('timezone').value);}}
function wizAdvance(){const seq=WIZ[mode]||WIZ.register;{const cur=document.querySelector('#profile-form fieldset[data-step="'+seq[wstep]+'"]');for(const i of cur.querySelectorAll('input,select')){if(i.hidden||i.readOnly)continue;if(!i.reportValidity())return false;}}
 if(wstep<seq.length-1){
  if(seq[wstep]==='setup'&&!/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){1,2}$/.test($('timezone').value.trim())){$('timezone').setCustomValidity(L('Enter a time zone such as Africa/Kampala.'));$('timezone').reportValidity();$('timezone').setCustomValidity('');return false;}
  wstep++;wizPaint();$('setup-title').focus({preventScroll:true});window.scrollTo(0,0);return false;}return true;}
$('wiz-back').onclick=()=>{if(wstep>0){wstep--;wizPaint();$('setup-title').focus({preventScroll:true});}};
$('country').onchange=()=>{suggestZone();};$('timezone').onchange=()=>{tzManual=true;};
function buildZones(){const sel=$('timezone'),cur=sel.value;sel.replaceChildren();let zs=[];try{zs=Intl.supportedValuesOf?Intl.supportedValuesOf('timeZone'):[];}catch{zs=[];}const all=new Set([...zs,...Object.values(TZ)]);for(const z of [...all].sort())sel.append(new Option(z.replaceAll('_',' ').replace('/',' / '),z));if(cur&&all.has(cur))sel.value=cur;}
buildZones();
for(const [btn,inp] of [['toggle-password','password'],['toggle-reg-password','reg-password']]){const b=$(btn);b.onclick=()=>{const show=$(inp).type==='password';$(inp).type=show?'text':'password';b.setAttribute('aria-pressed',String(show));b.textContent=L(show?'Hide':'Show');};}
function translateStatic(){document.querySelectorAll('[data-m]').forEach(n=>{n.dataset.en??=n.textContent;n.textContent=L(n.dataset.en);});document.querySelectorAll('[data-mp]').forEach(n=>{n.dataset.en??=n.getAttribute('placeholder');n.setAttribute('placeholder',L(n.dataset.en));});}
translateStatic();TCDC_I18N.onChange(()=>{translateStatic();if(!$('setup').hidden){buildChoices();buildCountries();paintTzHint();wizPaint();}});
wizReset();buildCountries();paintTzHint();
$('cancel-setup').onclick=()=>{if(busy)return;key=null;if(mode==='profile'&&token){run(()=>list());return;}if(mode==='first'&&token){run(async()=>{try{await api('/auth/logout','POST',{});}finally{clearWs();reset();status(TCDC_I18N.t('shell.signedOut'));}});return;}$('setup').hidden=true;$('access').hidden=false;$('new-account').focus();};
$('new-account').onclick=()=>{if(!busy)showForm('register');};
// EMAIL-01-R01: mandatory email confirmation. The server refuses business routes until the address is confirmed; this screen is where the holder
// finishes it (resend, correct a mistyped address, or wait for the link to be opened in any tab). Nothing secret is kept: the link token is never shown here.
let verifyTimer=null,verifyCooldown=0;
function stopVerifyPoll(){if(verifyTimer){clearInterval(verifyTimer);verifyTimer=null;}}
function deliveryWords(d){
 const m={sent:L('A confirmation link is on its way. It can take a minute, and may land in spam.'),pending:L('Sending the confirmation link…'),
  blocked_recipient:L('This test environment only delivers email to approved addresses, and this address is not approved. Use an approved address, or ask the administrator to approve it.'),
  provider_rejected:L('The email service could not send this message. Try again in a few minutes.'),provider_unavailable:L('The email service is not reachable right now. Try again in a few minutes.'),
  withheld_limit:L('Several confirmation emails were already requested for this account today. Try again later.')};
 return d&&m[d.state]||L('Request a confirmation link below.');
}
async function enterAccount(enrol){
 let a=null;try{a=await api('/auth/account');}catch{}
 if(a&&a.verification_required){verifyGate(a,!!enrol);return;}
 if(enrol){enrolmentOnly();status(L('Two-step verification is required for owner and manager accounts.'));return;}
 if(a&&a.mfa_before_business){secureStep();return;}
 const acc=await api('/pcom/account');$('account-name').value=acc.account_name||pendingName||'';$('phone').value=acc.phone||'';$('account-name').readOnly=acc.enrolled;$('phone').readOnly=acc.enrolled;
 // Resume: a confirmed account with no business yet (after sign-out, a closed browser or another device) goes straight to business setup.
 const have=await api('/pcom/profiles');if(!have.items.length){showForm('first');status(L('Email confirmed. Let us set up your business.'));return;}
 await list(loadWs()?.p);
}
// EMAIL-01-R02 step 5: two-step verification is turned on before the first business exists (the server refuses business creation otherwise).
function secureStep(){const root=$('profile-list');root.replaceChildren();const n=node('p',L('Before you create a business, turn on two-step verification. It protects your business account.'));n.id='mfa-required-notice';
 const go=node('button',L('Continue to business setup'));go.type='button';go.id='mfa-continue';go.className='primary';
 go.onclick=()=>run(async()=>{const s=await api('/auth/account');if(s.mfa_before_business){status(L('Finish setting up two-step verification first.'));return;}await enterAccount(false);});
 root.append(n,accountSecurity()[1],go);signedInScreen('profiles');$('back-profiles').hidden=true;$('open-account').hidden=true;}
function verifyGate(a,enrol){
 stopVerifyPoll();$('access').hidden=true;$('setup').hidden=true;
 for(const id of ['profiles','simple-workspace','locations','account'])$(id).hidden=true;
 $('session-actions').hidden=false;$('back-profiles').hidden=true;$('open-account').hidden=true;
 const p=node('section');p.className='panel auth-card';p.id='verify-gate';
 const h=node('h2',L('Check your email'));h.tabIndex=-1;h.id='verify-title';
 const lead=node('p');lead.id='verify-lead';
 const who=node('strong',a.email);const paint=x=>{lead.replaceChildren(L('We sent a confirmation link to')+' ',who);who.textContent=x.email;};paint(a);
 const info=node('p',deliveryWords(a.verification_delivery));info.id='verify-delivery';info.setAttribute('role','status');info.setAttribute('aria-live','polite');
 const note=node('p',L('Open the link on any device. This page continues by itself once your address is confirmed.'));note.className='note';
 const resend=node('button',L('Send the link again'));resend.type='button';resend.id='verify-resend';resend.className='primary';
 const wrong=node('button',L('Wrong address?'));wrong.type='button';wrong.id='verify-wrong';
 const out=node('button',L('Sign out'));out.type='button';out.id='verify-signout';
 const fix=node('form');fix.id='verify-fix';fix.hidden=true;
 const ne=document.createElement('input');ne.type='email';ne.required=true;ne.maxLength=254;ne.autocomplete='off';ne.id='verify-new-email';
 const pw=document.createElement('input');pw.type='password';pw.required=true;pw.maxLength=256;pw.autocomplete='current-password';pw.id='verify-password';
 const l1=node('label',L('Correct email address'));l1.append(ne);const l2=node('label',L('Your password'));l2.append(pw);
 const go=node('button',L('Send the link to this address'));go.className='primary';
 fix.append(l1,l2,go);
 const tick=()=>{resend.disabled=verifyCooldown>0||busy;resend.textContent=verifyCooldown>0?L('Send the link again')+' ('+verifyCooldown+')':L('Send the link again');};
 const cool=n=>{verifyCooldown=n;tick();const t=setInterval(()=>{verifyCooldown=Math.max(0,verifyCooldown-1);tick();if(!verifyCooldown||!document.body.contains(p))clearInterval(t);},1000);};
 cool(30);
 const proceed=async()=>{stopVerifyPoll();$('recovery-slot').replaceChildren();status(L('Email confirmed. Let us set up your business.'));await enterAccount(enrol);};
 const check=async quiet=>{let s;try{s=await api('/auth/account');}catch(e){if(!quiet)throw e;return;}
  if(s.email_verified){await proceed();return true;}
  paint(s);info.textContent=deliveryWords(s.verification_delivery);return false;};
 resend.onclick=()=>run(async()=>{const r=await api('/auth/verify-email/request','POST',{});if(r.status==='already_verified'){await proceed();return;}info.textContent=deliveryWords(r.verification_delivery);cool(60);status(L('A new link was requested.'));});
 wrong.onclick=()=>{fix.hidden=!fix.hidden;if(!fix.hidden)ne.focus();};
 fix.onsubmit=e=>{e.preventDefault();run(async()=>{const r=await api('/auth/email/correct','POST',{new_email:ne.value.trim(),password:pw.value});pw.value='';ne.value='';fix.hidden=true;paint({email:r.email});info.textContent=deliveryWords(r.verification_delivery);cool(60);status(L('Address corrected. A new link was requested.'));});};
 out.onclick=()=>run(async()=>{stopVerifyPoll();try{await api('/auth/logout','POST',{});}finally{$('recovery-slot').replaceChildren();clearWs();reset();status(TCDC_I18N.t('shell.signedOut'));}});
 const row=node('div');row.className='row';row.append(resend,wrong,out);
 p.append(h,lead,info,note,row,fix);$('recovery-slot').replaceChildren(p);h.focus();
 verifyTimer=setInterval(()=>{if(!document.body.contains(p)){stopVerifyPoll();return;}if(!busy&&!document.hidden)check(true).catch(()=>{});},5000);
 if(typeof addEventListener==='function')addEventListener('focus',()=>{if(document.body.contains(p)&&!busy)check(true).catch(()=>{});},{once:true});
 return p;
}
$('login').onsubmit=e=>{e.preventDefault();run(async()=>{const lb={email:$('email').value,password:$('password').value};if(!$('login-code-row').hidden)lb.code=$('login-code').value;let r;try{r=await api('/auth/login','POST',lb);}catch(e){if(e.message==='mfa_required'){$('login-code-row').hidden=false;$('login-code').focus();}throw e;}token=r.access_token;$('password').value='';$('login-code').value='';$('login-code-row').hidden=true;$('access').hidden=true;$('setup').hidden=true;await enterAccount(!!r.mfa_enrolment_required);});};
$('add-profile').onclick=()=>showForm('profile');
$('back-profiles').onclick=()=>run(()=>list());
$('profile-form').onsubmit=e=>{e.preventDefault();if(!wizAdvance())return;run(async()=>{
  if(mode==='register'){
   // EMAIL-01-R02 step 1: the account only. No business, profile or location exists until the address is confirmed.
   const em=$('reg-email').value.trim(),pw=$('reg-password').value,nm=$('reg-name').value.trim();
   await api('/auth/register','POST',{email:em,password:pw});$('email').value=em;reset();pendingName=nm;
   let r=null;try{r=await api('/auth/login','POST',{email:em,password:pw});}catch{}
   if(r&&r.access_token){token=r.access_token;pendingName=nm;await enterAccount(!!r.mfa_enrolment_required);status(L('Account created. Check your email to continue.'));return;}
   status(L('Account created. Sign in to continue.'));$('password').focus();return;}
  const body={account_name:$('account-name').value.trim(),phone:$('phone').value.trim(),business_name:$('business-name').value.trim(),legal_identity:$('legal').value,workspace:$('workspace').value,operating_model:$('operating').value,activity:$('activity').value,country:$('country').value.toUpperCase(),timezone:$('timezone').value.trim(),request_key:key};
  const r=await api('/pcom/profiles','POST',body);$('setup').hidden=true;$('account-name').readOnly=true;$('phone').readOnly=true;await list(r.id);status(L('Private commercial profile saved.'));});};
// UAT-04E: plain-language location form with country and timezone pickers (no manual IANA entry, no browser email autofill).
const COUNTRY_TZ=[['UG','Uganda',['Africa/Kampala']],['KE','Kenya',['Africa/Nairobi']],['TZ','Tanzania',['Africa/Dar_es_Salaam']],['RW','Rwanda',['Africa/Kigali']],['BI','Burundi',['Africa/Bujumbura']],['SS','South Sudan',['Africa/Juba']],['CD','DR Congo',['Africa/Kinshasa','Africa/Lubumbashi']],['ET','Ethiopia',['Africa/Addis_Ababa']],['NG','Nigeria',['Africa/Lagos']],['GH','Ghana',['Africa/Accra']],['ZA','South Africa',['Africa/Johannesburg']],['EG','Egypt',['Africa/Cairo']],['AE','United Arab Emirates',['Asia/Dubai']],['SA','Saudi Arabia',['Asia/Riyadh']],['KW','Kuwait',['Asia/Kuwait']],['QA','Qatar',['Asia/Qatar']],['IN','India',['Asia/Kolkata']],['BD','Bangladesh',['Asia/Dhaka']],['GB','United Kingdom',['Europe/London']],['FR','France',['Europe/Paris']],['DE','Germany',['Europe/Berlin']],['US','United States',['America/New_York','America/Chicago','America/Denver','America/Los_Angeles']],['CA','Canada',['America/Toronto','America/Vancouver']],['JP','Japan',['Asia/Tokyo']]];
const LOCATION_KINDS=[['physical_shop','Shop or office'],['warehouse','Storeroom or warehouse'],['private_inventory','Stock kept privately'],['mobile_service_area','Service area (we travel to customers)'],['virtual','Online only']];
function allTimezones(){try{return Intl.supportedValuesOf('timeZone');}catch{return COUNTRY_TZ.flatMap(c=>c[2]);}}
function buildLocationForm(){
 const f=$('location-form');f.replaceChildren();
 const row=(label,el,id)=>{const l=node('label',label);l.htmlFor=id;f.append(l,el);return el;};
 const kind=node('select');kind.id='location-kind';for(const [v,t] of LOCATION_KINDS){const o=node('option',L(t));o.value=v;kind.append(o);}row(L('What kind of place is this?'),kind,'location-kind');
 const name=node('input');name.id='private-label';name.name='place-name';name.type='text';name.maxLength=120;name.required=true;name.autocomplete='off';name.setAttribute('autocapitalize','words');name.setAttribute('autocorrect','off');name.spellcheck=false;name.setAttribute('data-lpignore','true');name.setAttribute('data-1p-ignore','true');
 name.placeholder=L('For example: Main shop, Back store');row(L('Name (only you see this)'),name,'private-label');
 const country=node('select');country.id='location-country';for(const [c,n] of COUNTRY_TZ){const o=node('option',n);o.value=c;country.append(o);}const other=node('option',L('Other country'));other.value='';country.append(other);row(L('Country'),country,'location-country');
 const tz=node('select');tz.id='location-timezone';row(L('Time zone'),tz,'location-timezone');
 const fill=()=>{const c=COUNTRY_TZ.find(x=>x[0]===country.value);const zones=c?c[2]:allTimezones();tz.replaceChildren();for(const z of zones){const o=node('option',z.replaceAll('_',' ').replace('/',' · '));o.value=z;tz.append(o);}};
 country.onchange=fill;fill();
 const b=node('button',L('Add location'));b.className='primary';f.append(b);
}
buildLocationForm();
$('location-form').onsubmit=e=>{e.preventDefault();run(async()=>{if(!selected)return;await api('/businesses/'+selected.id+'/pcom/locations','POST',{kind:$('location-kind').value,private_label:$('private-label').value,timezone:$('location-timezone').value});$('private-label').value='';await locations(selected,false);status(L('Location added.'));});};
$('sign-out').onclick=()=>run(async()=>{try{await api('/auth/logout','POST',{});}finally{clearWs();reset();status(TCDC_I18N.t('shell.signedOut'));}});
// Account recovery and email confirmation. The secret arrives in the URL fragment, is moved into memory and removed from the address bar immediately.
function linkSecret(name){const m=new RegExp('^#'+name+'=([A-Za-z0-9_-]{43})$').exec(location.hash);if(m)history.replaceState(null,'',location.pathname+location.search);return m?m[1]:null;}
function recoveryPanel(kind,secret){
 const p=node('section');p.className='panel';p.id='recovery';const h=node('h2',kind==='reset'?L('Choose a new password'):kind==='verify'?L('Confirm your email address'):L('Forgot password?'));h.tabIndex=-1;p.append(h);
 const f=node('form');p.append(f);
 const field=(label,type,auto)=>{const l=node('label',label),i=document.createElement('input');i.type=type;i.required=true;i.autocomplete=auto;l.append(i);f.append(l);return i;};
 const go=node('button',kind==='reset'?L('Set new password'):kind==='verify'?L('Confirm email address'):L('Send reset link'));go.className='primary';
 const back=node('button',L('Back to sign in'));back.type='button';back.onclick=()=>{$('recovery-slot').replaceChildren();$('access').hidden=false;$('email').focus();};
 let email=null,pw=null;
 if(kind==='request'){email=field(L('Email address'),'email','username');email.maxLength=254;}
 if(kind==='reset'){pw=field(L('New password (12–128 characters)'),'password','new-password');pw.minLength=12;pw.maxLength=128;}
 f.append(go,back);
 f.onsubmit=e=>{e.preventDefault();run(async()=>{
  if(kind==='request'){await api('/auth/recovery/request','POST',{email:email.value});email.value='';status(L('If an account exists for that address, a reset link was sent. Check your inbox.'));}
  else if(kind==='reset'){await api('/auth/recovery/reset','POST',{token:secret,new_password:pw.value});pw.value='';$('recovery-slot').replaceChildren();$('access').hidden=false;status(L('Password reset. Sign in with your new password.'));}
  else{await api('/auth/verify-email/confirm','POST',{token:secret});$('recovery-slot').replaceChildren();$('access').hidden=false;status(L('Email address confirmed. Continuing…'));setTimeout(async()=>{await resumeAfterReload();if(!token)status(L('Email address confirmed. Sign in to continue.'));},0);}
 });};
 $('access').hidden=true;$('recovery-slot').replaceChildren(p);h.focus();return p;
}
const lcl=$('login-code-label');const setLcl=()=>{lcl.textContent=L('Authenticator or recovery code');};setLcl();TCDC_I18N.onChange(setLcl);
const forgot=document.createElement('button');forgot.type='button';forgot.id='forgot-password';forgot.textContent=L('Forgot password?');forgot.onclick=()=>{if(!busy)recoveryPanel('request');};$('forgot-slot').append(forgot);TCDC_I18N.onChange(()=>{forgot.textContent=L('Forgot password?');});
function openEmailLink(){const r=linkSecret('recover'),v=r?null:linkSecret('verify');if(token||busy)return;if(r)recoveryPanel('reset',r);else if(v){const pnl=recoveryPanel('verify',v);pnl.querySelector('form').requestSubmit();}}
openEmailLink();if(typeof addEventListener==='function')addEventListener('hashchange',openEmailLink);
TCDC_I18N.mountSwitcher(document.getElementById('lang-slot'));
// UAT-04A: after a reload, ask the server whether the HttpOnly session cookie still maps to a live, unrevoked session. Nothing secret is stored by script.
async function resumeAfterReload(){
 if(token||location.hash)return;
 // A merchant with a live session must never see the sign-in form flash while the server confirms it: show a neutral note instead.
 // The form returns when there is no session, on any failure, or after 3 seconds (a late successful resume still applies).
 const form=$('access'),note=$('session-restoring');let timer=0,hidden=false;
 function release(){if(timer)clearTimeout(timer);note.hidden=true;if(hidden){hidden=false;if(!token)form.hidden=false;}}
 if(!form.hidden){hidden=true;form.hidden=true;note.hidden=false;if(typeof setTimeout==='function')timer=setTimeout(release,3000);}
 let mine=false;try{
  const r=await fetch('/api/v1/auth/session/resume',{method:'POST',headers:{'X-TCDC-Resume':'1'},cache:'no-store',credentials:'same-origin'});
  if(!r.ok){release();return;}const j=await r.json();if(!j.access_token||token||busy||$('password').value){release();return;}
  hidden=false;if(timer)clearTimeout(timer);note.hidden=true;
  token=j.access_token;mine=true;$('access').hidden=true;$('setup').hidden=true;
  await enterAccount(false);
 }catch{if(mine)reset();else release();}
}
resumeAfterReload();
status(TCDC_I18N.t('shell.localOnly'));
$('open-account').onclick=()=>run(async()=>{accountScreen();});
TCDC_I18N.onChange(()=>{$('pcom-page-title').textContent=TCDC_I18N.t(document.body.classList.contains('pcom-signed-in')?'shell.pageWorkspace':'shell.pageStart');if(token&&active&&document.body.classList.contains('pcom-signed-in')&&!$('simple-workspace').hidden)run(renderSimple);});
})();

