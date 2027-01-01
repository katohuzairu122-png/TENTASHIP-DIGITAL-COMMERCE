// TCDC-PROMO-P3: promotion media upload and serving. Real Worker route table, D1 and R2 (Miniflare); synthetic bytes only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHash,createHmac,randomBytes,scryptSync} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
import {Miniflare} from 'miniflare';
import {makeFixture} from './attendance-fixture.mjs';
import {loginInstitutional,activateNamedAuthority} from './institutional-mfa-d1.mjs';
import {bindMediaStore} from './r2-media-d1.mjs';
import {inspectMp4} from './promotion-media-d1.mjs';
const hex=n=>n.toString(16).padStart(32,'0'),sha=b=>createHash('sha256').update(b).digest('hex');
function totp(seed,n){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(n));const m=createHmac('sha1',seed).update(b).digest();return String((m.readUInt32BE(m[19]&15)&0x7fffffff)%1000000).padStart(6,'0');}
const crcT=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc=b=>{let c=0xffffffff;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
const chunk=(t,d)=>{const o=Buffer.alloc(d.length+12);o.writeUInt32BE(d.length,0);o.write(t,4);d.copy(o,8);o.writeUInt32BE(crc(o.subarray(4,o.length-4)),o.length-4);return o;};
function png(w=32,h=18,extra=false){const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  const raw=Buffer.alloc((w*3+1)*h);for(let y=0;y<h;y++){raw[y*(w*3+1)]=0;for(let x=0;x<w;x++)raw[y*(w*3+1)+1+x*3]=x*7&255;}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),...(extra?[chunk('tEXt',Buffer.from('Comment\0secret-metadata'))]:[]),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);}
// Minimal structurally valid MP4 (no decodable frames): ftyp, moov(mvhd, one avc1 video trak, optional mp4a trak), mdat.
const box=(t,...c)=>{const d=Buffer.concat(c.map(x=>Buffer.isBuffer(x)?x:Buffer.from(x))),o=Buffer.alloc(8+d.length);o.writeUInt32BE(o.length,0);o.write(t,4,'latin1');d.copy(o,8);return o;};
const u=(...n)=>{const b=Buffer.alloc(n.length*4);n.forEach((v,i)=>b.writeUInt32BE(v>>>0,i*4));return b;};
function trak(kind,entry,w=0,h=0,selfContained=true){
  const tkhd=Buffer.alloc(84);tkhd.writeUInt32BE(w<<16,76);tkhd.writeUInt32BE(h<<16,80);
  const hdlr=Buffer.concat([u(0,0),Buffer.from(kind),Buffer.alloc(12)]);
  const url=box('url ',Buffer.from([0,0,0,selfContained?1:0]));
  const stsd=box('stsd',u(0,1),box(entry,Buffer.alloc(8)));
  return box('trak',box('tkhd',tkhd),box('mdia',box('hdlr',hdlr),box('minf',box('dinf',box('dref',u(0,1),url)),box('stbl',stsd))));
}
function mp4({ms=5000,video=trak('vide','avc1',640,360),audio=null,extraTop=[],brand='isom'}={}){
  const mvhd=Buffer.concat([u(0,0,0,1000,ms),Buffer.alloc(80)]);
  return Buffer.concat([box('ftyp',brand,u(0)),box('moov',box('mvhd',mvhd),...(video?[video]:[]),...(audio?[audio]:[])),...extraTop,box('mdat',Buffer.alloc(64,7))]);
}
async function world(t,name){
  const key=randomBytes(32),r2=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',r2Buckets:{M:name+'-r2'}});t.after(()=>r2.dispose());
  const bucket=await r2.getR2Bucket('M'),f=await makeFixture(t,name,{custody:key});bindMediaStore(f.db,{bucket,namespace:'7'.repeat(32),mode:'r2'});
  const call=f.call,J=async r=>({status:r.status,body:await r.json().catch(()=>null)});
  const ok=async(p,m,d,tk,s=200)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));return r.body;};
  const bad=async(p,m,d,tk,s,code)=>{const r=await J(await call(p,m,d,tk));assert.equal(r.status,s,m+' '+p+' '+JSON.stringify(r.body));if(code)assert.equal(r.body.error,code);return r.body;};
  const ts=Math.floor(Date.now()/1000),password='synthetic-operator-pass',salt=randomBytes(16),ph=salt.toString('hex')+':'+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString('hex');
  const account=async(role,n,signIn=true)=>{const seed=randomBytes(20),id=hex(n),email=role+n+'@example.invalid',nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('TCDC:institutional:totp:v1:'+id));
    const sealed=Buffer.concat([Buffer.from([1]),nonce,c.update(seed),c.final(),c.getAuthTag()]);
    await f.db.batch([f.db.prepare("INSERT INTO institutional_accounts VALUES (?,?,?,?,'pending_mfa',?,NULL,NULL,1,?)").bind(id,email,role,role,ph,ts),f.db.prepare("INSERT INTO institutional_mfa_factors VALUES (?,'confirmed',?,NULL,NULL,?,0)").bind(id,Array.from(sealed),ts)]);
    return {id,email,password,seed,token:signIn?(await loginInstitutional(f.db,key,email,password,totp(seed,Math.floor(Date.now()/30000)),'fixture')).access_token:null};};
  const op=await account('operator',9001),aud=await account('auditor',9002);await activateNamedAuthority(f.db,key,op.token);
  const up=(kind,bytes,alt='Synthetic media')=>({kind,alt,base64:Buffer.from(bytes).toString('base64')});
  const ranged=(p,range)=>f.app(new Request('http://127.0.0.1'+p,{headers:{Range:range}}));
  return {f,ok,bad,op,aud,bucket,up,ranged,call,account};
}
const U='/api/v1/platform/promotion-media',P='/api/v1/platform/promotions';

