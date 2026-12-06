// Local SQLite data layer for Wish Wall 3.0 (self-hosted edition).
//
// Replaces the Supabase PostgREST calls used by the original Vercel version.
// The api/*.js handlers keep calling `supabaseRequest(path, options)` with
// PostgREST-style paths; this module translates those calls to SQL against a
// SQLite database file stored on the server itself.
//
// Database file: process.env.WISHWALL_DB or <project>/data/wishwall.db
// Requires Node.js >= 22.5 (built-in node:sqlite).

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const DB_PATH = process.env.WISHWALL_DB || path.join(__dirname, "..", "data", "wishwall.db");

const BOOLEAN_COLUMNS = new Set([
  "approved",
  "ip_recorded",
  "record_ip",
  "daily_limit_enabled",
  "captcha_enabled",
  "admin_captcha_enabled",
  "enabled",
  "smtp_secure"
]);

const TABLES = {
  wishes: {
    columns: [
      "id", "content", "nickname", "type", "color", "status", "done_note",
      "done_image", "ai_reply", "position_left", "position_top",
      "position_rotate", "z_index", "approved", "ip_address", "ip_recorded",
      "user_id", "pinned", "pinned_at", "pinned_until", "created_at"
    ],
    defaults: () => ({
      id: crypto.randomUUID(),
      nickname: "匿名",
      type: "love",
      color: "green",
      status: "",
      done_note: "",
      done_image: "",
      ai_reply: "",
      position_left: null,
      position_top: null,
      position_rotate: null,
      z_index: 200,
      approved: 1,
      ip_address: "",
      ip_recorded: 0,
      user_id: "",
      pinned: 0,
      pinned_at: "",
      pinned_until: "",
      created_at: new Date().toISOString()
    })
  },
  security_settings: {
    columns: [
      "id", "record_ip", "daily_limit_enabled", "daily_limit_count",
      "captcha_enabled", "admin_captcha_enabled", "captcha_site_key",
      "captcha_secret", "captcha_verify_url", "captcha_help",
      "require_login_to_post", "captcha_provider", "recaptcha_version",
      "recaptcha_china", "recaptcha_threshold",
      "hcaptcha_site_key", "hcaptcha_secret", "hcaptcha_verify_url",
      "recaptcha_site_key", "recaptcha_secret", "recaptcha_verify_url",
      "recaptcha_v2_site_key", "recaptcha_v2_secret", "recaptcha_v2_verify_url",
      "recaptcha_v3_site_key", "recaptcha_v3_secret", "recaptcha_v3_verify_url",
      "altcha_secret", "altcha_code_enabled",
      "captcha_on_post_anon", "captcha_on_post_user", "captcha_on_login",
      "captcha_on_register", "captcha_on_forgot", "captcha_on_send_code", "captcha_on_ticket",
      "intro_display", "updated_at"
    ],
    defaults: () => ({
      id: 1,
      record_ip: 0,
      daily_limit_enabled: 0,
      daily_limit_count: 5,
      captcha_enabled: 0,
      admin_captcha_enabled: 0,
      captcha_site_key: "",
      captcha_secret: "",
      captcha_verify_url: "",
      captcha_help: "",
      require_login_to_post: 0,
      captcha_provider: "hcaptcha",
      recaptcha_version: "v2",
      recaptcha_china: 0,
      recaptcha_threshold: 0.5,
      hcaptcha_site_key: "",
      hcaptcha_secret: "",
      hcaptcha_verify_url: "",
      recaptcha_site_key: "",
      recaptcha_secret: "",
      recaptcha_verify_url: "",
      recaptcha_v2_site_key: "",
      recaptcha_v2_secret: "",
      recaptcha_v2_verify_url: "",
      recaptcha_v3_site_key: "",
      recaptcha_v3_secret: "",
      recaptcha_v3_verify_url: "",
      altcha_secret: "",
      altcha_code_enabled: 1,
      captcha_on_post_anon: 1,
      captcha_on_post_user: 1,
      captcha_on_login: 0,
      captcha_on_register: 0,
      captcha_on_forgot: 0,
      captcha_on_send_code: 0,
      captcha_on_ticket: 1,
      intro_display: "popup",
      updated_at: new Date().toISOString()
    })
  },
  notification_settings: {
    columns: [
      "id", "enabled", "provider", "recipient_email", "sender_email",
      "sender_name", "subject_prefix", "brevo_api_key", "smtp_host",
      "smtp_port", "smtp_secure", "smtp_user", "smtp_pass", "updated_at"
    ],
    defaults: () => ({
      id: 1,
      enabled: 0,
      provider: "brevo",
      recipient_email: "",
      sender_email: "",
      sender_name: "Wish Wall",
      subject_prefix: "New wish",
      brevo_api_key: "",
      smtp_host: "",
      smtp_port: 587,
      smtp_secure: 0,
      smtp_user: "",
      smtp_pass: "",
      updated_at: new Date().toISOString()
    })
  },
  notification_logs: {
    columns: [
      "id", "wish_id", "provider", "recipient_email", "subject", "status",
      "message_id", "error_message", "created_at"
    ],
    defaults: () => ({
      id: crypto.randomUUID(),
      wish_id: null,
      provider: "brevo",
      recipient_email: "",
      subject: "",
      status: "pending",
      message_id: "",
      error_message: "",
      created_at: new Date().toISOString()
    })
  },
  wish_submission_logs: {
    columns: ["id", "ip_address", "created_at"],
    defaults: () => ({
      id: crypto.randomUUID(),
      created_at: new Date().toISOString()
    })
  },
  backup_settings: {
    columns: [
      "id", "enabled", "recipient_email", "frequency", "last_sent_at",
      "last_signature", "log_email_enabled", "log_recipient_email",
      "edit_log_limit", "admin_log_limit", "updated_at"
    ],
    defaults: () => ({
      id: 1,
      enabled: 0,
      recipient_email: "",
      frequency: "daily",
      last_sent_at: "",
      last_signature: "",
      log_email_enabled: 0,
      log_recipient_email: "",
      edit_log_limit: 200,
      admin_log_limit: 500,
      updated_at: new Date().toISOString()
    })
  }
};

