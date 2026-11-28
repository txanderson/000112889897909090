/* Loja Aurora — loja fictícia para demonstrar o Rastro. Dados de exemplo. */
(function () {
  'use strict';
  var P = [
    { id: 'a1', name: 'Fone sem fio Aurora Pro', price: 349.9, cat: 'Áudio', hue: 228, desc: 'Cancelamento de ruído ativo, 30 h de bateria e estojo com carga sem fio.' },
    { id: 'a2', name: 'Teclado mecânico Brisa 75%', price: 529.0, cat: 'Periféricos', hue: 12, desc: 'Switches lineares, hot-swap e layout ABNT2.' },
    { id: 'a3', name: 'Mouse ergonômico Vela', price: 189.9, cat: 'Periféricos', hue: 160, desc: 'Sensor de 26 mil DPI, 58 g e cabo trançado.' },
    { id: 'a4', name: 'Monitor 27" Horizonte QHD', price: 1899.0, cat: 'Monitores', hue: 268, desc: 'IPS 165 Hz, HDR400 e suporte com ajuste de altura.' },
    { id: 'a5', name: 'Cabo USB-C 100 W trançado', price: 59.9, cat: 'Acessórios', hue: 40, desc: '2 m, e-marker, 40 Gbps e carga rápida PD.' },
    { id: 'a6', name: 'Webcam 4K Farol', price: 699.0, cat: 'Vídeo', hue: 196, desc: 'Autofoco, HDR e dois microfones com redução de ruído.' }
  ];
  var $ = function (s) { return document.querySelector(s); };
  var brl = function (v) { return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var art = function (p, big) {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + p.hue + ',85%,62%)"/><stop offset="1" stop-color="hsl(' + (p.hue + 40) + ',80%,40%)"/></linearGradient></defs><rect width="400" height="300" fill="hsl(' + p.hue + ',60%,94%)"/><ellipse cx="200" cy="250" rx="120" ry="16" fill="rgba(0,0,0,.12)"/><rect x="110" y="70" width="180" height="160" rx="36" fill="url(#g)"/><rect x="130" y="88" width="80" height="16" rx="8" fill="rgba(255,255,255,.55)"/><circle cx="250" cy="180" r="26" fill="rgba(255,255,255,.35)"/></svg>';
    return '<img alt="' + esc(p.name) + '" src="data:image/svg+xml,' + encodeURIComponent(s) + '"' + (big ? '' : ' loading="lazy"') + '>';
  };
  var cart = { get: function () { try { return JSON.parse(localStorage.getItem('aurora_cart') || '[]'); } catch (e) { return []; } }, set: function (c) { try { localStorage.setItem('aurora_cart', JSON.stringify(c)); } catch (e) {} badge(); } };
  var total = function (c) { return c.reduce(function (s, i) { var p = P.find(function (x) { return x.id === i.id; }); return s + (p ? p.price * i.q : 0); }, 0); };
  function badge() { var n = cart.get().reduce(function (s, i) { return s + i.q; }, 0); var b = $('#cartN'); if (b) b.textContent = n; }
  window.rastroq = window.rastroq || [];
  var later = function (m) { return function () { var a = [m].concat([].slice.call(arguments)); if (window.Rastro) return Rastro[m].apply(Rastro, a.slice(1)); rastroq.push(a); return Promise.resolve(null); }; };
  var waitR = new Promise(function (res) { (function w() { if (window.Rastro) res(window.Rastro); else setTimeout(w, 50); })(); });
  var R = function () { return { track: later('track'), identify: later('identify'), risk: function (c) { return waitR.then(function (r) { return r.risk(c); }); }, ready: waitR.then(function (r) { return r.ready; }) }; };
  var page = document.body.dataset.page;

  if (page === 'home') {
    $('#grid').innerHTML = P.map(function (p) { return '<a class="card" href="produto.html?id=' + p.id + '" data-rastro-event="select_item" data-rastro-props=\'{"id":"' + p.id + '"}\'>' + art(p) + '<span class="cat">' + esc(p.cat) + '</span><b>' + esc(p.name) + '</b><span class="price">' + brl(p.price) + '</span><span class="inst">ou 10× ' + brl(p.price / 10) + ' sem juros</span></a>'; }).join('');
  }
  if (page === 'produto') {
    var id = new URLSearchParams(location.search).get('id'), p = P.find(function (x) { return x.id === id; }) || P[0];
    document.title = p.name + ' | Loja Aurora';
    $('#prod').innerHTML = '<div class="pimg">' + art(p, true) + '</div><div><span class="cat">' + esc(p.cat) + '</span><h1>' + esc(p.name) + '</h1><p class="price big">' + brl(p.price) + '</p><p class="inst">ou 10× ' + brl(p.price / 10) + ' sem juros · Frete grátis</p><p>' + esc(p.desc) + '</p><label class="qty">Quantidade <select id="q"><option>1</option><option>2</option><option>3</option></select></label><div class="row"><button class="btn pri" id="buy">Comprar agora</button><button class="btn" id="add">Adicionar ao carrinho</button></div></div>';
    R().track('view_item', { id: p.id, name: p.name, price: p.price, category: p.cat });
    var addIt = function () { var q = +$('#q').value, c = cart.get(), it = c.find(function (i) { return i.id === p.id; }); if (it) it.q += q; else c.push({ id: p.id, q: q }); cart.set(c); R().track('add_to_cart', { id: p.id, price: p.price, qty: q, value: p.price * q }); };
    $('#add').onclick = function () { addIt(); toast('Adicionado ao carrinho'); };
    $('#buy').onclick = function () { addIt(); location.href = 'carrinho.html'; };
  }
  if (page === 'carrinho') {
    var draw = function () {
      var c = cart.get();
      if (!c.length) { $('#cart').innerHTML = '<p class="empty">Seu carrinho está vazio. <a href="./">Ver produtos</a></p>'; return; }
      $('#cart').innerHTML = '<ul class="lines">' + c.map(function (i) { var p = P.find(function (x) { return x.id === i.id; }); return '<li>' + art(p) + '<span><b>' + esc(p.name) + '</b><br>' + i.q + ' × ' + brl(p.price) + '</span><button class="link" data-rm="' + p.id + '">Remover</button></li>'; }).join('') + '</ul><div class="sum"><span>Total</span><b>' + brl(total(c)) + '</b></div><a class="btn pri" id="go" href="checkout.html">Continuar para pagamento</a>';
      [].forEach.call(document.querySelectorAll('[data-rm]'), function (b) { b.onclick = function () { var id = b.dataset.rm; cart.set(cart.get().filter(function (i) { return i.id !== id; })); R().track('remove_from_cart', { id: id }); draw(); }; });
      $('#go').onclick = function () { R().track('begin_checkout', { value: total(c), items: c.length }); };
    };
    R().track('view_cart', { value: total(cart.get()) });
    draw();
  }
  if (page === 'checkout') {
    var c = cart.get(), v = total(c);
    if (!c.length) location.href = 'carrinho.html';
    $('#tot').textContent = brl(v);
    var u = localStorage.getItem('aurora_user'); if (u) { try { var o = JSON.parse(u); $('#email').value = o.email; $('#nome').value = o.name || ''; } catch (e) {} }
    $('#pay').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('#payBtn'); btn.disabled = true; btn.textContent = 'Analisando…';
      R().risk({ action: 'checkout', amount: v }).then(function (r) {
        var box = $('#risk'); box.hidden = false; box.className = 'risk ' + (r.level === 'alto' ? 'hi' : r.level === 'médio' ? 'mid' : 'lo');
        box.innerHTML = '<b>Análise antifraude: risco ' + esc(r.level) + ' (' + esc(r.score) + '/100)</b><p>Decisão: ' + esc(r.decision) + '</p>' + (r.reasons && r.reasons.length ? '<ul>' + r.reasons.slice(0, 6).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '<p>Nenhum sinal de risco.</p>');
        var done = function () { var oid = 'AUR-' + Math.random().toString(36).slice(2, 8).toUpperCase(); R().track('purchase', { value: v, orderId: oid, items: c.length, payment: $('input[name=pm]:checked').value }); cart.set([]); setTimeout(function () { location.href = 'obrigado.html?o=' + oid; }, 900); };
        if (r.level === 'baixo') { btn.textContent = 'Pagamento aprovado'; done(); }
        else if (r.level === 'médio') { btn.textContent = 'Verificação necessária'; var k = document.createElement('button'); k.type = 'button'; k.className = 'btn pri'; k.textContent = 'Confirmar código enviado por SMS (demo)'; k.onclick = function () { R().track('challenge_passed', { method: 'sms' }); done(); }; box.appendChild(k); }
        else { btn.textContent = 'Pagamento bloqueado'; R().track('payment_blocked', { score: r.score }); }
      });
    });
  }
  if (page === 'obrigado') { var oid = new URLSearchParams(location.search).get('o') || ''; $('#oid').textContent = oid.replace(/[^A-Z0-9-]/g, ''); }
  if (page === 'conta') {
    var cur = localStorage.getItem('aurora_user');
    var show = function () { var x = cur ? JSON.parse(cur) : null; $('#state').textContent = x ? 'Conectado como ' + x.email : 'Você não está conectado.'; $('#out').hidden = !x; };
    show();
    $('#login').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = $('#lemail').value.trim().toLowerCase(), name = $('#lname').value.trim();
      var h = 0; for (var i = 0; i < email.length; i++) h = Math.imul(31, h) + email.charCodeAt(i) | 0;
      var uid = 'u' + (h >>> 0).toString(36);
      cur = JSON.stringify({ email: email, name: name, uid: uid }); localStorage.setItem('aurora_user', cur);
      R().identify(uid, { email: email }).then(function (r) { R().track('login', { method: 'senha' }); show(); toast(r && r.devicesForUser > 1 ? 'Conta já vista em ' + r.devicesForUser + ' dispositivos' : 'Conectado'); });
    });
    $('#out').onclick = function () { localStorage.removeItem('aurora_user'); cur = null; if (window.Rastro) Rastro.logout(); R().track('logout'); show(); };
  }

  function toast(m) { var t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('on'); }, 2200); }
  badge();
  /* selo de demonstração: mostra o que o Rastro sabe sobre este visitante */
  R().ready.then(function (v) {
    var d = $('#dbg'); if (!d || !v || !v.deviceId) return;
    d.innerHTML = '<b>Rastro</b> dispositivo <code>' + esc(v.deviceId.slice(0, 8)) + '</code> · ' + esc(v.method) + ' · ' + esc(v.visits) + ' visita(s) · risco ' + esc(v.risk ? v.risk.level : '—') + ' · <a href="/painel/" target="_blank" rel="noopener">painel</a> · <button class="link" id="cprefs">privacidade</button>';
    $('#cprefs').onclick = function () { Rastro.consent.open(); };
  });
})();
(function(){var b=document.getElementById('prefs2');if(b)b.onclick=function(){if(window.Rastro)Rastro.consent.open();};})();
