import json
from pathlib import Path

BASE_URL = "https://raw.githubusercontent.com/MythMega/PkServData/refs/heads/master/img/sprite/poke/vanilla"
FILES = ["pokemons.json", "mega.json"]


def add_sprites_to_entries(data):
    if isinstance(data, list):
        for entry in data:
            if isinstance(entry, dict) and "NameEN" in entry:
                name_en = entry["NameEN"]
                entry["Sprite"] = f"{BASE_URL}/{name_en}_normal.gif"
                entry["SpriteShiny"] = f"{BASE_URL}/{name_en}_shiny.gif"
    elif isinstance(data, dict):
        for value in data.values():
            add_sprites_to_entries(value)
    return data


def process_file(filepath: str):
    path = Path(filepath)
    if not path.exists():
        print(f"Fichier introuvable : {filepath}")
        return

    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    updated_data = add_sprites_to_entries(data)

    with path.open("w", encoding="utf-8") as f:
        json.dump(updated_data, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"Mis à jour : {filepath}")


def main():
    for file in FILES:
        process_file(file)


if __name__ == "__main__":
    main()