'use strict';
/* Rastro — servidor de coleta, identificação, risco e painel. Zero dependências (Node 22+). */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { open } = require('./lib/db');
const match = require('./lib/match');
const risk = require('./lib/risk');

/* ---------- configuração ---------- */
const ROOT = __dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });
const CFG = {
  port: +process.env.PORT || 8080,
  host: process.env.HOST || '127.0.0.1',
  origins: (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  retentionDays: +process.env.RETENTION_DAYS || 90,
  trustProxy: process.env.TRUST_PROXY === '1',
  demo: process.env.DEMO !== '0'
};
const secretFile = (name, bytes) => { const f = path.join(DATA, name); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(bytes).toString('base64url'), { mode: 0o600 }); return fs.readFileSync(f, 'utf8').trim(); };
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || secretFile('admin-token.txt', 24);
const SALT = secretFile('salt.txt', 32);
const db = open(path.join(DATA, 'rastro.db'));
const NOW = () => Date.now();

/* ---------- utilidades HTTP ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.webp': 'image/webp' };
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
};
const CSP = {
  painel: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https: http:; img-src 'self' data: blob: https: http:; font-src 'self' data: https: http:; frame-src 'self'; connect-src 'self'; base-uri 'self' https: http:; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  loja: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'"
};
function send(res, status, body, headers = {}, req) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const h = Object.assign({}, SEC, headers);
  if (!h['Content-Type']) h['Content-Type'] = 'application/json; charset=utf-8';
  if (req && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && data.length > 1400) { data = zlib.gzipSync(data); h['Content-Encoding'] = 'gzip'; h['Vary'] = 'Accept-Encoding'; }
  res.writeHead(status, h); res.end(data);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(Object.assign(new Error('corpo grande demais'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); } });
    req.on('error', reject);
  });
}
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const isHttps = req => req.socket.encrypted || (CFG.trustProxy && req.headers['x-forwarded-proto'] === 'https');
function clientIp(req) { const xf = CFG.trustProxy && req.headers['x-forwarded-for']; return (xf ? xf.split(',')[0] : req.socket.remoteAddress || '').trim().replace(/^::ffff:/, ''); }
function ipPrefix(ip) { if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.split('.').slice(0, 3).join('.') + '.0/24'; if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + '::/64'; return ip; }
const ipHash = ip => crypto.createHmac('sha256', SALT).update(ip).digest('hex').slice(0, 16);
const newId = () => { const a = crypto.randomBytes(20); let s = ''; for (const b of a) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]; return s; };
const str = (v, n = 300) => v == null ? null : String(v).slice(0, n);
const okId = (v, n = 20) => typeof v === 'string' && new RegExp(`^[a-z0-9]{${n}}$`).test(v);
const okSid = v => typeof v === 'string' && /^[a-z0-9]{8,32}$/.test(v);
const J = v => { try { return JSON.parse(v); } catch { return null; } };

/* limite de requisições por IP (token bucket) */
const buckets = new Map();
function limited(ip, kind, perMin) {
  const k = kind + '|' + ip, t = NOW(); let b = buckets.get(k);
  if (!b) { b = { tokens: perMin, ts: t }; buckets.set(k, b); }
  b.tokens = Math.min(perMin, b.tokens + (t - b.ts) / 60000 * perMin); b.ts = t;
  if (b.tokens < 1) return true; b.tokens -= 1; return false;
}
setInterval(() => { const t = NOW(); for (const [k, b] of buckets) if (t - b.ts > 300000) buckets.delete(k); }, 60000).unref();

/* CORS só para origens configuradas (o SDK usa text/plain, então não há preflight) */
function cors(req, res) {
  const o = req.headers.origin; if (!o) return {};
  const self = (isHttps(req) ? 'https://' : 'http://') + req.headers.host;
  if (o === self || CFG.origins.includes(o)) return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' };
  return null;
}

