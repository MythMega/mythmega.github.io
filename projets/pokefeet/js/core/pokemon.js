// pokemon.js
// Classe représentant un Pokémon
class Pokemon {
  constructor(data) {
    this.Index = data.Index; // string ou number
    this.NameEN = data.NameEN;
    this.NameFR = data.NameFR;
    this.Generation = data.Generation;
    this.Type1 = data.Type1;
    this.Type2 = data.Type2 ?? null;
    this.Image = data.Image ?? data.image ?? ""; // lien optionnel vers l'image partielle
    this.FullImage = data.FullImage ?? data.FullImage ?? ""; // lien optionnel vers l'image complète
    this.EggGroups = data.EggGroups ?? data.Eggroups ?? null; // array ou null
    this.Category = data.Category ?? null; // string ou null
    this.Sprite = data.Sprite ?? ""; // sprite normal (Pokémon favori)
    this.SpriteShiny = data.SpriteShiny ?? ""; // sprite chromatique
    this.pokefeet_data_version = data.pokefeet_data_version ?? 1;
  }

  matchesName(name) {
    if (!name) return false;
    const normalize = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const n = normalize(name.trim());
    return n === normalize(this.NameFR) || n === normalize(this.NameEN);
  }

  getDisplayType2() {
    return this.Type2 ? this.Type2 : "N/A";
  }

  getEggGroupsDisplay() {
    if (!this.EggGroups) return "N/A";
    if (Array.isArray(this.EggGroups)) return this.EggGroups.join(" / ");
    return String(this.EggGroups);
  }

  getCategoryDisplay() {
    return this.Category ?? "N/A";
  }
}

// TypeIcons : charge bindings/type_icons.json et fournit l'URL par type
const TypeIcons = (function () {
  let _data = {};

  async function load() {
    try {
      const res = await fetch('bindings/type_icons.json');
      if (res.ok) _data = await res.json();
    } catch (e) {
      console.warn('[TypeIcons] Failed to load type icons', e);
    }
  }

  return { load };
})();
