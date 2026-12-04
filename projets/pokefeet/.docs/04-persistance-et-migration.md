# 04 — Persistance, migration et sauvegarde

## 1. Vue d'ensemble

| Support | Usage | Volatilité |
|---|---|---|
| **IndexedDB** | historiques Daily/Weekly, Dex, complétions de challenges | persistante, par origine |
| **Cookies** | préférences (langue, pseudo, cosmétiques, mode rapide), meilleurs scores Marathon | ~365 jours, effacés avec les cookies |
| **localStorage** | reprise de session Marathon | persistante, effacée manuellement |
| **sessionStorage** | état d'un challenge bonus en cours, catégorie de cosmétiques | onglet |
| **Fichier `.txt`** | export/import complet | manuel |

Aucune donnée ne quitte l'appareil, sauf la sauvegarde envoyée à la demande au Worker de sauvegarde en ligne (§6.5). Le changement d'origine (domaine, port, protocole) ou le nettoyage du navigateur fait perdre l'ensemble.

---

## 2. IndexedDB

### 2.1 `PokefeetDB` — version 4

| Store | Clé | Valeur | Écrit par | Lu par |
|---|---|---|---|---|
| `daily_results` | `date` | `{date, score, results, wrongGuesses, importedInDex}` | `js/features/daily/daily.js`, `js/data/data-manager.js` | `js/features/daily/daily.js`, `js/features/stats/stats.js`, `js/features/history/history.js`, `js/features/history/history-curve.js`, `js/features/history/old-daily.js`, `js/data/data-manager.js`, `daily-to-dex` |
| `weekly_results` | `date` | idem | `js/features/weekly/weekly.js`, `js/data/data-manager.js` | `js/features/weekly/weekly.js`, `js/features/stats/stats.js`, `js/features/history/history.js`, `js/features/history/history-curve.js`, `js/features/history/old-daily.js`, `js/data/data-manager.js` |

Le store est créé par `onupgradeneeded` dans chaque module qui ouvre la base ; la version cible est toujours 4.

### 2.2 `PokefeetDexDB` — version 4

| Store | Clé | Valeur |
|---|---|---|
| `dex_entries` | `index` | `{index, found, firstFoundDate, count}` |

Écrit par `Dex.markFound()`, `Dex.addNewDexEntry()`, donc indirectement par Daily, Weekly, challenges bonus et imports. Lu par `Dex.getProgress()`, `js/features/stats/stats.js`, `challenge.js`, `challenge-manager.js`.

### 2.3 `PokefeetChallengeDB` — version 4

| Store | Clé | Index | Valeur |
|---|---|---|---|
| `challenge_completions` | `challengeId` | `completedAt` | `{challengeId, completedAt, fails}` |

Écrit par `ChallengeStorage.markChallengeCompleted()` et `putCompletion()` (import). Lu par `ChallengeStorage.getAllCompletions()` (liste, stats, cosmétiques, export).

### 2.4 Motif d'écriture dangereux

`saveDailyToDB()` et `saveWeeklyToDB()` font :

```js
store.clear();                    // vide tout le store
for (const date in historyObj) {
  store.put({ date, importedInDex: false, ...historyObj[date] });
}
```

Conséquences :

