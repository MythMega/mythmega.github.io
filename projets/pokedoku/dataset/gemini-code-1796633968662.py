import json
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

DATA_PATH = Path("data.json")
BACKUP_PATH = Path("data.json.d")
REGIONS = ["galar", "hisui", "paldea", "alola"]
BASE_URL = "https://tyradex.app/api/v1/pokemon"
REQUEST_DELAY_SEC = 0.8


def build_entry_key(
    pokedex_id: int | str | None,
    fr_name: str | None,
    region: str | None,
    is_regional_form: bool,
) -> tuple:
    normalized_name = (fr_name or "").strip().lower()
    normalized_region = (region or "").strip().lower()
    return (pokedex_id, normalized_name, normalized_region, bool(is_regional_form))


def fetch_regional_form(pokemon_fr_name: str, region: str) -> dict | None:
    slug = quote(pokemon_fr_name.strip().lower())
    url = f"{BASE_URL}/{slug}/{region}"
    req = Request(url, headers={"User-Agent": "Mozilla/5.0"})

    try:
        with urlopen(req, timeout=15) as resp:
            if resp.status != 200:
                return None
            payload = json.loads(resp.read().decode("utf-8"))
            if not isinstance(payload, dict) or "pokedex_id" not in payload:
                return None
            return payload
    except HTTPError as exc:
        if exc.code == 404:
            return None
        print(f"[WARN] HTTP {exc.code} pour {pokemon_fr_name} ({region})")
        return None
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] Erreur réseau/JSON pour {pokemon_fr_name} ({region}): {exc}")
        return None


def extract_names(items: list | None) -> list[str]:
    if not isinstance(items, list):
        return []
    result = []
    for item in items:
        if isinstance(item, dict) and item.get("name"):
            result.append(item["name"])
        elif isinstance(item, str):
            result.append(item)
    return result


def normalize_form(api_data: dict, region: str, base_entry: dict) -> dict:
    evolution = api_data.get("evolution")
    has_evolution = False
    is_evolved = False

    if isinstance(evolution, dict):
        next_evols = evolution.get("next")
        pre_evols = evolution.get("pre")
        has_evolution = bool(next_evols)
        is_evolved = bool(pre_evols)
    else:
        has_evolution = bool(base_entry.get("has_evolution", False))
        is_evolved = bool(base_entry.get("is_evolved", False))

    stats_raw = api_data.get("stats") or {}
    stats = {
        "hp": stats_raw.get("hp"),
        "atk": stats_raw.get("atk"),
        "def": stats_raw.get("def"),
        "spe_atk": stats_raw.get("spe_atk"),
        "spe_def": stats_raw.get("spe_def"),
        "vit": stats_raw.get("vit"),
    }

    sprites_raw = api_data.get("sprites") or {}
    gmax_raw = sprites_raw.get("gmax")
    sprites = {
        "regular": sprites_raw.get("regular"),
        "shiny": sprites_raw.get("shiny"),
        "gmax": (
            {
                "regular": gmax_raw.get("regular"),
                "shiny": gmax_raw.get("shiny"),
            }
            if isinstance(gmax_raw, dict)
            else None
        ),
    }

    name_raw = api_data.get("name") or {}
    base_name = base_entry.get("name") or {}

    return {
        "pokedex_id": api_data.get("pokedex_id", base_entry.get("pokedex_id")),
        "generation": api_data.get("generation", base_entry.get("generation")),
        "region": region,
        "is_regional_form": True,
        "name": {
            "fr": name_raw.get("fr") or base_name.get("fr"),
            "en": name_raw.get("en") or base_name.get("en"),
            "jp": name_raw.get("jp") or base_name.get("jp"),
        },
        "category": api_data.get("category", base_entry.get("category")),
        "catch_rate": api_data.get("catch_rate", base_entry.get("catch_rate")),
        "types": extract_names(api_data.get("types")),
        "height": api_data.get("height", base_entry.get("height")),
        "weight": api_data.get("weight", base_entry.get("weight")),
        "has_evolution": has_evolution,
        "is_evolved": is_evolved,
        "stats": stats,
        "talents": extract_names(api_data.get("talents")),
        "egg_groups": api_data.get("egg_groups") or [],
        "sprites": sprites,
    }


def main() -> None:
    if not DATA_PATH.exists():
        raise FileNotFoundError(f"Fichier introuvable : {DATA_PATH}")

    original_data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    if not isinstance(original_data, list):
        raise ValueError("data.json doit contenir une liste JSON à la racine.")

    enriched_data = []
    for entry in original_data:
        base_item = dict(entry)
        base_item["is_regional_form"] = bool(base_item.get("is_regional_form", False))
        enriched_data.append(base_item)

    seen_keys = {
        build_entry_key(
            entry.get("pokedex_id"),
            (entry.get("name") or {}).get("fr"),
            entry.get("region"),
            bool(entry.get("is_regional_form", False)),
        )
        for entry in enriched_data
    }

    added_count = 0
    skipped_count = 0

    for entry in original_data:
        # On ignore les entrées qui sont déjà des formes régionales pour ne pas multiplier les appels
        if bool(entry.get("is_regional_form", False)):
            continue

        fr_name = (entry.get("name") or {}).get("fr")
        pokedex_id = entry.get("pokedex_id")
        if not fr_name:
            continue

        for region in REGIONS:
            pre_key = build_entry_key(pokedex_id, fr_name, region, True)
            if pre_key in seen_keys:
                skipped_count += 1
                print(f"[SKIP] {fr_name} ({region}) existe déjà")
                continue

            api_form = fetch_regional_form(fr_name, region)
            if api_form:
                formatted = normalize_form(api_form, region, entry)
                post_key = build_entry_key(
                    formatted.get("pokedex_id"),
                    (formatted.get("name") or {}).get("fr"),
                    region,
                    True,
                )
                if post_key in seen_keys:
                    skipped_count += 1
                    print(f"[SKIP] {fr_name} ({region}) déjà présent après normalisation")
                else:
                    seen_keys.add(post_key)
                    enriched_data.append(formatted)
                    added_count += 1
                    print(f"[AJOUT] {fr_name} ({region})")

            time.sleep(REQUEST_DELAY_SEC)

    if BACKUP_PATH.exists():
        BACKUP_PATH.unlink()
    DATA_PATH.rename(BACKUP_PATH)

    DATA_PATH.write_text(
        json.dumps(enriched_data, ensure_ascii=False, indent=4),
        encoding="utf-8",
    )
    print(
        f"Terminé. {added_count} forme(s) ajoutée(s), "
        f"{skipped_count} ignorée(s). Ancien fichier : {BACKUP_PATH}"
    )


if __name__ == "__main__":
    main()