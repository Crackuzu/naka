/* Lecteur Naka – lit le flux passé dans l'adresse : player.html#u=<lien>&r=<referer>&t=<titre>
   (ou player.html#https://…/video.m3u8). Sans lien : écran pour en coller un. */
(() => {
  'use strict';

  const HlsC = window.Hls;
  const HIDE_MS = 2600;
  const HAS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
  const HAS_DNR = HAS_EXT && chrome.declarativeNetRequest && chrome.declarativeNetRequest.updateSessionRules;
  const IS_FIREFOX = HAS_EXT && typeof browser !== 'undefined' && !!(browser.runtime && browser.runtime.getBrowserInfo);

  /* ───────────── Stockage ───────────── */
  const LS = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v == null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
  };

  /* ───────────── Icônes ───────────── */
  const I = {
    play: '<polygon points="6.5 3.92 19.08 12 6.5 20.08" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>',
    pause: '<rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
    back: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    fwd: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    vol2: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    vol1: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    volx: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
    max: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    min: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
    set: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    pip: '<path d="M21 9V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4"/><rect x="12" y="13" width="10" height="7" rx="2"/>',
    cc: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/>',
    chev: '<path d="m9 18 6-6-6-6"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    spin: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  };
  const svg = (n, s = 20, extra = '') =>
    `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra} aria-hidden="true">${I[n]}</svg>`;

  /* ───────────── Utilitaires ───────────── */
  const fmt = (s) => {
    if (!s || !isFinite(s)) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const x = Math.floor(s % 60);
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];
  const FITS = [
    ['contain', 'Ajustée (barres noires)'],
    ['cover', 'Remplie (recadrée)'],
    ['fill', 'Étirée'],
  ];
  const isHls = (url) => /m3u8/i.test(url) || !/\.(mp4|m4v|mov|webm|mkv)(\?|#|$)/i.test(url);

  function toast(t) {
    document.querySelectorAll('.nkm-toast').forEach((x) => x.remove());
    const d = document.createElement('div');
    d.className = 'nkm-toast';
    d.textContent = t;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1800);
  }

  /* ───────────── Lien : texte collé / adresse ───────────── */
  // accepte « https://…/x.m3u8 », « …mp4 » et la forme « lien|Referer=https://site »
  function parseLink(text) {
    if (!text) return null;
    const tok = String(text)
      .trim()
      .split(/\s+/)
      .find((t) => /^https?:\/\//i.test(t));
    if (!tok) return null;
    const [raw, hdr] = tok.replace(/^["'<(]+|[>"')]+$/g, '').split('|');
    let url;
    try {
      url = new URL(raw).href;
    } catch {
      return null;
    }
    let referer = '';
    if (hdr) {
      const p = new URLSearchParams(hdr);
      referer = p.get('Referer') || p.get('referer') || '';
    }
    return { url, referer, title: '' };
  }
  function fromHash() {
    const h = location.hash.slice(1);
    if (!h) return null;
    if (/(^|&)u=/.test(h)) {
      const p = new URLSearchParams(h);
      const url = p.get('u');
      if (!url || !/^https?:/i.test(url)) return null;
      return { url, referer: p.get('r') || '', title: p.get('t') || '' };
    }
    let d = h;
    try {
      d = decodeURIComponent(h);
    } catch {}
    return parseLink(d);
  }
  function hashOf(link) {
    const p = new URLSearchParams();
    p.set('u', link.url);
    if (link.referer) p.set('r', link.referer);
    if (link.title) p.set('t', link.title);
    return '#' + p.toString();
  }
  // Lien de partage : adresse du lecteur en ligne (réglée dans le menu de l'extension), sinon cette page
  const DEFAULT_WEB = 'https://crackuzu.github.io/naka/'; // lecteur en ligne par défaut
  let webBase = DEFAULT_WEB;
  if (HAS_EXT && chrome.storage) {
    chrome.storage.local.get('webBase').then(
      (r) => (webBase = r && r.webBase != null ? r.webBase : DEFAULT_WEB),
      () => {}
    );
  }
  function shareUrl(link) {
    const base = HAS_EXT && webBase ? webBase.replace(/#.*$/, '') : location.origin + location.pathname;
    return base + hashOf(link);
  }
  function go(link) {
    const h = hashOf(link);
    if (location.hash === h) route();
    else location.hash = h;
  }
  function titleOf(link) {
    if (link.title) return link.title;
    try {
      const u = new URL(link.url);
      const segs = u.pathname.split('/').filter(Boolean).map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      });
      let name = (segs.pop() || '').replace(/\.(m3u8|mp4|m4v|mov|webm|mkv)$/i, '');
      if (!name || /^(index|master|playlist|manifest|chunklist|prog_index|mono|video|stream)([_-]\w+)?$/i.test(name)) name = segs.pop() || name;
      name = (name || '').replace(/[._]+/g, ' ').trim();
      return name ? name + ' · ' + u.hostname : u.hostname;
    } catch {
      return 'Lecteur Naka';
    }
  }

  /* ───────────── En-têtes Referer / Origin envoyés pour ce flux (règle propre à cet onglet) ───────────── */
  let tabId = null;
  async function setReferer(ref) {
    if (IS_FIREFOX) {
      // Firefox / Zen : c'est le script d'arrière-plan qui réécrit les en-têtes de cet onglet
      try {
        await chrome.runtime.sendMessage({ type: 'setReferer', referer: ref && /^https?:/i.test(ref) ? ref : '' });
      } catch (e) {
        console.warn('[naka] referer', e);
      }
      return;
    }
    if (!HAS_DNR) return;
    try {
      if (tabId == null) {
        const t = await chrome.tabs.getCurrent();
        tabId = t ? t.id : -1;
      }
      if (tabId < 0) return;
      const rules = [];
      if (ref && /^https?:/i.test(ref)) {
        const headers = [{ header: 'referer', operation: 'set', value: ref }];
        try {
          headers.push({ header: 'origin', operation: 'set', value: new URL(ref).origin });
        } catch {}
        rules.push({
          id: tabId,
          priority: 1,
          action: { type: 'modifyHeaders', requestHeaders: headers },
          condition: { tabIds: [tabId], resourceTypes: ['xmlhttprequest', 'media', 'other'] },
        });
      }
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId], addRules: rules });
    } catch (e) {
      console.warn('[naka] referer', e);
    }
  }

  /* ───────────── Reprise de lecture ───────────── */
  const posKey = (url) => url.replace(/[?#].*$/, '');
  const posGet = (url) => (LS.get('nkm:pos', {}) || {})[posKey(url)] || 0;
  function posSet(url, t) {
    const m = LS.get('nkm:pos', {}) || {};
    const k = posKey(url);
    if (t > 0) m[k] = Math.round(t);
    else delete m[k];
    const keys = Object.keys(m);
    if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((x) => delete m[x]);
    LS.set('nkm:pos', m);
  }

  /* ───────────── Construction ───────────── */
  const root = document.createElement('div');
  root.className = 'nkm-root is-home';
  root.tabIndex = -1;
  const pipOk = !!document.pictureInPictureEnabled;
  root.innerHTML = `
    <video playsinline></video>
    <div class="nk-gesture"></div>
    <div class="nk-buffering" hidden>${svg('spin', 56, 'class="nk-buffering-icon"')}</div>
    <div class="nkm-err" hidden><div class="nkm-err-box"><div class="nkm-err-title">Lecture impossible</div><div class="nkm-err-msg"></div>
      <div class="nkm-err-btns"><button class="nkm-pill is-accent" data-a="grant" hidden>Autoriser l'accès aux sites</button><button class="nkm-pill is-accent" data-a="retry">Réessayer</button><button class="nkm-pill" data-a="close">Autre lien</button></div></div></div>
    <div class="nk-controls">
      <div class="nk-top">
        <div class="nk-title-area">
          <span class="nk-title"></span>
          <span class="nk-ep-badge" data-q hidden></span>
        </div>
        <div class="nk-top-right">
          <button class="nk-btn" data-a="copy" aria-label="Copier le lien du lecteur" title="Copier le lien du lecteur (flux intégré)">${svg('link', 18)}</button>
          <button class="nk-btn" data-a="close" aria-label="Fermer" title="Fermer / autre lien">${svg('x', 20)}</button>
        </div>
      </div>
      <div class="nk-bottom">
        <div class="nk-seek" data-seek>
          <div class="nk-seek-track"><div class="nk-seek-buffer"></div><div class="nk-seek-fill"></div></div>
          <div class="nk-seek-thumb"></div>
          <div class="nk-seek-preview"><span class="nk-seek-value">0:00</span></div>
        </div>
        <div class="nk-bar">
          <div class="nk-bar-left">
            <button class="nk-btn nk-btn-play" data-a="play" aria-label="Lecture">${svg('play', 22)}</button>
            <button class="nk-btn nk-btn-seekb" data-a="back" aria-label="Reculer de 10 s" title="−10 s">${svg('back', 19)}</button>
            <button class="nk-btn nk-btn-seekb" data-a="fwd" aria-label="Avancer de 10 s" title="+10 s">${svg('fwd', 19)}</button>
            <div class="nk-vol">
              <button class="nk-btn" data-a="mute" aria-label="Son">${svg('vol2', 19)}</button>
              <div class="nk-vol-slider-wrap"><div class="nk-vol-slider" data-vol><div class="nk-vol-track"><div class="nk-vol-fill"></div></div><div class="nk-vol-thumb"></div></div></div>
            </div>
            <span class="nk-time"><span class="nk-cur">0:00</span><span class="nk-time-sep">/</span><span class="nk-dur">0:00</span></span>
            <button class="nk-live" data-a="golive" title="Revenir au direct">EN DIRECT</button>
          </div>
          <div class="nk-bar-right">
            <div class="nk-dropdown-anchor" data-ccwrap hidden>
              <button class="nk-btn" data-a="cc" aria-label="Sous-titres">${svg('cc', 19)}<span class="nk-indicator" hidden></span></button>
              <div class="nk-dropdown nk-dropdown-up" data-ccmenu hidden></div>
            </div>
            <div class="nk-dropdown-anchor">
              <button class="nk-btn" data-a="settings" aria-label="Réglages">${svg('set', 19)}</button>
              <div class="nk-dropdown nk-dropdown-up nk-settings-panel" data-setmenu hidden></div>
            </div>
            ${pipOk ? `<button class="nk-btn" data-a="pip" aria-label="Image dans l'image" title="Image dans l'image">${svg('pip', 19)}</button>` : ''}
            <button class="nk-btn" data-a="fs" aria-label="Plein écran" title="Plein écran (F)">${svg('max', 19)}</button>
          </div>
        </div>
      </div>
    </div>
    <form class="nkm-home" data-home>
      <div class="nkm-home-box">
        <div class="nkm-home-head">
          <span class="nkm-home-logo">${svg('play', 18)}</span>
          <div><div class="nkm-home-title">Lecteur Naka</div><div class="nkm-home-sub">Colle un lien .m3u8 ou .mp4 — ou fais Ctrl+V n'importe où sur cette page.</div></div>
        </div>
        <div class="nkm-field"><label for="nkm-u">Lien du flux</label><input id="nkm-u" name="u" type="url" placeholder="https://…/master.m3u8" autocomplete="off" spellcheck="false" required></div>
        <div class="nkm-field"><label for="nkm-r">Referer (facultatif)</label><input id="nkm-r" name="r" type="url" placeholder="https://site-de-la-video.com/" autocomplete="off" spellcheck="false"></div>
        <div class="nkm-home-foot"><span class="nkm-hint">Astuce : l'icône Naka de la barre d'outils liste les flux détectés sur chaque page.</span><button class="nkm-pill is-accent" type="submit">Lire</button></div>
      </div>
    </form>`;
  document.body.appendChild(root);
  if (!HAS_EXT) root.querySelector('.nkm-hint').textContent = "Certains sites bloquent la lecture hors de chez eux : ces flux ne marchent qu'avec l'extension Naka.";

  const q = (s) => root.querySelector(s);
  const v = q('video');
  const P = { hls: null, link: null, live: false, menu: null, spView: 'main', hideT: 0, clickT: 0, drag: null, qSel: -1, resumed: false };

  {
    const vol = parseFloat(LS.get('nkm:vol', 1));
    if (isFinite(vol)) v.volume = clamp(vol, 0, 1);
    v.muted = !!LS.get('nkm:muted', false);
  }

  /* ───────────── Chargement ───────────── */
  function destroyHls() {
    if (P.hls) {
      try {
        P.hls.destroy();
      } catch {}
      P.hls = null;
    }
  }
  function stop() {
    savePos();
    destroyHls();
    closeMenu();
    try {
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch {}
  }

  /* Sans l'extension (page en ligne), les flux HLS s'ouvrent dans le lecteur intégré de m3u8player.online,
     qui sait lire les flux que le navigateur bloque depuis un autre site. */
  const EMBED = 'https://www.m3u8player.online/embed/m3u8?url=';
  function showEmbed(link) {
    stop();
    P.link = link;
    root.style.display = 'none';
    let f = document.getElementById('nkm-embed');
    if (!f) {
      f = document.createElement('iframe');
      f.id = 'nkm-embed';
      f.allow = 'autoplay; fullscreen; picture-in-picture';
      f.allowFullscreen = true;
      f.referrerPolicy = 'no-referrer';
      f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#000';
      document.body.appendChild(f);
    }
    f.src = EMBED + encodeURIComponent(link.url);
    document.title = titleOf(link) + ' – Lecteur Naka';
  }
  function hideEmbed() {
    const f = document.getElementById('nkm-embed');
    if (f) f.remove();
    root.style.display = '';
  }

  async function load(link) {
    hideEmbed();
    stop();
    P.link = link;
    P.live = false;
    P.qSel = -1;
    P.resumed = false;
    const src = link.url;
    root.classList.remove('is-home');
    q('.nkm-err').hidden = true;
    const title = titleOf(link);
    q('.nk-title').textContent = title;
    document.title = title + ' – Lecteur Naka';
    if (!(await hasAccess())) {
      if (P.link !== link) return;
      showError("L'extension n'a pas encore le droit d'accéder aux sites : sans ça, le flux ne peut pas être chargé.", true);
      return;
    }
    await setReferer(link.referer);
    if (P.link !== link) return;

    if (isHls(link.url) && HlsC && HlsC.isSupported()) {
      const hls = new HlsC({
        enableWorker: false, // les pages d'extension interdisent les workers blob:
        backBufferLength: 90,
        maxBufferLength: 60,
        renderTextTracksNatively: true,
      });
      P.hls = hls;
      let netRetry = 0;
      let mediaRetry = 0;
      const E = HlsC.Events;
      hls.on(E.MANIFEST_PARSED, () => {
        sync();
        play();
      });
      hls.on(E.LEVEL_LOADED, (_, d) => {
        const live = !!(d && d.details && d.details.live);
        if (live !== P.live) {
          P.live = live;
          sync();
        }
      });
      [E.LEVEL_SWITCHED, E.AUDIO_TRACKS_UPDATED, E.AUDIO_TRACK_SWITCHED, E.SUBTITLE_TRACKS_UPDATED, E.SUBTITLE_TRACK_SWITCH].forEach((ev) => ev && hls.on(ev, () => sync()));
      hls.on(E.FRAG_LOADED, () => (netRetry = 0));
      hls.on(E.ERROR, (_, d) => {
        if (!d.fatal) return;
        if (d.type === HlsC.ErrorTypes.NETWORK_ERROR && netRetry < 3 && d.details !== 'manifestLoadError') {
          netRetry++;
          setTimeout(() => P.hls === hls && hls.startLoad(), 800 * netRetry);
        } else if (d.type === HlsC.ErrorTypes.MEDIA_ERROR && mediaRetry < 2) {
          mediaRetry++;
          if (mediaRetry === 2) hls.swapAudioCodec();
          hls.recoverMediaError();
        } else {
          const code = d.response && d.response.code;
          let msg = (d.details || 'Erreur') + (code ? ' (HTTP ' + code + ')' : '');
          if (code === 403 || code === 401) msg += ' — accès refusé : le lien a sans doute expiré (rouvre la page de la vidéo puis le menu Naka), ou il faut un Referer.';
          else if (code === 404) msg += ' — le flux n\'existe plus à cette adresse.';
          else if (!code && !HAS_EXT) msg += " — le serveur de la vidéo refuse d'être lu depuis un autre site. Ouvre ce lien avec l'extension Naka installée.";
          else if (d.details === 'manifestLoadError') msg += ' — serveur injoignable ou lien expiré.';
          showError(msg);
          destroyHls();
        }
      });
      hls.loadSource(src);
      hls.attachMedia(v);
    } else {
      v.src = src; // MP4 / WebM direct, ou HLS natif (Safari)
      play();
    }
    sync();
    poke();
  }

  function showHome() {
    stop();
    P.link = null;
    root.classList.add('is-home');
    q('.nkm-err').hidden = true;
    document.title = 'Lecteur Naka';
    setReferer('');
    setTimeout(() => q('#nkm-u').focus(), 0);
  }
  function route() {
    const link = fromHash();
    if (link && !HAS_EXT && isHls(link.url)) showEmbed(link); // page en ligne sans extension
    else if (link) load(link);
    else {
      hideEmbed();
      showHome();
    }
  }

  const ALL = { origins: ['<all_urls>'] };
  async function hasAccess() {
    if (!HAS_EXT || !chrome.permissions) return true;
    try {
      return await chrome.permissions.contains(ALL);
    } catch {
      return true;
    }
  }
  function showError(msg, needGrant) {
    q('[data-a=grant]').hidden = !needGrant;
    q('[data-a=retry]').hidden = !!needGrant;
    q('.nkm-err-msg').textContent = msg;
    q('.nkm-err').hidden = false;
    q('.nk-buffering').hidden = true;
    poke();
  }
  function play() {
    const pr = v.play();
    if (pr && pr.catch)
      pr.catch((e) => {
        if (e && e.name === 'NotAllowedError' && !v.muted) {
          // lecture automatique refusée avec le son : on réessaie en muet
          v.muted = true;
          v.play().then(() => toast('Lecture en muet (clique sur le haut-parleur)'), () => sync());
        } else sync();
      });
  }
  function savePos() {
    if (!P.link || P.live) return;
    if (!(v.duration > 60) || !isFinite(v.duration)) return;
    posSet(P.link.url, v.currentTime > 10 && v.currentTime < v.duration - 20 ? v.currentTime : 0);
  }

  /* ───────────── Affichage / masquage des commandes ───────────── */
  function poke() {
    clearTimeout(P.hideT);
    root.classList.remove('nkm-hide');
    if (v.paused || P.menu) return;
    P.hideT = setTimeout(() => {
      if (!v.paused && !P.menu) root.classList.add('nkm-hide');
    }, HIDE_MS);
  }

  /* ───────────── Synchronisation ───────────── */
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const levelName = (l) => (l.height ? l.height + 'p' : l.bitrate ? Math.round(l.bitrate / 1000) + ' kb/s' : '?');

  function sync() {
    const d = v.duration;
    const live = P.live || d === Infinity;
    q('.nk-controls').classList.toggle('nks-islive', live);
    q('[data-a=play]').innerHTML = v.paused || v.ended ? svg('play', 22) : svg('pause', 22);
    q('[data-a=play]').setAttribute('aria-label', v.paused ? 'Lecture' : 'Pause');
    updTime();
    const vol = v.muted ? 0 : v.volume;
    q('[data-vol]').style.setProperty('--slider-fill', vol * 100 + '%');
    q('[data-a=mute]').innerHTML = svg(v.muted || v.volume === 0 ? 'volx' : v.volume < 0.5 ? 'vol1' : 'vol2', 19);
    q('[data-a=fs]').innerHTML = svg(isFs() ? 'min' : 'max', 19);
    q('.nk-buffering').hidden = !q('.nkm-err').hidden || !P.link || !((v.readyState < 3 && !v.paused && !v.ended) || (v.seeking && v.readyState < 3));
    const h = P.hls;
    const lv = h && h.levels && h.levels[h.currentLevel];
    const badge = q('[data-q]');
    badge.hidden = !(lv && h.levels.length > 1);
    if (lv) badge.textContent = (h.autoLevelEnabled ? 'AUTO · ' : '') + levelName(lv);
    const subs = subList();
    q('[data-ccwrap]').hidden = subs.length === 0;
    q('.nk-indicator').hidden = !subs.some((s) => s.on);
    if (P.menu) renderMenu();
  }
  function updTime() {
    const d = v.duration;
    const t = v.currentTime || 0;
    const r = d > 0 && isFinite(d) ? clamp(t / d, 0, 1) : 0;
    if (P.drag == null) q('[data-seek]').style.setProperty('--slider-fill', r * 100 + '%');
    let be = 0;
    try {
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + 0.5 && v.buffered.end(i) >= be) be = v.buffered.end(i);
    } catch {}
    q('[data-seek]').style.setProperty('--slider-progress', (d > 0 && isFinite(d) ? clamp(be / d, 0, 1) : 0) * 100 + '%');
    q('.nk-cur').textContent = fmt(t);
    q('.nk-dur').textContent = fmt(d);
  }

  /* ───────────── Pistes ───────────── */
  function subList() {
    const h = P.hls;
    if (h) return (h.subtitleTracks || []).map((t, i) => ({ i, label: t.name || t.lang || 'Piste ' + (i + 1), on: h.subtitleTrack === i && h.subtitleDisplay }));
    return [...(v.textTracks || [])].filter((t) => t.kind === 'subtitles' || t.kind === 'captions').map((t, i) => ({ i, label: t.label || t.language || 'Piste ' + (i + 1), on: t.mode === 'showing', t }));
  }
  function setSub(i) {
    const h = P.hls;
    if (h) {
      h.subtitleDisplay = i >= 0;
      h.subtitleTrack = i;
    } else subList().forEach((s) => (s.t.mode = s.i === i ? 'showing' : 'disabled'));
  }

  /* ───────────── Menus ───────────── */
  function closeMenu() {
    P.menu = null;
    P.spView = 'main';
    q('[data-setmenu]').hidden = true;
    q('[data-ccmenu]').hidden = true;
    q('[data-a=settings]').classList.remove('is-active');
    q('[data-a=cc]').classList.remove('is-active');
  }
  function openMenu(name) {
    if (P.menu === name) return closeMenu();
    closeMenu();
    P.menu = name;
    q(name === 'cc' ? '[data-ccmenu]' : '[data-setmenu]').hidden = false;
    q(name === 'cc' ? '[data-a=cc]' : '[data-a=settings]').classList.add('is-active');
    renderMenu();
    poke();
  }
  const row = (sp, label, value) => `<button class="nk-sp-row" data-sp="${sp}"><span class="nk-sp-label">${label}</span><span class="nk-sp-value">${esc(value)}</span>${svg('chev', 16, 'class="nk-sp-chev"')}</button>`;
  const sub = (title, items) =>
    `<div class="nk-sp-sub"><div class="nk-sp-sub-header"><button class="nk-sp-back" data-sp="main" aria-label="Retour">${svg('left', 16)}</button><span class="nk-sp-sub-title">${title}</span></div>
     <div class="nk-sp-sub-body">${items.map(([val, label, on]) => `<button class="nk-sp-item ${on ? 'is-active' : ''}" data-v="${esc(val)}"><span>${esc(label)}</span>${on ? svg('check', 15, 'class="nk-sp-check"') : ''}</button>`).join('')}</div></div>`;

  function qualityItems() {
    const h = P.hls;
    const lv = (h.levels || []).map((l, i) => ({ l, i })).sort((a, b) => (b.l.height || 0) - (a.l.height || 0) || (b.l.bitrate || 0) - (a.l.bitrate || 0));
    const cur = h.levels[h.currentLevel];
    return [['-1', 'Auto' + (h.autoLevelEnabled && cur ? ' (' + levelName(cur) + ')' : ''), P.qSel === -1]].concat(
      lv.map(({ l, i }) => [String(i), levelName(l) + (l.height && l.bitrate ? ' · ' + (l.bitrate / 1e6).toFixed(1) + ' Mb/s' : ''), P.qSel === i])
    );
  }
  function renderMenu() {
    if (P.menu === 'cc') {
      const tr = subList();
      const none = !tr.some((t) => t.on);
      q('[data-ccmenu]').innerHTML =
        `<div class="nk-dd-label">Sous-titres</div>` +
        `<button class="nk-dd-item ${none ? 'is-active' : ''}" data-cc="-1"><span>Désactivés</span>${none ? svg('check', 14, 'class="nk-dd-check"') : ''}</button>` +
        tr.map((t) => `<button class="nk-dd-item ${t.on ? 'is-active' : ''}" data-cc="${t.i}"><span>${esc(t.label)}</span>${t.on ? svg('check', 14, 'class="nk-dd-check"') : ''}</button>`).join('');
      return;
    }
    if (P.menu !== 'settings') return;
    const h = P.hls;
    const fit = v.style.objectFit || 'contain';
    const fitLabel = (FITS.find((f) => f[0] === fit) || FITS[0])[1].split(' (')[0];
    let html = '';
    if (P.spView === 'quality' && h) html = sub('Qualité', qualityItems());
    else if (P.spView === 'audio' && h) html = sub('Piste audio', (h.audioTracks || []).map((t, i) => [String(i), t.name || t.lang || 'Piste ' + (i + 1), h.audioTrack === i]));
    else if (P.spView === 'speed') html = sub('Vitesse de lecture', SPEEDS.map((s) => [String(s), s === 1 ? 'Normal' : s + '×', Math.abs(v.playbackRate - s) < 0.01]));
    else if (P.spView === 'fit') html = sub('Image', FITS.map((f) => [f[0], f[1], f[0] === fit]));
    else {
      P.spView = 'main';
      const cur = h && h.levels[h.currentLevel];
      const qVal = !h ? '' : P.qSel === -1 ? 'Auto' + (cur ? ' (' + levelName(cur) + ')' : '') : levelName(h.levels[P.qSel] || {});
      const at = h && h.audioTracks && h.audioTracks[h.audioTrack];
      html =
        `<div class="nk-sp-main"><div class="nk-sp-header">Paramètres</div>` +
        (h && h.levels && h.levels.length > 1 ? row('quality', 'Qualité', qVal) : '') +
        (h && h.audioTracks && h.audioTracks.length > 1 ? row('audio', 'Piste audio', at ? at.name || at.lang || '' : '') : '') +
        row('speed', 'Vitesse de lecture', v.playbackRate === 1 ? 'Normal' : v.playbackRate + '×') +
        row('fit', 'Image', fitLabel) +
        `<button class="nk-sp-row" data-a="copyraw"><span class="nk-sp-label">Copier le lien brut</span><span class="nk-sp-value">${P.link && /m3u8/i.test(P.link.url) ? 'm3u8' : 'vidéo'}</span>${svg('link', 15, 'class="nk-sp-chev"')}</button>` +
        `</div>`;
    }
    q('[data-setmenu]').innerHTML = html;
  }

  /* ───────────── Actions ───────────── */
  function togglePlay() {
    if (!P.link) return;
    if (v.paused || v.ended) play();
    else v.pause();
  }
  function seekBy(d, flash) {
    if (!(v.duration > 0) || P.live) return;
    v.currentTime = clamp(v.currentTime + d, 0, isFinite(v.duration) ? v.duration : v.currentTime + d);
    if (flash) seekFlash(d);
    updTime();
  }
  function seekFlash(d) {
    const el = document.createElement('div');
    el.className = 'nk-seek-flash nk-seek-flash--' + (d < 0 ? 'left' : 'right');
    el.innerHTML = `<div class="nk-seek-flash-inner">${svg(d < 0 ? 'back' : 'fwd', 28)}<span>${d < 0 ? '−' : '+'}${Math.abs(d)} s</span></div>`;
    root.appendChild(el);
    setTimeout(() => el.remove(), 700);
  }
  function setVolume(x) {
    v.volume = clamp(x, 0, 1);
    v.muted = v.volume === 0;
  }
  function toggleFs() {
    if (isFs()) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (req) {
      const r = req.call(root);
      r && r.catch && r.catch(() => {});
    }
  }
  function goLive() {
    const h = P.hls;
    if (h && h.liveSyncPosition != null) v.currentTime = h.liveSyncPosition;
    else if (v.seekable.length) v.currentTime = v.seekable.end(v.seekable.length - 1) - 2;
    play();
  }
  async function copyText(t, msg) {
    try {
      await navigator.clipboard.writeText(t);
      toast(msg);
    } catch {
      toast('Copie impossible');
    }
  }

  /* ───────────── Événements ───────────── */
  ['play', 'pause', 'ended', 'ratechange', 'durationchange', 'emptied', 'waiting', 'playing', 'canplay', 'seeking', 'seeked'].forEach((ev) =>
    v.addEventListener(ev, () => {
      sync();
      if (ev === 'play' || ev === 'pause' || ev === 'ended') poke();
    })
  );
  v.addEventListener('volumechange', () => {
    LS.set('nkm:vol', v.volume);
    LS.set('nkm:muted', v.muted);
    sync();
  });
  v.addEventListener('timeupdate', updTime);
  v.addEventListener('progress', updTime);
  v.addEventListener('loadedmetadata', () => {
    sync();
    if (P.resumed || P.live || !P.link || !(v.duration > 60) || !isFinite(v.duration)) return;
    P.resumed = true;
    const t = posGet(P.link.url);
    if (t > 10 && t < v.duration - 20) {
      v.currentTime = t;
      toast('Reprise à ' + fmt(t) + ' (touche 0 pour revenir au début)');
    }
  });
  v.addEventListener('ended', () => P.link && posSet(P.link.url, 0));
  v.addEventListener('error', () => {
    if (P.hls || !P.link || !v.error) return;
    showError('Le navigateur ne peut pas lire ce fichier (code ' + v.error.code + ') — format non pris en charge ou lien expiré.');
  });
  try {
    v.textTracks.addEventListener('change', sync);
    v.textTracks.addEventListener('addtrack', sync);
  } catch {}
  setInterval(() => !v.paused && savePos(), 5000);
  window.addEventListener('pagehide', savePos);
  const tick = () => {
    if (!v.paused) updTime();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  root.addEventListener('pointermove', poke);
  root.addEventListener('pointerdown', (e) => {
    if (P.menu && !e.composedPath().some((n) => n && n.classList && n.classList.contains('nk-dropdown-anchor'))) closeMenu();
  });
  document.addEventListener('fullscreenchange', () => {
    sync();
    poke();
  });

  // clic : lecture / pause ; double-clic : ±10 s sur les côtés, plein écran au centre
  const gest = q('.nk-gesture');
  gest.addEventListener('click', (e) => {
    if (P.menu) return closeMenu();
    if (root.classList.contains('nkm-hide') && e.pointerType === 'touch') return poke();
    const r = gest.getBoundingClientRect();
    const x = (e.clientX - r.left) / Math.max(1, r.width);
    if (P.clickT) {
      clearTimeout(P.clickT);
      P.clickT = 0;
      if (x < 0.35) seekBy(-10, true);
      else if (x > 0.65) seekBy(10, true);
      else toggleFs();
      return;
    }
    P.clickT = setTimeout(() => {
      P.clickT = 0;
      togglePlay();
    }, 230);
  });

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a],[data-sp],[data-v],[data-cc]');
    if (!b) return;
    const a = b.dataset.a;
    if (a) {
      if (a === 'play') togglePlay();
      else if (a === 'back') seekBy(-10);
      else if (a === 'fwd') seekBy(10);
      else if (a === 'mute') {
        v.muted = !v.muted;
        if (!v.muted && v.volume === 0) v.volume = 0.5;
      } else if (a === 'fs') toggleFs();
      else if (a === 'pip') {
        if (document.pictureInPictureElement === v) document.exitPictureInPicture().catch(() => {});
        else v.requestPictureInPicture().catch(() => toast('Image dans l\'image indisponible'));
      } else if (a === 'settings') openMenu('settings');
      else if (a === 'cc') openMenu('cc');
      else if (a === 'close') {
        if (isFs()) document.exitFullscreen().catch(() => {});
        location.hash = '';
      } else if (a === 'retry') P.link && load(P.link);
      else if (a === 'grant') {
        chrome.permissions.request(ALL).then((ok) => ok && P.link && load(P.link), () => {});
      }
      else if (a === 'golive') goLive();
      else if (a === 'copy') {
        if (P.link) copyText(shareUrl(P.link), HAS_EXT && !webBase ? "Lien copié — il ne s'ouvre qu'avec l'extension (règle l'adresse du lecteur en ligne dans le menu Naka)" : 'Lien de partage copié');
      }
      else if (a === 'copyraw') {
        P.link && copyText(P.link.url, 'Lien brut copié');
        closeMenu();
      }
      return;
    }
    if (b.dataset.sp) {
      P.spView = b.dataset.sp;
      renderMenu();
    } else if (b.dataset.cc !== undefined) {
      setSub(parseInt(b.dataset.cc, 10));
      closeMenu();
      setTimeout(sync, 50);
    } else if (b.dataset.v !== undefined) {
      const val = b.dataset.v;
      if (P.spView === 'quality' && P.hls) {
        P.qSel = parseInt(val, 10);
        P.hls.currentLevel = P.qSel; // -1 = auto
      } else if (P.spView === 'audio' && P.hls) P.hls.audioTrack = parseInt(val, 10);
      else if (P.spView === 'speed') v.playbackRate = parseFloat(val);
      else if (P.spView === 'fit') v.style.setProperty('object-fit', val);
      P.spView = 'main';
      renderMenu();
      sync();
    }
  });

  // barre de progression
  function ratioOf(el, e) {
    const r = el.getBoundingClientRect();
    return clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
  }
  function dragSlider(el, onMove, onEnd, onStart) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      onStart && onStart();
      onMove(ratioOf(el, e));
      const mv = (ev) => onMove(ratioOf(el, ev));
      const up = (ev) => {
        el.removeEventListener('pointermove', mv);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        onEnd && onEnd(ratioOf(el, ev));
      };
      el.addEventListener('pointermove', mv);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }
  const seek = q('[data-seek]');
  const prev = q('.nk-seek-preview');
  const showPrev = (r) => {
    const d = v.duration;
    if (!(d > 0) || !isFinite(d)) return;
    const w = seek.getBoundingClientRect().width;
    prev.style.left = clamp(r * w, 34, w - 34) + 'px';
    prev.firstElementChild.textContent = fmt(r * d);
    prev.classList.add('on');
  };
  seek.addEventListener('pointermove', (e) => showPrev(ratioOf(seek, e)));
  seek.addEventListener('pointerleave', () => P.drag == null && prev.classList.remove('on'));
  dragSlider(
    seek,
    (r) => {
      if (!(v.duration > 0) || !isFinite(v.duration)) return;
      P.drag = r;
      seek.style.setProperty('--slider-fill', r * 100 + '%');
      showPrev(r);
    },
    (r) => {
      if (v.duration > 0 && isFinite(v.duration)) v.currentTime = r * v.duration;
      P.drag = null;
      seek.classList.remove('is-drag');
      prev.classList.remove('on');
      updTime();
    },
    () => seek.classList.add('is-drag')
  );
  dragSlider(q('[data-vol]'), setVolume);

  // clavier
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !P.link) return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    let used = true;
    switch (e.key) {
      case ' ':
      case 'k':
        togglePlay();
        break;
      case 'ArrowLeft':
        seekBy(-5, true);
        break;
      case 'ArrowRight':
        seekBy(5, true);
        break;
      case 'j':
        seekBy(-10, true);
        break;
      case 'l':
        seekBy(10, true);
        break;
      case 'ArrowUp':
        setVolume(v.volume + 0.05);
        break;
      case 'ArrowDown':
        setVolume(v.volume - 0.05);
        break;
      case 'm':
        v.muted = !v.muted;
        break;
      case 'f':
        toggleFs();
        break;
      case 'c': {
        const s = subList();
        if (s.length) setSub(s.some((x) => x.on) ? -1 : 0);
        setTimeout(sync, 50);
        break;
      }
      case 'Escape':
        if (P.menu) closeMenu();
        else used = false;
        break;
      case '>':
        v.playbackRate = clamp(v.playbackRate + 0.25, 0.25, 4);
        break;
      case '<':
        v.playbackRate = clamp(v.playbackRate - 0.25, 0.25, 4);
        break;
      default:
        if (/^[0-9]$/.test(e.key) && v.duration > 0 && isFinite(v.duration)) v.currentTime = (parseInt(e.key, 10) / 10) * v.duration;
        else used = false;
    }
    if (used) {
      e.preventDefault();
      poke();
    }
  });

  // Ctrl+V n'importe où (hors champs) : lit le lien collé
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    const link = parseLink(e.clipboardData && e.clipboardData.getData('text'));
    if (!link) return;
    e.preventDefault();
    go(link);
  });

  // formulaire de l'écran d'accueil
  q('[data-home]').addEventListener('submit', (e) => {
    e.preventDefault();
    const link = parseLink(q('#nkm-u').value);
    if (!link) return toast('Lien invalide');
    const r = q('#nkm-r').value.trim();
    if (r) link.referer = r;
    go(link);
  });

  window.addEventListener('hashchange', route);
  route();
})();
