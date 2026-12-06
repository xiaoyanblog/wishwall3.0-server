const net = require("net");
const tls = require("tls");

const ALLOWED_TYPES = new Set(["love", "wish", "feedback"]);
const ALLOWED_COLORS = new Set(["green", "yellow", "purple", "pink", "blue", "orange", "gold", "violet", "mint"]);
const VIP_COLOR_SET = new Set(["gold", "violet", "mint"]);
const ALLOWED_STATUS = new Set(["", "doing", "done"]);
const NOTIFICATION_PROVIDERS = new Set(["smtp", "brevo"]);
const submitAttempts = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET") {
    return listApprovedWishes(req, res);
  }

  if (req.method === "POST") {
    const peek = await readJson(req).catch(() => ({}));
    if (peek && peek.action === "like") {
      return handleLike(req, res, peek);
    }

    if (!rateLimit(submitAttempts, getClientKey(req), 8, 60 * 1000)) {
      return res.status(429).json({ error: "提交太频繁了，请稍后再试" });
    }

    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }

    return submitWish(req, res);
  }

  return res.status(405).json({ error: "Method not allowed" });
};

function likeIdentity(req, visitorRaw) {
  try {
    const { currentUser } = require("../lib/users");
    const user = currentUser(req);
    if (user) {
      return "u:" + user.id;
    }
  } catch (error) { /* fall through to visitor identity */ }
  const visitor = String(visitorRaw || "");
  return /^[A-Za-z0-9-]{8,64}$/.test(visitor) ? "v:" + visitor : "";
}

async function handleLike(req, res, body) {
  try {
    const { getDb } = require("../lib/localdb");
    const identity = likeIdentity(req, body.visitorId);
    if (!identity) {
      return res.status(400).json({ error: "无法识别你的身份，刷新页面再试试" });
    }
    const wishId = String(body.wishId || "");
    const db = getDb();
    const wish = db.prepare("SELECT id, approved FROM wishes WHERE id = ?").get(wishId);
    if (!wish || !wish.approved) {
      return res.status(404).json({ error: "这条留言不存在" });
    }
    const existing = db.prepare("SELECT wish_id FROM wish_likes WHERE wish_id = ? AND identity = ?").get(wishId, identity);
    let liked;
    if (existing) {
      db.prepare("DELETE FROM wish_likes WHERE wish_id = ? AND identity = ?").run(wishId, identity);
      liked = false;
    } else {
      db.prepare("INSERT INTO wish_likes (wish_id, identity, created_at) VALUES (?, ?, ?)").run(wishId, identity, new Date().toISOString());
      liked = true;
    }
    const countRow = db.prepare("SELECT COUNT(*) AS c FROM wish_likes WHERE wish_id = ?").get(wishId);
    return res.status(200).json({ ok: true, liked, likeCount: countRow ? countRow.c : 0 });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "点赞失败，请稍后再试" });
  }
}

async function listApprovedWishes(req, res) {
  try {
    const rows = await supabaseRequest(
      "/rest/v1/wishes?approved=eq.true&select=id,content,nickname,type,color,status,done_note,done_image,ai_reply,position_left,position_top,position_rotate,z_index,pinned,pinned_at,pinned_until,created_at&order=created_at.desc&limit=120"
    );

    const wishes = rows.map(fromDatabaseRow);
    try {
      const { getDb } = require("../lib/localdb");
      const db = getDb();
      const counts = db.prepare("SELECT wish_id, COUNT(*) AS c FROM wish_likes GROUP BY wish_id").all();
      const countMap = new Map(counts.map((row) => [row.wish_id, row.c]));
      const url = new URL(req.url, "http://localhost");
      const identity = likeIdentity(req, url.searchParams.get("v"));
      const likedSet = new Set();
      if (identity) {
        db.prepare("SELECT wish_id FROM wish_likes WHERE identity = ?").all(identity).forEach((row) => likedSet.add(row.wish_id));
      }
      wishes.forEach((wish) => {
        wish.likeCount = countMap.get(wish.id) || 0;
        wish.liked = likedSet.has(wish.id);
      });
    } catch (error) {
      console.error(error);
    }
    // Pinned wishes (a VIP perk) start on top of the stack: give
    // them a high z band, newest pin highest. This is only the
    // initial stacking — dragging any card raises it above them.
    wishes
      .filter((wish) => wish.pinned)
      .sort((a, b) => String(a.pinnedAt).localeCompare(String(b.pinnedAt)))
      .forEach((wish, index) => {
        wish.z = 8000 + index;
      });
    return res.status(200).json({ wishes });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "读取留言失败" });
  }
}

