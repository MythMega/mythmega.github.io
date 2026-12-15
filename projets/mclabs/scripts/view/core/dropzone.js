// Dropzone block and file input binding.
(() => {
  const App = (window.MCSM ||= {});
  App.Dropzone = {
    html({ multiple = false, accept = '', hint = '', title = '' }) {
      const t = App.I18n.t;
      return `<label class="dropzone">
        <input type="file" class="dropzone-input" ${multiple ? 'multiple' : ''} accept="${accept}">
        <span class="dropzone-icon">${App.Icons.get('upload', 26)}</span>
        <span class="dropzone-title">${App.Html.esc(title || t('common.drop'))}</span>
        ${hint ? `<span class="dropzone-hint">${App.Html.esc(hint)}</span>` : ''}
        <span class="btn btn-secondary dropzone-btn">${App.Html.esc(t('common.browse'))}</span>
      </label>`;
    },
    bind(zone, onFiles) {
      const input = zone.querySelector('input[type="file"]');
      input.addEventListener('change', () => {
        const files = [...input.files];
        input.value = '';
        if (files.length) onFiles(files);
      });
      zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('is-drag'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-drag'));
      zone.addEventListener('drop', e => {
        e.preventDefault();
        zone.classList.remove('is-drag');
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(files);
      });
    }
  };
})();
