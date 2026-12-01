// cloud-autosave.js — envoi automatique de la sauvegarde en fin de partie
//
// Le réglage vit dans Paramètres › Sauvegarde en ligne et il est actif par
// défaut. Rien n'est envoyé tant qu'aucun compte en ligne n'a envoyé de
// sauvegarde : le témoin `pk_cloud_account` n'est posé qu'après un envoi
// réussi (`js/data/cloud-save.js`). L'envoi est silencieux : un échec ne doit
// jamais interrompre l'écran de fin de partie.
const PokefeetCloudAutoSave = (function () {
  const SETTING_KEY = 'pk_cloud_autosave';
  const PSEUDO_COOKIE = 'pk_pseudo';
  const ACCOUNT_COOKIE = 'pk_cloud_account';

  function getCookie(name) {
    const value = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return value ? decodeURIComponent(value.pop()) : null;
  }

  // Actif par défaut : seule la valeur '0' désactive l'envoi.
  function enabled() {
    try {
      return window.localStorage.getItem(SETTING_KEY) !== '0';
    } catch (e) {
      return true;
    }
  }

  function setEnabled(value) {
    try {
      window.localStorage.setItem(SETTING_KEY, value ? '1' : '0');
    } catch (e) {
      // Stockage indisponible : le réglage par défaut reste appliqué.
    }
  }

  function accountPseudo() {
    const value = getCookie(PSEUDO_COOKIE);
    return value ? value.trim() : '';
  }

  // Un pseudo seul ne suffit pas : il peut venir du profil local. Le témoin
  // `pk_cloud_account` n'est posé qu'après un vrai envoi de sauvegarde.
  function hasAccount() {
    return accountPseudo() !== '' && getCookie(ACCOUNT_COOKIE) === '1';
  }

  // Un seul envoi à la fois : deux parties terminées coup sur coup ne doivent
  // pas écrire la même sauvegarde en parallèle.
  let queue = Promise.resolve();

  // `PokefeetCloud.push` pose lui-même les cookies du compte en cas de succès.
  async function push(pseudo, reason) {
    const result = await PokefeetCloud.push(pseudo);
    if (result.ok) return result;
    console.warn(
      '[AutoSave] ' + reason + ' : sauvegarde en ligne non envoyée :',
      result.error || result.code || result.status
    );
    return result;
  }

  // À appeler à la fin d'un Daily, d'un Weekly, d'un challenge, d'un Marathon
  // ou d'un match. `reason` ne sert qu'aux journaux.
  function afterGame(reason) {
    if (!enabled()) return Promise.resolve({ ok: false, code: 'disabled' });
    if (!hasAccount()) return Promise.resolve({ ok: false, code: 'no_account' });
    const pseudo = accountPseudo();
    if (typeof PokefeetCloud === 'undefined') {
      return Promise.resolve({ ok: false, code: 'no_server' });
    }
    queue = queue.then(
      function () { return push(pseudo, reason); },
      function () { return push(pseudo, reason); }
    );
    return queue;
  }

  return {
    enabled: enabled,
    setEnabled: setEnabled,
    afterGame: afterGame
  };
})();
