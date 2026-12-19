import os
import json
import re
from playwright.sync_api import sync_playwright


def ask_description_mode():
    """
    Demande au démarrage comment gérer les descriptions déjà existantes.
    Retourne 'keep' ou 'overwrite'.
    """
    print("Comment gérer les descriptions déjà existantes (Desc_EN / Desc_FR) ?")
    print("  [1] keep      - Garder et ignorer les cartes qui ont déjà une description")
    print("  [2] overwrite - Écraser et remplacer par les nouvelles descriptions du wiki")

    while True:
        choice = input("Choix (1/keep ou 2/overwrite) : ").strip().lower()
        if choice in ("1", "k", "keep"):
            print("Mode sélectionné : KEEP (les descriptions existantes seront conservées).\n")
            return "keep"
        if choice in ("2", "o", "overwrite"):
            print("Mode sélectionné : OVERWRITE (les descriptions existantes seront écrasées).\n")
            return "overwrite"
        print("⚠️ Entrée invalide. Répondez par 'keep' (1) ou 'overwrite' (2).")


def has_description(card, key):
    """Vérifie si une carte possède déjà une description non vide."""
    value = card.get(key)
    return isinstance(value, str) and bool(value.strip())


def get_wiki_description(page, url, lang_label, name_en):
    """
    Récupère la première ligne de description valide sur une page Minecraft Wiki.
    """
    print(f"[{lang_label}] Tentative de récupération pour '{name_en}' -> {url}")
    try:
        response = page.goto(url, wait_until="domcontentloaded", timeout=30000)

        if response and response.status >= 400:
            print(f"  ❌ Erreur HTTP {response.status} pour {url}")
            return None

        page.wait_for_selector(".mw-parser-output", timeout=10000)
        paragraphs = page.locator(".mw-parser-output > p").all()

        for p in paragraphs:
            text = p.inner_text().strip()
            text = re.sub(r'\[\d+\]', '', text)
            text = " ".join(text.split())

            if text:
                preview = text[:80] + ("..." if len(text) > 80 else "")
                print(f"  ✅ Succès [{lang_label}] : {preview}")
                return text

        print(f"  ⚠️ Aucun paragraphe valide trouvé pour {url}")
        return None

    except Exception as e:
        print(f"  ❌ Exception lors du scraping de {url} : {e}")
        return None


def process_json_files():
    mode = ask_description_mode()

    script_dir = os.path.dirname(os.path.abspath(__file__))
    json_files = [f for f in os.listdir(script_dir) if f.endswith(".json")]

    if not json_files:
        print("Aucun fichier JSON trouvé dans le dossier du script.")
        return

    print(f"Fichier(s) JSON trouvé(s) ({len(json_files)}) : {json_files}\n")

    cache_en = {}
    cache_fr = {}
    browser = None
    playwright_ctx = None
    page = None

    def ensure_browser():
        nonlocal playwright_ctx, browser, page
        if page is None:
            playwright_ctx = sync_playwright().start()
            browser = playwright_ctx.chromium.launch(headless=True)
            context = browser.new_context(
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            )
            page = context.new_page()
        return page

    try:
        for json_filename in json_files:
            file_path = os.path.join(script_dir, json_filename)
            print("=" * 60)
            print(f"Traitement du fichier : {json_filename}")
            print("=" * 60)

            try:
                with open(file_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception as e:
                print(f"❌ Erreur lors de la lecture du fichier {json_filename} : {e}")
                continue

            cards = data.get("Cards", [])
            if not isinstance(cards, list):
                print(f"⚠️ Le champ 'Cards' n'est pas une liste dans {json_filename}. Ignoré.")
                continue

            modified = False

            for card in cards:
                name_en = card.get("Name_EN")
                if not name_en:
                    continue

                need_en = mode == "overwrite" or not has_description(card, "Desc_EN")
                need_fr = mode == "overwrite" or not has_description(card, "Desc_FR")

                if not need_en and not need_fr:
                    print(f"⏭️ Descriptions déjà présentes pour '{name_en}' (ignoré)")
                    continue

                formatted_name = name_en.strip().replace(" ", "_")
                url_en = f"https://minecraft.wiki/w/{formatted_name}"
                url_fr = f"https://fr.minecraft.wiki/w/{formatted_name}"

                # --- 1. Description Anglaise ---
                if need_en:
                    if name_en in cache_en:
                        print(f"[EN] Cache utilisé pour '{name_en}'")
                        desc_en = cache_en[name_en]
                    else:
                        desc_en = get_wiki_description(ensure_browser(), url_en, "EN", name_en)
                        if desc_en:
                            cache_en[name_en] = desc_en

                    if desc_en:
                        card["Desc_EN"] = desc_en
                        modified = True
                else:
                    print(f"[EN] Desc_EN conservée pour '{name_en}'")

                # --- 2. Description Française ---
                if need_fr:
                    if name_en in cache_fr:
                        print(f"[FR] Cache utilisé pour '{name_en}'")
                        desc_fr = cache_fr[name_en]
                    else:
                        desc_fr = get_wiki_description(ensure_browser(), url_fr, "FR", name_en)
                        if desc_fr:
                            cache_fr[name_en] = desc_fr

                    if desc_fr:
                        card["Desc_FR"] = desc_fr
                        modified = True
                else:
                    print(f"[FR] Desc_FR conservée pour '{name_en}'")

            if modified:
                with open(file_path, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                print(f"\n💾 Fichier '{json_filename}' mis à jour et sauvegardé.\n")
    finally:
        if browser is not None:
            browser.close()
        if playwright_ctx is not None:
            playwright_ctx.stop()


if __name__ == "__main__":
    process_json_files()
