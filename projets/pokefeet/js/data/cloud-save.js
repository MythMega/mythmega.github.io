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
  // Cible choisie dans Paramètres › Développeur : 'auto' (défaut, selon l'hôte),
  // 'prod' (Worker déployé), 'test' (Worker déployé + base de test) ou 'local'
  // (`wrangler dev`, port 8787). `auto`, `prod` et `local` sont conservés sur
  // l'appareil ; `test` ne vit que dans l'onglet, comme avant.
  const API_TARGET_KEY = 'pk_api_target';
  const API_TEST_KEY = 'pk_api_target_test';

  // Même plafond que `MAX_SAVE_BYTES` dans `src/saveService.ts` du Worker.
  const MAX_SAVE_BYTES = 1000000;

  // Témoin posé après un envoi réussi : « cette sauvegarde est déjà en ligne ».
  // L'envoi automatique de fin de partie s'appuie dessus, pas sur le simple
  // pseudo du profil, qui peut avoir été saisi sans créer de compte.
  const ACCOUNT_COOKIE = 'pk_cloud_account';

  function rememberSyncedAccount(pseudo) {
    const date = new Date();
    date.setTime(date.getTime() + 365 * 24 * 60 * 60 * 1000);
    document.cookie = ACCOUNT_COOKIE + '=1;expires=' + date.toUTCString() + ';path=/';
    if (pseudo) {
      document.cookie = 'pk_pseudo=' + encodeURIComponent(pseudo) +
        ';expires=' + date.toUTCString() + ';path=/';
    }
  }

  function getApiTarget() {
    try {
      if (window.sessionStorage.getItem(API_TEST_KEY) === '1') return 'test';
    } catch (e) {
      // Stockage de session indisponible : le choix persistant s'applique.
    }
    try {
      const value = window.localStorage.getItem(API_TARGET_KEY);
      // Ancien réglage 'remote' : devenu 'prod'.
      if (value === 'remote') return 'prod';
      return (value === 'prod' || value === 'local') ? value : 'auto';
    } catch (e) {
      return 'auto';
    }
  }

  function setApiTarget(value) {
    try {
      if (value === 'test') {
        window.sessionStorage.setItem(API_TEST_KEY, '1');
        return;
      }
      window.sessionStorage.removeItem(API_TEST_KEY);
      if (value === 'prod' || value === 'local') {
        window.localStorage.setItem(API_TARGET_KEY, value);
      } else {
        window.localStorage.removeItem(API_TARGET_KEY);
      }
    } catch (e) {
      // Stockage indisponible : le comportement automatique reste utilisé.
    }
  }

  // URL effective du Worker, relue à chaque requête pour que le réglage
  // développeur s'applique sans recharger la page.
  function apiUrl() {
    const target = getApiTarget();
    if (target === 'local') return LOCAL_URL;
    if (target === 'prod' || target === 'test') return REMOTE_URL;
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)
      ? LOCAL_URL
      : REMOTE_URL;
  }

  // Vrai quand l'API active est le Worker de `wrangler dev` (port 8787).
  function usingLocalServer() {
    return apiUrl() === LOCAL_URL;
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

  // Base de test : c'est le Worker qui la choisit, sur l'en-tête
  // `X-Pokefeet-Env`, dès que la cible sélectionnée est 'test'.
  function usingTestDb() {
    return getApiTarget() === 'test';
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
      response = await fetch(apiUrl() + '/saves', {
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
      // Le code du Worker (`pseudo_forbidden`, `pseudo_too_short`…) permet à
      // l'appelant de réagir sans relire le message.
      return {
        ok: false,
        code: data.code || 'http',
        status: response.status,
        error: data.error || null
      };
    }
    rememberSyncedAccount(data.pseudo || pseudo);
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
      response = await fetch(apiUrl() + '/saves?uuid=' + encodeURIComponent(PokefeetAccount.get()), {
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
    usingLocalServer: usingLocalServer,
    networkError: networkError,
    apiUrl: apiUrl,
    getApiTarget: getApiTarget,
    setApiTarget: setApiTarget,
    MAX_SAVE_BYTES: MAX_SAVE_BYTES
  };
})();
