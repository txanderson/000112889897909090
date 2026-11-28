/*! Rastro SDK — identificação de dispositivo, antifraude, analytics e replay (first-party, com consentimento)
 *  Uso: <script src="/rastro.js" data-endpoint="/r" data-site="minha-loja" async></script>
 *  Antes de carregar: window.rastroq=window.rastroq||[]; rastroq.push(['track','evento',{...}])
 *  API: Rastro.track(nome, props) · Rastro.identify(userId, {email}) · Rastro.risk(contexto) · Rastro.consent.open()
 */
(function () {
  'use strict';
  if (window.Rastro && window.Rastro.__v) return;
  var S = document.currentScript || {};
  var D = (S.dataset || {});
  var CFG = {
    ep: (D.endpoint || '/r').replace(/\/$/, ''),
    site: D.site || location.host,
    banner: D.banner !== 'off',
    replaySample: D.replaySample != null ? +D.replaySample : 1,
    policy: D.policy || '',
    debug: D.debug === '1'
  };
  var log = function () { if (CFG.debug) console.log.apply(console, ['[Rastro]'].concat([].slice.call(arguments))); };
  var now = function () { return Date.now(); };
  var t0 = performance.now();

  /* ---------- utilitários ---------- */
  function rid(n) { var a = new Uint8Array(n || 20); crypto.getRandomValues(a); var s = ''; for (var i = 0; i < a.length; i++) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[a[i] % 36]; return s; }
  function fnv(s) { var h = 0x811c9dc5; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); }
  function fnv128(s) { return fnv(s) + fnv('a' + s) + fnv('b' + s) + fnv('c' + s); }
  function H(v) {
    var s = typeof v === 'string' ? v : JSON.stringify(v);
    if (!(window.crypto && crypto.subtle)) return Promise.resolve(fnv128(s));
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, '0'); }).join('').slice(0, 32);
    }).catch(function () { return fnv128(s); });
  }
  function sha256full(s) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, '0'); }).join(''); }); }
  function tm(p, ms, d) { return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(d); }, ms); })]); }
  function tryv(f, d) { try { var v = f(); return v === undefined ? d : v; } catch (e) { return d; } }
  function mean(a) { if (!a.length) return 0; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function cv(a) { if (a.length < 2) return 0; var m = mean(a); if (!m) return 0; var v = 0; for (var i = 0; i < a.length; i++) v += (a[i] - m) * (a[i] - m); return Math.sqrt(v / a.length) / Math.abs(m); }
  var secure = location.protocol === 'https:';
  var cookie = {
    get: function (n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; },
    set: function (n, v, days) { document.cookie = n + '=' + encodeURIComponent(v) + '; Max-Age=' + Math.round(days * 86400) + '; Path=/; SameSite=Lax' + (secure ? '; Secure' : ''); }
  };
  function store(kind) { return { get: function (k) { try { return window[kind].getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { window[kind].setItem(k, v); } catch (e) {} }, del: function (k) { try { window[kind].removeItem(k); } catch (e) {} } }; }
  var LS = store('localStorage'), SS = store('sessionStorage');
  var IDB = {
    db: function () { return new Promise(function (res, rej) { try { var r = indexedDB.open('rastro', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; } catch (e) { rej(e); } }); },
    get: function (k) { return tm(this.db().then(function (db) { return new Promise(function (res) { var q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }).catch(function () { return null; }), 300, null); },
    set: function (k, v) { this.db().then(function (db) { db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); }).catch(function () {}); }
  };
  function post(path, body, beacon) {
    var data = JSON.stringify(body);
    if (beacon && navigator.sendBeacon) { try { if (navigator.sendBeacon(CFG.ep + path, new Blob([data], { type: 'text/plain' }))) return Promise.resolve(null); } catch (e) {} }
    return fetch(CFG.ep + path, { method: 'POST', body: data, headers: { 'Content-Type': 'text/plain' }, credentials: 'include', keepalive: data.length < 60000 })
      .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; }).catch(function () { return null; });
  }

  /* ---------- consentimento (LGPD) ---------- */
  var CKEY = 'rastro_consent';
  var consent = tryv(function () { return JSON.parse(cookie.get(CKEY) || LS.get(CKEY) || 'null'); }, null);
  var GPC = !!navigator.globalPrivacyControl;
  function can(cat) { if (cat === 'essential') return true; return !!(consent && consent[cat]); }
  function setConsent(c) {
    var prev = consent;
    consent = { analytics: !!c.analytics, replay: !!c.replay, ts: now(), v: 1 };
    var s = JSON.stringify(consent); cookie.set(CKEY, s, 180); LS.set(CKEY, s);
    closeBanner();
    post('/consent', { site: CFG.site, deviceId: st.deviceId, sessionId: st.sessionId, consent: consent, gpc: GPC });
    if (consent.analytics && !(prev && prev.analytics)) pageView();
    if (consent.replay && !(prev && prev.replay)) Replay.start();
    if (!consent.replay) Replay.stop();
    if (!consent.analytics) Q.length = 0;
  }
  var bannerHost = null;
  function closeBanner() { if (bannerHost) { bannerHost.remove(); bannerHost = null; } }
  function openBanner() {
    if (bannerHost || !document.body) return;
    bannerHost = document.createElement('div'); bannerHost.id = 'rastro-consent-host';
    var root = bannerHost.attachShadow ? bannerHost.attachShadow({ mode: 'closed' }) : bannerHost;
    var a = consent ? consent.analytics : !GPC, r = consent ? consent.replay : false;
    root.innerHTML = '<style>:host{all:initial}.b{position:fixed;z-index:2147483647;left:16px;right:16px;bottom:16px;max-width:560px;margin:0 auto;background:#fff;color:#111;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:18px 20px}@media(prefers-color-scheme:dark){.b{background:#1b1d24;color:#eee}}h2{font-size:17px;margin:0 0 6px}p{margin:0 0 10px}label{display:flex;gap:10px;align-items:flex-start;margin:8px 0}small{opacity:.75;display:block}.r{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}button{font:inherit;min-height:44px;padding:0 16px;border-radius:10px;border:1px solid #bbb;background:transparent;color:inherit;cursor:pointer}button.p{background:#1d3bff;border-color:#1d3bff;color:#fff}input{width:18px;height:18px;margin-top:3px}a{color:inherit}</style>' +
      '<div class="b" role="dialog" aria-label="Privacidade"><h2>Sua privacidade</h2><p>Usamos tecnologias para manter o site seguro e, com sua permissão, entender como ele é usado.' + (CFG.policy ? ' <a href="' + CFG.policy.replace(/"/g, '') + '">Política de privacidade</a>' : '') + (GPC ? ' <small>Seu navegador envia o sinal Global Privacy Control; analytics vem desmarcado.</small>' : '') + '</p>' +
      '<label><input type="checkbox" checked disabled><span><b>Segurança e prevenção a fraudes</b><small>Sempre ativo. Reconhecemos o seu dispositivo para proteger sua conta e seus pagamentos.</small></span></label>' +
      '<label><input type="checkbox" id="a"' + (a ? ' checked' : '') + '><span><b>Estatísticas de uso</b><small>Páginas visitadas, cliques e funil de compra.</small></span></label>' +
      '<label><input type="checkbox" id="rp"' + (r ? ' checked' : '') + '><span><b>Gravação de sessão</b><small>Reprodução da navegação para melhorar o site. Senhas, cartões e campos preenchidos nunca são gravados.</small></span></label>' +
      '<div class="r"><button class="p" id="all">Aceitar tudo</button><button id="sel">Salvar escolhas</button><button id="ess">Só o essencial</button></div></div>';
    var q = function (s) { return root.querySelector(s); };
    q('#all').onclick = function () { setConsent({ analytics: true, replay: true }); };
    q('#ess').onclick = function () { setConsent({ analytics: false, replay: false }); };
    q('#sel').onclick = function () { setConsent({ analytics: q('#a').checked, replay: q('#rp').checked }); };
    document.body.appendChild(bannerHost);
  }

  /* ---------- fingerprint ---------- */
  var FONTS = ['Segoe UI', 'Calibri', 'Cambria', 'Consolas', 'Candara', 'Bahnschrift', 'Cascadia Code', 'Segoe UI Emoji', 'MS Gothic', 'Yu Gothic', 'Malgun Gothic', 'Microsoft YaHei', 'Helvetica Neue', 'Avenir', 'Avenir Next', 'Futura', 'Gill Sans', 'Menlo', 'Monaco', 'Optima', 'Apple Color Emoji', 'PingFang SC', 'Hiragino Sans', 'SF Mono', 'Geneva', 'Lucida Grande', 'Ubuntu', 'DejaVu Sans', 'Liberation Sans', 'Cantarell', 'Noto Color Emoji', 'Noto Sans', 'Roboto', 'Droid Sans', 'Fira Code', 'JetBrains Mono', 'Source Code Pro', 'Myriad Pro', 'Minion Pro', 'Adobe Clean', 'Arial Unicode MS', 'Aptos', 'Open Sans', 'Lato', 'Montserrat', 'Inter', 'Comic Sans MS', 'Impact', 'Garamond', 'Century Gothic', 'Rockwell', 'Baskerville', 'Didot', 'Papyrus', 'Wingdings'];
  function fonts() {
    var x = document.createElement('canvas').getContext('2d'); if (!x) return '';
    var T = 'mmmmmmmmmmlliWWQ@#ç汉あ', B = ['monospace', 'sans-serif', 'serif'];
    var m = function (f) { x.font = '72px ' + f; var k = x.measureText(T); return k.width + '|' + k.actualBoundingBoxAscent; };
    var base = B.map(m);
    return FONTS.filter(function (fn) { return B.some(function (b, i) { return m('"' + fn + '",' + b) !== base[i]; }); }).join(',');
  }
  function canvas2d() {
    var c = document.createElement('canvas'); c.width = 240; c.height = 60; var x = c.getContext('2d'); if (!x) return ['', false];
    var p = function () { x.clearRect(0, 0, 240, 60); var g = x.createLinearGradient(0, 0, 240, 0); g.addColorStop(0, '#f60'); g.addColorStop(1, '#06f'); x.fillStyle = g; x.fillRect(0, 0, 240, 60); x.font = '18px "Times New Roman",serif'; x.fillStyle = '#111'; x.fillText('Rastro ç ✓ 😀 ∑ ﷺ', 6, 24); x.font = 'bold 13px Arial'; x.fillStyle = 'rgba(255,255,255,.7)'; x.fillText('Cwm fjordbank glyphs vext quiz', 8, 48); x.globalCompositeOperation = 'multiply'; x.fillStyle = '#2ff'; x.beginPath(); x.arc(205, 30, 20, 0, 7); x.fill(); return c.toDataURL(); };
    var a = p(), b = p(); return [a, a !== b];
  }
  function webgl() {
    var c = document.createElement('canvas'); c.width = c.height = 32; var g = tryv(function () { return c.getContext('webgl', { preserveDrawingBuffer: true }); }, null); if (!g) return { info: 'none', img: '' };
    var d = g.getExtension('WEBGL_debug_renderer_info');
    var info = [d ? g.getParameter(d.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR), d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)].join(' | ');
    var params = ['MAX_TEXTURE_SIZE', 'MAX_RENDERBUFFER_SIZE', 'MAX_VERTEX_ATTRIBS', 'MAX_VARYING_VECTORS', 'MAX_FRAGMENT_UNIFORM_VECTORS', 'MAX_VERTEX_UNIFORM_VECTORS'].map(function (k) { return g.getParameter(g[k]); }).join(',') + '|' + (g.getSupportedExtensions() || []).length;
    var img = '';
    try {
      var sh = function (t, s) { var o = g.createShader(t); g.shaderSource(o, s); g.compileShader(o); return o; };
      var pr = g.createProgram(); g.attachShader(pr, sh(g.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0,1);}')); g.attachShader(pr, sh(g.FRAGMENT_SHADER, 'precision highp float;varying vec2 v;void main(){gl_FragColor=vec4(fract(sin(dot(v,vec2(12.9898,78.233)))*43758.5453),v*.5+.5,1.);}')); g.linkProgram(pr); g.useProgram(pr);
      var b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 0, 1]), g.STATIC_DRAW); var l = g.getAttribLocation(pr, 'p'); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0); g.drawArrays(g.TRIANGLES, 0, 3);
      var px = new Uint8Array(32 * 32 * 4); g.readPixels(0, 0, 32, 32, g.RGBA, g.UNSIGNED_BYTE, px); img = fnv128(px.join(','));
    } catch (e) {}
    return { info: info, params: params, img: img };
  }
  function audio() {
    var A = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!A) return Promise.resolve('none');
    try {
      var c = new A(1, 5000, 44100), o = c.createOscillator(), k = c.createDynamicsCompressor(); o.type = 'triangle'; o.frequency.value = 10000;
      [['threshold', -50], ['knee', 40], ['ratio', 12], ['attack', 0], ['release', .25]].forEach(function (p) { if (k[p[0]]) k[p[0]].setValueAtTime(p[1], 0); });
      o.connect(k); k.connect(c.destination); o.start(0);
      return tm(c.startRendering().then(function (b) { var d = b.getChannelData(0), s = 0; for (var i = 4500; i < 5000; i++) s += Math.abs(d[i]); return s.toFixed(10); }), 800, 'timeout');
    } catch (e) { return Promise.resolve('err'); }
  }
  function isNative(f) { try { return typeof f === 'function' && /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f)); } catch (e) { return false; } }
  function lies() {
    var g = function (o, p) { return tryv(function () { return Object.getOwnPropertyDescriptor(o, p).get; }, null); };
    var L = [['navigator.userAgent', g(Navigator.prototype, 'userAgent')], ['navigator.platform', g(Navigator.prototype, 'platform')], ['navigator.languages', g(Navigator.prototype, 'languages')], ['navigator.hardwareConcurrency', g(Navigator.prototype, 'hardwareConcurrency')], ['navigator.webdriver', g(Navigator.prototype, 'webdriver')], ['screen.width', g(Screen.prototype, 'width')], ['canvas.toDataURL', HTMLCanvasElement.prototype.toDataURL], ['ctx.getImageData', tryv(function () { return CanvasRenderingContext2D.prototype.getImageData; }, null)], ['webgl.getParameter', tryv(function () { return WebGLRenderingContext.prototype.getParameter; }, null)], ['Date.getTimezoneOffset', Date.prototype.getTimezoneOffset], ['Intl.resolvedOptions', Intl.DateTimeFormat.prototype.resolvedOptions], ['Element.getBoundingClientRect', Element.prototype.getBoundingClientRect]];
    var bad = [];
    L.forEach(function (x) { var f = x[1]; if (!f) return; if (!isNative(f) || 'prototype' in f) { bad.push(x[0]); return; } var p = Object.getPrototypeOf(f); try { Object.setPrototypeOf(f, Object.create(f)); bad.push(x[0] + ' (proxy)'); } catch (e) { } finally { try { Object.setPrototypeOf(f, p); } catch (e) {} } });
    if (Object.getOwnPropertyNames(navigator).length) bad.push('navigator: props injetadas');
    return bad;
  }
  function worker() {
    try {
      var src = 'var n=navigator;postMessage({ua:n.userAgent,hc:n.hardwareConcurrency,l:n.language,pl:n.platform,tz:Intl.DateTimeFormat().resolvedOptions().timeZone})';
      var u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = new Worker(u);
      return tm(new Promise(function (res) { w.onmessage = function (e) { res(e.data); w.terminate(); URL.revokeObjectURL(u); }; w.onerror = function () { res(null); }; }), 600, null);
    } catch (e) { return Promise.resolve(null); }
  }
  function collect() {
    var n = navigator, s = screen, ro = Intl.DateTimeFormat().resolvedOptions();
    var uadP = n.userAgentData && n.userAgentData.getHighEntropyValues ? tm(n.userAgentData.getHighEntropyValues(['platformVersion', 'architecture', 'model', 'bitness', 'fullVersionList']).catch(function () { return {}; }), 400, {}) : Promise.resolve({});
    var qP = n.storage && n.storage.estimate ? tm(n.storage.estimate().catch(function () { return {}; }), 300, {}) : Promise.resolve({});
    var cv2 = canvas2d(), gl = webgl();
    return Promise.all([uadP, audio(), worker(), qP, H(cv2[0])]).then(function (r) {
      var uad = r[0] || {}, wk = r[2], quota = (r[3] || {}).quota || 0;
      var c = {
        ua: n.userAgent,
        uach: [n.userAgentData ? n.userAgentData.platform : '', uad.platformVersion, uad.architecture, uad.bitness, uad.model].filter(Boolean).join(' '),
        platform: n.platform || '',
        langs: (n.languages || [n.language]).join(','),
        tz: ro.timeZone + '|' + new Date(2026, 0, 15).getTimezoneOffset() + '|' + new Date(2026, 6, 15).getTimezoneOffset(),
        intl: [ro.locale, ro.calendar, ro.numberingSystem].join('|'),
        screen: s.width + 'x' + s.height + 'x' + s.colorDepth + '@' + devicePixelRatio,
        hw: [n.hardwareConcurrency, n.deviceMemory, n.maxTouchPoints].join('|'),
        canvas: r[4],
        gpu: gl.info,
        webgl: fnv128((gl.params || '') + '|' + gl.img),
        audio: String(r[1]),
        fonts: fonts(),
        math: [Math.tan(-1e300), Math.sinh(1), Math.expm1(1), Math.cbrt(100), Math.atanh(.5)].join(','),
        media: ['video/mp4; codecs="avc1.42E01E"', 'video/webm; codecs="vp9"', 'video/mp4; codecs="hev1.1.6.L93.B0"', 'video/mp4; codecs="av01.0.05M.08"', 'audio/ogg; codecs="opus"', 'audio/flac'].map(function (t) { return document.createElement('video').canPlayType(t) ? 1 : 0; }).join(''),
        plugins: tryv(function () { return [].map.call(n.plugins, function (p) { return p.name; }).join(','); }, ''),
        prefs: ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)', '(pointer: fine)', '(hover: hover)', '(color-gamut: p3)'].map(function (m) { return matchMedia(m).matches ? 1 : 0; }).join('')
      };
      var sig = {
        webdriver: !!n.webdriver,
        headlessUA: /Headless/i.test(n.userAgent),
        noChromeObj: /Chrome/.test(n.userAgent) && !/Edg|OPR|CriOS/.test(n.userAgent) && !window.chrome,
        noPlugins: /Chrome/.test(n.userAgent) && !/Mobile|Android/.test(n.userAgent) && tryv(function () { return n.plugins.length === 0; }, false),
        automationGlobals: ['__nightmare', '_phantom', 'callPhantom', '__selenium_unwrapped', '__webdriver_evaluate', 'domAutomation', '__playwright__binding__', '__pwInitScripts', '__puppeteer_evaluation_script__'].filter(function (k) { return k in window; }).concat(Object.keys(window).filter(function (k) { return /^\$?cdc_/.test(k); })),
        softwareGPU: /swiftshader|llvmpipe|softpipe|basic render/i.test(gl.info),
        lies: lies(),
        canvasNoise: cv2[1],
        workerMismatch: wk ? ['ua', 'hc', 'l', 'pl', 'tz'].filter(function (k) { var m = { ua: n.userAgent, hc: n.hardwareConcurrency, l: n.language, pl: n.platform, tz: ro.timeZone }[k]; return String(wk[k]) !== String(m); }) : [],
        privateMode: quota > 0 && quota < 2 * 1073741824 && /Chrome/.test(n.userAgent) && !/Mobile/.test(n.userAgent),
        screenLie: (function () { var lo = 0, hi = 16384; while (lo < hi) { var m = Math.ceil((lo + hi) / 2); if (matchMedia('(min-device-width:' + m + 'px)').matches) lo = m; else hi = m - 1; } return lo && Math.abs(lo - s.width) > 1; })(),
        outerZero: outerWidth === 0 || outerHeight === 0,
        gpc: GPC
      };
      return { c: c, sig: sig, ms: Math.round(performance.now() - t0) };
    });
  }

  /* ---------- comportamento (em memória; vai junto da análise de risco) ---------- */
  var B = { mv: [], keys: [], kd: {}, clicks: 0, untrusted: 0, touches: 0, first: 0, pasted: 0 };
  function first() { if (!B.first) B.first = Math.round(performance.now()); }
  addEventListener('pointermove', function (e) { if (!e.isTrusted) B.untrusted++; first(); if (B.mv.length < 600) B.mv.push([e.clientX, e.clientY, e.timeStamp]); else if (Math.random() < .2) { B.mv.shift(); B.mv.push([e.clientX, e.clientY, e.timeStamp]); } }, { passive: true, capture: true });
  addEventListener('touchstart', function () { B.touches++; first(); }, { passive: true, capture: true });
  addEventListener('keydown', function (e) { if (!e.isTrusted) B.untrusted++; first(); if (!e.repeat) B.kd[e.code] = e.timeStamp; }, true);
  addEventListener('keyup', function (e) { var t = B.kd[e.code]; if (t != null) { delete B.kd[e.code]; if (B.keys.length < 300) B.keys.push([t, e.timeStamp]); } }, true);
  addEventListener('click', function (e) { if (!e.isTrusted) B.untrusted++; B.clicks++; first(); }, true);
  addEventListener('paste', function () { B.pasted++; }, true);
  function behavior() {
    var sp = [], str = [], m = B.mv;
    for (var i = 1; i < m.length; i++) { var dt = m[i][2] - m[i - 1][2]; if (dt > 0 && dt < 200) sp.push(Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]) / dt); }
    for (var j = 0; j + 15 < m.length; j += 15) { var p = 0; for (var k = j + 1; k <= j + 15; k++) p += Math.hypot(m[k][0] - m[k - 1][0], m[k][1] - m[k - 1][1]); if (p > 30) str.push(Math.hypot(m[j + 15][0] - m[j][0], m[j + 15][1] - m[j][1]) / p); }
    var dwell = B.keys.map(function (k) { return k[1] - k[0]; }), fl = [];
    for (var q = 1; q < B.keys.length; q++) { var f = B.keys[q][0] - B.keys[q - 1][0]; if (f > 0 && f < 1500) fl.push(f); }
    return { moves: m.length, speedCV: +cv(sp).toFixed(3), straight: +mean(str).toFixed(3), keys: B.keys.length, dwell: Math.round(mean(dwell)), flightCV: +cv(fl).toFixed(3), clicks: B.clicks, touches: B.touches, untrusted: B.untrusted, pasted: B.pasted, firstMs: B.first, pageMs: Math.round(performance.now()) };
  }

  /* ---------- estado, sessão, identidade ---------- */
  var st = { deviceId: null, sessionId: null, userId: LS.get('_ruid'), pageId: rid(12), method: null };
  var readyRes; var ready = new Promise(function (r) { readyRes = r; });
  function session() {
    var raw = cookie.get('_rsid'), parts = raw ? raw.split('.') : null, t = now(), isNew = false;
    if (!parts || t - (+parts[1] || 0) > 30 * 60000) { parts = [rid(16), t]; isNew = true; }
    cookie.set('_rsid', parts[0] + '.' + t, 1 / 48 + .001);
    return { id: parts[0], isNew: isNew };
  }
  function touchSession() { var s = session(); if (s.id !== st.sessionId) { st.sessionId = s.id; st.newSession = true; } }
  function attribution() {
    var q = new URLSearchParams(location.search), a = {};
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'ttclid'].forEach(function (k) { var v = q.get(k); if (v) a[k] = v.slice(0, 120); });
    var ref = document.referrer; try { if (ref && new URL(ref).host === location.host) ref = ''; } catch (e) {}
    if (ref) a.referrer = ref.slice(0, 300);
    return a;
  }
  function persistId(id) { cookie.set('_rid', id, 400); LS.set('_rid', id); SS.set('_rid', id); IDB.set('_rid', id); try { window.name = window.name && !/^_rid:/.test(window.name) ? window.name : '_rid:' + id; } catch (e) {} }
  function storedIds() {
    return IDB.get('_rid').then(function (idb) {
      var wn = tryv(function () { return /^_rid:/.test(window.name) ? window.name.slice(5) : null; }, null);
      var c = { cookie: cookie.get('_rid'), local: LS.get('_rid'), session: SS.get('_rid'), idb: idb, wname: wn };
      Object.keys(c).forEach(function (k) { if (!c[k] || !/^[a-z0-9]{20}$/.test(c[k])) delete c[k]; });
      return c;
    });
  }
  function boot() {
    var s = session(); st.sessionId = s.id; st.newSession = s.isNew;
    Promise.all([collect(), storedIds()]).then(function (r) {
      var fp = r[0], ids = r[1];
      return post('/identify', { site: CFG.site, sessionId: st.sessionId, newSession: st.newSession, stored: ids, components: fp.c, signals: fp.sig, collectMs: fp.ms, page: { url: location.href, path: location.pathname, title: document.title }, attribution: attribution(), userId: st.userId, consent: consent });
    }).then(function (res) {
      if (!res || !res.deviceId) { log('identify falhou'); readyRes({ deviceId: null }); return; }
      st.deviceId = res.deviceId; st.method = res.method; persistId(res.deviceId);
      log('dispositivo', res);
      readyRes(res);
      if (can('analytics')) pageView();
      if (can('replay')) Replay.start();
      flush();
    });
    if (CFG.banner && !consent) { if (document.body) openBanner(); else document.addEventListener('DOMContentLoaded', openBanner); }
  }

  /* ---------- eventos e funil ---------- */
  var Q = [], ft = null, scrollMax = 0, marks = {}, engaged = 0, lastAct = now(), lastTick = now(), formsStarted = {}, clickHist = [], errs = 0;
  function evt(type, props) {
    if (!can('analytics')) return;
    touchSession();
    Q.push({ type: String(type).slice(0, 60), ts: now(), path: location.pathname, pageId: st.pageId, props: props || {} });
    if (Q.length >= 25) flush(); else if (!ft) ft = setTimeout(flush, 4000);
  }
  function flush(beacon) {
    clearTimeout(ft); ft = null;
    if (!Q.length || !st.deviceId) return;
    post('/e', { site: CFG.site, deviceId: st.deviceId, sessionId: st.sessionId, userId: st.userId, events: Q.splice(0, 100) }, beacon);
  }
  function pageView() { evt('page_view', { url: location.href, title: document.title.slice(0, 160), w: innerWidth, h: innerHeight, attr: attribution() }); }
  function sel(el) {
    var p = [], e = el;
    for (var i = 0; e && e.nodeType === 1 && i < 4; i++, e = e.parentElement) {
      var s = e.tagName.toLowerCase();
      if (e.id) { p.unshift(s + '#' + e.id); break; }
      if (e.classList.length) s += '.' + [].slice.call(e.classList, 0, 2).join('.');
      p.unshift(s);
    }
    return p.join('>').slice(0, 160);
  }
  function masked(el) { return !!(el.closest && el.closest('[data-rastro-mask],input,textarea,select')); }
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-rastro-event],a,button,[role=button],input[type=submit],summary,label') : null;
    var t = now(); clickHist.push([t, e.clientX, e.clientY]); clickHist = clickHist.filter(function (c) { return t - c[0] < 800; });
    if (clickHist.length >= 3 && clickHist.every(function (c) { return Math.hypot(c[1] - e.clientX, c[2] - e.clientY) < 40; })) { evt('rage_click', { sel: e.target ? sel(e.target) : '' }); clickHist = []; }
    if (!el) return;
    if (el.dataset && el.dataset.rastroEvent) { var pr = tryv(function () { return JSON.parse(el.dataset.rastroProps || '{}'); }, {}); evt(el.dataset.rastroEvent, pr); }
    var href = el.getAttribute && el.getAttribute('href');
    evt('click', { sel: sel(el), text: masked(el) ? '' : (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60), href: href ? href.split('?')[0].slice(0, 200) : undefined, x: Math.round(e.pageX), y: Math.round(e.pageY), vw: innerWidth });
  }, true);
  addEventListener('scroll', function () {
    var h = Math.max(1, document.documentElement.scrollHeight - innerHeight), p = Math.min(100, Math.round(scrollY / h * 100));
    if (p > scrollMax) { scrollMax = p; [25, 50, 75, 90].forEach(function (m) { if (p >= m && !marks[m]) { marks[m] = 1; evt('scroll', { depth: m }); } }); }
    lastAct = now();
  }, { passive: true });
  ['mousemove', 'keydown', 'touchstart'].forEach(function (k) { addEventListener(k, function () { lastAct = now(); }, { passive: true, capture: true }); });
  setInterval(function () { var t = now(); if (document.visibilityState === 'visible' && t - lastAct < 15000) engaged += t - lastTick; lastTick = t; }, 1000);
  document.addEventListener('focusin', function (e) { var f = e.target && e.target.form; if (!f) return; var k = f.id || f.name || sel(f); if (!formsStarted[k]) { formsStarted[k] = now(); evt('form_start', { form: k }); } }, true);
  document.addEventListener('submit', function (e) { var f = e.target, k = f.id || f.name || sel(f); evt('form_submit', { form: k, fields: [].map.call(f.elements, function (x) { return x.name; }).filter(Boolean).slice(0, 30), ms: formsStarted[k] ? now() - formsStarted[k] : null }); }, true);
  addEventListener('error', function (e) { if (errs++ < 5 && e.message) evt('js_error', { msg: String(e.message).slice(0, 200), src: String(e.filename || '').split('?')[0].slice(-120), line: e.lineno }); });
  function leave() { evt('page_leave', { engagedMs: engaged, scroll: scrollMax, behavior: behavior() }); flush(true); Replay.flush(true); }
  addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { flush(true); Replay.flush(true); } });
  ['pushState', 'replaceState'].forEach(function (m) { var o = history[m]; history[m] = function () { var r = o.apply(this, arguments); setTimeout(function () { if (location.pathname !== st.lastPath) { st.lastPath = location.pathname; leave(); st.pageId = rid(12); scrollMax = 0; marks = {}; engaged = 0; pageView(); Replay.restart(); } }, 0); return r; }; });
  addEventListener('popstate', function () { st.pageId = rid(12); pageView(); Replay.restart(); });

  /* ---------- replay de sessão (mascarado) ---------- */
  var Replay = (function () {
    var on = false, buf = [], seq = 0, base = 0, mo = null, lastSnap = '', snaps = 0, timer = null, deb = null, last = 0;
    var SENS = /pass|senha|card|cart(a|ã)o|cc-|cvv|cvc|cpf|cnpj|rg\b|token|secret|pin\b|iban|conta|agencia|agência/i;
    function sensitive(el) { return el.type === 'password' || SENS.test((el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '') + ' ' + (el.placeholder || '')); }
    function fields(root) { return root.querySelectorAll('input,textarea,select'); }
    function snapshot() {
      var clone = document.documentElement.cloneNode(true);
      [].forEach.call(clone.querySelectorAll('script,noscript,object,embed,#rastro-consent-host,link[rel=preload],link[rel=modulepreload],link[rel=prefetch]'), function (e) { e.remove(); });
      [].forEach.call(clone.querySelectorAll('iframe'), function (e) { var d = document.createElement('div'); d.setAttribute('style', 'background:#eee;border:1px dashed #999;width:' + (e.width || 300) + 'px;height:' + (e.height || 150) + 'px'); e.replaceWith(d); });
      var live = fields(document), cl = fields(clone);
      for (var i = 0; i < live.length; i++) {
        var a = live[i], c = cl[i]; if (!c) continue;
        if (a.type === 'checkbox' || a.type === 'radio') { if (a.checked) c.setAttribute('checked', ''); else c.removeAttribute('checked'); continue; }
        var v = a.value || '', m = sensitive(a) ? (v ? '••••••' : '') : v.replace(/\S/g, '•').slice(0, 40);
        if (c.tagName === 'TEXTAREA') c.textContent = m; else if (c.tagName === 'SELECT') {} else c.setAttribute('value', m);
      }
      [].forEach.call(clone.querySelectorAll('[data-rastro-mask]'), function (e) { e.textContent = e.textContent.replace(/\S/g, '•'); });
      [].forEach.call(clone.querySelectorAll('*'), function (e) { for (var j = e.attributes.length - 1; j >= 0; j--) { var n = e.attributes[j].name; if (/^on/i.test(n) || (/^(href|src|action|formaction)$/i.test(n) && /^\s*javascript:/i.test(e.attributes[j].value))) e.removeAttribute(n); } });
      var head = clone.querySelector('head'); if (head) { var b = document.createElement('base'); b.setAttribute('href', location.href); head.insertBefore(b, head.firstChild); }
      return '<!DOCTYPE html>' + clone.outerHTML;
    }
    function push(e) { if (!on) return; buf.push(e); if (buf.length > 400) flush(); }
    function t() { return Math.round(performance.now() - base); }
    function snap(force) {
      var h = snapshot(), k = fnv(h) + h.length;
      if (!force && k === lastSnap) return; lastSnap = k;
      if (h.length > 1500000 || snaps > 80) { push(['note', t(), 'snapshot omitido (tamanho/limite)']); return; }
      snaps++; push(['s', t(), h, scrollX, scrollY, innerWidth, innerHeight]);
    }
    var hMove = function (e) { var n = performance.now(); if (n - last < 50) return; last = n; push(['m', t(), e.clientX, e.clientY]); };
    var hClick = function (e) { push(['c', t(), e.clientX, e.clientY]); };
    var hScroll = function (e) { var tg = e.target; if (tg === document || tg === document.documentElement || tg === window) push(['sc', t(), Math.round(scrollX), Math.round(scrollY)]); };
    var hResize = function () { push(['r', t(), innerWidth, innerHeight]); };
    var hInput = function (e) { var el = e.target; if (!el || !el.matches || !el.matches('input,textarea,select')) return; var idx = [].indexOf.call(fields(document), el); if (idx < 0) return; if (el.type === 'checkbox' || el.type === 'radio') push(['k', t(), idx, el.checked ? 1 : 0]); else push(['i', t(), idx, sensitive(el) ? (el.value ? '••••••' : '') : (el.value || '').replace(/\S/g, '•').slice(0, 40)]); };
    var hVis = function () { push(['v', t(), document.visibilityState]); };
    function start() {
      if (on || !can('replay') || !st.sessionId) return;
      if (CFG.replaySample < 1) { var k = 'rastro_rs_' + st.sessionId, d = SS.get(k); if (d == null) { d = Math.random() < CFG.replaySample ? '1' : '0'; SS.set(k, d); } if (d !== '1') return; }
      on = true; base = performance.now(); seq = 0; buf = []; snaps = 0; lastSnap = '';
      snap(true);
      addEventListener('pointermove', hMove, { passive: true, capture: true }); addEventListener('pointerdown', hClick, { passive: true, capture: true });
      addEventListener('scroll', hScroll, { passive: true, capture: true }); addEventListener('resize', hResize); document.addEventListener('input', hInput, true); document.addEventListener('change', hInput, true); document.addEventListener('visibilitychange', hVis);
      mo = new MutationObserver(function (list) { if (list.every(function (m) { return m.target && m.target.id === 'rastro-consent-host'; })) return; clearTimeout(deb); deb = setTimeout(function () { snap(false); }, 400); });
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
      timer = setInterval(flush, 5000);
    }
    function stop() { if (!on) return; flush(); on = false; if (mo) mo.disconnect(); clearInterval(timer); removeEventListener('pointermove', hMove, true); removeEventListener('pointerdown', hClick, true); removeEventListener('scroll', hScroll, true); removeEventListener('resize', hResize); document.removeEventListener('input', hInput, true); document.removeEventListener('change', hInput, true); document.removeEventListener('visibilitychange', hVis); }
    function flush(beacon) {
      if (!buf.length || !st.deviceId) return;
      var ev = buf.splice(0); var body = { site: CFG.site, deviceId: st.deviceId, sessionId: st.sessionId, pageId: st.pageId, path: location.pathname, seq: seq++, events: ev };
      var size = JSON.stringify(body).length;
      post('/replay', body, beacon && size < 60000);
    }
    return { start: start, stop: stop, flush: flush, restart: function () { if (on) { stop(); start(); } } };
  })();

  /* ---------- API pública ---------- */
  var api = {
    __v: '1.0.0',
    ready: ready,
    track: function (name, props) { evt(name, props); },
    page: pageView,
    flush: flush,
    identify: function (userId, traits) {
      if (!userId) return Promise.resolve(null);
      st.userId = String(userId).slice(0, 80); LS.set('_ruid', st.userId);
      var email = traits && traits.email ? String(traits.email).trim().toLowerCase() : '';
      return ready.then(function () { return email && window.crypto && crypto.subtle ? sha256full(email) : ''; }).then(function (eh) {
        return post('/link', { site: CFG.site, deviceId: st.deviceId, sessionId: st.sessionId, userId: st.userId, emailHash: eh || undefined });
      });
    },
    logout: function () { st.userId = null; LS.del('_ruid'); },
    risk: function (context) {
      return ready.then(function () { return post('/risk', { site: CFG.site, deviceId: st.deviceId, sessionId: st.sessionId, userId: st.userId, context: context || {}, behavior: behavior() }); })
        .then(function (r) { return r || { score: null, level: 'indisponível', decision: 'revisar', reasons: ['servidor indisponível'] }; });
    },
    visitor: function () { return ready.then(function () { return { deviceId: st.deviceId, sessionId: st.sessionId, userId: st.userId, method: st.method }; }); },
    consent: { get: function () { return consent; }, set: setConsent, open: openBanner },
    behavior: behavior
  };
  window.Rastro = api;
  /* fila de chamadas feitas antes do SDK carregar: window.rastroq.push(['track','evento',{...}]) */
  var pre = window.rastroq; window.rastroq = { push: function (c) { try { var f = api[c[0]]; if (typeof f === 'function') f.apply(api, c.slice(1)); } catch (e) {} } };
  if (Array.isArray(pre)) pre.forEach(window.rastroq.push);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
