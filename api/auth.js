// Visitor accounts: email-code registration, login, sessions, and
// self-service management of the wishes posted while logged in.

const crypto = require("crypto");
const { getDb } = require("../lib/localdb");
const { checkActionCaptcha } = require("../lib/captcha");
const { hashPassword, verifyPassword, createSession, deleteSession, bearerToken, currentUser } = require("../lib/users");
const { sendMail } = require("../lib/mailer");
const { isVip } = require("../lib/vip");

const CODE_TTL_MS = 10 * 60 * 1000;
const codeSendAttempts = new Map();
const loginAttempts = new Map();

module.exports = async function handler(req, res) {
  setJsonHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const pathname = new URL(req.url, "http://localhost").pathname;

  try {
    if (pathname === "/api/auth/send-code" && req.method === "POST") {
      return await sendCode(req, res);
    }
    if (pathname === "/api/auth/register" && req.method === "POST") {
      return await register(req, res);
    }
    if (pathname === "/api/auth/login" && req.method === "POST") {
      return await login(req, res);
    }
    if (pathname === "/api/auth/logout" && req.method === "POST") {
      deleteSession(bearerToken(req));
      return res.status(200).json({ ok: true });
    }
    if (pathname === "/api/auth/me" && req.method === "GET") {
      const user = currentUser(req);
      if (!user) {
        return res.status(401).json({ error: "未登录" });
      }
      return res.status(200).json({ user: publicUser(user) });
    }
    if (pathname === "/api/auth/me" && req.method === "PATCH") {
      return await updateMe(req, res);
    }
    if (pathname === "/api/auth/change-password" && req.method === "POST") {
      return await changePassword(req, res);
    }
    if (pathname === "/api/auth/forgot-password" && req.method === "POST") {
      return await forgotPassword(req, res);
    }
    if (pathname === "/api/auth/reset-password" && req.method === "POST") {
      return await resetPassword(req, res);
    }
    if (pathname === "/api/auth/my-wishes" && req.method === "GET") {
      return listMyWishes(req, res);
    }
    const itemMatch = pathname.match(/^\/api\/auth\/my-wishes\/([0-9a-fA-F-]{36})$/);
    if (itemMatch && req.method === "PATCH") {
      return await updateMyWish(req, res, itemMatch[1]);
    }
    if (itemMatch && req.method === "DELETE") {
      return deleteMyWish(req, res, itemMatch[1]);
    }
    return res.status(404).json({ error: "Not found" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "服务器内部错误" });
  }
};

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname || "",
    recoveryEmail: user.recovery_email || "",
    safeBrowsing: Boolean(user.safe_browsing) && isVip(user),
    points: user.points || 0,
    vipUntil: user.vip_until || "",
    isVip: isVip(user),
    role: user.role || "user",
    createdAt: user.created_at
  };
}

function validEmail(email) {
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email);
}

async function sendCode(req, res) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  if (!validEmail(email)) {
    return res.status(400).json({ error: "邮箱格式不正确" });
  }

  const key = `${getClientKey(req)}|${email}`;  const captchaError = await checkActionCaptcha(req, body, "sendCode");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  if (!rateLimit(codeSendAttempts, key, 4, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "验证码发送太频繁，请稍后再试" });
  }

  const db = getDb();
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    return res.status(409).json({ error: "该邮箱已注册，请直接登录" });
  }

  const recent = db
    .prepare("SELECT created_at FROM email_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1")
    .get(email);
  if (recent && Date.now() - new Date(recent.created_at).getTime() < 60 * 1000) {
    return res.status(429).json({ error: "验证码刚发送过，请等 1 分钟再试" });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const now = new Date();
  db.prepare("DELETE FROM email_codes WHERE email = ? AND purpose = 'register'").run(email);
  db.prepare(
    "INSERT INTO email_codes (id, email, purpose, code_hash, attempts, expires_at, created_at) VALUES (?, ?, 'register', ?, 0, ?, ?)"
  ).run(
    crypto.randomUUID(),
    email,
    crypto.createHash("sha256").update(`${email}:${code}`).digest("hex"),
    new Date(now.getTime() + CODE_TTL_MS).toISOString(),
    now.toISOString()
  );

  const result = await sendMail({
    to: email,
    subject: "便签墙注册验证码",
    text: `你的便签墙注册验证码是：${code}\n\n验证码 10 分钟内有效，请勿告诉他人。如果不是你本人操作，忽略这封邮件即可。`,
    html: `<p>你的便签墙注册验证码是：</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p><p>验证码 10 分钟内有效，请勿告诉他人。如果不是你本人操作，忽略这封邮件即可。</p>`
  });

  if (!result.ok) {
    return res.status(502).json({ error: `验证码发送失败：${result.error}` });
  }

  return res.status(200).json({ ok: true, message: "验证码已发送，请查收邮箱" });
}

