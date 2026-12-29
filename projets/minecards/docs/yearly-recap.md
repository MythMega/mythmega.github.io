# Block Recap

La page `blockyrecap.html` est la rétrospective annuelle du jeu. Elle est accessible depuis le menu
pendant sa fenêtre (avec un aperçu `aheadPreviewDays` jours avant) ; à partir du 1er janvier,
l'entrée du menu disparaît et un bouton en bas de la page Statistiques garde l'accès à la page.
La page affiche alors la dernière année terminée (son archive locale, figée au prochain lancement
du jeu), et un lien partagé reste consultable comme archive publique.

Pendant la fenêtre réelle, une pastille orange sur l'entrée du menu signale que le trophée
Blocky Recap de l'année ouverte est encore récupérable (déclaré dans `data/trophies/yearly.json`
et absent de `user_state["yearlyRecap"].openedYears`).

## Fenêtre et années

La fenêtre est déclarée dans `settings/config.json` :

```json
"yearlyRecap": {
  "firstYear": 2026,
  "startMonth": 12,
  "startDay": 19,
  "endMonth": 12,
  "endDay": 31,
  "aheadPreviewDays": 7
}
```

- `firstYear` est la première année dont un récapitulatif peut exister (2026, « année 0 »).
- `aheadPreviewDays` ouvre l'entrée du menu et l'année de la page avant la date réelle. Pendant
  cet aperçu, aucune donnée personnelle ou globale n'est lue : la page affiche uniquement l'année
  et un compte à rebours `JJ:HH:MM:SS`. Le menu indique « dans x j » / « in x d ».
- Une année se débloque au début de sa propre fenêtre : en décembre 2026, le sélecteur ne propose
  que 2026 ; en décembre 2027, il propose 2026 et 2027. L'année la plus haute est sélectionnée.
- Une fenêtre dont la fin précède le début (20 décembre au 5 janvier) court sur l'année suivante :
  en janvier, la page montre encore le récapitulatif de l'année où la fenêtre s'est ouverte.
- La période affichée sous le titre est celle que les compteurs couvrent réellement : du 1er janvier (ou de la création du compte, si elle est plus tardive) jusqu'à maintenant. Une baseline prise au premier lancement d'une année décale donc le début de la période, au lieu de laisser croire que les jours précédents sont comptés.

## Partage public

Le bouton « Partager », à côté de « Télécharger l'image », publie le récapitulatif personnel de
l'année affichée et copie une URL de la forme
`blockyrecap.html?user=<uuid>&yeah=<annee>` (`year` est aussi accepté). Une année absente de la
base, hors des bornes publiées, ou mal formée retombe sur l'année de la fenêtre ouverte (l'année
calendaire hors fenêtre) ; sans paramètre, la page garde l'année publiée la plus récente. Le document envoyé contient tout ce que la page montre :
pseudo (toujours courant), année, titre, avatar et niveau (ceux figés de l'archive pour une année
terminée, sinon les valeurs courantes), compteurs et amis classés. Le
worker le range dans `yearlyrecap_user`, une ligne par `(year, uuid)`, et un nouveau partage de la
même année remplace la ligne au lieu d'en accumuler une autre. Le bouton n'existe que dans la
fenêtre réelle : l'aperçu `aheadPreviewDays`, qui ne montre aucune donnée, ne peut rien envoyer,
et après le 31 décembre il reste grisé (le partage est fermé pour l'année archivée).

Le client refuse avant tout appel un document dont l'année ou la période ne correspond pas à
l'année publiée, et le worker (`validateSharedStats`) refuse de la même façon un `stats` qui se
déclare une autre année, dont la période sort de l'année (bornes hors année, jour impossible,
fin avant début) ou dont les champs connus ont une forme invalide. Le worker garde aussi sa propre
fenêtre : `RECAP_SCHEDULE` de `yearlyRecapService.ts` doit rester aligné sur `yearlyRecap` de
`settings/config.json` (19 au 31 décembre).

