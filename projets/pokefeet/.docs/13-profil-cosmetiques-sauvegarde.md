# 13 — Profil, cosmétiques et sauvegarde

## 1. Page Paramètres (`settings.html`)

La page regroupe trois onglets :

| Onglet | Panneau | Contenu |
|---|---|---|
| Paramètres | `#dmPanelParams` | mode rapide |
| Profil | `#dmPanelProfile` | pseudo, UUID du compte (copier / régénérer) |
| Données | `#dmPanelData` | export, import, sauvegarde en ligne, imports manuels, suppression |

Le compteur `#dmCountLabel` affiche le libellé de l'onglet actif.

---

## 2. Profil

### 2.1 Stockage

Cookie `pk_pseudo`, 365 jours, et cookie `pk_account_uuid` (UUID v4, 3650 jours) qui identifie le compte et ses sauvegardes. La sauvegarde en ligne est facultative : elle n'envoie rien sans action du joueur.

### 2.2 Saisie

Dans `settings.html`, un script inline (et non `js/features/settings/profile.js`) gère :

- préremplissage depuis le cookie ;
- validation : non vide, ≤ 30 caractères ;
- sauvegarde / effacement ;
- `Enter` déclenche la sauvegarde ;
- messages dans `#profileStatus`.

### 2.3 Affichage

`js/features/stats/stats.js` :

- `#statsPseudo` = cookie ou `—` ;
- `#statsPseudoLabel` = titre du plus haut palier de récompense débloqué ;
- `#profileBadges` = badges débloqués.

`custom-create-ui.js` préremplit le champ auteur avec le pseudo.

### 2.4 Photo de profil

`data/profile_icons.json` décrit les icônes (`ID`, `NameFR`, `NameEn`, `path`)
et leurs `UnlockConditions` :

- `level` : `Value` est le niveau à atteindre ;
- `challenge` : `Value` est l'ID du challenge bonus à terminer ;
- `shop` : `Value` est le prix en Pokédollars (achat dans la Boutique).

Une icône sans condition (`UnlockConditions: []`) est disponible d'entrée de
jeu : c'est le cas de `default`, la photo de repli tant qu'aucune autre n'est
choisie, et que l'on peut rééquiper à tout moment depuis la popup.

`js/core/profile-icons.js` charge le catalogue, calcule le niveau via
`PokefeetXP` et lit les challenges terminés. Il conserve :