test('MP4 inspector accepts a bounded self-contained file and refuses everything else',()=>{
  const g=inspectMp4(new Uint8Array(mp4()));assert.deepEqual(g,{width:640,height:360,duration_ms:5000});
  assert.equal(inspectMp4(new Uint8Array(mp4({audio:trak('soun','mp4a')}))).duration_ms,5000);
  const no=b=>assert.throws(()=>inspectMp4(new Uint8Array(b)),/invalid_promotion_media/);
  no(mp4({ms:30001}));no(mp4({ms:0}));no(mp4({video:null}));no(mp4({brand:'xxxx'}));
  no(mp4({video:trak('vide','hvc1',640,360)}));no(mp4({video:trak('vide','avc1',0,0)}));no(mp4({video:trak('vide','avc1',5000,100)}));
  no(mp4({video:trak('vide','avc1',640,360,false)}));                                   // media outside the file
  no(mp4({audio:trak('text','tx3g')}));no(mp4({audio:trak('soun','alac')}));
  no(mp4({extraTop:[box('moof',Buffer.alloc(8))]}));no(mp4({extraTop:[box('moov',Buffer.alloc(8))]}));
  no(Buffer.alloc(100));no(Buffer.concat([mp4(),Buffer.alloc(3)]));no(mp4().subarray(0,40));
  no(Buffer.concat([box('ftyp','isom',u(0)),box('mdat',Buffer.alloc(8))]));              // no moov
  no(Buffer.alloc(2097153,1));                                                            // size limit
});

test('only a named-MFA operator may upload or preview; refused callers leave no object and no row',async t=>{
  const w=await world(t,'pm-auth'),body=w.up('image',png());
  for(const tk of [undefined,w.aud.token]){await w.bad(U,'POST',body,tk,tk?403:401);await w.bad(U,'GET',undefined,tk,tk?403:401);}
  assert.equal((await w.bucket.list()).objects.length,0);
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotion_media').first('n'),0);
  const m=await w.ok(U,'POST',body,w.op.token,201);
  assert.equal((await w.call('/api/v1/platform/promotion-media/'+m.id,'GET',undefined,w.aud.token)).status,403);
  assert.equal((await w.call('/api/v1/platform/promotion-media/'+m.id,'GET')).status,401);
});

