// Build the split datapack zip: structure pieces, jigsaw pools and structure json.
(() => {
  const App = (window.MCSM ||= {});
  const { Pack, Writer, Formats, Format } = App;

  App.SplitPack = {
    async build(structure, domain, sourceName, version) {
      const ver = Pack.version(version);
      const cut = App.Split.cut(structure, sourceName);
      const entries = [Pack.text('pack.mcmeta', Pack.mcmeta(`Structure datapack ${domain}`, ver))];
      const structureName = Format.sanitize(Formats.base(sourceName));
      const structureDir = Pack.dirs(ver).structures;
      const warnings = [];

      if (!cut.fits) App.Jigsaw.inject(cut, domain);

      for (const piece of cut.pieces) {
        const bytes = await Writer.encode(piece.structure, 'nbt');
        entries.push(Pack.bin(`data/${domain}/${structureDir}/${piece.name}.nbt`, bytes));
        if (piece.parent === null) {
          entries.push(Pack.text(`data/${domain}/worldgen/template_pool/start_pool.json`, Pack.pool(domain, piece.name)));
        } else {
          entries.push(Pack.text(`data/${domain}/worldgen/template_pool/${piece.name}_pool.json`, Pack.pool(domain, piece.name)));
        }
      }

      const depth = cut.fits ? 1 : Math.min(7, cut.maxDepth + 1);
      if (!cut.fits && cut.maxDepth + 1 > 7) warnings.push('depth');
      if (structure.size[0] > 128 || structure.size[2] > 128) warnings.push('distance');

      entries.push(Pack.text(`data/${domain}/worldgen/structure/${structureName}.json`, Pack.structure(domain, depth)));
      const zip = Pack.zip(entries);
      return {
        zip,
        fileName: `${domain}.zip`,
        info: {
          fits: cut.fits,
          pieces: cut.pieces.length,
          grid: cut.grid,
          depth,
          maxDepth: cut.maxDepth,
          structureId: `${domain}:${structureName}`,
          warnings
        }
      };
    }
  };
})();
