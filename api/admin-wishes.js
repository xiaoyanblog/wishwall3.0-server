const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { logAdminAction } = require("../lib/admin-log");


const ALLOWED_TYPES = new Set(["love", "wish", "feedback"]);
const ALLOWED_COLORS = new Set(["green", "yellow", "purple", "pink", "blue", "orange", "gold", "violet", "mint"]);
const ALLOWED_STATUS = new Set(["", "doing", "done"]);
const authFailures = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  try {
    if (req.method === "GET" && req.query.verify === "true") {
      const settings = await loadSecuritySettings();

      if (settings.adminCaptchaEnabled) {
        const verified = await verifyCaptcha({
          token: cleanCaptchaToken(req.headers["x-admin-captcha-token"] || req.query.captchaToken),
          settings,
          ip: cleanIp(getClientKey(req))
        });

        if (!verified) {
          return res.status(400).json({ error: "验证码验证失败" });
        }
      }
    }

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
    if (req.query.verify === "true") {
      logAdminAction("管理员登录");
      return res.status(200).json({ ok: true });
    }

    return listWishes(req, res);
  }

  if (req.method === "PATCH") {
    if (!isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }

    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }

    return updateWish(req, res);
  }

  if (req.method === "DELETE") {
    if (!isTrustedOrigin(req)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }

    return deleteWish(req, res);
  }

  return res.status(405).json({ error: "Method not allowed" });
};

async function listWishes(req, res) {
  try {
    const limit = clampNumber(Number(req.query.limit || 200), 1, 500);
    const rows = await supabaseRequest(
      `/rest/v1/wishes?select=id,content,nickname,type,color,status,done_note,done_image,ai_reply,position_left,position_top,position_rotate,z_index,approved,ip_address,ip_recorded,user_id,pinned,pinned_at,pinned_until,created_at&order=created_at.desc&limit=${limit}`
    );

    const wishes = rows.map(fromDatabaseRow);
    enrichWishUsers(wishes);
    return res.status(200).json({ wishes });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "读取后台数据失败" });
  }
}

async function updateWish(req, res) {
  try {
    const body = await readJson(req);
    const id = cleanId(body.id);

    if (!id) {
      return res.status(400).json({ error: "缺少留言 ID" });
    }

    const payload = buildUpdatePayload(body);

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({ error: "没有可更新的字段" });
    }

    const rows = await supabaseRequest(`/rest/v1/wishes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(payload)
    });

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: "留言不存在" });
    }

    const updatedWish = fromDatabaseRow(rows[0]);
    enrichWishUsers([updatedWish]);
    if (payload.pinned === 1 && updatedWish.userId) {
      notifyWishPinned(updatedWish).catch((error) => console.error(error));
    }
    logAdminAction("在后台修改留言", `留言 ID ${updatedWish.id}`);
    return res.status(200).json({ wish: updatedWish });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "更新留言失败" });
  }
}

async function notifyWishPinned(wish) {
  const { getDb } = require("../lib/localdb");
  const db = getDb();
  const user = db.prepare("SELECT id, email, nickname FROM users WHERE id = ?").get(wish.userId);
  if (!user) {
    return;
  }
  const forever = String(wish.pinnedUntil || "").startsWith("9999");
  const untilText = forever ? "无限期" : `到 ${new Date(wish.pinnedUntil).toLocaleDateString("zh-CN")} 结束`;
  const snippet = String(wish.content || "").slice(0, 60);
  try {
    const { createNotification } = require("../lib/notify");
    createNotification(db, user.id, "你的留言被置顶了", `管理员把你的留言「${snippet}」置顶了（${untilText}），打开便签墙就能在最上层看到它。`);
  } catch (error) {
    console.error(error);
  }
  try {
    const { sendMail } = require("../lib/mailer");
    await sendMail({
      to: user.email,
      subject: "你的留言被置顶啦",
      text: `你好，${user.nickname || "朋友"}：\n\n管理员把你的留言「${snippet}」置顶了（${untilText}）。\n打开便签墙看看：https://hi.zyw.best\n\n— 便签墙`
    });
  } catch (error) {
    console.error(error);
  }
}