test('images are re-encoded: metadata dropped, stored privately in R2, response carries no storage internals, identical bytes are reused',async t=>{
  const w=await world(t,'pm-image'),src=png(40,20,true);
  assert.ok(src.includes(Buffer.from('secret-metadata')));
  const m=await w.ok(U,'POST',w.up('image',src,'A welcome banner'),w.op.token,201);
  assert.equal(m.kind,'image');assert.equal(m.content_type,'image/png');assert.equal(m.width,40);assert.equal(m.height,20);assert.equal(m.reused,false);
  assert.ok(!/r2_key|sha256/.test(JSON.stringify(m)));
  const row=await w.f.db.prepare('SELECT * FROM promotion_media WHERE id=?').bind(m.id).first();
  const obj=Buffer.from(await (await w.bucket.get(row.r2_key)).arrayBuffer());
  assert.equal(sha(obj),row.sha256);assert.equal(obj.length,row.size_bytes);assert.ok(!obj.includes(Buffer.from('secret-metadata')),'ancillary metadata removed');assert.notDeepEqual(obj,src);
  const again=await w.ok(U,'POST',w.up('image',src,'Different alt'),w.op.token,201);
  assert.equal(again.id,m.id);assert.equal(again.reused,true);assert.equal(again.alt_text,'A welcome banner');
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotion_media').first('n'),1);assert.equal((await w.bucket.list()).objects.length,1);
  const list=await w.ok(U,'GET',undefined,w.op.token);assert.equal(list.media.length,1);assert.equal(list.media[0].in_use,0);
  const ev=await w.f.db.prepare("SELECT actor,target FROM platform_events WHERE action='promotion.media.upload'").all();assert.equal(ev.results.length,1);assert.equal(ev.results[0].actor,'institutional:'+w.op.id);
});

test('upload validation: bad images, oversized or malformed video, bad alt and shape, nothing stored',async t=>{
  const w=await world(t,'pm-validate'),{bad,up}=w,T=w.op.token;
  await bad(U,'POST',up('image',Buffer.from('not a png at all, just text bytes here....................')),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('image',png(1700,10)),T,400,'invalid_promotion_media');                       // beyond the 1600 px side limit
  await bad(U,'POST',up('video',png()),T,400,'invalid_promotion_media');                              // wrong container for kind
  await bad(U,'POST',up('image',mp4()),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('video',mp4({ms:31000})),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('video',Buffer.alloc(2097153,1)),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('audio',png()),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('image',png(),''),T,400,'invalid_promotion_media');
  await bad(U,'POST',up('image',png(),'x'.repeat(201)),T,400,'invalid_promotion_media');
  await bad(U,'POST',{kind:'image',alt:'ok',base64:'@@@@'},T,400,'invalid_promotion_media');
  await bad(U,'POST',{...up('image',png()),extra:1},T,400);
  assert.equal((await w.bucket.list()).objects.length,0);assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotion_media').first('n'),0);
});

test('serving: public only while a published promotion uses the object; operator preview always; range, headers and no stale bytes',async t=>{
  const w=await world(t,'pm-serve'),T=w.op.token;
  const img=await w.ok(U,'POST',w.up('image',png()),T,201),vid=await w.ok(U,'POST',w.up('video',mp4({audio:trak('soun','mp4a')}),'A short film'),T,201);
  assert.equal(vid.duration_ms,5000);assert.equal(vid.width,640);
  const pub=id=>w.call('/promo-media/'+id,'GET'),prev=id=>w.call('/api/v1/platform/promotion-media/'+id,'GET',undefined,T);
  assert.equal((await pub(img.id)).status,404);                                                       // unused: not public
  const promo=await w.ok(P,'POST',{title:'Hello',body:'',button_label:'Go',target_path:'/discover',media_id:vid.id,poster_id:img.id,position:1,reason:'Draft'},T,201);
  assert.equal((await pub(img.id)).status,404);assert.equal((await pub(vid.id)).status,404);          // draft: still not public
  const p=await prev(vid.id);assert.equal(p.status,200);assert.equal(p.headers.get('content-type'),'video/mp4');assert.equal(p.headers.get('cache-control'),'no-store');
  await w.ok(P+'/'+promo.id+'/publish','POST',{expected_revision:1,reason:'Live'},T);
  const r=await pub(vid.id);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'video/mp4');
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.match(r.headers.get('content-security-policy'),/sandbox/);
  assert.equal(r.headers.get('cross-origin-resource-policy'),'same-origin');assert.equal(r.headers.get('accept-ranges'),'bytes');assert.match(r.headers.get('cache-control'),/max-age=60/);
  const full=Buffer.from(await r.arrayBuffer());assert.equal(full.length,vid.size_bytes);
  const part=await w.ranged('/promo-media/'+vid.id,'bytes=0-9');
  assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 0-9/'+full.length);assert.deepEqual(Buffer.from(await part.arrayBuffer()),full.subarray(0,10));
  assert.equal((await w.ranged('/promo-media/'+vid.id,'bytes=999999-')).status,416);
  assert.equal((await pub(img.id)).headers.get('content-type'),'image/png');                          // the poster is public too
  assert.equal((await w.call('/promo-media/'+vid.id,'POST',{})).status,405);
  await w.ok(P+'/'+promo.id+'/withdraw','POST',{expected_revision:2,reason:'Pause'},T);
  assert.equal((await pub(vid.id)).status,404);assert.equal((await pub(img.id)).status,404);          // withdrawn: gone at once
  assert.equal((await w.call('/promo-media/'+hex(404),'GET')).status,404);
  assert.ok(!(await w.call('/promo-media/'+vid.id,'GET')).headers.get('set-cookie'));
});