async function register(req, res) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  const code = String(body.code || "").trim();
  const password = String(body.password || "");  const captchaError = await checkActionCaptcha(req, body, "register");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  const nickname = cleanText(body.nickname, 20);
  const recoveryEmail = String(body.recoveryEmail || "").trim().toLowerCase().slice(0, 200);

  if (!validEmail(email)) {
    return res.status(400).json({ error: "邮箱格式不正确" });
  }
  if (recoveryEmail && !validEmail(recoveryEmail)) {
    return res.status(400).json({ error: "保密邮箱格式不正确" });
  }
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: "请输入 6 位验证码" });
  }
  if (password.length < 6 || password.length > 72) {
    return res.status(400).json({ error: "密码长度需为 6-72 位" });
  }

  const db = getDb();
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
    return res.status(409).json({ error: "该邮箱已注册，请直接登录" });
  }

  const row = db
    .prepare("SELECT * FROM email_codes WHERE email = ? AND purpose = 'register' ORDER BY created_at DESC LIMIT 1")
    .get(email);
  if (!row) {
    return res.status(400).json({ error: "请先获取验证码" });
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: "验证码已过期，请重新发送" });
  }
  if (row.attempts >= 5) {
    return res.status(400).json({ error: "验证码尝试次数过多，请重新发送" });
  }

  const expected = Buffer.from(row.code_hash, "hex");
  const actual = crypto.createHash("sha256").update(`${email}:${code}`).digest();
  if (!crypto.timingSafeEqual(actual, expected)) {
    db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?").run(row.id);
    return res.status(400).json({ error: "验证码不正确" });
  }

  const now = new Date().toISOString();
  const clientIp = getClientKey(req);
  const user = {
    id: crypto.randomUUID(),
    email,
    nickname: nickname || email.split("@")[0].slice(0, 20),
    recovery_email: recoveryEmail,
    register_ip: clientIp,
    last_login_at: now,
    last_login_ip: clientIp,
    created_at: now
  };
  db.prepare(
    "INSERT INTO users (id, email, password_hash, nickname, recovery_email, register_ip, last_login_at, last_login_ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    user.id,
    user.email,
    hashPassword(password),
    user.nickname,
    user.recovery_email,
    user.register_ip,
    user.last_login_at,
    user.last_login_ip,
    user.created_at
  );
  db.prepare("DELETE FROM email_codes WHERE email = ?").run(email);

  const token = createSession(user.id);
  return res.status(201).json({ token, user: publicUser(user) });
}

async function login(req, res) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  if (!rateLimit(loginAttempts, getClientKey(req), 12, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "登录尝试太频繁，请稍后再试" });
  }
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  const password = String(body.password || "");

  const db = getDb();  const captchaError = await checkActionCaptcha(req, body, "login");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "邮箱或密码不正确" });
  }
  if (user.banned) {
    return res.status(403).json({ error: "该账号已被封禁，请联系管理员" });
  }

  db.prepare("UPDATE users SET last_login_at = ?, last_login_ip = ? WHERE id = ?").run(
    new Date().toISOString(),
    getClientKey(req),
    user.id
  );
  user.last_login_at = new Date().toISOString();

  const token = createSession(user.id);
  return res.status(200).json({ token, user: publicUser(user) });
}

