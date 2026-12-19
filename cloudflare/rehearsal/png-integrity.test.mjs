import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectPng,canonicalUploadPng} from './png-integrity.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQ0bD5DwACRAF4aig0hQAAAABJRU5ErkJggg==',
  'base64'
);

test('valid PNG structure and dimensions', () => {
  const result = inspectPng(png);
  assert.ok(result);
  assert.equal(result.width, 1);
  assert.equal(result.height, 1);
});

test('reject signature-only payload', () => {
  assert.equal(inspectPng(png.subarray(0,8)), null);
});

test('reject truncated PNG', () => {
  assert.equal(inspectPng(png.subarray(0,-1)), null);
});

test('reject corrupted chunk', () => {
  const copy = Buffer.from(png);
  copy[20] ^= 1;
  assert.equal(inspectPng(copy), null);
});

test('reject appended payload', () => {
  assert.equal(
    inspectPng(Buffer.concat([png,Buffer.from('extra')])),
    null
  );
});

test('reject oversized payload', () => {
  assert.equal(inspectPng(new Uint8Array(524289)), null);
});

test('reject invalid input types', () => {
  assert.equal(inspectPng(null), null);
  assert.equal(inspectPng('image/png'), null);
});

function chunk(type, data=Buffer.alloc(0)) {
  const body=Buffer.concat([Buffer.from(type),data]);
  let crc=0xffffffff;
  for(const byte of body){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  const out=Buffer.alloc(body.length+8);
  out.writeUInt32BE(data.length);
  body.copy(out,4);
  out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);
  return out;
}
const header=png.subarray(0,33),end=png.subarray(-12),data=png.subarray(33,-12);
for(const [name,parts] of [
 ['unknown critical chunk',[header,chunk('ABCD'),data,end]],
 ['invalid reserved bit',[header,chunk('abca'),data,end]],
 ['animated PNG',[header,chunk('acTL',Buffer.alloc(8)),data,end]],
 ['duplicate palette',[header,chunk('PLTE',Buffer.alloc(3)),chunk('PLTE',Buffer.alloc(3)),data,end]],
 ['invalid palette length',[header,chunk('PLTE',Buffer.alloc(2)),data,end]],
 ['late palette',[header,data,chunk('PLTE',Buffer.alloc(3)),end]],
 ['nonconsecutive image data',[header,data,chunk('tEXt'),data,end]],
 ['excessive chunk count',[header,...Array.from({length:4096},()=>chunk('tEXt')),data,end]]
]){
  test('reject '+name,()=>assert.equal(inspectPng(Buffer.concat(parts)),null));
}

test('authoring rebuilds PNG and strips untrusted ancillary metadata',async()=>{
 const tagged=Buffer.concat([header,chunk('tEXt',Buffer.from('Comment\0private metadata')),data,end]);
 const result=await canonicalUploadPng(tagged);
 assert.equal(result.width,1);assert.equal(result.height,1);
 assert.deepEqual(inspectPng(result.png),{width:1,height:1,chunks:3});
 assert.equal(Buffer.from(result.png).includes(Buffer.from('private metadata')),false);
 await assert.rejects(canonicalUploadPng(Buffer.concat([header,chunk('IDAT',Buffer.from('not deflate')),end])),/invalid_raster/);
 await assert.rejects(canonicalUploadPng(Buffer.concat([png,Buffer.from('tail')])),/invalid_raster/);
});
