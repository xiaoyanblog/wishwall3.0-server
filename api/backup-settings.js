// Settings for automatic email backups (shown in the admin Data
// Migration panel). Sending itself lives in lib/backup-mailer.js and
// uses the Brevo configuration from notification_settings.

const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { request: dbRequest } = require("../lib/localdb");
const { loadBackupSettings, sendBackup } = require("../lib/backup-mailer");

const FREQUENCIES = new Set(["daily", "weekly", "onchange"]);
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
    try {
      return res.status(200).json({ settings: await presentSettings() });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: "读取备份设置失败" });
    }
  }

  if (req.method === "PATCH") {
    if (!isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    return updateSettings(req, res);
  }

  if (req.method === "POST") {
    if (!isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    return sendNow(req, res);
  }

  return res.status(405).json({ error: "Method not allowed" });
};

async function presentSettings() {
  const settings = await loadBackupSettings();
  return {
    enabled: settings.enabled,
    recipientEmail: settings.recipientEmail,
    frequency: settings.frequency,
    lastSentAt: settings.lastSentAt,
    logEmailEnabled: settings.logEmailEnabled,
    logRecipientEmail: settings.logRecipientEmail,
    editLogLimit: settings.editLogLimit,
    adminLogLimit: settings.adminLogLimit
  };
}

async function updateSettings(req, res) {
  try {
    const body = await readJson(req);
    const current = await loadBackupSettings();
    const frequency = FREQUENCIES.has(body.frequency) ? body.frequency : "daily";
    const clampLimit = (value, fallback) => {
      const number = Number(value);
      return Number.isFinite(number) && number >= 10 ? Math.min(10000, Math.floor(number)) : fallback;
    };
    await dbRequest("/rest/v1/backup_settings?id=eq.1", {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        enabled: Boolean(body.enabled),
        recipient_email: cleanEmail(body.recipientEmail, 300),
        frequency,
        log_email_enabled: body.logEmailEnabled === undefined ? (current.logEmailEnabled ? 1 : 0) : (body.logEmailEnabled ? 1 : 0),
        log_recipient_email: body.logRecipientEmail === undefined ? current.logRecipientEmail : cleanEmail(body.logRecipientEmail, 300),
        edit_log_limit: body.editLogLimit === undefined ? current.editLogLimit : clampLimit(body.editLogLimit, current.editLogLimit),
        admin_log_limit: body.adminLogLimit === undefined ? current.adminLogLimit : clampLimit(body.adminLogLimit, current.adminLogLimit),
        updated_at: new Date().toISOString()
      })
    });
    try {
      require("../lib/admin-log").logAdminAction("修改邮件备份设置");
    } catch (error) { /* logging is best-effort */ }
    try {
      require("../lib/log-rotation").checkLogRotation().catch(() => {});
    } catch (error) { /* rotation is best-effort */ }
    return res.status(200).json({ settings: await presentSettings() });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "保存备份设置失败" });
  }
}

async function sendNow(req, res) {
  try {
    const body = await readJson(req);
    if (body.action !== "send-now") {
      return res.status(400).json({ error: "未知操作" });
    }
    const result = await sendBackup("manual");
    if (result.ok) {
      try {
        require("../lib/admin-log").logAdminAction("手动发送备份邮件", result.recipient || "");
      } catch (error) { /* logging is best-effort */ }
    }
    if (!result.ok) {
      return res.status(400).json({ error: result.error || "发送失败" });
    }
    return res.status(200).json({ ok: true, messageId: result.messageId || "", recipient: result.recipient });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "发送备份邮件失败" });
  }
}

function cleanEmail(value, maxLength) {
  return String(value || "").replace(/\s+/g, "").trim().slice(0, maxLength);
}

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
      if (raw.length > 64 * 1024) {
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
