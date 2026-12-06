const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { logAdminAction } = require("../lib/admin-log");


const authFailures = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET" && req.query.public === "true") {
    return getPublicSettings(res);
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
    return getAdminSettings(res);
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

  return res.status(405).json({ error: "Method not allowed" });
};

async function getPublicSettings(res) {
  try {
    const settings = await loadSettings();

    return res.status(200).json({
      settings: {
        captchaEnabled: settings.captchaEnabled,
        adminCaptchaEnabled: settings.adminCaptchaEnabled,
        captchaSiteKey: settings.captchaSiteKey,
        captchaHelp: settings.captchaHelp,
        dailyLimitEnabled: settings.dailyLimitEnabled,
        dailyLimitCount: settings.dailyLimitCount,
        requireLoginToPost: settings.requireLoginToPost,
        introDisplay: settings.introDisplay || "popup",
        captchaActions: settings.captchaActions,
        captchaProvider: settings.captchaProvider,
        recaptchaVersion: settings.recaptchaVersion,
        recaptchaChina: settings.recaptchaChina
      }
    });
  } catch (error) {
    console.error(error);
    return res.status(200).json({
      settings: {
        captchaEnabled: false,
        adminCaptchaEnabled: false,
        captchaSiteKey: "",
        captchaHelp: "",
        dailyLimitEnabled: false,
        dailyLimitCount: 5,
        requireLoginToPost: false,
        captchaActions: { postAnon: true, postUser: true, login: false, register: false, forgot: false, sendCode: false, ticket: true },
        captchaProvider: "hcaptcha",
        recaptchaVersion: "v2",
        recaptchaChina: false
      }
    });
  }
}

async function getAdminSettings(res) {
  try {
    return res.status(200).json({ settings: await loadSettings() });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "读取安全设置失败" });
  }
}

