// cloud-autosave.js — envoi automatique de la sauvegarde en fin de partie
//
// Les deux réglages vivent dans Paramètres › Sauvegarde en ligne et sont actifs
// par défaut : la sauvegarde, puis le profil (`userstats`) qui la suit. Rien
// n'est envoyé tant qu'aucun compte en ligne n'a envoyé de sauvegarde : le
// témoin `pk_cloud_account` n'est posé qu'après un envoi réussi
// (`js/data/cloud-save.js`). Les envois sont silencieux : un échec ne doit
// jamais interrompre l'écran de fin de partie.
const PokefeetCloudAutoSave = (function () {
  const SETTING_KEY = 'pk_cloud_autosave';
  const PSEUDO_COOKIE = 'pk_pseudo';
  const ACCOUNT_COOKIE = 'pk_cloud_account';
  const PROFILE_SETTING_KEY = 'pk_cloud_autosave_profile';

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

  // Le profil a sa propre préférence, active par défaut elle aussi.
  function profileEnabled() {
    try {
      return window.localStorage.getItem(PROFILE_SETTING_KEY) !== '0';
    } catch (e) {
      return true;
    }
  }

  function setProfileEnabled(value) {
    try {
      window.localStorage.setItem(PROFILE_SETTING_KEY, value ? '1' : '0');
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

  // Même chose pour le profil : un échec reste silencieux pour le joueur.
  async function pushProfile(pseudo, reason) {
    if (typeof PokefeetCloudProfile === 'undefined') {
      return { ok: false, code: 'no_server' };
    }
    const result = await PokefeetCloudProfile.send(pseudo);
    if (result.ok) return result;
    console.warn(
      '[AutoSave] ' + reason + ' : profil en ligne non envoyé :',
      result.error || result.code || result.status
    );
    return result;
  }

  // À appeler à la fin d'un Daily, d'un Weekly, d'un challenge, d'un Marathon
  // ou d'un match : la sauvegarde part d'abord, puis le profil. `reason` ne
  // sert qu'aux journaux.
  function afterGame(reason) {
    const wantSave = enabled();
    const wantProfile = profileEnabled();
    if (!wantSave && !wantProfile) return Promise.resolve({ ok: false, code: 'disabled' });
    if (!hasAccount()) return Promise.resolve({ ok: false, code: 'no_account' });
    const pseudo = accountPseudo();
    if (typeof PokefeetCloud === 'undefined') {
      return Promise.resolve({ ok: false, code: 'no_server' });
    }
    const run = async function () {
      const save = wantSave ? await push(pseudo, reason) : { ok: false, code: 'disabled' };
      // Sans sauvegarde réussie, le profil serait périmé : on n'en envoie pas.
      if (save.ok && wantProfile) await pushProfile(pseudo, reason);
      return save;
    };
    queue = queue.then(run, run);
    return queue;
  }

  return {
    enabled: enabled,
    setEnabled: setEnabled,
    profileEnabled: profileEnabled,
    setProfileEnabled: setProfileEnabled,
    afterGame: afterGame
  };
})();