async function deleteWish(req, res) {
  try {
    const id = cleanId(req.query.id || (await readJson(req)).id);

    if (!id) {
      return res.status(400).json({ error: "缺少留言 ID" });
    }

    await supabaseRequest(`/rest/v1/wishes?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });

    logAdminAction("在后台删除留言", `留言 ID ${id}`);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "删除留言失败" });
  }
}

function buildUpdatePayload(body) {
  const payload = {};

  if (typeof body.approved === "boolean") {
    payload.approved = body.approved;
  }

  if (typeof body.pinned === "boolean") {
    // Admin pinning is free; the admin picks a duration or
    // "forever" (the points-priced pins are the visitor path).
    if (body.pinned) {
      payload.pinned = 1;
      payload.pinned_at = new Date().toISOString();
      const days = Number(body.pinDays);
      payload.pinned_until = body.pinForever || !Number.isInteger(days) || days < 1 || days > 3650
        ? "9999-12-31T23:59:59.999Z"
        : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    } else {
      payload.pinned = 0;
      payload.pinned_at = "";
      payload.pinned_until = "";
    }
  }

  if (typeof body.content !== "undefined") {
    payload.content = cleanText(body.content, 200);
  }

  if (typeof body.nickname !== "undefined") {
    payload.nickname = cleanText(body.nickname || "匿名", 20) || "匿名";
  }

  if (ALLOWED_TYPES.has(body.type)) {
    payload.type = body.type;
  }

  if (ALLOWED_COLORS.has(body.color)) {
    payload.color = body.color;
  }

  if (ALLOWED_STATUS.has(body.status)) {
    payload.status = body.status;
  }

  if (typeof body.doneNote !== "undefined") {
    payload.done_note = cleanText(body.doneNote, 300);
  }

  if (typeof body.doneImage !== "undefined") {
    payload.done_image = cleanUrl(body.doneImage, 500);
  }

  if (typeof body.aiReply !== "undefined") {
    payload.ai_reply = cleanText(body.aiReply, 500);
  }

  return payload;
}

const supabaseRequest = require("../lib/localdb").request; // self-hosted: local SQLite on this server (was Supabase)

async function loadSecuritySettings() {
  const rows = await supabaseRequest("/rest/v1/security_settings?id=eq.1&select=admin_captcha_enabled,captcha_site_key,captcha_secret,captcha_verify_url,captcha_provider,recaptcha_version,recaptcha_china,recaptcha_threshold&limit=1");
  const row = rows && rows[0];

  if (!row) {
    return defaultSecuritySettings();
  }

  return {
    adminCaptchaEnabled: Boolean(row.admin_captcha_enabled),
    captchaSiteKey: row.captcha_site_key || "",
    captchaSecret: row.captcha_secret || "",
    captchaVerifyUrl: row.captcha_verify_url || "",
    captchaProvider: row.captcha_provider === "recaptcha" || row.captcha_provider === "altcha" ? row.captcha_provider : "hcaptcha",
    recaptchaVersion: row.recaptcha_version === "v3" ? "v3" : "v2",
    recaptchaChina: Boolean(row.recaptcha_china),
    recaptchaThreshold: Number.isFinite(Number(row.recaptcha_threshold)) ? Number(row.recaptcha_threshold) : 0.5
  };
}

function defaultSecuritySettings() {
  return {
    adminCaptchaEnabled: false,
    captchaSiteKey: "",
    captchaSecret: "",
    captchaVerifyUrl: "",
    captchaProvider: "hcaptcha",
    recaptchaVersion: "v2",
    recaptchaChina: false,
    recaptchaThreshold: 0.5
  };
}

function effectiveCaptchaVerifyUrl(settings) {
  if (settings.captchaVerifyUrl) {
    return settings.captchaVerifyUrl;
  }
  if (settings.captchaProvider === "recaptcha") {
    return settings.recaptchaChina
      ? "https://www.recaptcha.net/recaptcha/api/siteverify"
      : "https://www.google.com/recaptcha/api/siteverify";
  }
  return "https://hcaptcha.com/siteverify";
}

async function verifyCaptcha({ token, settings, ip }) {
  if (settings.captchaProvider === "altcha") {
    if (!token) {
      return false;
    }
    const { verifyAltchaPayload } = require("../lib/altcha");
    return verifyAltchaPayload(token, ip);
  }

  if (!token || !settings.captchaSecret) {
    return false;
  }

  try {
    const params = new URLSearchParams();
    params.set("secret", settings.captchaSecret);
    params.set("response", token);
    params.set("remoteip", ip);
    if (settings.captchaSiteKey) {
      params.set("sitekey", settings.captchaSiteKey);
    }

    const response = await fetch(effectiveCaptchaVerifyUrl(settings), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString()
    });
    const data = await response.json().catch(() => ({}));
    const ok = response.ok && (data.success === true || data.ok === true);
    if (!ok) {
      console.error("Captcha verification failed", {
        status: response.status,
        errors: data["error-codes"] || data.errors || data.error || null,
        tokenLength: token.length
      });
      return false;
    }
    // reCAPTCHA v3 returns a score; enforce the configured threshold.
    if (settings.captchaProvider === "recaptcha" && settings.recaptchaVersion === "v3") {
      const score = Number(data.score);
      const threshold = Number.isFinite(Number(settings.recaptchaThreshold)) ? Number(settings.recaptchaThreshold) : 0.5;
      if (!Number.isFinite(score) || score < threshold) {
        console.error("Captcha v3 score too low", { score: data.score, threshold });
        return false;
      }
    }
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

// Attach the owning account (email + account nickname) to wishes that
// were posted while logged in, so the admin can tell account posts from
// anonymous guest posts.
function enrichWishUsers(wishes) {
  try {
    const ids = [...new Set(wishes.map((wish) => wish.userId).filter(Boolean))];
    if (!ids.length) {
      return;
    }
    const { getDb } = require("../lib/localdb");
    const placeholders = ids.map(() => "?").join(",");
    const rows = getDb()
      .prepare(`SELECT id, email, nickname FROM users WHERE id IN (${placeholders})`)
      .all(...ids);
    const byId = new Map(rows.map((row) => [row.id, row]));
    wishes.forEach((wish) => {
      const user = byId.get(wish.userId);
      if (user) {
        wish.userEmail = user.email || "";
        wish.userNickname = user.nickname || "";
      }
    });
  } catch (error) {
    console.error(error);
  }
}

function fromDatabaseRow(row) {
  const position = normalizePosition(row);

  return {
    id: row.id,
    content: cleanText(row.content, 200),
    nickname: cleanText(row.nickname || "匿名", 20) || "匿名",
    type: ALLOWED_TYPES.has(row.type) ? row.type : "love",
    color: ALLOWED_COLORS.has(row.color) ? row.color : "green",
    status: ALLOWED_STATUS.has(row.status) ? row.status : "",
    doneNote: cleanText(row.done_note, 300),
    doneImage: cleanUrl(row.done_image, 500),
    aiReply: cleanText(row.ai_reply, 500),
    approved: Boolean(row.approved),
    pinned: Boolean(row.pinned) && Boolean(row.pinned_until) && row.pinned_until > new Date().toISOString(),
    pinnedUntil: row.pinned_until || "",
    ipAddress: row.ip_recorded ? cleanIp(row.ip_address) : "",
    ipRecorded: Boolean(row.ip_recorded),
    userId: row.user_id || "",
    userEmail: "",
    userNickname: "",
    position,
    z: normalizeNumber(row.z_index, 200),
    createdAt: row.created_at
  };
}

function isAuthorized(req) {
  const token = process.env.ADMIN_TOKEN || "";

  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerToken = req.headers["x-admin-token"] || "";
  return (token !== "" && (safeTokenEqual(bearer, token) || safeTokenEqual(headerToken, token))) || isSessionAdmin(req) || isPasswordAdmin(req);
}

function cleanId(value) {
  const text = String(value || "").trim();
  return /^[0-9a-f-]{32,36}$/i.test(text) ? text : "";
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanCaptchaToken(value) {
  return String(value || "").trim().slice(0, 10000);
}

function cleanUrl(value, maxLength) {
  const text = String(value || "").trim().slice(0, maxLength);

  if (!text) {
    return "";
  }

  try {
    const url = new URL(text);
    return url.protocol === "https:" ? text : "";
  } catch (error) {
    return "";
  }
}

function clampNumber(value, min, max) {
  if (!Number.isFinite(value)) {
    return max;
  }
  return Math.min(Math.max(Math.floor(value), min), max);
}

function normalizePosition(row) {
  if (row.position_left == null || row.position_top == null) {
    return null;
  }

  const left = Number(row.position_left);
  const top = Number(row.position_top);
  const rotate = Number(row.position_rotate || 0);

  if (![left, top, rotate].every(Number.isFinite)) {
    return null;
  }

  return { left, top, rotate };
}

function normalizeNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function cleanIp(value) {
  return String(value || "")
    .replace(/[^0-9a-fA-F:.,\s-]/g, "")
    .split(",")[0]
    .trim()
    .slice(0, 64);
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

function readJson(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }

  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 8192) {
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
