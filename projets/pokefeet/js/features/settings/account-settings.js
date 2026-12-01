// account-settings.js — identifiant du compte, sauvegarde en ligne et profil
(function () {
  const T = (key, fallback) => (typeof Translator !== 'undefined' ? Translator.get(key, fallback) : fallback);

  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(el, message, color) {
    if (!el) return;
    el.textContent = message || '';
    el.style.color = color || 'var(--muted)';
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString();
  }

  function setCookie(name, value, days) {
    const d = new Date();
    d.setTime(d.getTime() + days * 24 * 60 * 60 * 1000);
    document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
  }

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  // Message d'erreur lisible : serveur injoignable, message du Worker ou code HTTP.
  function errorDetail(result) {
    if (!result) return T('cloud.unknown', 'erreur inconnue');
    if (result.code === 'network') {
      return (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
        ? PokefeetCloud.networkError()
        : T('cloud.network', 'Serveur injoignable.');
    }
    if (result.error) return result.error;
    if (result.status) return 'HTTP ' + result.status;
    return T('cloud.unknown', 'erreur inconnue');
  }

  function showError(title, message) {
    if (typeof PokefeetModal !== 'undefined') {
      PokefeetModal.alert(title, message);
    } else {
      window.alert(title + '\n\n' + message);
    }
  }

  // --- UUID du compte ---
  function initAccount() {
    const field = $('accountUuid');
    if (!field || typeof PokefeetAccount === 'undefined') return;

    const status = $('accountStatus');
    const copyBtn = $('copyUuidBtn');
    const rerollBtn = $('rerollUuidBtn');
    const toggleBtn = $('toggleUuidBtn');
    let revealed = false;
    field.value = PokefeetAccount.get();

    // L'UUID est masqué comme un mot de passe ; le bouton le montre à la
    // demande et annonce clairement qu'il ne doit pas rester affiché.
    function syncVisibility() {
      field.type = revealed ? 'text' : 'password';
      if (!toggleBtn) return;
      toggleBtn.textContent = revealed
        ? T('account.hide', 'Ne pas montrer')
        : T('account.show', "Voir l'UUID");
      toggleBtn.setAttribute('aria-pressed', revealed ? 'true' : 'false');
    }

    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        revealed = !revealed;
        syncVisibility();
      });
    }
    syncVisibility();

    function copyValue() {
      const value = field.value;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(function () {
          setStatus(status, T('account.copyDone', 'UUID copié dans le presse-papiers.'), '#4ade80');
        }).catch(function () {
          fallbackCopy(value);
        });
      } else {
        fallbackCopy(value);
      }
    }

    // Copie de secours : un champ masqué ne se sélectionne pas de façon fiable,
    // on passe par un textarea temporaire.
    function fallbackCopy(value) {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {
        ok = false;
      }
      area.remove();
      setStatus(
        status,
        ok ? T('account.copyDone', 'UUID copié dans le presse-papiers.') : value,
        ok ? '#4ade80' : 'var(--muted)'
      );
    }

    if (copyBtn) copyBtn.addEventListener('click', copyValue);

    if (rerollBtn) rerollBtn.addEventListener('click', function () {
      const message = T(
        'account.rerollConfirm',
        "Régénérer l'identifiant du compte ?\n\n" +
          "• Le compte en ligne précédent sera dé-lié : cette version du jeu ne pourra plus envoyer ni récupérer sa sauvegarde.\n" +
          "• Les anciennes sauvegardes (fichiers et en ligne) ne seront plus compatibles avec ce compte.\n\n" +
          'Cette action est irréversible.'
      );
      if (!confirm(message)) return;
      field.value = PokefeetAccount.reroll();
      setStatus(status, T('account.rerollDone', 'Nouvel UUID généré. Les anciennes sauvegardes sont refusées.'), '#f59e0b');
    });
  }

  // --- Sauvegarde en ligne + profil ---
  function initCloud() {
    const pushBtn = $('cloudPushBtn');
    const pullBtn = $('cloudPullBtn');
    if (!pushBtn || !pullBtn || typeof PokefeetCloud === 'undefined') return;

    const profileBtn = $('sendProfileBtn');
    const pseudoInput = $('cloudPseudo');
    const status = $('cloudStatus');
    const profileStatus = $('profileSyncStatus');
    const modal = $('pseudoConflictModal');
    const modalInput = $('pseudoConflictInput');
    const modalRetry = $('pseudoConflictRetry');
    const modalCancel = $('pseudoConflictCancel');
    let busy = false;
    let conflictRetry = null;

    if (pseudoInput) {
      const saved = getCookie('pk_pseudo');
      if (saved) pseudoInput.value = saved;
    }

    function setBusy(value) {
      busy = value;
      pushBtn.disabled = value;
      pullBtn.disabled = value;
      if (profileBtn) profileBtn.disabled = value;
    }

    function rememberPseudo(pseudo) {
      setCookie('pk_pseudo', pseudo, 365);
      if (pseudoInput) pseudoInput.value = pseudo;
      const profileInput = $('pseudoInput');
      if (profileInput) profileInput.value = pseudo;
    }

    function openConflict(pseudo, retry) {
      if (!modal) {
        setStatus(status, T('cloud.pseudoTaken', 'Ce pseudo est déjà utilisé par un autre compte. Choisissez-en un autre.'), '#f59e0b');
        return;
      }
      conflictRetry = retry || null;
      if (modalInput) modalInput.value = pseudo;
      modal.hidden = false;
      if (modalInput) {
        modalInput.focus();
        modalInput.select();
      }
    }

    function closeConflict() {
      if (modal) modal.hidden = true;
      conflictRetry = null;
    }

    // Publie le résumé `userstats` du compte (créé ou mis à jour).
    async function sendProfile(pseudo) {
      if (busy) return;
      if (typeof PokefeetCloudProfile === 'undefined') return;
      setBusy(true);
      setStatus(profileStatus, T('cloud.sendingProfile', 'Envoi du profil…'));
      const result = await PokefeetCloudProfile.send(pseudo);
      setBusy(false);

      if (result.ok) {
        if (result.pseudo) rememberPseudo(result.pseudo);
        setStatus(
          profileStatus,
          T('cloud.profileDone', 'Profil envoyé le {date} (niveau {level}).')
            .replace('{date}', formatDate(result.updated_at))
            .replace('{level}', result.level || '—'),
          '#4ade80'
        );
        return;
      }
      if (result.code === 'pseudo_taken') {
        setStatus(profileStatus, T('cloud.pseudoTaken', 'Ce pseudo est déjà utilisé par un autre compte. Choisissez-en un autre.'), '#f59e0b');
        openConflict(pseudo, sendProfile);
        return;
      }
      const detail = errorDetail(result);
      setStatus(profileStatus, T('cloud.profileError', 'Envoi du profil impossible : {msg}').replace('{msg}', detail), '#f87171');
      showError(T('cloud.profileErrorTitle', 'Profil en ligne'), detail);
    }

    async function push(pseudo) {
      if (busy) return;
      setBusy(true);
      setStatus(status, T('cloud.pushing', 'Envoi de la sauvegarde…'));
      const result = await PokefeetCloud.push(pseudo);

      if (result.ok) {
        rememberPseudo(result.pseudo);
        // Toute mise à jour de sauvegarde en ligne met aussi le profil à jour.
        if (typeof PokefeetCloudProfile !== 'undefined') {
          const profile = await PokefeetCloudProfile.send(result.pseudo);
          if (profile.ok) {
            setStatus(
              profileStatus,
              T('cloud.profileDone', 'Profil envoyé le {date} (niveau {level}).')
                .replace('{date}', formatDate(profile.updated_at))
                .replace('{level}', profile.level || '—'),
              '#4ade80'
            );
          } else if (profile.code !== 'pseudo_taken') {
            const detail = errorDetail(profile);
            setStatus(profileStatus, T('cloud.profileError', 'Envoi du profil impossible : {msg}').replace('{msg}', detail), '#f87171');
            showError(T('cloud.profileErrorTitle', 'Profil en ligne'), detail);
          }
        }
        setBusy(false);
        setStatus(
          status,
          T('cloud.pushDone', 'Sauvegarde envoyée le {date} (pseudo : {pseudo}).')
            .replace('{date}', formatDate(result.savedAt))
            .replace('{pseudo}', result.pseudo),
          '#4ade80'
        );
        return;
      }

      setBusy(false);
      if (result.code === 'pseudo_taken') {
        setStatus(status, T('cloud.pseudoTaken', 'Ce pseudo est déjà utilisé par un autre compte. Choisissez-en un autre.'), '#f59e0b');
        openConflict(pseudo, push);
        return;
      }
      if (result.code === 'too_large') {
        setStatus(status, T('cloud.tooLarge', 'La sauvegarde dépasse la limite de 1 Mo.'), '#f87171');
        return;
      }
      const detail = errorDetail(result);
      setStatus(status, T('cloud.pushError', 'Envoi impossible : {msg}').replace('{msg}', detail), '#f87171');
      showError(T('cloud.pushErrorTitle', 'Sauvegarde en ligne'), detail);
    }

    async function pull() {
      if (busy) return;
      if (!confirm(T('cloud.pullConfirm', 'Récupérer la sauvegarde en ligne ? Elle sera fusionnée avec les données de cet appareil.'))) {
        return;
      }
      setBusy(true);
      setStatus(status, T('cloud.pulling', 'Récupération de la sauvegarde…'));
      const result = await PokefeetCloud.pull();
      setBusy(false);

      if (result.ok && !result.exists) {
        setStatus(status, T('cloud.pullNone', 'Aucune sauvegarde en ligne pour ce compte.'), '#f59e0b');
        return;
      }
      if (result.ok) {
        if (result.pseudo) rememberPseudo(result.pseudo);
        setStatus(
          status,
          T('cloud.pullDone', 'Sauvegarde récupérée le {date} (pseudo : {pseudo}). Rechargement…')
            .replace('{date}', formatDate(result.savedAt))
            .replace('{pseudo}', result.pseudo || '—'),
          '#4ade80'
        );
        setTimeout(function () { window.location.reload(); }, 1400);
        return;
      }
      const detail = errorDetail(result);
      setStatus(status, T('cloud.pullError', 'Récupération impossible : {msg}').replace('{msg}', detail), '#f87171');
      showError(T('cloud.pullErrorTitle', 'Sauvegarde en ligne'), detail);
    }

    function pseudoOrWarn() {
      const pseudo = pseudoInput ? pseudoInput.value.trim() : '';
      if (!pseudo) {
        setStatus(status, T('cloud.pseudoRequired', 'Choisissez un pseudo avant d’envoyer.'), '#f59e0b');
        if (pseudoInput) pseudoInput.focus();
        return null;
      }
      return pseudo;
    }

    pushBtn.addEventListener('click', function () {
      const pseudo = pseudoOrWarn();
      if (pseudo) push(pseudo);
    });

    pullBtn.addEventListener('click', pull);

    if (profileBtn) profileBtn.addEventListener('click', function () {
      const pseudo = pseudoOrWarn();
      if (pseudo) sendProfile(pseudo);
    });

    if (modalRetry) modalRetry.addEventListener('click', function () {
      const pseudo = modalInput ? modalInput.value.trim() : '';
      if (!pseudo) return;
      const retry = conflictRetry;
      closeConflict();
      if (retry) retry(pseudo);
    });

    if (modalCancel) modalCancel.addEventListener('click', function () {
      closeConflict();
      setStatus(status, T('cloud.cancelled', 'Envoi annulé.'), 'var(--muted)');
    });

    if (modalInput) modalInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && modalRetry) {
        e.preventDefault();
        modalRetry.click();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal && !modal.hidden) {
        closeConflict();
        setStatus(status, T('cloud.cancelled', 'Envoi annulé.'), 'var(--muted)');
      }
    });
  }

  // --- Développeur : base de données de test ---
  // Même mot de passe que prediction.html ; seul le hash SHA-256 est stocké.
  const DEV_PASSWORD_HASH = '19768d6a62452099c450e0e7d1ba4be25597c2669dcab5fea88fe73ae74ca39e';

  async function sha256Hex(text) {
    const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buffer)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  }

  // --- Développeur : cible d'API (auto, prod, test, local) ---
  function initDev() {
    const select = $('apiTargetSelect');
    if (!select || typeof PokefeetCloud === 'undefined' || !PokefeetCloud.setApiTarget) return;

    const box = $('testDbPasswordBox');
    const input = $('testDbPassword');
    const confirmBtn = $('testDbConfirm');
    const cancelBtn = $('testDbCancel');
    const status = $('apiTargetStatus');
    const promptStatus = $('testDbStatus');

    function setStatus(node, message, color) {
      if (!node) return;
      node.textContent = message || '';
      node.style.color = color || 'var(--muted)';
    }

    // Le menu reflète la cible réellement appliquée, jamais un choix interrompu.
    function sync() {
      select.value = PokefeetCloud.getApiTarget();
      const test = PokefeetCloud.usingTestDb();
      setStatus(
        status,
        T(test ? 'dev.apiActiveTest' : 'dev.apiActive',
          test ? 'API active : {url} · base de test' : 'API active : {url}')
          .replace('{url}', PokefeetCloud.apiUrl()),
        test ? '#f87171' : PokefeetCloud.usingLocalServer() ? '#f59e0b' : 'var(--muted)'
      );
    }

    function closePrompt() {
      if (box) box.hidden = true;
      if (input) input.value = '';
      setStatus(promptStatus, '');
    }

    // La base de test reste protégée : le menu revient sur le choix appliqué
    // tant que le mot de passe n'a pas été vérifié.
    function openPrompt() {
      select.value = PokefeetCloud.getApiTarget();
      if (box) box.hidden = false;
      if (input) {
        input.value = '';
        input.focus();
      }
      setStatus(promptStatus, T('dev.passwordPrompt', 'Saisissez le mot de passe du mode développeur.'), 'var(--muted)');
    }

    select.addEventListener('change', function () {
      if (select.value === 'test') {
        openPrompt();
        return;
      }
      PokefeetCloud.setApiTarget(select.value);
      closePrompt();
      sync();
    });

    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        closePrompt();
        sync();
      });
    }

    async function confirm() {
      const value = input ? input.value : '';
      if (!value) {
        setStatus(promptStatus, T('dev.passwordRequired', 'Saisissez le mot de passe.'), '#f59e0b');
        return;
      }
      let hash = '';
      try {
        hash = await sha256Hex(value);
      } catch (e) {
        hash = '';
      }
      if (hash !== DEV_PASSWORD_HASH) {
        setStatus(promptStatus, T('dev.passwordWrong', 'Mot de passe incorrect.'), '#f87171');
        if (input) {
          input.value = '';
          input.focus();
        }
        return;
      }
      PokefeetCloud.setApiTarget('test');
      closePrompt();
      sync();
    }

    if (confirmBtn) confirmBtn.addEventListener('click', confirm);
    if (input) {
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          confirm();
        }
      });
    }

    sync();
  }

  // --- Sauvegarde en ligne : envois automatiques en fin de partie ---
  function initAutosave() {
    if (typeof PokefeetCloudAutoSave === 'undefined') return;
    bindAutosave('cloudAutosaveToggle', 'cloudAutosaveStatus',
      PokefeetCloudAutoSave.enabled, PokefeetCloudAutoSave.setEnabled,
      ['cloud.autosaveEnabled', 'Envoi automatique activé.'],
      ['cloud.autosaveDisabled', 'Envoi automatique désactivé.']);
    bindAutosave('cloudAutosaveProfileToggle', 'cloudAutosaveProfileStatus',
      PokefeetCloudAutoSave.profileEnabled, PokefeetCloudAutoSave.setProfileEnabled,
      ['cloud.autosaveProfileEnabled', 'Profil automatique activé.'],
      ['cloud.autosaveProfileDisabled', 'Profil automatique désactivé.']);
  }

  // Câble une case à cocher et sa ligne de statut ; `on` et `off` sont des
  // couples [clé de traduction, texte de repli].
  function bindAutosave(toggleId, statusId, read, write, on, off) {
    const toggle = $(toggleId);
    if (!toggle) return;
    const status = $(statusId);
    function sync() {
      toggle.checked = read();
      const text = toggle.checked ? on : off;
      setStatus(status, T(text[0], text[1]), toggle.checked ? '#4ade80' : 'var(--muted)');
    }
    toggle.addEventListener('change', function () {
      write(toggle.checked);
      sync();
    });
    sync();
  }

  document.addEventListener('DOMContentLoaded', function () {
    initAccount();
    initCloud();
    initDev();
    initAutosave();
  });
})();
