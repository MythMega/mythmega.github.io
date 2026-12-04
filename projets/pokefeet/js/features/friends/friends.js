// friends.js — page Amis : suivre des joueurs et consulter leur profil résumé
//
// Le serveur ne renvoie que la ligne `userstats` des amis (jamais leur
// sauvegarde). Il faut avoir publié son propre profil pour ajouter quelqu'un,
// et une personne ne peut être ajoutée que si elle a elle aussi publié le sien.
(function () {
  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };
  const $ = function (id) { return document.getElementById(id); };

  let friends = [];
  let ownPseudo = '';
  let busy = false;

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  function setCookie(name, value, days) {
    const d = new Date();
    d.setTime(d.getTime() + (days || 365) * 24 * 60 * 60 * 1000);
    document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
  }

  function formatNumber(value) {
    const n = Number(value) || 0;
    if (typeof PokefeetWallet !== 'undefined') return PokefeetWallet.format(n);
    return String(n);
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString();
  }

  function setStatus(message, color) {
    const el = $('friendsStatus');
    if (!el) return;
    el.textContent = message || '';
    el.style.color = color || 'var(--muted)';
  }

  function setGateStatus(message, color) {
    const el = $('friendsGateStatus');
    if (!el) return;
    el.textContent = message || '';
    el.style.color = color || 'var(--muted)';
  }

  function errorMessage(result) {
    if (!result) return T('cloud.unknown', 'erreur inconnue');
    switch (result.code) {
      case 'network':
        return (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
          ? PokefeetCloud.networkError()
          : T('cloud.network', 'Serveur injoignable.');
      case 'self_follow':
        return T('friends.selfFollow', 'Vous ne pouvez pas vous ajouter vous-même.');
      case 'unknown_pseudo':
        return T('friends.unknownPseudo', 'Aucun compte ne porte ce pseudo.');
      case 'target_no_profile':
        return T('friends.targetNoProfile', "Cette personne n'a pas encore envoyé son profil en ligne.");
      case 'no_profile':
        return T('friends.noProfile', "Envoyez d'abord votre profil pour utiliser la page Amis.");
      case 'pseudo_taken':
        return T('cloud.pseudoTaken', 'Ce pseudo est déjà utilisé par un autre compte. Choisissez-en un autre.');
      default:
        return result.error || (result.status ? 'HTTP ' + result.status : T('cloud.unknown', 'erreur inconnue'));
    }
  }

  function showError(result) {
    const message = errorMessage(result);
    if (typeof PokefeetModal !== 'undefined') {
      PokefeetModal.alert(T('friends.errorTitle', 'Amis'), message);
    } else {
      window.alert(message);
    }
    return message;
  }

  // Photo de profil du joueur suivi, avec son Pokémon favori derrière.
  function avatarFor(friend) {
    const icons = (typeof PokefeetProfileIcons !== 'undefined') ? PokefeetProfileIcons : null;
    const icon = icons ? icons.byId(friend.profile_icon) : null;
    const src = icons ? icons.path(icon) : './icon.png';
    const favorite = friend.idpokefav
      ? { index: String(friend.idpokefav), shiny: Boolean(friend.pokefavshiny) }
      : null;

    if (typeof PokefeetPokefav !== 'undefined') {
      // Chaque ami garde la mise en page qu'il a publiée avec son profil.
      const stack = PokefeetPokefav.createStack(
        src,
        favorite,
        'friend-avatar',
        PokefeetPokefav.styleFromStats(friend)
      );
      stack.classList.add('friend-avatar-stack');
      return stack;
    }

    const img = document.createElement('img');
    img.className = 'friend-avatar';
    img.alt = '';
    img.src = src;
    img.onerror = function () { this.onerror = null; this.src = icons ? icons.defaultPath() : './icon.png'; };
    return img;
  }

  // ── Affichage ──────────────────────────────────────────────
  function render() {
    const grid = $('friendsGrid');
    if (!grid) return;
    grid.innerHTML = '';

    friends.forEach(function (friend) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'friend-card';
      card.appendChild(avatarFor(friend));

      const name = document.createElement('span');
      name.className = 'friend-name';
      name.textContent = friend.pseudo;
      card.appendChild(name);

      const level = document.createElement('span');
      level.className = 'friend-level';
      level.textContent = T('friends.level', 'Niveau {level}').replace('{level}', friend.level);
      card.appendChild(level);

      const xp = document.createElement('span');
      xp.className = 'friend-xp';
      xp.textContent = T('friends.xpShort', '{xp} XP').replace('{xp}', formatNumber(friend.total_xp));
      card.appendChild(xp);

      card.addEventListener('click', function () { openDetail(friend); });
      grid.appendChild(card);
    });

    const count = $('friendsCount');
    if (count) {
      count.textContent = T('friends.count', '{count} ami(s)').replace('{count}', friends.length);
    }
    const empty = $('friendsEmpty');
    if (empty) empty.hidden = friends.length > 0;
  }

  // Chiffres du détail, groupés par mode pour rester lisibles d'un coup d'œil.
  const DETAIL_GROUPS = [
    ['friends.groupGeneral', 'Général', [
      ['total_xp', 'friends.totalXP', 'XP totale']
    ]],
    ['friends.groupDaily', 'Daily', [
      ['daily_played', 'friends.dailyPlayed', 'Jours de Daily'],
      ['daily_completed', 'friends.dailyCompleted', 'Daily terminés'],
      ['daily_perfects', 'friends.dailyPerfects', 'Daily parfaits']
    ]],
    ['friends.groupWeekly', 'Weekly', [
      ['weekly_played', 'friends.weeklyPlayed', 'Semaines de Weekly'],
      ['weekly_completed', 'friends.weeklyCompleted', 'Weekly terminés'],
      ['weekly_perfects', 'friends.weeklyPerfects', 'Weekly parfaits']
    ]],
    ['friends.groupMatch', 'Weekly Match', [
      ['match_played', 'friends.matchPlayed', 'Matchs publics joués'],
      ['match_found', 'friends.matchFound', 'Pokémon trouvés en match'],
      ['match_best_round', 'friends.matchBestRound', 'Meilleur score de round'],
      ['match_best_score', 'friends.matchBestScore', 'Meilleur score de match']
    ]],
    ['friends.groupMarathon', 'Marathon', [
      ['marathon_best_score', 'friends.marathonBestScore', 'Meilleur score Marathon'],
      ['marathon_best_streak', 'friends.marathonBestStreak', 'Meilleure série Marathon']
    ]],
    ['friends.groupCollection', 'Collection', [
      ['challenges_completed', 'friends.challenges', 'Challenges bonus terminés'],
      ['dex_found', 'friends.dexFound', 'Pokémon enregistrés']
    ]]
  ];

  function openDetail(friend) {
    const modal = $('friendDetailModal');
    const body = $('friendDetailBody');
    if (!modal || !body) return;
    body.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'friend-detail-head';
    header.appendChild(avatarFor(friend));

    const titles = document.createElement('div');
    titles.className = 'friend-detail-titles';
    const title = document.createElement('h4');
    title.id = 'friendDetailTitle';
    title.textContent = friend.pseudo;
    titles.appendChild(title);
    const level = document.createElement('p');
    level.className = 'friend-detail-level';
    level.textContent = T('friends.level', 'Niveau {level}').replace('{level}', friend.level);
    titles.appendChild(level);
    const updated = document.createElement('p');
    updated.className = 'friend-detail-updated';
    updated.textContent = T('friends.lastUpdate', 'Dernière mise à jour : {date}')
      .replace('{date}', formatDate(friend.updated_at));
    titles.appendChild(updated);
    header.appendChild(titles);
    body.appendChild(header);

    const stats = document.createElement('div');
    stats.className = 'friend-detail-stats';
    DETAIL_GROUPS.forEach(function (group) {
      const section = document.createElement('section');
      section.className = 'friend-stat-group';
      const heading = document.createElement('h5');
      heading.textContent = T(group[0], group[1]);
      section.appendChild(heading);

      const tiles = document.createElement('div');
      tiles.className = 'friend-stat-tiles';
      group[2].forEach(function (field) {
        const tile = document.createElement('div');
        tile.className = 'friend-stat-tile';
        const label = document.createElement('span');
        label.textContent = T(field[1], field[2]);
        const value = document.createElement('strong');
        value.textContent = formatNumber(friend[field[0]]);
        tile.appendChild(label);
        tile.appendChild(value);
        tiles.appendChild(tile);
      });
      section.appendChild(tiles);
      stats.appendChild(section);
    });
    body.appendChild(stats);

    const actions = document.createElement('div');
    actions.className = 'pk-modal-actions';

    const unfollow = document.createElement('button');
    unfollow.type = 'button';
    unfollow.className = 'danger';
    unfollow.textContent = T('friends.unfollow', 'Ne plus suivre');
    unfollow.addEventListener('click', async function () {
      const message = T('friends.unfollowConfirm', 'Ne plus suivre {pseudo} ?')
        .replace('{pseudo}', friend.pseudo);
      if (!confirm(message)) return;
      unfollow.disabled = true;
      const result = await PokefeetCloudProfile.removeFriend(friend.pseudo);
      unfollow.disabled = false;
      if (!result.ok) {
        showError(result);
        return;
      }
      closeDetail();
      setStatus(
        T('friends.unfollowed', '{pseudo} n’est plus dans vos amis.').replace('{pseudo}', friend.pseudo),
        '#4ade80'
      );
      await refresh();
    });
    actions.appendChild(unfollow);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'secondary';
    close.textContent = T('common.close', 'Fermer');
    close.addEventListener('click', closeDetail);
    actions.appendChild(close);
    body.appendChild(actions);

    modal.hidden = false;
    close.focus();
  }

  function closeDetail() {
    const modal = $('friendDetailModal');
    if (modal) modal.hidden = true;
  }

  // ── Données ────────────────────────────────────────────────
  async function refresh() {
    if (busy) return;
    busy = true;
    const button = $('refreshFriendsBtn');
    if (button) button.disabled = true;
    const result = await PokefeetCloudProfile.listFriends();
    busy = false;
    if (button) button.disabled = false;

    if (!result.ok) {
      if (result.code === 'no_account') return;
      setStatus(showError(result), '#f87171');
      return;
    }
    friends = Array.isArray(result.friends) ? result.friends : [];
    render();
  }

  function showGate(message) {
    const gate = $('friendsGate');
    const main = $('friendsMain');
    if (gate) gate.hidden = false;
    if (main) main.hidden = true;
    const input = $('friendsPseudo');
    if (input && !input.value) input.value = ownPseudo || '';
    if (message) setGateStatus(message, '#f59e0b');
  }

  function showMain() {
    const gate = $('friendsGate');
    const main = $('friendsMain');
    if (gate) gate.hidden = true;
    if (main) main.hidden = false;
  }

  async function checkProfile() {
    const result = await PokefeetCloudProfile.getOwn();
    if (!result.ok) {
      showGate();
      setGateStatus(showError(result), '#f87171');
      return;
    }
    if (!result.exists) {
      showGate(T('friends.needProfileShort', 'Envoyez votre profil une première fois pour débloquer cette page.'));
      return;
    }
    ownPseudo = result.pseudo || ownPseudo;
    showMain();
    await refresh();
  }

  async function sendOwnProfile() {
    const input = $('friendsPseudo');
    const pseudo = (input ? input.value.trim() : '') || ownPseudo;
    if (!pseudo) {
      setGateStatus(T('cloud.pseudoRequired', 'Choisissez un pseudo avant d’envoyer.'), '#f59e0b');
      if (input) input.focus();
      return;
    }
    const button = $('friendsSendProfileBtn');
    if (button) button.disabled = true;
    setGateStatus(T('cloud.sendingProfile', 'Envoi du profil…'));
    const result = await PokefeetCloudProfile.send(pseudo);
    if (button) button.disabled = false;

    if (!result.ok) {
      const message = showError(result);
      setGateStatus(message, '#f87171');
      return;
    }
    ownPseudo = result.pseudo || pseudo;
    setCookie('pk_pseudo', ownPseudo, 365);
    setGateStatus(
      T('friends.profileSent', 'Profil publié (niveau {level}).').replace('{level}', result.level || '—'),
      '#4ade80'
    );
    showMain();
    await refresh();
  }

  async function addFriend() {
    // Ajouter un ami suppose un compte en ligne : la popup le crée, puis l'ajout
    // se poursuit sans demander un second clic.
    if (!ownPseudo && typeof PokefeetOnlineAccount !== 'undefined') {
      if (!(await PokefeetOnlineAccount.ensure('friends'))) return;
      await checkProfile();
      if (!ownPseudo) return;
    }
    const input = $('friendPseudo');
    const pseudo = input ? input.value.trim() : '';
    if (!pseudo) {
      setStatus(T('friends.addPseudoRequired', 'Saisissez le pseudo d’un ami.'), '#f59e0b');
      if (input) input.focus();
      return;
    }
    if (ownPseudo && pseudo.toLowerCase() === ownPseudo.toLowerCase()) {
      setStatus(T('friends.selfFollow', 'Vous ne pouvez pas vous ajouter vous-même.'), '#f59e0b');
      if (typeof PokefeetModal !== 'undefined') {
        PokefeetModal.alert(T('friends.errorTitle', 'Amis'), T('friends.selfFollow', 'Vous ne pouvez pas vous ajouter vous-même.'));
      }
      return;
    }

    const button = $('addFriendBtn');
    if (button) button.disabled = true;
    setStatus(T('friends.adding', 'Ajout…'));
    const result = await PokefeetCloudProfile.addFriend(pseudo);
    if (button) button.disabled = false;

    if (!result.ok) {
      const message = showError(result);
      setStatus(message, '#f87171');
      if (result.code === 'no_profile') showGate(message);
      return;
    }
    if (input) input.value = '';
    setStatus(T('friends.added', '{pseudo} a rejoint vos amis.').replace('{pseudo}', result.pseudo || pseudo), '#4ade80');
    await refresh();
  }

  function bind() {
    const form = $('addFriendForm');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        addFriend();
      });
    }
    const refreshBtn = $('refreshFriendsBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', refresh);
    const sendBtn = $('friendsSendProfileBtn');
    if (sendBtn) sendBtn.addEventListener('click', sendOwnProfile);

    const modal = $('friendDetailModal');
    const closeBtn = $('friendDetailClose');
    if (closeBtn) closeBtn.addEventListener('click', closeDetail);
    if (modal) {
      modal.addEventListener('click', function (event) {
        if (event.target === modal) closeDetail();
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && modal && !modal.hidden) closeDetail();
    });
  }

  async function init() {
    ownPseudo = getCookie('pk_pseudo') || '';
    bind();
    if (typeof Migration !== 'undefined') {
      try { await Migration.ready; } catch (e) { /* sans migration */ }
    }
    if (typeof PokefeetProfileIcons !== 'undefined') {
      try { await PokefeetProfileIcons.load(); } catch (e) { /* avatars par défaut */ }
    }
    if (typeof PokefeetPokefav !== 'undefined') {
      try { await PokefeetPokefav.load(); } catch (e) { /* sans Pokémon favori */ }
    }
    await checkProfile();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