- deux onglets qui sauvegardent en même temps peuvent **perdre l'historique de l'autre** ;
- `importedInDex` est remis à `false` à chaque réécriture complète, puis recalculé ;
- une erreur au milieu de la boucle laisse la base vide ou partielle (la transaction protège l'atomicité, mais le `clear` est dans la même transaction : en cas d'erreur, `tx.onerror` rejette et la transaction est annulée — le risque principal reste l'écrasement concurrent).

### 2.5 Ouverture et timeouts

Plusieurs modules implémentent un timeout de 5 s (`idbTimedOut`) et un handler `onblocked` avec le message « close other tabs ». `js/data/migration.js` utilise 8 s. Aucun module ne partage son instance : chaque fichier ouvre sa propre connexion et la referme rarement (sauf `js/features/stats/stats.js` pour le Dex).

---

## 3. Cookies

| Cookie | Valeur | Écrit par | Lu par | Durée |
|---|---|---|---|---|
| `pokefeet_language` | `fr` / `en` | `js/i18n/translate.js` | `js/i18n/translate.js` | 365 j |
| `pk_best` | entier | `js/features/marathon/game.js`, `js/data/data-manager.js` | `js/features/marathon/game.js`, `js/features/stats/stats.js`, `js/data/data-manager.js`, `challenge-manager.js` | 365 j (3650 j à l'import) |
| `pk_best_streak` | entier | `js/features/marathon/game.js`, `js/data/data-manager.js` | `js/features/marathon/game.js`, `js/features/stats/stats.js`, `js/data/data-manager.js`, `challenge-manager.js` | 365 j |
| `pk_fast_mode` | `true` / `false` | `js/features/marathon/game.js`, `settings.html` | `js/features/marathon/game.js` | 365 j |
| `pk_pseudo` | chaîne ≤ 30 | `settings.html` (inline) | `js/features/stats/stats.js`, `custom-create-ui.js`, page crédits | 365 j |
| `pk_cosmetic_bg` | `Value` ou `null`/`default` | `js/features/settings/cosmetics.js` | `js/features/settings/cosmetics.js` | 365 j |
| `pk_cosmetic_btn` | `Value` ou `null`/`default` | `js/features/settings/cosmetics.js` | `js/features/settings/cosmetics.js` | 365 j |
| `pk_account_uuid` | UUID v4 du compte | `js/data/account.js` | `js/data/account.js`, `js/data/data-manager.js`, `js/data/cloud-save.js` | 3650 j |
| `pk_daily_result_v2` | JSON legacy | **plus personne** | `js/data/migration.js` (backup uniquement) | 3650 j |
| `pk_weekly_result_v1` | JSON legacy | **plus personne** | personne | — |

**Constat important** : `js/data/migration.js` sauvegarde `pk_daily_result_v2` dans `backupData` mais **ne le convertit pas** en IndexedDB. Les anciennes sauvegardes cookie ne sont donc plus lues par le jeu. Le commentaire « Data is still safe in cookies » est trompeur : les données restent dans le cookie, mais l'application ne les exploite plus.

---

## 4. `localStorage` et `sessionStorage`

| Clé | Support | Contenu | Producteur |
|---|---|---|---|
| `pk_practice_session` | localStorage | session Marathon (voir doc 03) | `js/features/marathon/game.js` |
| `challenge_manager_state` | sessionStorage | `{challengeId, currentIndex, currentFails, gameActive, seed}` | `ChallengeManager.startChallenge()` |
| `cosmetic_Background_cat` | sessionStorage | catégorie active de cosmétiques | inline `settings.html` |
| `cosmetic_Background-Buttons_cat` | sessionStorage | idem | inline `settings.html` |

Le `sessionStorage` des challenges n'est pas nettoyé à la fin : `completeChallenge()` ne supprime pas `challenge_manager_state`. Une nouvelle partie écrase l'état, mais un retour sur un challenge peut restaurer un état périmé.

---

## 5. Migration (`js/data/migration.js`)

### 5.1 Déclenchement

`Migration.run()` est appelé immédiatement à la fin du script, sur **toutes les pages** qui incluent `js/data/migration.js`. Il expose une promesse `Migration.ready`, attendue par `daily`, `weekly`, `stats`, `old_daily` et `challenge.html`.

### 5.2 Déroulement

1. Sauvegarde les cookies connus dans `backupData.cookies`.
2. `isAlreadyAtTarget()` ouvre les 3 bases et vérifie `db.version >= 4`.
3. Si toutes sont à 4 : `ready` est résolue immédiatement.
4. Sinon, `Promise.all([migratePokefeetDB(), migrateDexDB(), migrateChallengeDB()])` :
   - lecture de toutes les données existantes avant upgrade (`readAllData`) ;
   - ouverture avec la version cible (déclenche `onupgradeneeded`) ;
   - création des stores manquants ;
   - réécriture des données lues (`writeAllData`).
5. Succès : notification « Base de données mise à jour (v4) ».
6. Échec : popup d'erreur avec un rapport exportable (cookies, backup, user agent, stack).

### 5.3 Limites

- **Pas de migration des cookies vers IndexedDB** : seuls les schémas de bases sont migrés.
- **Fusion multi-onglets** : `onblocked` produit une erreur, l'utilisateur doit fermer les autres onglets.
- **Pas de version de données applicative** : si un store change de forme, rien ne le détecte.
- **Pas de transaction inter-bases** : les 3 migrations sont parallèles et indépendantes ; un échec partiel laisse un état mixte.
- **Le rapport d'erreur peut contenir des données personnelles** (pseudo, historique) : il est généré localement, mais l'utilisateur peut le partager.

---

## 6. Export de sauvegarde (`js/data/data-manager.js`)

### 6.1 Format

```text
POKEFEET_SAVE v3
Exported: <ISO>
---DATA---
<JSON compact>
---HASH---
<FNV-1a 32 hex>
```

`buildPayloadObj()` lit :

- `daily_results` (tout le store) ;
- `weekly_results` (tout le store) ;
- cookies `pk_best`, `pk_best_streak` ;
- `challenge_completions` (tout le store) ;
- `account.uuid` : l'UUID du compte (`js/data/account.js`), qui verrouille le fichier sur ce compte.

Puis `createExportText()` sérialise et calcule le hash. Le fichier est téléchargé via un `Blob` et un `<a download>`.

### 6.2 Import de fichier

1. `parseImportText()` sépare sur `---DATA---` puis `---HASH---`.
2. Vérifie le hash FNV-1a et l'appartenance du fichier : `payload.account.uuid` doit être celui du compte courant. Un fichier sans UUID est une ancienne sauvegarde, adoptée par le compte ; un UUID différent est refusé.
3. `mergePayloadIntoCookies()` :
   - **Daily** : ajoute les dates absentes ; en cas de conflit (même date, contenu différent), demande confirmation par `confirm()` et garde fichier ou cookie ;
   - **Weekly** : ajoute uniquement les dates absentes ; **aucune résolution de conflit** ;
   - **Marathon** : garde le maximum entre fichier et cookies ;
   - **Challenges** : `mergeChallenges()` ajoute les complétions absentes ;
   - **Dex** : pour chaque date Daily importée non marquée `importedInDex`, reconstruit la liste déterministe et appelle `Dex.markFound()` sur **tous** les Pokémon de la liste — y compris ceux qui ont échoué. C'est un bug de fidélité.
4. Affiche une notification et rafraîchit l'aperçu.

### 6.3 Import manuel Daily/Weekly

`js/data/data-manager.js` expose deux imports texte :

- **Daily** : en-tête `Pokefeet Daily — YYYY-MM-DD — score N` ou `Pokefeet Daily (mini) — ...`, suivi de 5 lignes de 5 carrés (`🟩🟧🟥`) ou d'une ligne de 5 emojis pour le mini.
- **Weekly** : même principe avec 10 lignes / 10 emojis.

Interprétation :

- `🟥🟥🟥🟥🟥` → `{outcome:'fail', attempts:5}` ;
- sinon `attempts = nombre de 🟧`, score recalculé `10 - 2*attempts` ;
- le format mini perd la nuance : un `🟧` devient `attempts: 1`, donc 8 points ;
- le score déclaré est comparé au score recalculé ; un écart est signalé mais **le score recalculé est conservé**.

Commande spéciale : `!DEL:YYYY-MM-DD` dans la zone Daily supprime l'entrée correspondante.

### 6.4 Suppressions

- `deleteBestBtn` : supprime `pk_best` et `pk_best_streak`.
- `deleteDailyBtn` : `store.clear()` sur `daily_results` uniquement.
- Aucun bouton ne supprime `weekly_results`, le Dex ou les challenges.

### 6.5 Sauvegarde en ligne

Le bouton **Paramètres › Données › Sauvegarde en ligne** envoie le texte exporté
au Worker `pokefeet-backend` (`POST /saves`), avec l'UUID du compte et un
pseudo. `GET /saves?uuid=…` renvoie la dernière sauvegarde, que
`DataManager.importSaveText()` valide et fusionne comme un fichier.

- le Worker conserve les 5 derniers envois, sans les interpréter ;
- un pseudo déjà pris par un autre UUID répond `409` : le jeu ouvre une popup
  pour choisir un autre pseudo ou annuler, et rien n'est écrit ;
- le pseudo peut être changé à chaque envoi, tant qu'il reste libre ;
- `js/data/cloud-save.js` porte le plafond de 1 Mo, identique au Worker ;
- l'UUID est le seul justificatif : le copier depuis l'onglet Profil est le seul moyen de retrouver le compte en ligne sur un autre appareil ; l'interface ne permet pas encore de saisir un UUID existant, donc un appareil neuf doit d'abord recevoir cet UUID (à prévoir si le transfert entre appareils devient un usage courant).

### 6.6 Profil public (`userstats`) et amis

Le bouton **Envoyer mon profil** (Paramètres › Données) et chaque envoi de
sauvegarde en ligne appellent `POST /profile` avec `{ uuid, pseudo, stats }`.
Le Worker crée ou met à jour **une seule ligne `userstats` par compte**
(niveau, XP totale, photo de profil, compteurs Daily/Weekly/Marathon,
challenges, Pokédex) ; il ne reçoit jamais le fichier de sauvegarde par cette
route. Le couple `uuid`/`pseudo` suit les mêmes règles que `POST /saves`
(pseudo unique, casse ignorée, popup de conflit côté jeu).

La page `amis.html` (`js/features/friends/friends.js`) :

- vérifie d'abord `GET /profile?uuid=…` ; sans profil publié, elle propose le
  bouton **Envoyer mon profil** au lieu d'afficher la liste ;
- ajoute un ami par pseudo (`POST /friends`), refuse de s'ajouter soi-même et
  refuse une personne qui n'a pas publié son profil ;
- affiche les amis en grille et ne télécharge que leur ligne `userstats`
  (`GET /friends?uuid=…`), jamais leur sauvegarde ;
- le bouton **Rafraîchir** relit ces résumés ; cliquer une carte ouvre le détail
  et permet de **ne plus suivre** (`DELETE /friends`).

Les erreurs du Worker (pseudo pris, pseudo inconnu, profil absent, serveur
injoignable) sont affichées dans `PokefeetModal` (`js/ui/modal.js`).

Le résumé porte aussi le Pokémon favori (`idpokefav`, `pokefavshiny`), affiché
derrière la photo de profil du joueur et de ses amis.

Les photos de profil et les icônes achetées sont ajoutées à l'export v3 sous
`profile: { icon, purchases, pokefav, pokefavLayout }` ; un import fusionne les
achats, rééquipe l'icône si elle est débloquée sur l'appareil, reprend le favori
et sa mise en page.

`pokefavLayout` reprend le cookie `pk_pokefav_layout`
(`{ zoom, spriteZoom, front, x, y }`, `null` = automatique) : le zoom du
dresseur, celui du Pokémon, le plan et l'ancrage voyagent donc avec la
sauvegarde et sont réappliqués à l'import, y compris quand un axe revient à
`auto`.

### 6.7 Base de données de test

**Paramètres › Développeur** propose « Utiliser la base de données de test ».
La case demande le mot de passe de `prediction.html` à chaque activation (seul
le hash SHA-256 est comparé, aucun accord n'est enregistré), puis toutes les
requêtes du Worker de l'onglet portent `X-Pokefeet-Env: test` : sauvegardes,
profil et amis passent alors par la base D1 `DB_TEST`. Le choix est stocké dans
`sessionStorage` (`pk_test_db`) et disparaît à la fermeture de l'onglet ; sans
l'en-tête, le Worker utilise la base de production.

---

## 7. Flux de données par fonctionnalité

| Action | Écritures | Lectures préalables |
|---|---|---|
| Fin de Daily | `daily_results` (clear + put de tout l'historique), Dex `markFound` pour les gagnants | historique complet, Dex |
| Fin de Weekly | `weekly_results` (clear + put), Dex | historique complet, Dex |
| Challenge réussi | `challenge_completions` put, Dex pour toute la `FeetList` | challenges JSON, Pokémons |
| Choix cosmétique | cookie `pk_cosmetic_*` | `data/cosmetics/` (via `data/cosmeticsfiles.json`), complétions |
| Marathon correct | `localStorage` session, cookies best | session, cookies |
| Import fichier | les 2 stores + challenges + cookies + Dex | fichier, bases |
| Sauvegarde en ligne (envoi) | base D1 du Worker | stores, cookies, UUID |
| Sauvegarde en ligne (réception) | même fusion qu'un import fichier | Worker, puis fichier |
| Envoi du profil | base D1 `userstats` du Worker | niveau, photo de profil, compteurs, UUID |
| Page Amis | aucune écriture locale | `GET /profile`, `GET /friends` |
| Migration | upgrade des 3 bases | données existantes |

---

## 8. Recommandations pour la restructuration

1. **Un seul module `db`** exposant `openDB()`, `withStore()`, `getAll()`, `putAll()`, avec une seule promesse `ready`.
2. **Remplacer `clear + putAll`** par des `put` unitaires ou une transaction différentielle.
3. **Ajouter une version de schéma** dans les stores et dans le fichier d'export.
4. **Migrer réellement les cookies legacy** une fois, avec un flag `legacyMigrated`.
5. **Séparer** export/import de la logique de jeu ; valider le payload avec un schéma.
6. **Décider du sort du Dex à l'import** : reconstruire uniquement les gagnants, pas toute la liste.
7. **Ajouter un verrou d'onglet** (`BroadcastChannel` ou `navigator.locks`) pour les écritures d'historique.

Voir [16-code-mort-et-orphelins.md](./16-code-mort-et-orphelins.md) et [18-plan-de-restructuration.md](./18-plan-de-restructuration.md).
