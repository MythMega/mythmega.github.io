// Converter view.
(() => {
  const App = (window.MCSM ||= {});
  const Views = (App.Views ||= {});
  Views.converter = {
    mount(el) {
      const t = App.I18n.t, esc = App.Html.esc, fmt = App.Format;
      let files = [];

      el.innerHTML = `<section class="tool">
        <p class="tool-desc">${esc(t('converter.desc'))}</p>
        <div class="card">
          <div id="conv-drop"></div>
          <ul class="file-list" id="conv-files" hidden></ul>
          <div class="row">
            <label class="field">
              <span>${esc(t('converter.target'))}</span>
              <select id="conv-target">
                <option value="nbt">.nbt</option>
                <option value="schem">.schem</option>
                <option value="litematic">.litematic</option>
              </select>
            </label>
            <button type="button" class="btn btn-primary" id="conv-run" disabled>${esc(t('converter.run'))}</button>
          </div>
          <p class="note" id="conv-note" hidden>${esc(t('converter.experimental'))}</p>
          <div id="conv-status"></div>
          <ul class="result-list" id="conv-results"></ul>
        </div>
      </section>`;

      const drop = el.querySelector('#conv-drop');
      drop.innerHTML = App.Dropzone.html({
        multiple: true,
        accept: '.schem,.nbt,.litematic',
        hint: t('converter.hint'),
        title: t('common.dropMulti')
      });
      const listEl = el.querySelector('#conv-files');
      const targetEl = el.querySelector('#conv-target');
      const runEl = el.querySelector('#conv-run');
      const noteEl = el.querySelector('#conv-note');
      const statusEl = el.querySelector('#conv-status');
      const resultsEl = el.querySelector('#conv-results');

      const setStatus = (type, msg) => {
        statusEl.className = 'status is-' + type;
        statusEl.textContent = msg;
      };

      function renderFiles() {
        listEl.hidden = files.length === 0;
        runEl.disabled = files.length === 0;
        listEl.innerHTML = files.map((f, i) => `
          <li class="file-row">
            <span class="file-name">${esc(f.name)}</span>
            <span class="muted">${esc(fmt.bytes(f.size))}</span>
            <button type="button" class="icon-btn" data-remove="${i}" title="${esc(t('common.remove'))}" aria-label="${esc(t('common.remove'))}">×</button>
          </li>`).join('');
      }

      function renderResults(results) {
        resultsEl.innerHTML = results.map(r => {
          if (r.error) {
            return `<li class="result-row is-error"><span class="result-name">${esc(r.name)}</span><span class="badge badge-error">${esc(r.error)}</span></li>`;
          }
          return `<li class="result-row">
            <span class="result-name">${esc(r.source)} → ${esc(r.name)}</span>
            <span class="muted">${esc(fmt.dims(r.size))}</span>
            ${r.experimental ? `<span class="badge badge-warn">${esc(t('converter.experimental'))}</span>` : ''}
          </li>`;
        }).join('');
      }

      const syncNote = () => { noteEl.hidden = targetEl.value !== 'nbt'; };

      App.Dropzone.bind(drop, added => {
        files.push(...added);
        resultsEl.innerHTML = '';
        statusEl.className = '';
        statusEl.textContent = '';
        renderFiles();
      });

      listEl.addEventListener('click', e => {
        const btn = e.target.closest('[data-remove]');
        if (!btn) return;
        files.splice(Number(btn.dataset.remove), 1);
        resultsEl.innerHTML = '';
        renderFiles();
      });

      targetEl.addEventListener('change', syncNote);

      runEl.addEventListener('click', async () => {
        if (!files.length) return;
        runEl.disabled = true;
        resultsEl.innerHTML = '';
        setStatus('working', t('converter.working'));
        const target = targetEl.value;
        const results = [];
        const entries = [];
        for (const file of files) {
          if (!App.Formats.isSupported(file.name)) {
            results.push({ name: file.name, error: t('converter.badFormat', { name: file.name }) });
            continue;
          }
          try {
            const res = await App.Converter.convert(file, target);
            results.push({ source: file.name, ...res });
            entries.push({ path: res.name, data: res.bytes });
          } catch (err) {
            results.push({ name: file.name, error: err.message || t('optimizer.error') });
          }
        }
        renderResults(results);
        const ok = results.filter(r => !r.error);
        if (ok.length === 1) App.Download.bytes(ok[0].name, ok[0].bytes);
        else if (ok.length > 1) {
          App.Download.bytes(t('converter.zipName', { format: target }), App.Zip.create(entries), 'application/zip');
        }
        if (ok.length) setStatus('ok', t('converter.done', { n: ok.length }));
        else setStatus('error', t('converter.none'));
        runEl.disabled = files.length === 0;
      });

      syncNote();
      renderFiles();
    }
  };
})();