async function updateMe(req, res) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "未登录" });
  }
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const updates = {};
  if (body.nickname !== undefined) {
    const nickname = cleanText(body.nickname, 20);
    if (!nickname) {
      return res.status(400).json({ error: "昵称不能为空" });
    }
    updates.nickname = nickname;
  }
  if (body.safeBrowsing !== undefined) {
    if (body.safeBrowsing && !isVip(user)) {
      return res.status(403).json({ error: "安全浏览是 VIP 功能，开通 VIP 后即可使用（可用积分在积分中心兑换）" });
    }
    updates.safe_browsing = body.safeBrowsing ? 1 : 0;
  }
  if (body.recoveryEmail !== undefined) {
    const recoveryEmail = String(body.recoveryEmail || "").trim().toLowerCase().slice(0, 200);
    if (recoveryEmail && !validEmail(recoveryEmail)) {
      return res.status(400).json({ error: "保密邮箱格式不正确" });
    }
    updates.recovery_email = recoveryEmail;
  }
  if (!Object.keys(updates).length) {
    return res.status(400).json({ error: "没有要修改的内容" });
  }
  const db = getDb();
  const sets = Object.keys(updates).map((key) => `${key} = ?`).join(", ");
  db.prepare(`UPDATE users SET ${sets} WHERE id = ?`).run(...Object.values(updates), user.id);
  const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  return res.status(200).json({ user: publicUser(fresh) });
}

async function changePassword(req, res) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "未登录" });
  }
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const currentPassword = String(body.currentPassword || "");
  const newPassword = String(body.newPassword || "");
  if (newPassword.length < 6 || newPassword.length > 72) {
    return res.status(400).json({ error: "新密码长度需为 6-72 位" });
  }
  const db = getDb();
  const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    return res.status(401).json({ error: "当前密码不正确" });
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), user.id);
  // Keep the current session; sign out every other device.
  const currentHash = crypto.createHash("sha256").update(bearerToken(req)).digest("hex");
  db.prepare("DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?").run(user.id, currentHash);
  return res.status(200).json({ ok: true, message: "密码已修改，其他设备的登录已退出" });
}

async function forgotPassword(req, res) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const captchaError = await checkActionCaptcha(req, body, "forgot");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  if (!validEmail(email)) {
    return res.status(400).json({ error: "邮箱格式不正确" });
  }
  if (!rateLimit(codeSendAttempts, `reset|${getClientKey(req)}|${email}`, 4, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "操作太频繁，请稍后再试" });
  }

  const db = getDb();
  const user = db.prepare("SELECT id, recovery_email FROM users WHERE email = ?").get(email);
  // Always answer the same way so the endpoint cannot be used to probe
  // which emails are registered.
  const generic = { ok: true, message: "如果该邮箱已注册，验证码会发送到账号邮箱或保密邮箱，请查收" };
  if (!user) {
    return res.status(200).json(generic);
  }

  const recent = db
    .prepare("SELECT created_at FROM email_codes WHERE email = ? AND purpose = 'reset' ORDER BY created_at DESC LIMIT 1")
    .get(email);
  if (recent && Date.now() - new Date(recent.created_at).getTime() < 60 * 1000) {
    return res.status(429).json({ error: "验证码刚发送过，请等 1 分钟再试" });
  }

  const target = user.recovery_email && validEmail(user.recovery_email) ? user.recovery_email : email;
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const now = new Date();
  db.prepare("DELETE FROM email_codes WHERE email = ? AND purpose = 'reset'").run(email);
  db.prepare(
    "INSERT INTO email_codes (id, email, purpose, code_hash, attempts, expires_at, created_at) VALUES (?, ?, 'reset', ?, 0, ?, ?)"
  ).run(
    crypto.randomUUID(),
    email,
    crypto.createHash("sha256").update(`${email}:${code}`).digest("hex"),
    new Date(now.getTime() + CODE_TTL_MS).toISOString(),
    now.toISOString()
  );

  const result = await sendMail({
    to: target,
    subject: "便签墙密码重置验证码",
    text: `你正在重置便签墙账号（${email}）的密码，验证码是：${code}\n\n验证码 10 分钟内有效，请勿告诉他人。如果不是你本人操作，忽略这封邮件即可，你的密码不会有任何变化。`,
    html: `<p>你正在重置便签墙账号（${email}）的密码，验证码是：</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p><p>验证码 10 分钟内有效，请勿告诉他人。如果不是你本人操作，忽略这封邮件即可。</p>`
  });
  if (!result.ok) {
    return res.status(502).json({ error: `验证码发送失败：${result.error}` });
  }
  return res.status(200).json(generic);
}

