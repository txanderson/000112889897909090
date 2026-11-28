/* Rastro — painel. Todo dado vindo da API é escapado antes de virar HTML. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var esc = function (v) { return String(v == null ? '—' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var nf = new Intl.NumberFormat('pt-BR'), brl = function (v) { return (+v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  var dt = function (t) { return t ? new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'; };
  var hm = function (t) { return new Date(t).toLocaleTimeString('pt-BR'); };
  var ago = function (t) { var s = (Date.now() - t) / 1000; return s < 60 ? 'agora' : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' d'; };
  var rk = function (n) { n = +n || 0; return '<span class="rk ' + (n >= 70 ? 'hi' : n >= 35 ? 'mid' : 'lo') + '">' + n + '</span>'; };
  var short = function (id) { return id ? esc(String(id).slice(0, 8)) : '—'; };
  var toast = function (m) { var t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('on'); }, 2400); };
  var days = function () { return $('#days').value; };

  function api(path, opt) {
    opt = opt || {}; opt.credentials = 'same-origin'; opt.headers = Object.assign({ 'X-Rastro': '1' }, opt.headers || {});
    return fetch(path, opt).then(function (r) {
      if (r.status === 401) { showLogin(); throw new Error('auth'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#tok').focus(); }
  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('#tok').value.trim() }) })
      .then(function (r) { if (!r.ok) throw 0; $('#login').hidden = true; $('#app').hidden = false; route(); })
      .catch(function () { $('#loginErr').textContent = 'Token inválido.'; });
  });
  $('#logout').onclick = function () { fetch('/api/logout', { method: 'POST' }).then(showLogin); };

  /* ---------- rotas ---------- */
  var VIEWS = ['visao', 'dispositivos', 'sessoes', 'risco', 'aovivo'], liveT = null;
  function route() {
    var v = (location.hash || '#visao').slice(1); if (VIEWS.indexOf(v) < 0) v = 'visao';
    VIEWS.forEach(function (x) { $('#v-' + x).hidden = x !== v; });
    $$('.tabs a').forEach(function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + v); });
    clearInterval(liveT);
    ({ visao: loadOverview, dispositivos: loadDevices, sessoes: loadSessions, risco: loadRisk, aovivo: startLive })[v]();
  }
  addEventListener('hashchange', route);
  $('#days').onchange = route; $('#refresh').onclick = route;

  /* ---------- visão geral ---------- */
  var dailyData = [];
  function loadOverview() {
    api('/api/overview?days=' + days()).then(function (d) {
      var k = d.kpi, conv = k.sessions ? (k.conv / k.sessions * 100) : 0;
      var K = [
        ['Visitantes únicos', nf.format(k.visitors), nf.format(k.newDevices) + ' novos · ' + nf.format(k.returning) + ' recorrentes'],
        ['Sessões', nf.format(k.sessions), nf.format(k.pages) + ' páginas · rejeição ' + (k.sessions ? Math.round(k.bounce / k.sessions * 100) : 0) + '%'],
        ['Conversões', nf.format(k.conv), conv.toFixed(1).replace('.', ',') + '% das sessões'],
        ['Receita', brl(k.revenue), k.conv ? 'ticket médio ' + brl(k.revenue / k.conv) : '—'],
        ['Reconhecidos sem cookie', nf.format(k.recovered), 'pelo fingerprint'],
        ['Sessões de alto risco', nf.format(k.high || 0), nf.format(k.mid || 0) + ' de risco médio', (k.high || 0) > 0],
        ['Gravações', nf.format(k.replays || 0), 'sessões com replay'],
        ['Risco médio', Math.round(k.avgRisk), 'de 0 a 100']
      ];
      $('#kpis').innerHTML = K.map(function (x) { return '<div class="kpi' + (x[3] ? ' alert' : '') + '"><small>' + esc(x[0]) + '</small><b>' + esc(x[1]) + '</b><span class="sub">' + esc(x[2]) + '</span></div>'; }).join('');
      dailyData = d.daily; drawDaily();
      var top = d.funnel[0] ? d.funnel[0].n || 1 : 1;
      $('#funnel').innerHTML = '<div class="funnel">' + d.funnel.map(function (f, i) { var p = f.n / top * 100, prev = i ? d.funnel[i - 1].n : 0; return '<div class="hrow"><span>' + esc(f.label) + '</span><div class="hbar"><span style="width:' + p.toFixed(1) + '%"></span></div><span class="num">' + nf.format(f.n) + (i && prev ? ' <small>' + Math.round(f.n / prev * 100) + '%</small>' : '') + '</span></div>'; }).join('') + '</div>';
      var mt = d.methods.reduce(function (s, m) { return s + m.n; }, 0) || 1, ML = { 'cookie-servidor': 'Cookie do servidor', armazenamento: 'Armazenamento local', 'fingerprint-exato': 'Fingerprint exato', 'fingerprint-difuso': 'Fingerprint aproximado', novo: 'Novo dispositivo' };
      $('#methods').innerHTML = d.methods.length ? d.methods.map(function (m) { return '<div class="hrow"><span>' + esc(ML[m.m] || m.m) + '</span><div class="hbar"><span style="width:' + (m.n / mt * 100).toFixed(1) + '%"></span></div><span class="num">' + nf.format(m.n) + '</span></div>'; }).join('') : '<p class="empty">Sem dados.</p>';
      $('#sources').innerHTML = '<thead><tr><th>Origem</th><th class="num">Sessões</th><th class="num">Conv.</th></tr></thead><tbody>' + (d.sources.map(function (s) { return '<tr><td>' + esc(s.src) + '</td><td class="num">' + nf.format(s.n) + '</td><td class="num">' + nf.format(s.conv || 0) + '</td></tr>'; }).join('') || '<tr><td colspan="3" class="empty">Sem dados.</td></tr>') + '</tbody>';
      $('#pages').innerHTML = '<thead><tr><th>Página</th><th class="num">Visualizações</th></tr></thead><tbody>' + (d.pages.map(function (s) { return '<tr><td class="mono">' + esc(s.path) + '</td><td class="num">' + nf.format(s.n) + '</td></tr>'; }).join('') || '<tr><td colspan="2" class="empty">Sem dados.</td></tr>') + '</tbody>';
      var bt = d.browsers.reduce(function (s, m) { return s + m.n; }, 0) || 1;
      $('#browsers').innerHTML = d.browsers.map(function (b) { return '<div class="hrow"><span>' + esc(b.browser + ' · ' + b.os) + '</span><div class="hbar"><span style="width:' + (b.n / bt * 100).toFixed(1) + '%"></span></div><span class="num">' + nf.format(b.n) + '</span></div>'; }).join('') || '<p class="empty">Sem dados.</p>';
    }).catch(function () {});
  }
  var dsvg = $('#daily');
  function drawDaily() {
    var W = dsvg.clientWidth, Hh = dsvg.clientHeight; if (!W || !Hh) return;
    var d = dailyData, pad = { l: 36, r: 10, t: 10, b: 26 };
    if (!d.length) { dsvg.innerHTML = '<text x="' + W / 2 + '" y="' + Hh / 2 + '" text-anchor="middle" class="axl">Sem sessões no período</text>'; return; }
    var max = Math.max.apply(null, d.map(function (x) { return x.sessions; }).concat([1])), iw = W - pad.l - pad.r, ih = Hh - pad.t - pad.b, bw = iw / d.length;
    var o = '';
    [0, .5, 1].forEach(function (f) { var y = pad.t + ih - ih * f; o += '<line class="ax" x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + y + '" y2="' + y + '"/><text class="axl" x="' + (pad.l - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + Math.round(max * f) + '</text>'; });
    d.forEach(function (x, i) {
      var h1 = ih * x.sessions / max, h2 = ih * x.visitors / max, X = pad.l + i * bw + bw * .15, w = Math.max(2, bw * .7);
      o += '<rect class="b2" x="' + X + '" y="' + (pad.t + ih - h1) + '" width="' + w + '" height="' + h1 + '"><title>' + esc(x.d + ': ' + x.sessions + ' sessões') + '</title></rect>';
      o += '<rect class="b1" x="' + (X + w * .25) + '" y="' + (pad.t + ih - h2) + '" width="' + w * .5 + '" height="' + h2 + '"><title>' + esc(x.d + ': ' + x.visitors + ' visitantes') + '</title></rect>';
      if (d.length <= 14 || i % Math.ceil(d.length / 10) === 0) o += '<text class="axl" x="' + (X + w / 2) + '" y="' + (Hh - 8) + '" text-anchor="middle">' + esc(x.d.slice(8) + '/' + x.d.slice(5, 7)) + '</text>';
    });
    dsvg.innerHTML = o;
  }
  var ro = new ResizeObserver(drawDaily); ro.observe(dsvg);

  /* ---------- dispositivos ---------- */
  var dqT = null;
  $('#dq').addEventListener('input', function () { clearTimeout(dqT); dqT = setTimeout(loadDevices, 250); });
  function loadDevices() {
    api('/api/devices?limit=300&q=' + encodeURIComponent($('#dq').value.trim())).then(function (d) {
      $('#devs').innerHTML = '<thead><tr><th>Dispositivo</th><th>Navegador · SO</th><th>GPU</th><th class="num">Visitas</th><th class="num">Sessões</th><th class="num">Contas</th><th>Reconhecimento</th><th class="num">Risco</th><th>Último acesso</th></tr></thead><tbody>' +
        (d.rows.map(function (r) { return '<tr data-dev="' + esc(r.id) + '"><td class="mono">' + short(r.id) + '</td><td>' + esc(r.browser + ' · ' + r.os) + '</td><td class="mut">' + esc(String(r.gpu || '').split('|').pop().trim().slice(0, 40)) + '</td><td class="num">' + nf.format(r.visits) + '</td><td class="num">' + nf.format(r.sessions) + '</td><td class="num">' + (r.accounts > 1 ? '<b style="color:var(--bad)">' + r.accounts + '</b>' : r.accounts) + '</td><td>' + methodTag(r.last_method) + (r.recovered ? ' <span class="tag fp">' + r.recovered + '× sem cookie</span>' : '') + '</td><td class="num">' + rk(r.risk) + '</td><td>' + esc(ago(r.last_seen)) + '</td></tr>'; }).join('') || '<tr><td colspan="9" class="empty">Nenhum dispositivo.</td></tr>') + '</tbody>';
    }).catch(function () {});
  }
  function methodTag(m) { m = String(m || ''); return '<span class="tag' + (/fingerprint/.test(m) ? ' fp' : '') + '">' + esc(m.replace('armazenamento:', 'armaz.: ')) + '</span>'; }
  document.addEventListener('click', function (e) {
    var tr = e.target.closest('[data-dev]'); if (tr && !e.target.closest('button')) { e.preventDefault(); openDevice(tr.dataset.dev); return; }
    var ts = e.target.closest('[data-ses]'); if (ts && !e.target.closest('button')) { e.preventDefault(); openSession(ts.dataset.ses); return; }
    var rp = e.target.closest('[data-replay]'); if (rp) { openPlayer(rp.dataset.replay, rp.dataset.page); }
  });

  var CL = { ua: 'User agent', uach: 'Client Hints', platform: 'Plataforma', langs: 'Idiomas', tz: 'Fuso | offsets', intl: 'Intl', screen: 'Tela', hw: 'Núcleos | memória | toque', canvas: 'Canvas (hash)', gpu: 'GPU', webgl: 'WebGL (hash)', audio: 'Áudio', fonts: 'Fontes', math: 'Matemática', media: 'Codecs', plugins: 'Plugins', prefs: 'Preferências CSS' };
  var SL = { webdriver: 'webdriver', headlessUA: 'UA headless', noChromeObj: 'Chrome sem window.chrome', noPlugins: 'sem plugins', softwareGPU: 'GPU por software', canvasNoise: 'ruído no canvas', privateMode: 'janela anônima provável', screenLie: 'tela falsificada', outerZero: 'janela sem moldura', gpc: 'GPC ativo' };
  function openDrawer(title, html) { $('#dTitle').textContent = title; $('#dBody').innerHTML = html; $('#drawer').hidden = false; $('#dClose').focus(); }
  $('#dClose').onclick = function () { $('#drawer').hidden = true; };
  addEventListener('keydown', function (e) { if (e.key === 'Escape') { if (!$('#player').hidden) closePlayer(); else if (!$('#confirm').hidden) $('#confirm').hidden = true; else $('#drawer').hidden = true; } });

  function openDevice(id) {
    api('/api/device/' + id).then(function (d) {
      var v = d.device, sig = v.signals || {}, comp = v.components || {};
      var flags = Object.keys(SL).filter(function (k) { return sig[k]; }).map(function (k) { return SL[k]; }).concat((sig.lies || []).map(function (l) { return 'API adulterada: ' + l; }), (sig.automationGlobals || []).map(function (g) { return 'automação: ' + g; }), (sig.workerMismatch || []).length ? ['diverge no Worker: ' + sig.workerMismatch.join(', ')] : []);
      var h = '<dl class="kv"><dt>ID</dt><dd class="mono">' + esc(v.id) + '</dd><dt>Risco atual</dt><dd>' + rk(v.risk) + '</dd><dt>Primeira visita</dt><dd>' + esc(dt(v.first_seen)) + '</dd><dt>Última visita</dt><dd>' + esc(dt(v.last_seen)) + '</dd><dt>Visitas · sessões</dt><dd>' + nf.format(v.visits) + ' · ' + nf.format(v.sessions) + '</dd><dt>Navegador · SO</dt><dd>' + esc(v.browser + ' · ' + v.os) + '</dd><dt>Rede</dt><dd class="mono">' + esc(v.ip_prefix) + '</dd></dl>' +
        '<div class="row" style="margin-top:12px"><button class="btn sm" id="exp">Exportar dados (LGPD)</button><button class="btn sm danger" id="del">Apagar tudo deste dispositivo</button></div>' +
        '<h3>Sinais</h3>' + (flags.length ? '<ul class="reasons">' + flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '<p class="mut">Nenhum sinal suspeito.</p>') +
        '<h3>Contas vinculadas (' + d.links.length + ')</h3>' + (d.links.length ? '<table class="tbl"><thead><tr><th>Conta</th><th>Primeiro</th><th>Último</th><th class="num">Logins</th></tr></thead><tbody>' + d.links.map(function (l) { return '<tr><td class="mono">' + esc(l.user_id) + (l.has_email ? ' <span class="tag">e-mail (hash)</span>' : '') + '</td><td>' + esc(dt(l.first)) + '</td><td>' + esc(dt(l.last)) + '</td><td class="num">' + l.logins + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="mut">Nenhuma.</p>') +
        (d.related.length ? '<h3>Outros dispositivos das mesmas contas</h3><p>' + d.related.map(function (r) { return '<a href="#" class="mono" data-dev="' + esc(r) + '">' + short(r) + '</a>'; }).join(' · ') + '</p>' : '') +
        '<h3>Fingerprint</h3><dl class="kv">' + Object.keys(CL).filter(function (k) { return comp[k] != null && comp[k] !== ''; }).map(function (k) { var val = String(comp[k]); return '<dt>' + esc(CL[k]) + '</dt><dd class="mono">' + esc(val.length > 300 ? val.slice(0, 300) + '…' : val) + '</dd>'; }).join('') + '</dl>' +
        '<h3>Histórico de reconhecimento</h3><table class="tbl"><thead><tr><th>Quando</th><th>Método</th><th class="num">Confiança</th><th>Armazenamentos com ID</th></tr></thead><tbody>' + d.history.map(function (x) { return '<tr><td>' + esc(dt(x.ts)) + '</td><td>' + methodTag(x.method) + '</td><td class="num">' + Math.round(x.confidence * 100) + '%</td><td class="mut">' + esc(x.storage || 'nenhum') + '</td></tr>'; }).join('') + '</tbody></table>' +
        '<h3>Sessões</h3>' + sessTable(d.sessions, true);
      openDrawer('Dispositivo ' + v.id.slice(0, 8), h);
      $('#exp').onclick = function () { api('/api/export/' + id).then(function (j) { var u = URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' })), a = document.createElement('a'); a.href = u; a.download = 'rastro-' + id + '.json'; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000); }); };
      $('#del').onclick = function () { ask('Apagar este dispositivo?', 'Remove o dispositivo, todas as sessões, eventos, gravações e vínculos com contas. Não dá para desfazer.', 'Apagar', function () { api('/api/device/' + id, { method: 'DELETE' }).then(function (r) { $('#drawer').hidden = true; toast('Apagado: ' + r.deleted.sessions + ' sessões, ' + r.deleted.events + ' eventos'); route(); }); }); };
    }).catch(function () {});
  }
  function ask(t, txt, yes, fn) { $('#cTitle').textContent = t; $('#cText').textContent = txt; $('#cYes').textContent = yes; $('#confirm').hidden = false; $('#cNo').focus(); $('#cYes').onclick = function () { $('#confirm').hidden = true; fn(); }; $('#cNo').onclick = function () { $('#confirm').hidden = true; }; }

  /* ---------- sessões ---------- */
  function sessTable(rows, compact) {
    return '<div class="scroll"><table class="tbl hover"><thead><tr><th>Início</th>' + (compact ? '' : '<th>Dispositivo</th><th>Navegador</th>') + '<th>Conta</th><th>Origem</th><th class="num">Páginas</th><th>Conversão</th><th class="num">Risco</th><th>Replay</th></tr></thead><tbody>' +
      (rows.map(function (s) { return '<tr data-ses="' + esc(s.id) + '"><td>' + esc(dt(s.started)) + '</td>' + (compact ? '' : '<td class="mono">' + short(s.device_id) + '</td><td class="mut">' + esc((s.browser || '') + ' · ' + (s.os || '')) + '</td>') + '<td class="mono">' + esc(s.user_id || '—') + '</td><td>' + esc(s.utm_source || s.referrer || '(direto)') + '</td><td class="num">' + nf.format(s.pages) + '</td><td>' + (s.converted ? '<b style="color:var(--good)">' + esc(brl(s.revenue)) + '</b>' : '—') + '</td><td class="num">' + rk(s.risk) + '</td><td>' + (s.replay ? '<button class="btn sm" data-replay="' + esc(s.id) + '">▶ Assistir</button>' : '—') + '</td></tr>'; }).join('') || '<tr><td colspan="9" class="empty">Nenhuma sessão.</td></tr>') + '</tbody></table></div>';
  }
  $('#onlyReplay').onchange = loadSessions;
  function loadSessions() { api('/api/sessions?limit=300&days=' + days()).then(function (d) { var rows = $('#onlyReplay').checked ? d.rows.filter(function (r) { return r.replay; }) : d.rows; $('#sess').outerHTML = '<div id="sess">' + sessTable(rows) + '</div>'; }).catch(function () {}); }
  var EV = { page_view: 'Abriu página', click: 'Clique', scroll: 'Rolou', view_item: 'Viu produto', add_to_cart: 'Adicionou ao carrinho', remove_from_cart: 'Removeu do carrinho', view_cart: 'Viu carrinho', begin_checkout: 'Iniciou checkout', purchase: 'Comprou', form_start: 'Começou formulário', form_submit: 'Enviou formulário', page_leave: 'Saiu da página', rage_click: 'Clique de raiva', js_error: 'Erro JS', login: 'Login', logout: 'Logout', risk_check: 'Análise de risco', challenge_passed: 'Passou no desafio', payment_blocked: 'Pagamento bloqueado', select_item: 'Escolheu produto' };
  function evDesc(e) {
    var p = e.props || {};
    switch (e.type) {
      case 'page_view': return (p.title || '') + (p.attr && Object.keys(p.attr).length ? ' · ' + Object.keys(p.attr).map(function (k) { return k + '=' + p.attr[k]; }).join(' ') : '');
      case 'click': return (p.text ? '“' + p.text + '” ' : '') + (p.sel || '');
      case 'scroll': return p.depth + '%';
      case 'page_leave': return 'tempo ativo ' + Math.round((p.engagedMs || 0) / 1000) + ' s · rolagem ' + (p.scroll || 0) + '%';
      case 'purchase': return brl(p.value) + ' · pedido ' + (p.orderId || '') + ' · ' + (p.payment || '');
      case 'risk_check': return (p.action || '') + ' · risco ' + p.score + ' (' + p.level + ')';
      default: var s = JSON.stringify(p); return s === '{}' ? '' : s.slice(0, 160);
    }
  }
  function openSession(id) {
    api('/api/session/' + id).then(function (d) {
      var s = d.session, b = s.behavior;
      var h = '<dl class="kv"><dt>Sessão</dt><dd class="mono">' + esc(s.id) + '</dd><dt>Dispositivo</dt><dd><a href="#" class="mono" data-dev="' + esc(s.device_id) + '">' + short(s.device_id) + '</a></dd><dt>Conta</dt><dd class="mono">' + esc(s.user_id || '—') + '</dd><dt>Período</dt><dd>' + esc(dt(s.started)) + ' → ' + esc(hm(s.last)) + '</dd><dt>Origem</dt><dd>' + esc([s.utm_source, s.utm_medium, s.utm_campaign].filter(Boolean).join(' / ') || s.referrer || '(direto)') + '</dd><dt>Entrada</dt><dd class="mono">' + esc(s.landing) + '</dd><dt>Rede</dt><dd class="mono">' + esc(s.ip_prefix) + '</dd><dt>Consentimento</dt><dd>' + esc(s.consent ? 'estatísticas ' + (s.consent.analytics ? 'sim' : 'não') + ' · gravação ' + (s.consent.replay ? 'sim' : 'não') + (s.consent.gpc ? ' · GPC' : '') : 'não respondido') + '</dd></dl>' +
        '<h3>Risco ' + rk(s.risk) + ' ' + esc(s.risk_level || '') + '</h3>' + ((s.risk_reasons || []).length ? '<ul class="reasons">' + s.risk_reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' : '<p class="mut">Nenhum sinal.</p>') +
        (b ? '<h3>Comportamento</h3><dl class="kv"><dt>Movimentos do ponteiro</dt><dd>' + b.moves + ' · variação de velocidade ' + b.speedCV + ' · retidão ' + b.straight + '</dd><dt>Teclas</dt><dd>' + b.keys + ' · pressão média ' + b.dwell + ' ms · variação do ritmo ' + b.flightCV + '</dd><dt>Cliques · toques</dt><dd>' + b.clicks + ' · ' + b.touches + '</dd><dt>Colagens</dt><dd>' + b.pasted + '</dd><dt>Eventos sintéticos</dt><dd>' + b.untrusted + '</dd><dt>1ª interação</dt><dd>' + (b.firstMs ? (b.firstMs / 1000).toFixed(1) + ' s' : '—') + '</dd></dl>' : '') +
        (d.pages.length ? '<h3>Gravações</h3><p>' + d.pages.map(function (p) { return '<button class="btn sm" data-replay="' + esc(s.id) + '" data-page="' + esc(p.page_id) + '">▶ ' + esc(p.path) + ' <span class="mut">(' + Math.round(p.bytes / 1024) + ' KB)</span></button>'; }).join(' ') + '</p>' : '') +
        '<h3>Linha do tempo (' + d.events.length + ' eventos)</h3><ul class="timeline">' + d.events.map(function (e) { return '<li><span class="mono">' + esc(hm(e.ts)) + '</span><span class="ty">' + esc(EV[e.type] || e.type) + '</span><span class="pp">' + esc(evDesc(e)) + ' <span class="mono">' + esc(e.path || '') + '</span></span></li>'; }).join('') + '</ul>';
      openDrawer('Sessão de ' + dt(s.started), h);
    }).catch(function () {});
  }

  /* ---------- risco ---------- */
  function loadRisk() {
    api('/api/sessions?minRisk=35&limit=200&days=' + days()).then(function (d) {
      $('#riskList').innerHTML = d.rows.map(function (s) { var rs = []; try { rs = JSON.parse(s.risk_reasons || '[]'); } catch (e) {} return '<div class="rcard" data-ses="' + esc(s.id) + '">' + rk(s.risk) + '<div><b>' + esc(dt(s.started)) + '</b> · dispositivo <span class="mono">' + short(s.device_id) + '</span>' + (s.user_id ? ' · conta <span class="mono">' + esc(s.user_id) + '</span>' : '') + '<ul class="reasons">' + rs.slice(0, 5).map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul></div><span class="mut">' + esc((s.browser || '') + ' · ' + (s.os || '')) + '</span></div>'; }).join('') || '<p class="empty">Nenhuma sessão de risco no período.</p>';
    }).catch(function () {});
  }

  /* ---------- ao vivo ---------- */
  var lastId = 0;
  function startLive() { lastId = 0; $('#live').innerHTML = ''; pull(); liveT = setInterval(pull, 3000); }
  function pull() {
    api('/api/live?after=' + lastId).then(function (d) {
      if (!d.rows.length) return; lastId = d.rows[0].id;
      var html = d.rows.map(function (e) { return '<li class="new" data-ses="' + esc(e.session_id) + '"><span class="mono">' + esc(hm(e.ts)) + '</span><b>' + esc(EV[e.type] || e.type) + '</b><span class="mono mut">' + short(e.device_id) + (e.user_id ? ' · ' + esc(e.user_id) : '') + '</span><span class="mut">' + esc(evDesc(e)) + ' ' + esc(e.path || '') + '</span></li>'; }).join('');
      $('#live').insertAdjacentHTML('afterbegin', html);
      $$('#live li').slice(300).forEach(function (li) { li.remove(); });
    }).catch(function () {});
  }

  /* ---------- player de replay ---------- */
  var P = { ev: [], dur: 0, t: 0, playing: false, snapIdx: -1, raf: 0, last: 0, w: 1280, h: 800, ses: null };
  function openPlayer(sid, pageId) {
    api('/api/session/' + sid).then(function (d) {
      if (!d.pages.length) { toast('Sessão sem gravação'); return; }
      P.ses = sid;
      $('#pPage').innerHTML = d.pages.map(function (p, i) { return '<option value="' + esc(p.page_id) + '">' + (i + 1) + '. ' + esc(p.path) + ' · ' + esc(hm(p.ts)) + '</option>'; }).join('');
      if (pageId) $('#pPage').value = pageId;
      $('#player').hidden = false; loadPage($('#pPage').value);
    });
  }
  $('#pPage').onchange = function () { loadPage(this.value); };
  function loadPage(pid) {
    pause();
    api('/api/replay/' + P.ses + '?page=' + pid).then(function (d) {
      P.ev = d.events.filter(Array.isArray).sort(function (a, b) { return a[1] - b[1]; });
      P.dur = P.ev.length ? P.ev[P.ev.length - 1][1] : 0; P.t = 0; P.snapIdx = -1;
      var s = P.ev.find(function (e) { return e[0] === 's'; }); if (s) { P.w = s[5] || 1280; P.h = s[6] || 800; }
      var lastK = '', lastT = -1e9, items = [];
      P.ev.forEach(function (e) { var L = { c: 'clique', i: 'digitação', k: 'marcou opção', s: 'mudança na página', r: 'redimensionou', v: 'aba ' + e[2], note: e[2] }[e[0]]; if (!L) return; if (L === lastK && e[1] - lastT < 2000) { lastT = e[1]; return; } lastK = L; lastT = e[1]; items.push('<li data-t="' + e[1] + '">' + fmt(e[1]) + ' ' + esc(L) + '</li>'); });
      $('#pLog').innerHTML = items.join('');
      layout(); render(true);
    });
  }
  $('#pLog').onclick = function (e) { var li = e.target.closest('li'); if (li) { P.t = +li.dataset.t; render(true); } };
  function fmt(ms) { var s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function layout() {
    var st = $('#pStage'), fr = $('#pFrame'), ifr = $('#pIf');
    var sc = Math.min(1, (st.clientWidth - 24) / P.w, (st.clientHeight - 24) / P.h);
    ifr.style.width = P.w + 'px'; ifr.style.height = P.h + 'px'; fr.style.width = P.w + 'px'; fr.style.height = P.h + 'px';
    fr.style.transform = 'scale(' + sc + ')'; fr.style.marginBottom = (P.h * (sc - 1)) + 'px'; fr.style.marginRight = (P.w * (sc - 1)) + 'px';
  }
  addEventListener('resize', function () { if (!$('#player').hidden) layout(); });
  function applyAfterLoad(doc, upto) {
    var f = doc.querySelectorAll('input,textarea,select'), sx = null, sy = null;
    for (var i = P.snapIdx; i < P.ev.length && P.ev[i][1] <= upto; i++) {
      var e = P.ev[i];
      if (e[0] === 's') { sx = e[3]; sy = e[4]; }
      else if (e[0] === 'i' && f[e[2]]) f[e[2]].value = e[3];
      else if (e[0] === 'k' && f[e[2]]) f[e[2]].checked = !!e[3];
      else if (e[0] === 'sc') { sx = e[2]; sy = e[3]; }
    }
    try { if (sx != null) doc.defaultView.scrollTo(sx, sy); } catch (x) {}
  }
  function render(force) {
    var t = P.t, si = -1, mx = null, my = null;
    for (var i = 0; i < P.ev.length && P.ev[i][1] <= t; i++) { var e = P.ev[i]; if (e[0] === 's') si = i; if (e[0] === 'm' || e[0] === 'c') { mx = e[2]; my = e[3]; } if (e[0] === 'r') { if (P.w !== e[2] || P.h !== e[3]) { P.w = e[2]; P.h = e[3]; layout(); } } }
    if (si < 0) si = P.ev.findIndex(function (e) { return e[0] === 's'; });
    var ifr = $('#pIf');
    if (si >= 0 && si !== P.snapIdx) {
      P.snapIdx = si; var snapT = t;
      ifr.onload = function () { try { applyAfterLoad(ifr.contentDocument, snapT); } catch (x) {} };
      ifr.srcdoc = P.ev[si][2];
    } else if (si >= 0) { try { applyAfterLoad(ifr.contentDocument, t); } catch (x) {} }
    var cur = $('#pCursor'); if (mx != null) { cur.style.left = mx + 'px'; cur.style.top = my + 'px'; cur.hidden = false; } else cur.hidden = true;
    $('#pTime').textContent = fmt(t) + ' / ' + fmt(P.dur);
    $('#pSeek').value = P.dur ? Math.round(t / P.dur * 1000) : 0;
    $$('#pLog li').forEach(function (li) { li.classList.toggle('cur', +li.dataset.t <= t && +li.dataset.t > t - 1500); });
  }
  function ripple(x, y) { var r = document.createElement('div'); r.className = 'ripple'; r.style.left = x + 'px'; r.style.top = y + 'px'; $('#pClicks').appendChild(r); setTimeout(function () { r.remove(); }, 700); }
  function tick(ts) {
    if (!P.playing) return;
    var dtm = (ts - P.last) * +$('#pSpeed').value; P.last = ts;
    var prev = P.t, nt = prev + dtm;
    if ($('#pSkip').checked) { var nx = P.ev.find(function (e) { return e[1] > prev; }); if (nx && nx[1] - prev > 2500) nt = Math.max(nt, nx[1] - 300); }
    P.ev.forEach(function (e) { if (e[0] === 'c' && e[1] > prev && e[1] <= nt) ripple(e[2], e[3]); });
    P.t = Math.min(P.dur, nt); render();
    if (P.t >= P.dur) { pause(); return; }
    P.raf = requestAnimationFrame(tick);
  }
  function play() { if (P.t >= P.dur) P.t = 0; P.playing = true; P.last = performance.now(); $('#pPlay').textContent = 'Pausar'; P.raf = requestAnimationFrame(tick); }
  function pause() { P.playing = false; cancelAnimationFrame(P.raf); $('#pPlay').textContent = 'Reproduzir'; }
  $('#pPlay').onclick = function () { P.playing ? pause() : play(); };
  $('#pSeek').oninput = function () { P.t = this.value / 1000 * P.dur; render(true); };
  function closePlayer() { pause(); $('#player').hidden = true; $('#pIf').srcdoc = ''; }
  $('#pClose').onclick = closePlayer;

  /* ---------- início ---------- */
  api('/api/overview?days=1').then(function () { $('#app').hidden = false; route(); }).catch(function () {});
})();
