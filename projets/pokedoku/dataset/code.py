import copy
import json
from collections import defaultdict
from pathlib import Path

INPUT_FILE = "data.json"
OUTPUT_FILE = "data_updated.json"  # Mets "data.json" pour écraser directement

MEGA_SPRITE_BASE_URL = (
    "https://raw.githubusercontent.com/MythMega/mythmega.github.io.assets/"
    "refs/heads/master/assets/category/pokemon/mega"
)

# (pokedex_id, form_label, mega_name_en, mega_types)
MEGA_LIST = [
    # Pokémon X and Y
    (3, None, "Mega Venusaur", ["Grass", "Poison"]),
    (6, "X", "Mega Charizard X", ["Fire", "Dragon"]),
    (6, "Y", "Mega Charizard Y", ["Fire", "Flying"]),
    (9, None, "Mega Blastoise", ["Water"]),
    (65, None, "Mega Alakazam", ["Psychic"]),
    (94, None, "Mega Gengar", ["Ghost", "Poison"]),
    (115, None, "Mega Kangaskhan", ["Normal"]),
    (127, None, "Mega Pinsir", ["Bug", "Flying"]),
    (130, None, "Mega Gyarados", ["Water", "Dark"]),
    (142, None, "Mega Aerodactyl", ["Rock", "Flying"]),
    (150, "X", "Mega Mewtwo X", ["Psychic", "Fighting"]),
    (150, "Y", "Mega Mewtwo Y", ["Psychic"]),
    (181, None, "Mega Ampharos", ["Electric", "Dragon"]),
    (212, None, "Mega Scizor", ["Bug", "Steel"]),
    (214, None, "Mega Heracross", ["Bug", "Fighting"]),
    (229, None, "Mega Houndoom", ["Dark", "Fire"]),
    (248, None, "Mega Tyranitar", ["Rock", "Dark"]),
    (257, None, "Mega Blaziken", ["Fire", "Fighting"]),
    (282, None, "Mega Gardevoir", ["Psychic", "Fairy"]),
    (303, None, "Mega Mawile", ["Steel", "Fairy"]),
    (306, None, "Mega Aggron", ["Steel"]),
    (308, None, "Mega Medicham", ["Fighting", "Psychic"]),
    (310, None, "Mega Manectric", ["Electric"]),
    (354, None, "Mega Banette", ["Ghost"]),
    (359, None, "Mega Absol", ["Dark"]),
    (380, None, "Mega Latias", ["Dragon", "Psychic"]),
    (381, None, "Mega Latios", ["Dragon", "Psychic"]),
    (445, None, "Mega Garchomp", ["Dragon", "Ground"]),
    (448, None, "Mega Lucario", ["Fighting", "Steel"]),
    (460, None, "Mega Abomasnow", ["Grass", "Ice"]),

    # Pokémon Omega Ruby and Alpha Sapphire
    (15, None, "Mega Beedrill", ["Bug", "Poison"]),
    (18, None, "Mega Pidgeot", ["Normal", "Flying"]),
    (80, None, "Mega Slowbro", ["Water", "Psychic"]),
    (208, None, "Mega Steelix", ["Steel", "Ground"]),
    (254, None, "Mega Sceptile", ["Grass", "Dragon"]),
    (260, None, "Mega Swampert", ["Water", "Ground"]),
    (302, None, "Mega Sableye", ["Dark", "Ghost"]),
    (319, None, "Mega Sharpedo", ["Water", "Dark"]),
    (323, None, "Mega Camerupt", ["Fire", "Ground"]),
    (334, None, "Mega Altaria", ["Dragon", "Fairy"]),
    (362, None, "Mega Glalie", ["Ice"]),
    (373, None, "Mega Salamence", ["Dragon", "Flying"]),
    (376, None, "Mega Metagross", ["Steel", "Psychic"]),
    (384, None, "Mega Rayquaza", ["Dragon", "Flying"]),
    (428, None, "Mega Lopunny", ["Normal", "Fighting"]),
    (475, None, "Mega Gallade", ["Psychic", "Fighting"]),
    (531, None, "Mega Audino", ["Normal", "Fairy"]),
    (719, None, "Mega Diancie", ["Rock", "Fairy"]),

    # Pokémon Legends: Z-A
    (36, None, "Mega Clefable", ["Fairy", "Flying"]),
    (71, None, "Mega Victreebel", ["Grass", "Poison"]),
    (121, None, "Mega Starmie", ["Water", "Psychic"]),
    (149, None, "Mega Dragonite", ["Dragon", "Flying"]),
    (154, None, "Mega Meganium", ["Grass", "Fairy"]),
    (160, None, "Mega Feraligatr", ["Water", "Dragon"]),
    (227, None, "Mega Skarmory", ["Steel", "Flying"]),
    (478, None, "Mega Froslass", ["Ice", "Ghost"]),
    (500, None, "Mega Emboar", ["Fire", "Fighting"]),
    (530, None, "Mega Excadrill", ["Ground", "Steel"]),
    (545, None, "Mega Scolipede", ["Bug", "Poison"]),
    (560, None, "Mega Scrafty", ["Dark", "Fighting"]),
    (604, None, "Mega Eelektross", ["Electric"]),
    (609, None, "Mega Chandelure", ["Ghost", "Fire"]),
    (652, None, "Mega Chesnaught", ["Grass", "Fighting"]),
    (655, None, "Mega Delphox", ["Fire", "Psychic"]),
    (658, None, "Mega Greninja", ["Water", "Dark"]),
    (668, None, "Mega Pyroar", ["Fire", "Normal"]),
    (670, "Eternal Flower", "Mega Floette", ["Fairy"]),
    (687, None, "Mega Malamar", ["Dark", "Psychic"]),
    (689, None, "Mega Barbaracle", ["Rock", "Fighting"]),
    (691, None, "Mega Dragalge", ["Poison", "Dragon"]),
    (701, None, "Mega Hawlucha", ["Fighting", "Flying"]),
    (718, "Complete Forme", "Mega Zygarde", ["Dragon", "Ground"]),
    (780, None, "Mega Drampa", ["Normal", "Dragon"]),
    (870, None, "Mega Falinks", ["Fighting"]),

    # Mega Dimension DLC (Pokémon Legends: Z-A)
    (26, "X", "Mega Raichu X", ["Electric"]),
    (26, "Y", "Mega Raichu Y", ["Electric"]),
    (358, None, "Mega Chimecho", ["Psychic", "Steel"]),
    (359, "Z", "Mega Absol Z", ["Dark", "Ghost"]),
    (398, None, "Mega Staraptor", ["Fighting", "Flying"]),
    (445, "Z", "Mega Garchomp Z", ["Dragon"]),
    (448, "Z", "Mega Lucario Z", ["Fighting", "Steel"]),
    (485, None, "Mega Heatran", ["Fire", "Steel"]),
    (491, None, "Mega Darkrai", ["Dark"]),
    (623, None, "Mega Golurk", ["Ground", "Ghost"]),
    (678, None, "Mega Meowstic", ["Psychic"]),
    (740, None, "Mega Crabominable", ["Fighting", "Ice"]),
    (768, None, "Mega Golisopod", ["Bug", "Steel"]),
    (801, None, "Mega Magearna", ["Steel", "Fairy"]),
    (801, "Original Color", "Mega Magearna", ["Steel", "Fairy"]),
    (807, None, "Mega Zeraora", ["Electric"]),
    (952, None, "Mega Scovillain", ["Grass", "Fire"]),
    (970, None, "Mega Glimmora", ["Rock", "Poison"]),
    (978, "Curly Form", "Mega Tatsugiri", ["Dragon", "Water"]),
    (978, "Droopy Form", "Mega Tatsugiri", ["Dragon", "Water"]),
    (978, "Stretchy Form", "Mega Tatsugiri", ["Dragon", "Water"]),
    (998, None, "Mega Baxcalibur", ["Dragon", "Ice"]),
]


