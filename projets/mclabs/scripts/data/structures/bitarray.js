// Litematica compact bit packing (bits span longs continuously).
(() => {
  const App = (window.MCSM ||= {});
  const MASK64 = 0xffffffffffffffffn;

  App.BitArray = {
    bitsNeeded(count) {
      if (count <= 1) return 0;
      return 32 - Math.clz32(count - 1);
    },
    read(longs, bits, count) {
      const out = new Int32Array(count);
      if (!count || !bits) return out;
      const words = new Uint32Array(longs.length * 2 + 2);
      for (let i = 0; i < longs.length; i++) {
        const u = BigInt.asUintN(64, BigInt(longs[i]));
        words[2 * i] = Number(u & 0xffffffffn);
        words[2 * i + 1] = Number((u >> 32n) & 0xffffffffn);
      }
      const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
      for (let i = 0; i < count; i++) {
        const start = i * bits;
        const wi = Math.floor(start / 32);
        const shift = start - wi * 32;
        let v = words[wi] >>> shift;
        if (shift + bits > 32) v |= words[wi + 1] << (32 - shift);
        out[i] = (v & mask) >>> 0;
      }
      return out;
    },
    write(values, bits) {
      const per = Math.max(1, bits);
      const total = values.length * per;
      const longs = new Array(Math.ceil(total / 64)).fill(0n);
      for (let i = 0; i < values.length; i++) {
        const pos = i * per;
        const li = Math.floor(pos / 64);
        const off = pos - li * 64;
        const v = BigInt(values[i]);
        longs[li] = (longs[li] | (v << BigInt(off))) & MASK64;
        if (off + per > 64) longs[li + 1] = (longs[li + 1] | (v >> BigInt(64 - off))) & MASK64;
      }
      return longs.map(v => BigInt.asIntN(64, v));
    }
  };
})();
