# 2. Fonctionnalités

Ce document décrit **tout ce que l'application sait faire**, fonctionnalité par fonctionnalité. Pour
chaque sujet : le but, les points d'entrée, les règles, les données écrites et les cas limites.

Sommaire :

1. Compte local et écran d'accueil
2. Heure UTC, quotas quotidiens et hors-ligne
3. Moteur gacha
4. Ouverture d'un booster
5. Collection
6. Mine Pick
7. Mine
8. Marchand itinérant (Wandering Trader)
9. Sparks et achats
10. Binders et partage
11. Cartes promo
12. Codes (redeem et codes personnels)
13. Distributions (cadeaux)
14. Trophées, expérience et niveau
15. Titres de joueur
16. Profil et carte de profil
17. Notifications de jeu et toasts
18. Statistiques
19. Informations
20. Paramètres
21. Overlay de stream
22. PWA et hors-ligne
23. Outils annexes (admin, gamemaster)
24. Rapport d'erreur et préchargement des images
25. Illager Shop et monnaies personnalisées
26. Amis, likes et niveau d'amitié
27. Échanges entre joueurs
28. Wishlist

---

## 1. Compte local et écran d'accueil

**But.** Aucun serveur : « créer un compte » signifie initialiser localement la base et générer un
UUID.

- Au démarrage, si `user_state["account"]` existe → l'application démarre normalement. Sinon →
  écran d'accueil (`js/UI/views/OnboardingView.js`) avec deux choix :
  1. **Créer une nouvelle sauvegarde** : génère un UUID v4 (`crypto.randomUUID()`), écrit
     `account = { uuid, createdAt }`, initialise `settings`, `quota`, `stats`, `giftSync`, `sparks`
     et appelle `navigator.storage.persist()` pour limiter le risque d'éviction.
  2. **Importer une sauvegarde `.save`** : restaure tout, dont l'UUID d'origine (voir
     `database.md`).
- L'écran d'accueil propose aussi le choix de la langue avant la création du compte ; le miroir
  `localStorage` est utilisé pour l'appliquer sans flash.
- Le **reset complet** supprime toutes les données, UUID compris, puis recharge la page : retour à
  l'écran d'accueil.
- L'UUID est **immuable** et visible/copiable dans les Paramètres (il sert à recevoir des cadeaux).
- Un identifiant v4 est validé partout (`UUID_V4_PATTERN`) ; un UUID invalide dans un `.save`
  provoque un refus de l'import.

## 2. Heure UTC, quotas quotidiens et hors-ligne

**But.** Toutes les remises à zéro (boosters, pioches, blocs, échanges) sont alignées sur
**minuit UTC**, sans faire confiance à l'horloge système.

- Source : liste ordonnée de fournisseurs dans `timeSync.providers` de `config.json`
  (`timeapi.io`, `cloudflare.com/cdn-cgi/trace`, l'en-tête `date` de `index.html`,
  `worldtimeapi.org`), avec `requestTimeoutMs` (4000) et `resyncIntervalMs` (900000 = 15 min).
- **`Date.now()` n'est jamais utilisé.** Le temps courant est estimé par
  `apiUtcMs + (performance.now() − perfNow)`.
- Hors-ligne dans la même session de page : l'estimation par `performance.now()` reste valable.
- Hors-ligne après rechargement : le temps est **figé** à `lastKnownUtcMs` ; aucun reset n'est
  possible tant que l'API n'a pas répondu.
- Le temps estimé ne recule jamais (`max` avec `lastKnownUtcMs`).
- **Quota boosters** : `boosters.dailyFreeBoosters` (3) boosters gratuits par jour, valables pour
  n'importe quelle extension. S'ajoutent `bonusBoosters` (par extension, cadeaux/codes) et
  `purchasedBoosters` (achetés en Sparks, globaux, jamais remis à zéro). Ordre de dépense :
  quotidien → bonus de l'extension → achetés.
- Le quota **quotidien** est le seul qui expire : `DateSyncManager.storeDailyBooster()` déplace un
  booster du jour dans le bonus d'une extension, dans une seule transaction. Aucune heure fiable
  n'est exigée : le transfert ne fait que déplacer un quota qu'un reset fiable a déjà accordé, il
  n'en crée jamais.
- Les compteurs sont exposés à l'en-tête par `QUOTA_UPDATED`, et l'heure par `CLOCK_TICK`.
- Sans heure fiable, les vues affichent un placeholder (`--:--:--`) et désactivent ce qui dépend
  d'un reset.

## 3. Moteur gacha

`js/business/GachaEngine.js`, pur et sans état.

- Un booster contient `boosters.cardsPerBooster` cartes (5).
- Probabilités par emplacement lues dans `boosters.rarityConfigPath`
  (`settings/defaultRarity.json`) ; une extension peut surcharger sa table dans son fichier.
- Une fois la rareté R tirée, la carte est tirée au hasard parmi les cartes de rareté R de
  l'extension.
- Doublons autorisés dans un même pack.
- **Godpack** : `boosters.godpackChancePercent` (0,5 %) — le pack entier est alors composé des
  raretés hautes selon la table.
- Les tirages sont déterministes dans les fonctionnalités qui seedent le générateur (Mine Pick,
  Mine, Marchand) et libres (`crypto` quand disponible) pour l'ouverture réelle et le butin.

## 4. Ouverture d'un booster

Vue : `js/UI/views/OpeningView.js`. C'est l'écran par défaut.

**Séquence.**

1. **Écran de sélection** : combo d'extensions, flèches de navigation, aperçu 3D du booster
   sélectionné, quota restant, compte à rebours de reset si vide, bouton d'ouverture (ou achat).
2. **Tirage et persistance avant l'animation** : `BoosterManager.openBooster()` écrit les cartes,
   les statistiques, l'historique et la récompense en Sparks dans **une seule transaction**. Si le
   joueur ferme l'onglet pendant la révélation, il ne perd rien.
3. **Scène** : le booster 3D (ou l'image 2D de secours) tourne, se fait tourner au doigt/souris, et
   s'ouvre sur un tap ou un swipe vers le haut.
4. **Projecteur** : une grande carte face cachée à la fois ; un clic/tap (ou swipe gauche) la
   retourne, puis avance sans la remettre face cachée ; « Précédent » revient en arrière.
5. **Résumé** : les 5 cartes en grille, chacune ouvrant sa fiche (illustration, nom, rareté, statut
   nouvelle/possédée) ; « Terminer » ne fait **aucune écriture** ; « Copier le code du booster »
   met un code `minecards:<base64url>` dans le presse-papier.

**Règles.**

- Ordre de dépense : `dailyRemaining`, puis `bonusBoosters[setId]`, puis `purchasedBoosters`.
- Quand tout est épuisé, le bouton propose d'acheter un booster pour
  `boosters.extraBoosterPriceSparks` (1500 Sparks). L'achat et le crédit sont atomiques
  (`BoosterManager.buyExtraBooster`) ; le booster acheté survit au reset et est dépensé en dernier.
  L'achat enchaîne directement sur l'ouverture ; un solde insuffisant désactive le bouton et
  montre le manque.
- **Code de partage** : `js/utils/BoosterCode.js` encode l'extension et la position de chaque carte
  dans le tableau `Cards` (pas la carte entière), pour rester sous ~150 caractères.
- **Aperçu 3D** : scène non interactive qui tourne seule ; changer d'extension change la texture.
  La scène est réutilisée pour l'ouverture (voir `01-architecture.md` §1.8).
- **Mode focus** : pendant le rituel, la marque, les compteurs, la barre du bas, l'aide de page et
  le titre de la vue sont masqués (`body.is-focus`, `js/utils/FocusMode.js`).
- **Cas limite** : sortir de la scène avec `Échap` déclenche `REVEAL_FINISHED` pour que les
  notifications des cartes non retournées ne soient pas perdues.
- **Stocker un booster quotidien** : tant qu'il en reste, « Stocker en bonus » parque le booster
  du jour dans le bonus d'une extension, qui ne subit pas le reset (sinon le reliquat est perdu à
  minuit UTC). Un booster par geste, donc le joueur choisit l'extension à chaque fois
  (`OpeningView.handleStoreClick`) ; quand une seule extension est sortie, elle est choisie sans
  dialogue. La liste des extensions est celle des sorties, la même que celle du bonus des
  récompenses de connexion. Après le stockage, la board des récompenses de connexion est
  ré-offerte (`dailyRewardPopup.openIfDue()`) : elle ne se déclenche sinon qu'après l'ouverture
  d'un booster, donc jamais pour un joueur qui ne fait que garer ses boosters.
