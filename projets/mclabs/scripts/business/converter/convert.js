// Convert one structure file to a target format.
(() => {
  const App = (window.MCSM ||= {});
  App.Converter = {
    async convert(file, target) {
      const structure = await App.Reader.parseFile(file);
      const bytes = await App.Writer.encode(structure, target);
      const name = App.Formats.base(file.name) + App.Writer.EXT[target];
      const experimental = target === 'nbt' && structure.size.some(v => v > 48);
      return { name, bytes, size: structure.size, experimental };
    }
  };
})();
