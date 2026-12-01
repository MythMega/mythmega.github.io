// send-profile-button.js — bouton « Envoyer mon profil » (Profil et Amis)
//
// Publie le résumé `userstats` du compte sans passer par les Paramètres. Le
// pseudo vient du champ indiqué (`data-pseudo-input`), sinon du cookie
// `pk_pseudo`, sinon du texte affiché (`data-pseudo-text`). Le résultat s'écrit
// dans la ligne de statut désignée par `data-status`.
(function () {
  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  function setCookie(name, value) {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    return isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function setStatus(el, message, color) {
    if (!el) return;
    el.textContent = message || '';
    el.style.color = color || 'var(--muted)';
  }

  function statusFor(button) {
    return button.dataset.status ? document.getElementById(button.dataset.status) : null;
  }

  function pseudoFor(button) {
    const input = button.dataset.pseudoInput ? document.getElementById(button.dataset.pseudoInput) : null;
    const typed = input && input.value ? input.value.trim() : '';
    if (typed) return typed;
    const stored = getCookie('pk_pseudo');
    if (stored) return stored;
    const shown = button.dataset.pseudoText ? document.getElementById(button.dataset.pseudoText) : null;
    const label = shown ? shown.textContent.trim() : '';
    return /^[—–-]+$/.test(label) ? '' : label;
  }

  function errorDetail(result) {
    if (result && result.code === 'network' && typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError) {
      return PokefeetCloud.networkError();
    }
    if (result && result.error) return result.error;
    if (result && result.status) return 'HTTP ' + result.status;
    return T('cloud.unknown', 'erreur inconnue');
  }

  async function send(button) {
    if (typeof PokefeetCloudProfile === 'undefined') return;
    const status = statusFor(button);
    const pseudo = pseudoFor(button);
    if (!pseudo) {
      setStatus(status, T('cloud.pseudoRequired', 'Choisissez un pseudo avant d’envoyer la sauvegarde.'), '#f59e0b');
      return;
    }

    button.disabled = true;
    setStatus(status, T('cloud.sendingProfile', 'Envoi du profil…'));
    const result = await PokefeetCloudProfile.send(pseudo);
    button.disabled = false;

    if (result.ok) {
      setCookie('pk_pseudo', result.pseudo || pseudo);
      setStatus(
        status,
        T('cloud.profileDone', 'Profil envoyé le {date} (niveau {level}).')
          .replace('{date}', formatDate(result.updated_at))
          .replace('{level}', result.level || '—'),
        '#4ade80'
      );
      return;
    }
    if (result.code === 'pseudo_taken') {
      setStatus(status, T('cloud.pseudoTaken', 'Ce pseudo est déjà utilisé par un autre compte. Choisissez-en un autre.'), '#f59e0b');
      return;
    }
    setStatus(
      status,
      T('cloud.profileError', 'Envoi du profil impossible : {msg}').replace('{msg}', errorDetail(result)),
      '#f87171'
    );
  }

  function init() {
    document.querySelectorAll('[data-send-profile]').forEach(function (button) {
      button.addEventListener('click', function () { send(button); });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();