/* ---------- estatísticas para o motor de risco ---------- */
function stats(deviceId, userId, ipP) {
  const t = NOW(), dev = db.prepare('SELECT first_seen FROM devices WHERE id=?').get(deviceId);
  const s = {
    deviceAgeMin: dev ? (t - dev.first_seen) / 60000 : null,
    accountsOnDevice: db.prepare('SELECT COUNT(*) n FROM links WHERE device_id=?').get(deviceId).n,
    sessions10m: db.prepare('SELECT COUNT(*) n FROM sessions WHERE device_id=? AND started>?').get(deviceId, t - 600000).n,
    devicesSameIp1h: ipP ? db.prepare('SELECT COUNT(DISTINCT device_id) n FROM sessions WHERE ip_prefix=? AND started>?').get(ipP, t - 3600000).n : 0
  };
  if (userId) {
    s.userDevices = db.prepare('SELECT COUNT(*) n FROM links WHERE user_id=?').get(userId).n;
    s.devicesForUser24h = db.prepare('SELECT COUNT(*) n FROM links WHERE user_id=? AND last>?').get(userId, t - 86400000).n;
    s.userKnownDevice = !!db.prepare('SELECT 1 FROM links WHERE user_id=? AND device_id=?').get(userId, deviceId);
  }
  return s;
}
function sanitizeComponents(c) { const o = {}; for (const [k, v] of Object.entries(c || {})) if (/^[a-z]{2,10}$/.test(k)) o[k] = str(v, 2000); return o; }
function sanitizeSignals(s) {
  const o = {}; if (!s || typeof s !== 'object') return o;
  for (const k of ['webdriver', 'headlessUA', 'noChromeObj', 'noPlugins', 'softwareGPU', 'canvasNoise', 'privateMode', 'screenLie', 'outerZero', 'gpc']) o[k] = !!s[k];
  for (const k of ['automationGlobals', 'lies', 'workerMismatch']) o[k] = Array.isArray(s[k]) ? s[k].slice(0, 20).map(x => str(x, 80)) : [];
  return o;
}
function sanitizeBehavior(b) { if (!b || typeof b !== 'object') return null; const o = {}; for (const k of ['moves', 'speedCV', 'straight', 'keys', 'dwell', 'flightCV', 'clicks', 'touches', 'untrusted', 'pasted', 'firstMs', 'pageMs']) o[k] = Number.isFinite(+b[k]) ? +b[k] : 0; return o; }