let db = null;

function getDb() {
  if (db) {
    return db;
  }

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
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
      require_login_to_post INTEGER NOT NULL DEFAULT 0,
      captcha_provider TEXT NOT NULL DEFAULT 'hcaptcha',
      recaptcha_version TEXT NOT NULL DEFAULT 'v2',
      recaptcha_china INTEGER NOT NULL DEFAULT 0,
      recaptcha_threshold REAL NOT NULL DEFAULT 0.5,
      hcaptcha_site_key TEXT NOT NULL DEFAULT '',
      hcaptcha_secret TEXT NOT NULL DEFAULT '',
      hcaptcha_verify_url TEXT NOT NULL DEFAULT '',
      recaptcha_site_key TEXT NOT NULL DEFAULT '',
      recaptcha_secret TEXT NOT NULL DEFAULT '',
      recaptcha_verify_url TEXT NOT NULL DEFAULT '',
      recaptcha_v2_site_key TEXT NOT NULL DEFAULT '',
      recaptcha_v2_secret TEXT NOT NULL DEFAULT '',
      recaptcha_v2_verify_url TEXT NOT NULL DEFAULT '',
      recaptcha_v3_site_key TEXT NOT NULL DEFAULT '',
      recaptcha_v3_secret TEXT NOT NULL DEFAULT '',
      recaptcha_v3_verify_url TEXT NOT NULL DEFAULT '',
      altcha_secret TEXT NOT NULL DEFAULT '',
      altcha_code_enabled INTEGER NOT NULL DEFAULT 1,
      captcha_on_post_anon INTEGER NOT NULL DEFAULT 1,
      captcha_on_post_user INTEGER NOT NULL DEFAULT 1,
      captcha_on_login INTEGER NOT NULL DEFAULT 0,
      captcha_on_register INTEGER NOT NULL DEFAULT 0,
      captcha_on_forgot INTEGER NOT NULL DEFAULT 0,
      captcha_on_send_code INTEGER NOT NULL DEFAULT 0,
      captcha_on_ticket INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT ''
    );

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

    CREATE TABLE IF NOT EXISTS wish_submission_logs (
      id TEXT PRIMARY KEY,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wish_submission_logs_ip_created_at_idx ON wish_submission_logs (ip_address, created_at DESC);

    CREATE TABLE IF NOT EXISTS backup_settings (
      id INTEGER PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      recipient_email TEXT NOT NULL DEFAULT '',
      frequency TEXT NOT NULL DEFAULT 'daily',
      last_sent_at TEXT NOT NULL DEFAULT '',
      last_signature TEXT NOT NULL DEFAULT '',
      log_email_enabled INTEGER NOT NULL DEFAULT 0,
      log_recipient_email TEXT NOT NULL DEFAULT '',
      edit_log_limit INTEGER NOT NULL DEFAULT 200,
      admin_log_limit INTEGER NOT NULL DEFAULT 500,
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      nickname TEXT NOT NULL DEFAULT '',
      recovery_email TEXT NOT NULL DEFAULT '',
      register_ip TEXT NOT NULL DEFAULT '',
      last_login_at TEXT NOT NULL DEFAULT '',
      last_login_ip TEXT NOT NULL DEFAULT '',
      banned INTEGER NOT NULL DEFAULT 0,
      role TEXT NOT NULL DEFAULT 'user',
      safe_browsing INTEGER NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      vip_until TEXT NOT NULL DEFAULT '', 
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions (user_id);

    CREATE TABLE IF NOT EXISTS email_codes (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'register',
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS email_codes_email_idx ON email_codes (email, created_at DESC);

    CREATE TABLE IF NOT EXISTS wish_edit_logs (
      id TEXT PRIMARY KEY,
      wish_id TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL DEFAULT '',
      user_email TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT 'update',
      old_content TEXT NOT NULL DEFAULT '',
      new_content TEXT NOT NULL DEFAULT '',
      old_done_image TEXT NOT NULL DEFAULT '',
      new_done_image TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wish_edit_logs_created_idx ON wish_edit_logs (created_at DESC);

    CREATE TABLE IF NOT EXISTS wish_likes (
      wish_id TEXT NOT NULL,
      identity TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (wish_id, identity)
    );

    CREATE TABLE IF NOT EXISTS redeem_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      vip_days INTEGER NOT NULL DEFAULT 0,
      used_by TEXT NOT NULL DEFAULT '',
      used_at TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS checkins (
      user_id TEXT NOT NULL,
      day TEXT NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (user_id, day)
    );

    CREATE TABLE IF NOT EXISTS point_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL DEFAULT '',
      delta INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL DEFAULT '', 
      ticket_no TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      sender TEXT NOT NULL DEFAULT 'user',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS admin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS admin_logs_created_idx ON admin_logs (created_at DESC);
  `);
  // Migration for databases created before visitor accounts existed.
  const wishColumns = db.prepare("PRAGMA table_info(wishes)").all().map((row) => row.name);
  if (!wishColumns.includes("user_id")) {
    db.exec("ALTER TABLE wishes ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
  }
  if (!wishColumns.includes("pinned")) {
    db.exec("ALTER TABLE wishes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
  }
  if (!wishColumns.includes("pinned_at")) {
    db.exec("ALTER TABLE wishes ADD COLUMN pinned_at TEXT NOT NULL DEFAULT ''");
  }
  if (!wishColumns.includes("pinned_until")) {
    db.exec("ALTER TABLE wishes ADD COLUMN pinned_until TEXT NOT NULL DEFAULT ''");
  }
  const userColumns = db.prepare("PRAGMA table_info(users)").all().map((row) => row.name);
  if (!userColumns.includes("banned")) {
    db.exec("ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0");
  }
  const ticketColumns = db.prepare("PRAGMA table_info(tickets)").all().map((row) => row.name);
  if (ticketColumns.length && !ticketColumns.includes("user_id")) {
    db.exec("ALTER TABLE tickets ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
  }
  const securityColumns = db.prepare("PRAGMA table_info(security_settings)").all().map((row) => row.name);
  const extraSecurityColumns = [
    ["require_login_to_post", "INTEGER NOT NULL DEFAULT 0"],
    ["captcha_provider", "TEXT NOT NULL DEFAULT 'hcaptcha'"],
    ["recaptcha_version", "TEXT NOT NULL DEFAULT 'v2'"],
    ["recaptcha_china", "INTEGER NOT NULL DEFAULT 0"],
    ["recaptcha_threshold", "REAL NOT NULL DEFAULT 0.5"],
    ["hcaptcha_site_key", "TEXT NOT NULL DEFAULT ''"],
    ["hcaptcha_secret", "TEXT NOT NULL DEFAULT ''"],
    ["hcaptcha_verify_url", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_site_key", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_secret", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_verify_url", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v2_site_key", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v2_secret", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v2_verify_url", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v3_site_key", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v3_secret", "TEXT NOT NULL DEFAULT ''"],
    ["recaptcha_v3_verify_url", "TEXT NOT NULL DEFAULT ''"],
    ["altcha_secret", "TEXT NOT NULL DEFAULT ''"],
    ["altcha_code_enabled", "INTEGER NOT NULL DEFAULT 1"],
    ["captcha_on_post_anon", "INTEGER NOT NULL DEFAULT 1"],
    ["captcha_on_post_user", "INTEGER NOT NULL DEFAULT 1"],
    ["captcha_on_login", "INTEGER NOT NULL DEFAULT 0"],
    ["captcha_on_register", "INTEGER NOT NULL DEFAULT 0"],
    ["captcha_on_forgot", "INTEGER NOT NULL DEFAULT 0"],
    ["captcha_on_send_code", "INTEGER NOT NULL DEFAULT 0"],
    ["captcha_on_ticket", "INTEGER NOT NULL DEFAULT 1"],
    ["intro_display", "TEXT NOT NULL DEFAULT 'popup'"]
  ];
  for (const [name, def] of extraSecurityColumns) {
    if (securityColumns.length && !securityColumns.includes(name)) {
      db.exec(`ALTER TABLE security_settings ADD COLUMN ${name} ${def}`);
    }
  }
  const extraUserColumns = [
    ["role", "TEXT NOT NULL DEFAULT 'user'"],
    ["recovery_email", "TEXT NOT NULL DEFAULT ''"],
    ["register_ip", "TEXT NOT NULL DEFAULT ''"],
    ["last_login_at", "TEXT NOT NULL DEFAULT ''"],
    ["last_login_ip", "TEXT NOT NULL DEFAULT ''"],
    ["safe_browsing", "INTEGER NOT NULL DEFAULT 0"],
    ["points", "INTEGER NOT NULL DEFAULT 0"],
    ["vip_until", "TEXT NOT NULL DEFAULT ''"]
  ];
  for (const [name, def] of extraUserColumns) {
    if (!userColumns.includes(name)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def}`);
    }
  }
  const backupColumns = db.prepare("PRAGMA table_info(backup_settings)").all().map((row) => row.name);
  const extraBackupColumns = [
    ["log_email_enabled", "INTEGER NOT NULL DEFAULT 0"],
    ["log_recipient_email", "TEXT NOT NULL DEFAULT ''"],
    ["edit_log_limit", "INTEGER NOT NULL DEFAULT 200"],
    ["admin_log_limit", "INTEGER NOT NULL DEFAULT 500"]
  ];
  for (const [name, def] of extraBackupColumns) {
    if (backupColumns.length && !backupColumns.includes(name)) {
      db.exec(`ALTER TABLE backup_settings ADD COLUMN ${name} ${def}`);
    }
  }
  db.prepare("INSERT OR IGNORE INTO backup_settings (id, updated_at) VALUES (1, ?)").run(new Date().toISOString());
  // One-time seed: move the legacy shared captcha keys into the profile
  // of the provider that was active, so per-provider profiles start with
  // the configuration that is currently in use.
  db.exec(`UPDATE security_settings
    SET hcaptcha_site_key = captcha_site_key, hcaptcha_secret = captcha_secret, hcaptcha_verify_url = captcha_verify_url
    WHERE id = 1 AND captcha_provider = 'hcaptcha' AND hcaptcha_site_key = '' AND captcha_site_key <> ''`);
  db.exec(`UPDATE security_settings
    SET recaptcha_site_key = captcha_site_key, recaptcha_secret = captcha_secret, recaptcha_verify_url = captcha_verify_url
    WHERE id = 1 AND captcha_provider = 'recaptcha' AND recaptcha_site_key = '' AND captcha_site_key <> ''`);
  // Same idea one level down: the version-agnostic reCAPTCHA profile
  // belongs to whichever version (v2/v3) is currently selected.
  db.exec(`UPDATE security_settings
    SET recaptcha_v2_site_key = recaptcha_site_key, recaptcha_v2_secret = recaptcha_secret, recaptcha_v2_verify_url = recaptcha_verify_url
    WHERE id = 1 AND recaptcha_version = 'v2' AND recaptcha_v2_site_key = '' AND recaptcha_site_key <> ''`);
  db.exec(`UPDATE security_settings
    SET recaptcha_v3_site_key = recaptcha_site_key, recaptcha_v3_secret = recaptcha_secret, recaptcha_v3_verify_url = recaptcha_verify_url
    WHERE id = 1 AND recaptcha_version = 'v3' AND recaptcha_v3_site_key = '' AND recaptcha_site_key <> ''`);

  db.prepare("INSERT OR IGNORE INTO security_settings (id, updated_at) VALUES (1, ?)").run(new Date().toISOString());
  db.prepare("INSERT OR IGNORE INTO notification_settings (id, updated_at) VALUES (1, ?)").run(new Date().toISOString());
  return db;
}

