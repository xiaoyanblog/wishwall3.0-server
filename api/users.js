// Admin-only visitor account management: list users, ban/unban,
// delete (account + sessions + their wishes).

const crypto = require("crypto");
const { getDb } = require("../lib/localdb");

const authFailures = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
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

  const pathname = new URL(req.url, "http://localhost").pathname;

  if (pathname === "/api/users" && req.method === "GET") {
    return listUsers(res);
  }

  const itemMatch = pathname.match(/^\/api\/users\/([0-9a-fA-F-]{36})$/);
  if (itemMatch && req.method === "PATCH") {
    return await updateUser(req, res, itemMatch[1]);
  }
  if (itemMatch && req.method === "DELETE") {
    return deleteUser(res, itemMatch[1]);
  }

  return res.status(404).json({ error: "Not found" });
};

function listUsers(res) {
  const rows = getDb()
    .prepare(
      `SELECT u.id, u.email, u.nickname, u.banned, u.created_at,
              (SELECT COUNT(*) FROM wishes w WHERE w.user_id = u.id) AS wish_count
       FROM users u ORDER BY u.created_at DESC LIMIT 500`
    )
    .all();
  return res.status(200).json({
    users: rows.map((row) => ({
      id: row.id,
      email: row.email,
      nickname: row.nickname || "",
      banned: Boolean(row.banned),
      wishCount: row.wish_count,
      createdAt: row.created_at
    }))
  });
}

async function updateUser(req, res, userId) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  if (typeof body.banned !== "boolean") {
    return res.status(400).json({ error: "参数不正确" });
  }
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  db.prepare("UPDATE users SET banned = ? WHERE id = ?").run(body.banned ? 1 : 0, userId);
  if (body.banned) {
    db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
  }
  return res.status(200).json({ ok: true });
}

function deleteUser(res, userId) {
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  db.prepare("DELETE FROM wishes WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  return res.status(200).json({ ok: true });
}

function isAuthorized(req) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) {
    throw new Error("Missing ADMIN_TOKEN");
  }
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerToken = req.headers["x-admin-token"] || "";
  return safeTokenEqual(bearer, token) || safeTokenEqual(headerToken, token);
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

function isJsonRequest(req) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  return contentType.includes("application/json");
}

function readJson(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 16 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function setJsonHeaders(res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
}
