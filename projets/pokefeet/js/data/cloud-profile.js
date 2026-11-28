// cloud-profile.js — profil en ligne et liste d'amis (Worker `pokefeet-backend`)
//
// Le profil est un résumé `userstats` d'une seule ligne : niveau, XP, photo de
// profil et compteurs. Il est créé ou remplacé par `POST /profile`, et les amis
// ne téléchargent que ce résumé (`GET /friends`), jamais la sauvegarde.
const PokefeetCloudProfile = (function () {
  function baseUrl() {
    return (typeof PokefeetCloud !== 'undefined')
      ? PokefeetCloud.API_URL.replace(/\/+$/, '')
      : '';
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (e) {
      return {};
    }
  }

  async function call(path, options) {
    const base = baseUrl();
    if (!base) return { ok: false, code: 'no_server', error: 'Adresse du serveur indisponible.' };
    const init = Object.assign({}, options || {});
    // Même en-tête que les sauvegardes : la base de test suit le réglage
    // « Paramètres › Développeur » de l'onglet courant.
    if (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.headers) {
      init.headers = PokefeetCloud.headers(init.headers);
    }
    let response;
    try {
      response = await fetch(base + path, init);
    } catch (e) {
      return { ok: false, code: 'network', error: String((e && e.message) || e) };
    }
    const data = await readJson(response);
    if (!response.ok) {
      return {
        ok: false,
        code: data.code || 'http',
        status: response.status,
        error: data.error || null
      };
    }
    return Object.assign({ ok: true }, data);
  }

  function accountUuid() {
    if (typeof PokefeetAccount === 'undefined') return null;
    return PokefeetAccount.get();
  }

  // Publie (ou met à jour) la ligne `userstats` du compte.
  async function send(pseudo) {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    if (typeof PokefeetProfileSummary === 'undefined') {
      return { ok: false, code: 'no_summary', error: 'Résumé de statistiques indisponible.' };
    }
    if (typeof PokefeetProfileIcons !== 'undefined' && PokefeetProfileIcons.load) {
      try { await PokefeetProfileIcons.load(); } catch (e) { /* icône par défaut */ }
    }

    let stats;
    try {
      stats = await PokefeetProfileSummary.build();
    } catch (e) {
      return { ok: false, code: 'stats', error: String((e && e.message) || e) };
    }

    return call('/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid: uuid, pseudo: pseudo, stats: stats })
    });
  }

  // Vrai quand ce compte a déjà publié son profil.
  async function getOwn() {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    return call('/profile?uuid=' + encodeURIComponent(uuid), { method: 'GET' });
  }

  async function addFriend(pseudo) {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    return call('/friends', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid: uuid, pseudo: pseudo })
    });
  }

  async function listFriends() {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    return call('/friends?uuid=' + encodeURIComponent(uuid), { method: 'GET' });
  }

  async function removeFriend(pseudo) {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    return call(
      '/friends?uuid=' + encodeURIComponent(uuid) + '&pseudo=' + encodeURIComponent(pseudo),
      { method: 'DELETE' }
    );
  }

  return {
    send: send,
    getOwn: getOwn,
    addFriend: addFriend,
    listFriends: listFriends,
    removeFriend: removeFriend
  };
})();