async function submitWish(req, res) {
  try {
    const body = await readJson(req);
    const settings = await loadSecuritySettings();
    const ip = cleanIp(getClientKey(req));
    const content = cleanText(body.content, 200);
    const nickname = cleanText(body.nickname || "匿名", 20) || "匿名";
    const type = ALLOWED_TYPES.has(body.type) ? body.type : "love";
    const color = ALLOWED_COLORS.has(body.color) ? body.color : "green";
    const status = ALLOWED_STATUS.has(body.status) ? body.status : "";
    const doneImage = cleanUrl(body.doneImage, 500);

    if (!content) {
      return res.status(400).json({ error: "写点什么吧" });
    }

    let sessionUser = null;
    try {
      const { currentUser } = require("../lib/users");
      sessionUser = currentUser(req);
    } catch (error) {
      console.error(error);
    }

    if (settings.requireLoginToPost && !sessionUser) {
      return res.status(401).json({ error: "本站已开启「登录后留言」，请先登录或注册后再留言" });
    }

    if (VIP_COLOR_SET.has(color)) {
      const { isVip } = require("../lib/vip");
      if (!sessionUser || !isVip(sessionUser)) {
        return res.status(403).json({ error: "这个颜色是 VIP 专属颜色，开通 VIP 后即可使用（可用积分在积分中心兑换）" });
      }
    }

    if (settings.dailyLimitEnabled) {
      const used = await countTodaySubmissions(ip).catch((error) => {
        console.error(error);
        return 0;
      });

      if (used >= settings.dailyLimitCount) {
        return res.status(429).json({ error: `今天留言次数已达上限：${settings.dailyLimitCount} 次` });
      }
    }

    const postCaptchaRequired = settings.captchaEnabled && (sessionUser ? settings.captchaOnPostUser !== false : settings.captchaOnPostAnon !== false);

    if (postCaptchaRequired) {
      const verified = await verifyCaptcha({
        token: cleanCaptchaToken(body.captchaToken),
        settings,
        ip
      });

      if (!verified) {
        return res.status(400).json({ error: "验证码验证失败" });
      }
    }

    const wishPayload = {
      content,
      nickname,
      type,
      color,
      status,
      done_image: doneImage,
      approved: true
    };

    // If the visitor is logged in, link the wish to their account so it
    // shows up in their personal center.
    if (sessionUser) {
      wishPayload.user_id = sessionUser.id;
    }

    if (settings.recordIp) {
      wishPayload.ip_address = ip;
      wishPayload.ip_recorded = true;
    }

    const createdRows = await supabaseRequest("/rest/v1/wishes", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(wishPayload)
    });
    const createdWish = createdRows && createdRows[0];

    if (settings.recordIp || settings.dailyLimitEnabled) {
      await recordSubmission(ip).catch((error) => {
        console.error(error);
      });
    }

    if (createdWish) {
      await notifyNewWish(createdWish).catch((error) => {
        console.error(error);
      });
    }

    return res.status(201).json({ ok: true, message: "发布成功" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "提交留言失败" });
  }
}

const supabaseRequest = require("../lib/localdb").request; // self-hosted: local SQLite on this server (was Supabase)

async function loadSecuritySettings() {
  const rows = await supabaseRequest("/rest/v1/security_settings?id=eq.1&select=record_ip,daily_limit_enabled,daily_limit_count,captcha_enabled,captcha_site_key,captcha_secret,captcha_verify_url,require_login_to_post,captcha_provider,recaptcha_version,recaptcha_china,recaptcha_threshold,captcha_on_post_anon,captcha_on_post_user&limit=1");
  const row = rows && rows[0];

  if (!row) {
    return defaultSecuritySettings();
  }

  return {
    recordIp: Boolean(row.record_ip),
    dailyLimitEnabled: Boolean(row.daily_limit_enabled),
    dailyLimitCount: clampNumber(Number(row.daily_limit_count || 5), 1, 1000),
    captchaEnabled: Boolean(row.captcha_enabled),
    captchaSiteKey: row.captcha_site_key || "",
    captchaSecret: row.captcha_secret || "",
    captchaVerifyUrl: row.captcha_verify_url || "",
    requireLoginToPost: Boolean(row.require_login_to_post),
    captchaProvider: row.captcha_provider === "recaptcha" || row.captcha_provider === "altcha" ? row.captcha_provider : "hcaptcha",
    captchaOnPostAnon: Number(row.captcha_on_post_anon ?? 1) !== 0,
    captchaOnPostUser: Number(row.captcha_on_post_user ?? 1) !== 0,
    recaptchaVersion: row.recaptcha_version === "v3" ? "v3" : "v2",
    recaptchaChina: Boolean(row.recaptcha_china),
    recaptchaThreshold: Number.isFinite(Number(row.recaptcha_threshold)) ? Number(row.recaptcha_threshold) : 0.5
  };
}

