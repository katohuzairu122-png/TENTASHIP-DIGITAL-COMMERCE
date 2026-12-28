const signature = [137,80,78,71,13,10,26,10];
const maxBytes = 524288;

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^
        ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function inspectPng(bytes) {
  if (!(bytes instanceof Uint8Array) ||
      bytes.length < 45 ||
      bytes.length > maxBytes ||
      !signature.every((v,i) => bytes[i] === v)) {
    return null;
  }

  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength
  );

  let offset = 8;
  let width = 0;
  let height = 0;
  let seenHeader = false;
  let seenData = false;
  let chunks = 0;
  let colorType, bitDepth, palette = false, dataClosed = false;
  let dataStarted = false;

  while (offset + 12 <= bytes.length) {
    if (++chunks > 4096) return null;

    const length = view.getUint32(offset);
    const end = offset + 12 + length;

    if (end > bytes.length) return null;

    const type = String.fromCharCode(
      ...bytes.subarray(offset + 4, offset + 8)
    );

    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) return null;
    if (!['IHDR','PLTE','IDAT','IEND'].includes(type) && /^[A-Z]/.test(type)) return null;
    if (['acTL','fcTL','fdAT'].includes(type)) return null;
    if (dataStarted && type !== 'IDAT') dataClosed = true;

    const expected = view.getUint32(end - 4);
    const actual = crc32(
      bytes.subarray(offset + 4, end - 4)
    );

    if (expected !== actual) return null;

    if (!seenHeader && type !== 'IHDR') return null;

    if (type === 'IHDR') {
      if (seenHeader || length !== 13) return null;

      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);

      if (!width || !height ||
          width > 4096 || height > 4096 ||
          width * height > 16777216) return null;

      const depth = bytes[offset + 16];
      const color = bytes[offset + 17];
      colorType = color; bitDepth = depth;

      const validDepths = {
        0: [1,2,4,8,16],
        2: [8,16],
        3: [1,2,4,8],
        4: [8,16],
        6: [8,16]
      };

      if (!validDepths[color]?.includes(depth) ||
          bytes[offset + 18] !== 0 ||
          bytes[offset + 19] !== 0 ||
          bytes[offset + 20] > 1) return null;

      seenHeader = true;
    }

    if (type === 'PLTE') {
      if (palette || dataStarted || [0,4].includes(colorType) ||
          length === 0 || length > 768 || length % 3 ||
          (colorType === 3 && length / 3 > 2 ** bitDepth)) return null;
      palette = true;
    }
    if (type === 'IDAT') {
      if (dataClosed || (colorType === 3 && !palette)) return null;
      dataStarted = true;
      if (length > 0) seenData = true;
    }

    if (type === 'IEND') {
      if (length !== 0 ||
          !seenHeader ||
          !seenData ||
          end !== bytes.length) return null;

      return {width, height, chunks};
    }

    offset = end;
  }

  return null;
}

// Authoring accepts a bounded, non-interlaced 8-bit RGB/RGBA PNG. Rebuild
// the encoded raster, dropping all untrusted ancillary chunks and metadata.
// A structural CRC check alone is not an upload sanitizer.
export async function canonicalUploadPng(input,sideLimit=1024){
 const info=inspectPng(input);
 if(!info||info.width>sideLimit||info.height>sideLimit||input[24]!==8||![2,6].includes(input[25])||input[28]!==0)throw Error('invalid_raster');
 const stride=info.width*(input[25]===2?3:4)+1,expected=stride*info.height;
 const view=new DataView(input.buffer,input.byteOffset,input.byteLength);
 const parts=[];
 for(let offset=8;offset<input.length;){
   const n=view.getUint32(offset),type=String.fromCharCode(...input.subarray(offset+4,offset+8));
   if(type==='IDAT')parts.push(input.subarray(offset+8,offset+8+n));
   offset+=n+12;
 }
 const raster=new Uint8Array(expected);
 try{
  const reader=new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let used=0;
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;if(used+value.length>expected){await reader.cancel();throw Error('invalid_raster');}raster.set(value,used);used+=value.length;}
   if(used!==expected)throw Error('invalid_raster');
  }finally{reader.releaseLock();}
  for(let i=0;i<expected;i+=stride)if(raster[i]>4)throw Error('invalid_raster');
  const compressed=new Uint8Array(await new Response(new Blob([raster]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  function chunk(type,data){
   const out=new Uint8Array(data.length+12),dv=new DataView(out.buffer);
   dv.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);dv.setUint32(out.length-4,crc32(out.subarray(4,out.length-4)));return out;
  }
  const chunks=[Uint8Array.from(signature),chunk('IHDR',input.subarray(16,29)),chunk('IDAT',compressed),chunk('IEND',new Uint8Array())];
  const size=chunks.reduce((n,x)=>n+x.length,0);
  if(size>maxBytes)throw Error('encoded_image_size_limit');
  const png=new Uint8Array(size);let offset=0;for(const x of chunks){png.set(x,offset);offset+=x.length;}
  return {png,width:info.width,height:info.height};
 }catch(e){if(e.message==='encoded_image_size_limit')throw e;throw Error('invalid_raster');}
}