En plus du bouton, le lancement du jeu republie en arrière-plan le récapitulatif de l'année
ouverte dès que l'application est chargée (`YearlyRecapManager.autoSharePersonalRecap`, appelé à
la fin de `App.startMainApp`). Seul un compte en ligne est concerné : sans code secret
(`SocialManager.getAuthCode()`), rien n'est envoyé et le compte local ne devient jamais en ligne.
Hors de la fenêtre réelle (aperçu compris), aucun appel n'est fait. Le document envoyé est
construit par le même `YearlyRecapManager.buildSharedStatsDocument` que le bouton « Partager »,
et le worker remplace la ligne de la même année : la publication reste unique et à jour. Un échec
est seulement journalisé et ne bloque pas le jeu.

La lecture est publique : `GET /yearlyrecap/user?uuid=…` liste les années partagées (pour le
sélecteur) et `GET /yearlyrecap/user?uuid=…&year=…` renvoie le document d'une année. Un visiteur
sans compte voit donc l'onglet Perso du joueur partagé, peut changer d'année, et garde l'accès à
l'onglet Global. L'écriture reste privée : `POST /yearlyrecap/share` exige la paire
`uuid`/`auth_code` de l'onglet Social et refuse un code invalide. La suppression du compte efface
aussi ses lignes `yearlyrecap_user`, et la migration est
`sql/schema/15-yearly-recap-user.sql`.

## Profil et contrôles

L'en-tête de l'onglet Perso affiche le profil du joueur : photo de profil arrondie, anneau de
niveau autour de l'avatar, pseudo et titre porté. Le niveau vient de
`TrophyManager.getSummary()` (la même lecture que le jeu), le titre de `TitleManager`, et le pseudo
comme l'avatar de `ProfileManager`. L'en-tête n'apparaît que lorsque la page est ouverte et qu'un
compte existe ; un échec de lecture le laisse masqué plutôt que d'afficher un profil vide.

