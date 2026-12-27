/**
 * nav.js — Futuristic site bootstrap for JMDV / MythMega
 * Injects: page loader, particle canvas, navbar, scroll effects, reveal animations
 */
(function () {
  'use strict';

  /* ──────────────────────────────────────
     I18N — langue du navigateur, fallback anglais
     Fichiers : translation/fr.json, en.json, es.json
  ────────────────────────────────────── */
  var scriptEl = document.currentScript;
  var SCRIPT_BASE = scriptEl ? scriptEl.src : new URL('nav.js', window.location.href).href;
  var I18N_ONLY = scriptEl && scriptEl.hasAttribute('data-i18n-only');

  var I18N = {
    lang: 'en',
    dict: {},
    fallback: {},
    t: function (key) {
      var v = this.dict[key];
      if (v === undefined || v === null) v = this.fallback[key];
      return v === undefined || v === null ? null : v;
    }
  };

  function detectLang() {
    try {
      var saved = localStorage.getItem('jmdev.lang');
      if (saved === 'fr' || saved === 'en' || saved === 'es') return saved;
    } catch (e) {}
    var langs = (navigator.languages && navigator.languages.length)
      ? navigator.languages
      : [navigator.language || ''];
    for (var i = 0; i < langs.length; i++) {
      var code = String(langs[i]).toLowerCase();
      if (code.indexOf('fr') === 0) return 'fr';
      if (code.indexOf('es') === 0) return 'es';
      if (code.indexOf('en') === 0) return 'en';
    }
    return 'en';
  }

  function fetchDict(lang) {
    return fetch(new URL('translation/' + lang + '.json', SCRIPT_BASE).href, { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('i18n ' + r.status); return r.json(); })
      .catch(function () { return {}; });
  }

  function applyI18n(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach(function (el) {
      var v = I18N.t(el.getAttribute('data-i18n'));
      if (v !== null) el.textContent = v;
    });
    root.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      var v = I18N.t(el.getAttribute('data-i18n-html'));
      if (v !== null) el.innerHTML = v;
    });
    root.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      var p = el.getAttribute('data-i18n-attr').split(':');
      if (p.length !== 2) return;
      var v = I18N.t(p[1].trim());
      if (v !== null) el.setAttribute(p[0].trim(), v);
    });
    var titleKey = document.documentElement.getAttribute('data-i18n-title');
    if (titleKey) {
      var tv = I18N.t(titleKey);
      if (tv !== null) document.title = tv;
    }
    var descKey = document.documentElement.getAttribute('data-i18n-desc');
    if (descKey) {
      var dv = I18N.t(descKey);
      var meta = document.querySelector('meta[name="description"]');
      if (meta && dv !== null) meta.setAttribute('content', dv);
    }
  }

  I18N.lang = detectLang();
  var i18nReady = Promise.all([
    fetchDict(I18N.lang),
    I18N.lang === 'en' ? Promise.resolve(null) : fetchDict('en')
  ]).then(function (res) {
    I18N.dict = res[0] || {};
    I18N.fallback = res[1] || (I18N.lang === 'en' ? I18N.dict : {});
    document.documentElement.lang = I18N.lang;
    return I18N;
  });

  window.i18n = {
    t: function (key) { return I18N.t(key); }
  };

  if (I18N_ONLY) {
    i18nReady.then(function () {
      initLanguageSwitcher();
      applyI18n(document);
    });
    return;
  }

  /* ──────────────────────────────────────
     PRIDE OVERLAY (June only)
  ────────────────────────────────────── */
  var prideScript = document.createElement('script');
  prideScript.src = 'pride-overlay.js';
  prideScript.async = false;
  document.head.appendChild(prideScript);

  /* ──────────────────────────────────────
     PAGE LOADER
  ────────────────────────────────────── */
  const loader = document.createElement('div');
  loader.id = 'page-loader';
  loader.innerHTML = `
    <div class="loader-logo">JMDV</div>
    <div class="loader-bar"><div class="loader-bar-fill"></div></div>
    <div class="loader-text" data-i18n="common.loading">Chargement…</div>
  `;
  document.body.insertAdjacentElement('afterbegin', loader);

  function hideLoader() {
    loader.classList.add('hidden');
    setTimeout(() => loader.remove(), 600);
  }

  if (document.readyState === 'complete') {
    setTimeout(hideLoader, 200);
  } else {
    window.addEventListener('load', () => setTimeout(hideLoader, 200));
  }

  /* ──────────────────────────────────────
     STARFIELD CANVAS
     Ciel étoilé discret : scintillement lent et dérive douce.
  ────────────────────────────────────── */
  const canvas = document.createElement('canvas');
  canvas.id = 'particles-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.insertAdjacentElement('afterbegin', canvas);

  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STAR_COUNT = Math.min(190, Math.round((window.innerWidth * window.innerHeight) / 9000));
  let stars = [];

  function resizeCanvas() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function makeStar() {
    const depth = Math.random();
    return {
      x:     Math.random() * canvas.width,
      y:     Math.random() * canvas.height,
      r:     depth * 1.35 + 0.35,
      vy:    (depth * 0.05) + 0.008,
      base:  Math.random() * 0.45 + 0.2,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 0.0012 + 0.0004,
      tint:  Math.random() > 0.75 ? '190,215,255' : (Math.random() > 0.5 ? '235,240,255' : '225,225,255'),
    };
  }

  resizeCanvas();
  window.addEventListener('resize', () => {
    resizeCanvas();
    stars = Array.from({ length: STAR_COUNT }, makeStar);
  });
  stars = Array.from({ length: STAR_COUNT }, makeStar);

  function drawStars(time) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      s.y += s.vy;
      if (s.y > canvas.height + 2) { s.y = -2; s.x = Math.random() * canvas.width; }
      const twinkle = reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(time * s.speed + s.phase);
      const alpha = s.base * twinkle;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${s.tint},${alpha})`;
      ctx.fill();
      if (s.r > 1.1) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 3.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${s.tint},${alpha * 0.07})`;
        ctx.fill();
      }
    }
    if (!reduceMotion) requestAnimationFrame(drawStars);
  }

  requestAnimationFrame(drawStars);

  /* ──────────────────────────────────────
     NAVBAR GENERATION
  ────────────────────────────────────── */
  function active(href) {
    // Ignore external links
    if (href.startsWith('http://') || href.startsWith('https://')) {
      return '';
    }
    
    const currentPath = window.location.pathname;
    // Normalize href: remove leading ./ and ensure it ends with .html
    const normalizedHref = href.replace(/^\.\//, '');
    
    return currentPath.endsWith(normalizedHref) ? ' active-page' : '';
  }

  const navHTML = `
<nav class="navbar navbar-expand-lg navbar-dark" id="main-navbar">
  <div class="container-fluid px-3">
    <a class="navbar-brand" href="index.html">JMDV</a>
    <button class="navbar-toggler" type="button"
      data-bs-toggle="collapse" data-bs-target="#navbarNav"
      aria-controls="navbarNav" aria-expanded="false" aria-label="Navigation">
      <span class="navbar-toggler-icon"></span>
    </button>
    <select id="lang-switch" class="lang-switch" aria-label="Langue" data-i18n-attr="aria-label:common.langLabel">
      <option value="fr">FR</option>
      <option value="en">EN</option>
      <option value="es">ES</option>
    </select>
    <div class="collapse navbar-collapse" id="navbarNav">
      <ul class="navbar-nav ms-auto">

        <li class="nav-item">
          <a class="nav-link${active('index.html')}" href="index.html" data-i18n="nav.home">Accueil</a>
        </li>

        <!-- EN LIVE -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.live">En live</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="https://www.twitch.tv/mythmega" target="_blank" rel="noopener">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 16 16" style="margin-right:4px;opacity:.7"><path d="M6.354 5.5H4a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8.5a.5.5 0 0 0-1 0V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h2.354a.5.5 0 0 0 0-1z"/><path d="M7.5.5a.5.5 0 0 0 0 1h4.793L5.146 8.646a.5.5 0 1 0 .708.708L13 2.207V7a.5.5 0 0 0 1 0V1a.5.5 0 0 0-.5-.5h-6z"/></svg><span data-i18n="nav.live.twitch">Twitch</span></a></li>
            <li><a class="dropdown-item" href="https://www.youtube.com/@MythMega-VOD/live/" target="_blank" rel="noopener">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 16 16" style="margin-right:4px;opacity:.7"><path d="M6.354 5.5H4a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8.5a.5.5 0 0 0-1 0V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h2.354a.5.5 0 0 0 0-1z"/><path d="M7.5.5a.5.5 0 0 0 0 1h4.793L5.146 8.646a.5.5 0 1 0 .708.708L13 2.207V7a.5.5 0 0 0 1 0V1a.5.5 0 0 0-.5-.5h-6z"/></svg><span data-i18n="nav.live.youtube">Youtube Live</span></a></li>
            <li><a class="dropdown-item${active('twitch_integrated.html')}" href="twitch_integrated.html" data-i18n="nav.live.twitchIntegrated">Twitch (intégré)</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item${active('planning.html')}" href="planning.html" data-i18n="nav.live.planning">Planning</a></li>
            <li><a class="dropdown-item${active('config.html')}" href="config.html" data-i18n="nav.live.config">Config PC</a></li>
            <li><a class="dropdown-item${active('peak.html')}" href="peak.html" data-i18n="nav.live.peak">Peak &amp; Records</a></li>
            <li><a class="dropdown-item${active('giveaway.html')}" href="giveaway.html" data-i18n="nav.live.giveaway">Giveaway</a></li>
            <li><a class="dropdown-item" href="./pokedexLive/main.html" data-i18n="nav.live.pokedex">Pokédex Live</a></li>
          </ul>
        </li>

        <!-- MINECRAFT -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.minecraft">Minecraft</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="https://www.planetminecraft.com/member/mythmega/submissions/projects/" target="_blank" rel="noopener">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 16 16" style="margin-right:4px;opacity:.7"><path d="M6.354 5.5H4a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8.5a.5.5 0 0 0-1 0V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h2.354a.5.5 0 0 0 0-1z"/><path d="M7.5.5a.5.5 0 0 0 0 1h4.793L5.146 8.646a.5.5 0 1 0 .708.708L13 2.207V7a.5.5 0 0 0 1 0V1a.5.5 0 0 0-.5-.5h-6z"/></svg><span data-i18n="nav.minecraft.mapsPmc">Maps PMC</span></a></li>
            <li><a class="dropdown-item" href="https://www.planetminecraft.com/member/mythmega/submissions/data-packs/" target="_blank" rel="noopener">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 16 16" style="margin-right:4px;opacity:.7"><path d="M6.354 5.5H4a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8.5a.5.5 0 0 0-1 0V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h2.354a.5.5 0 0 0 0-1z"/><path d="M7.5.5a.5.5 0 0 0 0 1h4.793L5.146 8.646a.5.5 0 1 0 .708.708L13 2.207V7a.5.5 0 0 0 1 0V1a.5.5 0 0 0-.5-.5h-6z"/></svg><span data-i18n="nav.minecraft.datapacksPmc">Datapacks PMC</span></a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item${active('mc_Javadrock.html')}" href="mc_Javadrock.html" data-i18n="nav.minecraft.javadrock">Serveur Javadrock</a></li>
            <li><a class="dropdown-item${active('mc_buildit.html')}" href="mc_buildit.html" data-i18n="nav.minecraft.buildit">Serveur Build It</a></li>
            <li><a class="dropdown-item${active('mc_hyperlapse.html')}" href="mc_hyperlapse.html" data-i18n="nav.minecraft.hyperlapse">Hyperlapses</a></li>
          </ul>
        </li>

        <!-- LOGICIELS -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.software">Logiciels</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item${active('soft_MCCare.html')}" href="soft_MCCare.html" data-i18n="nav.software.mccare">Suite MinecraftCare</a></li>
            <li><a class="dropdown-item" href="./projets/bulkut/" data-i18n="nav.software.bulkut">Bulkut</a></li>
            <li><a class="dropdown-item${active('soft_AutoVodMaker.html')}" href="soft_AutoVodMaker.html" data-i18n="nav.software.autovodmaker">[DEPRECATED] AutoVODMaker</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item" href="https://github.com/MythMega/" target="_blank" rel="noopener">
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 16 16" style="margin-right:4px;opacity:.7"><path d="M6.354 5.5H4a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8.5a.5.5 0 0 0-1 0V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h2.354a.5.5 0 0 0 0-1z"/><path d="M7.5.5a.5.5 0 0 0 0 1h4.793L5.146 8.646a.5.5 0 1 0 .708.708L13 2.207V7a.5.5 0 0 0 1 0V1a.5.5 0 0 0-.5-.5h-6z"/></svg><span data-i18n="nav.software.github">Github</span></a></li>
            <li><a class="dropdown-item${active('cv.html')}" href="cv.html" data-i18n="nav.software.cv">CV</a></li>
            <li><a class="dropdown-item${active('porfolio.html')}" href="porfolio.html" data-i18n="nav.software.portfolio">Portfolio</a></li>
          </ul>
        </li>

        <!-- TOOLS -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.tools">Outils</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item${active('./projets/mclabs')}" href="./projets/mclabs/" data-i18n="nav.tools.mclabs">Minecraft Labs</a></li>
            <li><a class="dropdown-item${active('./projets/nuzloverlay/index.html')}" href="./projets/nuzloverlay/index.html" data-i18n="nav.tools.nuzlock">Overlay Pokémon Soul-link Nuzlock</a></li>
            <li><a class="dropdown-item${active('./projets/StreamDex/index.html')}" href="./projets/StreamDex/index.html" data-i18n="nav.tools.streamdexBeta">StreamDex [BETA]</a></li>
            <li><a class="dropdown-item${active('./projets/badge_overlay/index.html')}" href="./projets/badge_overlay/index.html" data-i18n="nav.tools.badgeOverlay">Overlay Pokémon Badges/Objectifs</a></li>
            <li><a class="dropdown-item${active('./projets/gamefinder/app.html')}" href="./projets/gamefinder/app.html" data-i18n="nav.tools.gamefinder">Gamefinder</a></li>
            <li><a class="dropdown-item${active('./projets/autobingo/index.html')}" href="./projets/autobingo/index.html" data-i18n="nav.tools.autobingo">Autobingo</a></li>
            <li><a class="dropdown-item${active('overlays-pokemon.html')}" href="overlays-pokemon.html" data-i18n="nav.tools.overlays">Overlays Pokémon</a></li>
          </ul>
        </li>

        <!-- MUSIQUES -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.music">Musiques</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="https://music.youtube.com/playlist?list=OLAK5uy_kR3lTx6WyYRMPXns1EZAxs1nXLKTXMJnc" target="_blank" rel="noopener">Journey No Destinations</a></li>
            <li><a class="dropdown-item" href="https://music.youtube.com/playlist?list=OLAK5uy_mvzBxia7UzxeHokmEQYUVO1kLvuUEU_uI" target="_blank" rel="noopener">Pile ou Face</a></li>
            <li><a class="dropdown-item" href="https://music.youtube.com/playlist?list=OLAK5uy_mhnqdcrLNM7KA55dX_mH23k4hffxwWm78" target="_blank" rel="noopener">Under The Wave</a></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item" href="https://open.spotify.com/intl-fr/artist/5oGXhBpWfuYZ5wQ6iRFZsp" target="_blank" rel="noopener">Spotify</a></li>
            <li><a class="dropdown-item" href="https://music.youtube.com/channel/UC1t79TP9wTVFP8ph3hOpuuQ" target="_blank" rel="noopener">Youtube Musique</a></li>
            <li><a class="dropdown-item" href="https://music.apple.com/fr/artist/mythmega/1649554649" target="_blank" rel="noopener">Apple Musique</a></li>
            <li><a class="dropdown-item${active('music_platforms.html')}" href="music_platforms.html" data-i18n="nav.music.other">Autres plateformes</a></li>
          </ul>
        </li>

        <!-- RÉSEAUX -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.social">Réseaux</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item${active('social_youtube.html')}" href="social_youtube.html">Youtube</a></li>
            <li><a class="dropdown-item${active('social_discord.html')}" href="social_discord.html">Discord</a></li>
            <li><a class="dropdown-item${active('social_bluesky.html')}" href="social_bluesky.html">Bluesky</a></li>
            <li><a class="dropdown-item${active('social_instagram.html')}" href="social_instagram.html">Instagram</a></li>
          </ul>
        </li>

        <!-- JEUX -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.games">Jeux</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item" href="./projets/minecards/">MineCards</a></li>
            <li><a class="dropdown-item" href="./pokedexLive/main.html">Streamdex</a></li>
            <li><a class="dropdown-item" href="./projets/sudomew/index.html">Sudomeow</a></li>
            <li><a class="dropdown-item" href="./projets/StreamChartsGussr/index.html">GameChartsGussr</a></li>
            <li><hr class="dropdown-divider"></li>
            <li class="dropdown-submenu">
              <a class="dropdown-item dropdown-toggle" href="#" role="button"><span data-i18n="nav.games.pokemon">Pok\u00e9mon</span></a>
              <ul class="dropdown-menu">
                <li><a class="dropdown-item" href="./projets/pokefeet/">Pokefeet</a></li>
                <li><a class="dropdown-item" href="./projets/pokedoku/">Pokedoku</a></li>
                <li><a class="dropdown-item" href="./projets/pokegg/">Pokegg</a></li>
                <li><a class="dropdown-item" href="./projets/starteralaveugle/"><span data-i18n="nav.games.starterBlind">Starter \u00e0 l'Aveugle</span></a></li>
                <li><a class="dropdown-item" href="./projets/pokiece/"><span data-i18n="nav.games.pokiece">Pok\u00e9mon Qui est-ce\u202f?</span></a></li>
              </ul>
            </li>
            <li class="dropdown-submenu">
              <a class="dropdown-item dropdown-toggle" href="#" role="button" data-i18n="nav.games.eldenRing">Elden Ring</a>
              <ul class="dropdown-menu">
                <li><a class="dropdown-item" href="./projets/ERGussr/" data-i18n="nav.games.eldenDesc">Elden Desc Guessr</a></li>
              </ul>
            </li>
          </ul>
        </li>

        <!-- BLOG / PHOTOS -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.blog">Blog / Photos</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item disabled" href="#" tabindex="-1" aria-disabled="true"
                   style="opacity:.45;cursor:default;" data-i18n="nav.blog.soon">Bientôt disponible…</a></li>
          </ul>
        </li>

        <!-- POLITIQUES -->
        <li class="nav-item dropdown">
          <a class="nav-link dropdown-toggle" href="#" role="button"
             data-bs-toggle="dropdown" aria-expanded="false" data-i18n="nav.policies">Politiques</a>
          <ul class="dropdown-menu">
            <li><a class="dropdown-item${active('politique_de_donnees.html')}" href="politique_de_donnees.html" data-i18n="nav.policies.data">Politique de Données</a></li>
            <li><a class="dropdown-item${active('politique_ia.html')}" href="politique_ia.html" data-i18n="nav.policies.ai">Politique sur l'utilisation de l'IA</a></li>
          </ul>
        </li>

      </ul>
    </div>
  </div>
</nav>`;

  function initNavbar() {
    document.body.insertAdjacentHTML('afterbegin', navHTML);
    initSubmenus();
    initLanguageSwitcher();
    initDropdownOverflow();
    applyI18n(document);

    /* ──────────────────────────────────────
       NAVBAR SCROLL EFFECT
    ────────────────────────────────────── */
    const navbar = document.getElementById('main-navbar');
    if (navbar) {
      window.addEventListener('scroll', function () {
        navbar.classList.toggle('scrolled', window.scrollY > 20);
      }, { passive: true });
    }
  }

  i18nReady.then(initNavbar);

  /* ──────────────────────────────────────
     SÉLECTEUR DE LANGUE
  ────────────────────────────────────── */
  function initLanguageSwitcher() {
    var sel = document.getElementById('lang-switch');
    if (!sel) return;
    sel.value = I18N.lang;
    sel.addEventListener('change', function () {
      var lang = sel.value;
      if (lang !== 'fr' && lang !== 'en' && lang !== 'es') return;
      try { localStorage.setItem('jmdev.lang', lang); } catch (e) {}
      window.location.reload();
    });
  }

  /* ──────────────────────────────────────
     MENUS DÉROULANTS : rester dans la page
  ────────────────────────────────────── */
  function initDropdownOverflow() {
    document.querySelectorAll('#main-navbar .nav-item.dropdown').forEach(function (item) {
      var menu = item.querySelector(':scope > .dropdown-menu');
      if (!menu) return;
      item.addEventListener('shown.bs.dropdown', function () {
        if (window.innerWidth < 992) return;
        menu.classList.remove('align-right');
        var r = menu.getBoundingClientRect();
        if (r.right > window.innerWidth - 8) menu.classList.add('align-right');
      });
    });
  }
  /* ──────────────────────────────────────
     SUBMENU TOGGLE
  ────────────────────────────────────── */
  function initSubmenus() {
    document.querySelectorAll('.dropdown-submenu').forEach(function (item) {
      var btn = item.querySelector(':scope > a');
      if (!btn) return;

      // Mobile: click toggles the submenu.
      // Direct listener so stopPropagation prevents Bootstrap from closing the parent dropdown.
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (window.innerWidth >= 992) return;
        var wasOpen = item.classList.contains('open');
        document.querySelectorAll('.dropdown-submenu.open').forEach(function (el) {
          if (el !== item) el.classList.remove('open');
        });
        item.classList.toggle('open', !wasOpen);
      });

      // Desktop: detect right-edge overflow on hover and flip submenu to the left if needed.
      item.addEventListener('mouseenter', function () {
        if (window.innerWidth < 992) return;
        var submenu = item.querySelector(':scope > .dropdown-menu');
        if (!submenu) return;
        item.classList.remove('flip-left');
        requestAnimationFrame(function () {
          var rect = submenu.getBoundingClientRect();
          if (rect.right > window.innerWidth - 8) {
            item.classList.add('flip-left');
          }
        });
      });

      item.addEventListener('mouseleave', function () {
        if (window.innerWidth < 992) return;
        item.classList.remove('flip-left');
      });
    });

    // Close submenus when the parent Jeux (or any nav) dropdown closes.
    document.querySelectorAll('.nav-item.dropdown').forEach(function (navItem) {
      navItem.addEventListener('hide.bs.dropdown', function () {
        navItem.querySelectorAll('.dropdown-submenu.open').forEach(function (sub) {
          sub.classList.remove('open');
        });
      });
    });
  }

  /* ──────────────────────────────────────
     REVEAL ON SCROLL
  ────────────────────────────────────── */
  function initReveal() {
    const els = document.querySelectorAll('.reveal');
    if (!els.length) return;
    const obs = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('visible');
          obs.unobserve(e.target);
        }
      });
    }, { threshold: 0.12 });
    els.forEach(el => obs.observe(el));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initReveal);
  } else {
    initReveal();
  }

  /* ──────────────────────────────────────
     COVERS DES PROJETS (accueil + portfolio)
     Cover floue autour du curseur au survol,
     cover très floue en fond quand la carte est pressée.
  ────────────────────────────────────── */
  var COVER_RULES = [
    ['pokedexlive/main.html', 'streamdex'],
    ['/minecards/', 'minecards'],
    ['/pokefeet/', 'pokefeet'],
    ['/bulkut/', 'bulkut'],
    ['/mclabs/', 'mclabs'],
    ['/autobingo/', 'autobingo'],
    ['/gamefinder/', 'gamefinder'],
    ['overlays-pokemon.html', 'overlays-pokemon'],
    ['/nuzloverlay/', 'soullink'],
    ['/badge_overlay/', 'badge-overlay'],
    ['/sudomew/', 'sudomeow'],
    ['/pokewheel/', 'pokewheel'],
    ['/pokegg/', 'pokegg'],
    ['/pokiece/', 'pokiece'],
    ['/starteralaveugle/', 'starteralaveugle'],
    ['/pokedoku/', 'pokedoku'],
    ['/ergussr/', 'ergussr'],
    ['/bastocos/', 'bastocos'],
    ['soft_mccare.html', 'mccaresuit'],
    ['soft_autovodmaker.html', 'autovodmaker'],
    ['c1gelr_cypo', 'spideryde'],
    ['twitch.tv/mythmega', 'lives'],
    ['porfolio.html', 'portfolio'],
    ['cogbox/achievements-manager.html', 'cogbox-achievements'],
    ['cogbox/g3stats-manager.html', 'cogbox-g3stats'],
    ['mcintosm64', 'mcinto64'],
    ['spigotplugin-servercontrol', 'servercontrol'],
    ['mc-webhook-sender', 'mc-webhook-sender']
  ];
  var COVER_FILES = {
    'streamdex': 'streamdex.webp',
    'minecards': 'minecards.webp',
    'pokefeet': 'pokefeet.webp',
    'bulkut': 'bulkut.webp',
    'mclabs': 'mclabs.webp',
    'gamefinder': 'gamefinder.webp',
    'overlays-pokemon': 'overlays-pokemon.webp',
    'portfolio': 'portfolio.webp',
    'soullink': 'soullink.webp',
    'badge-overlay': 'badge-overlay.webp',
    'pokegg': 'pokegg.webp',
    'pokedoku': 'pokedoku.webp',
    'spideryde': 'spideryde.webp'
  };
  var COVER_EXT = ['webp', 'jpg', 'jpeg', 'png', 'avif'];

  function coverSlug(card) {
    if (card.dataset.cover) return card.dataset.cover;
    var href = (card.getAttribute('href') || '').toLowerCase();
    for (var i = 0; i < COVER_RULES.length; i++) {
      if (href.indexOf(COVER_RULES[i][0]) !== -1) return COVER_RULES[i][1];
    }
    return null;
  }

  function applyCover(card, file) {
    card.style.setProperty('--cover', 'url("assets/covers/' + file + '")');
    card.classList.add('has-cover');
  }

  function findCover(card, slug, index) {
    if (card.classList.contains('has-cover') || index >= COVER_EXT.length) return;
    var file = slug + '.' + COVER_EXT[index];
    var img = new Image();
    img.onload = function () { applyCover(card, file); };
    img.onerror = function () { findCover(card, slug, index + 1); };
    img.src = 'assets/covers/' + file;
  }

  function initProjectCards() {
    var cards = document.querySelectorAll('.project-card');
    if (!cards.length) return;
    cards.forEach(function (card) {
      var slug = coverSlug(card);
      if (slug) {
        card.setAttribute('data-cover', slug);
        if (COVER_FILES[slug]) {
          applyCover(card, COVER_FILES[slug]);
        } else {
          var loadCover = function () { findCover(card, slug, 0); };
          ['pointerenter', 'focus', 'pointerdown', 'touchstart'].forEach(function (evt) {
            card.addEventListener(evt, loadCover, { once: true });
          });
        }
      }
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
      card.addEventListener('pointerdown', function () {
        card.classList.add('is-pressed');
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (evt) {
        card.addEventListener(evt, function () { card.classList.remove('is-pressed'); });
      });
    });
    window.addEventListener('pointerup', function () {
      document.querySelectorAll('.project-card.is-pressed').forEach(function (card) {
        card.classList.remove('is-pressed');
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initProjectCards);
  } else {
    initProjectCards();
  }

})();
