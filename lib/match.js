'use strict';
/* Resolução de identidade do dispositivo: armazenamento → hash estável → correspondência difusa */
const crypto = require('node:crypto');

// Pesos: quanto cada componente diferencia aparelhos e quão estável ele é.
const WEIGHTS = { canvas: 3, webgl: 3, gpu: 2, audio: 2, fonts: 3, hw: 1.5, screen: 1.5, tz: 1, langs: 1, math: 1, media: 1, platform: 1, intl: 0.5, uach: 1, plugins: 0.5 };
const STABLE = ['platform', 'hw', 'canvas', 'gpu', 'webgl', 'audio', 'fonts', 'math', 'tz', 'langs', 'media', 'intl'];
const THRESHOLD = 0.82;

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const stableHash = c => sha(STABLE.map(k => k + '=' + (c[k] ?? '')).join('\n')).slice(0, 40);

function similarity(a, b) {
  let tot = 0, eq = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) {
    if (a[k] == null || b[k] == null || a[k] === '' || b[k] === '') continue;
    tot += w;
    if (k === 'fonts') { // Jaccard: instalar/remover uma fonte não deve perder o aparelho
      const A = new Set(String(a[k]).split(',')), B = new Set(String(b[k]).split(','));
      const inter = [...A].filter(x => B.has(x)).length, uni = new Set([...A, ...B]).size || 1;
      eq += w * (inter / uni);
    } else if (k === 'screen') { // mesma tela, mesmo com zoom diferente
      eq += String(a[k]).split('@')[0] === String(b[k]).split('@')[0] ? w : 0;
    } else eq += a[k] === b[k] ? w : 0;
  }
  return tot ? eq / tot : 0;
}

function uaInfo(ua = '') {
  const browser = /Edg\/(\d+)/.test(ua) ? 'Edge ' + RegExp.$1 : /OPR\/(\d+)/.test(ua) ? 'Opera ' + RegExp.$1 : /Firefox\/(\d+)/.test(ua) ? 'Firefox ' + RegExp.$1 : /SamsungBrowser\/(\d+)/.test(ua) ? 'Samsung ' + RegExp.$1 : /Chrome\/(\d+)/.test(ua) ? 'Chrome ' + RegExp.$1 : /Version\/([\d.]+).*Safari/.test(ua) ? 'Safari ' + RegExp.$1 : 'Outro';
  const os = /Windows NT 10/.test(ua) ? 'Windows' : /Windows/.test(ua) ? 'Windows (antigo)' : /Android ([\d.]+)/.test(ua) ? 'Android ' + RegExp.$1 : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Outro';
  return { browser, os };
}

/**
 * @returns {{id:string|null, method:string, confidence:number, candidates:number}}
 */
function resolve(db, { serverCookie, stored, components }) {
  const exists = id => id && /^[a-z0-9]{20}$/.test(id) && db.prepare('SELECT id FROM devices WHERE id=?').get(id);
  // 1) cookie HttpOnly definido pelo servidor (não pode ser lido/apagado por scripts)
  if (exists(serverCookie)) return { id: serverCookie, method: 'cookie-servidor', confidence: 1 };
  // 2) qualquer armazenamento do navegador (cookie, localStorage, sessionStorage, IndexedDB, window.name)
  const votes = {};
  for (const [where, id] of Object.entries(stored || {})) if (exists(id)) (votes[id] = votes[id] || []).push(where);
  const best = Object.entries(votes).sort((a, b) => b[1].length - a[1].length)[0];
  if (best) return { id: best[0], method: 'armazenamento:' + best[1].join('+'), confidence: 0.99 };
  // 3) hash estável idêntico
  const sh = stableHash(components);
  const ex = db.prepare('SELECT id FROM devices WHERE stable_hash=? ORDER BY last_seen DESC LIMIT 1').get(sh);
  if (ex) return { id: ex.id, method: 'fingerprint-exato', confidence: 0.97 };
  // 4) correspondência difusa entre candidatos plausíveis (mesma plataforma e fuso)
  const tz = String(components.tz || '').split('|')[0];
  const cands = db.prepare('SELECT id, components FROM devices WHERE platform=? AND tz=? ORDER BY last_seen DESC LIMIT 800').all(components.platform || '', tz);
  let top = null, topS = 0;
  const fam = ua => uaInfo(ua).browser.split(' ')[0] + '|' + /Headless/.test(ua || '');
  const myFam = fam(components.ua);
  for (const c of cands) { let comp; try { comp = JSON.parse(c.components); } catch { continue; } if (fam(comp.ua) !== myFam) continue; const s = similarity(components, comp); if (s > topS) { topS = s; top = c.id; } }
  if (top && topS >= THRESHOLD) return { id: top, method: 'fingerprint-difuso', confidence: +topS.toFixed(3), candidates: cands.length };
  return { id: null, method: 'novo', confidence: 0, candidates: cands.length, nearest: +topS.toFixed(3) };
}

module.exports = { resolve, stableHash, similarity, uaInfo, WEIGHTS, THRESHOLD };
