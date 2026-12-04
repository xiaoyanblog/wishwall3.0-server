// Data export / import for migration between servers (self-hosted edition).
//
// GET  /api/backup  -> downloads a full JSON backup:
//                      wishes, security_settings, notification_settings,
//                      notification_logs. Admin token required.
// POST /api/backup  -> restores a backup produced by GET. This REPLACES all
//                      current data. Admin token + trusted origin required.
//
// wish_submission_logs are intentionally not exported: they only feed the
// daily rate limit and are meaningless on a new server.

const crypto = require("crypto");
const { request: dbRequest } = require("../lib/localdb");

const WISH_COLUMNS =
  "id,content,nickname,type,color,status,done_note,done_image,ai_reply,position_left,position_top,position_rotate,z_index,approved,ip_address,ip_recorded,created_at";
const SECURITY_COLUMNS =
  "id,record_ip,daily_limit_enabled,daily_limit_count,captcha_enabled,admin_captcha_enabled,captcha_site_key,captcha_secret,captcha_verify_url,captcha_help,updated_at";
const NOTIFICATION_COLUMNS =
  "id,enabled,provider,recipient_email,sender_email,sender_name,subject_prefix,brevo_api_key,smtp_host,smtp_port,smtp_secure,smtp_user,smtp_pass,updated_at";
const LOG_COLUMNS =
  "id,wish_id,provider,recipient_email,subject,status,message_id,error_message,created_at";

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

  if (req.method === "GET") {
    return exportData(res);
  }

  if (req.method === "POST") {
    if (!isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    return importData(req, res);
  }

  return res.status(405).json({ error: "Method not allowed" });
};

async function exportData(res) {
  try {
    const [wishes, security, notification, logs] = await Promise.all([
      dbRequest(`/rest/v1/wishes?select=${WISH_COLUMNS}&order=created_at.asc&limit=100000`),
      dbRequest(`/rest/v1/security_settings?id=eq.1&select=${SECURITY_COLUMNS}&limit=1`),
      dbRequest(`/rest/v1/notification_settings?id=eq.1&select=${NOTIFICATION_COLUMNS}&limit=1`),
      dbRequest(`/rest/v1/notification_logs?select=${LOG_COLUMNS}&order=created_at.asc&limit=100000`)
    ]);

    return res.status(200).json({
      app: "wishwall",
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: {
        wishes: wishes || [],
        security_settings: (security && security[0]) || null,
        notification_settings: (notification && notification[0]) || null,
        notification_logs: logs || []
      }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "导出失败" });
  }
}

async function importData(req, res) {
  try {
    const body = await readJson(req);

    if (!body || body.app !== "wishwall" || !body.tables || !Array.isArray(body.tables.wishes)) {
      return res.status(400).json({ error: "这不是有效的 Wish Wall 备份文件" });
    }

    const wishes = body.tables.wishes.slice(0, 100000);
    const logs = Array.isArray(body.tables.notification_logs)
      ? body.tables.notification_logs.slice(0, 100000)
      : [];

    // Replace everything: clear current tables first.
    await dbRequest("/rest/v1/notification_logs", { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await dbRequest("/rest/v1/wishes", { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await dbRequest("/rest/v1/wish_submission_logs", { method: "DELETE", headers: { Prefer: "return=minimal" } });

    for (const wish of wishes) {
      await dbRequest("/rest/v1/wishes", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(pickColumns(wish, WISH_COLUMNS))
      });
    }

    for (const log of logs) {
      await dbRequest("/rest/v1/notification_logs", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(pickColumns(log, LOG_COLUMNS))
      });
    }

    if (body.tables.security_settings) {
      await dbRequest("/rest/v1/security_settings?id=eq.1", {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(pickColumns(body.tables.security_settings, SECURITY_COLUMNS))
      });
    }

    if (body.tables.notification_settings) {
      await dbRequest("/rest/v1/notification_settings?id=eq.1", {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(pickColumns(body.tables.notification_settings, NOTIFICATION_COLUMNS))
      });
    }

    return res.status(200).json({
      ok: true,
      imported: { wishes: wishes.length, notificationLogs: logs.length }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "导入失败，数据可能不完整，请用备份文件重新导入" });
  }
}

function pickColumns(row, columnsCsv) {
  const out = {};
  if (!row || typeof row !== "object") {
    return out;
  }
  for (const column of columnsCsv.split(",")) {
    if (Object.prototype.hasOwnProperty.call(row, column) && row[column] !== undefined) {
      out[column] = row[column];
    }
  }
  return out;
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

function isTrustedOrigin(req) {
  const origin = req.headers.origin;

  if (!origin) {
    return true;
  }

  try {
    const originHost = new URL(origin).host;
    const requestHost = String(req.headers["x-forwarded-host"] || req.headers.host || "");
    return originHost === requestHost;
  } catch (error) {
    return false;
  }
}

function isJsonRequest(req) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  return contentType.includes("application/json");
}

function getClientKey(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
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
  return entry.count <= maxAttempts;
}

function readJson(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }

  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 16 * 1024 * 1024) {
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
