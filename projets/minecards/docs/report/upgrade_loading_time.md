# Temps de chargement de MineCards — état des lieux et axes d'amélioration

Date : 6 décembre 2026. Mesures faites sur la version du dépôt en cours (modules du booster 3D
modifiés, précache `v262`), dans Chromium sur la machine de développement.

## 1. Méthode

- Serveur statique local (`python -m http.server`, **sans compression**), origine neuve pour un
  chargement à cache froid, puis rechargement avec une sauvegarde existante (cache HTTP chaud).
- Relevé par `performance.getEntriesByType('resource' | 'navigation' | 'paint')`, complété par les
  tailles sur disque et leur équivalent `gzip -9` (ce que GitHub Pages sert réellement).
- **Ce que les chiffres valent** : sur localhost la latence réseau est nulle, donc les *durées* ne
  sont pas représentatives d'un mobile ; en revanche le **nombre de requêtes**, les **octets** et
  l'**ordre du graphe de modules** le sont. Les gains annoncés sont des ordres de grandeur, pas des
  mesures réseau.

## 2. Ce que coûte un démarrage aujourd'hui

### Chargement mesuré

| Scénario | Requêtes | Transféré | Décodé | FCP | DOMContentLoaded | load |
|---|---|---|---|---|---|---|
| Cache froid (écran d'accueil) | 220 | 5,86 Mo | 5,80 Mo | 544 ms | 349 ms | 366 ms |
| Cache chaud (sauvegarde, ouverture) | 250 | 0,70 Mo | 6,02 Mo | 56 ms | 65 ms | 65 ms |

Le cache chaud ne transfère presque plus de code (les modules repartent en 304) mais **re-télécharge
700 Ko de JSON** : `settings/i18n/*.json` et `data/boosters/*.json` sont demandés avec
`cache: 'no-store'` (`js/utils/I18n.js`, `js/business/BoosterManager.js`), et les 250 entrées
repassent par le service worker en `networkFirst` avec `cache: 'no-cache'`.

### Volumétrie du dépôt (ce qui peut entrer dans le chemin critique)

| Famille | Fichiers | Brut | gzip |
|---|---|---|---|
| Modules JS (`js/`) | 156 | 4,3 Mo | 1,01 Mo |
| — dont vues (`js/UI/views/`) | 19 | 1,33 Mo | 0,30 Mo |
| — dont composants | 35 | 0,60 Mo | — |
| Feuilles de style (`css/`) | 52 | 756 Ko | 140 Ko |
| `index.html` | 1 | 299 Ko | 64 Ko |
| i18n `fr` + `en` | 2 | 295 Ko | 75 Ko |
| `data/boosters/A1..A3.json` | 3 | 505 Ko | ~50 Ko |
| `assets/boostermodel.glb` | 1 | 633 Ko | (binaire) |
| three.js + addons (unpkg) | 3 | ~1,4 Mo | servi compressé par unpkg |

Faits marquants relevés dans le code et le réseau :

1. **150 requêtes de scripts au premier écran** : `js/app.js` importe statiquement 79 modules, qui
   tirent tout le graphe (vues, managers métier). Aucune vue n'est chargée à la demande
   (`import()` n'est utilisé que pour deux managers sociaux).
2. **16 vues initialisées avant que l'overlay de boot disparaisse** : `startMainApp` fait deux
   `Promise.all` successifs de huit vues chacune, puis attend encore trophées, titres, identité,
   notifications, échanges avant `hideBootOverlay()` (`js/app.js`, fin de `startMainApp`).
3. **`index.html` fait 299 Ko** (64 Ko gzip) et déclare **48 feuilles de style bloquantes** dans le
   `<head>`, plus 4 `modulepreload` (three.js, GLTFLoader, RoomEnvironment, `Booster3DRenderer`).
4. **Le modèle 3D et three.js sont chargés au démarrage** : `Booster3DRenderer` lance
   `fetchBinary(DEFAULT_MODEL_PATH)` à l'import, et l'ouverture est la vue par défaut.
5. **Les deux langues d'interface sont chargées** : `I18n` précharge la langue par défaut en tâche
   de fond (`void this.loadTranslations(this.defaultLang)`), soit ~75 Ko gzip pour rien quand
   l'interface est déjà dans l'autre langue.
6. **Le service worker précache 283 fichiers après `load`** (modèle, modules, CSS, données) : ~6 à
   8 Mo qui se disputent la bande passante avec les vues et leurs catalogues, sur la première visite.
7. **Les awaits du boot sont majoritairement séquentiels** : `bootServices` enchaîne neuf étapes
   (IndexedDB, config, thème, animations, foil, glow, rendu booster, i18n, langue des cartes,
   journal), puis `ensureAccountStates`, `initLocal` du temps, `ensureBaseline` du récap, et deux
   rafraîchissements d'en-tête l'un après l'autre.
8. **Images non différées** : `assets/img/booster.png` (139 Ko) et `patrol.webp` (169 Ko) partent au
   boot, seules 3 images du document portent `loading="lazy"`.

## 3. Axes d'amélioration, par rapport gain / effort

### A. Charger et initialiser les vues à la demande — gain le plus fort

**Constat** : 19 vues (1,33 Mo brut, 300 Ko gzip) et 16 initialisations de vues sont sur le chemin du
premier écran, alors que `SettingsView` (226 Ko), `ProfileView` (182 Ko), `MineBlockView` (134 Ko) ou
`CollectionView` (128 Ko) ne servent pas à l'ouverture.

**Piste** : transformer les imports statiques de `js/app.js` en `import()` au moment où le routeur
active la vue (`SpaRouter` connaît déjà la vue demandée), et ne lancer `init()` qu'à la première
activation. `handleViewActivated()` existe déjà pour la reprise ; il faut un état « vue construite »
par nom.

**Gain attendu** : ~1,3 Mo brut / 300 Ko gzip et une dizaine de lectures de données (catalogues,
sauvegarde de profil, trophées) sortis du démarrage ; sur un mobile, plusieurs centaines de ms de
parse/compile en moins, et beaucoup moins de concurrence sur le réseau.

**Effort** : moyen (mécanique, un seul point d'entrée : `app.js` + le routeur). **Risque** : faible,
les vues sont déjà indépendantes et ont chacune un `init()` idempotent.

### B. Retirer l'overlay de boot dès que l'ouverture est prête

**Constat** : l'overlay attend la fin complète de `startMainApp`, donc les 16 vues, les trophées, les
titres, l'identité, les notifications et les échanges.

**Piste** : cacher l'overlay à la fin de `startOpeningView()` (vue par défaut), puis laisser le reste
en tâche de fond, avec un état « boot en cours » pour les actions qui en dépendent (comme le fait
déjà `timeSync` avec `await timeSync` avant les écritures de jour).

**Gain attendu** : perception immédiate, sans changer un octet : le joueur voit son booster au lieu
d'un écran de chargement. **Effort** : faible à moyen (il faut identifier ce qui doit rester
strictement avant l'affichage). **Risque** : moyen (courses entre vues) — à faire après A.

### C. Supprimer les `no-store` sur les JSON de contenu

**Constat** : ~700 Ko re-téléchargés à chaque visite (langues + catalogues d'extensions), alors que
ces fichiers changent rarement.

**Piste** : `cache: 'default'` + `ETag`/`If-None-Match` (GitHub Pages les envoie), ou une version
dans l'URL (`config.json?v=<build>`) servie immuable ; pour l'i18n, ne charger que la langue active
et précharger l'autre au premier temps mort (`requestIdleCallback`) ou au changement de langue.

**Gain attendu** : ~0,7 Mo et ~15 requêtes en moins par visite de retour ; sur mobile, c'est souvent
la moitié du temps perçu de la deuxième visite. **Effort** : faible (deux appels `fetch` + un
préchargement différé). **Risque** : faible, à condition de versionner l'URL pour les fichiers
modifiés à la main (réglages).

### D. Réduire le nombre de modules (bundle / chunking)

**Constat** : 150 requêtes de scripts au premier écran, 4,3 Mo à parser et compiler.

**Piste** : un build esbuild/Rollup avec des noms hachés et `Cache-Control: immutable`, en 3 à 5
chunks (shell, vues à la demande, managers métier, 3D). Le service worker peut alors servir ces
fichiers hachés en cache-first sans risque de version mixte, ce qui règle aussi la moitié du point G.

**Gain attendu** : ~150 → ~5 requêtes, et suppression du coût de résolution/parse de 150 modules ;
surtout visible sur mobile en 4G. **Effort** : moyen à fort (outillage de build à introduire, le
projet est aujourd'hui sans étape de build). **Risque** : moyen — à faire une fois A et B en place.

### E. Alléger le document et les styles bloquants

**Constat** : 299 Ko de HTML (64 Ko gzip), 48 `<link rel="stylesheet">` bloquants, 52 fichiers CSS.

**Piste** : concaténer les CSS par groupe (thèmes, base, composants, vues, animations) en 2–3
fichiers, inliner le critique de l'écran de boot, et sortir le balisage des vues secondaires du
`index.html` (templates chargés à la première visite de la vue). `content-visibility: auto` sur les
sections hors écran peut aider sans changer le découpage.

**Gain attendu** : 48 requêtes bloquantes → 2–3, FCP plus tôt de plusieurs centaines de ms sur
réseau lent. **Effort** : moyen (réorganisation CSS + extraction de templates). **Risque** : faible.

### F. Différer three.js et le modèle 3D

**Constat** : ~1,4 Mo de three.js + 633 Ko de `.glb` partent au boot, dont le `modulepreload` de
GLTFLoader/RoomEnvironment dans le `<head>`.

**Piste** : garder le préchargement de `three.module.js` mais retirer les deux addons du `<head>`
(ils ne servent qu'au chargement du modèle) ; déclencher `init()` du renderer après le premier
rendu de la vue (ou au premier `pointerdown`/au temps mort), et démarrer le téléchargement du `.glb`
en priorité basse. Sur une connexion lente, un écran d'ouverture sans 3D pendant ~200 ms vaut mieux
qu'un boot blanc de plusieurs secondes.

**Gain attendu** : ~600 Ko et un gros module hors chemin critique ; le booster apparaît en fondu.
**Effort** : faible (déplacer un `modulepreload`, différer un `init`). **Risque** : faible.

### G. Repenser le service worker pour la vitesse

**Constat** : 283 fichiers précachés après `load` (~6–8 Mo) concurrencent les vues, et la stratégie
`networkFirst` avec `cache: 'no-cache'` force ~250 revalidations à chaque visite.

**Piste** : précacher en `requestIdleCallback`, avec une concurrence limitée (3–4 requêtes) et un
shell minimal (HTML, CSS, modules du premier écran) ; pour les assets hachés (point D), passer en
cache-first/stale-while-revalidate, ce qui supprime les 250 allers-retours conditionnels. Le
`no-cache` reste indispensable pour les fichiers non versionnés (HTML, réglages).

**Gain attendu** : première visite : moins de concurrence sur le réseau ; visites suivantes : plus de
250 requêtes conditionnelles. **Effort** : moyen (manifeste de build + réécriture des stratégies).
**Risque** : moyen (mélange de versions si des assets non hachés passent en cache-first).

### H. Paralléliser le boot

**Constat** : `bootServices` enchaîne neuf awaits dont plusieurs ne dépendent pas l'un de l'autre
(animations, foil, glow, rendu booster ne lisent que des préférences déjà chargées) ; `refreshSparks`
puis `refreshEnderEyes` sont attendus en série ; `ensureBaseline` du récap et `initLocal` du temps
sont séquentiels.

**Piste** : `Promise.all` sur les managers indépendants après `configLoader.load()`, et lancer les
deux rafraîchissements d'en-tête ensemble. **Gain attendu** : quelques dizaines de ms de latence
cumulée en moins, surtout sur mobile où chaque await coûte un aller-retour IndexedDB.
**Effort** : faible. **Risque** : faible (vérifier que personne ne lit un état intermédiaire).

### I. Images et médias

**Constat** : `booster.png` (139 Ko) et `patrol.webp` (169 Ko) sont chargées au boot sans
`loading="lazy"` ; seules 3 images du document le portent.

**Piste** : `loading="lazy"` + `decoding="async"` sur tout ce qui n'est pas visible au premier écran,
`fetchpriority="high"` sur l'image réellement affichée, et conversion AVIF/WebP aux bonnes
dimensions (les illustrations de cartes sont déjà différées).

**Gain attendu** : ~300 Ko et deux décodages en moins au démarrage. **Effort** : faible.
**Risque** : nul.

### J. Mesurer en continu

**Piste** : poser des `performance.mark()` par phase du boot (`db`, `config`, `i18n`, `views`,
`overlay`) et un budget (ex. < 250 Ko de JS critique, < 40 requêtes avant le premier écran), plus un
Lighthouse CI sur une build statique. Les chiffres ci-dessus datent d'un poste local ; sans mesure
répétée sur mobile bridé (WebPageTest, 4G/Moto G), on ne saura pas ce qui gagne réellement.

**Effort** : faible à moyen, mais c'est ce qui rend les autres gains vérifiables.

### K. Compression et en-têtes

**Constat** : GitHub Pages compresse automatiquement, mais les fichiers servis localement ne l'étaient
pas ; les noms ne sont pas hachés, donc `Cache-Control` reste court (`max-age=600`).

**Piste** : vérifier le brotli en production, et dès qu'un build avec noms hachés existe, servir ces
fichiers en `immutable, max-age=31536000`. **Gain attendu** : supprime les revalidations et les
téléchargements répétés des gros JSON. **Effort** : faible une fois D en place.

## 4. Ordre conseillé

1. **Quick wins** (une à deux journées) : B (overlay), C (`no-store` + i18n différée), F
   (modulepreload/3D différée), I (images).
2. **Structurel** (quelques jours) : A (vues à la demande), H (parallélisation), E (CSS/HTML).
3. **Industrialisation** : D (build + hash), G (stratégies du service worker), J (mesure continue),
   K (en-têtes immuables).

## 5. Ce qui n'a pas été mesuré

- Aucune mesure réseau réelle (4G, latence, perte) ni sur mobile : les durées locales ne sont pas
  transposables.
- Pas de Lighthouse/WebPageTest, pas de LCP/INP relevés (l'API ne conserve pas le LCP hors
  observateur installé avant le chargement).
- Le service worker n'était pas actif en local (scope `/projets/minecards/`) : son coût est déduit du
  code (`install` précache 283 URL, `networkFirst` sur les modules), pas mesuré au fil de l'eau.
- Les illustrations de cartes (374 Mo) ne sont pas sur le chemin du boot : elles restent hors de ce
  rapport.
