/**
 * Parcours de bout en bout de l’éditeur de sauvegarde (`admin.html`).
 *
 * Le mot de passe réel n’est pas connu des tests : le déverrouillage passe par
 * un faux `crypto.subtle.digest` qui renvoie directement l’empreinte attendue.
 * Cette empreinte n’est jamais recopiée ici : elle est lue à l’exécution (voir
 * `unlockPrelude`). Le verrou lui-même (mot de passe faux refusé) reste couvert
 * par `tests/browser-cases.mjs`.
 */

/**
 * Déverrouillage de l’éditeur, sous forme de code injecté en tête du `setup`.
 *
 * L’empreinte est lue à l’exécution : liaison globale `PASSWORD_HASH` si la page
 * l’expose, sinon directement dans `js/admin/admin-page.js` (d’où vient la
 * constante). Un mot de passe changé est donc suivi automatiquement, et si
 * l’empreinte devient introuvable l’état porte `error` : la première
 * vérification échoue en citant ce message au lieu d’un « undefined » obscur.
 */
function unlockPrelude(stateName) {
  return `
  if (window.${stateName}) return;
  const password = document.getElementById('adminPassword');
  if (!password) return;
  window.${stateName} = { pending: true };
  const readPasswordHash = async () => {
    if (typeof PASSWORD_HASH === 'string' && /^[0-9a-f]{64}$/i.test(PASSWORD_HASH)) return PASSWORD_HASH;
    try {
      const response = await fetch('js/admin/admin-page.js', { cache: 'no-store' });
      // La déclaration elle-même : pas une mention en commentaire ni un
      // identifiant plus long (DEV_PASSWORD_HASH, par exemple).
      const found = (await response.text()).match(/(?:const|let|var)\\s+PASSWORD_HASH\\s*=\\s*'([0-9a-f]{64})'/i);
      if (found) return found[1];
    } catch (error) { /* remonté par le message ci-dessous */ }
    return '';
  };
  const hex = await readPasswordHash();
  if (!hex) {
    window.${stateName} = {
      error: 'Déverrouillage impossible : empreinte du mot de passe admin introuvable (ni PASSWORD_HASH global, ni constante dans js/admin/admin-page.js).',
      unlocked: false, modules: -1, statusText: '', status: '', edited: null, editedResults: null, hashOk: false, downloadStatus: '', header: '', actionsHidden: false
    };
    return;
  }
  const bytes = Uint8Array.from(hex.match(/../g).map((part) => parseInt(part, 16)));
  Object.defineProperty(crypto, 'subtle', { configurable: true, value: { digest: async () => bytes.buffer } });
  password.value = 'e2e';
  document.getElementById('adminGateBtn').click();
  await new Promise((r) => setTimeout(r, 600));
`;
}

