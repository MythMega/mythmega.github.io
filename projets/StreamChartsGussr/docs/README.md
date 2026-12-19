# GameChartGussr

Mini-jeu web (HTML/CSS/JS purs) où l'on devine le **temps de jeu / de stream**
des jeux d'un profil **Twitch** (données [SullyGnome](https://sullygnome.com/))
ou **Steam** (données de l'API Steam).

## Fonctionnement en bref

1. On choisit la plateforme (**Twitch** ou **Steam**) sur l'accueil. Le thème
   change avec la plateforme : violet pour Twitch, gris bleu métal pour Steam.
2. On saisit un pseudo Twitch ou un SteamID64.
3. L'application récupère le top des jeux via le backend Cloudflare Worker
   (`mythmega.github.io.backend`) :
   - `GET /GCG/twitch?pseudo=<pseudo>&limit=<n>` : profil + jeux SullyGnome ;
   - `GET /GCG/twitch?sullyid=<id>&limit=<n>` : jeux seuls ;
   - `GET /GCG/steam?steamid=<SteamID64>` : jeux Steam (`playtime_forever` en
     minutes, `appid`, `img_icon_url`).
4. Pour Steam, les jeux de moins de **5 minutes** de jeu sont ignorés, les
   jeux sont triés par temps de jeu décroissant, et les images viennent de
   `https://media.steampowered.com/steamcommunity/public/images/apps/{appid}/{img_icon_url}.jpg`.
5. Le profil est mis en cache dans IndexedDB pour 14 jours (les données Twitch
   pré-récupérées dans `data/main_users/` restent utilisées en priorité).

### Modes de jeu

- **Classique** : un jeu est affiché, on propose un nombre d'heures.
- **Comparaison** : choisir le jeu le plus joué entre deux propositions.
- **Top** : retrouver les jeux les plus joués (facile / moyen / difficile).
- **Temps de jeu** : retrouver le ou les jeux correspondant à un temps donné.

## Architecture

```
index.html / game.html / settings.html   pages de l'application
styles/main.css                          thème aero, variables dark/light + twitch/steam
translations/{fr,en}.json                textes complets de l'application
scripts/
  models/        GameEntry, Streamer
  data/          database.js (IndexedDB), settings-store.js (localStorage),
                 api-config.js (URL du backend), errors.js,
                 sullygnome-client.js (Twitch via backend), steam-client.js,
                 streamer-repository.js (cache + chargement)
  business/      classic-game.js, compare-game.js, top-game.js, time-game.js, pool.js
  ui/            bootstrap, i18n, theme, vues de jeu, scripts de page
docs/            documentation + notes d'exploration de l'API
```

## Lancer l'application

Les modules ES nécessitent un serveur HTTP :

```
python -m http.server 4554     # puis http://localhost:4554
```

Le site est statique et se déploie tel quel sur GitHub Pages. Le backend
(Cloudflare Worker) vit dans le dépôt `mythmega.github.io.backend` ; son URL
par défaut est réglable dans **Réglages → URL du backend**.

## Crédits

Statistiques Twitch fournies par [SullyGnome](https://sullygnome.com/) ;
données Steam fournies par l'[API Steam](https://store.steampowered.com/).