/* ---------- endpoints de coleta ---------- */
const H = {};
H['POST /r/identify'] = async (req, res, body) => {
  const c = sanitizeComponents(body.components), sig = sanitizeSignals(body.signals);
  if (!c.ua || !okSid(body.sessionId)) return send(res, 400, { error: 'dados incompletos' });
  const ck = cookies(req), t = NOW(), ip = clientIp(req), ipP = ipPrefix(ip);
  const stored = {}; for (const [k, v] of Object.entries(body.stored || {})) if (okId(v)) stored[str(k, 10)] = v;
  const r = match.resolve(db, { serverCookie: ck._rid_s, stored, components: c });
  const id = r.id || newId(), sh = match.stableHash(c), ua = match.uaInfo(c.ua), tz = String(c.tz || '').split('|')[0];
  const storageMismatch = new Set(Object.values(stored)).size > 1;
  const existed = !!r.id;
  if (existed) db.prepare('UPDATE devices SET last_seen=?, stable_hash=?, components=?, signals=?, ua=?, browser=?, os=?, gpu=?, platform=?, tz=?, visits=visits+1, last_method=?, ip_prefix=? WHERE id=?')
    .run(t, sh, JSON.stringify(c), JSON.stringify(sig), c.ua, ua.browser, ua.os, str(c.gpu, 200), c.platform || '', tz, r.method, ipP, id);
  else db.prepare('INSERT INTO devices(id,site,first_seen,last_seen,stable_hash,platform,tz,ua,browser,os,gpu,components,signals,visits,last_method,ip_prefix) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
    .run(id, str(body.site, 100), t, t, sh, c.platform || '', tz, c.ua, ua.browser, ua.os, str(c.gpu, 200), JSON.stringify(c), JSON.stringify(sig), 'novo', ipP);
  db.prepare('INSERT INTO id_history VALUES(?,?,?,?,?,?)').run(id, t, r.method, r.confidence, sh, Object.keys(stored).join(','));
  const ses = db.prepare('SELECT id FROM sessions WHERE id=?').get(body.sessionId);
  const a = body.attribution || {};
  let ref = str(a.referrer, 300); try { if (ref) ref = new URL(ref).host; } catch { ref = null; }
  if (!ses) {
    db.prepare('INSERT INTO sessions(id,site,device_id,user_id,started,last,ip_prefix,ip_hash,ua,referrer,utm_source,utm_medium,utm_campaign,landing,consent) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(body.sessionId, str(body.site, 100), id, str(body.userId, 80), t, t, ipP, ipHash(ip), str(req.headers['user-agent'], 400), ref, str(a.utm_source, 120), str(a.utm_medium, 120), str(a.utm_campaign, 120), str(body.page && body.page.path, 300), JSON.stringify(body.consent || null));
    db.prepare('UPDATE devices SET sessions=sessions+1 WHERE id=?').run(id);
  } else db.prepare('UPDATE sessions SET last=?, device_id=? WHERE id=?').run(t, id, body.sessionId);
  const s = stats(id, body.userId, ipP);
  s.recoveredByFingerprint = /^fingerprint/.test(r.method) && Object.keys(stored).length === 0 && !ck._rid_s;
  s.storageMismatch = storageMismatch;
  const rk = risk.score({ signals: sig, components: c, stats: s, req: { ua: req.headers['user-agent'], acceptLanguage: req.headers['accept-language'] }, context: {} });
  db.prepare('UPDATE devices SET risk=? WHERE id=?').run(rk.score, id);
  db.prepare('UPDATE sessions SET risk=MAX(risk,?), risk_level=CASE WHEN ?>=risk THEN ? ELSE risk_level END, risk_reasons=CASE WHEN ?>=risk THEN ? ELSE risk_reasons END WHERE id=?').run(rk.score, rk.score, rk.level, rk.score, JSON.stringify(rk.reasons), body.sessionId);
  const dev = db.prepare('SELECT first_seen, visits FROM devices WHERE id=?').get(id);
  const cookie = `_rid_s=${id}; Path=/; Max-Age=${400 * 86400}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`;
  send(res, 200, { deviceId: id, method: r.method, confidence: r.confidence, visits: dev.visits, firstSeen: dev.first_seen, risk: { score: rk.score, level: rk.level } }, { 'Set-Cookie': cookie, ...res.__cors });
};

function sessionOk(body) { return okId(body.deviceId) && okSid(body.sessionId) && db.prepare('SELECT 1 FROM devices WHERE id=?').get(body.deviceId); }
function ensureSession(body, req) {
  if (db.prepare('SELECT 1 FROM sessions WHERE id=?').get(body.sessionId)) return;
  const ip = clientIp(req), t = NOW();
  db.prepare('INSERT INTO sessions(id,site,device_id,user_id,started,last,ip_prefix,ip_hash,ua) VALUES(?,?,?,?,?,?,?,?,?)').run(body.sessionId, str(body.site, 100), body.deviceId, str(body.userId, 80), t, t, ipPrefix(ip), ipHash(ip), str(req.headers['user-agent'], 400));
}

H['POST /r/e'] = async (req, res, body) => {
  if (!sessionOk(body) || !Array.isArray(body.events)) return send(res, 400, { error: 'inválido' }, res.__cors);
  ensureSession(body, req);
  const ins = db.prepare('INSERT INTO events(session_id,device_id,user_id,ts,type,path,page_id,props) VALUES(?,?,?,?,?,?,?,?)');
  let pages = 0, conv = 0, rev = 0, beh = null; const t = NOW();
  db.exec('BEGIN');
  try {
    for (const e of body.events.slice(0, 100)) {
      if (!e || typeof e.type !== 'string' || !/^[\w.:-]{1,60}$/.test(e.type)) continue;
      let props = JSON.stringify(e.props || {}); if (props.length > 8000) props = '{"truncado":true}';
      const ts = Number.isFinite(+e.ts) && Math.abs(+e.ts - t) < 864e5 ? +e.ts : t;
      ins.run(body.sessionId, body.deviceId, str(body.userId, 80), ts, e.type, str(e.path, 300), str(e.pageId, 20), props);
      if (e.type === 'page_view') pages++;
      if (e.type === 'purchase') { conv = 1; rev += Math.max(0, Math.min(1e7, +(e.props && e.props.value) || 0)); }
      if (e.type === 'page_leave' && e.props && e.props.behavior) beh = sanitizeBehavior(e.props.behavior);
    }
    db.prepare('UPDATE sessions SET last=?, pages=pages+?, events=events+?, converted=MAX(converted,?), revenue=revenue+?, behavior=COALESCE(?,behavior), user_id=COALESCE(?,user_id) WHERE id=?')
      .run(t, pages, body.events.length, conv, rev, beh ? JSON.stringify(beh) : null, str(body.userId, 80), body.sessionId);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  send(res, 200, { ok: true }, res.__cors);
};

H['POST /r/replay'] = async (req, res, body) => {
  if (!sessionOk(body) || !Array.isArray(body.events) || !/^[a-z0-9]{12}$/.test(body.pageId || '')) return send(res, 400, { error: 'inválido' }, res.__cors);
  ensureSession(body, req);
  const used = db.prepare('SELECT COALESCE(SUM(bytes),0) n FROM replays WHERE session_id=?').get(body.sessionId).n;
  const data = JSON.stringify(body.events);
  if (used + data.length > 25e6) return send(res, 200, { ok: false, reason: 'cota da sessão' }, res.__cors);
  db.prepare('INSERT INTO replays(session_id,device_id,page_id,path,seq,ts,bytes,data) VALUES(?,?,?,?,?,?,?,?)').run(body.sessionId, body.deviceId, body.pageId, str(body.path, 300), +body.seq || 0, NOW(), data.length, data);
  db.prepare('UPDATE sessions SET replay=1 WHERE id=?').run(body.sessionId);
  send(res, 200, { ok: true }, res.__cors);
};

H['POST /r/risk'] = async (req, res, body) => {
  if (!sessionOk(body)) return send(res, 400, { error: 'inválido' }, res.__cors);
  ensureSession(body, req);
  const dev = db.prepare('SELECT components, signals FROM devices WHERE id=?').get(body.deviceId);
  const ses = db.prepare('SELECT ip_prefix FROM sessions WHERE id=?').get(body.sessionId);
  const ctx = { action: str(body.context && body.context.action, 40), amount: +(body.context && body.context.amount) || 0, userId: str(body.userId, 80) };
  const beh = sanitizeBehavior(body.behavior);
  const rk = risk.score({ signals: J(dev.signals), components: J(dev.components), behavior: beh, stats: stats(body.deviceId, ctx.userId, ses && ses.ip_prefix), context: ctx, req: { ua: req.headers['user-agent'], acceptLanguage: req.headers['accept-language'] } });
  db.prepare('UPDATE sessions SET risk=?, risk_level=?, risk_reasons=?, behavior=? WHERE id=?').run(rk.score, rk.level, JSON.stringify(rk.reasons), JSON.stringify(beh), body.sessionId);
  db.prepare('INSERT INTO events(session_id,device_id,user_id,ts,type,path,page_id,props) VALUES(?,?,?,?,?,?,?,?)').run(body.sessionId, body.deviceId, ctx.userId, NOW(), 'risk_check', null, null, JSON.stringify({ action: ctx.action, amount: ctx.amount, score: rk.score, level: rk.level }));
  send(res, 200, rk, res.__cors);
};

H['POST /r/link'] = async (req, res, body) => {
  const uid = str(body.userId, 80);
  if (!sessionOk(body) || !uid) return send(res, 400, { error: 'inválido' }, res.__cors);
  const t = NOW(), eh = /^[a-f0-9]{64}$/.test(body.emailHash || '') ? body.emailHash : null;
  db.prepare('INSERT INTO links(user_id,device_id,first,last,email_hash) VALUES(?,?,?,?,?) ON CONFLICT(user_id,device_id) DO UPDATE SET last=excluded.last, logins=logins+1, email_hash=COALESCE(excluded.email_hash,email_hash)').run(uid, body.deviceId, t, t, eh);
  db.prepare('UPDATE sessions SET user_id=? WHERE id=?').run(uid, body.sessionId);
  const n = db.prepare('SELECT COUNT(*) n FROM links WHERE user_id=?').get(uid).n;
  send(res, 200, { ok: true, devicesForUser: n }, res.__cors);
};

H['POST /r/consent'] = async (req, res, body) => {
  if (okSid(body.sessionId)) db.prepare('UPDATE sessions SET consent=? WHERE id=?').run(JSON.stringify({ ...(body.consent || {}), gpc: !!body.gpc }).slice(0, 300), body.sessionId);
  send(res, 200, { ok: true }, res.__cors);
};

/* ---------- API do painel (autenticada) ---------- */
function authed(req) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '') || cookies(req).rastro_admin || '';
  const a = Buffer.from(tok), b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
H['POST /api/login'] = async (req, res, body) => {
  const a = Buffer.from(String(body.token || '')), b = Buffer.from(ADMIN_TOKEN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(res, 401, { error: 'token inválido' });
  send(res, 200, { ok: true }, { 'Set-Cookie': `rastro_admin=${ADMIN_TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${7 * 86400}${isHttps(req) ? '; Secure' : ''}` });
};
H['POST /api/logout'] = async (req, res) => send(res, 200, { ok: true }, { 'Set-Cookie': 'rastro_admin=; Path=/; Max-Age=0' });

const since = q => NOW() - Math.min(365, Math.max(1, +q.get('days') || 7)) * 86400000;
const A = {};
A['GET /api/overview'] = (q) => {
  const s = since(q), one = (sql, ...p) => db.prepare(sql).get(...p);
  const k = one('SELECT COUNT(*) sessions, COUNT(DISTINCT device_id) visitors, COALESCE(SUM(pages),0) pages, COALESCE(SUM(converted),0) conv, COALESCE(SUM(revenue),0) revenue, COALESCE(AVG(risk),0) avgRisk, SUM(CASE WHEN risk>=70 THEN 1 ELSE 0 END) high, SUM(CASE WHEN risk>=35 AND risk<70 THEN 1 ELSE 0 END) mid, SUM(CASE WHEN pages<=1 THEN 1 ELSE 0 END) bounce, SUM(replay) replays FROM sessions WHERE started>?', s);
  k.newDevices = one('SELECT COUNT(*) n FROM devices WHERE first_seen>?', s).n;
  k.returning = one('SELECT COUNT(DISTINCT s.device_id) n FROM sessions s JOIN devices d ON d.id=s.device_id WHERE s.started>? AND d.first_seen<=?', s, s).n;
  k.recovered = one("SELECT COUNT(*) n FROM id_history WHERE ts>? AND method LIKE 'fingerprint%'", s).n;
  const daily = db.prepare("SELECT date(started/1000,'unixepoch','localtime') d, COUNT(*) sessions, COUNT(DISTINCT device_id) visitors, SUM(converted) conv FROM sessions WHERE started>? GROUP BY d ORDER BY d").all(s);
  const sources = db.prepare("SELECT COALESCE(utm_source, referrer, '(direto)') src, COUNT(*) n, SUM(converted) conv FROM sessions WHERE started>? GROUP BY src ORDER BY n DESC LIMIT 8").all(s);
  const pagesTop = db.prepare("SELECT path, COUNT(*) n FROM events WHERE type='page_view' AND ts>? GROUP BY path ORDER BY n DESC LIMIT 8").all(s);
  const steps = [['page_view', 'Visitou'], ['view_item', 'Viu produto'], ['add_to_cart', 'Adicionou ao carrinho'], ['begin_checkout', 'Iniciou checkout'], ['purchase', 'Comprou']];
  const funnel = steps.map(([t, label]) => ({ step: t, label, n: one('SELECT COUNT(DISTINCT session_id) n FROM events WHERE type=? AND ts>?', t, s).n }));
  const methods = db.prepare("SELECT CASE WHEN method LIKE 'armazenamento%' THEN 'armazenamento' ELSE method END m, COUNT(*) n FROM id_history WHERE ts>? GROUP BY m ORDER BY n DESC").all(s);
  const browsers = db.prepare('SELECT browser, os, COUNT(*) n FROM devices WHERE last_seen>? GROUP BY browser, os ORDER BY n DESC LIMIT 8').all(s);
  return { kpi: k, daily, sources, pages: pagesTop, funnel, methods, browsers };
};
A['GET /api/devices'] = (q) => {
  const qs = str(q.get('q'), 80), lim = Math.min(500, +q.get('limit') || 100);
  const rows = db.prepare(`SELECT d.id, d.first_seen, d.last_seen, d.visits, d.sessions, d.browser, d.os, d.gpu, d.risk, d.last_method, d.ip_prefix,
    (SELECT COUNT(*) FROM links l WHERE l.device_id=d.id) accounts,
    (SELECT GROUP_CONCAT(user_id, ', ') FROM links l WHERE l.device_id=d.id) users,
    (SELECT COUNT(*) FROM id_history h WHERE h.device_id=d.id AND h.method LIKE 'fingerprint%') recovered
    FROM devices d ${qs ? "WHERE d.id LIKE ? OR d.browser LIKE ? OR d.os LIKE ? OR d.gpu LIKE ? OR EXISTS(SELECT 1 FROM links l WHERE l.device_id=d.id AND l.user_id LIKE ?)" : ''}
    ORDER BY d.last_seen DESC LIMIT ?`).all(...(qs ? Array(5).fill('%' + qs + '%') : []), lim);
  return { rows };
};
A['GET /api/device'] = (q, id) => {
  const d = db.prepare('SELECT * FROM devices WHERE id=?').get(id); if (!d) return null;
  d.components = J(d.components); d.signals = J(d.signals);
  return {
    device: d,
    links: db.prepare('SELECT user_id, first, last, logins, CASE WHEN email_hash IS NULL THEN 0 ELSE 1 END has_email FROM links WHERE device_id=? ORDER BY last DESC').all(id),
    history: db.prepare('SELECT ts, method, confidence, storage FROM id_history WHERE device_id=? ORDER BY ts DESC LIMIT 60').all(id),
    sessions: db.prepare('SELECT id, started, last, user_id, pages, events, converted, revenue, risk, risk_level, replay, referrer, utm_source, landing FROM sessions WHERE device_id=? ORDER BY started DESC LIMIT 100').all(id),
    related: db.prepare("SELECT DISTINCT l2.device_id id FROM links l1 JOIN links l2 ON l1.user_id=l2.user_id AND l2.device_id<>l1.device_id WHERE l1.device_id=? LIMIT 20").all(id).map(r => r.id)
  };
};
A['GET /api/sessions'] = (q) => {
  const minRisk = +q.get('minRisk') || 0, s = since(q), lim = Math.min(500, +q.get('limit') || 100);
  return { rows: db.prepare('SELECT s.id, s.device_id, s.user_id, s.started, s.last, s.pages, s.events, s.converted, s.revenue, s.risk, s.risk_level, s.risk_reasons, s.replay, s.referrer, s.utm_source, s.landing, d.browser, d.os FROM sessions s LEFT JOIN devices d ON d.id=s.device_id WHERE s.started>? AND s.risk>=? ORDER BY s.started DESC LIMIT ?').all(s, minRisk, lim) };
};
A['GET /api/session'] = (q, id) => {
  const s = db.prepare('SELECT * FROM sessions WHERE id=?').get(id); if (!s) return null;
  s.risk_reasons = J(s.risk_reasons); s.behavior = J(s.behavior); s.consent = J(s.consent);
  return { session: s, events: db.prepare('SELECT ts, type, path, page_id, props FROM events WHERE session_id=? ORDER BY ts, id LIMIT 2000').all(id).map(e => ({ ...e, props: J(e.props) })), pages: db.prepare('SELECT page_id, path, MIN(ts) ts, SUM(bytes) bytes, COUNT(*) chunks FROM replays WHERE session_id=? GROUP BY page_id ORDER BY ts').all(id) };
};
A['GET /api/replay'] = (q, id) => {
  const pid = str(q.get('page'), 20); if (!/^[a-z0-9]{12}$/.test(pid || '')) return null;
  const rows = db.prepare('SELECT data FROM replays WHERE session_id=? AND page_id=? ORDER BY seq, id').all(id, pid);
  return { events: rows.flatMap(r => J(r.data) || []) };
};
A['GET /api/live'] = (q) => {
  const after = +q.get('after') || 0;
  const rows = db.prepare('SELECT e.id, e.ts, e.type, e.path, e.session_id, e.device_id, e.user_id, e.props FROM events e WHERE e.id>? ORDER BY e.id DESC LIMIT 60').all(after);
  return { rows: rows.map(r => ({ ...r, props: J(r.props) })) };
};
A['GET /api/export'] = (q, id) => {
  const base = A['GET /api/device'](q, id); if (!base) return null;
  base.events = db.prepare('SELECT ts, type, path, props FROM events WHERE device_id=? ORDER BY ts').all(id).map(e => ({ ...e, props: J(e.props) }));
  base.exportedAt = new Date().toISOString(); base.note = 'Exportação de dados pessoais (LGPD art. 18, II e V). Gravações de sessão omitidas por volume.';
  return base;
};
A['DELETE /api/device'] = (q, id) => {
  const r = {};
  db.exec('BEGIN');
  try {
    r.events = db.prepare('DELETE FROM events WHERE device_id=?').run(id).changes;
    r.replays = db.prepare('DELETE FROM replays WHERE device_id=? OR session_id IN (SELECT id FROM sessions WHERE device_id=?)').run(id, id).changes;
    r.sessions = db.prepare('DELETE FROM sessions WHERE device_id=?').run(id).changes;
    r.links = db.prepare('DELETE FROM links WHERE device_id=?').run(id).changes;
    db.prepare('DELETE FROM id_history WHERE device_id=?').run(id);
    r.device = db.prepare('DELETE FROM devices WHERE id=?').run(id).changes;
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { deleted: r };
};

/* ---------- arquivos estáticos ---------- */
const PUB = path.join(ROOT, 'public');
function serveStatic(req, res, p) {
  let f = path.normalize(path.join(PUB, decodeURIComponent(p)));
  if (!f.startsWith(PUB)) return send(res, 403, { error: 'proibido' });
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) return send(res, 404, '<h1>404</h1>', { 'Content-Type': 'text/html; charset=utf-8' });
  const ext = path.extname(f), h = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300' };
  if (p.startsWith('/painel')) { h['Content-Security-Policy'] = CSP.painel; h['X-Frame-Options'] = 'DENY'; h['Cache-Control'] = 'no-store'; }
  else if (ext === '.html') h['Content-Security-Policy'] = CSP.loja;
  if (p === '/rastro.js') { h['Access-Control-Allow-Origin'] = '*'; h['Cross-Origin-Resource-Policy'] = 'cross-origin'; }
  send(res, 200, fs.readFileSync(f), h, req);
}

/* ---------- roteador ---------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), ip = clientIp(req), key = req.method + ' ' + u.pathname;
  try {
    if (u.pathname.startsWith('/r/')) {
      const c = cors(req, res); if (c === null) return send(res, 403, { error: 'origem não permitida' });
      res.__cors = c;
      if (req.method === 'OPTIONS') return send(res, 204, '', { ...c, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' });
      if (limited(ip, 'collect', 600)) return send(res, 429, { error: 'muitas requisições' }, c);
      const h = H[key]; if (!h) return send(res, 404, { error: 'rota' }, c);
      return await h(req, res, await readBody(req, u.pathname === '/r/replay' ? 3e6 : 3e5));
    }
    if (u.pathname.startsWith('/api/')) {
      if (key === 'POST /api/login') { if (limited(ip, 'login', 10)) return send(res, 429, { error: 'aguarde' }); return await H[key](req, res, await readBody(req, 2000)); }
      if (key === 'POST /api/logout') return H[key](req, res);
      if (!authed(req)) return send(res, 401, { error: 'não autenticado' });
      if (limited(ip, 'api', 900)) return send(res, 429, { error: 'muitas requisições' });
      if (req.method !== 'GET' && req.method !== 'DELETE') return send(res, 405, { error: 'método' });
      if (req.method === 'DELETE' && req.headers['x-rastro'] !== '1') return send(res, 403, { error: 'cabeçalho anti-CSRF ausente' });
      const m = u.pathname.match(/^\/api\/([a-z]+)(?:\/([a-z0-9]{8,32}))?$/); if (!m) return send(res, 404, { error: 'rota' });
      const fn = A[req.method + ' /api/' + m[1]]; if (!fn) return send(res, 404, { error: 'rota' });
      const out = fn(u.searchParams, m[2]); if (out == null) return send(res, 404, { error: 'não encontrado' });
      const h = { 'Cache-Control': 'no-store' };
      if (m[1] === 'export') h['Content-Disposition'] = `attachment; filename="rastro-${m[2]}.json"`;
      return send(res, 200, out, h, req);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'método' });
    if (u.pathname === '/favicon.ico') return send(res, 204, '', { 'Cache-Control': 'public, max-age=86400' });
    if (u.pathname === '/') return send(res, 302, '', { Location: CFG.demo ? '/loja/' : '/painel/' });
    if (!CFG.demo && u.pathname.startsWith('/loja')) return send(res, 404, { error: 'demo desativada' });
    return serveStatic(req, res, u.pathname);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'erro interno' }, res.__cors || {});
  }
});

/* ---------- retenção (LGPD: minimização) ---------- */
function purge() {
  const cut = NOW() - CFG.retentionDays * 86400000;
  db.prepare('DELETE FROM events WHERE ts<?').run(cut);
  db.prepare('DELETE FROM replays WHERE ts<?').run(Math.max(cut, NOW() - Math.min(CFG.retentionDays, 30) * 86400000));
  db.prepare('DELETE FROM sessions WHERE last<?').run(cut);
  db.prepare('DELETE FROM id_history WHERE ts<?').run(cut);
  const old = db.prepare('SELECT id FROM devices WHERE last_seen<?').all(cut);
  for (const { id } of old) { db.prepare('DELETE FROM links WHERE device_id=?').run(id); db.prepare('DELETE FROM devices WHERE id=?').run(id); }
}
purge(); setInterval(purge, 3600000).unref();

server.listen(CFG.port, CFG.host, () => {
  const base = `http://${CFG.host === '0.0.0.0' ? 'localhost' : CFG.host}:${CFG.port}`;
  console.log(`\n  Rastro rodando em ${base}`);
  if (CFG.demo) console.log(`  Loja demo:  ${base}/loja/`);
  console.log(`  Painel:     ${base}/painel/`);
  console.log(`  Token do painel: ${ADMIN_TOKEN}  (salvo em data/admin-token.txt)\n`);
});
module.exports = server;
