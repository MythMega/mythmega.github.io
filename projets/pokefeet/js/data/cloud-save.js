// cloud-save.js — sauvegarde en ligne (Worker Cloudflare `pokefeet-backend`)
//
// Le Worker ne connaît que l'UUID du compte, son pseudo et le fichier de
// sauvegarde. Le jeu envoie exactement le texte qu'il exporte et le relit avec
// `DataManager.importSaveText`, qui vérifie le hash et l'appartenance à l'UUID.
const PokefeetCloud = (function () {
  // URL du Worker déployé. La remplacer si le Worker change de sous-domaine.
  const REMOTE_URL = 'https://pokefeet-backend.jordanmorindev.workers.dev';
  // En développement, le jeu servi depuis cette machine parle au Worker de
  // `wrangler dev` (port 8787) au lieu du Worker déployé.
  const LOCAL_URL = 'http://127.0.0.1:8787';
  const API_URL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)
    ? LOCAL_URL
    : REMOTE_URL;
  // Base de test (Paramètres › Développeur). Le choix ne vit que dans l'onglet
  // courant : aucun état de validation n'est enregistré, et le mot de passe est
  // redemandé à chaque activation.
  const TEST_DB_KEY = 'pk_test_db';

  // Même plafond que `MAX_SAVE_BYTES` dans `src/saveService.ts` du Worker.
  const MAX_SAVE_BYTES = 1000000;

  function baseUrl() {
    return API_URL.replace(/\/+$/, '');
  }

  // Vrai quand le jeu tourne en local : l'API attendue est alors le Worker de
  // `wrangler dev` (port 8787), pas celui qui est déployé.
  function usingLocalServer() {
    return API_URL === LOCAL_URL;
  }

  // Message d'erreur réseau. Sans le Worker local, le navigateur ne livre que
  // l'échec brut de CORS : on nomme la commande à lancer à la place.
  function networkError() {
    const key = usingLocalServer() ? 'cloud.networkLocal' : 'cloud.network';
    const fallback = usingLocalServer()
      ? 'Serveur local injoignable sur 127.0.0.1:8787. Lancez « wrangler dev » dans le dossier pokefeet-backend.'
      : 'Serveur injoignable.';
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  }

  function usingTestDb() {
    try {
      return window.sessionStorage.getItem(TEST_DB_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setUseTestDb(enabled) {
    try {
      if (enabled) window.sessionStorage.setItem(TEST_DB_KEY, '1');
      else window.sessionStorage.removeItem(TEST_DB_KEY);
    } catch (e) {
      // Stockage indisponible : la base de production reste utilisée.
    }
  }

  // En-têtes communs à toutes les requêtes du Worker. `X-Pokefeet-Env: test`
  // fait choisir la base de test par le Worker.
  function headers(extra) {
    const list = Object.assign({}, extra || {});
    if (usingTestDb()) list['X-Pokefeet-Env'] = 'test';
    return list;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (e) {
      return {};
    }
  }

  // Envoie la sauvegarde courante. `pseudo` est le pseudo du compte en ligne ;
  // il peut changer à chaque envoi, tant qu'il reste libre.
  async function push(pseudo) {
    if (typeof PokefeetAccount === 'undefined') {
      return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    }
    if (typeof DataManager === 'undefined' || !DataManager.createSaveText) {
      return { ok: false, code: 'no_data', error: 'Données locales indisponibles.' };
    }

    let save;
    try {
      save = await DataManager.createSaveText();
    } catch (e) {
      return { ok: false, code: 'save_failed', error: String((e && e.message) || e) };
    }
    if (save.length > MAX_SAVE_BYTES) {
      return { ok: false, code: 'too_large' };
    }

    let response;
    try {
      response = await fetch(baseUrl() + '/saves', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ uuid: PokefeetAccount.get(), pseudo: pseudo, save: save })
      });
    } catch (e) {
      return { ok: false, code: 'network', error: String((e && e.message) || e) };
    }

    const data = await readJson(response);
    if (response.status === 409) {
      return { ok: false, code: 'pseudo_taken', error: data.error || null };
    }
    if (!response.ok) {
      return { ok: false, code: 'http', status: response.status, error: data.error || null };
    }
    return {
      ok: true,
      pseudo: data.pseudo || pseudo,
      savedAt: data.saved_at || null,
      kept: data.kept || null
    };
  }

  // Récupère la dernière sauvegarde en ligne et la fusionne avec les données
  // locales, comme un import de fichier.
  async function pull() {
    if (typeof PokefeetAccount === 'undefined') {
      return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    }

    let response;
    try {
      response = await fetch(baseUrl() + '/saves?uuid=' + encodeURIComponent(PokefeetAccount.get()), {
        headers: headers()
      });
    } catch (e) {
      return { ok: false, code: 'network', error: String((e && e.message) || e) };
    }

    const data = await readJson(response);
    if (!response.ok) {
      return { ok: false, code: 'http', status: response.status, error: data.error || null };
    }
    if (!data.exists || !data.save) {
      return { ok: true, exists: false, pseudo: data.pseudo || null };
    }

    const imported = await DataManager.importSaveText(data.save);
    if (!imported.ok) {
      return {
        ok: false,
        code: imported.code || 'import',
        error: imported.error || null,
        savedAt: data.saved_at || null
      };
    }
    return {
      ok: true,
      exists: true,
      pseudo: data.pseudo || null,
      savedAt: data.saved_at || null
    };
  }

  return {
    push: push,
    pull: pull,
    headers: headers,
    usingTestDb: usingTestDb,
    setUseTestDb: setUseTestDb,
    usingLocalServer: usingLocalServer,
    networkError: networkError,
    API_URL: API_URL,
    MAX_SAVE_BYTES: MAX_SAVE_BYTES
  };
})();