Pour une année archivée, l'avatar, le titre et le niveau sont figés dans l'archive
(`yearlyRecap.archives[annee].identity`) au moment où elle est écrite, avec les compteurs. Le
pseudo n'est jamais figé : il suit toujours le profil courant. La baseline de janvier n'évalue
pas les trophées pendant le démarrage : elle fige l'avatar et le titre, et le niveau de l'archive
est complété après `App.startTrophies()` (`freezeArchivedLevel`). Si l'archive ne porte pas ces
données (archive écrite avant cette fonctionnalité, ou année terminée lue sur sa baseline avant
l'archivage), l'affichage, l'image exportée et le document partagé reprennent les valeurs
courantes champ par champ — sauf le titre : l'identifiant et son texte figés vont toujours
ensemble.

En bas à droite, trois contrôles restent visibles quel que soit l'onglet :

- la langue, dont la valeur par défaut est celle du compte du jeu (`settings.lang`). La changer ne
  modifie que la visite courante : la préférence du jeu n'est pas réécrite. Les libellés, les dates,
  les barres et les images exportées suivent ce choix ;
- le switch des animations, actif par défaut. Son état est conservé dans `localStorage` sous
  `mc_recap_animations`, et la page respecte aussi `prefers-reduced-motion`. Le script de lecture
  est exécuté dans le HTML avant le premier rendu pour éviter un flash d'animation désactivée.
- le bouton « Rejouer », qui relance l'animation d'ouverture de l'onglet Perso. Il est masqué
  quand l'année affichée n'a aucune donnée personnelle.

## Animation d'ouverture

À la première ouverture d'un récapitulatif personnel, une introduction couvre la page et raconte
l'année une statistique à la fois : l'image de la section, la question (« Combien de blocs minés
cette année ? »), puis le nombre qui grimpe de zéro à sa valeur, puis son libellé. Onze statistiques
sont racontées, dans cet ordre : jours connectés, blocs minés, boosters ouverts, godpacks, pioches,
objets fabriqués, quêtes terminées, échanges, likes envoyés, cartes distinctes et XP du meilleur ami
(son pseudo remplace le libellé). L'introduction se termine sur le logo MineCards,
l'année et le mot « Votre Block Recap », puis s'efface pour laisser la page entière.

- Chaque section arrive par un clic : l'image tombe avec un halo et un léger rebond, le chiffre
  monte, puis le texte « Cliquez pour continuer » apparaît. Un clic pendant la montée termine le
  nombre au lieu de changer de section.
- Les images viennent des assets du jeu (`calendar.svg`, `minepick_dark.png`, `booster.png`,
  `bonus_booster_dark.png`, `binders.png`, `craft/empty_table.webp`, `trophy/default.webp`,
  `wanderingtrader.png`, `heart.svg`, `card_back.webp`, `social.svg`) et chaque section a sa couleur
  d'accent, reprise par le halo, le chiffre, le libellé et la barre de progression. Un asset noir
  dessiné pour les surfaces claires porte `invert: true` et reçoit un filtre inversé.
- Le dernier écran montre le logo (`assets/icons/icon-192.png`) au-dessus de l'année.
- Elle ne joue qu'une fois par visite : changer d'année, d'onglet ou recharger la page ne la
  relance pas. La marque est écrite dans `sessionStorage` sous `mc_recap_intro_seen`, donc un nouvel
  onglet ou une nouvelle session rejoue l'introduction.
- Un lien partagé (`?user=…`) est la rétrospective de quelqu'un d'autre : son visiteur voit la page
  directement, sans introduction, et le bouton « Rejouer » reste masqué.
- « Passer » (ou Échap) va directement à la fin, et la barre de progression en bas montre l'avancement.
- Le bouton « Rejouer » du dock la relance à tout moment.
- Le switch des animations la coupe : la page s'affiche directement. Le bouton « Rejouer » la joue
  quand même, mais chaque valeur est écrite d'un coup au lieu de grimper, et les sections attendent
  toujours un clic.
- Le module `js/yearly-recap-intro.js` ne lit ni n'écrit aucun compteur : la page est déjà dessinée
  derrière l'overlay, et une introduction qui échoue ne peut que se cacher elle-même.

## Onglet Perso

Les compteurs de la sauvegarde sont des totaux courants, sans historique par jour. Pour obtenir une
valeur propre à une année, `YearlyRecapManager` garde dans `user_state["yearlyRecap"]` :

- `baseline` : les compteurs au premier lancement de l'année courante ;
- `archives` : le récapitulatif des années déjà closes, figé au moment où la baseline est remplacée.
  La période d'une archive se termine toujours le 31 décembre de son année (même si le premier
  lancement de l'année suivante a lieu en janvier).

Le récapitulatif d'une année est donc `compteurs actuels - baseline`, ou l'archive si elle existe.
La baseline est prise au démarrage du jeu (`App.startMainApp`), jamais à l'ouverture de la page :
la page n'est accessible qu'en décembre, et une baseline prise à ce moment contiendrait déjà
l'année entière.

Limite assumée : si un joueur ne lance pas le jeu le 1er janvier, la baseline de la nouvelle année
est prise à son premier lancement, et les premiers jours de l'année sont donc absents du
récapitulatif. La période affichée commence à cette baseline, pour ne pas annoncer des données qui
n'ont pas été comptées. Sans journal quotidien, c'est la lecture la plus honnête possible.

Le bandeau « votre année en packs » affiche le nombre de boosters ouverts, avec les blocs minés,
les échanges conclus et les godpacks à côté. La grille de compteurs ajoute les cartes tirées, les
objets fabriqués et les quêtes terminées aux likes, aux cartes distinctes, aux sparks, aux pioches
et aux jours connectés. Les mêmes valeurs partent dans l'image exportée et dans le document
partagé.

Un compte créé après une année n'a aucune donnée pour cette année : la page l'indique avec la date
de création, au lieu de montrer les totaux des années suivantes sous le mauvais millésime. Une
année calendaire terminée est figée : même si la fenêtre court en janvier, elle n'utilise jamais
les compteurs courants. Elle lit son archive, ou à défaut la baseline de cette année-là avec une
période arrêtée au 31 décembre (le temps que le premier lancement de l'année suivante écrive
l'archive). Une année plus ancienne sans archive ni baseline à son nom est déclarée non conservée.

## Meilleurs amis

Les cinq amis qui ont gagné le plus d'XP d'amitié pendant l'année sont classés à partir de la même
baseline : `user_state["yearlyRecap"]` garde l'XP par ami au début de l'année, et le récapitulatif
ne montre que la différence. Les trois premiers forment le podium, avec le score d'amitié obtenu
cette année sous leur pseudo ; les quatrième et cinquième sont en mentions honorables, leur score
étant écrit entre parenthèses à côté du pseudo. La page et l'image exportée affichent les cinq
avec leur photo publique ; sans photo connue, l'initiale du pseudo est dessinée à la place.

Les mentions honorables de l'image sont côte à côte avec le podium : les trois marches à gauche,
les 4e et 5e à droite, pour que cinq amis tiennent dans la hauteur qu'occupaient trois.

Le pseudo et l'avatar publics sont lus dans le cache social quand l'ami est suivi. Sinon, un seul
appel groupé les récupère, puis ils sont enregistrés dans `yearlyRecap.profiles` et réutilisés
pendant 30 jours : la page ne redemande pas les mêmes profils à chaque visite. Un joueur sans carte
publiée est mémorisé comme profil vide pour éviter une requête à chaque ouverture.

## Onglet Global

Les totaux communautaires sont précalculés par le worker, une ligne par année dans la table
`yearlyrecap` :

- `GET /yearlyrecap?year=2026` : lecture publique de la ligne ;
- `POST /admin/yearlyrecap?year=2026` : recalcul et écriture, protégés par le secret `adminkey`.

Le document stocké contient `users`, `trades`, `likes`, `boosters`, `friendPicks`,
`minePicks`, `blocks`, `points`, `trophies` et l'instantané `lifetime` des compteurs cumulés.
`tools\yearly_recap.bat` lit aussi `GET /admin/saves/latest` et analyse la dernière sauvegarde
de chaque compte avec `tools\yearly_recap_saves.mjs` (même décodeur que `tools\save_stats.mjs`,
partagé dans `tools\save-analysis.mjs`). Le corps du `POST /admin/yearlyrecap` porte les cumuls
lifetime : `minePicks.byRarity`, `blocks.byKind` (ids `material.stone`, …) et `trophies.total`.
Le worker recalcule les totaux depuis les maps, et `points.total` vient de `SUM(cards.points)`
(la valeur publiée sur les cartes de profil, absente des sauvegardes). Chaque publication stocke
l'instantané `lifetime` courant : l'année suivante soustrait l'instantané de l'année précédente
(clé par clé, jamais sous zéro), et 2026, première année, garde le cumul entier. Un récapitulatif
antérieur sans `lifetime` (publié avant cette fonctionnalité) ne sert pas de baseline : relancer
le script pour 2026 avant de publier 2027. Côté page, la partie globale ajoute les tuiles picks,
blocs minés, points et trophées, puis les barres « Picks par rareté » et « Blocs minés par bloc »
(noms localisés de `settings/mining.json`, repli sur l'id du bloc).
`boosters.godpacks` est le nombre de boosters de la période dont la colonne `godpack` de
`booster_openings` vaut 1 : c'est une part de `boosters.total`, jamais un ajout. La page l'écrit en
or sous le libellé de la tuile boosters (« dont 6 godpacks ouverts »), comme la ligne de l'image
exportée, ce qui garde la grille à six tuiles et sur une seule ligne. Une année publiée avant
l'arrivée de ce compteur n'a pas la clé, et cette ligne est alors absente au lieu d'afficher zéro ;
relancer `tools\yearly_recap.bat <annee>` la republie avec le compte. Comme pour les boosters, les
godpacks ouverts avant l'existence de `booster_openings` manquent au total, et l'offset de
`yearlyRecapOffsets.json` ne porte que des boosters.

Le worker ne somme pas les données de production à chaque visite. Une nouvelle année est calculée à
partir des dates des tables sources (`trades`, `like_daily_target`, `booster_openings`,
`booster_picks`), jamais en soustrayant le récapitulatif précédent. La période 2027 est donc bornée
aux dates de 2027 : elle ne contient aucune ligne de 2026, même si les totaux historiques
(`users.total`) restent des cumuls de comptes. Les tests de la base `minecard-db-test` le vérifient
avec une ligne 2027 calculée sur `2027-01-01` → `2027-12-06`.

Les boosters ouverts avant l'existence de `booster_openings` manquent à tous les comptes. Le worker
les rend dans `minecard.backend/src/yearlyRecapOffsets.json`, une entrée par année de récapitulatif
et par extension : l'année 2026 (« année 0 ») y porte A1 = 1123 et A2 = 0. Cet offset n'est ajouté
qu'au moment de la publication, par `POST /admin/yearlyrecap` — la route qu'envoie
`tools\yearly_recap.bat` — à `boosters.total` et à `boosters.bySet`. La ligne stockée dans
`yearlyrecap` contient donc déjà la dette, et la lecture publique `GET /yearlyrecap` la renvoie
telle quelle, sans rien ajouter. Corriger une valeur du fichier demande de relancer le script pour
l'année concernée.

## Isolation des années

La règle est la même pour les deux onglets : une année ne lit que ses propres données.

- Perso : la baseline de 2027 est prise au premier lancement de 2027 ; les compteurs affichés sont
  la différence avec cette baseline, et les amis sont comparés à leur XP au début de 2027. Les
  données de 2026 restent dans l'archive 2026, jamais dans le calcul de 2027. Une année plus
  ancienne sans archive est déclarée non conservée, au lieu d'emprunter les totaux courants.
  L'archive fige aussi l'avatar, le titre et le niveau de l'année ; leur absence retombe sur les
  valeurs courantes, et le pseudo reste toujours le pseudo courant.
- Global : les compteurs datés (utilisateurs, échanges, likes, boosters, picks d'amis) sont
  bornés par les dates de l'année demandée. Les compteurs lifetime des sauvegardes (picks, blocs,
  trophées) et les points des cartes utilisent la différence avec l'instantané `lifetime` de la
  ligne de l'année précédente ; 2026 n'a pas de baseline et garde tout le cumul.

## Absence de compte

Un visiteur sans compte peut ouvrir la page pendant la fenêtre réelle : l'onglet Global reste
accessible et l'onglet Perso explique qu'il faut créer un compte. Avant l'ouverture, seul l'aperçu
avec le compte à rebours est visible, sans aucune donnée. Un lien partagé (`?user=…`) est une
archive publique : il montre les années partagées même hors de la fenêtre saisonnière.

## Export d'images

Le bouton « Télécharger l'image » exporte l'onglet actif, en 1200 × 1500 PNG, entièrement dessiné
côté client avec Canvas (`js/yearly-recap-image.js`). L'image Perso contient le profil avec son niveau, les compteurs importants, le podium d'amitié avec
les deux mentions honorables (4e et 5e) et la photo publique de chaque ami, puis le lien public ; l'image Globale contient
les totaux communautaires (picks, blocs minés, points et trophées compris) et les barres de rareté, de picks et de blocs minés. Les deux terminent par le lien
`web.jmdev.fr/projets/minecards/`. L'image Minecards montre les nouveaux sets, les cinq cartes
préférées et l'espace dev ; ni la frise des versions majeures ni les codes de claim affichés sur
la page ne sont dessinés dans les images exportées.

Le rendu suit la langue choisie et les données de l'année affichée. Aucune interpolation n'est
appliquée aux images : `imageSmoothingEnabled = false` sur le Canvas et `image-rendering: pixelated`
sur toutes les images de la page (`.recap-page img`, intro comprise, avec les replis
`-moz-crisp-edges` et `crisp-edges`), pour que le pixel art reste net. Le bouton est désactivé quand l'onglet n'a rien à
exporter.

## Mise en place

1. Appliquer les migrations sur la base du worker :

   ```bash
   cd ../minecard.backend
   npx wrangler d1 execute minecard-db --file=./sql/schema/14-yearly-recap.sql --remote
   npx wrangler d1 execute minecard-db --file=./sql/schema/15-yearly-recap-user.sql --remote
   ```

2. Déployer le worker :

   ```bash
   npx wrangler deploy
   ```

3. Vérifier que le secret `adminkey` existe (`npx wrangler secret list`).

4. Calculer une année depuis ce dépôt :

   ```bat
   tools\yearly_recap.bat 2026
   ```

   Le script demande confirmation, lit la clé dans `tools\yearly_recap.key` (git-ignoré, jamais
   publié) et envoie la requête à la base de production. Il accepte aussi les dates de période :

   ```bat
   tools\yearly_recap.bat 2026 2026-01-01 2026-12-06
   ```

   La date de fin doit correspondre à `yearlyRecap.startMonth`/`startDay`, et elle est exclusive.

Si la clé est absente, copier `tools/yearly_recap.key.example` en `tools/yearly_recap.key` et y
coller la valeur du secret. Ne jamais commiter ce fichier.
