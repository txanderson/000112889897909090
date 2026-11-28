'use strict';
/* Motor de risco: regras explicáveis, cada uma com peso e motivo legível. */

function langOf(s) { return String(s || '').split(/[,;]/)[0].trim().toLowerCase(); }

/**
 * @param {object} x
 *  device, session, signals, components, behavior, context, req:{ua, acceptLanguage}, stats:{...}
 */
function score(x) {
  const R = [];
  const add = (pts, msg, cat) => R.push({ pts, msg, cat });
  const sig = x.signals || {}, c = x.components || {}, b = x.behavior || null, st = x.stats || {}, ctx = x.context || {};

  // --- automação / bot
  if (sig.webdriver) add(45, 'navigator.webdriver ativo (automação)', 'bot');
  if (sig.headlessUA) add(45, 'User agent de navegador headless', 'bot');
  if ((sig.automationGlobals || []).length) add(45, 'Variáveis de Selenium/Puppeteer/Playwright: ' + sig.automationGlobals.slice(0, 3).join(', '), 'bot');
  if (sig.softwareGPU) add(15, 'GPU por software (VM, servidor ou headless)', 'bot');
  if (sig.noChromeObj) add(15, 'Chrome sem window.chrome', 'bot');
  if (sig.noPlugins) add(10, 'Chrome desktop sem plugins', 'bot');
  if (sig.outerZero) add(10, 'Janela sem dimensões externas', 'bot');

  // --- falsificação / anti-fingerprint
  if ((sig.lies || []).length) add(Math.min(30, 10 + sig.lies.length * 4), `${sig.lies.length} API(s) adulterada(s): ${sig.lies.slice(0, 3).join(', ')}`, 'spoof');
  if ((sig.workerMismatch || []).length) add(20, 'Valores diferentes entre página e Worker: ' + sig.workerMismatch.join(', '), 'spoof');
  if (sig.screenLie) add(15, 'Resolução informada difere da media query', 'spoof');
  if (x.req && x.req.ua && c.ua && x.req.ua !== c.ua) add(25, 'User agent do cabeçalho HTTP difere do JavaScript', 'spoof');
  if (x.req && x.req.acceptLanguage && c.langs && langOf(x.req.acceptLanguage).slice(0, 2) !== langOf(c.langs).slice(0, 2)) add(10, 'Accept-Language difere de navigator.languages', 'spoof');
  if (sig.canvasNoise) add(5, 'Ruído anti-fingerprint no canvas (Brave/extensão)', 'privacy');
  if (sig.privateMode) add(5, 'Provável janela anônima', 'privacy');

  // --- identidade e velocidade
  if (st.deviceAgeMin != null && st.deviceAgeMin < 10) add(8, 'Dispositivo visto pela primeira vez há menos de 10 min', 'identity');
  if (st.accountsOnDevice >= 3) add(Math.min(35, 10 * st.accountsOnDevice - 5), `${st.accountsOnDevice} contas diferentes neste dispositivo`, 'identity');
  if (st.devicesForUser24h >= 4) add(15, `Conta usada em ${st.devicesForUser24h} dispositivos em 24 h`, 'identity');
  if (ctx.userId && st.userKnownDevice === false && st.userDevices > 0) add(12, 'Conta acessada de um dispositivo novo', 'identity');
  if (st.sessions10m >= 6) add(15, `${st.sessions10m} sessões em 10 min neste dispositivo`, 'velocity');
  if (st.devicesSameIp1h >= 8) add(20, `${st.devicesSameIp1h} dispositivos distintos na mesma faixa de IP em 1 h`, 'velocity');
  if (st.recoveredByFingerprint) add(5, 'Armazenamento apagado; reconhecido só pelo fingerprint', 'identity');
  if (st.storageMismatch) add(15, 'IDs diferentes em armazenamentos do mesmo navegador', 'spoof');

  // --- comportamento (só quando há interação suficiente para julgar)
  if (b) {
    if (b.untrusted > 0) add(35, `${b.untrusted} eventos sintéticos (isTrusted=false)`, 'bot');
    const interacted = b.moves + b.touches + b.keys;
    if (ctx.action && interacted === 0) add(25, 'Nenhum movimento, toque ou tecla antes da ação', 'bot');
    if (b.moves >= 40 && b.speedCV < 0.35) add(12, 'Movimento do ponteiro uniforme demais', 'bot');
    if (b.moves >= 40 && b.straight > 0.99) add(10, 'Trajetórias perfeitamente retas', 'bot');
    if (b.keys >= 12 && b.flightCV < 0.15) add(15, 'Ritmo de digitação mecânico', 'bot');
    if (ctx.action && b.pageMs < 4000) add(12, `Ação concluída em ${(b.pageMs / 1000).toFixed(1)} s após abrir a página`, 'bot');
    if (ctx.action === 'checkout' && b.pasted >= 3) add(6, 'Vários campos colados no checkout', 'behavior');
  }
  if (ctx.amount && ctx.amount > 2000 && st.deviceAgeMin != null && st.deviceAgeMin < 60) add(10, 'Valor alto em dispositivo recém-visto', 'context');

  const total = Math.min(100, R.reduce((s, r) => s + r.pts, 0));
  const level = total >= 70 ? 'alto' : total >= 35 ? 'médio' : 'baixo';
  const decision = total >= 70 ? 'bloquear ou exigir verificação forte' : total >= 35 ? 'desafiar (2FA, CAPTCHA, revisão)' : 'aprovar';
  R.sort((a, b) => b.pts - a.pts);
  return { score: total, level, decision, reasons: R.map(r => `+${r.pts} ${r.msg}`), categories: [...new Set(R.map(r => r.cat))] };
}
module.exports = { score };