function defaultSecuritySettings() {
  return {
    recordIp: false,
    dailyLimitEnabled: false,
    dailyLimitCount: 5,
    captchaEnabled: false,
    captchaSiteKey: "",
    captchaSecret: "",
    captchaVerifyUrl: "",
    requireLoginToPost: false,
    captchaProvider: "hcaptcha",
    recaptchaVersion: "v2",
    recaptchaChina: false,
    recaptchaThreshold: 0.5
  };
}

async function countTodaySubmissions(ipAddress) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const path = `/rest/v1/wish_submission_logs?ip_address=eq.${encodeURIComponent(ipAddress)}&created_at=gte.${encodeURIComponent(today.toISOString())}&select=id&limit=1000`;
  const rows = await supabaseRequest(path);
  return Array.isArray(rows) ? rows.length : 0;
}

async function recordSubmission(ipAddress) {
  await supabaseRequest("/rest/v1/wish_submission_logs", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ ip_address: ipAddress })
  });
}

async function notifyNewWish(wishRow) {
  let notificationSettings;

  try {
    notificationSettings = await loadNotificationSettings();
  } catch (error) {
    console.error(error);
    return;
  }

  if (!notificationSettings.enabled) {
    return;
  }

  const wish = fromDatabaseRow(wishRow);
  const subject = `${notificationSettings.subjectPrefix || "New wish"} - ${typeLabel(wish.type)}`;
  const text = [
    "标签墙收到一条新留言。",
    "",
    `昵称：${wish.nickname || "匿名"}`,
    `分类：${typeLabel(wish.type)}`,
    `内容：${wish.content}`,
    `时间：${formatDate(wish.createdAt)}`
  ].join("\n");
  const html = [
    "<p>标签墙收到一条新留言。</p>",
    "<ul>",
    `<li><strong>昵称：</strong>${escapeHtml(wish.nickname || "匿名")}</li>`,
    `<li><strong>分类：</strong>${escapeHtml(typeLabel(wish.type))}</li>`,
    `<li><strong>内容：</strong>${escapeHtml(wish.content)}</li>`,
    `<li><strong>时间：</strong>${escapeHtml(formatDate(wish.createdAt))}</li>`,
    "</ul>"
  ].join("");
  const result = await sendNotificationEmail(notificationSettings, { subject, text, html });

  await recordNotificationLog({
    wishId: wish.id,
    provider: notificationSettings.provider,
    recipientEmail: notificationSettings.recipientEmail,
    subject,
    status: result.ok ? "sent" : "failed",
    messageId: result.messageId || "",
    errorMessage: result.error || ""
  }).catch((error) => {
    console.error(error);
  });
}

async function loadNotificationSettings() {
  const rows = await supabaseRequest("/rest/v1/notification_settings?id=eq.1&select=enabled,provider,recipient_email,sender_email,sender_name,subject_prefix,brevo_api_key,smtp_host,smtp_port,smtp_secure,smtp_user,smtp_pass&limit=1");
  const row = rows && rows[0];

  if (!row) {
    return defaultNotificationSettings();
  }

  return {
    enabled: Boolean(row.enabled),
    provider: NOTIFICATION_PROVIDERS.has(row.provider) ? row.provider : "brevo",
    recipientEmail: row.recipient_email || "",
    senderEmail: row.sender_email || "",
    senderName: row.sender_name || "Wish Wall",
    subjectPrefix: row.subject_prefix || "New wish",
    brevoApiKey: row.brevo_api_key || "",
    smtpHost: row.smtp_host || "",
    smtpPort: clampNumber(Number(row.smtp_port || 587), 1, 65535),
    smtpSecure: Boolean(row.smtp_secure),
    smtpUser: row.smtp_user || "",
    smtpPass: row.smtp_pass || ""
  };
}