const MODULE_JOURNEY = {
  name: 'éditeur de sauvegarde — lecture, normalisation et re-signature',
  page: '/admin.html',
  settle: `typeof PokefeetSaveEditor === 'object'`,
  checks: [
    {
      name: 'une sauvegarde signée est lue et son hash vérifié',
      expression: `(() => {
        const results = [{ outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 1 }, { outcome: 'fail', attempts: 5 }];
        const json = JSON.stringify({ account: { uuid: '11111111-1111-4111-8111-111111111111' }, daily: { '2026-04-01': { score: 18, results } }, weekly: {}, best: 7, marathon: { bestScore: 7, bestStreak: 3 }, challenges: {}, purchases: [], profile: null });
        const text = PokefeetSaveEditor.HEADER + '\\nExported: 2026-04-02T00:00:00.000Z\\n---DATA---\\n' + json + '\\n---HASH---\\n' + PokefeetSaveEditor.hash(json) + '\\n';
        const parsed = PokefeetSaveEditor.parse(text);
        return { ok: parsed.ok && parsed.hashOk && parsed.payload.daily['2026-04-01'].score === 18, detail: parsed.ok ? 'hash ' + (parsed.hashOk ? 'valide' : 'invalide') : parsed.error };
      })()`
    },
    {
      name: 'un hash qui ne correspond plus est signalé',
      expression: `(() => {
        const json = JSON.stringify({ daily: { '2026-04-01': { score: 10, results: [] } } });
        const text = PokefeetSaveEditor.HEADER + '\\n---DATA---\\n' + json + '\\n---HASH---\\ndeadbeef\\n';
        const parsed = PokefeetSaveEditor.parse(text);
        return { ok: parsed.ok && parsed.hashOk === false && parsed.computedHash === PokefeetSaveEditor.hash(json), detail: 'déclaré ' + parsed.declaredHash + ' / calculé ' + parsed.computedHash };
      })()`
    },
    {
      name: 'une save incomplète est normalisée sans planter',
      expression: `(() => {
        const parsed = PokefeetSaveEditor.parse(PokefeetSaveEditor.serialize({ daily: { '2026-04-03': { score: 12, results: [] } } }));
        const payload = parsed.payload;
        return { ok: parsed.ok && payload.account === null && payload.marathon.bestScore === null && payload.purchases.length === 0 && payload.daily['2026-04-03'].score === 12, detail: JSON.stringify(payload).slice(0, 120) };
      })()`
    },
    {
      name: 'une sauvegarde modifiée est re-signée au téléchargement',
      expression: `(() => {
        const payload = { daily: { '2026-04-01': { score: 30, results: [{ outcome: 'win', attempts: 0 }] } }, weekly: {}, challenges: {}, purchases: [] };
        const text = PokefeetSaveEditor.serialize(payload, '2026-04-04T00:00:00.000Z');
        const parsed = PokefeetSaveEditor.parse(text);
        const name = PokefeetSaveEditor.fileName('2026-04-04T00:00:00.000Z');
        return { ok: text.indexOf('2026-04-04') !== -1 && parsed.hashOk && parsed.payload.daily['2026-04-01'].score === 30 && /^pokefeet_save_2026-04-04T00-00-00\\.txt$/.test(name), detail: name };
      })()`
    },
    {
      name: 'les codes de résultat et le score se correspondent',
      expression: `(() => {
        const code = PokefeetSaveEditor.codeFromResults([{ outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 1 }, { outcome: 'fail', attempts: 5 }]);
        const results = PokefeetSaveEditor.resultsFromCode('gyr', 3);
        const score = PokefeetSaveEditor.scoreFromResults(results);
        return { ok: code === 'gyr' && results[0].attempts === 0 && results[1].attempts === 1 && results[2].outcome === 'fail' && score === 18, detail: code + ' · ' + score + ' points' };
      })()`
    },
    {
      name: 'une sauvegarde tronquée est refusée avec un message',
      expression: `(() => {
        const missingData = PokefeetSaveEditor.parse('POKEFEET_SAVE v3\\nrien');
        const badJson = PokefeetSaveEditor.parse('POKEFEET_SAVE v3\\n---DATA---\\n{nope}\\n---HASH---\\nabc');
        return { ok: missingData.ok === false && /DATA/.test(missingData.error) && badJson.ok === false && /JSON/.test(badJson.error), detail: missingData.error + ' / ' + badJson.error };
      })()`
    }
  ]
};