async function updateSettings(req, res) {
  try {
    const body = await readJson(req);
    const current = await loadSettings();
    // Partial updates must never reset fields they do not mention:
    // every absent field falls back to the currently stored value.
    const keepBool = (value, currentValue) => (value === undefined ? Boolean(currentValue) : Boolean(value));
    const provider = body.captchaProvider === undefined ? current.captchaProvider : parseProvider(body.captchaProvider);
    const version = body.recaptchaVersion === undefined ? current.recaptchaVersion : (body.recaptchaVersion === "v3" ? "v3" : "v2");
    const bodyProfiles = body.captchaProfiles && typeof body.captchaProfiles === "object" ? body.captchaProfiles : null;
    const pickProfile = (incoming, fallback) => ({
      site_key: cleanText(incoming?.siteKey ?? fallback.siteKey, 300),
      secret: cleanText(incoming?.secret ?? fallback.secret, 500),
      verify_url: cleanUrl(incoming?.verifyUrl ?? fallback.verifyUrl, 500)
    });
    const profiles = {
      hcaptcha: pickProfile(bodyProfiles?.hcaptcha, current.captchaProfiles.hcaptcha),
      recaptchaV2: pickProfile(bodyProfiles?.recaptchaV2, current.captchaProfiles.recaptchaV2),
      recaptchaV3: pickProfile(bodyProfiles?.recaptchaV3, current.captchaProfiles.recaptchaV3)
    };

    // A caller sending only the version-agnostic recaptcha profile fills
    // the profile of the version it selects.
    if (bodyProfiles?.recaptcha && !bodyProfiles.recaptchaV2 && !bodyProfiles.recaptchaV3) {
      profiles[version === "v3" ? "recaptchaV3" : "recaptchaV2"] = pickProfile(bodyProfiles.recaptcha, current.captchaProfiles.recaptcha);
    }

    // Legacy callers that only send the shared fields fill the active profile.
    if (!bodyProfiles && body.captchaSiteKey !== undefined) {
      const legacy = {
        site_key: cleanText(body.captchaSiteKey, 300),
        secret: cleanText(body.captchaSecret, 500),
        verify_url: cleanUrl(body.captchaVerifyUrl, 500)
      };
      if (provider === "hcaptcha") {
        profiles.hcaptcha = legacy;
      } else if (version === "v3") {
        profiles.recaptchaV3 = legacy;
      } else {
        profiles.recaptchaV2 = legacy;
      }
    }

    const activeRecaptcha = version === "v3" ? profiles.recaptchaV3 : profiles.recaptchaV2;
    const active = provider === "recaptcha"
      ? activeRecaptcha
      : provider === "altcha"
        ? { site_key: "", secret: "", verify_url: "" }
        : profiles.hcaptcha;
    const payload = {
      record_ip: keepBool(body.recordIp, current.recordIp),
      daily_limit_enabled: keepBool(body.dailyLimitEnabled, current.dailyLimitEnabled),
      daily_limit_count: body.dailyLimitCount === undefined ? current.dailyLimitCount : clampNumber(Number(body.dailyLimitCount || 5), 1, 1000),
      captcha_enabled: keepBool(body.captchaEnabled, current.captchaEnabled),
      admin_captcha_enabled: keepBool(body.adminCaptchaEnabled, current.adminCaptchaEnabled),
      captcha_site_key: active.site_key,
      captcha_secret: active.secret,
      captcha_verify_url: active.verify_url,
      hcaptcha_site_key: profiles.hcaptcha.site_key,
      hcaptcha_secret: profiles.hcaptcha.secret,
      hcaptcha_verify_url: profiles.hcaptcha.verify_url,
      recaptcha_site_key: activeRecaptcha.site_key,
      recaptcha_secret: activeRecaptcha.secret,
      recaptcha_verify_url: activeRecaptcha.verify_url,
      recaptcha_v2_site_key: profiles.recaptchaV2.site_key,
      recaptcha_v2_secret: profiles.recaptchaV2.secret,
      recaptcha_v2_verify_url: profiles.recaptchaV2.verify_url,
      recaptcha_v3_site_key: profiles.recaptchaV3.site_key,
      recaptcha_v3_secret: profiles.recaptchaV3.secret,
      recaptcha_v3_verify_url: profiles.recaptchaV3.verify_url,
      altcha_secret: cleanText(body.altchaSecret, 200) || current.altchaSecret || "",
      altcha_code_enabled: body.altchaCodeEnabled === undefined ? (current.altchaCodeEnabled ? 1 : 0) : (body.altchaCodeEnabled ? 1 : 0),
      captcha_on_post_anon: actionFlag(body, current, "postAnon"),
      captcha_on_post_user: actionFlag(body, current, "postUser"),
      captcha_on_login: actionFlag(body, current, "login"),
      captcha_on_register: actionFlag(body, current, "register"),
      captcha_on_forgot: actionFlag(body, current, "forgot"),
      captcha_on_send_code: actionFlag(body, current, "sendCode"),
      captcha_on_ticket: actionFlag(body, current, "ticket"),
      captcha_help: body.captchaHelp === undefined ? (current.captchaHelp || "") : cleanText(body.captchaHelp, 300),
      require_login_to_post: keepBool(body.requireLoginToPost, current.requireLoginToPost),
      intro_display: ["popup", "header", "off"].includes(body.introDisplay) ? body.introDisplay : (current.introDisplay || "popup"),
      captcha_provider: provider,
      recaptcha_version: version,
      recaptcha_china: keepBool(body.recaptchaChina, current.recaptchaChina),
      recaptcha_threshold: body.recaptchaThreshold === undefined ? current.recaptchaThreshold : clampThreshold(body.recaptchaThreshold),
      updated_at: new Date().toISOString()
    };

    await supabaseRequest("/rest/v1/security_settings?id=eq.1", {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(payload)
    });

    logAdminAction("修改安全设置");
    return res.status(200).json({ settings: await loadSettings() });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "保存安全设置失败" });
  }
}

