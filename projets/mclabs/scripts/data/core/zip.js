// Minimal ZIP writer (store method).
(() => {
  const App = (window.MCSM ||= {});
  const TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const encoder = new TextEncoder();

  function create(entries) {
    const files = entries.map(e => {
      const name = encoder.encode(e.path);
      const data = e.data instanceof Uint8Array ? e.data : encoder.encode(String(e.data));
      return { name, data, crc: crc32(data), offset: 0 };
    });
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    let offset = 0;
    for (const f of files) {
      f.offset = offset;
      offset += 30 + f.name.length + f.data.length;
    }
    const cdStart = offset;
    for (const f of files) offset += 46 + f.name.length;
    const cdSize = offset - cdStart;
    const total = offset + 22;

    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    let p = 0;
    const u16 = v => { dv.setUint16(p, v, true); p += 2; };
    const u32 = v => { dv.setUint32(p, v >>> 0, true); p += 4; };
    const raw = b => { out.set(b, p); p += b.length; };

    for (const f of files) {
      u32(0x04034b50); u16(20); u16(0x0800); u16(0); u16(time); u16(date);
      u32(f.crc); u32(f.data.length); u32(f.data.length);
      u16(f.name.length); u16(0); raw(f.name); raw(f.data);
    }
    for (const f of files) {
      u32(0x02014b50); u16(20); u16(20); u16(0x0800); u16(0); u16(time); u16(date);
      u32(f.crc); u32(f.data.length); u32(f.data.length);
      u16(f.name.length); u16(0); u16(0); u16(0); u16(0);
      u32(0); u32(f.offset); raw(f.name);
    }
    u32(0x06054b50); u16(0); u16(0); u16(files.length); u16(files.length);
    u32(cdSize); u32(cdStart); u16(0);

    return out;
  }

  App.Zip = { crc32, create };
})();