async function resetPassword(req, res) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
  const code = String(body.code || "").trim();
  const newPassword = String(body.newPassword || "");  const captchaError = await checkActionCaptcha(req, body, "forgot");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  if (!validEmail(email)) {
    return res.status(400).json({ error: "邮箱格式不正确" });
  }
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: "请输入 6 位验证码" });
  }
  if (newPassword.length < 6 || newPassword.length > 72) {
    return res.status(400).json({ error: "新密码长度需为 6-72 位" });
  }

  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (!user) {
    return res.status(400).json({ error: "验证码不正确或已过期" });
  }
  const check = verifyStoredCode(db, email, "reset", code);
  if (!check.ok) {
    return res.status(400).json({ error: check.error });
  }

  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), user.id);
  db.prepare("DELETE FROM email_codes WHERE email = ? AND purpose = 'reset'").run(email);
  db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(user.id);
  return res.status(200).json({ ok: true, message: "密码已重置，请用新密码登录" });
}

function verifyStoredCode(db, email, purpose, code) {
  const row = db
    .prepare("SELECT * FROM email_codes WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1")
    .get(email, purpose);
  if (!row) {
    return { ok: false, error: "请先获取验证码" };
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: "验证码已过期，请重新发送" };
  }
  if (row.attempts >= 5) {
    return { ok: false, error: "验证码尝试次数过多，请重新发送" };
  }
  const expected = Buffer.from(row.code_hash, "hex");
  const actual = crypto.createHash("sha256").update(`${email}:${code}`).digest();
  if (!crypto.timingSafeEqual(actual, expected)) {
    db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?").run(row.id);
    return { ok: false, error: "验证码不正确" };
  }
  return { ok: true };
}

function listMyWishes(req, res) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "未登录" });
  }
  const rows = getDb()
    .prepare(
      "SELECT id, content, nickname, type, color, status, done_note, done_image, ai_reply, approved, pinned, pinned_until, created_at FROM wishes WHERE user_id = ? ORDER BY created_at DESC LIMIT 200"
    )
    .all(user.id);
  return res.status(200).json({
    wishes: rows.map((row) => ({
      id: row.id,
      content: row.content,
      nickname: row.nickname,
      type: row.type,
      color: row.color,
      pinned: Boolean(row.pinned) && Boolean(row.pinned_until) && row.pinned_until > new Date().toISOString(),
      pinnedUntil: row.pinned_until || "",
      status: row.status,
      doneNote: row.done_note,
      doneImage: row.done_image,
      aiReply: row.ai_reply,
      approved: Boolean(row.approved),
      createdAt: row.created_at
    }))
  });
}