- **Extension à venir** : elle apparaît dans le combo (et son aperçu 3D) dès qu'elle entre dans la
  fenêtre `boosters.upcomingPreviewDays`, sans pouvoir être ouverte.
- **Annonce de sortie** : au premier chargement qui suit la `releaseDate` (fenêtre
  `boosters.releaseAnnouncementDays`, 7 jours par défaut), une popup annonce l'extension (nom,
  texture, date de sortie), une seule fois par compte (`user_state["setAnnouncements"]`), avant
  tout cadeau automatique.
- **Cadeau automatique** : un `AutoClaim` qui devient éligible pendant l'ouverture n'est distribué
  qu'après « Terminer », quand le sélecteur revient à l'écran.

## 5. Collection

Vue : `js/UI/views/CollectionView.js`, catalogue via `CollectionManager`.

- Grille de toutes les cartes du catalogue, **silhouettes grisées** pour les manquantes.
- **Filtres & tri** dans une popup : extensions (multi), raretés (multi), famille Promo, statut
  (toutes / possédées — défaut / manquantes / vendables), style, et tri (index du fichier par
  défaut, numéro, rareté, style, quantité possédée, date d'obtention) avec sens.
- **Bouton cœur** sur les cartes possédées : `profile.defaultFavorites` (3) favoris au départ, puis
  jusqu'à `profile.maxFavorites` (5) avec les emplacements achetés. Une tentative alors que la liste
  est pleine propose d'acheter le slot suivant, puis rejoue le cœur.
- **Fiche d'une carte** : détail, vente/achat, favori, code (mode développeur).
  - Vendre un exemplaire crédite `sparks.sellPrice[rarity]`.
  - Acheter un exemplaire coûte `sparks.buyPrice[rarity]`.
  - Le dernier exemplaire ne peut pas être vendu ; `Maj+S`/`Maj+V` vendent tous les doublons en
    laissant une copie.
- **Numérotation** : chaque entrée porte `cardId` (champ `Index`, « SERIE-A1 / W001 ») et `index`
  (position dans le tableau `Cards` du fichier). Le tri par numéro compare en `numeric: true`
  (`W2` avant `W10`).
- **Promos** : une promo non possédée n'apparaît pas ; le groupe n'apparaît qu'à la première copie
  obtenue ; aucune promo ne compte dans la complétion.
- **Binders** : bouton dans l'en-tête de la page de collection ; ils ne figurent plus dans
  l'en-tête global, où l'inventaire a remplacé les compteurs.
- Toute vente retire les placements excédentaires des binders (`BinderManager.reconcile()`), en
  commençant par les emplacements les plus lointains.

## 6. Mine Pick

Vue : `js/UI/views/MinePickView.js`, état via `MinePickManager`. Onglet « Pick ».

- **Plateau quotidien** : `minePick.boosterCount` (10) boosters simulés, listés un par ligne avec
  leur texture, leur nom et leurs **cinq cartes face visible**.
- **Deux clics pour ouvrir** : le premier sélectionne la ligne (rien n'est consommé), le second
  l'ouvre. Évite de dépenser une pioche sur un frolement.
- **Pioches gratuites** : `minePick.picksPerDay` (3), remises à zéro à minuit UTC.
- **Après pioche** : la ligne reste avec la carte gardée (marquée « Gardée ») et un bouton
  désactivé ; les 10 lignes s'épuisent vraiment.
- **Mélange** : les cinq cartes se rassemblent au même point, l'ordre du DOM change pendant
  qu'elles sont empilées, puis elles repartent vers les emplacements — impossible de suivre une
  carte.
- **Rareté révélée tard** : l'anneau de rareté n'apparaît sur le plateau qu'avec `is-revealed`
  (après pioche), et sur la scène qu'avec `is-summary` (après le dernier retournement).
- **Déterminisme** : plateau et mélanges sont tirés de `minePick.seedSalt` +
  `minePick.setWeightExponent` + jour UTC + UUID du compte. Un rechargement redonne le même plateau.
- **Pioche achetée** : `minePick.extraPickPriceSparks` (1000 Sparks) une fois gratuit et bonus
  épuisés ; stockée dans `bonusPicks`, elle survit au reset et n'est dépensée qu'en dernier.
- La carte gardée est écrite avec l'état de la pioche dans **une seule transaction** et annoncée
  par `CARDS_OBTAINED` (source `minepick`) ; la feature ne touche jamais `stats`.
- **Packs d'amis** : au premier chargement du jour (ou à minuit UTC), `FriendPickManager` tire cinq
  amis parmi les joueurs suivis (un même joueur peut revenir) et demande au worker un pack **réel**
  de chacun, ouvert il y a **moins de 72 h**. Ils prennent les **lignes 1 à 5** et remplacent les
  packs simulés — le plateau garde ses dix lignes, donc ses trois pioches et sa mise en page. Chaque
  ligne porte l'avatar et le pseudo du joueur ; piocher dedans crédite `1 + rareté` XP à cette
  amitié (`FriendshipManager.recordPackPicks`). Le pack se joue sur l'appareil du pioché, mais
  appartient à l'autre : la pioche est **rapportée** au worker (`POST /picks/selected`, une carte par
  pack et par joueur), qui refuse un code qui n'est pas une ouverture du propriétaire et stocke l'XP
  (`1 + rareté`). La rareté est celle que l'ouverture a enregistrée **avec** la carte, jamais celle
  du corps de la pioche : un client qui gonfle la rareté ne gagne rien. Le propriétaire lit ses pioches (`GET /picks/selected`), crédite **la même** XP
  d'amitié — celle stockée, jamais recalculée — reçoit la notification « X, ton ami, a pioché <carte>
  depuis ton booster » (`FRIEND_PICK_TAKEN`, type de notification `friend`) puis acquitte
  (`POST /picks/selected/read`). Un rapport qui ne peut pas partir attend dans `friendPicks.outbox`
  et repart au démarrage suivant ; un refus définitif (4xx) est abandonné.
- **Mémoire des packs reçus** : leurs codes sont gardés **cinq jours** et renvoyés au worker, qui ne
  propose jamais deux fois le même pack. Le worker n'ayant pas accès à la sauvegarde en ligne (un
  blob déflaté), le client lui envoie ses dix dernières ouvertures (`POST /picks/openings`, écriture
  idempotente par `(uuid, code)`) à chaque ouverture et au démarrage.
- **Sauvegarde** : l'état du jour est écrit dans `user_state["friendPicks"]`, puis poussé en ligne par
  la sauvegarde automatique, avec son propre interrupteur (`friendpick`) dans les options développeur.

## 7. Mine

Vue : `js/UI/views/MineBlockView.js`, état via `MiningManager`, règles dans `settings/mining.json`.

