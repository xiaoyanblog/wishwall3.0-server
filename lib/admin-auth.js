// Admin authorization via a visitor session: a registered user whose
// role is "admin" (and who is not banned) may use the admin APIs with
// their normal login token, as an alternative to the ADMIN_TOKEN.
// The role is assigned by an existing admin in the dashboard's user
// management; it is never self-service.
const crypto = require("crypto");
const { getDb } = require("./localdb");

function sessionAdminUser(req) {
  try {
    const auth = (req.headers && req.headers.authorization) || "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!bearer) {
      return null;
    }
    const hash = crypto.createHash("sha256").update(bearer).digest("hex");
    const row = getDb()
      .prepare(
        `SELECT u.id, u.email, u.nickname, u.role
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.banned = 0 AND u.role = 'admin'`
      )
      .get(hash, new Date().toISOString());
    return row || null;
  } catch (error) {
    return null;
  }
}

function isSessionAdmin(req) {
  return !!sessionAdminUser(req);
}

module.exports = { isSessionAdmin, sessionAdminUser };
