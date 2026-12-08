/** Writes UTF-8 filenames and stores text or original binary bytes without compression. */
'use strict';
const ArchiverZip = (() => {
  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  const localHeaderSize = 30;
  const directoryHeaderSize = 46;
  const endRecordSize = 22;
  const uint16Limit = 0xffff;
  const uint32Limit = 0xffffffff;

  for (let n = 0; n < crcTable.length; n++) {
    let crc = n;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    crcTable[n] = crc >>> 0;
  }

  function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (let index = 0; index < bytes.length; index++) {
      crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function record(size: number) {
    const bytes = new Uint8Array(size);
    return { bytes, view: new DataView(bytes.buffer) };
  }

  function dateTime(date: Date) {
    // ZIP stores local time as packed DOS fields, with two-second precision.
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    return {
      date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
      time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    };
  }

  class Builder {
    private readonly parts: Uint8Array<ArrayBuffer>[] = [];
    private readonly directory: ZipEntry[] = [];
    private readonly used = new Set<string>();
    private offset = 0;
    private directorySize = 0;

    add(name: string, value: string | Uint8Array | ArrayBuffer): void {
      if (this.used.has(name)) throw new Error(`Duplicate ZIP filename: ${name}`);
      if (this.directory.length >= 65000) throw new Error('ZIP has too many entries.');
      if (name.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(name) || name.includes('\\')) throw new Error('Unsafe ZIP path.');

      const filename = encoder.encode(name);
      const content = value instanceof Uint8Array ? new Uint8Array(value)
        : value instanceof ArrayBuffer ? new Uint8Array(value) : encoder.encode(String(value));
      if (filename.length > uint16Limit || content.length > uint32Limit) throw new Error('ZIP entry too large.');

      const nextOffset = this.offset + localHeaderSize + filename.length + content.length;
      const nextDirectorySize = this.directorySize + directoryHeaderSize + filename.length;
      // Check the whole ZIP before adding an entry. A rejected file must leave the archive usable.
      if (nextOffset + nextDirectorySize + endRecordSize > uint32Limit) throw new Error('ZIP exceeds 4 GB size limit.');

      const crc = crc32(content);
      const timestamp = dateTime(new Date());
      const { bytes, view } = record(localHeaderSize);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0800, true); // UTF-8 filename
      view.setUint16(10, timestamp.time, true);
      view.setUint16(12, timestamp.date, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, content.length, true);
      view.setUint32(22, content.length, true);
      view.setUint16(26, filename.length, true);
      this.parts.push(bytes, filename, content);
      this.directory.push({ filename, crc, length: content.length, offset: this.offset, ...timestamp });
      this.offset = nextOffset;
      this.directorySize = nextDirectorySize;
      this.used.add(name);
    }

    finish(): Blob {
      // The central directory references local entries. Writing it leaves local offsets intact.
      const ending: Uint8Array<ArrayBuffer>[] = [];
      for (const entry of this.directory) {
        const { bytes, view } = record(directoryHeaderSize);
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, 0x0800, true);
        view.setUint16(12, entry.time, true);
        view.setUint16(14, entry.date, true);
        view.setUint32(16, entry.crc, true);
        view.setUint32(20, entry.length, true);
        view.setUint32(24, entry.length, true);
        view.setUint16(28, entry.filename.length, true);
        view.setUint32(42, entry.offset, true);
        ending.push(bytes, entry.filename);
      }

      const { bytes, view } = record(endRecordSize);
      view.setUint32(0, 0x06054b50, true);
      view.setUint16(8, this.directory.length, true);
      view.setUint16(10, this.directory.length, true);
      view.setUint32(12, this.directorySize, true);
      view.setUint32(16, this.offset, true);
      return new Blob([...this.parts, ...ending, bytes], { type: 'application/zip' });
    }
  }

  return { Builder, crc32 };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ArchiverZip;