- **Blocs du jour** : `mining.blocksPerDay` (50) blocs minés un par un. Le bloc courant s'affiche en
  grand au centre, avec son nom, le nombre de blocs restants et les ressources récoltées (icône +
  quantité ; les noms sont dans l'inventaire et le libellé accessible).
- **Coups** : chaque coup augmente la craquelure (table `Cracks` de `mining.json`, textures
  `assets/img/blocks/break/<n>.png`). Le nombre de coups restants n'est jamais écrit.
- **Casse** : le bloc disparaît, le butin « s'échappe » (un élément volant par unité), un toast par
  récompense, puis le bloc suivant arrive après `mining.nextBlockDelayMs` (100 ms).
- **Cinq sortes de blocs** décrites par `Weight` (fréquence), `Hardness` (3 à 30 coups) et
  `Rewards` (poussière garantie, Sparks parfois). Le chemin des textures et des sons est dérivé de
  l'id du bloc.
- **Déterminisme** : séquence du jour tirée de `mining.seedSalt` + jour UTC + UUID + rang du bloc.
  Un rechargement reprend le bloc en cours avec ses coups déjà portés (`clicks` seul est stocké).
- **Ressources** : chaque matière a un slug stable (`"Stone Dust"` → `stone_dust`), qui sert de clé
  de sauvegarde, de nom de texture et de clé i18n.
- **Inventaire** : le coffre (`assets/img/chest-sprite.webp`, la planche 7 × 6 des 41 images du webp
  d'origine) ouvre la popup listant chaque ressource avec son nom et sa quantité. La popup qui
  s'ouvre joue les images 1 → 21 (coffre ouvert tant qu'elle est affichée) et la fermeture joue les
  images 22 → 41 avant de revenir au repos. Sons dédiés : `chest.open` et `chest.close`. Ouvrir
  l'inventaire ferme le marchand, et inversement (`wandering.open` / `wandering.close`).
- **Atelier du jour** (bouton « Marchand » en haut à droite) : voir §8.
- **Statistiques dédiées** : `blocksMined` (par sorte), `resources`, `sparksFound`, `totalMined`.
- Une casse s'écrit avec le solde de Sparks dans **une seule transaction**.

## 8. Marchand itinérant (Wandering Trader)

Vue : popup de `MineBlockView`, logique via `TraderManager`, réglages dans la section `shop`.

- **Boutique hebdomadaire** : composition `shop.offers` (2 cartes de rareté 1, 1 de rareté 2, 1 de
  rareté 3, 1 de rareté 4), cartes mises en commun depuis toutes les extensions chargées, jamais
  deux fois la même. Le tirage est amorcé par la **seule date du lundi courant** : la même boutique
  pour tout le monde, reroll automatique le lundi à minuit UTC.
- **Prix** : chaque carte se paie en **exactement trois** sortes de ressources ; `rarityValues` et
  `itemsValues` sont dans la même unité, donc le prix vaut la valeur de la rareté. Les quantités
  sont énumérées puis la combinaison la plus sobre est choisie ; une ressource que la mine ne
  produit pas ne peut jamais être demandée.
- **Stock** : `shop.allItemsUniques` (true) → une offre achetée est épuisée **pour toujours** : la
  carte achetée est retenue dans `user_state.traderBought`, donc ni le reroll du lundi ni une offre
  épinglée réécrite sous un autre `OfferID` ne la revend ; à false, la boutique la revend tant que le
  joueur a les ressources.
- **Offres épinglées** : `data/shop/pinned_offers.json` — carte, prix, fenêtre de vente, stock
  **définitif** (une offre achetée ne revient jamais, même après un reroll).
  Jamais aléatoires, **construites avant les offres tirées** et affichées en tête, mises en avant
  (bordure d'accent, halo, pastille).
- **Achat du jour en Sparks** : `shop.dailySparkOffer` — une ressource et sa quantité sont tirées de
  la date UTC seule, dans la limite de `maxResourceValue` (100) ; le prix vaut la valeur du tirage
  fois `priceMultiplier` (2). Un seul achat par jour (`trader.sparkDay` / `sparkBought`), remis à
  zéro à minuit UTC.
- **Échanges du jour** : `shop.tradesPerDay` (3) échanges ressource contre ressource, tirés du jour
  UTC seul (mêmes pour tout le monde). Le côté le plus cher compte 1 unité, l'autre autant
  d'unités que nécessaire. Chaque échange se prend dans les deux sens, une fois par jour
  (`tradeUses`). Les paires non divisibles sont écartées.
- **Deux horloges** : compte à rebours avant le reroll (`CLOCK_TICK`) et, pour chaque offre
  épinglée, sa propre fenêtre.
- Un achat écrit prix, ligne de collection et compteur dans **une seule transaction** ; le reroll
  est évalué dans la transaction. La carte est annoncée par `CARDS_OBTAINED` (source `trader`) et
  les ressources dépensées par `MINING_UPDATED`.
- **L'image d'une offre est un bouton** : elle ouvre le détail de la carte dans une popup empilée
  au-dessus de la boutique (`Échap` ferme d'abord le détail).

## 9. Sparks et achats

`js/business/SparksManager.js`, réglages `sparks`.

- **Gains** : `boosterReward` (5) à chaque booster ouvert, vente de cartes (`sellPrice` : 1/3/10/25/
  100/250 pour les raretés 1 à 6), codes et cadeaux.
- **Dépenses** : achat de cartes (`buyPrice` : 10/25/100/500/2500/10000), booster supplémentaire (1500),
  pioche supplémentaire (1000), layout Full Art (1000), couleurs de titre de carte et de pseudo
  (125 par défaut, 300 pour un dégradé), couleurs de contour de carte (500 pour une couleur unie,
  800 pour un dégradé), les six tailles d'icône de profil autres que « normale » et les quatre
  alignements autres que « centrée » (75 Sparks chacun).
- Toute opération mixte (collection + Sparks) passe par une **transaction unique** : impossible de
  débiter sans donner la carte, ou l'inverse.
- `SPARKS_UPDATED` met à jour le compteur d'en-tête et les écrans ouverts.

## 10. Binders et partage

`js/business/BinderManager.js`, vue dans `CollectionView`, page de lecture `collection.html`.

- Un binder est une page **nommée** de **30 emplacements** (3 cartes par ligne), rangée dans
  `user_state["binders"]`.
- **Limite** : un binder au niveau 1, puis un de plus tous les `binders.unlockEveryLevels` niveaux
  (`settings/config.json`, 3 par défaut) ; la liste annonce le palier suivant (`+1 binder au niveau X`).
- Une page ne peut pas montrer une carte plus de fois que le joueur n'en possède de copies ; la
  carte représentative ne consomme **aucune** copie.
- Édition en brouillon : rien n'est écrit avant « Enregistrer ».
- La carte représentative fournit le `Background` de sa carte comme décor (`--binder-backdrop`).
- **Partage** : code auto-suffisant (JSON → deflate → Base64 URL-safe, `js/utils/BinderCode.js`)
  contenant l'auteur (nom, icône, photo), le nom du binder, la carte représentative, les cartes et
  leurs données maîtresses. L'URL `collection.html?code=…` est copiée.
- **Page de lecture** (`js/binder-share.js`) : autonome, sans compte ni base ni catalogue. Auteur en
  pastille (avec repli « Joueur anonyme »), panneau centré, détail d'une carte en modale, foil et
  brillance rendus par `js/utils/Shine.js`.
- **Binder épinglé sur le profil** : la popup « Profil en ligne » montre un bouton qui ouvre la
  page du binder (nom, décor de la carte représentative, 30 emplacements), avec le même rendu que
  la page ouverte depuis la fiche d'un ami. Le bouton n'apparaît que si le binder est toujours
  publiable (code de partage non vide).
- La vente d'une carte réconcilie les binders (`BINDER_LIMIT_REACHED`, placements excédentaires
  retirés en partant de la fin).

## 11. Cartes promo

`js/business/PromoManager.js` + `PromoSet.js`, données `data/promo_cards/<serie>.json`.

- Groupe exposé `<serie>-Promo` (« Genesis Blocks · Promo »).
- Jamais tirables : `BoosterManager` ne les lit pas, elles n'entrent dans aucune table de rareté.
- Obtention uniquement par code ou cadeau.
- Non possédée → totalement invisible ; possédée → pastille « Promo », comportement normal
  (favoris, vente/achat, détail).
- Ne comptent ni dans la complétion ni dans le compteur d'une extension.

## 12. Codes (redeem et codes personnels)

`js/business/RedeemManager.js`, catalogue `settings/codes.json`, panneau dans les Paramètres.

- **Codes de feuille** : identifiant, récompenses multiples, fenêtre de disponibilité, répétable ou
  non. Un code traité est enregistré dans `redeemed_codes` (clé = code), donc impossible à réutiliser
  s'il est à usage unique.
- **Codes automatiques (`AutoClaim`)** : `{ Auto, RequiredLevel, RequiredOpenBoosterStats,
  CustomMessage }` sur un code **non répétable** (un code répétable qui en porte un voit son
  auto-claim ignoré au chargement, et le linter le signale). Les récompenses sont créditées une seule fois, dès que le jour UTC est
  dans la fenêtre ET que le niveau et le nombre de boosters ouverts atteignent les seuils. La
  vérification tourne au démarrage, après chaque ouverture de booster, à chaque niveau et depuis le
  bouton « Vérifier les distributions ». Elle est reportée tant qu'une annonce d'extension est
  ouverte ou que le rituel d'ouverture occupe l'écran ; le cadeau s'affiche ensuite dans une popup
  globale (`js/UI/components/AutoClaimPopup.js`).
- **Contenu non sorti** : un code qui donne une carte, une promo ou un booster d'une extension pas
  encore sortie est refusé en bloc (`content_not_released`, Sparks compris). Rien n'est écrit dans
  `redeemed_codes` : le code reste utilisable après la sortie.
- **Codes personnels `useritem`** : générés hors ligne par le gamemaster, signés avec la clé de
  `useritemCode` ; `js/business/UserItemCode.js` les vérifie et les décode. Un code peut accorder
  des cartes (y compris promo), des Sparks, des boosters bonus, etc.
- **Carte au hasard** : une récompense peut être `RandomCard-List` (clés de collection) ou
  `RandomCard-Filter` (`Rarities`, `layouts`, `Sets`), écrite avec les clés `Type` /
  `Qte` / `Data` comme une récompense de connexion. `RandomCardReward` prend jusqu'à 10 cartes
  distinctes des impressions sorties, en tire une uniformément et construit la bande ; la carte
  est créditée dans la transaction du claim, puis `CardRoulettePopup` la révèle (roulette de cinq
  secondes, mode focus, mention « nouvelle » ou « doublon »).
- Chaque rédemption écrit ses récompenses et l'entrée `redeemed_codes` dans une transaction, puis
  annonce `CARDS_OBTAINED` / `SPARKS_UPDATED`.
- Lien profond `index.html?Redeem=<code>` : si la page s'ouvre sans compte, le code est mémorisé et
  traité après création ou import ; sinon il est traité au démarrage.
- `settings/codes.json` ne doit jamais contenir de secret exploitable : les codes personnels
  s'appuient sur une clé de signature, pas sur une liste.

## 13. Distributions (cadeaux)

`js/business/GiftManager.js`, panneau « historique des cadeaux » des Paramètres.

- Source : CSV d'un Google Sheet (`giftSheet.id`, `gid`).
- Une ligne = un cadeau : `uuid`, `type` (`booster`|`card`), `key`, `quantity`. Un `uuid` à `*`
  adresse la ligne à tous les comptes.
- « Vérifier les distributions » ne traite que les lignes postérieures à `lastCheckedLine` et dont
  l'UUID correspond.
- Chaque cadeau est enregistré dans `gifts_received` avec son numéro de ligne comme clé :
  impossible de le recevoir deux fois.
- `lastCheckedLine` avance dans la même transaction que les récompenses.
- L'historique affiche ce qui a été reçu, ou « Aucun cadeau ».
- Les récompenses passent par `CARDS_OBTAINED` (source `gift`) ou créditent le quota / les Sparks.

## 14. Trophées, expérience et niveau

`js/business/TrophyManager.js`, catalogues dans `settings/` et `data/trophies/`.

- **Familles** :
  - paliers récurrents par extension (`settings/boosters_trophy.json`) : complétion et boosters
    ouverts ;
  - paliers globaux (`settings/global_trophy.json`) : cartes obtenues, possédées comme vendues,
    boosters ouverts, cartes différentes, **blocs minés au total** et **par sorte**, **pioches Mine
    Pick** et **par rareté de carte**, **quêtes terminées**, **jours de connexion**, **cartes
    vendues** et **niveau de joueur** (ce dernier calculé après les autres familles, puisque le
    niveau dépend de leur XP) ;
  - trophées de collection par extension (`data/trophies/<setId>.json`), avec des listes d'index
    (`RequirementType: "CardList"`) et un layout (`classic`/`fullart`/`any`).
- **Raretés** : `bronze`, `silver`, `gold`, `diamond`, `emerald` ; XP par défaut dans
  `ExperiencePerTrophy`.
- **Halo** : rayon et couleur selon la rareté, intensité réglable par le joueur (niveau 0–5,
  défaut 2) via `GlowManager` (`--trophy-glow-scale`). Un trophée non obtenu ne brille jamais.
- **Déblocage définitif** : revendre des cartes ne reprend jamais un trophée, et le compteur de
  Collectionnite additionne les copies possédées **et** les copies vendues (`stats.cardsSold`) :
  vendre un doublon puis en regagner un ne fait donc plus yoyo autour d'un palier.
- **Épinglage** : `profile.defaultFeaturedTrophies` (1) au départ, puis jusqu'à
  `profile.maxFeaturedTrophies` (5) avec les emplacements achetés ; bouton d'épingle sur les tuiles
  débloquées et dans la modale de détail. Une liste pleine propose d'acheter le slot suivant puis
  rejoue l'épingle.
- **XP dérivée** : `levelling.experience.everyBooster` (5) × boosters ouverts +
  `everyDistinctCard` (3) × cartes différentes + `nameChanged` (10) si le nom est personnalisé +
  l'XP des trophées. Aucun compteur d'XP n'est stocké : seuls les déblocages le sont.
- **Niveau** : `defaultLevel` (1), `baseRequiredExpToLevelUp` (100), `incrementRequiredXpBy` (25).
- Le catalogue des trophées est filtrable par famille et statut, et ne montre jamais les trente
  trophées d'un coup. La Mine forme une seule famille : ses paliers par bloc restent groupés dans
  la liste, mais ne sont pas proposés comme filtres séparés.
- **Bon goût des données** : une médaille absente retombe sur `assets/img/trophy/default.webp` ; un
  palier malformé retombe sur la valeur livrée.

## 15. Titres de joueur

`js/business/TitleManager.js`, catalogue `settings/default_titles.json` et
`data/titles/<setId>.json`, page `TitlesView`.

- Le titre s'affiche **sous le pseudo**, en jaune (`--color-title`) et dans la police pixel
  **Press Start 2P**.
- Deux sources : titres de **niveau** (`requiredLevel`) et titres de **collection** (un trophée
  donne un ou plusieurs titres).
- Le déblocage est **dérivé** (jamais stocké) ; `TITLE_UNLOCKED` ne sert qu'à l'annonce.
- La page affiche « Aucun titre » puis un titre par ligne, groupés par source ; la ligne est écrite
  dans la police où le titre sera porté (la page est son propre aperçu).
- Un titre verrouillé est grisé et propose « Voir la condition de déblocage » (niveau courant ou
  détail du trophée à obtenir).
- Le profil ne stocke que l'`id` du titre porté ; un id inconnu retombe sur « aucun titre ».

## 16. Profil et carte de profil

Vue : `js/UI/views/ProfileView.js`, identité via `ProfileManager`, carte via
`ProfileCardManager` + `js/UI/components/ProfileCard.js`.

- **Identité en lecture seule** : pseudo, avatar, titre ; un bouton crayon révèle le formulaire, et
  un bouton « Mon code » copie l'UUID du compte (la même valeur que la page Paramètres) dans le
  presse-papiers, avec un toast de confirmation.
  Le sélecteur d'avatars n'offre que les icônes **débloquées** ou **achetables** : une icône gagnée
  par un trophée mais encore verrouillée n'apparaît que si `settings.devMode` est activé, où elle
  sert de liste de ce qu'il reste à obtenir.
- **Niveau et barre d'XP** sous l'identité.
- **Trophées mis en avant** (1 au départ, 5 max) et **cartes favorites** (3 au départ, 5 max) sur
  une ligne défilante, chaque vignette ouvrant une modale de détail. La tuile « + » de chaque liste
  achète l'emplacement suivant au prix de `profile.featuredSlotPrices` /
  `profile.favoriteSlotPrices` et ouvre immédiatement le slot acheté.
- Boutons vers **Statistiques**, **Trophées** et **Titre** ; ces pages ont leur propre retour.
- **Carte de profil** : projection du compte en carte à collectionner (générateur
  `external/cardmakerz/`).
  - nom = pseudo, série = `<titre> #<numéro>` (les `profileCard.seriesDigits` derniers caractères
    de l'UUID) ;
  - rareté = paliers de trophées débloqués (`profileCard.rarityThresholds` : 0/5/15/30/50) ;
    le joueur peut choisir une rareté déjà atteinte ;
  - illustration = `Background` de la carte favorite choisie dans le panneau « Fond de la carte »,
    sinon celui de la première favorite, sinon `defaultArtPath` ; le choix est stocké dans
    `user_state["profileCard"].background` et retombe sur la première favorite si elle est retirée ;
  - description = trophées épinglés en icônes + compteurs (boosters ouverts, cartes différentes,
    plus ancienne carte, Sparks, blocs minés, pioches) ;
  - deux dispositions : **Normale** et **Full Art** (achetable pour
    `features.items.cardLayoutFullArt.priceSparks`, 1000 Sparks) ;
  - couleurs du pseudo, de la ligne de titre et du **contour** : « Auto » (gratuit) ou une entrée
    de `settings/colors.json`, achetée séparément pour chacun (`titlePrice` / `usernamePrice` /
    `borderPrice`) ; une entrée peut être un dégradé (`hex` sous forme de liste + `direction`). Les
    trois se choisissent dans une **popup** qui sépare les couleurs débloquées des couleurs à
    acheter ;
  - **taille et alignement de l'icône de profil** sur la carte : normale et centrée par défaut ;
    les sept tailles forment une échelle géométrique (minuscule 0.55, très petite 0.70, petite
    0.85, normale 1, grande 1.15, très grande 1.32, gigantesque 1.52) et les cinq ancres sont
    en haut, gauche, centre, droite et en bas (`features.items.profileIcon*`, 75 Sparks par
    option). Une icône trop grande n'est pas plafonnée : elle est rognée par la carte
    (`overflow: hidden`). La popup d'achat
    d'une taille ou d'un alignement y montre l'option appliquée sur une carte d'exemple (pseudo et
    compteurs fictifs), en Normal **et** en Full Art côte à côte, avant de confirmer ;
  - **taille, alignement et forme de l'icône de profil** sur la carte : normale, centrée et de
    forme normale par défaut ; les sept tailles forment une échelle géométrique (minuscule 0.55,
    très petite 0.70, petite 0.85, normale 1, grande 1.15, très grande 1.32, gigantesque 1.52) et
    les cinq ancres sont en haut, gauche, centre, droite et en bas (`features.items.profileIcon*`,
    75 Sparks par option). Une icône trop grande n'est pas plafonnée : elle est rognée par la carte
    (`overflow: hidden`). La **forme** (Normal / Rond) est gratuite : « Rond » découpe le sprite en
    cercle par un `mask-image` calé sur la boîte du `background-size`, sans le déplacer. La popup
    d'achat d'une taille ou d'un alignement y montre l'option appliquée sur une carte d'exemple
    (pseudo et compteurs fictifs) dans la disposition déjà portée, plafonnée à 15 rem, avant de
    confirmer ;
  - carte agrandie manipulable : maintien à la souris ou au doigt pour l'incliner
    (`cardDetail.maxRotationDeg`) avec une légère épaisseur (`cardDetail.thicknessPx`) ;
  - « Agrandir la carte » et « Télécharger la carte » (PNG 720 × 1000, police et images incorporées
    en data URLs) ;
  - l'aperçu est mis à l'échelle de la largeur du panneau (`ProfileCard.applyStage()`), avec une
    petite marge de chaque côté : le cadre et son halo ne sont jamais rognés par la scène.
- **Identité dans l'en-tête** : l'avatar du joueur, son niveau écrit sur le coin inférieur droit et
  la progression de ce niveau en anneau autour de l'image (`App.renderHeaderAvatar()` /
  `renderHeaderLevel()`). Il ouvre la barre, à son bord gauche, sur la même ligne que les compteurs
  et **dépassant de quelques pixels sous la barre** : il est ancré au bord bas de l'en-tête et la
  barre lui réserve sa place (`padding-left` de `.app-header`). L'anneau est un `conic-gradient`
  masqué en bande, peint **derrière** la photo et posé juste à l'extérieur : son extrémité reste
  visible à toute valeur, ce qu'une bordure ne saurait pas faire. Les couleurs viennent du thème
  (`--color-accent`, `--color-border`), donc l'anneau et la pastille du niveau suivent la palette
  choisie. Le bloc est un bouton de navigation : il ouvre le profil. Il est mis à jour par
  `EXPERIENCE_UPDATED` (niveau et anneau) et `PROFILE_UPDATED` (pseudo et avatar) : rien n'est
  interrogé périodiquement.
- **La marque de l'en-tête** : « <pseudo> - MineCards » sur écran large. Le pseudo sort du profil
  (`App.renderHeaderPlayer()`, redessiné par `PROFILE_UPDATED`) avec « Steve » tant qu'aucun nom
  n'est choisi, et de nouveau « Steve » quand un compte est libéré. Le séparateur est un `::before`
  du titre du jeu : sans pseudo, la marque ne commence pas par un tiret. Le nom est tronqué
  (12 rem) pour ne jamais pousser les compteurs de la barre.
- **Sur téléphone**, les compteurs « Binders » et « Pioches » quittent l'en-tête
  (`app-header__stat--desktop-only`) pour laisser la largeur à l'avatar : les binders sont à un tap
  dans la collection et les pioches sur la page Mine, aucune information n'est perdue. Le titre
  « MineCards » disparaît aussi (`app-header__brand`) : le nom du jeu est dans l'onglet et dans
  l'app installée, et la barre est plus utile aux compteurs.

## 17. Notifications de jeu et toasts

`js/UI/components/NotificationCenter.js` et `GameNotifier.js`.

- **Toasts** : accusé de réception d'une action du joueur, empilés en bas.
- **Notifications** : ce que le jeu vient d'accorder (collection, expérience, niveau, titre,
  trophée), une seule à la fois, en haut à droite (en haut au centre sur écran vertical), sous
  l'en-tête dont la hauteur est mesurée.
- Durée par défaut `notifications.duration` (3 s), réglable de 1 à 8 s. Fermeture par clic, tap,
  `Entrée`/`Espace`, ou swipe latéral (≥ 40 px).
- **Trois interrupteurs** (`settings.notificationTypes`) coupent la progression des collections,
  l'expérience et les titres. Une famille coupée est ignorée dès l'entrée dans la file.
- Une notification **prioritaire** (collection découverte pendant la révélation) interrompt celle
  affichée, qui repart en tête de file avec sa durée complète.
- **Aucune notification au démarrage** : l'évaluation initiale des trophées et titres est
  silencieuse ; les notifications sont armées après.
- Le compteur d'une collection ne compte que les cartes déjà retournées.

## 18. Statistiques

Vue : `js/UI/views/StatsView.js`.

- Panneaux : boosters ouverts (total, dont godpacks) et par extension, tirages par rareté, cartes
  les plus tirées, complétion par extension, cartes **vendues** par rareté, **grand livre des
  Sparks** (gagnés, dépensés, solde net et une barre par origine : ouvertures, ventes, connexion,
  Mine, codes, cadeaux, achats de cartes, fonctionnalités, Mine Pick, marchand), historique des
  ouvertures (`boosters.historySize`, 10), panneau **Mine Pick** et panneau **Mine** (allowance du
  jour, une barre par sorte de bloc, y compris à 0, ressources récoltées).
- Les données viennent de `stats`, `minePick`, `mining` et du catalogue ; rien n'est recalculé à
  partir des illustrations.
- Une ressource que la configuration ne déclare plus mais que la sauvegarde contient est ajoutée en
  fin de liste.

## 19. Informations

Vue : `js/UI/views/InfoView.js`.

- Page d'explication du jeu : règles du gacha, des quotas, des trophées, de la Mine Pick, de la
  Mine, du marchand, du foil, etc.
- Le panneau « Expérience et niveaux » lit directement `config.json`
  (`ConfigLoader.getLevellingSettings()` / `getExperiencePerTrophy()`) : la page ne peut pas
  dériver des règles réellement appliquées.
- Un **sommaire cliquable** en tête de page mène à chaque section (`InfoView.handleTocClick`).
- Le panneau « Taux de drop » affiche **au-dessus du sélecteur d'extension** le taux de godpack
  (`boosters.godpackChancePercent`, arrondi sans zéros inutiles) : un godpack ignore les tables de
  rareté imprimées en dessous, son taux ne peut donc pas s'y lire. Quand l'extension choisie ne
  déclare pas `GachaEngine.MIN_GODPACK_FULL_ART` impressions Full Art distinctes, la ligne dit
  qu'aucun godpack ne peut y apparaître plutôt que d'annoncer un taux inapplicable.
- La section « Aide des panneaux » reprend les explications des réglages, du profil et de l'offre
  quotidienne en Sparks : ce sont les **mêmes clés `data-i18n`** que les bulles de l'icône « i »
  (`InfoHint`), donc les deux ne peuvent pas diverger.
- La section « Extensions et sorties » liste la `releaseDate` de chaque extension (sorties les plus
  récentes d'abord, puis les extensions annoncées) et rejoue la popup d'annonce via
  `SetAnnouncementPopup.show()` : la lecture ne réécrit rien dans `user_state["setAnnouncements"]`,
  l'annonce automatique gardant son état « déjà vue ». Une extension pas encore sortie porte la
  pastille « À venir » à la place du bouton, avec un **compte à rebours** (`dans 1 j 17:44:28`)
  remis à jour par `CLOCK_TICK` — la vue ne lance aucun `setInterval` — et calculé sur l'heure UTC
  de confiance ; quand la sortie est atteinte, la liste est reconstruite et l'extension passe dans
  le bloc des sorties avec son bouton. Une horloge jamais ancrée affiche `--:--:--`.

## 20. Paramètres

Vue : `js/UI/views/SettingsView.js`. Panneaux :

- **Langue** : fr / en, appliqué à chaud (miroir `localStorage`).
- **Thème** : Sombre, Clair, Classic, Ciel, Nuit.
- **Animations** : Normal, Épique, Explosif (pastille « BLAGUE » sur le mode parodique), avec un
  aperçu animé qui rejoue les trois étapes avec le vrai markup des cartes.
- **Foil** : intensité du foil et brillance de la ligne (deux curseurs, valeurs par défaut dans
  `foil`).
- **Illumination** : lueur des trophées (niveau 0–5).
- **Notifications** : durée et trois interrupteurs.
- **Son** : coupe les effets de l'ouverture.
- **Heure UTC de référence** : l'heure fiable de `DateSyncManager` et l'état de la synchronisation.
- **Mode développeur** : affiche la clé d'une carte et un bouton de copie.
- **Compte** : UUID visible/copiable.
- **Sauvegarde** : export `.save`, import, reset complet.
- **Vérifier les distributions** et lien vers l'historique des cadeaux.
- **Codes** : panneau de saisie des codes.
- **Notes de mise à jour** : la page est entièrement construite à partir de `settings/changelog.json`
  (`ConfigLoader.getChangelog()`), de la version la plus récente à la plus ancienne. Chaque version
  est un bloc repliable, la plus récente ouverte, dont le résumé affiche le numéro et le titre de la
  mise à jour ; chaque note porte sa nature (`Feature`, `Fix`,
  `QoL`, ou le mot du fichier si le jeu ne la connaît pas) et les notes marquées `IsImportant` sont
  bordées et étoilées. Le texte suit la langue active, avec repli sur la langue par défaut ; un
  fichier illisible affiche une phrase au lieu d'un bloc vide. Schema et règles :
  [04-donnees-et-configuration.md](04-donnees-et-configuration.md) §4.2 ter.
- **Pastille « nouvelle version »** : `js/business/ChangelogManager.js` compare le plus grand `Id` de
  `settings/changelog.json` avec `user_state["changelogSeen"]` et allume le point du bouton
  « Réglages » de la barre du bas tant qu'une version n'a pas été ouverte. Le point s'efface à
  l'ouverture de la page et le nom accessible du bouton le dit en toutes lettres
  (`nav.settings.newVersion`). Une entrée absente équivaut à « rien n'a jamais été lu » ; l'`Id`
  mémorisé ne redescend jamais.

## 21. Overlay de stream

`overlay.html` + `js/overlay.js`, entièrement autonome (n'importe rien de `js/`).

- URL : `overlay.html?code=minecards:<code>&lang=<fr|en>&username=<nom>&profileiconurl=<url>`.
- Décode un code de booster (`js/utils/BoosterCode.js`), recharge le JSON de l'extension et rejoue
  automatiquement l'ouverture : le booster tourne, chaque carte se retourne, puis le résumé
  s'affiche, puis tout s'efface (page transparente).
- Tous les délais viennent de `settings/overlay.json`, republiés en variables CSS `--ov-*`.
- Un code invalide laisse la page totalement vide : jamais d'interface cassée sur un stream.
- Les sons sont partagés avec le jeu mais les chemins sont dupliqués volontairement.

## 22. PWA et hors-ligne

`manifest.json` + `sw.js`.

- Précache du shell à l'installation (HTML, CSS, modules, réglages, catalogue, dos de carte, sons,
  modèle 3D, Three.js épinglé).
- Partage d'une ouverture : le récapitulatif propose « Partager l'ouverture », qui ouvre
  `booster.html` dans un nouvel onglet avec le code du booster, la langue des cartes, le pseudo et
  l'avatar. Cette page liste les cartes et offre deux actions : copier le lien `overlay.html` du
  paquet, ou lancer l'animation dans un nouvel onglet.
- Navigation *network-first* avec repli `index.html` ; **images en *cache-first*** (seuls fichiers
  servis depuis un cache en ligne) ; **le reste same-origin en *network-first*** (CSS, modules, sons,
  JSON) : le cache ne répond que hors-ligne, donc un fichier modifié n'est jamais masqué par une
  copie périmée ; CDN en *cache-first*.
- Jamais mis en cache : requêtes `no-store`/`reload`/`no-cache`, requêtes `Range`, cross-origin hors
  CDN (API d'heure, Google Sheet), le worker lui-même et les fichiers privés (`admin/`, `.docs/`).
- Les illustrations (`cards/`, 374 Mo) et les visuels de boosters sont mis en cache **à l'usage**.
- Chemins absolus en `/projets/minecards/` dans le manifest : l'installation et le contrôle par le
  worker exigent ce sous-dossier (voir `start_server_public.cmd`).
- Mettre à jour `VERSION` dans `sw.js` à chaque modification du shell ; seuls les caches préfixés
  `minecards-` sont purgés.
- `manifest.json` force `orientation: portrait` : l'app installée reste verticale. iOS ignore la
  clé ; la mise en page doit donc rester utilisable en paysage.
- **Invitation à installer** (`js/UI/components/InstallPrompt.js`) : la bannière n'apparaît que sur
  l'événement `beforeinstallprompt` de Chrome Android, 6 s après l'écran principal, sur mobile
  uniquement et jamais dans l'app déjà installée. Elle s'efface devant un dialogue, un rituel ou la
  popup d'un code automatique, et « Plus tard » la cache 30 jours (`localStorage`). Son bouton
  « Installer » ouvre la vraie boîte de dialogue du navigateur.
- `.well-known/assetlinks.json` (Digital Asset Links) lie l'app Android à l'origine. Il est servi à
  la **racine du domaine** (`https://web.jmdev.fr/.well-known/assetlinks.json`), pas sous
  `/projets/minecards/`, et n'est jamais mis en cache par le worker. Le fichier est à la racine du
  dépôt du site (`../../.well-known/`, avec `CNAME`), et `_config.yml` y ajoute `include: [.well-known]`
  parce que Jekyll/GitHub Pages exclut les dossiers commençant par un point.

## 23. Outils annexes (admin, gamemaster)

- `admin/` : petit outil de génération/vérification de codes personnels (voir
  `.docs/gamemaster/useritemcode.md`), avec `admin/CodeGeneration.cs` côté C#.
- `external/minecardslinks/` : application C# de gestion des liens/distributions.
- `external/cardmakerz/` : générateur de cartes utilisé par la carte de profil et les illustrations
  de haute qualité.
- `external/boosterciewerz/` : prototype 3D ultra simplifié (référence visuelle et de performance).
- `external/autobingo_splitter.html`, `reorganizer.html`, `autoidnum/`, `autoreorder/`,
  `desc_grabber/` : outils de préparation des données.

## 24. Rapport d'erreur et préchargement des images

- **Popup d'erreur** : toute erreur non attrapée (exception, promesse rejetée, ressource absente)
  ouvre `ErrorPopup`, avec le message, un code court `MC-XXXXXX` et un bouton qui copie le rapport
  complet (navigateur, OS, GPU et WebGL, stockage, version du shell, pile de l'erreur) puis ouvre le
  Discord (`https://discord.gg/Zk8TRnwCxG`) dans un nouvel onglet. Les détails restent sélectionnables
  si le presse-papiers est refusé. Une même erreur n'est signalée qu'une fois, et trois popups au
  maximum par page. Le rapporteur est armé avant le démarrage du jeu, donc un échec de bootstrap est
  déjà couvert.
- **Rendu 3D** : `Booster3DRenderer` détecte la perte du contexte WebGL et une image entièrement vide
  (grille de pixels lue sur deux images). Le booster 2D prend alors le relais et la popup explique le
  repli. Le rapport porte le vendeur, le moteur et le drapeau de rendu logiciel : c'est ce qui
  distingue une machine sans pilote graphique d'un navigateur qui bloque WebGL.
- **Préchargement** : `ImagePreloader` télécharge et décode chaque illustration une seule fois par
  page. L'ouverture d'un booster lance le téléchargement des cinq cartes au tirage, et la roulette des
  récompenses « carte au hasard » attend sa bande avant de tourner. Le mini loader
  (`css/components/image-loader.css`) ne s'affiche que si l'image manque au moment de l'affichage.

## 25. Illager Shop et monnaies personnalisées

- **Le marchand** : un second étal dans la vue Mine, à côté du marchand itinérant, avec sa propre
  palette (cendre, sang, braise), son titre et ses deux sons (`illager.open`, `illager.close`).
  `IllagerShopManager` lit `data/illager_shop/illager_shop.json` : un set est ouvert entre les deux
  jours de son `Availabilities` (bornes incluses, horloge UTC de confiance), et chaque set a sa
  monnaie (`CurrencyUsed`).
- **Les offres** : `TradeSet` est une liste de `{ Price, Rewards, Repeatable }`. Un prix se paie dans
  la monnaie du set ; une offre `Repeatable: false` ne s'achète qu'une fois. `Rewards` accepte
  `Sparks`, `Ultima`, `Card` (`Data` = chemin d'illustration, `SERIE-A1 _ W001_fullart`) et `Booster`
  (`Data` = identifiant de série). Tout achat est une seule transaction : la monnaie, le compteur
  d'achats et la récompense sont écrits ensemble, ou pas du tout.
- **Ce que montre une offre** : chaque récompense est dessinée avant d'être nommée — la texture des
  Sparks, celle de la ressource (`assets/img/dusts/<slug>.png`), l'illustration du pack de
  l'extension (`BoosterTexture`) ou l'illustration de la carte. Une carte est cliquable :
  `CardDetailPopup` l'ouvre en grand par-dessus l'étal (foil, halo, inclinaison 3D, interrupteur
  « Effets »), avec son prix en ligne supplémentaire. `resolveRewards()` porte cette image dans le
  champ `texture` de chaque récompense ; une image introuvable laisse simplement le nom.
- **La patrouille** : sans set ouvert, le bouton reste cliquable mais grisé, et le dialogue affiche
  `assets/img/patrol.webp` avec le compte à rebours du prochain set, sans révéler son contenu.
- **Les monnaies** : `data/illager_shop/illager_currencies.json` décrit chaque monnaie (nom,
  texture, `ExpirationDate`, `ConversionRate`). Le solde vit dans
  `user_state["illagerShop"].balances`. Un code (`RewardType: "Currency"`, `ItemId`) ou une
  récompense de connexion (`Type: "Currency"`, `Data`) n'a besoin que de l'identifiant. Passé la
  date d'expiration, le solde restant est multiplié par `ConversionRate` et crédité en Sparks.
- **La conversion annoncée** : au démarrage, `App.collectExpiredCurrencies()` appelle
  `convertExpired()` avant que la vue Mine ne lise le shop, puis `CurrencyExpiryPopup` s'ouvre une
  fois le boot terminé : une ligne par monnaie expirée (texture, nom, solde perdu, Sparks reçus).
  La conversion reste idempotente et se fait aussi à chaque lecture du shop quand elle a été ratée
  (horloge non fiable au boot) : la popup n'est qu'une explication, jamais la source des Sparks.
- **Les quêtes** : le bouton « Illager Quests », à côté de l'Illager Shop, ouvre les quêtes de la
  monnaie (`Quests` de `illager_currencies.json`). Une quête démarre à son `StartDate` et se
  termine à son `ExpirationDate`, ou à celle de la monnaie quand elle n'en donne pas (celle de la
  monnaie reste le plafond). Son compteur ne commence donc qu'à sa date, et il est stocké par
  identifiant de quête dans `user_state["illagerQuests"]`. Le dialogue montre la progression
  (`{count} / {target}`), les récompenses (monnaie, Sparks, XP) et un bouton « Réclamer » actif une
  fois l'objectif atteint ; la réclamation écrit la monnaie, les Sparks, l'XP et la marque dans une
  seule transaction. Sans quête disponible, le bouton est grisé mais cliquable : le dialogue affiche
  `assets/img/no_quest.webp` et le compte à rebours du prochain `StartDate`. Les Sparks des quêtes
  ont leur propre source dans les statistiques (`SPARKS_SOURCES.QUEST`).
- **Les quêtes journalières** : elles sont séparées des Illagers. `settings/dailyquest.json` liste
les objectifs possibles (`ListPossibleQuest`) avec un bloc `Values` (fourchettes XP, Sparks et
objectif) ; `BlacklistedQuest` retire un objectif sans le supprimer. Chaque jour UTC tire **trois
quêtes différentes** dans cette liste, avec un objectif et des récompenses tirés dans les
fourchettes. Le tirage est semé sur `"<jour>-<numéro>"` (numéro 1, 2, 3) : tout le monde reçoit
les mêmes quêtes le même jour, et le lendemain en reçoit trois autres (l'identifiant porte le jour
et le numéro). `CustomWebsiteOpen` est proposé quand l'entrée déclare un `UrlButtonGo` http(s) :
son `Label` devient le nom de la quête et son bouton ouvre la page. Le bouton calendrier de la Mine ouvre le dialogue, qui garde la présentation des quêtes
Illager. Sa pastille est verte quand une quête est à réclamer, orange quand une quête est en cours,
absente quand tout est terminé. Leur réclamation incrémente `stats.dailyQuestsCompleted` (trophée
« Quêtes journalières »), pas `stats.questsCompleted` (trophée « Illager Quests »).
## 26. Amis, likes et niveau d'amitié

- **Publier sa carte** : le pseudo doit faire **au moins 3 caractères** (`SOCIAL_USERNAME_MIN_LENGTH`) :
  une carte publiée sous un nom plus court ne serait ni lisible ni cherchable. La publication est
  refusée avant d'atteindre le worker (`social.error.usernameTooShort`), et le dialogue de changement
  de pseudo s'ouvre avec sa propre explication, comme pour un pseudo pris ou réservé.
- **Suivre un joueur** : la page Social (`SocialManager`) lit la carte de dresseur publiée d'un
  compte, par son pseudo ou son UUID. Lui-même doit avoir publié sa carte, et le nombre d'amis
  augmente avec le niveau (`social.baseMaxFriend`, +`friendStepIncrease` tous les
  `friendStepLevelGap` niveaux, plafonné par `maxFriends`).
- **Liker** : un like par ami et par jour UTC, depuis la liste, la fiche de l'ami ou « Liker tout le
  monde ». Les compteurs sont publics ; le bonus en Sparks, lui, reste local et n'est réclamé que
  par la lecture authentifiée. L'historique des likes envoyés et reçus est lisible dans la page.
- **XP d'amitié** (`FriendshipManager`, `user_state["friendship"]`) : un échange terminé rapporte
  **10 × rareté** XP, un like envoyé ou reçu **1 XP**. Un échange déjà terminé avant l'arrivée du
  système est converti depuis l'historique du worker, une seule fois par identifiant ; ce que
  l'historique ne contient plus est payé au tarif fixe de 25 XP par échange. Les likes sont
  dédoublonnés par `direction:uuid|jour`.
- **Niveaux** : une étoile par palier de l'entrée `bestfriend` de `settings/global_trophy.json`
  (50 / 250 / 1000 / 2500 / 10000 dans le fichier, repli sur 25 / 100 / 250 / 500 / 1500 s'il est
  illisible), cinq étoiles au maximum, chacune dans la couleur de son
  palier (bronze à émeraude). Les étoiles, le pourcentage vers la suivante et les compteurs bruts
  (`XP / palier`) sont affichés dans la liste et dans la fiche de l'ami. La meilleure XP de l'amitié
  est recopiée dans `stats.bestfriend`, que lit le trophée global `bestfriend`.

## 27. Échanges entre joueurs

- **Où** : l'onglet Échanges de la page Social, avec un ami dont la carte est publiée. Une seule
  demande ouverte par joueur à la fois ; elle reste 24 h, puis expire et rembourse tout le monde.
- **Quelles cartes** : deux cartes de **même rareté** (1 à 6). La rareté 6 ne s'échange qu'à
  partir de **4 étoiles d'amitié** : son prix en Œils est `null` en dessous dans `trades.prices`,
  ce que le jeu lit comme « non échangeable » (la table de la page Informations l'affiche ainsi).
  Les promos ne s'échangent jamais ; `trades.sameExtension` de `settings/config.json` peut en plus imposer la même
  extension, et le drapeau `trade` d'une extension dans `settings/cardsets.json` peut la fermer.
- **Prix, par joueur** : lus dans `trades.prices` de `settings/config.json`. `Eye` donne les Œils
  de l'End par rareté et par niveau d'amitié (`friendshiplevel.0` à `5`, une entrée `null` valant
  « non échangeable » à ce niveau), `Sparks` le pourcentage retiré du prix de base rareté²
  (arrondi au Spark inférieur, 0 possible). La table exacte est affichée sur la page Informations.
  Tous les prix (coût d'une carte dans les dialogues, ligne de contre-proposition, historique) sont
  dessinés par `js/UI/components/PriceIcons.js` : le nombre, l'icône de l'Œil, « + », le nombre puis
  l'icône des Sparks, avec le prix complet en `title` et en libellé accessible.
  Une entrée manquante ou illisible retombe sur l'ancienne règle (un Œil par rareté, 10 % par
  étoile), sauf la rareté 6 qui reste **fermée** tant que le fichier ne l'ouvre pas explicitement.
- **Escrow local** : à l'envoi, la carte, ses Sparks et ses Œils quittent la sauvegarde
  (`user_state["trades"].escrows`). Un refus, une annulation, un retrait de contre-proposition ou une
  expiration les rend dans la même transaction qui supprime l'escrow, donc un rechargement ne peut
  jamais rembourser deux fois.
- **Fin de l'échange** : le worker fait passer la demande à `completed` ; chacun récupère la carte
  reçue depuis l'onglet Échanges, et c'est ce moment qui compte les statistiques et crédite l'XP
  d'amitié (une fois par identifiant d'échange). L'historique et les compteurs affichent le prix
  réellement payé après réduction, pas le prix plein du worker.
- **Œils de l'End** : stock local, 5 au maximum, +1 par jour UTC, 5 pour une sauvegarde qui n'en
  porte pas encore.

## 28. Wishlist

- **À quoi ça sert** : dire aux joueurs qui vous suivent quelles cartes vous cherchez, pour qu'ils
  vous les proposent en échange (ou vous les envoient). La liste part avec la publication de la
  carte de dresseur, apparaît dans la fiche d'ami et dans la section « Cartes en wishlist » du
  profil. Elle ne réserve rien et ne coûte rien.
- **Comment la changer** : jusqu'à **10 cartes différentes** (`user_state["wishlist"]`, dans l'ordre
  d'ajout), depuis la fiche d'une carte de la collection avec le bouton cœur, avec la touche `W` sur
  une carte ouverte, ou depuis le profil : la tuile « Ajouter » ferme la grille tant que la liste
  n'est pas pleine et ouvre un sélecteur avec un champ de recherche et trois filtres en un clic
  (**Non possédée** par défaut, **Possédée**, **Toutes**). Les cartes non possédées sont affichées
  en noir et blanc, dans la grille comme dans le sélecteur, pour distinguer d'un coup d'œil celles
  qui manquent encore. Chaque carte de la grille porte un bouton flottant qui la retire ; retirer la
  dernière puis publier vide la liste en ligne.
- **Après obtention** : une carte obtenue par booster, achat ou Mine Pick quitte la wishlist toute
  seule (`wishlistAutoRemoveGain`, activé par défaut). Pour un échange, le jeu demande
  (`wishlistAutoRemoveTrade`, désactivé par défaut), sauf si l'option est activée.
