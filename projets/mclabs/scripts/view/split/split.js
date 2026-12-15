// Datapack / Structure / Split view.
(() => {
  const App = (window.MCSM ||= {});
  const Views = (App.Views ||= {});
  Views.split = {
    mount(el) {
      const t = App.I18n.t, esc = App.Html.esc, fmt = App.Format;
      let file = null;
      let structure = null;
      let busy = false;

      el.innerHTML = `<section class="tool">
        <p class="tool-desc">${esc(t('split.desc'))}</p>
        <div class="card">
          <div id="split-drop"></div>
          <div id="split-file"></div>
          <label class="field">
            <span>${esc(t('common.domain'))}</span>
            <input id="split-domain" type="text" placeholder="mon_datapack" autocomplete="off" spellcheck="false" maxlength="48" value="${esc(App.Storage.get('mcsm_split_domain', ''))}">
            <span class="hint">${esc(t('common.domainHint'))}</span>
          </label>
          <label class="field">
            <span>${esc(t('version.label'))}</span>
            <select id="split-version">
              <option value="1.21">${esc(t('version.121'))}</option>
              <option value="1.20">${esc(t('version.120'))}</option>
            </select>
          </label>
          <button type="button" class="btn btn-primary" id="split-run" disabled>${esc(t('split.run'))}</button>
          <div id="split-status"></div>
          <div id="split-result"></div>
        </div>
      </section>`;

      const drop = el.querySelector('#split-drop');
      const fileEl = el.querySelector('#split-file');
      const domainEl = el.querySelector('#split-domain');
      const versionEl = el.querySelector('#split-version');
      const runEl = el.querySelector('#split-run');
      const statusEl = el.querySelector('#split-status');
      const resultEl = el.querySelector('#split-result');
      versionEl.value = App.Pack.version(App.Storage.get('mcsm_split_version', App.Pack.DEFAULT_VERSION));

      drop.innerHTML = App.Dropzone.html({ accept: '.schem,.litematic,.nbt', hint: t('split.hint') });

      const setStatus = (type, msg) => {
        statusEl.className = 'status is-' + type;
        statusEl.textContent = msg;
      };
      const updateRun = () => { runEl.disabled = !structure || busy; };
      const summaryText = () => {
        const [sx, sy, sz] = structure.size;
        const gx = Math.max(1, Math.ceil(sx / 48));
        const gy = Math.max(1, Math.ceil(sy / 48));
        const gz = Math.max(1, Math.ceil(sz / 48));
        if (sx <= 48 && sy <= 48 && sz <= 48) return t('split.direct');
        return t('split.pieces', { n: gx * gy * gz, gx, gy, gz });
      };

      App.Dropzone.bind(drop, async added => {
        const next = added[0];
        if (!next) return;
        file = next;
        structure = null;
        resultEl.innerHTML = '';
        statusEl.className = '';
        statusEl.textContent = '';
        fileEl.innerHTML = `<div class="file-line">${App.Icons.get('split', 16)}<span class="file-name">${esc(next.name)}</span></div>`;
        updateRun();
        if (!App.Formats.isSupported(next.name)) {
          setStatus('error', t('converter.badFormat', { name: next.name }));
          return;
        }
        setStatus('working', t('split.processing'));
        try {
          const parsed = await App.Reader.parseFile(next);
          if (file !== next) return;
          structure = parsed;
          fileEl.innerHTML = `<div class="result-block">
            <div class="file-line">${App.Icons.get('split', 16)}<span class="file-name">${esc(next.name)}</span><span class="muted">${esc(fmt.dims(structure.size))}</span></div>
            <span class="badge ${summaryText() === t('split.direct') ? 'badge-ok' : 'badge-info'}">${esc(summaryText())}</span>
          </div>`;
          statusEl.className = '';
          statusEl.textContent = '';
        } catch (err) {
          setStatus('error', t('split.error') + ' ' + (err.message || ''));
        }
        updateRun();
      });

      domainEl.addEventListener('input', () => {
        domainEl.classList.remove('is-invalid');
        App.Storage.set('mcsm_split_domain', domainEl.value);
      });
      versionEl.addEventListener('change', () => {
        App.Storage.set('mcsm_split_version', versionEl.value);
      });

      runEl.addEventListener('click', async () => {
        if (!structure || busy) return;
        const domain = domainEl.value.trim();
        if (!App.BlankPack.validDomain(domain)) {
          domainEl.classList.add('is-invalid');
          setStatus('error', t('common.domainInvalid'));
          return;
        }
        domainEl.classList.remove('is-invalid');
        busy = true;
        updateRun();
        resultEl.innerHTML = '';
        setStatus('working', t('split.working'));
        try {
          const out = await App.SplitPack.build(structure, domain, file.name, versionEl.value);
          App.Download.bytes(out.fileName, out.zip, 'application/zip');
          App.Storage.set('mcsm_split_domain', domain);
          setStatus('ok', t('split.generated', { name: out.fileName }));
          const info = out.info;
          const lines = [];
          if (info.fits) lines.push(t('split.direct'));
          else lines.push(t('split.pieces', { n: info.pieces, gx: info.grid[0], gy: info.grid[1], gz: info.grid[2] }));
          for (const w of info.warnings) lines.push(t('split.warn.' + w));
          resultEl.innerHTML = `<div class="summary">
            <ul class="summary-list">${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>
            <div class="command-line"><span>${esc(t('split.command'))}</span><code>/place structure ${esc(info.structureId)}</code></div>
          </div>`;
        } catch (err) {
          setStatus('error', t('split.error') + ' ' + (err.message || ''));
        }
        busy = false;
        updateRun();
      });
    }
  };
})();
