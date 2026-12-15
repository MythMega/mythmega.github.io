// Optimizer view: trim empty layers and download.
(() => {
  const App = (window.MCSM ||= {});
  const Views = (App.Views ||= {});
  Views.optimizer = {
    mount(el) {
      const t = App.I18n.t, esc = App.Html.esc, fmt = App.Format;
      let current = null;

      el.innerHTML = `<section class="tool">
        <p class="tool-desc">${esc(t('optimizer.desc'))}</p>
        <div class="card">
          <div id="opt-drop"></div>
          <div id="opt-panel"></div>
        </div>
      </section>`;

      const drop = el.querySelector('#opt-drop');
      const panel = el.querySelector('#opt-panel');
      drop.innerHTML = App.Dropzone.html({ accept: '.schem,.nbt,.litematic', hint: t('optimizer.hint') });

      const setStatus = (node, type, msg) => {
        node.className = 'status is-' + type;
        node.textContent = msg;
      };

      function renderResult() {
        const r = current.result;
        const removed = t('optimizer.removed', { x: r.removed[0], y: r.removed[1], z: r.removed[2] });
        panel.innerHTML = `<div class="result-block">
          <div class="file-line">${App.Icons.get('optimizer', 16)}<span class="file-name">${esc(current.file.name)}</span></div>
          <div class="size-compare">
            <div class="size-box">
              <span class="size-label">${esc(t('optimizer.before'))}</span>
              <strong>${esc(fmt.dims(r.before))}</strong>
              <span class="muted">${esc(t('optimizer.blocks', { n: fmt.volume(r.before) }))}</span>
            </div>
            <span class="size-arrow">→</span>
            <div class="size-box is-after">
              <span class="size-label">${esc(t('optimizer.after'))}</span>
              <strong>${esc(fmt.dims(r.after))}</strong>
              <span class="muted">${esc(t('optimizer.blocks', { n: fmt.volume(r.after) }))}</span>
            </div>
          </div>
          <p class="muted">${esc(r.changed ? removed : t('optimizer.noChange'))}</p>
          <button type="button" class="btn btn-primary" id="opt-download" ${r.changed ? '' : 'disabled'}>${esc(t('optimizer.run'))}</button>
          <div id="opt-status"></div>
        </div>`;

        panel.querySelector('#opt-download').addEventListener('click', async () => {
          if (!current) return;
          const btn = panel.querySelector('#opt-download');
          const status = panel.querySelector('#opt-status');
          btn.disabled = true;
          setStatus(status, 'working', t('optimizer.processing'));
          try {
            const bytes = await App.Writer.encode(current.result.structure, current.format);
            App.Download.bytes(current.name, bytes);
            setStatus(status, 'ok', t('optimizer.downloaded', { name: current.name }));
          } catch (err) {
            setStatus(status, 'error', t('optimizer.error') + ' ' + (err.message || ''));
          }
          btn.disabled = !current.result.changed;
        });
      }

      App.Dropzone.bind(drop, async added => {
        const file = added[0];
        if (!file) return;
        current = null;
        if (!App.Formats.isSupported(file.name)) {
          panel.innerHTML = `<div class="status is-error">${esc(t('converter.badFormat', { name: file.name }))}</div>`;
          return;
        }
        panel.innerHTML = `<div class="status is-working">${esc(t('optimizer.processing'))}</div>`;
        try {
          const structure = await App.Reader.parseFile(file);
          const result = App.Trim.run(structure);
          const format = structure.format || App.Formats.ext(file.name);
          current = {
            file,
            format,
            result,
            name: App.Formats.base(file.name) + '_optimized' + App.Writer.EXT[format]
          };
          renderResult();
        } catch (err) {
          panel.innerHTML = `<div class="status is-error">${esc(t('optimizer.error'))} ${esc(err.message || '')}</div>`;
        }
      });
    }
  };
})();