async function loadSettings() {
  const rows = await supabaseRequest("/rest/v1/security_settings?id=eq.1&select=record_ip,daily_limit_enabled,daily_limit_count,captcha_enabled,admin_captcha_enabled,captcha_site_key,captcha_secret,captcha_verify_url,captcha_help,require_login_to_post,intro_display,captcha_provider,recaptcha_version,recaptcha_china,recaptcha_threshold,hcaptcha_site_key,hcaptcha_secret,hcaptcha_verify_url,recaptcha_site_key,recaptcha_secret,recaptcha_verify_url,recaptcha_v2_site_key,recaptcha_v2_secret,recaptcha_v2_verify_url,recaptcha_v3_site_key,recaptcha_v3_secret,recaptcha_v3_verify_url,altcha_secret,altcha_code_enabled,captcha_on_post_anon,captcha_on_post_user,captcha_on_login,captcha_on_register,captcha_on_forgot,captcha_on_send_code,captcha_on_ticket,updated_at&limit=1");
  const row = rows && rows[0];

  if (!row) {
    return defaultSettings();
  }

  return {
    recordIp: Boolean(row.record_ip),
    dailyLimitEnabled: Boolean(row.daily_limit_enabled),
    dailyLimitCount: clampNumber(Number(row.daily_limit_count || 5), 1, 1000),
    captchaEnabled: Boolean(row.captcha_enabled),
    adminCaptchaEnabled: Boolean(row.admin_captcha_enabled),
    captchaSiteKey: row.captcha_site_key || "",
    captchaSecret: row.captcha_secret || "",
    captchaVerifyUrl: row.captcha_verify_url || "",
    captchaProfiles: {
      hcaptcha: {
        siteKey: row.hcaptcha_site_key || "",
        secret: row.hcaptcha_secret || "",
        verifyUrl: row.hcaptcha_verify_url || ""
      },
      recaptcha: {
        siteKey: row.recaptcha_site_key || "",
        secret: row.recaptcha_secret || "",
        verifyUrl: row.recaptcha_verify_url || ""
      },
      recaptchaV2: {
        siteKey: row.recaptcha_v2_site_key || "",
        secret: row.recaptcha_v2_secret || "",
        verifyUrl: row.recaptcha_v2_verify_url || ""
      },
      recaptchaV3: {
        siteKey: row.recaptcha_v3_site_key || "",
        secret: row.recaptcha_v3_secret || "",
        verifyUrl: row.recaptcha_v3_verify_url || ""
      }
    },
    captchaHelp: row.captcha_help || "",
    requireLoginToPost: Boolean(row.require_login_to_post),
    introDisplay: ["popup", "header", "off"].includes(row.intro_display) ? row.intro_display : "popup",
    captchaProvider: parseProvider(row.captcha_provider),
    altchaSecret: row.altcha_secret || "",
    altchaCodeEnabled: Number(row.altcha_code_enabled ?? 1) !== 0,
    captchaActions: {
      postAnon: Number(row.captcha_on_post_anon ?? 1) !== 0,
      postUser: Number(row.captcha_on_post_user ?? 1) !== 0,
      login: Number(row.captcha_on_login ?? 0) !== 0,
      register: Number(row.captcha_on_register ?? 0) !== 0,
      forgot: Number(row.captcha_on_forgot ?? 0) !== 0,
      sendCode: Number(row.captcha_on_send_code ?? 0) !== 0,
      ticket: Number(row.captcha_on_ticket ?? 1) !== 0
    },
    recaptchaVersion: row.recaptcha_version === "v3" ? "v3" : "v2",
    recaptchaChina: Boolean(row.recaptcha_china),
    recaptchaThreshold: clampThreshold(row.recaptcha_threshold),
    updatedAt: row.updated_at || ""
  };
}

function actionFlag(body, current, key) {
  const incoming = body.captchaActions && typeof body.captchaActions === "object" ? body.captchaActions[key] : undefined;
  if (incoming !== undefined) {
    return incoming ? 1 : 0;
  }
  return current.captchaActions && current.captchaActions[key] ? 1 : 0;
}

function parseProvider(value) {
  return value === "recaptcha" || value === "altcha" ? value : "hcaptcha";
}

function defaultSettings() {
  return {
    recordIp: false,
    dailyLimitEnabled: false,
    dailyLimitCount: 5,
    captchaEnabled: false,
    adminCaptchaEnabled: false,
    captchaSiteKey: "",
    captchaSecret: "",
    captchaVerifyUrl: "",
    captchaProfiles: {
      hcaptcha: { siteKey: "", secret: "", verifyUrl: "" },
      recaptcha: { siteKey: "", secret: "", verifyUrl: "" },
      recaptchaV2: { siteKey: "", secret: "", verifyUrl: "" },
      recaptchaV3: { siteKey: "", secret: "", verifyUrl: "" }
    },
    captchaHelp: "",
    requireLoginToPost: false,
    captchaProvider: "hcaptcha",
    altchaSecret: "",
    altchaCodeEnabled: true,
    captchaActions: { postAnon: true, postUser: true, login: false, register: false, forgot: false, sendCode: false, ticket: true },
    recaptchaVersion: "v2",
    recaptchaChina: false,
    recaptchaThreshold: 0.5,
    updatedAt: ""
  };
}

const supabaseRequest = require("../lib/localdb").request; // self-hosted: local SQLite on this server (was Supabase)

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

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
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

function clampThreshold(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 0.5;
  }
  return Math.min(1, Math.max(0, number));
}

function clampNumber(value, min, max) {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(Math.max(Math.floor(value), min), max);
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