test('integrity: an altered or missing R2 object is never served; the 60-object limit is a clean 409',async t=>{
  const w=await world(t,'pm-integrity'),T=w.op.token,img=await w.ok(U,'POST',w.up('image',png()),T,201);
  const row=await w.f.db.prepare('SELECT r2_key FROM promotion_media WHERE id=?').bind(img.id).first();
  await w.bucket.put(row.r2_key,new Uint8Array([1,2,3]));
  await w.bad('/api/v1/platform/promotion-media/'+img.id,'GET',undefined,T,503,'media_unavailable');
  await w.bucket.delete(row.r2_key);
  await w.bad('/api/v1/platform/promotion-media/'+img.id,'GET',undefined,T,503,'media_unavailable');
  const ins=i=>w.f.db.prepare('INSERT INTO promotion_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(hex(0x6000+i),'image','image/png',100,sha('d'+i),sha('k'+i),10,10,null,'x',w.op.id,1).run();
  for(let i=0;i<59;i++)await ins(i);                                                                 // 1 uploaded + 59 = 60
  await w.bad(U,'POST',w.up('image',png(33,19)),T,409,'promotion_media_limit');
  assert.equal(await w.f.db.prepare('SELECT COUNT(*) n FROM promotion_media').first('n'),60);
  assert.equal((await w.bucket.list()).objects.length,0,'a refused upload writes no object');
});

test('P4 public listing shows published, ordered metadata only and removes withdrawn and archived promotions',async t=>{
  const w=await world(t,'pm-public-list'),T=w.op.token,L='/api/v1/public/promotions';
  const read=async()=>{const r=await w.call(L,'GET');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('set-cookie'),null);return (await r.json()).promotions;};
  const m=await w.ok(U,'POST',w.up('image',png()),T,201);
  const vid=await w.ok(U,'POST',w.up('video',mp4()),T,201);
  const create=(title,position,media_id=m.id,poster_id=null)=>w.ok(P,'POST',{title,body:'Welcome',button_label:'Explore',target_path:'/discover',media_id,poster_id,position,reason:'Synthetic P4'},T,201);
  const a=await create('Second',2),b=await create('First',1,vid.id,m.id),draft=await create('Draft',3);
  assert.deepEqual(await read(),[]);
  await w.ok(P+'/'+a.id+'/publish','POST',{expected_revision:a.revision,reason:'Publish'},T);
  await w.ok(P+'/'+b.id+'/publish','POST',{expected_revision:b.revision,reason:'Publish'},T);
  const live=await read();assert.deepEqual(live.map(x=>x.title),['First','Second']);
  assert.deepEqual(Object.keys(live[0]).sort(),['id','title','body','button_label','target_path','kind','media_url','poster_url','alt_text','width','height'].sort());
  assert.equal(live[0].media_url,'/promo-media/'+vid.id);assert.equal(live[0].poster_url,'/promo-media/'+m.id);
  await w.bad(L,'POST',{},undefined,405,'method_not_allowed');
  await w.bad(L+'?state=draft','GET',undefined,undefined,400,'invalid_request');
  await w.bad(P+'/'+draft.id+'/publish','POST',{expected_revision:1,reason:'Denied'},w.aud.token,403,'platform_forbidden');
  await w.ok(P+'/'+b.id+'/withdraw','POST',{expected_revision:2,reason:'Withdraw'},T);
  assert.deepEqual((await read()).map(x=>x.id),[a.id]);
  assert.equal((await w.call('/promo-media/'+vid.id,'GET')).status,404);
  await w.ok(P+'/'+a.id+'/archive','POST',{expected_revision:2,reason:'Archive'},T);
  assert.deepEqual(await read(),[]);
  assert.equal((await w.call('/promo-media/'+m.id,'GET')).status,404);
});

