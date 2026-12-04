-- Wish Wall 3.0 (self-hosted) — SQLite schema, for reference only.
-- You do NOT need to run this file: lib/localdb.js creates these tables
-- automatically on first start in data/wishwall.db.

CREATE TABLE IF NOT EXISTS wishes (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '匿名',
  type TEXT NOT NULL DEFAULT 'love',
  color TEXT NOT NULL DEFAULT 'green',
  status TEXT NOT NULL DEFAULT '',
  done_note TEXT NOT NULL DEFAULT '',
  done_image TEXT NOT NULL DEFAULT '',
  ai_reply TEXT NOT NULL DEFAULT '',
  position_left REAL,
  position_top REAL,
  position_rotate REAL,
  z_index INTEGER NOT NULL DEFAULT 200,
  approved INTEGER NOT NULL DEFAULT 1,
  ip_address TEXT NOT NULL DEFAULT '',
  ip_recorded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wishes_approved_created_at_idx ON wishes (approved, created_at DESC);
CREATE INDEX IF NOT EXISTS wishes_created_at_idx ON wishes (created_at DESC);

CREATE TABLE IF NOT EXISTS security_settings (
  id INTEGER PRIMARY KEY,
  record_ip INTEGER NOT NULL DEFAULT 0,
  daily_limit_enabled INTEGER NOT NULL DEFAULT 0,
  daily_limit_count INTEGER NOT NULL DEFAULT 5,
  captcha_enabled INTEGER NOT NULL DEFAULT 0,
  admin_captcha_enabled INTEGER NOT NULL DEFAULT 0,
  captcha_site_key TEXT NOT NULL DEFAULT '',
  captcha_secret TEXT NOT NULL DEFAULT '',
  captcha_verify_url TEXT NOT NULL DEFAULT '',
  captcha_help TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO security_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS notification_settings (
  id INTEGER PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'brevo',
  recipient_email TEXT NOT NULL DEFAULT '',
  sender_email TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT 'Wish Wall',
  subject_prefix TEXT NOT NULL DEFAULT 'New wish',
  brevo_api_key TEXT NOT NULL DEFAULT '',
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure INTEGER NOT NULL DEFAULT 0,
  smtp_user TEXT NOT NULL DEFAULT '',
  smtp_pass TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO notification_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS notification_logs (
  id TEXT PRIMARY KEY,
  wish_id TEXT,
  provider TEXT NOT NULL DEFAULT 'brevo',
  recipient_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  message_id TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notification_logs_created_at_idx ON notification_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS backup_settings (
  id INTEGER PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  recipient_email TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL DEFAULT 'daily',
  last_sent_at TEXT NOT NULL DEFAULT '',
  last_signature TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO backup_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS wish_submission_logs (
  id TEXT PRIMARY KEY,
  ip_address TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wish_submission_logs_ip_created_at_idx ON wish_submission_logs (ip_address, created_at DESC);
