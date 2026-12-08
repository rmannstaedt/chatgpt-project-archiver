/* Minimal dependency-free ZIP/STORE writer. Stores UTF-8 text; doesn't compress. */
'use strict';
const ArchiverZip = (() => {
  const TE = new TextEncoder();
  const TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    TABLE[n] = c >>> 0;
  }
  function crc32(bytes: Uint8Array) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function fields(len: number): [Uint8Array<ArrayBuffer>, DataView<ArrayBuffer>] { const u = new Uint8Array(len); return [u, new DataView(u.buffer)]; }
  function dateTime(d: Date) {
    const y = Math.max(1980, Math.min(2107, d.getFullYear()));
    return {date: ((y-1980) << 9) | ((d.getMonth()+1) << 5) | d.getDate(),
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds()/2)};
  }
  class Builder {
    parts: Uint8Array<ArrayBuffer>[];
    directory: ZipEntry[];
    offset: number;
    total: number;
    used: Set<string>;
    constructor() { this.parts=[]; this.directory=[]; this.offset=0; this.total=0; this.used = new Set(); }
    add(name: string, text: unknown) {
      if (this.used.has(name)) throw new Error(`Duplicate ZIP filename: ${name}`);
      if (this.directory.length >= 65000) throw new Error('ZIP has too many entries.');
      if (/^\//.test(name) || /(^|\/)\.\.(\/|$)/.test(name) || name.includes('\\')) throw new Error('Unsafe ZIP path.');
      const fn = TE.encode(name), content = text instanceof Uint8Array
        ? new Uint8Array(text) : text instanceof ArrayBuffer ? new Uint8Array(text) : TE.encode(String(text));
      if (fn.length > 65535 || content.length > 0xffffffff) throw new Error('ZIP entry too large.');
      const crc = crc32(content), when=dateTime(new Date());
      const [hdr, v]=fields(30);
      v.setUint32(0,0x04034b50,true); v.setUint16(4,20,true); v.setUint16(6,0x0800,true);
      v.setUint16(8,0,true); v.setUint16(10,when.time,true); v.setUint16(12,when.date,true);
      v.setUint32(14,crc,true); v.setUint32(18,content.length,true); v.setUint32(22,content.length,true);
      v.setUint16(26,fn.length,true);
      this.parts.push(hdr,fn,content);
      this.directory.push({fn,crc,length:content.length,offset:this.offset,...when});
      this.offset += hdr.length+fn.length+content.length;
      this.total += content.length; this.used.add(name);
      if (this.offset > 0xffffffff) throw new Error('ZIP exceeds 4 GB size limit.');
    }
    finish() {
      const start=this.offset, ending=[];
      for (const e of this.directory) {
        const [hdr,v]=fields(46);
        v.setUint32(0,0x02014b50,true); v.setUint16(4,20,true); v.setUint16(6,20,true);
        v.setUint16(8,0x0800,true); v.setUint16(10,0,true); v.setUint16(12,e.time,true);
        v.setUint16(14,e.date,true); v.setUint32(16,e.crc,true);
        v.setUint32(20,e.length,true); v.setUint32(24,e.length,true);
        v.setUint16(28,e.fn.length,true); v.setUint32(42,e.offset,true);
        ending.push(hdr,e.fn); this.offset+=hdr.length+e.fn.length;
      }
      const dirSize=this.offset-start;
      if (this.offset + 22 > 0xffffffff) throw new Error('ZIP exceeds 4 GB size limit.');
      const [end,v]=fields(22);
      v.setUint32(0,0x06054b50,true);
      v.setUint16(8,this.directory.length,true); v.setUint16(10,this.directory.length,true);
      v.setUint32(12,dirSize,true); v.setUint32(16,start,true);
      return new Blob([...this.parts,...ending,end],{type:'application/zip'});
    }
  }
  return {Builder, crc32};
})();
if (typeof module !== 'undefined' && module.exports) module.exports=ArchiverZip;