const UNLOCK_EDIT_DOWNLOAD_JOURNEY = {
  name: 'éditeur de sauvegarde — déverrouillage, édition d’un score et téléchargement',
  page: '/admin.html',
  settle: `!!(window.__e2eEditor && !window.__e2eEditor.pending)`,
  setup: `(async () => {
    ${unlockPrelude('__e2eEditor')}
    const unlocked = document.getElementById('adminOverlay').hidden === true && document.getElementById('adminApp').hidden === false;
    const results = [{ outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 1 }, { outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 0 }];
    const json = JSON.stringify({
      account: { uuid: '11111111-1111-4111-8111-111111111111' },
      daily: { '2026-04-01': { score: 48, results } },
      weekly: {},
      best: 12,
      marathon: { bestScore: 12, bestStreak: 2 },
      challenges: {},
      purchases: [],
      profile: {
        icon: 'default',
        purchases: [],
        pokefav: { index: '25', shiny: false },
        pokefavLayout: { zoom: false, spriteZoom: true, front: null, x: null, y: null }
      }
    });
    const text = PokefeetSaveEditor.HEADER + '\\nExported: 2026-04-02T00:00:00.000Z\\n---DATA---\\n' + json + '\\n---HASH---\\n' + PokefeetSaveEditor.hash(json) + '\\n';
    document.getElementById('adminPaste').value = text;
    document.getElementById('adminLoadPaste').click();
    await new Promise((r) => setTimeout(r, 700));
    const modules = document.getElementById('adminModules').children.length;
    const statusText = document.getElementById('adminStatus').textContent.trim();
    const cards = Array.from(document.querySelectorAll('#adminModules .admin-module'));
    const dailyCard = cards.find((card) => { const title = card.querySelector('h2'); return !!title && title.textContent.trim() === 'Daily'; });
    const profileCard = cards.find((card) => { const title = card.querySelector('h2'); return !!title && title.textContent.trim() === 'Photo de profil'; });
    const layoutSelects = profileCard ? Array.from(profileCard.querySelectorAll('select')) : [];
    const layoutBefore = layoutSelects.map((select) => select.value);
    // Listes : plan, position horizontale, position verticale.
    if (layoutSelects[1]) {
      layoutSelects[1].value = '2';
      layoutSelects[1].dispatchEvent(new Event('change', { bubbles: true }));
    }
    const numberInput = dailyCard ? dailyCard.querySelector('input[type="number"]') : null;
    if (numberInput) {
      numberInput.value = '30';
      numberInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const downloads = [];
    const originalCreate = URL.createObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = function (blob) { blob.text().then((value) => downloads.push(value)); return originalCreate.call(URL, blob); };
    HTMLAnchorElement.prototype.click = function () {};
    document.getElementById('adminDownload').click();
    await new Promise((r) => setTimeout(r, 800));
    HTMLAnchorElement.prototype.click = originalClick;
    URL.createObjectURL = originalCreate;
    const out = downloads[0] || '';
    const parsed = out ? PokefeetSaveEditor.parse(out) : { ok: false };
    window.__e2eEditor = {
      unlocked: unlocked,
      modules: modules,
      statusText: statusText,
      edited: parsed.ok ? parsed.payload.daily['2026-04-01'].score : null,
      editedResults: parsed.ok ? parsed.payload.daily['2026-04-01'].results.length : null,
      hashOk: Boolean(parsed.ok && parsed.hashOk),
      downloadStatus: document.getElementById('adminDownloadStatus').textContent.trim(),
      layoutBefore: layoutBefore,
      layoutAfter: parsed.ok && parsed.payload.profile ? parsed.payload.profile.pokefavLayout : null,
      header: out.slice(0, 16)
    };
  })()`,
  checks: [
    {
      name: 'le bon mot de passe ouvre l’éditeur avec ses sept modules',
      expression: `(() => { const state = window.__e2eEditor; if (state.error) return { ok: false, detail: state.error }; return { ok: state.unlocked && state.modules === 7, detail: 'déverrouillé ' + state.unlocked + ' · ' + state.modules + ' module(s)' }; })()`
    },
    {
      name: 'la sauvegarde collée est reconnue valide',
      expression: `(() => { const state = window.__e2eEditor; return { ok: /hash valide/.test(state.statusText), detail: state.statusText }; })()`
    },
    {
      name: 'le score saisi est repris dans la sauvegarde téléchargée',
      expression: `(() => { const state = window.__e2eEditor; return { ok: state.edited === 30, detail: 'score enregistré : ' + state.edited }; })()`
    },
    {
      name: 'le fichier téléchargé est re-signé et garde ses manches',
      expression: `(() => { const state = window.__e2eEditor; return { ok: state.hashOk && state.header.slice(0, 16) === PokefeetSaveEditor.HEADER && state.editedResults === 5, detail: state.header + ' · hash ' + (state.hashOk ? 'valide' : 'invalide') + ' · ' + state.editedResults + ' manche(s)' }; })()`
    },
    {
      name: 'l’interface confirme le téléchargement',
      expression: `(() => { const state = window.__e2eEditor; return { ok: /^Téléchargé/.test(state.downloadStatus) && /re-signé/.test(state.downloadStatus), detail: state.downloadStatus }; })()`
    },
    {
      name: 'l’éditeur admin expose et écrit la mise en page du favori',
      expression: `(() => { const state = window.__e2eEditor; const before = state.layoutBefore || []; const after = state.layoutAfter; return { ok: before.length === 3 && before[0] === 'auto' && before[1] === 'auto' && !!after && after.x === 2 && after.y === null && after.zoom === false && after.spriteZoom === true && after.front === null, detail: 'listes ' + JSON.stringify(before) + ' · ' + JSON.stringify(after) }; })()`
    }
  ]
};

const INVALID_PASTE_JOURNEY = {
  name: 'éditeur de sauvegarde — texte invalide refusé',
  page: '/admin.html',
  settle: `!!(window.__e2eEditorInvalid && !window.__e2eEditorInvalid.pending)`,
  setup: `(async () => {
    ${unlockPrelude('__e2eEditorInvalid')}
    document.getElementById('adminPaste').value = 'ceci n’est pas une sauvegarde';
    document.getElementById('adminLoadPaste').click();
    await new Promise((r) => setTimeout(r, 600));
    window.__e2eEditorInvalid = {
      status: document.getElementById('adminStatus').textContent.trim(),
      modules: document.getElementById('adminModules').children.length,
      actionsHidden: document.getElementById('adminActions').hidden
    };
  })()`,
  checks: [
    {
      name: 'le refus est expliqué',
      expression: `(() => { const state = window.__e2eEditorInvalid; if (state.error) return { ok: false, detail: state.error }; return { ok: state.status.length > 0 && /invalide|manquant/i.test(state.status), detail: state.status }; })()`
    },
    {
      name: 'aucun module ni bouton de téléchargement n’apparaît',
      expression: `(() => { const state = window.__e2eEditorInvalid; return { ok: state.modules === 0 && state.actionsHidden === true, detail: state.modules + ' module(s), actions masquées : ' + state.actionsHidden }; })()`
    }
  ]
};

export const SAVE_EDITOR_CASES = [
  MODULE_JOURNEY,
  UNLOCK_EDIT_DOWNLOAD_JOURNEY,
  INVALID_PASTE_JOURNEY
];