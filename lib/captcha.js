// Shared captcha settings + verification for endpoints beyond the wish
// posting flow (visitor auth actions). The wish endpoints keep their own
// copy in api/wishes.js / api/admin-wishes.js; behaviour matches.

const { request: dbRequest } = require("./localdb");

const SELECT_COLUMNS = [
  "captcha_enabled", "captcha_provider", "captcha_site_key", "captcha_secret",
  "captcha_verify_url", "recaptcha_version", "recaptcha_china", "recaptcha_threshold",
  "captcha_on_post_anon", "captcha_on_post_user", "captcha_on_login",
  "captcha_on_register", "captcha_on_forgot", "captcha_on_send_code", "captcha_on_ticket"
].join(",");

async function loadCaptchaSettings() {
  const rows = await dbRequest(`/rest/v1/security_settings?id=eq.1&select=${SELECT_COLUMNS}&limit=1`);
  const row = rows && rows[0];

  if (!row) {
    return {
      captchaEnabled: false,
      captchaProvider: "hcaptcha",
      captchaSiteKey: "",
      captchaSecret: "",
      captchaVerifyUrl: "",
      recaptchaVersion: "v2",
      recaptchaChina: false,
      recaptchaThreshold: 0.5,
      captchaActions: { postAnon: true, postUser: true, login: false, register: false, forgot: false, sendCode: false, ticket: true }
    };
  }

  return {
    captchaEnabled: Boolean(row.captcha_enabled),
    captchaProvider: row.captcha_provider === "recaptcha" || row.captcha_provider === "altcha" ? row.captcha_provider : "hcaptcha",
    captchaSiteKey: row.captcha_site_key || "",
    captchaSecret: row.captcha_secret || "",
    captchaVerifyUrl: row.captcha_verify_url || "",
    recaptchaVersion: row.recaptcha_version === "v3" ? "v3" : "v2",
    recaptchaChina: Boolean(row.recaptcha_china),
    recaptchaThreshold: Number.isFinite(Number(row.recaptcha_threshold)) ? Number(row.recaptcha_threshold) : 0.5,
    captchaActions: {
      postAnon: Number(row.captcha_on_post_anon ?? 1) !== 0,
      postUser: Number(row.captcha_on_post_user ?? 1) !== 0,
      login: Number(row.captcha_on_login ?? 0) !== 0,
      register: Number(row.captcha_on_register ?? 0) !== 0,
      forgot: Number(row.captcha_on_forgot ?? 0) !== 0,
      sendCode: Number(row.captcha_on_send_code ?? 0) !== 0,
      ticket: Number(row.captcha_on_ticket ?? 1) !== 0
    }
  };
}

function captchaRequired(settings, action) {
  return Boolean(settings && settings.captchaEnabled && settings.captchaActions && settings.captchaActions[action]);
}

function effectiveVerifyUrl(settings) {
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

async function verifyCaptchaToken({ token, settings, ip }) {
  if (settings.captchaProvider === "altcha") {
    if (!token) {
      return false;
    }
    const { verifyAltchaPayload } = require("./altcha");
    return verifyAltchaPayload(token, ip);
  }

  if (!token || !settings.captchaSecret) {
    return false;
  }

  try {
    const params = new URLSearchParams();
    params.set("secret", settings.captchaSecret);
    params.set("response", token);
    params.set("remoteip", ip || "");
    if (settings.captchaSiteKey) {
      params.set("sitekey", settings.captchaSiteKey);
    }

    const response = await fetch(effectiveVerifyUrl(settings), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString()
    });
    const data = await response.json().catch(() => ({}));
    const ok = response.ok && (data.success === true || data.ok === true);

    if (!ok) {
      console.error("Captcha verification failed", {
        status: response.status,
        errors: data["error-codes"] || data.errors || data.error || null
      });
      return false;
    }

    if (settings.captchaProvider === "recaptcha" && settings.recaptchaVersion === "v3") {
      const score = Number(data.score);
      const threshold = Number.isFinite(Number(settings.recaptchaThreshold)) ? Number(settings.recaptchaThreshold) : 0.5;
      if (!Number.isFinite(score) || score < threshold) {
        return false;
      }
    }

    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

// Returns an error message when the action's captcha is missing/invalid,
// or null when the request may proceed.
async function checkActionCaptcha(req, body, action) {
  const settings = await loadCaptchaSettings();

  if (!captchaRequired(settings, action)) {
    return null;
  }

  const token = body && typeof body.captchaToken === "string" ? body.captchaToken : "";
  if (!token) {
    return "请先完成验证码";
  }

  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || req.socket?.remoteAddress || "unknown";
  const ok = await verifyCaptchaToken({ token, settings, ip });
  return ok ? null : "验证码验证失败，请重试";
}

module.exports = { loadCaptchaSettings, captchaRequired, verifyCaptchaToken, checkActionCaptcha };