function toDbValue(column, value) {
  if (value === undefined) {
    return null;
  }
  if (BOOLEAN_COLUMNS.has(column)) {
    return value ? 1 : 0;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  return value;
}

function fromDbRow(table, row, selectColumns) {
  if (!row) {
    return row;
  }
  const out = {};
  const columns = selectColumns && selectColumns.length ? selectColumns : TABLES[table].columns;
  for (const column of columns) {
    let value = row[column];
    if (BOOLEAN_COLUMNS.has(column) && value !== null && value !== undefined) {
      value = Boolean(value);
    }
    out[column] = value === undefined ? null : value;
  }
  return out;
}

function parseFilterValue(column, raw) {
  if (BOOLEAN_COLUMNS.has(column)) {
    if (raw === "true") return 1;
    if (raw === "false") return 0;
  }
  if ((column === "id" && /^\d+$/.test(raw)) || column === "z_index" || column === "daily_limit_count" || column === "smtp_port") {
    return Number(raw);
  }
  return raw;
}

const OPERATORS = { eq: "=", neq: "!=", gte: ">=", gt: ">", lte: "<=", lt: "<" };

function buildWhere(table, params) {
  const clauses = [];
  const values = [];
  for (const [key, raw] of params.entries()) {
    if (["select", "order", "limit", "offset"].includes(key)) {
      continue;
    }
    if (!TABLES[table].columns.includes(key)) {
      continue;
    }
    const match = /^([a-z]+)\.(.*)$/s.exec(raw);
    if (!match || !OPERATORS[match[1]]) {
      continue;
    }
    clauses.push(`${key} ${OPERATORS[match[1]]} ?`);
    values.push(parseFilterValue(key, match[2]));
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "", values };
}

// Drop-in replacement for the old supabaseRequest(path, options).
async function request(requestPath, options = {}) {
  const database = getDb();
  const method = (options.method || "GET").toUpperCase();
  const parsed = new URL(requestPath, "http://localhost");
  const table = decodeURIComponent(parsed.pathname.replace(/^\/rest\/v1\//, ""));

  if (!TABLES[table]) {
    throw new Error(`Unknown table: ${table}`);
  }

  const params = parsed.searchParams;
  const prefer = String((options.headers && options.headers.Prefer) || "");
  const wantsRepresentation = prefer.includes("return=representation");
  const { sql: whereSql, values: whereValues } = buildWhere(table, params);

  if (method === "GET") {
    const selectRaw = params.get("select");
    const selectColumns = selectRaw
      ? selectRaw.split(",").map((c) => c.trim()).filter((c) => TABLES[table].columns.includes(c))
      : TABLES[table].columns;
    let sql = `SELECT ${selectColumns.join(", ")} FROM ${table}${whereSql}`;
    const orderRaw = params.get("order");
    if (orderRaw) {
      const [column, direction] = orderRaw.split(".");
      if (TABLES[table].columns.includes(column)) {
        sql += ` ORDER BY ${column} ${direction === "desc" ? "DESC" : "ASC"}`;
      }
    }
    const limit = Number(params.get("limit"));
    if (Number.isFinite(limit) && limit > 0) {
      sql += ` LIMIT ${Math.floor(limit)}`;
    }
    const rows = database.prepare(sql).all(...whereValues);
    return rows.map((row) => fromDbRow(table, row, selectColumns));
  }

  if (method === "POST") {
    const body = options.body ? JSON.parse(options.body) : {};
    const defaults = TABLES[table].defaults();
    const row = {};
    for (const column of TABLES[table].columns) {
      if (Object.prototype.hasOwnProperty.call(body, column) && body[column] !== undefined) {
        row[column] = toDbValue(column, body[column]);
      } else if (Object.prototype.hasOwnProperty.call(defaults, column)) {
        row[column] = defaults[column];
      } else {
        row[column] = null;
      }
    }
    const columns = TABLES[table].columns;
    database
      .prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
      .run(...columns.map((c) => row[c]));
    if (wantsRepresentation) {
      const inserted = database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.id);
      return [fromDbRow(table, inserted)];
    }
    return null;
  }

  if (method === "PATCH") {
    const body = options.body ? JSON.parse(options.body) : {};
    const updateColumns = Object.keys(body).filter((c) => TABLES[table].columns.includes(c) && c !== "id");
    if (updateColumns.length) {
      const setSql = updateColumns.map((c) => `${c} = ?`).join(", ");
      database
        .prepare(`UPDATE ${table} SET ${setSql}${whereSql}`)
        .run(...updateColumns.map((c) => toDbValue(c, body[c])), ...whereValues);
    }
    if (wantsRepresentation) {
      const rows = database.prepare(`SELECT * FROM ${table}${whereSql}`).all(...whereValues);
      return rows.map((row) => fromDbRow(table, row));
    }
    return null;
  }

  if (method === "DELETE") {
    database.prepare(`DELETE FROM ${table}${whereSql}`).run(...whereValues);
    return null;
  }

  throw new Error(`Unsupported method: ${method}`);
}

module.exports = { request, supabaseRequest: request, DB_PATH, getDb };
