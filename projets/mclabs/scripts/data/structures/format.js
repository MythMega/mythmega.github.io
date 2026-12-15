// Supported structure extensions and pitfalls.
(() => {
  const App = (window.MCSM ||= {});
  App.Formats = {
    supported: ['schem', 'nbt', 'litematic'],
    ext(name) {
      const m = /\.([a-z0-9]+)$/i.exec(name || '');
      return m ? m[1].toLowerCase() : '';
    },
    isSupported(name) {
      return this.supported.includes(this.ext(name));
    },
    base(name) {
      return String(name || '').replace(/\.[^.]+$/, '');
    }
  };
})();
