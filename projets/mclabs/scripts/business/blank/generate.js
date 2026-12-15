// Build a blank datapack: pack.mcmeta, tick/load tags and custom loops.
(() => {
  const App = (window.MCSM ||= {});
  const { Pack } = App;
  const UNITS = {
    s: { ticks: 20, word: 'seconds' },
    m: { ticks: 1200, word: 'minutes' },
    h: { ticks: 72000, word: 'hours' }
  };

  App.BlankPack = {
    UNITS,
    validDomain(domain) {
      return /^[a-z0-9]+$/.test(domain || '');
    },
    normalize(config) {
      const loops = Array.isArray(config.loops) ? config.loops : [];
      return {
        domain: String(config.domain || ''),
        version: Pack.version(config.version),
        loop: !!config.loop,
        load: !!config.load,
        loops: loops.map(l => ({
          value: Math.max(1, Math.min(99999, parseInt(l.value, 10) || 1)),
          unit: UNITS[l.unit] ? l.unit : 's'
        }))
      };
    },
    files(config) {
      const cfg = this.normalize(config);
      const domain = cfg.domain;
      const dirs = Pack.dirs(cfg.version);
      const entries = [Pack.text('pack.mcmeta', Pack.mcmeta(`Datapack ${domain}`, cfg.version))];
      const activeLoops = cfg.loop && cfg.load ? cfg.loops : [];
      const seen = new Set();

      let loopText = '# Loop -> write here all the command to execute every ticks\n';
      let loadText = '# Loop -> write here all the command to execute at starts\n';

      for (const loop of activeLoops) {
        const key = `${loop.value}${loop.unit}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const unit = UNITS[loop.unit];
        const ticks = loop.value * unit.ticks;
        const objective = `var_${domain}_loop_${key}`;
        loadText += `scoreboard objectives add ${objective} dummy "Loop timing ${key}"\n`;
        loopText += `\n#increment loop ${key}\nscoreboard players add progress_loop ${objective} 1\n\n` +
          `# check if loop ${key} goal reached\nexecute if score progress_loop ${objective} matches ${ticks}.. run function ${domain}:loop/${key}.mcfunction\n\n` +
          `#reset loop ${key}\nexecute if score progress_loop ${objective} matches ${ticks}.. run scoreboard players set progress_loop ${objective} 0\n`;
        entries.push(Pack.text(`data/${domain}/${dirs.functions}/loop/${key}.mcfunction`,
          `# insert here all functions every ${loop.value} ${unit.word}\n`));
      }

      if (cfg.loop) {
        entries.push(Pack.text(`data/minecraft/${dirs.tags}/tick.json`, Pack.tag(domain, 'loop')));
        entries.push(Pack.text(`data/${domain}/${dirs.functions}/loop.mcfunction`, loopText));
      }
      if (cfg.load) {
        entries.push(Pack.text(`data/minecraft/${dirs.tags}/load.json`, Pack.tag(domain, 'load')));
        entries.push(Pack.text(`data/${domain}/${dirs.functions}/load.mcfunction`, loadText));
      }
      return { entries, fileCount: entries.length };
    },
    build(config) {
      const result = this.files(config);
      return {
        zip: Pack.zip(result.entries),
        fileName: `${this.normalize(config).domain}.zip`,
        fileCount: result.fileCount
      };
    }
  };
})();
