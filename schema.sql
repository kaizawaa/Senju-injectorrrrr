-- Cloudflare D1 Schema for Icy Panel
-- Run: wrangler d1 execute icy-panel-db --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id_users INTEGER PRIMARY KEY AUTOINCREMENT,
  fullname TEXT,
  username TEXT NOT NULL UNIQUE,
  email TEXT DEFAULT '',
  level INTEGER NOT NULL DEFAULT 3,
  saldo INTEGER DEFAULT 0,
  status INTEGER DEFAULT 1,
  uplink TEXT DEFAULT '',
  password TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  expiration_date TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS keys_code (
  id_keys INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  user_key TEXT UNIQUE,
  duration INTEGER DEFAULT NULL,
  expired_date TEXT DEFAULT NULL,
  max_devices INTEGER DEFAULT 1,
  devices TEXT DEFAULT NULL,
  status INTEGER DEFAULT 1,
  registrator TEXT DEFAULT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS Feature (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ESP TEXT NOT NULL DEFAULT 'false',
  Item TEXT NOT NULL DEFAULT 'false',
  SilentAim TEXT NOT NULL DEFAULT 'false',
  AIM TEXT NOT NULL DEFAULT 'false',
  BulletTrack TEXT NOT NULL DEFAULT 'false',
  Memory TEXT NOT NULL DEFAULT 'false',
  Floating TEXT NOT NULL DEFAULT 'false',
  Setting TEXT NOT NULL DEFAULT 'false'
);

CREATE TABLE IF NOT EXISTS onoff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'on',
  myinput TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS modname (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  modname TEXT NOT NULL DEFAULT 'Icy Panel'
);

CREATE TABLE IF NOT EXISTS history (
  id_history INTEGER PRIMARY KEY AUTOINCREMENT,
  keys_id TEXT,
  user_do TEXT,
  info TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_code (
  id_reff INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  Referral TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 3,
  set_saldo INTEGER NOT NULL DEFAULT 0,
  used_by TEXT DEFAULT '',
  created_by TEXT DEFAULT 'Owner',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  acc_expiration TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS visitor_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_address TEXT NOT NULL,
  timestamp TEXT DEFAULT (datetime('now')),
  visited_page TEXT DEFAULT '',
  access_status TEXT DEFAULT 'Unknown'
);

-- Seed data
INSERT OR IGNORE INTO Feature (id, ESP, Item, SilentAim, AIM, BulletTrack, Memory, Floating, Setting)
  VALUES (1,'true','false','false','false','false','false','false','false');

INSERT OR IGNORE INTO onoff (id, status, myinput) VALUES (1,'on','');
INSERT OR IGNORE INTO modname (id, modname) VALUES (1,'Icy Panel');

-- Default admin: password = admin123 (change immediately!)
-- bcrypt hash of 'admin123'
INSERT OR IGNORE INTO users (id_users, fullname, username, level, saldo, status, uplink, password)
  VALUES (1,'Admin','admin',1,999999,1,'admin','$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lh7S');
