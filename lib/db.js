'use strict';
const { DatabaseSync } = require('node:sqlite');

function open(file) {
  const db = new DatabaseSync(file);
  db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS devices(
    id TEXT PRIMARY KEY, site TEXT, first_seen INTEGER, last_seen INTEGER,
    stable_hash TEXT, platform TEXT, tz TEXT, ua TEXT, browser TEXT, os TEXT, gpu TEXT,
    components TEXT, signals TEXT, visits INTEGER DEFAULT 0, risk INTEGER DEFAULT 0,
    last_method TEXT, ip_prefix TEXT, sessions INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ix_dev_stable ON devices(stable_hash);
  CREATE INDEX IF NOT EXISTS ix_dev_cand ON devices(platform, tz);
  CREATE INDEX IF NOT EXISTS ix_dev_last ON devices(last_seen);
  CREATE TABLE IF NOT EXISTS sessions(
    id TEXT PRIMARY KEY, site TEXT, device_id TEXT, user_id TEXT, started INTEGER, last INTEGER,
    ip_prefix TEXT, ip_hash TEXT, ua TEXT, referrer TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
    landing TEXT, pages INTEGER DEFAULT 0, events INTEGER DEFAULT 0, converted INTEGER DEFAULT 0, revenue REAL DEFAULT 0,
    risk INTEGER DEFAULT 0, risk_level TEXT, risk_reasons TEXT, replay INTEGER DEFAULT 0, behavior TEXT, consent TEXT);
  CREATE INDEX IF NOT EXISTS ix_ses_dev ON sessions(device_id);
  CREATE INDEX IF NOT EXISTS ix_ses_start ON sessions(started);
  CREATE INDEX IF NOT EXISTS ix_ses_ip ON sessions(ip_prefix, started);
  CREATE TABLE IF NOT EXISTS events(
    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, device_id TEXT, user_id TEXT, ts INTEGER,
    type TEXT, path TEXT, page_id TEXT, props TEXT);
  CREATE INDEX IF NOT EXISTS ix_ev_ses ON events(session_id, ts);
  CREATE INDEX IF NOT EXISTS ix_ev_ts ON events(ts);
  CREATE INDEX IF NOT EXISTS ix_ev_type ON events(type, ts);
  CREATE TABLE IF NOT EXISTS replays(
    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, device_id TEXT, page_id TEXT, path TEXT,
    seq INTEGER, ts INTEGER, bytes INTEGER, data TEXT);
  CREATE INDEX IF NOT EXISTS ix_rp ON replays(session_id, page_id, seq);
  CREATE TABLE IF NOT EXISTS links(
    user_id TEXT, device_id TEXT, first INTEGER, last INTEGER, email_hash TEXT, logins INTEGER DEFAULT 1,
    PRIMARY KEY(user_id, device_id));
  CREATE INDEX IF NOT EXISTS ix_links_dev ON links(device_id);
  CREATE TABLE IF NOT EXISTS id_history(
    device_id TEXT, ts INTEGER, method TEXT, confidence REAL, stable_hash TEXT, storage TEXT);
  CREATE INDEX IF NOT EXISTS ix_idh ON id_history(device_id, ts);
  `);
  return db;
}
module.exports = { open };
