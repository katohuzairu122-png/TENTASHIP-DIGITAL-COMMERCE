import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,copyFile,symlink,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sealCustody,recoverCustody,writeEscrow,readEscrow} from './staging-custody.mjs';
test('escrow independently reopened, tamper, wrong phrase and scope fail closed',async()=>{
 const key=randomBytes(32),p=Buffer.from('synthetic test passphrase 0123456789'),bad=Buffer.from('synthetic wrong passphrase 0123456789');
 const dir=await mkdtemp(join(tmpdir(),'tcdc-custody-test-'));let recovered;
 try{
  const e=sealCustody(key,p);assert.notEqual(e.ciphertext,key.toString('hex'));assert.equal(e.scope,'tentaship-commerce-staging/TCDC_MFA_CUSTODY');
  assert.equal(Object.keys(e).length,7);const source=join(dir,'source.json'),second=join(dir,'copy.json');await writeEscrow(source,e);
  await copyFile(source,second);const c=await readEscrow(second);recovered=recoverCustody(c,p);assert.deepEqual(recovered,key);
  assert.throws(()=>recoverCustody(c,bad),/custody_escrow_invalid/);
  assert.throws(()=>recoverCustody({...c,scope:'production/TCDC_MFA_CUSTODY'},p),/custody_escrow_invalid/);
  assert.throws(()=>recoverCustody({...c,tag:(c.tag[0]==='0'?'1':'0')+c.tag.slice(1)},p),/custody_escrow_invalid/);
  assert.throws(()=>recoverCustody({...c,fingerprint:'0'.repeat(32)},p),/custody_escrow_invalid/);
  assert.throws(()=>sealCustody(key,Buffer.from('short')),/custody_escrow_invalid/);
  await assert.rejects(writeEscrow(source,e),{code:'EEXIST'});
  await assert.rejects(writeEscrow('relative.json',e),/absolute_path_required/);
  await assert.rejects(writeEscrow(fileURLToPath(new URL('./forbidden.json',import.meta.url)),e),/escrow_must_be_outside_repository/);
  const huge=join(dir,'large.json');await writeFile(huge,'x'.repeat(2050));await assert.rejects(readEscrow(huge),/custody_escrow_invalid/);
  if(process.platform!=='win32'){const link=join(dir,'link.json');await symlink(source,link);await assert.rejects(readEscrow(link),/custody_escrow_invalid/);}
 }finally{key.fill(0);p.fill(0);bad.fill(0);recovered?.fill(0);await rm(dir,{recursive:true,force:true});}
});
