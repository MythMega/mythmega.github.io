// theme-boot.js — fond cosmétique posé avant le premier rendu
//
// `Cosmetics.load()` est asynchrone : sans ce script, chaque page s'affiche avec
// le thème par défaut puis bascule. Il est donc le premier script de <body> et
// ajoute la classe enregistrée dans `pk_cosmetic_bg` (`null` = aucun fond).
(function () {
  const stored = document.cookie.match(/(?:^|;\s*)pk_cosmetic_bg=([^;]+)/);
  if (!stored) return;
  const value = decodeURIComponent(stored[1]);
  if (value === 'null') return;
  if (/^[A-Za-z0-9_-]+$/.test(value)) document.body.classList.add(value);
})();