def build_mega_sprite_url(dex_id: int, form: str | None) -> str:
    suffix = form.lower() if form in {"X", "Y", "Z"} else ""
    return f"{MEGA_SPRITE_BASE_URL}/{dex_id}{suffix}.webp"


def build_mega_name(base_name: str | None, form: str | None, lang: str, fallback_en: str) -> str:
    if not base_name:
        return fallback_en

    base = base_name.strip()
    has_xyz = form in {"X", "Y", "Z"}

    if lang == "fr":
        suffix = f" {form}" if has_xyz else ""
        if base.lower().startswith(("méga-", "mega-")):
            return f"{base}{suffix}"
        return f"Méga-{base}{suffix}"

    if lang == "jp":
        suffix = form if has_xyz else ""  # Pas d'espace avant X/Y/Z en japonais
        if base.startswith("メガ"):
            return f"{base}{suffix}"
        return f"メガ{base}{suffix}"

    suffix = f" {form}" if has_xyz else ""
    if base.lower().startswith("mega "):
        return f"{base}{suffix}"
    return f"Mega {base}{suffix}"


def clean_base_pokemon(pokemon: dict) -> dict:
    cleaned = {}
    for k, v in pokemon.items():
        if k == "is_mega":
            continue
        if k == "sprites" and isinstance(v, dict):
            sprites = dict(v)
            sprites.pop("mega", None)
            cleaned[k] = sprites
        else:
            cleaned[k] = v
    return cleaned


