// modal.js — petite popup d'information, construite à la demande.
//
// Utilisée pour montrer au joueur les erreurs renvoyées par le serveur (pseudo
// déjà pris, profil absent, serveur injoignable…) sans ajouter un bloc HTML
// dans chaque page.
const PokefeetModal = (function () {
  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };

  function close(overlay) {
    if (!overlay) return;
    overlay.remove();
    document.removeEventListener('keydown', overlay.__onKey);
  }

  // Affiche un titre et un message. `details` est optionnel.
  function alert(title, message, details) {
    const overlay = document.createElement('div');
    overlay.className = 'pk-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const box = document.createElement('div');
    box.className = 'pk-modal-box';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pk-modal-close';
    closeBtn.setAttribute('aria-label', T('common.close', 'Fermer'));
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', function () { close(overlay); });
    box.appendChild(closeBtn);

    const heading = document.createElement('h4');
    heading.textContent = title || T('common.error', 'Erreur');
    box.appendChild(heading);

    const text = document.createElement('p');
    text.className = 'pk-modal-text';
    text.textContent = message || '';
    box.appendChild(text);

    if (details) {
      const detail = document.createElement('p');
      detail.className = 'pk-modal-details';
      detail.textContent = details;
      box.appendChild(detail);
    }

    const actions = document.createElement('div');
    actions.className = 'pk-modal-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = T('common.close', 'Fermer');
    ok.addEventListener('click', function () { close(overlay); });
    actions.appendChild(ok);
    box.appendChild(actions);

    overlay.appendChild(box);
    overlay.__onKey = function (event) {
      if (event.key === 'Escape') close(overlay);
    };
    document.addEventListener('keydown', overlay.__onKey);
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) close(overlay);
    });

    document.body.appendChild(overlay);
    ok.focus();
    return overlay;
  }

  return { alert: alert };
})();