function defaultNotificationSettings() {
  return {
    enabled: false,
    provider: "brevo",
    recipientEmail: "",
    senderEmail: "",
    senderName: "Wish Wall",
    subjectPrefix: "New wish",
    brevoApiKey: "",
    smtpHost: "",
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: "",
    smtpPass: ""
  };
}

async function sendNotificationEmail(settings, message) {
  if (!settings.recipientEmail || !settings.senderEmail) {
    return { ok: false, error: "通知邮箱配置不完整" };
  }

  if (settings.provider === "smtp") {
    return sendBySmtp(settings, message);
  }

  return sendByBrevo(settings, message);
}

async function sendByBrevo(settings, message) {
  if (!settings.brevoApiKey) {
    return { ok: false, error: "Brevo API Key 未配置" };
  }

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "api-key": settings.brevoApiKey
      },
      body: JSON.stringify({
        sender: {
          name: settings.senderName || "Wish Wall",
          email: settings.senderEmail
        },
        to: [{ email: settings.recipientEmail }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text
      })
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return { ok: false, error: data.message || `Brevo API 返回 ${response.status}` };
    }

    return { ok: true, messageId: data.messageId || data.messageIds?.[0] || "" };
  } catch (error) {
    return { ok: false, error: error.message || "Brevo API 请求失败" };
  }
}

async function sendBySmtp(settings, message) {
  if (!settings.smtpHost || !settings.smtpUser || !settings.smtpPass) {
    return { ok: false, error: "SMTP 配置不完整" };
  }

  const client = new SmtpClient({
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpSecure
  });

  try {
    await client.connect();
    await client.ehlo();

    if (!settings.smtpSecure) {
      await client.startTls();
      await client.ehlo();
    }

    await client.authLogin(settings.smtpUser, settings.smtpPass);
    await client.mailFrom(settings.senderEmail);
    await client.rcptTo(settings.recipientEmail);
    await client.data(buildMimeMessage(settings, message));
    await client.quit();
    return { ok: true, messageId: "" };
  } catch (error) {
    client.close();
    return { ok: false, error: error.message || "SMTP 发送失败" };
  }
}