test('P4 named operator uploads, previews, publishes and withdraws through the real mobile browser (image and video fallback)',{skip:process.env.TCDC_D1_BROWSER!=='1'},async t=>{
  const w=await world(t,'pm-p4-browser'),account=await w.account('operator',9007,false);
  // The disposable migration runner verifies/applies all SQL, but does not write the hosting ledger. The real admin overview reads it.
  await w.f.db.prepare('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY,sha256 TEXT NOT NULL)').run();
  const applied=JSON.parse(execFileSync('python',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
  await w.f.db.batch(applied.map(m=>w.f.db.prepare('INSERT OR IGNORE INTO schema_migrations(version,sha256) VALUES (?,?)').bind(m.name,m.digest)));
  const server=createServer(async(req,res)=>{try{
    const r=await w.f.app(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})}));
    res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
  }catch{res.writeHead(503);res.end();}});
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
  const base='http://127.0.0.1:'+server.address().port;
  const {chromium}=require('playwright'),browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});t.after(()=>browser.close());
  const admin=await browser.newPage({viewport:{width:393,height:852}}),customer=await browser.newPage({viewport:{width:390,height:844}});
  admin.setDefaultTimeout(15000);customer.setDefaultTimeout(15000);
  // Poll from the test runner: in-page waitForFunction may use eval under the strict CSP.
  const until=async(fn)=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}assert.fail('Rendered media did not become ready');};
  admin.on('dialog',d=>d.accept());
  const go=async(target)=>{if(await admin.locator('#admin-menu').isVisible())await admin.click('#admin-menu');await admin.click('#admin-nav a[data-admin-target='+target+']');};
  await admin.goto(base+'/platform/promotions',{waitUntil:'domcontentloaded'});
  assert.equal(await admin.locator('#promotion-panel').isVisible(),false);
  await admin.fill('#institutional-email',account.email);await admin.fill('#institutional-password',account.password);
  await admin.fill('#institutional-code',totp(account.seed,Math.floor(Date.now()/30000)));
  await admin.locator('#named-login button').click();await admin.waitForSelector('#promo-count:has-text("0 / 5")');
  await go('media-library');
  await customer.goto(base+'/discover',{waitUntil:'domcontentloaded'});
  assert.equal(await customer.locator('#featured').isVisible(),false);
  const photo=Buffer.from(await admin.evaluate(async()=>{const c=document.createElement('canvas');c.width=2400;c.height=1800;const x=c.getContext('2d'),d=x.createImageData(c.width,c.height);let n=1;for(let i=0;i<d.data.length;i+=4){n=(n*48271)%2147483647;d.data[i]=n&255;d.data[i+1]=(n>>8)&255;d.data[i+2]=(n>>16)&255;d.data[i+3]=255;}x.putImageData(d,0,0);return c.toDataURL('image/jpeg',0.95).split(',')[1];}),'base64');
  assert.ok(photo.length>524288);
  await admin.locator('#promo-file').setInputFiles({name:'phone.jpg',mimeType:'image/jpeg',buffer:photo});
  await admin.fill('#promo-alt','Synthetic welcome banner');await admin.locator('#promo-upload button').click();
  await admin.waitForSelector('#media-status:has-text("Media uploaded")');
  await admin.locator('#media-list article').filter({hasText:'Synthetic welcome banner'}).getByRole('button',{name:'Use in a new promotion'}).click();
  await admin.fill('#promo-title-input','P4 browser test');await admin.fill('#promo-body','Welcome to our catalogue');await admin.fill('#promo-reason','Local synthetic test');
  await admin.click('#promo-preview-button');await admin.waitForSelector('#promo-preview img');
  await until(()=>admin.locator('#promo-preview img').evaluate(m=>m.naturalWidth>0));
  await admin.click('#promo-save');await admin.waitForSelector('#promo-status:has-text("Draft saved")');
  assert.equal(await customer.locator('#featured').isVisible(),false);
  const row=admin.locator('#promo-list article').filter({hasText:'P4 browser test'});
  await row.locator('input').fill('Publish test');await row.getByRole('button',{name:'Publish',exact:true}).click();
  await admin.waitForSelector('#promo-status:has-text("Published on Discover")');
  await customer.reload({waitUntil:'domcontentloaded'});await customer.waitForSelector('#featured h3:has-text("P4 browser test")');
  await until(()=>customer.locator('#featured img').evaluate(m=>m.naturalWidth>0));
  assert.equal(await customer.locator('#featured a').getAttribute('href'),'/discover');
  await row.locator('input').fill('Withdraw test');await row.getByRole('button',{name:'Withdraw',exact:true}).click();
  await admin.waitForSelector('#promo-status:has-text("Withdrawn from Discover")');
  const ready=customer.waitForResponse(r=>r.url().endsWith('/api/v1/public/promotions'));
  await customer.reload({waitUntil:'domcontentloaded'});assert.deepEqual((await (await ready).json()).promotions,[]);
  await customer.waitForSelector('#featured',{state:'hidden'});
  assert.equal(await customer.locator('#featured').isVisible(),false);
  assert.equal(await customer.locator('#featured-promotions article').count(),0);
  // This P3 fixture passes structural inspection but intentionally has no decodable frames. A failed video must retain its poster and text.
  await go('media-library');
  await admin.locator('#promo-file').setInputFiles({name:'clip.mp4',mimeType:'video/mp4',buffer:mp4()});
  await admin.fill('#promo-alt','Synthetic video poster fallback');await admin.locator('#promo-upload button').click();await admin.waitForSelector('#media-status:has-text("Media uploaded")');
  await admin.locator('#media-list article').filter({hasText:'Synthetic video poster fallback'}).getByRole('button',{name:'Use in a new promotion'}).click();
  await admin.selectOption('#promo-poster',{index:1});await admin.fill('#promo-title-input','P4 video fallback');await admin.fill('#promo-reason','Video test');
  await admin.click('#promo-preview-button');await admin.waitForSelector('#promo-preview img');await until(()=>admin.locator('#promo-preview img').evaluate(m=>m.naturalWidth>0));
  await admin.click('#promo-save');await admin.waitForSelector('#promo-status:has-text("Draft saved")');
  const videoRow=admin.locator('#promo-list article').filter({hasText:'P4 video fallback'});await videoRow.locator('input').fill('Publish video');await videoRow.getByRole('button',{name:'Publish',exact:true}).click();await admin.waitForSelector('#promo-status:has-text("Published on Discover")');
  await customer.reload({waitUntil:'domcontentloaded'});const video=customer.locator('#featured video');await video.waitFor();assert.equal(await video.evaluate(v=>v.controls&&!v.autoplay&&v.paused),true);
  await video.evaluate(v=>v.play().catch(()=>null));await customer.waitForSelector('#featured img');await until(()=>customer.locator('#featured img').evaluate(m=>m.naturalWidth>0));
  assert.equal(await customer.locator('#featured h3').textContent(),'P4 video fallback');
  await videoRow.locator('input').fill('Withdraw video');await videoRow.getByRole('button',{name:'Withdraw',exact:true}).click();await admin.waitForSelector('#promo-status:has-text("Withdrawn from Discover")');
  const withdrawn=customer.waitForResponse(r=>r.url().endsWith('/api/v1/public/promotions'));await customer.reload({waitUntil:'domcontentloaded'});assert.deepEqual((await (await withdrawn).json()).promotions,[]);
  await customer.waitForSelector('#featured',{state:'hidden'});assert.equal(await customer.locator('#featured-promotions article').count(),0);
  // The row's accessible name carries the decorative '>' from its ::after arrow, so match the start of the name.
  await go('system-controls');await admin.getByRole('button',{name:/^Sign out of this session/}).click();await admin.waitForSelector('#access-panel');assert.equal(await admin.locator('#promotion-panel').isVisible(),false);
  assert.equal(await admin.locator('#promo-preview img').count(),0);
});
