// Owner workstation only. Offline custody escrow; never uploads or prints the key.
// No dependency, network request, environment-secret import or database access.
import {createCipheriv,createDecipheriv,createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {constants, promises as fs} from 'node:fs';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const scope='tentaship-commerce-staging/TCDC_MFA_CUSTODY';
const format='tcdc-staging-custody-v1';
const repoRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const fields=['format','scope','fingerprint','salt','iv','ciphertext','tag'];
const maxBytes=2048;
function fail(){throw Error('custody_escrow_invalid');}
function hex(s,n){return typeof s==='string'&&s.length===2*n&&/^[a-f0-9]+$/.test(s);}
function phrase(p){if(!Buffer.isBuffer(p)||p.length<20||p.length>128||p.some(b=>b<32||b>126))fail();}
export function fingerprint(key){return createHash('sha256').update('TCDC:staging:key-id:v1:').update(key).digest('hex').slice(0,32);}
function aad(id){return Buffer.from(format+'\0'+scope+'\0'+id);}
function derive(p,salt){phrase(p);return scryptSync(p,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});}
export function sealCustody(key,p){
 if(!Buffer.isBuffer(key)||key.length!==32)fail();
 const salt=randomBytes(16),iv=randomBytes(12),id=fingerprint(key),wrap=derive(p,salt);
 try{
  const c=createCipheriv('aes-256-gcm',wrap,iv);c.setAAD(aad(id));
  const encrypted=Buffer.concat([c.update(key),c.final()]);
  return {format,scope,fingerprint:id,salt:salt.toString('hex'),iv:iv.toString('hex'),ciphertext:encrypted.toString('hex'),tag:c.getAuthTag().toString('hex')};
 }finally{wrap.fill(0);}
}
export function recoverCustody(envelope,p){
 let wrap,plain,first,last;
 try{
  if(!envelope||Object.keys(envelope).length!==fields.length||!fields.every(k=>Object.hasOwn(envelope,k))||
   envelope.format!==format||envelope.scope!==scope||!hex(envelope.fingerprint,16)||!hex(envelope.salt,16)||
   !hex(envelope.iv,12)||!hex(envelope.ciphertext,32)||!hex(envelope.tag,16))fail();
  wrap=derive(p,Buffer.from(envelope.salt,'hex'));
  const d=createDecipheriv('aes-256-gcm',wrap,Buffer.from(envelope.iv,'hex'));
  d.setAAD(aad(envelope.fingerprint));d.setAuthTag(Buffer.from(envelope.tag,'hex'));
  first=d.update(Buffer.from(envelope.ciphertext,'hex'));last=d.final();plain=Buffer.concat([first,last]);
  if(plain.length!==32||fingerprint(plain)!==envelope.fingerprint)fail();
  const result=plain;plain=null;return result;
 }catch{fail();}
 finally{wrap?.fill(0);first?.fill(0);last?.fill(0);plain?.fill(0);}
}
function inside(parent,path){const r=relative(parent,path);return r===''||(!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r));}
async function privatePath(path){
 if(!isAbsolute(path))throw Error('absolute_path_required');
 const root=await fs.realpath(repoRoot),parent=await fs.realpath(dirname(path)),target=resolve(parent,relative(dirname(path),path));
 if(inside(root,target))throw Error('escrow_must_be_outside_repository');
 return target;
}
export async function writeEscrow(path,envelope){
 const target=await privatePath(path);
 // Exclusive creation prevents replacing a known recovery copy, including symlinks.
 const handle=await fs.open(target,'wx',0o600);
 try{await handle.writeFile(JSON.stringify(envelope)+'\n',{encoding:'utf8'});await handle.sync();}
 finally{await handle.close();}
}
export async function readEscrow(path){
 const target=await privatePath(path);
 const stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>maxBytes)fail();
 const handle=await fs.open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{const current=await handle.stat();if(!current.isFile()||current.size<1||current.size>maxBytes||current.ino!==stat.ino||current.dev!==stat.dev)fail();
  const data=await handle.readFile({encoding:'utf8'});if(Buffer.byteLength(data)>maxBytes)fail();return JSON.parse(data);
 }finally{await handle.close();}
}
// TTY-only, ASCII printable passphrases. Never echo, put in a command argument,
// environment, file, clipboard, or log. Escape and Ctrl-C cancel safely.
export async function hidden(prompt){
 const input=process.stdin,output=process.stderr;
 if(!input.isTTY||!output.isTTY||typeof input.setRawMode!=='function')throw Error('interactive_private_terminal_required');
 output.write(prompt);const previous=input.isRaw,bytes=Buffer.alloc(128);let i=0;
 try{return await new Promise((resolve,reject)=>{
  const cleanup=()=>{input.off('data',onData);input.off('error',onError);input.off('end',onEnd);};
  const stop=error=>{cleanup();reject(error);};
  const onError=()=>stop(Error('terminal_input_failed')),onEnd=()=>stop(Error('terminal_input_closed'));
  const onData=chunk=>{
   for(const b of chunk){
    if(b===3||b===27){stop(Error('cancelled'));return;}
    if(b===13||b===10){cleanup();resolve(Buffer.from(bytes.subarray(0,i)));return;}
    if(b===8||b===127){if(i)bytes[--i]=0;continue;}
    if(b<32||b>126||i===bytes.length){stop(Error('passphrase_requires_20_to_128_printable_ascii_characters'));return;}
    bytes[i++]=b;
   }
  };
  input.setRawMode(true);input.resume();input.on('data',onData);input.once('error',onError);input.once('end',onEnd);
 });}finally{bytes.fill(0);input.setRawMode(previous??false);input.pause();output.write('\n');}
}
async function main(){
 const [command,path,expected,...extra]=process.argv.slice(2);
 if(!path||extra.length||!['create','verify'].includes(command)||(command==='create'&&expected)||(command==='verify'&&!hex(expected,16)))throw Error('usage: node staging-custody.mjs create ABSOLUTE_PATH | verify ABSOLUTE_PATH EXPECTED_FINGERPRINT');
 const destination=await privatePath(path);let p,p2,key,restored;
 try{
  if(command==='create'){
   p=await hidden('New escrow passphrase (20–128 printable ASCII characters): ');phrase(p);
   p2=await hidden('Confirm passphrase: ');if(p.length!==p2.length||!timingSafeEqual(p,p2))throw Error('passphrase_confirmation_mismatch');
   key=randomBytes(32);const envelope=sealCustody(key,p);restored=recoverCustody(envelope,p);
   if(!timingSafeEqual(key,restored))fail();
   await writeEscrow(destination,envelope);
   console.log('ESCROW CREATED — fingerprint '+envelope.fingerprint+'; no Cloudflare update. Copy the encrypted file to independent private storage and verify that copy.');
  }else{
   const envelope=await readEscrow(destination);p=await hidden('Escrow passphrase: ');key=recoverCustody(envelope,p);
   if(fingerprint(key)!==expected)fail();
   console.log('RECOVERY VERIFIED — fingerprint '+expected+'; no Cloudflare update.');
  }
 }finally{p?.fill(0);p2?.fill(0);key?.fill(0);restored?.fill(0);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{
 // Do not log file contents, traces, user-provided paths or cryptographic data.
 const safe=new Set(['absolute_path_required','escrow_must_be_outside_repository','custody_escrow_invalid','interactive_private_terminal_required','cancelled','terminal_input_failed','terminal_input_closed','passphrase_confirmation_mismatch','passphrase_requires_20_to_128_printable_ascii_characters','usage: node staging-custody.mjs create ABSOLUTE_PATH | verify ABSOLUTE_PATH EXPECTED_FINGERPRINT']);
 console.error(safe.has(e.message)?e.message:e.code==='EEXIST'?'escrow_already_exists':'custody_operation_failed');process.exitCode=1;
});
