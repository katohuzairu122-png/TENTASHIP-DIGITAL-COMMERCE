// TCDC-CUSTOMER-ORDER-R02B: JPEG/WebP/PNG admission. Fixtures are 24x16 synthetic gradients encoded by Chromium.
import test from 'node:test';import assert from 'node:assert/strict';
import {sanitizeUploadImage,inspectImage,sniffImage,imageMime,sanitizeJpeg,sanitizeWebp} from './image-formats.mjs';
const FX={"jpeg": "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABgDASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAABwAE/8QAJRAAAQEGBQUAAAAAAAAAAAAAAAIDBAUHEhMGCCExYTeEtMLD/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwT/xAAaEQACAgMAAAAAAAAAAAAAAAAAAxESAQIE/9oADAMBAAIRAxEAPwDU9ttxGkMutce4sfQKHttvqEc4l1rhXF30CQqusl/Uy2INuaPrtibtfFZEFRCkB//Z", "webp": "UklGRkACAABXRUJQVlA4WAoAAAAgAAAAFwAADwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggUgAAALADAJ0BKhgAEAA+bSySRaQioZgEAEAGxKALsAGe3i3tOthjM3MAAP3nCO2/8ILJRn+tXddH+44uxce/1FqA0dKb+a//2P2P/q+EAFtoL9pQAAA=", "webpAlpha": "UklGRlgCAABXRUJQVlA4WAoAAAAwAAAAFwAADwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZBTFBIGQAAAAEPMP8REUJN2wZMB4DyR5u3ECL6H9B3OgEAVlA4IEgAAABQAwCdASoYABAAPm0skUWkIqGYBABABsSgC7ABnt4t7e/3gAD95wjtv/CCyUGFD+VzIpLxfuQg1j7irmONP//+4oUNJLGfQAA=", "webpLossless": "UklGRj4DAABXRUJQVlA4WAoAAAAgAAAAFwAADwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDhMUAEAAC8XwAMAx8OgbSNJzvJcIIv+uwOBoG3b5uJqoE7nCNq2TYp7SE72nv86qPOfcSHBaKkxSAWYQEATGKhYKsBARcOnIV9BSAU0Rs1XaEDzOzZqjBr4jEQDoKls1EAGWiAhkIEMQAZqDKghQCoaIAloAoEaQwMJCRrSgBqwjMVorPcAgiTJpq15tm3btu33vm3b/+z/nJg1RPRfkdu2DY+ZHb/4//18u7s82FlOBw1CCCEEAADg7/v94ep4bz0btcq4n4+n29P9rcWkV83jvl7uL452VtNhvZTAvT5ene1uZuNmJRPBPd+c01inmov7cezEbqOYDrpx18e76/moVc6GvRbcCTuxEA04jAAAAKzDbWZiMuQya3DsxFTEY9MpcXRiLRf3OQ1qCY7+RzEZdJu0MhFuNmrTiVa9QszHTfrVQixgN6qkAi5u2Cgl6ES5kMdBAQ=="};
const raw=k=>Uint8Array.from(Buffer.from(FX[k],'base64'));
const cat=(...p)=>{const o=new Uint8Array(p.reduce((n,x)=>n+x.length,0));let i=0;for(const x of p){o.set(x,i);i+=x.length;}return o;};
test('JPEG: accepted, rebuilt, dimensions read, verification accepts the rebuilt file',async()=>{
 const r=await sanitizeUploadImage(raw('jpeg'));assert.equal(r.format,'jpeg');assert.equal(r.width,24);assert.equal(r.height,16);
 assert.equal(sniffImage(r.bytes),'jpeg');assert.equal(imageMime(r.bytes),'image/jpeg');assert.deepEqual(inspectImage(r.bytes),{width:24,height:16,format:'jpeg'});
});
test('JPEG: EXIF/GPS, comments and trailing bytes are removed',async()=>{
 const j=raw('jpeg'),payload=Buffer.from('Exif\0\0GPS-SECRET!'),exif=Uint8Array.from([0xff,0xe1,0,payload.length+2,...payload]);
 const com=Uint8Array.from([0xff,0xfe,0x00,0x0d,...Buffer.from('secret-note')]);
 const dirty=cat(j.subarray(0,2),exif,com,j.subarray(2),Uint8Array.of(1,2,3,4));
 assert.ok(Buffer.from(dirty).includes('GPS-SECRET'));const r=await sanitizeUploadImage(dirty);
 assert.ok(!Buffer.from(r.bytes).includes('GPS-SECRET')&&!Buffer.from(r.bytes).includes('secret-note'));assert.equal(r.bytes.at(-2),0xff);assert.equal(r.bytes.at(-1),0xd9);
 assert.equal(inspectImage(dirty),null,'an unsanitised file is not accepted by the read-side check');
});
test('JPEG: hostile or unsupported structures are refused',async()=>{
 const j=raw('jpeg');
 for(const [name,bad] of [['empty',new Uint8Array()],['truncated',j.subarray(0,40)],['no EOI',j.subarray(0,j.length-2)],['garbage after SOI',Uint8Array.of(0xff,0xd8,0xff,0x00,1,2,3)],['oversized side',(()=>{const c=Uint8Array.from(j);const i=c.findIndex((v,k)=>v===0xff&&c[k+1]===0xc0);c[i+5]=0x08;c[i+6]=0x00;return c;})()],['arithmetic SOF9',(()=>{const c=Uint8Array.from(j);const i=c.findIndex((v,k)=>v===0xff&&c[k+1]===0xc0);c[i+1]=0xc9;return c;})()],['length past end',Uint8Array.of(0xff,0xd8,0xff,0xdb,0xff,0xff,0,0)]])
  await assert.rejects(()=>sanitizeUploadImage(bad),/invalid_raster/,name);
});
test('WebP lossy, lossless and alpha: accepted, rebuilt, verified',async()=>{
 for(const k of ['webp','webpLossless','webpAlpha']){const r=await sanitizeUploadImage(raw(k));assert.equal(r.format,'webp',k);assert.equal(r.width,24,k);assert.equal(r.height,16,k);
  assert.equal(imageMime(r.bytes),'image/webp');assert.deepEqual(inspectImage(r.bytes),{width:24,height:16,format:'webp'},k);}
});
test('WebP: metadata chunks are stripped, animation and unknown chunks refused',async()=>{
 const w=raw('webp');const wrap=(type,data)=>{const h=new Uint8Array(8);h.set(Buffer.from(type));new DataView(h.buffer).setUint32(4,data.length,true);return cat(h,data,data.length&1?Uint8Array.of(0):new Uint8Array());};
 const vp8x=(flags)=>{const d=new Uint8Array(10);d[0]=flags;d[4]=23;d[7]=15;return wrap('VP8X',d);};
 const build=(...chunks)=>{const body=cat(Buffer.from('WEBP'),...chunks),h=new Uint8Array(8);h.set(Buffer.from('RIFF'));new DataView(h.buffer).setUint32(4,body.length,true);return cat(h,body);};
 const vp8=(await sanitizeUploadImage(w)).bytes.subarray(12);   // Chromium writes VP8X+ICCP+VP8; the sanitiser emits the simple form: a single VP8 chunk
 const dirty=build(vp8x(0x08),wrap('EXIF',Buffer.from('GPS-SECRET-DATA')),vp8);
 const r=await sanitizeUploadImage(dirty);assert.ok(!Buffer.from(r.bytes).includes('GPS-SECRET'));assert.deepEqual(inspectImage(r.bytes),{width:24,height:16,format:'webp'});
 await assert.rejects(()=>sanitizeUploadImage(build(vp8x(0x02),vp8)),/invalid_raster/,'animation');
 await assert.rejects(()=>sanitizeUploadImage(build(vp8x(0),wrap('JUNK',Buffer.from('zz')),vp8)),/invalid_raster/,'unknown chunk');
 await assert.rejects(()=>sanitizeUploadImage(cat(w,Uint8Array.of(0))),/invalid_raster/,'riff size mismatch');
 await assert.rejects(()=>sanitizeUploadImage(w.subarray(0,30)),/invalid_raster/,'truncated');
});
test('unknown formats and disguised content are refused; tiny PNG still goes through the canonical PNG path',async()=>{
 for(const bad of [Uint8Array.from(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),Uint8Array.from(Buffer.from('GIF89a......')),Uint8Array.from(Buffer.from('%PDF-1.7 ....')),Uint8Array.from(Buffer.from('<html><script>alert(1)</script></html>'))])
  await assert.rejects(()=>sanitizeUploadImage(bad),/invalid_raster/);
 assert.equal(sniffImage(Uint8Array.of(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0)),'png');assert.equal(inspectImage(Uint8Array.of(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0)),null);
 assert.equal(imageMime(Uint8Array.of(1,2,3)),'application/octet-stream');
});