- `pk_profile_icon` : icône équipée (repli sur `default`, l'icône sans condition) ;
- `pk_profile_icon_purchases` : achats `identifiant:prix`, lus par
  `PokefeetWallet` pour déduire leur prix du solde et débloquer les icônes
  `shop`.

La popup de `profile.html` (`js/features/profile/avatar.js`) a deux onglets :
**Mes photos** (les icônes verrouillées sont grisées avec leur condition) et
**Boutique** (prix, achat, équipement automatique après achat). La photo
équipée est affichée dans `#profileAvatar`. Un chemin d'image absent ou cassé
retombe sur l'icône `default` (`PokefeetProfileIcons.defaultPath()`), jamais sur
le logo du site.

La Poké-Boutique a un filtre **Photos de profil** (`data-filter="ProfileIcon"`)
qui vend les icônes dont la condition est `shop`.

### 2.5 Pokémon favori

Chaque fiche de `data/mons/` porte `Sprite` et `SpriteShiny` (URLs des sprites
Pokémon). `js/core/pokefav.js` les indexe par `Index` de Pokédex et conserve le
choix dans le cookie `pk_pokefav`, au format `index:shiny` (`25:0`, `25:1`).

Le choix se fait dans la fiche du Pokédex (`js/features/dex/dex-ui.js`) : la
forme normale est disponible dès la première rencontre (`count >= 1`), la forme
chromatique à partir de cinq rencontres. Les deux boutons affichent le sprite et
restent grisés, avec le compteur, tant que la condition n'est pas atteinte.

`profile.html` et `amis.html` empilent la photo de profil et le sprite
(`.avatar-stack`) : la photo occupe la gauche de la pile (`--avatar-ring`, 80 %
de la largeur, centrée en hauteur, marge à droite) et le Pokémon vit dans une
couche aux dimensions de ce cercle (`.avatar-stack-clip`), ancré en bas à droite
et rogné par elle (`border-radius: 50 %` + `overflow: hidden`), les deux images
en `image-rendering: pixelated`. Sa hauteur est posée en ligne par `pokefav.js` :
`pokefavSpriteScale` du cercle pour le plus grand sprite (`pokefavMaxHeight`,
80 px de haut), 0,7 par défaut, proportionnellement moins ensuite, sans
descendre sous `pokefavMinScale` (0,45 : plancher de lisibilité des petits
sprites, 39 px de source pour le favori le plus menu). `PokefeetPokefav.sizeSprite()`
pose ce pourcentage à l'arrivée de l'image ; à `pokefavFrontRatio` et moins, la
couche reçoit `.is-front` et le Pokémon passe devant la photo pour rester
lisible. Ces cinq réglages (`profileRingWidth`, `pokefavSpriteScale`,
`pokefavMinScale`, `pokefavMaxHeight`, `pokefavFrontRatio`) sont lus dans
`settings/config.json` par `js/data/config.js`.
Le favori est publié avec le profil
(`idpokefav`, `pokefavshiny`) et exporté sous `profile.pokefav`.

Sa mise en page (popup du crayon : zoom du dresseur, zoom du Pokémon, plan,
ancrage -2 … 2) vit dans le cookie `pk_pokefav_layout`
(`zoom|front|x|y|spriteZoom`, `auto` pour la règle automatique) et voyage avec
la sauvegarde sous `profile.pokefavLayout`. À l'import,
`PokefeetPokefav.setStyle()` réécrit le cookie et met à jour les piles de la
page ; l'éditeur admin (`admin.html`) expose les mêmes cinq réglages.

### 2.6 `js/features/settings/profile.js` a été supprimé

L'ancien module de profil ne servait à rien : `ProfileInit()` retournait immédiatement, aucun `#pseudoInput` / `#savePseudoBtn` n'existe sur `profile.html`, et `COOKIE_NAME` n'était lu nulle part. Le fichier et sa balise `<script>` ont été retirés ; le pseudo s'affiche sur `profile.html` et se modifie dans `settings.html`.

---

## 3. Mode rapide

Cookie `pk_fast_mode` (`true`/`false`), réglé par `#fastModeToggle`.

- `js/features/marathon/game.js` lit le cookie via `isFastMode()`.
- En mode rapide, le Marathon enchaîne après 400 ms sans écran de révélation.
- Aucun autre mode n'est concerné.
- Le libellé du statut (`#fastModeStatus`) est codé en dur en français.

---

## 4. Cosmétiques

### 4.1 Catalogue

`data/cosmetics/` : 39 entrées.

| Type | Nombre | Usage |
|---|---:|---|
| `Background` | 30 | classe CSS sur `<body>` |
| `Background-Buttons` | 9 | classe CSS sur `[data-tag="customizables-button"]` |

Catégories : `Games` 12, `Event` 11, `Collection` 5, `Strat` 5, `Regional` 4, `null` 2.

Champs : `ID`, `Type`, `Cat`, `Name`, `Value`, `File`, `RequiresUnlock`, `MustHideIfUnobtained`.

### 4.2 Déblocage

`Cosmetics.loadUnlockedCosmetics()` :

1. `ChallengeStorage.getAllCompletions()`.
2. les défis via `DataFiles.load('challenges')`.
3. Pour chaque challenge complété, chaque `Rewards[].TypeReward === 'Cosmetic'` ajoute `Value` à `unlockedIds`.

Un cosmétique `RequiresUnlock: true` est verrouillé tant que son ID n'est pas dans `unlockedIds`. 37 cosmétiques sont verrouillés.

### 4.3 Sélection

Cookies :

- `pk_cosmetic_bg` : `Value` du fond, ou `null`/`default` pour le fond par défaut ;
- `pk_cosmetic_btn` : idem pour les boutons.

`Cosmetics.select(type, value)` :

- écrit le cookie ;
- `applyCosmetics()` ;
- appelle `window.renderCosmetics()` si présent (re-rendu de la grille).

### 4.4 Application

`applyCosmetics()` :

1. Retire toutes les classes `Background` connues de `<body>`.
2. Ajoute la classe du fond sélectionné.
3. Retire toutes les classes `Background-Buttons` des boutons `[data-tag="customizables-button"]`.
4. Ajoute la classe du bouton sélectionné à tous ces boutons.

`js/ui/loader.js` appelle `Cosmetics.load()` avant de masquer l'overlay, ce qui applique les cosmétiques sur **toutes** les pages.

### 4.5 UI

L'UI vit dans `profile.html` (onglet Personnalisations) ; `js/features/settings/cosmetics.js` ne fournit plus que le chargement et l'application des classes. `renderCosmeticsUI()` a été supprimée (voir doc 16).

### 4.6 Limites

- Les cosmétiques équipés ne sont pas exportés ; seuls les achats (`purchases`) le sont. Les photos de profil sont exportées avec l'icône équipée et les achats d'icônes (`profile`).
- Un cosmétique débloqué n'est pas daté.
- `MustHideIfUnobtained` n'est respecté que par l'UI inline, pas par `Cosmetics.isUnlocked`.
- Les classes CSS doivent exister dans `styles/cosmetics.css` ; un `Value` inconnu n'a aucun effet visible.

---

## 5. Sauvegarde / restauration

Voir doc 04 pour le format et les règles de fusion. Résumé des actions de la page :

| Contrôle | Action |
|---|---|
| `#exportBtn` | génère et télécharge `pokefeet_save_<timestamp>.txt` |
| `#importFile` | lit un `.txt`, vérifie le hash, fusionne |
| `#previewBtn` | affiche le payload courant dans `#dataPreview` |
| `#dailyImportArea` + `#importDailyBtn` | importe un Daily depuis un texte emoji |
| `#clearDailyArea` | vide la zone |
| `#weeklyImportArea` + `#importWeeklyBtn` | importe un Weekly |
| `#clearWeeklyArea` | vide la zone |
| `#deleteBestBtn` | supprime `pk_best` et `pk_best_streak` |
| `#deleteDailyBtn` | vide `daily_results` |
| `#accountUuid`, `#copyUuidBtn`, `#rerollUuidBtn` | affiche, copie et régénère l'UUID (avertissement : compte en ligne dé-lié, anciennes sauvegardes refusées) |
| `#cloudPseudo`, `#cloudPushBtn`, `#cloudPullBtn` | envoi et récupération de la sauvegarde en ligne |
| `#pseudoConflictModal` | popup de conflit de pseudo : autre pseudo ou annulation |

### 5.1 Règles d'import

- **Daily** : conflit date par date, `confirm()` pour choisir fichier ou cookie.
- **Weekly** : ajout des dates absentes uniquement, pas de conflit.
- **Marathon** : maximum des records.
- **Challenges** : ajout des complétions absentes.
- **Dex** : reconstruction des listes et `markFound` (bug : toute la liste, pas seulement les gagnants).

### 5.2 Commandes spéciales

`!DEL:YYYY-MM-DD` dans la zone Daily supprime l'entrée.

### 5.3 Suppressions non couvertes

Aucun bouton pour :

- supprimer `weekly_results` ;
- supprimer le Dex ;
- supprimer les complétions de challenges ;
- supprimer le pseudo, la langue, les cosmétiques (sauf via les contrôles dédiés) ;
- réinitialiser entièrement l'application.

---

## 6. Problèmes connus

| Problème | Détail |
|---|---|
| Identité liée au navigateur | l'UUID vit dans un cookie : cookies effacés = compte en ligne inaccessible, d'où le bouton de copie |
| Textes non traduits | mode rapide, profil inline, `Niveau` |
| Export incomplet | pseudo, cosmétiques, langue, mode rapide, Dex |
| Hash non cryptographique | FNV-1a |
| Conflits Weekly | silencieusement ignorés |
| Dex à l'import | marque aussi les échecs |
| `clear + put` | perte multi-onglets |
| Pas de validation de fichier | un JSON valide mais malformé passe |
| `importedInDex` | remis à `false` par les réécritures |

---

## 7. Checklist de test manuel

1. Pseudo : vide, > 30 caractères, sauvegarde, effacement, `Enter`.
2. Pseudo affiché sur Stats et prérempli dans Custom Create.
3. Mode rapide : activation, persistance, effet en Marathon uniquement.
4. Cosmétiques : fonds et boutons, défaut, verrouillés, catégories, sous-onglets.
5. Déblocage après un challenge : cosmétique visible et sélectionnable.
6. Persistance des cosmétiques après rechargement et navigation.
7. Export : fichier téléchargé, en-tête, hash.
8. Import : fusion Daily avec conflit (OK/Annuler), Weekly, records, challenges.
9. Import d'un fichier modifié : refus.
10. Import Daily manuel : format long et mini, score recalculé, `!DEL`.
11. Import Weekly manuel : 10 lignes / mini.
12. Suppression best score, Daily.
13. Aperçu du payload.
14. Deux onglets : vérifier la perte de données potentielles.
15. UUID : affiché, copié, régénéré (avertissement), refus d'un fichier d'un autre UUID.
16. Sauvegarde en ligne : envoi, récupération, conflit de pseudo (autre pseudo / annulation).
