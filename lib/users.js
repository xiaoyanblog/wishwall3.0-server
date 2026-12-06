// Visitor account helpers: password hashing (scrypt), session tokens.
// Used by api/auth.js and api/wishes.js. All state lives in the local
// SQLite database (users / user_sessions tables).

const crypto = require("crypto");
const { getDb } = require("./localdb");

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

function verifyPassword(password, stored) {
  try {
    const [saltHex, hashHex] = String(stored || "").split(":");
    if (!saltHex || !hashHex) {
      return false;
    }
    const expected = Buffer.from(hashHex, "hex");
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, "hex"), expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch (error) {
    return false;
  }
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

function createSession(userId) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  db.prepare("INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(
    hashToken(token),
    userId,
    new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    now.toISOString()
  );
  return token;
}

function getSessionUser(token) {
  if (!token) {
    return null;
  }
  const db = getDb();
  const session = db
    .prepare("SELECT user_id, expires_at FROM user_sessions WHERE token_hash = ?")
    .get(hashToken(token));
  if (!session) {
    return null;
  }
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    db.prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  const user = db
    .prepare("SELECT id, email, nickname, recovery_email, register_ip, last_login_at, last_login_ip, banned, role, safe_browsing, points, vip_until, created_at FROM users WHERE id = ?")
    .get(session.user_id);
  if (!user || user.banned) {
    // Banned accounts lose all live sessions immediately.
    db.prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  return user;
}

function deleteSession(token) {
  if (!token) {
    return;
  }
  getDb().prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(hashToken(token));
}

function bearerToken(req) {
  const header = String((req.headers && req.headers.authorization) || "");
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : "";
}

// The user behind the request's Authorization header, or null.
function currentUser(req) {
  return getSessionUser(bearerToken(req));
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  bearerToken,
  currentUser
};
