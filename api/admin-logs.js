// Admin-only: admin action log (settings changes, user management, logins, data import/export)
// Read-only list, newest first.

const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { getDb } = require("../lib/localdb");

const authFailures = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    if (!isAuthorized(req)) {
      if (!rateLimit(authFailures, getClientKey(req), 12, 5 * 60 * 1000)) {
        return res.status(429).json({ error: "尝试太频繁了，请稍后再试" });
      }
      return res.status(401).json({ error: "管理口令不正确" });
    }
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "后台未配置 ADMIN_TOKEN" });
  }

  if (req.query.download === "1") {
    const all = getDb()
      .prepare("SELECT * FROM admin_logs ORDER BY created_at DESC")
      .all();
    const { toCsv } = require("../lib/csv");
    const csv = toCsv(["id", "action", "detail", "created_at"], all.map((row) => [row.id, row.action, row.detail, row.created_at]));
    const stamp = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="wishwall-admin-logs-${stamp}.csv"`
    });
    return res.end(csv);
  }

  const rows = getDb()
    .prepare(
      "SELECT id, action, detail, created_at FROM admin_logs ORDER BY created_at DESC LIMIT 200"
    )
    .all();

  return res.status(200).json({
    logs: rows.map((row) => ({
      id: row.id,
      action: row.action,
      detail: row.detail,
      createdAt: row.created_at
    }))
  });
};

function isAuthorized(req) {
  const token = process.env.ADMIN_TOKEN || "";
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerToken = req.headers["x-admin-token"] || "";
  return (token !== "" && (safeTokenEqual(bearer, token) || safeTokenEqual(headerToken, token))) || isSessionAdmin(req) || isPasswordAdmin(req);
}

function safeTokenEqual(provided, expected) {
  const providedHash = crypto.createHash("sha256").update(String(provided || "")).digest();
  const expectedHash = crypto.createHash("sha256").update(String(expected || "")).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

function rateLimit(bucket, key, maxAttempts, windowMs) {
  const now = Date.now();
  const entry = bucket.get(key) || { count: 0, resetAt: now + windowMs };
  if (entry.resetAt <= now) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }
  entry.count += 1;
  bucket.set(key, entry);
  for (const [itemKey, item] of bucket) {
    if (item.resetAt <= now) {
      bucket.delete(itemKey);
    }
  }
  return entry.count <= maxAttempts;
}

function getClientKey(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

function setJsonHeaders(res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
}
