'use strict';
const $=id=>document.getElementById(id);let credential='',operator=false,revision=0,epoch=0;
async function namedLogin(email,password,code){const r=await fetch('/api/v1/institutional/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,code}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'invalid_credentials');return d.access_token;}
async function namedLogout(token){if(!token.startsWith('tcdc_inst_'))return;const r=await fetch('/api/v1/institutional/logout',{method:'POST',headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok&&r.status!==401)throw Error('Server sign-out could not be confirmed');}
async function namedStatus(token){const r=await fetch('/api/v1/institutional/session',{headers:{Authorization:'Bearer '+token},cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'platform_authentication_required');return d;}
function clear(){epoch++;credential='';operator=false;clearOwnerAdmin();$('credential').value='';$('named-login').reset();$('workspace').hidden=true;$('logout').hidden=true;$('authority-panel').hidden=true;for(const id of ['overview','businesses','incidents','audit','reviews','review-detail','review-counts','tc-counts','tc-health','tc-businesses','tc-reports','tc-cases','tc-case-detail','tc-anns'])$(id).textContent='';for(const id of ['controls','incident'])$(id).reset();}
async function api(path,body,method='POST'){const current=epoch;const response=await fetch('/api/v1/platform/'+path,{method:body===undefined?'GET':method,headers:{Authorization:'Bearer '+credential,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(current!==epoch)throw Error('Access cleared');const data=await response.json();if(!response.ok){if(response.status===401){clear();throw Error('platform_authentication_required');}throw Error(data.error||'Request failed');}return data;}
function element(tag,value,parent){const e=document.createElement(tag);e.textContent=value;parent.append(e);return e;}
function actionRow(parent,heading,options,current,callback){const row=element('div','',parent);element('h3',heading,row);if(!operator)return;const form=element('form','',row);const select=element('select','',form);select.setAttribute('aria-label','New state');for(const option of options){const o=element('option',option,select);o.value=option;o.selected=option===current;}const reason=element('input','',form);reason.required=true;reason.maxLength=120;reason.placeholder='Reason (no personal information)';reason.setAttribute('aria-label','Reason');const button=element('button','Apply',form);form.addEventListener('submit',e=>{e.preventDefault();button.disabled=true;run(async()=>{try{await callback(select.value,reason.value);await refresh();}finally{button.disabled=false;}});});}
async function reviewCommerce(r,button){
 const current=epoch;let p;try{p=await api('pcom/'+r.id);}catch(e){if(e.message==='not_found'){button.disabled=true;element('p','No commerce profile registered.',button.parentNode);return;}throw e;}
 if(current!==epoch)return;
 const panel=element('section','',button.parentNode);button.disabled=true;
 element('h3','Commerce review: '+r.name,panel);element('p','Synthetic local review only. Not proof of legal identity or production verification.',panel);
 element('p',Object.entries(p.classification).map(([k,v])=>k+': '+v).join(' · '),panel);
 const form=element('form','',panel),checks={};
 for(const [key,value] of Object.entries({...p.local_reviews,...p.local_capabilities})){const label=element('label','',form),input=element('input','',label);input.type='checkbox';input.checked=value;label.append(document.createTextNode(' '+key.replaceAll('_',' ')));checks[key]=input;}
 const reason=element('input','',form);reason.required=true;reason.maxLength=120;reason.setAttribute('aria-label','Review reason');reason.placeholder='Synthetic review reason';
 const save=element('button','Record local review',form);form.onsubmit=e=>{e.preventDefault();if(current!==epoch)return;if(!confirm('Record these local review decisions? This does not verify a real business.'))return;save.disabled=true;run(async()=>{try{await api('pcom/'+r.id,{...Object.fromEntries(Object.entries(checks).map(([k,v])=>[k,v.checked])),expected_revision:p.revision,reason:reason.value},'PUT');await refresh();}finally{save.disabled=false;}});};
}
async function refresh(){const current=epoch;const [o,c,b,i,a]=await Promise.all(['overview','controls','businesses','incidents','audit'].map(x=>api(x)));if(current!==epoch)return;operator=o.actor.role==='operator';await refreshOwnerAdmin(current);await reviewCentre(current);await trustPanel(current).catch(()=>{$('tc-counts').textContent='Platform overview needs a named administrator sign-in with two-step verification.'});revision=c.revision;$('overview').textContent=JSON.stringify(o,null,2);$('orders').checked=!!c.orders_paused;$('requests').checked=!!c.requests_paused;for(const id of ['controls','incident'])for(const x of $(id).elements)x.disabled=!operator;$('businesses').textContent='';for(const r of b.items){actionRow($('businesses'),`${r.name} | ${r.governance_state} | ${r.licence_status}`,['normal','review','paused'],r.governance_state,(state,reason)=>api('businesses/'+r.id,{state,reason,expected_revision:r.revision}));if(operator){const button=element('button','Review commerce participation — '+r.name,$('businesses'));button.type='button';button.onclick=()=>run(()=>reviewCommerce(r,button));}}$('incidents').textContent='';for(const r of i.items){if(r.state==='open')actionRow($('incidents'),`${r.title} | ${r.severity} | open`,['resolved'],'resolved',(_,reason)=>api('incidents/'+r.id,{reason,expected_revision:r.revision}));else element('p',`${r.title} | ${r.severity} | resolved`,$('incidents'));}$('audit').textContent='';for(const r of a.items)element('p',`${r.seq} · ${r.action} · ${r.target} · ${r.actor} · ${r.reason}`,$('audit'));$('workspace').hidden=false;$('logout').hidden=false;}
async function run(fn){try{await fn();if(!$('authority-panel').hidden)return;$('status').textContent='Updated';}catch(e){$('status').textContent=friendly(e);}}
$('login').addEventListener('submit',e=>{e.preventDefault();const key=$('credential').value;clear();credential=key;run(refresh);});$('named-login').addEventListener('submit',e=>{e.preventDefault();const email=$('institutional-email').value,password=$('institutional-password').value,code=$('institutional-code').value;clear();const current=epoch;run(async()=>{const token=await namedLogin(email,password,code);if(current!==epoch){await namedLogout(token);return;}credential=token;try{const info=await namedStatus(token);if(current!==epoch)return;if(!info.platform_authority){if(info.role==='operator'){$('authority-panel').hidden=false;$('logout').hidden=false;$('status').textContent='Signed in. One step left: turn on named authority.';return;}throw Error('authority_not_enabled');}if(!info.permissions.includes('overview.read'))throw Error('role_governance_only');await refresh();}catch(err){if(current===epoch)clear();await namedLogout(token);throw err;}});});
$('logout').addEventListener('click',()=>{const token=credential;clear();const current=epoch;(async()=>{try{await namedLogout(token);if(current===epoch)$('status').textContent=token.startsWith('tcdc_inst_')?'Signed out':'Local access cleared; legacy key must be revoked by operator';}catch(e){if(current===epoch)$('status').textContent=friendly(e);}})();});$('refresh').addEventListener('click',()=>run(refresh));$('controls').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('controls',{orders_paused:$('orders').checked,requests_paused:$('requests').checked,expected_revision:revision,reason:$('controlreason').value});$('controlreason').value='';await refresh();});});$('incident').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('incidents',{title:$('title').value,severity:$('severity').value,reason:$('incidentreason').value});$('incident').reset();await refresh();});});
const KIND={first_business:'First business publication',first_menu:'First menu publication',category_change:'Business category change'};
const STATE={pending:'Pending',approved:'Approved',corrections:'Corrections requested',rejected:'Rejected'};
function snapshotSummary(parent,d){
 const s=d.snapshot;element('p','Business: '+(s.business_name||d.business_name),parent);
 if(d.kind==='first_business')element('p','Declared category: '+s.activity,parent);
 if(d.kind==='category_change'){element('p','Requested change: '+s.from_activity+' to '+s.to_activity,parent);element('p','Active items today: '+JSON.stringify(s.active_entries||{})+'. Items that no longer fit are archived, never deleted.',parent);}
 if(d.kind==='first_menu'){const ul=element('ul','',parent);for(const e of s.menu.entries){const pr=e.details&&e.details.price?e.details.price.currency+' '+e.details.price.amount_minor+' (minor units)':'No price';element('li',e.name+' · '+e.kind+' · '+pr,ul);}element('p',s.menu.entries.length+' item(s) in the immutable menu snapshot.',parent);}
 element('p','Snapshot SHA-256: '+d.snapshot_sha256,parent);
}
async function openReview(id){
 const current=epoch,d=await api('publication-reviews/'+id);if(current!==epoch)return;
 const box=$('review-detail');box.textContent='';element('h3',(KIND[d.kind]||d.kind)+' — '+d.business_name,box);element('p','Status: '+(STATE[d.status]||d.status)+' · revision '+d.revision,box);
 snapshotSummary(box,d);
 const h=element('ul','',box);for(const e of d.events)element('li',new Date(e.created_at*1000).toISOString().slice(0,16).replace('T',' ')+' UTC · '+e.action+' · '+e.actor_kind+(e.reason?' · '+e.reason:''),h);
 if(operator&&d.status==='pending'){
  const f=element('form','',box),reason=element('input','',f);reason.required=true;reason.maxLength=120;reason.placeholder='Decision reason (no personal information)';reason.setAttribute('aria-label','Decision reason');
  for(const [decision,label] of [['approve','Approve'],['corrections','Return for corrections'],['reject','Reject']]){const b=element('button',label,f);b.type='button';if(decision==='approve')b.className='primary';b.onclick=()=>{if(!reason.reportValidity())return;if(!confirm(label+' this '+(KIND[d.kind]||'').toLowerCase()+'?'))return;b.disabled=true;run(async()=>{try{await api('publication-reviews/'+id,{decision,expected_revision:d.revision,reason:reason.value});box.textContent='';await refresh();}finally{b.disabled=false;}});};}
 }
 box.focus();
}
async function reviewCentre(current){
 let d;try{d=await api('publication-reviews');}catch(e){if(current!==epoch)return;$('review-counts').textContent=e.message==='platform_forbidden'?'Operator access is required to review publications.':'Review centre unavailable: '+e.message;return;}
 if(current!==epoch)return;
 $('review-counts').textContent='Pending '+d.counts.pending+' · Approved '+d.counts.approved+' · Corrections '+d.counts.corrections;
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
 stale_revision:'This was changed by someone else. Refresh and try again.',review_stale:'This review changed. Refresh and try again.',governance_stale:'This was changed by someone else. Refresh and try again.',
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
function btn(parent,label,fn){const b=element('button',label,parent);b.type='button';b.onclick=()=>run(async()=>{await fn();await trustPanel(epoch)});return b;}
async function trustPanel(current){
 const [o,biz,rep,dis,ann]=await Promise.all(['trust-overview','trust-businesses','reports','disputes','announcements'].map(x=>api(x)));if(current!==epoch)return;
 const c=o.counts,tiles=$('tc-counts');tiles.textContent='';
 for(const [k,l] of [['businesses','Businesses'],['published','Published'],['pending_reviews','Pending approvals'],['suspended','Suspended'],['verified','Verified'],['open_reports','Open reports'],['unresolved_disputes','Unresolved cases'],['escalated_disputes','Escalated cases'],['open_incidents','Open incidents']]){const d=element('div','',tiles);d.className='tc-tile';element('strong',String(c[k]),d);element('span',' '+l,d);}
 const h=$('tc-health');h.textContent='';for(const x of o.health){const li=element('li','',h);li.className='r02-row no-chev';li.dataset.status=x.status;const ic=element('span','',li);ic.className='r02-ico';ic.setAttribute('aria-hidden','true');const tx=element('span','',li);tx.className='r02-txt';element('b',x.label,tx);element('small',x.status.replaceAll('_',' ')+' — '+x.evidence,tx);const st=element('span',['ok','operational','responding','current','clear','open'].includes(x.status)?'\u2713':x.status==='not_measured'?'?':'!',li);st.className='r02-state';}
 const bx=$('tc-businesses');bx.textContent='';
 for(const b of biz.items){const row=element('div','',bx);element('strong',b.name,row);element('span',' · '+(b.live?'Published':'Not published')+' · '+b.governance_state+' · '+b.verification.replaceAll('_',' ')+' · '+b.open_reports+' reports · '+b.open_cases+' cases ',row);
  if(operator)btn(row,b.verification==='verified'?'Revoke badge':'Verify business',()=>{const reason=prompt('Reason (max 200 characters). Verification never changes publication.');return reason?api('verification/'+b.id,{status:b.verification==='verified'?'revoked':'verified',expected_revision:b.verification_revision,reason}):undefined;});}
 const rp=$('tc-reports');rp.textContent='';if(!rep.items.length)element('p','No reports.',rp);
 for(const r of rep.items){const row=element('div','',rp);element('strong',r.business_name,row);element('span',' · '+r.target+' · '+r.reason+' · '+r.status,row);if(r.detail)element('p',r.detail,row);
  if(operator&&r.status==='open'){for(const d of ['actioned','dismissed'])btn(row,d==='actioned'?'Mark actioned':'Dismiss',async()=>{const reason=prompt('Reason');if(reason)await api('reports/'+r.id,{decision:d,expected_revision:r.revision,reason})});}}
 const cs=$('tc-cases');cs.textContent='';if(!dis.items.length)element('p','No cases.',cs);
 for(const d of dis.items){const row=element('div','',cs);element('strong',d.business_name,row);element('span',' · '+d.kind+' · '+d.reason.replaceAll('_',' ')+' · '+d.status.replaceAll('_',' '),row);btn(row,'Open case',()=>caseDetail(d.id));}
 $('tc-ann').hidden=!operator;const an=$('tc-anns');an.textContent='';
 for(const a of ann.items){const row=element('div','',an);element('strong',a.title,row);element('span',' · '+a.audience+' · '+a.status,row);element('p',a.body,row);
  if(operator&&a.status==='draft')btn(row,'Publish',()=>api('announcements/'+a.id,{action:'publish',expected_revision:a.revision}));
  if(operator&&a.status==='published')btn(row,'Withdraw',()=>api('announcements/'+a.id,{action:'withdraw',expected_revision:a.revision}));}
}
async function caseDetail(id){const d=await api('disputes/'+id),box=$('tc-case-detail');box.textContent='';element('h4','Case: '+d.business_name+' — '+d.status.replaceAll('_',' '),box);
 const ol=element('ol','',box);for(const e of d.events)element('li',e.actor+': '+e.body,ol);element('p',d.notice,box);
 if(operator&&['open','merchant_responded','escalated'].includes(d.status)){const f=element('form','',box),t=element('textarea','',f);t.required=true;t.maxLength=1000;t.setAttribute('aria-label','Outcome note');const s=element('button','Record outcome and resolve',f);f.onsubmit=e=>{e.preventDefault();run(async()=>{await api('disputes/'+id,{action:'resolve',body:t.value,expected_revision:d.revision});box.textContent='';await trustPanel(epoch)})};}
 box.focus();}
$('an-prev').addEventListener('click',()=>{const a=$('an-aud'),pv=$('an-preview');$('an-pv-t').textContent=$('an-title').value||'(no title)';$('an-pv-a').textContent='Audience: '+a.options[a.selectedIndex].text;$('an-pv-b').textContent=$('an-body').value;pv.hidden=false;});
$('tc-ann').addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('announcements',{audience:$('an-aud').value,title:$('an-title').value,body:$('an-body').value});e.target.reset();await trustPanel(epoch)})});

