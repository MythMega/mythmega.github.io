// Datapack / Blank view with local save, export and import of the config.
(() => {
  const App = (window.MCSM ||= {});
  const Views = (App.Views ||= {});
  const KEY = 'mcsm_blank_config';

  Views.blank = {
    mount(el) {
      const t = App.I18n.t, esc = App.Html.esc;
      const saved = App.Storage.get(KEY, null);
      let config = App.BlankPack.normalize(saved && typeof saved === 'object' ? saved : {});

      el.innerHTML = `<section class="tool">
        <p class="tool-desc">${esc(t('blank.desc'))}</p>
        <div class="card">
          <label class="field">
            <span>${esc(t('common.domain'))}</span>
            <input id="blank-domain" type="text" placeholder="mon_datapack" autocomplete="off" spellcheck="false" maxlength="48">
            <span class="hint">${esc(t('common.domainHint'))}</span>
          </label>
          <label class="field">
            <span>${esc(t('version.label'))}</span>
            <select id="blank-version">
              <option value="1.21">${esc(t('version.121'))}</option>
              <option value="1.20">${esc(t('version.120'))}</option>
            </select>
          </label>
          <div class="checks">
            <label class="check">
              <input type="checkbox" id="blank-loop">
              <span class="check-body"><strong>loop</strong><small>${esc(t('blank.loopHint'))}</small></span>
            </label>
            <label class="check">
              <input type="checkbox" id="blank-load">
              <span class="check-body"><strong>load</strong><small>${esc(t('blank.loadHint'))}</small></span>
            </label>
          </div>
          <div class="loops" id="blank-loops" hidden>
            <div class="loops-head">
              <div class="loops-title"><strong>${esc(t('blank.loops'))}</strong><span class="hint">${esc(t('blank.loopsHint'))}</span></div>
              <button type="button" class="btn btn-secondary btn-sm" id="blank-add">+ ${esc(t('blank.addLoop'))}</button>
            </div>
            <div id="blank-loop-list"></div>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-primary" id="blank-run">${esc(t('blank.generate'))}</button>
            <button type="button" class="btn btn-secondary" id="blank-export">${esc(t('blank.export'))}</button>
            <label class="btn btn-secondary file-btn">${esc(t('blank.import'))}<input type="file" id="blank-import" accept=".json,application/json" hidden></label>
          </div>
          <div id="blank-status"></div>
          <div id="blank-result"></div>
        </div>
      </section>`;

      const domainEl = el.querySelector('#blank-domain');
      const versionEl = el.querySelector('#blank-version');
      const loopEl = el.querySelector('#blank-loop');
      const loadEl = el.querySelector('#blank-load');
      const loopsEl = el.querySelector('#blank-loops');
      const listEl = el.querySelector('#blank-loop-list');
      const addEl = el.querySelector('#blank-add');
      const runEl = el.querySelector('#blank-run');
      const exportEl = el.querySelector('#blank-export');
      const importEl = el.querySelector('#blank-import');
      const statusEl = el.querySelector('#blank-status');
      const resultEl = el.querySelector('#blank-result');

      const setStatus = (type, msg) => {
        statusEl.className = 'status is-' + type;
        statusEl.textContent = msg;
      };
      const save = () => App.Storage.set(KEY, config);
      const loopsActive = () => loopEl.checked && loadEl.checked;

      function renderLoops() {
        const units = [['s', t('unit.seconds')], ['m', t('unit.minutes')], ['h', t('unit.hours')]];
        if (!config.loops.length) {
          listEl.innerHTML = `<p class="hint">${esc(t('blank.noLoops'))}</p>`;
          return;
        }
        listEl.innerHTML = config.loops.map((loop, i) => `
          <div class="loop-row" data-i="${i}">
            <input type="number" class="loop-value" min="1" max="99999" value="${esc(loop.value)}" aria-label="${esc(t('blank.value'))}">
            <select class="loop-unit" aria-label="${esc(t('blank.unit'))}">
              ${units.map(([u, label]) => `<option value="${u}" ${loop.unit === u ? 'selected' : ''}>${esc(label)}</option>`).join('')}
            </select>
            <button type="button" class="icon-btn loop-remove" title="${esc(t('common.remove'))}" aria-label="${esc(t('common.remove'))}">×</button>
          </div>`).join('');
      }

      function sync() {
        domainEl.value = config.domain;
        versionEl.value = App.Pack.version(config.version);
        loopEl.checked = config.loop;
        loadEl.checked = config.load;
        loopsEl.hidden = !loopsActive();
        renderLoops();
      }

      domainEl.addEventListener('input', () => {
        config.domain = domainEl.value;
        domainEl.classList.remove('is-invalid');
        save();
      });
      versionEl.addEventListener('change', () => {
        config.version = versionEl.value;
        save();
      });
      loopEl.addEventListener('change', () => {
        config.loop = loopEl.checked;
        loopsEl.hidden = !loopsActive();
        save();
      });
      loadEl.addEventListener('change', () => {
        config.load = loadEl.checked;
        loopsEl.hidden = !loopsActive();
        save();
      });
      addEl.addEventListener('click', () => {
        config.loops.push({ value: 30, unit: 's' });
        renderLoops();
        save();
      });
      listEl.addEventListener('input', e => {
        const row = e.target.closest('.loop-row');
        if (!row) return;
        const loop = config.loops[Number(row.dataset.i)];
        if (!loop) return;
        if (e.target.classList.contains('loop-value')) loop.value = e.target.value;
        save();
      });
      listEl.addEventListener('change', e => {
        const row = e.target.closest('.loop-row');
        if (!row) return;
        const loop = config.loops[Number(row.dataset.i)];
        if (loop && e.target.classList.contains('loop-unit')) {
          loop.unit = e.target.value;
          save();
        }
      });
      listEl.addEventListener('click', e => {
        const btn = e.target.closest('.loop-remove');
        if (!btn) return;
        const row = btn.closest('.loop-row');
        config.loops.splice(Number(row.dataset.i), 1);
        renderLoops();
        save();
      });

      runEl.addEventListener('click', () => {
        const cfg = {
          domain: domainEl.value.trim(),
          version: versionEl.value,
          loop: loopEl.checked,
          load: loadEl.checked,
          loops: config.loops
        };
        if (!App.BlankPack.validDomain(cfg.domain)) {
          domainEl.classList.add('is-invalid');
          setStatus('error', t('common.domainInvalid'));
          return;
        }
        domainEl.classList.remove('is-invalid');
        if (cfg.loop && cfg.load) {
          for (const loop of cfg.loops) {
            const value = Number(loop.value);
            if (!Number.isInteger(value) || value < 1) {
              setStatus('error', t('blank.loopValueInvalid'));
              return;
            }
          }
        }
        try {
          const files = App.BlankPack.files(cfg);
          const out = App.BlankPack.build(cfg);
          App.Download.bytes(out.fileName, out.zip, 'application/zip');
          config = App.BlankPack.normalize(cfg);
          domainEl.value = config.domain;
          renderLoops();
          save();
          setStatus('ok', t('blank.generated', { name: out.fileName, n: out.fileCount }));
          resultEl.innerHTML = `<ul class="file-list is-compact">${files.entries.map(entry => `<li><code>${esc(entry.path)}</code></li>`).join('')}</ul>`;
        } catch (err) {
          setStatus('error', t('blank.error') + ' ' + (err.message || ''));
        }
      });

      exportEl.addEventListener('click', () => {
        const cfg = App.BlankPack.normalize({
          domain: domainEl.value.trim(),
          version: versionEl.value,
          loop: loopEl.checked,
          load: loadEl.checked,
          loops: config.loops
        });
        App.Download.text((cfg.domain || 'datapack') + '.config.json', JSON.stringify(cfg, null, 2) + '\n', 'application/json');
        setStatus('ok', t('blank.saved'));
      });

      importEl.addEventListener('change', async () => {
        const file = importEl.files[0];
        importEl.value = '';
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          if (!parsed || typeof parsed !== 'object' || typeof parsed.domain !== 'string') throw new Error('bad config');
          config = App.BlankPack.normalize(parsed);
          domainEl.classList.remove('is-invalid');
          resultEl.innerHTML = '';
          sync();
          save();
          setStatus('ok', t('blank.imported'));
        } catch (err) {
          setStatus('error', t('blank.invalid'));
        }
      });

      sync();
    }
  };
})();