async function updateMyWish(req, res, wishId) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "未登录" });
  }
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const db = getDb();
  const wish = db.prepare("SELECT id, content, done_image, color, pinned, pinned_until FROM wishes WHERE id = ? AND user_id = ?").get(wishId, user.id);
  if (!wish) {
    return res.status(404).json({ error: "留言不存在或不属于你" });
  }

  const body = await readJson(req);
  const updates = {};
  let pinResult = null;
  if (typeof body.pinDays === "number") {
    if (!isVip(user)) {
      return res.status(403).json({ error: "置顶留言是 VIP 功能，开通 VIP 后即可使用（可用积分在积分中心兑换）" });
    }
    const { PIN_ITEMS, extendVip } = require("../lib/vip");
    const item = PIN_ITEMS.find((entry) => entry.days === body.pinDays);
    if (!item) {
      return res.status(400).json({ error: "置顶时长不正确" });
    }
    if ((user.points || 0) < item.price) {
      return res.status(400).json({ error: `积分不足：置顶 ${item.days} 天需要 ${item.price} 积分，你现在有 ${user.points || 0} 积分` });
    }
    const nowIso = new Date().toISOString();
    const newUntil = extendVip(wish.pinned_until, item.days);
    updates.pinned = 1;
    updates.pinned_at = nowIso;
    updates.pinned_until = newUntil;
    db.prepare("UPDATE users SET points = points - ? WHERE id = ?").run(item.price, user.id);
    db.prepare("INSERT INTO point_logs (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)").run(user.id, -item.price, `置顶留言 ${item.days} 天`, nowIso);
    pinResult = { pinnedUntil: newUntil, points: (user.points || 0) - item.price };
  }
  if (body.pinned === false) {
    updates.pinned = 0;
    updates.pinned_at = "";
    updates.pinned_until = "";
  }
  if (typeof body.color === "string") {
    if (!isVip(user)) {
      return res.status(403).json({ error: "修改便签颜色是 VIP 功能，开通 VIP 后即可使用（可用积分在积分中心兑换）" });
    }
    const EDITABLE_COLORS = ["green", "yellow", "purple", "pink", "blue", "orange", "gold", "violet", "mint"];
    if (!EDITABLE_COLORS.includes(body.color)) {
      return res.status(400).json({ error: "颜色不正确" });
    }
    updates.color = body.color;
  }
  if (typeof body.content === "string") {
    const content = cleanText(body.content, 200);
    if (!content) {
      return res.status(400).json({ error: "内容不能为空" });
    }
    updates.content = content;
  }
  if (typeof body.doneImage === "string") {
    updates.done_image = cleanUrl(body.doneImage, 500);
  }
  if (!Object.keys(updates).length) {
    return res.status(400).json({ error: "没有要修改的内容" });
  }

  const sets = Object.keys(updates).map((key) => `${key} = ?`).join(", ");
  db.prepare(`UPDATE wishes SET ${sets} WHERE id = ? AND user_id = ?`).run(...Object.values(updates), wishId, user.id);

  const newContent = updates.content !== undefined ? updates.content : wish.content;
  const newImage = updates.done_image !== undefined ? updates.done_image : wish.done_image;
  if (newContent !== wish.content || newImage !== wish.done_image) {
    recordEditLog(db, {
      wishId,
      user,
      action: "update",
      oldContent: wish.content,
      newContent,
      oldDoneImage: wish.done_image,
      newDoneImage: newImage
    });
  }
  return res.status(200).json({ ok: true, ...(pinResult || {}) });
}

function deleteMyWish(req, res, wishId) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "未登录" });
  }
  const db = getDb();
  const wish = db.prepare("SELECT id, content, done_image FROM wishes WHERE id = ? AND user_id = ?").get(wishId, user.id);
  if (!wish) {
    return res.status(404).json({ error: "留言不存在或不属于你" });
  }
  db.prepare("DELETE FROM wishes WHERE id = ? AND user_id = ?").run(wishId, user.id);
  recordEditLog(db, {
    wishId,
    user,
    action: "delete",
    oldContent: wish.content,
    newContent: "",
    oldDoneImage: wish.done_image,
    newDoneImage: ""
  });
  return res.status(200).json({ ok: true });
}

function recordEditLog(db, entry) {
  try {
    db.prepare(
      "INSERT INTO wish_edit_logs (id, wish_id, user_id, user_email, action, old_content, new_content, old_done_image, new_done_image, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      crypto.randomUUID(),
      entry.wishId,
      entry.user.id,
      entry.user.email || "",
      entry.action,
      entry.oldContent || "",
      entry.newContent || "",
      entry.oldDoneImage || "",
      entry.newDoneImage || "",
      new Date().toISOString()
    );
    try {
      require("../lib/log-rotation").notifyLogInserted("wish_edit_logs");
    } catch (error) { /* rotation is best-effort */ }
  } catch (error) {
    console.error("recordEditLog failed", error);
  }
}

// --- helpers (same conventions as api/wishes.js) ---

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
