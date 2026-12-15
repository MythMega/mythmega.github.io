// Datapack text/file builders shared by Split and Blank.
// Minecraft 1.21+ renames datapack folders and files to lowercase singular:
// functions -> function, tags/functions -> tags/function, advancements -> advancement,
// recipes -> recipe, loot_tables -> loot_table, predicates -> predicate,
// item_modifiers -> item_modifier, structures -> structure.
(() => {
  const App = (window.MCSM ||= {});
  const encoder = new TextEncoder();
  // 1.21+ uses singular folder names; 1.20.6 and lower keep plural.
  const VERSIONS = {
    '1.21': {
      format: 127,
      dirs: { functions: 'function', tags: 'tags/function', structures: 'structure' }
    },
    '1.20': {
      format: 15,
      dirs: { functions: 'functions', tags: 'tags/functions', structures: 'structures' }
    }
  };

  App.Pack = {
    DEFAULT_VERSION: '1.21',
    version(value) { return VERSIONS[value] ? value : this.DEFAULT_VERSION; },
    dirs(version) { return VERSIONS[this.version(version)].dirs; },
    text(path, content) { return { path, data: encoder.encode(content) }; },
    bin(path, bytes) { return { path, data: bytes }; },
    json(obj) { return JSON.stringify(obj, null, 2) + '\n'; },
    mcmeta(description, version) {
      return this.json({ pack: { pack_format: VERSIONS[this.version(version)].format, description } });
    },
    tag(domain, fn) {
      return this.json({ values: [`${domain}:${fn}`] });
    },
    pool(domain, piece) {
      return this.json({
        fallback: 'minecraft:empty',
        elements: [{
          weight: 1,
          element: {
            element_type: 'minecraft:single_pool_element',
            location: `${domain}:${piece}`,
            projection: 'rigid',
            processors: 'minecraft:empty'
          }
        }]
      });
    },
    structure(domain, depth) {
      return this.json({
        type: 'minecraft:jigsaw',
        biomes: 'minecraft:plains',
        step: 'surface_structures',
        spawn_overrides: {},
        terrain_adaptation: 'none',
        start_pool: `${domain}:start_pool`,
        size: depth,
        start_height: { absolute: 0 },
        use_expansion_hack: false
      });
    },
    zip(entries) { return App.Zip.create(entries); }
  };
})();