class SmtpClient {
  constructor({ host, port, secure }) {
    this.host = host;
    this.port = port;
    this.secure = secure;
    this.socket = null;
    this.buffer = "";
    this.waiters = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const onConnect = () => {
        this.socket.setEncoding("utf8");
        this.socket.on("data", (chunk) => this.onData(chunk));
        this.socket.on("error", reject);
        this.read().then((response) => {
          this.expect(response, [220]);
          resolve();
        }).catch(reject);
      };

      this.socket = this.secure
        ? tls.connect({ host: this.host, port: this.port, servername: this.host }, onConnect)
        : net.connect({ host: this.host, port: this.port }, onConnect);

      this.socket.setTimeout(15000, () => {
        this.socket.destroy(new Error("SMTP 连接超时"));
      });
      this.socket.on("error", reject);
    });
  }

  async ehlo() {
    this.expect(await this.command("EHLO wishwall.local"), [250]);
  }

  async startTls() {
    this.expect(await this.command("STARTTLS"), [220]);
    this.socket.removeAllListeners("data");
    await new Promise((resolve, reject) => {
      this.socket = tls.connect({
        socket: this.socket,
        servername: this.host
      }, resolve);
      this.socket.once("error", reject);
    });
    this.socket.setEncoding("utf8");
    this.socket.on("data", (chunk) => this.onData(chunk));
  }

  async authLogin(user, pass) {
    this.expect(await this.command("AUTH LOGIN"), [334]);
    this.expect(await this.command(Buffer.from(user).toString("base64")), [334]);
    this.expect(await this.command(Buffer.from(pass).toString("base64")), [235]);
  }

  async mailFrom(email) {
    this.expect(await this.command(`MAIL FROM:<${email}>`), [250]);
  }

  async rcptTo(email) {
    this.expect(await this.command(`RCPT TO:<${email}>`), [250, 251]);
  }

  async data(message) {
    this.expect(await this.command("DATA"), [354]);
    this.expect(await this.command(`${message}\r\n.`), [250]);
  }

  async quit() {
    try {
      await this.command("QUIT");
    } finally {
      this.close();
    }
  }

  command(text) {
    this.socket.write(`${text}\r\n`);
    return this.read();
  }

  read() {
    return new Promise((resolve) => {
      this.waiters.push({ resolve });
      this.flush();
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    this.flush();
  }

  flush() {
    if (!this.waiters.length) {
      return;
    }

    const response = readSmtpResponse(this.buffer);
    if (!response) {
      return;
    }

    this.buffer = this.buffer.slice(response.length);
    this.waiters.shift().resolve(response.text);
  }

  expect(response, codes) {
    const code = Number(response.slice(0, 3));
    if (!codes.includes(code)) {
      throw new Error(`SMTP 返回异常：${response.replace(/\s+/g, " ").slice(0, 180)}`);
    }
  }

  close() {
    if (this.socket) {
      this.socket.destroy();
    }
  }
}

function readSmtpResponse(buffer) {
  const lines = buffer.split(/\r?\n/);
  let length = 0;

  for (const line of lines) {
    if (!line) {
      length += 2;
      continue;
    }

    length += line.length + 2;
    if (/^\d{3} /.test(line)) {
      return { text: buffer.slice(0, length), length };
    }
  }

  return null;
}

function buildMimeMessage(settings, message) {
  const boundary = `wishwall-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const headers = [
    `From: ${encodeMimeWord(settings.senderName || "Wish Wall")} <${settings.senderEmail}>`,
    `To: ${settings.recipientEmail}`,
    `Subject: ${encodeMimeWord(message.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ];

  return [
    ...headers,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    message.text,
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    message.html,
    `--${boundary}--`
  ].join("\r\n").replace(/^\./gm, "..");
}

async function recordNotificationLog({ wishId, provider, recipientEmail, subject, status, messageId, errorMessage }) {
  await supabaseRequest("/rest/v1/notification_logs", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      wish_id: wishId || null,
      provider,
      recipient_email: recipientEmail,
      subject,
      status,
      message_id: cleanText(messageId, 500),
      error_message: cleanText(errorMessage, 1000)
    })
  });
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

const fs = require("fs");
const path = require("path");
const MIRROR_MAP_PATH = path.join(__dirname, "..", "data", "image-mirrors.json");
let mirrorMapCache = { mtimeMs: 0, map: {} };

function loadMirrorMap() {
  try {
    const stat = fs.statSync(MIRROR_MAP_PATH);
    if (stat.mtimeMs !== mirrorMapCache.mtimeMs) {
      mirrorMapCache = { mtimeMs: stat.mtimeMs, map: JSON.parse(fs.readFileSync(MIRROR_MAP_PATH, "utf8")) };
    }
  } catch (error) {
    mirrorMapCache = { mtimeMs: 0, map: {} };
  }
  return mirrorMapCache.map;
}

function mirrorFor(row) {
  if (!row.done_image) {
    return "";
  }
  const entry = loadMirrorMap()[row.id];
  return entry && entry.original === row.done_image && entry.mirror ? entry.mirror : "";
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
    doneImageMirror: mirrorFor(row),
    aiReply: cleanText(row.ai_reply, 500),
    position,
    z: normalizeNumber(row.z_index, 200),
    pinned: Boolean(row.pinned) && Boolean(row.pinned_until) && row.pinned_until > new Date().toISOString(),
    pinnedAt: row.pinned_at || "",
    pinnedUntil: row.pinned_until || "",
    createdAt: row.created_at
  };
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

function typeLabel(slug) {
  if (slug === "wish") {
    return "心愿";
  }
  if (slug === "feedback") {
    return "反馈";
  }
  return "Love";
}

function formatDate(dateText) {
  const date = new Date(dateText);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function encodeMimeWord(value) {
  return `=?UTF-8?B?${Buffer.from(String(value || ""), "utf8").toString("base64")}?=`;
}

function cleanUrl(value, maxLength) {
  const text = String(value || "").trim().slice(0, maxLength);

  if (!text) {
    return "";
  }

  if (/^\/api\/img-file\/[0-9a-f-]{36}\.(png|jpg|gif|webp)$/.test(text)) {
    return text;
  }

  try {
    const url = new URL(text);
    return url.protocol === "https:" ? text : "";
  } catch (error) {
    return "";
  }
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
    .slice(0, 64) || "unknown";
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