def main() -> None:
    in_path = Path(INPUT_FILE)
    out_path = Path(OUTPUT_FILE)

    with in_path.open("r", encoding="utf-8") as f:
        raw_data = json.load(f)

    if not isinstance(raw_data, list):
        raise ValueError("data.json doit contenir une liste JSON.")

    # Regroupe les Méga par pokedex_id
    megas_by_id: dict[int, list[tuple[str | None, str, list[str]]]] = defaultdict(list)
    for dex_id, form, name_en, types in MEGA_LIST:
        megas_by_id[dex_id].append((form, name_en, types))

    # Filtre d'éventuelles anciennes entrées Méga à la racine et nettoie les clés interdites
    base_pokemons = []
    for p in raw_data:
        if p.get("is_mega") is True:
            continue
        base_pokemons.append(clean_base_pokemon(p))

    updated_count = 0
    for pokemon in base_pokemons:
        pid = pokemon.get("pokedex_id")
        # Retire un éventuel ancien champ mega avant reconstruction
        pokemon.pop("mega", None)

        if pid not in megas_by_id:
            continue

        base_name = pokemon.get("name") or {}
        base_stats = pokemon.get("stats")
        mega_entries = []
        seen_keys = set()

        for form, name_en, types in megas_by_id[pid]:
            key = (form, name_en)
            if key in seen_keys:
                continue
            seen_keys.add(key)

            entry = {
                "form": form,
                "name": {
                    "fr": build_mega_name(base_name.get("fr"), form, "fr", name_en),
                    "en": build_mega_name(base_name.get("en"), form, "en", name_en),
                    "jp": build_mega_name(base_name.get("jp"), form, "jp", name_en),
                },
                "types": list(types),
                "stats": copy.deepcopy(base_stats),
                "sprite": build_mega_sprite_url(pid, form),
            }
            mega_entries.append(entry)

        pokemon["mega"] = mega_entries
        updated_count += 1

    with out_path.open("w", encoding="utf-8") as f:
        json.dump(base_pokemons, f, ensure_ascii=False, indent=4)

    print(f"Terminé : {updated_count} Pokémon enrichis avec 'mega'. Total entrées : {len(base_pokemons)}")


if __name__ == "__main__":
    main()
