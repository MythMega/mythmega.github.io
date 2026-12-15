// NBT binary reader, writer and gzip helpers.
(() => {
  const App = (window.MCSM ||= {});
  const T = { END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6, BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12 };

  const NBT = {
    T,
    byte: v => ({ t: T.BYTE, v }),
    short: v => ({ t: T.SHORT, v }),
    int: v => ({ t: T.INT, v }),
    long: v => ({ t: T.LONG, v: typeof v === 'bigint' ? v : BigInt(v) }),
    float: v => ({ t: T.FLOAT, v }),
    double: v => ({ t: T.DOUBLE, v }),
    string: v => ({ t: T.STRING, v: String(v) }),
    byteArray: v => ({ t: T.BYTE_ARRAY, v: v instanceof Uint8Array ? v : Uint8Array.from(v) }),
    intArray: v => ({ t: T.INT_ARRAY, v: v instanceof Int32Array ? v : Int32Array.from(v) }),
    longArray: v => ({ t: T.LONG_ARRAY, v: Array.isArray(v) ? v : Array.from(v) }),
    list: (itemType, items = []) => ({ t: T.LIST, itemType, items }),
    compound: (v = {}) => ({ t: T.COMPOUND, v })
  };

  class Reader {
    constructor(bytes) {
      this.bytes = bytes;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.pos = 0;
      this.decoder = new TextDecoder();
    }
    need(n) {
      if (this.pos + n > this.bytes.length) throw new Error('Unexpected end of NBT data');
    }
    u8() { this.need(1); return this.bytes[this.pos++]; }
    i8() { this.need(1); return this.view.getInt8(this.pos++); }
    i16() { this.need(2); const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
    u16() { this.need(2); const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
    i32() { this.need(4); const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
    i64() { this.need(8); const v = this.view.getBigInt64(this.pos); this.pos += 8; return v; }
    f32() { this.need(4); const v = this.view.getFloat32(this.pos); this.pos += 4; return v; }
    f64() { this.need(8); const v = this.view.getFloat64(this.pos); this.pos += 8; return v; }
    str() {
      const len = this.u16();
      this.need(len);
      const s = this.decoder.decode(this.bytes.subarray(this.pos, this.pos + len));
      this.pos += len;
      return s;
    }
    payload(type) {
      switch (type) {
        case T.BYTE: return NBT.byte(this.i8());
        case T.SHORT: return NBT.short(this.i16());
        case T.INT: return NBT.int(this.i32());
        case T.LONG: return NBT.long(this.i64());
        case T.FLOAT: return NBT.float(this.f32());
        case T.DOUBLE: return NBT.double(this.f64());
        case T.BYTE_ARRAY: {
          const n = this.i32();
          if (n < 0) throw new Error('Invalid byte array');
          this.need(n);
          const a = this.bytes.slice(this.pos, this.pos + n);
          this.pos += n;
          return NBT.byteArray(a);
        }
        case T.STRING: return NBT.string(this.str());
        case T.LIST: {
          const itemType = this.u8();
          const n = this.i32();
          if (n < 0) throw new Error('Invalid list length');
          const items = [];
          if (itemType !== T.END) for (let i = 0; i < n; i++) items.push(this.payload(itemType));
          return { t: T.LIST, itemType, items };
        }
        case T.COMPOUND: {
          const v = {};
          for (;;) {
            const t = this.u8();
            if (t === T.END) break;
            const name = this.str();
            v[name] = this.payload(t);
          }
          return { t: T.COMPOUND, v };
        }
        case T.INT_ARRAY: {
          const n = this.i32();
          if (n < 0) throw new Error('Invalid int array');
          this.need(n * 4);
          const arr = new Int32Array(n);
          for (let i = 0; i < n; i++) arr[i] = this.view.getInt32(this.pos + i * 4);
          this.pos += n * 4;
          return NBT.intArray(arr);
        }
        case T.LONG_ARRAY: {
          const n = this.i32();
          if (n < 0) throw new Error('Invalid long array');
          this.need(n * 8);
          const arr = new Array(n);
          for (let i = 0; i < n; i++) arr[i] = this.view.getBigInt64(this.pos + i * 8);
          this.pos += n * 8;
          return NBT.longArray(arr);
        }
        default:
          throw new Error('Unknown NBT tag: ' + type);
      }
    }
    namedRoot() {
      const type = this.u8();
      if (type !== T.COMPOUND) throw new Error('NBT root must be a compound');
      const name = this.str();
      return { name, value: this.payload(type) };
    }
  }

  class Writer {
    constructor(cap = 4096) {
      this.buf = new Uint8Array(cap);
      this.view = new DataView(this.buf.buffer);
      this.len = 0;
      this.encoder = new TextEncoder();
    }
    ensure(n) {
      if (this.len + n <= this.buf.length) return;
      let cap = this.buf.length * 2;
      while (cap < this.len + n) cap *= 2;
      const next = new Uint8Array(cap);
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    u8(v) { this.ensure(1); this.buf[this.len++] = v & 0xff; }
    i8(v) { this.ensure(1); this.view.setInt8(this.len++, v); }
    u16(v) { this.ensure(2); this.view.setUint16(this.len, v); this.len += 2; }
    i16(v) { this.ensure(2); this.view.setInt16(this.len, v); this.len += 2; }
    i32(v) { this.ensure(4); this.view.setInt32(this.len, v); this.len += 4; }
    i64(v) { this.ensure(8); this.view.setBigInt64(this.len, BigInt(v)); this.len += 8; }
    f32(v) { this.ensure(4); this.view.setFloat32(this.len, v); this.len += 4; }
    f64(v) { this.ensure(8); this.view.setFloat64(this.len, v); this.len += 8; }
    str(s) {
      const b = this.encoder.encode(String(s));
      this.u16(b.length);
      this.ensure(b.length);
      this.buf.set(b, this.len);
      this.len += b.length;
    }
    raw(b) { this.ensure(b.length); this.buf.set(b, this.len); this.len += b.length; }
    payload(tag) {
      switch (tag.t) {
        case T.BYTE: this.i8(tag.v); break;
        case T.SHORT: this.i16(tag.v); break;
        case T.INT: this.i32(tag.v); break;
        case T.LONG: this.i64(tag.v); break;
        case T.FLOAT: this.f32(tag.v); break;
        case T.DOUBLE: this.f64(tag.v); break;
        case T.BYTE_ARRAY:
          this.i32(tag.v.length);
          this.raw(new Uint8Array(tag.v.buffer, tag.v.byteOffset, tag.v.byteLength));
          break;
        case T.STRING: this.str(tag.v); break;
        case T.LIST:
          this.u8(tag.itemType);
          this.i32(tag.items.length);
          for (const item of tag.items) this.payload(item);
          break;
        case T.COMPOUND:
          for (const [k, v] of Object.entries(tag.v)) {
            this.u8(v.t);
            this.str(k);
            this.payload(v);
          }
          this.u8(T.END);
          break;
        case T.INT_ARRAY:
          this.i32(tag.v.length);
          for (const v of tag.v) this.i32(v);
          break;
        case T.LONG_ARRAY:
          this.i32(tag.v.length);
          for (const v of tag.v) this.i64(v);
          break;
        default:
          throw new Error('Unsupported NBT tag: ' + tag.t);
      }
    }
    finish() { return this.buf.slice(0, this.len); }
  }

  NBT.parse = bytes => new Reader(bytes).namedRoot();
  NBT.stringify = (root, rootName = '') => {
    const w = new Writer();
    w.u8(T.COMPOUND);
    w.str(rootName);
    w.payload(root);
    return w.finish();
  };

  const isGzip = bytes => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  async function transform(bytes, stream) {
    const readPromise = new Response(stream.readable).arrayBuffer();
    const writer = stream.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    return new Uint8Array(await readPromise);
  }

  NBT.gzip = bytes => transform(bytes, new CompressionStream('gzip'));
  NBT.gunzip = bytes => transform(bytes, new DecompressionStream('gzip'));

  NBT.parseAsync = async bytes => {
    const raw = isGzip(bytes) ? await NBT.gunzip(bytes) : bytes;
    return NBT.parse(raw);
  };
  NBT.stringifyGzip = async (root, rootName = '') => NBT.gzip(NBT.stringify(root, rootName));

  App.NBT = NBT;
})();
