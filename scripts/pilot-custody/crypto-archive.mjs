// Owner-only archive encryption. AES-256-GCM, random 96-bit IV, authenticated format header.
// Keys are 32 random bytes, stored separately; no key, plaintext, or token is printed.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {open,readFile,writeFile,stat,link,rm,appendFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const MAGIC=Buffer.from('TCDCBK01'),HEADER=20,TAG=16;
const limit=4*1024**3;
async function keyOf(path){const s=await stat(path);if(!s.isFile()||s.size!==32)throw Error('invalid custody key');return readFile(path);}
export async function initKey(path){await writeFile(path,randomBytes(32),{flag:'wx',mode:0o600});}
export async function cryptArchive(mode,keyPath,input,output){
 if(!['seal','open'].includes(mode)||new Set([keyPath,input,output].map(x=>resolve(x))).size!==3)throw Error('invalid custody paths');
 const st=await stat(input);if(!st.isFile()||st.size===0||st.size>limit)throw Error('invalid archive size');
 const key=await keyOf(keyPath),tmp=resolve(dirname(output),'.tcdc-'+randomBytes(16).toString('hex')+'.tmp');
 try{
  if(mode==='seal'){
   const iv=randomBytes(12),header=Buffer.concat([MAGIC,iv]);const c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(header);
   await writeFile(tmp,header,{flag:'wx',mode:0o600});
   await pipeline(createReadStream(input),c,createWriteStream(tmp,{flags:'a',mode:0o600}));
   await appendFile(tmp,c.getAuthTag());
  }else{
   if(st.size<=HEADER+TAG)throw Error('invalid archive');
   const f=await open(input,'r');let header=Buffer.alloc(HEADER),tag=Buffer.alloc(TAG);
   try{if((await f.read(header,0,HEADER,0)).bytesRead!==HEADER||(await f.read(tag,0,TAG,st.size-TAG)).bytesRead!==TAG||!header.subarray(0,8).equals(MAGIC))throw Error('invalid archive');}finally{await f.close();}
   const d=createDecipheriv('aes-256-gcm',key,header.subarray(8),{authTagLength:TAG});d.setAAD(header);d.setAuthTag(tag);
   // Authentication must complete before plaintext is published to the requested path.
   await pipeline(createReadStream(input,{start:HEADER,end:st.size-TAG-1}),d,createWriteStream(tmp,{flags:'wx',mode:0o600}));
  }
  // Exclusive publication. Never overwrite the last known-good backup or an existing restore file.
  await link(tmp,output);
 }finally{key.fill(0);await rm(tmp,{force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [mode,key,input,output]=process.argv.slice(2);const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');for(const path of [key,input,output].filter(Boolean)){const rel=relative(root,resolve(path));if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)))throw Error('custody path inside repository');}if(mode==='init-key'&&key&&!input)await initKey(key);else if(key&&input&&output)await cryptArchive(mode,key,input,output);else throw Error();console.log('Custody cryptographic operation completed.');}
 catch{console.error('STOP: custody cryptographic operation failed (invalid input, authentication failure or output already exists)');process.exitCode=1;}
}
