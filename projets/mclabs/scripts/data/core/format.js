// Small formatting and naming helpers.
(() => {
  const App = (window.MCSM ||= {});
  App.Format = {
    bytes(n) {
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1048576).toFixed(2) + ' MB';
    },
    dims(size) {
      return `${size[0]}×${size[1]}×${size[2]}`;
    },
    volume(size) {
      return size[0] * size[1] * size[2];
    },
    sanitize(s) {
      return String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'structure';
    }
  };
})();