// Founding-owner-only admin management. All checks are repeated in the Worker.
// Never persist a password, OTP or newly issued code in browser storage.
let ownerRoles={},ownerBusy=false,ownerExpiry=null,ownerSecretExpiry=null;
const ownerRoleLabels={operator:'Platform operator (no owner provisioning)',auditor:'Auditor (read only)',incident_responder:'Incident responder',privacy_reviewer:'Privacy reviewer',audit_reviewer:'Audit reviewer'};
function clearOwnerSecret(){clearTimeout(ownerSecretExpiry);ownerSecretExpiry=null;$('owner-secret-value').textContent='';$('owner-secret-instructions').textContent='';$('owner-secret').hidden=true;}
function clearOwnerAdmin(){clearTimeout(ownerExpiry);ownerExpiry=null;ownerRoles={};ownerBusy=false;$('owner-administration').hidden=true;$('owner-admin-list').textContent='';$('owner-admin-status').textContent='';$('owner-step-up').reset();$('owner-invite').reset();$('owner-invite-role').textContent='';$('owner-role-description').textContent='';clearOwnerSecret();}
async function ownerApi(change){const current=epoch;const r=await fetch('/api/v1/institutional/owner/administrators'+(change?'/change':''),{method:change?'POST':'GET',headers:{Authorization:'Bearer '+credential,...(change?{'Content-Type':'application/json'}:{})},...(change?{body:JSON.stringify(change)}:{}),cache:'no-store'});const d=await r.json();if(current!==epoch)throw Error('Access cleared');if(!r.ok)throw Error(d.error||'request_failed');return d;}
function ownerRolesSelect(select,value){select.textContent='';for(const k of Object.keys(ownerRoles)){const o=element('option',ownerRoleLabels[k]||k,select);o.value=k;o.selected=k===value;}if(!value)select.value='audit_reviewer';}
function showOwnerRole(){const k=$('owner-invite-role').value;$('owner-role-description').textContent=(ownerRoles[k]||[]).join(', ');}
function adminButton(parent,label,action,d){const b=element('button',label,parent);b.type='button';b.onclick=()=>ownerChange(action,d());return b;}
async function refreshOwnerAdmin(current){clearOwnerSecret();$('owner-step-up').reset();if(!operator||!credential.startsWith('tcdc_inst_')){clearOwnerAdmin();return;}let d;try{d=await ownerApi();}catch(err){if(current!==epoch)return;clearOwnerAdmin();if(!['platform_forbidden','not_found'].includes(err.message))$('status').textContent=friendly(err);return;}if(current!==epoch)return;
 clearTimeout(ownerExpiry);ownerExpiry=setTimeout(()=>{if(current===epoch)clearOwnerAdmin();},Math.max(0,(d.session_expires_at-Date.now()/1000)*1000));
 ownerRoles=d.roles;const selected=$('owner-invite-role').value;ownerRolesSelect($('owner-invite-role'),selected||'audit_reviewer');showOwnerRole();const list=$('owner-admin-list');list.textContent='';
 for(const a of d.items){const row=element('section','',list);element('h4',a.label+(a.founding_owner?' — Founding owner':''),row);element('p',a.email+' · '+(ownerRoleLabels[a.role]||a.role),row);
 const state=a.state==='disabled'?'Revoked':a.state==='pending_enrollment'?'Awaiting activation':a.factor_state==='confirmed'?'MFA confirmed':'Awaiting authenticator';element('p',state+' · Active sessions: '+a.live_sessions,row);
 if(a.founding_owner||a.state==='disabled')continue;const target=()=>({account_id:a.id,expected_revision:a.revision});
 if(a.state==='pending_enrollment')adminButton(row,'Replace activation code','reissue',target);
 if(a.state==='pending_mfa'&&a.factor_state!=='confirmed'){const btn=adminButton(row,'Authorize authenticator','authorize',target);if(a.setup_expires_at&&a.setup_expires_at>Date.now()/1000){btn.disabled=true;element('p','A setup authorization is still valid. Retry after it expires.',row);}}
 const select=element('select','',row);select.setAttribute('aria-label','New role for '+a.label);ownerRolesSelect(select,a.role);
 const change=adminButton(row,'Change role','role',()=>({...target(),role:select.value}));change.disabled=true;select.addEventListener('change',()=>{change.disabled=select.value===a.role;});adminButton(row,'Revoke access permanently','revoke',target);
 }
 $('owner-administration').hidden=false;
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
