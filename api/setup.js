// First-run setup wizard API (WordPress-style installer).
//
// The wizard is available only on a fresh install: while neither an
// ADMIN_TOKEN environment variable nor a setup-created admin password
// exists. Step 1 creates the admin password (stored as a scrypt hash
// in app_meta; it then works as an admin credential). Later steps
// must present that password as the bearer credential. The finish
// step closes the wizard permanently.
const { getDb } = require("../lib/localdb");
const { getMeta, setMeta } = require("../lib/app-meta");
const { hashPassword } = require("../lib/users");
const { isPasswordAdmin } = require("../lib/admin-auth");
const { logAdminAction } = require("../lib/admin-log");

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
      if (raw.length > 32 * 1024) {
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

function hasEnvToken() {
  return Boolean(process.env.ADMIN_TOKEN);
}

function isConfigured() {
  return hasEnvToken() || Boolean(getMeta("admin_password_hash"));
}

function isFinished() {
  return Boolean(getMeta("setup_completed_at"));
}

function cleanEmail(value) {
  const text = String(value || "").trim().slice(0, 300);
  return /^[^\s@<>]+@(?:[^\s@<>.]+\.)+[^\s@<>.]+$/.test(text) ? text : "";
}

function cleanText(value, max) {
  return String(value || "").replace(/[<>]/g, "").trim().slice(0, max);
}

async function handlePassword(req, res) {
  if (isConfigured()) {
    return res.status(403).json({ error: "后台密码已设置，安装向导已关闭" });
  }
  const body = await readJson(req);
  const password = String(body.password || "");
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "密码长度需为 8-72 位" });
  }
  setMeta("admin_password_hash", hashPassword(password));
  logAdminAction("通过安装向导设置后台密码");
  return res.status(200).json({ ok: true });
}

async function handleMail(req, res) {
  if (isFinished()) {
    return res.status(403).json({ error: "安装向导已完成" });
  }
  if (!isPasswordAdmin(req)) {
    return res.status(401).json({ error: "请先设置后台密码" });
  }
  const body = await readJson(req);
  const db = getDb();
  db.prepare("INSERT OR IGNORE INTO notification_settings (id) VALUES (1)").run();
  db.prepare("INSERT OR IGNORE INTO backup_settings (id, updated_at) VALUES (1, ?)").run(new Date().toISOString());

  const brevoApiKey = cleanText(body.brevoApiKey, 300);
  const senderEmail = cleanEmail(body.senderEmail);
  const senderName = cleanText(body.senderName, 80) || "Wish Wall";
  const recipientEmail = cleanEmail(body.recipientEmail);
  if ((brevoApiKey || senderEmail || recipientEmail) && (!brevoApiKey || !senderEmail || !recipientEmail)) {
    return res.status(400).json({ error: "发信配置要填就请填完整：Brevo API Key、发件邮箱、收件邮箱缺一不可（也可以全部留空跳过）" });
  }
  if (brevoApiKey) {
    db.prepare(
      "UPDATE notification_settings SET brevo_api_key = ?, sender_email = ?, sender_name = ?, recipient_email = ?, enabled = 1 WHERE id = 1"
    ).run(brevoApiKey, senderEmail, senderName, recipientEmail);
  }

  const backupRecipient = cleanEmail(body.backupRecipient);
  db.prepare("UPDATE backup_settings SET enabled = ?, recipient_email = ? WHERE id = 1").run(
    body.backupEnabled && backupRecipient ? 1 : 0,
    backupRecipient
  );
  logAdminAction("通过安装向导保存邮件设置");
  return res.status(200).json({ ok: true });
}

async function handleFinish(req, res) {
  if (!isConfigured()) {
    return res.status(400).json({ error: "请先设置后台密码" });
  }
  if (!hasEnvToken() && !isPasswordAdmin(req)) {
    return res.status(401).json({ error: "需要后台密码确认" });
  }
  setMeta("setup_completed_at", new Date().toISOString());
  logAdminAction("完成安装向导");
  return res.status(200).json({ ok: true });
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === "GET") {
      return res.status(200).json({
        configured: isConfigured(),
        finished: isFinished(),
        hasEnvToken: hasEnvToken()
      });
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    const body = await readJson(req);
    req.body = body;
    if (body.action === "password") {
      return await handlePassword(req, res);
    }
    if (body.action === "mail") {
      return await handleMail(req, res);
    }
    if (body.action === "finish") {
      return await handleFinish(req, res);
    }
    return res.status(400).json({ error: "未知操作" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "安装向导出错，请重试" });
  }
};
