// Block state string parsing and canonical form: minecraft:name[k=v,...].
(() => {
  const App = (window.MCSM ||= {});
  const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:structure_void']);
  const cache = new Map();

  function parse(state) {
    const raw = String(state).trim();
    let name = raw;
    let propsRaw = '';
    const start = raw.indexOf('[');
    if (start >= 0) {
      name = raw.slice(0, start);
      propsRaw = raw.slice(start + 1, raw.endsWith(']') ? raw.length - 1 : raw.length);
    }
    name = name.trim().toLowerCase();
    if (!name.includes(':')) name = 'minecraft:' + name;
    const props = new Map();
    if (propsRaw) {
      for (const part of propsRaw.split(',')) {
        const eq = part.indexOf('=');
        if (eq < 0) continue;
        props.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
      }
    }
    return { name, props };
  }

  function format({ name, props }) {
    if (!props.size) return name;
    const keys = [...props.keys()].sort();
    return `${name}[${keys.map(k => `${k}=${props.get(k)}`).join(',')}]`;
  }

  App.State = {
    parse,
    canonical(state) {
      let out = cache.get(state);
      if (out === undefined) {
        out = format(parse(state));
        cache.set(state, out);
      }
      return out;
    },
    isAir(state) {
      return AIR.has(parse(state).name);
    }
  };
})();
