// online-account.js — proposer la création du compte en ligne au bon moment
//
// Plusieurs actions (créer ou rejoindre un match, ajouter un ami, envoyer sa
// sauvegarde) supposent un compte en ligne. Quand il n'en existe pas encore,
// `ensure()` propose de le créer : pseudo, explication, puis envoi de la
// sauvegarde et du profil public. Le Worker reste seul juge du pseudo ; cette
// popup ne fait qu'éviter un aller-retour inutile.
const PokefeetOnlineAccount = (function () {
  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };
  const PSEUDO_COOKIE = 'pk_pseudo';
  const MIN_LETTERS = 3;

  // Même textes que `cloud.createAccountReason*` : la popup rappelle l'action
  // refusée sans répéter tout le fonctionnement du compte.
  const REASONS = {
    match: 'cloud.createAccountReasonMatch',
    friends: 'cloud.createAccountReasonFriends',
    save: 'cloud.createAccountReasonSave'
  };

  function getCookie(name) {
    const value = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return value ? decodeURIComponent(value.pop()) : null;
  }

  function pseudo() {
    const value = getCookie(PSEUDO_COOKIE);
    return value ? value.trim() : '';
  }

  // Mêmes règles que le Worker, pour un retour immédiat dans la popup.
  function countLetters(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .length;
  }

  function errorDetail(result) {
    if (result && result.code === 'network' && typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError) {
      return PokefeetCloud.networkError();
    }
    if (result && result.error) return result.error;
    if (result && result.status) return 'HTTP ' + result.status;
    return T('cloud.unknown', 'erreur inconnue');
  }

  // Compte en ligne = pseudo posé ET profil connu du Worker. Une simple erreur
  // réseau ne doit pas ouvrir la popup : l'action appelante affichera l'échec.
  async function hasAccount() {
    if (!pseudo()) return false;
    if (typeof PokefeetCloudProfile === 'undefined') return true;
    const own = await PokefeetCloudProfile.getOwn();
    if (!own.ok) return own.code === 'network';
    return Boolean(own.exists);
  }

  async function createAccount(value) {
    // L'envoi de la sauvegarde crée le compte et pose le cookie du pseudo.
    const pushed = await PokefeetCloud.push(value);
    if (!pushed.ok) return pushed;
    const finalPseudo = pushed.pseudo || value;
    // Le profil est publié dans la foulée : c'est lui que lisent les amis et
    // les matchs. Sans le module de résumé, la sauvegarde suffit.
    if (typeof PokefeetCloudProfile !== 'undefined' &&
        typeof PokefeetProfileSummary !== 'undefined') {
      const profile = await PokefeetCloudProfile.send(finalPseudo);
      if (!profile.ok) return profile;
    }
    return { ok: true, pseudo: finalPseudo };
  }

  // Construit la popup à la demande : aucune page n'a besoin d'ajouter un bloc.
  function prompt(reasonKey) {
    return new Promise(function (resolve) {
      let settled = false;

      const overlay = document.createElement('div');
      overlay.className = 'pk-modal';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'pkAccountTitle');

      const box = document.createElement('div');
      box.className = 'pk-modal-box';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'pk-modal-close';
      closeBtn.setAttribute('aria-label', T('common.close', 'Fermer'));
      closeBtn.textContent = '\u00d7';
      box.appendChild(closeBtn);

      const heading = document.createElement('h4');
      heading.id = 'pkAccountTitle';
      heading.textContent = T('cloud.createAccountTitle', 'Créer un compte en ligne');
      box.appendChild(heading);

      if (reasonKey) {
        const reason = document.createElement('p');
        reason.className = 'pk-modal-text';
        reason.textContent = T(reasonKey, '');
        box.appendChild(reason);
      }

      const text = document.createElement('p');
      text.className = 'pk-modal-text';
      text.textContent = T(
        'cloud.createAccountText',
        'Choisissez un pseudo : il identifiera votre compte et sera visible par les autres joueurs.'
      );
      box.appendChild(text);

      const field = document.createElement('label');
      field.className = 'pk-account-field';
      const label = document.createElement('span');
      label.textContent = T('cloud.createAccountPseudo', 'Pseudo');
      field.appendChild(label);

      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 30;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = pseudo();
      field.appendChild(input);
      box.appendChild(field);

      const help = document.createElement('p');
      help.className = 'pk-modal-details';
      help.textContent = T(
        'cloud.createAccountHelp',
        '3 lettres ou chiffres minimum, hors espaces et symboles.'
      );
      box.appendChild(help);

      const error = document.createElement('p');
      error.className = 'pk-modal-details pk-account-error';
      error.setAttribute('role', 'alert');
      box.appendChild(error);

      const actions = document.createElement('div');
      actions.className = 'pk-modal-actions';

      const later = document.createElement('button');
      later.type = 'button';
      later.className = 'secondary';
      later.textContent = T('cloud.createAccountLater', 'Plus tard');

      const create = document.createElement('button');
      create.type = 'button';
      create.textContent = T('cloud.createAccountCreate', 'Créer mon compte');

      actions.appendChild(later);
      actions.appendChild(create);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body.appendChild(overlay);

      function finish(value) {
        if (settled) return;
        settled = true;
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        resolve(value);
      }

      function onKey(event) {
        if (event.key === 'Escape') finish(false);
      }

      function fail(result) {
        error.textContent = T('cloud.createAccountError', 'Création impossible : {msg}')
          .replace('{msg}', errorDetail(result));
        create.disabled = false;
        later.disabled = false;
        input.focus();
        input.select();
      }

      async function submit() {
        const value = input.value.trim();
        if (countLetters(value) < MIN_LETTERS) {
          error.textContent = T(
            'cloud.createAccountShort',
            'Le pseudo doit contenir au moins 3 lettres ou chiffres.'
          );
          input.focus();
          return;
        }
        if (typeof PokefeetCloud === 'undefined') return;
        error.textContent = '';
        create.disabled = true;
        later.disabled = true;
        help.textContent = T('cloud.createAccountCreating', 'Création du compte…');
        const result = await createAccount(value);
        if (!result.ok) {
          help.textContent = T(
            'cloud.createAccountHelp',
            '3 lettres ou chiffres minimum, hors espaces et symboles.'
          );
          fail(result);
          return;
        }
        finish(true);
      }

      closeBtn.addEventListener('click', function () { finish(false); });
      later.addEventListener('click', function () { finish(false); });
      create.addEventListener('click', submit);
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          submit();
        }
      });
      overlay.addEventListener('click', function (event) {
        if (event.target === overlay) finish(false);
      });
      document.addEventListener('keydown', onKey);
      input.focus();
      input.select();
    });
  }

  let pending = null;

  // Résout `true` quand un compte en ligne existe (créé au besoin).
  function ensure(reason) {
    if (typeof PokefeetCloud === 'undefined') return Promise.resolve(false);
    if (pending) return pending;
    pending = hasAccount().then(function (exists) {
      if (exists) return true;
      return prompt(REASONS[reason] || REASONS.save);
    }).then(function (ok) {
      pending = null;
      return ok;
    }, function () {
      pending = null;
      return false;
    });
    return pending;
  }

  return { ensure: ensure };
})();
