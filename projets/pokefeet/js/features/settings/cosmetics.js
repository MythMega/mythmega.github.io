// cosmetics.js - Gestion des cosmétiques (backgrounds, boutons personnalisés)
const Cosmetics = (function () {
    const COOKIE_BG = 'pk_cosmetic_bg';
    const COOKIE_BTN = 'pk_cosmetic_btn';

    let cosmeticsData = [];
    let unlockedIds = new Set();

    // --- Cookie helpers ---
    function setCookie(name, value, days) {
        var d = new Date();
        d.setTime(d.getTime() + (days || 365) * 24 * 60 * 60 * 1000);
        document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
    }

    function getCookie(name) {
        var v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
        return v ? decodeURIComponent(v.pop()) : null;
    }

  // data-files.js n'est pas chargé par toutes les pages (data_management.html
  // par exemple) : sans catalogue il n'y a aucun cosmétique à appliquer.
  function dataFilesAvailable() {
    return typeof DataFiles !== 'undefined';
  }

  // --- Load cosmetics data ---
  // data-files.js n'est pas chargé par toutes les pages (data_management.html
  // par exemple). Sans lui il n'y a aucun cosmétique à appliquer : on garde le
  // thème de base du CSS et on n'essaie pas d'appeler DataFiles, ce qui
  // produisait une erreur console sur ces pages.
  function dataFilesAvailable() {
    return typeof DataFiles !== 'undefined';
  }

  async function loadCosmeticsData() {
    if (!dataFilesAvailable()) {
      cosmeticsData = [];
      return;
    }
    try {
      cosmeticsData = await DataFiles.load('cosmetics');
      console.log('[Cosmetics] Loaded', cosmeticsData.length, 'cosmetics');
    } catch (e) {
      console.error('[Cosmetics] Error loading cosmetics:', e);
      cosmeticsData = [];
    }
  }

    // --- Load unlocked cosmetics from completed challenges ---
    async function loadUnlockedCosmetics() {
        unlockedIds = new Set();
        try {
            if (typeof ChallengeStorage === 'undefined' || !ChallengeStorage.getAllCompletions) {
                return;
            }
            if (!dataFilesAvailable()) return;
            var completions = await ChallengeStorage.getAllCompletions();
            var allChallenges = await DataFiles.load('challenges');

            for (var challengeId in completions) {
                var challenge = allChallenges.find(function (c) { return c.ID == challengeId; });
                if (challenge && challenge.Rewards) {
                    for (var r = 0; r < challenge.Rewards.length; r++) {
                        var reward = challenge.Rewards[r];
                        if (reward.TypeReward === 'Cosmetic') {
                            unlockedIds.add(Number(reward.Value));
                        }
                    }
                }
            }
        } catch (e) {
            console.error('[Cosmetics] Error loading unlocked:', e);
        }
    }

    // --- Check if a cosmetic is unlocked ---
    function isUnlocked(cosmetic) {
        // Acheté à la Poké-Boutique : débloqué même si le catalogue le marque verrouillé
        if (typeof PokefeetWallet !== 'undefined' && PokefeetWallet.isPurchased(cosmetic.ID)) return true;
        if (!cosmetic.RequiresUnlock) return true;
        return unlockedIds.has(cosmetic.ID);
    }

    // --- Achetable à la Poké-Boutique et pas encore possédé ---
    function isBuyable(cosmetic) {
        if (typeof PokefeetWallet === 'undefined' || !PokefeetWallet.isPurchasable) return false;
        return PokefeetWallet.isPurchasable(cosmetic) && !isUnlocked(cosmetic);
    }

    // --- Get selected cosmetics ---
    // Valeur brute du cookie : vide et `null` veulent dire « aucun cosmétique ».
    function rawChoice(name) {
        var val = getCookie(name);
        return (!val || val === 'null') ? null : val;
    }

    function findValue(type, value) {
        for (var i = 0; i < cosmeticsData.length; i++) {
            var c = cosmeticsData[i];
            if (c.Type === type && c.Value === value) return c;
        }
        return null;
    }

    function getSelectedBg() {
        var val = rawChoice(COOKIE_BG);
        return (!val || val === 'default') ? null : val;
    }

    function getSelectedBtn() {
        var val = rawChoice(COOKIE_BTN);
        return (!val || val === 'default') ? null : val;
    }

    // --- Apply the selected button theme to one element ---
    function applyButtonTheme(button, btnVal) {
        for (var l = 0; l < cosmeticsData.length; l++) {
            var c = cosmeticsData[l];
            if (c.Type === 'Background-Buttons') {
                button.classList.remove(c.Value);
            }
        }
        // Marqueur de lisibilité : le CSS force alors un texte blanc avec un
        // contour noir, quel que soit le thème et donc le fond du bouton.
        button.classList.remove('has-button-theme');
        if (!btnVal) return;
        for (var m = 0; m < cosmeticsData.length; m++) {
            var selected = cosmeticsData[m];
            if (selected.Type === 'Background-Buttons' && selected.Value === btnVal) {
                button.classList.add(selected.Value);
                button.classList.add('has-button-theme');
                break;
            }
        }
    }

    function applyButtonThemes() {
        var buttons = document.querySelectorAll('[data-tag="customizables-button"]');
        var btnVal = getSelectedBtn();
        for (var i = 0; i < buttons.length; i++) {
            applyButtonTheme(buttons[i], btnVal);
        }
    }

    // Les listes de challenges sont rendues après le chargement des cosmétiques :
    // on applique le thème aux boutons ajoutés dynamiquement.
    var buttonObserver = null;
    var observerScheduled = false;
    function watchDynamicButtons() {
        if (buttonObserver || typeof MutationObserver === 'undefined') return;
        buttonObserver = new MutationObserver(function (mutations) {
            if (!getSelectedBtn()) return;
            var found = false;
            for (var i = 0; i < mutations.length && !found; i++) {
                var added = mutations[i].addedNodes;
                for (var j = 0; j < added.length; j++) {
                    var node = added[j];
                    if (node.nodeType !== 1) continue;
                    if ((node.matches && node.matches('[data-tag="customizables-button"]')) ||
                        (node.querySelector && node.querySelector('[data-tag="customizables-button"]'))) {
                        found = true;
                        break;
                    }
                }
            }
            if (!found || observerScheduled) return;
            observerScheduled = true;
            requestAnimationFrame(function () {
                observerScheduled = false;
                applyButtonThemes();
            });
        });
        buttonObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    // --- Apply cosmetics to the page ---
    function applyCosmetics() {
        var body = document.body;
        var bgVal = rawChoice(COOKIE_BG);
        var btnVal = rawChoice(COOKIE_BTN);

        // Retire les classes du catalogue et celle que `theme-boot.js` a posée
        // avant le chargement : un cosmétique retiré du catalogue laissait sinon
        // sa classe sur <body> pour toujours.
        for (var i = 0; i < cosmeticsData.length; i++) {
            var c = cosmeticsData[i];
            if (c.Type === 'Background') body.classList.remove(c.Value);
        }
        if (bgVal) body.classList.remove(bgVal);

        // Un choix qui n'existe plus dans le catalogue est oublié (cookie remis
        // à `null`) au lieu de rester un thème fantôme.
        var bg = findValue('Background', bgVal);
        if (bg) body.classList.add(bg.Value);
        else if (bgVal) setCookie(COOKIE_BG, 'null');

        if (btnVal && !findValue('Background-Buttons', btnVal)) setCookie(COOKIE_BTN, 'null');

        applyButtonThemes();
    }

  // --- Select a cosmetic (called from UI) ---
  function selectCosmetic(type, value) {
    var cookieName = type === 'Background' ? COOKIE_BG : COOKIE_BTN;
    if (!value || value === 'default') {
      setCookie(cookieName, 'null');
    } else {
      setCookie(cookieName, value);
    }
    applyCosmetics();
    // Re-render UI if available
    if (typeof window.renderCosmetics === 'function') {
      window.renderCosmetics();
    }
  }

    // --- Main load function ---
    async function load() {
        // Page sans data-files.js : on sort avant `applyCosmetics`, qui avec un
        // catalogue vide prendrait le thème choisi pour une entrée disparue et
        // effacerait le cookie. Le thème de base du CSS reste inchangé.
        if (!dataFilesAvailable()) return;
        await loadCosmeticsData();
        await loadUnlockedCosmetics();
        applyCosmetics();
        watchDynamicButtons();
    }

    // --- Get all cosmetics ---
    function getAll() {
        return cosmeticsData;
    }

    return {
        load: load,
        apply: applyCosmetics,
        select: selectCosmetic,
        getAll: getAll,
        isUnlocked: isUnlocked,
        isBuyable: isBuyable,
        getSelectedBg: getSelectedBg,
        getSelectedBtn: getSelectedBtn,
    };
})();