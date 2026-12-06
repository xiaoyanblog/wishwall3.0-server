// Admin-only visitor account management: list users, ban/unban,
// delete (account + sessions + their wishes).

const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { getDb } = require("../lib/localdb");
const { logAdminAction } = require("../lib/admin-log");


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

  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  if (pathname === "/api/users" && req.method === "GET") {
    return listUsers(res, url.searchParams);
  }

  const itemMatch = pathname.match(/^\/api\/users\/([0-9a-fA-F-]{36})$/);
  if (itemMatch && req.method === "GET") {
    return userDetail(res, itemMatch[1]);
  }
  if (itemMatch && req.method === "PATCH") {
    return await updateUser(req, res, itemMatch[1]);
  }
  if (itemMatch && req.method === "DELETE") {
    return deleteUser(res, itemMatch[1]);
  }

  const actionMatch = pathname.match(/^\/api\/users\/([0-9a-fA-F-]{36})\/(reset-password|kick|grant-points|grant-vip)$/);
  if (actionMatch && req.method === "POST") {
    if (actionMatch[2] === "reset-password") {
      return await resetUserPassword(req, res, actionMatch[1]);
    }
    if (actionMatch[2] === "grant-points") {
      return await grantPoints(req, res, actionMatch[1]);
    }
    if (actionMatch[2] === "grant-vip") {
      return await grantVip(req, res, actionMatch[1]);
    }
    return kickUser(res, actionMatch[1]);
  }

  return res.status(404).json({ error: "Not found" });
};

function mapUser(row) {
  return {
    id: row.id,
    email: row.email,
    nickname: row.nickname || "",
    recoveryEmail: row.recovery_email || "",
    registerIp: row.register_ip || "",
    lastLoginAt: row.last_login_at || "",
    lastLoginIp: row.last_login_ip || "",
    banned: Boolean(row.banned),
    role: row.role || "user",
    points: row.points || 0,
    vipUntil: row.vip_until || "",
    wishCount: row.wish_count ?? 0,
    createdAt: row.created_at
  };
}

function listUsers(res, params) {
  const q = String(params.get("q") || "").trim().slice(0, 100);
  const status = String(params.get("status") || "");
  const conditions = [];
  const args = [];
  if (q) {
    conditions.push("(u.email LIKE ? OR u.nickname LIKE ?)");
    args.push(`%${q}%`, `%${q}%`);
  }
  if (status === "banned") {
    conditions.push("u.banned = 1");
  } else if (status === "normal") {
    conditions.push("u.banned = 0");
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = getDb()
    .prepare(
      `SELECT u.id, u.email, u.nickname, u.recovery_email, u.register_ip, u.last_login_at, u.last_login_ip, u.banned, u.role, u.points, u.vip_until, u.created_at,
              (SELECT COUNT(*) FROM wishes w WHERE w.user_id = u.id) AS wish_count
       FROM users u ${where} ORDER BY u.created_at DESC LIMIT 500`
    )
    .all(...args);
  const total = getDb().prepare("SELECT COUNT(*) AS c FROM users").get().c;
  return res.status(200).json({ users: rows.map(mapUser), total });
}

function userDetail(res, userId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.nickname, u.recovery_email, u.register_ip, u.last_login_at, u.last_login_ip, u.banned, u.role, u.points, u.vip_until, u.created_at,
              (SELECT COUNT(*) FROM wishes w WHERE w.user_id = u.id) AS wish_count
       FROM users u WHERE u.id = ?`
    )
    .get(userId);
  if (!row) {
    return res.status(404).json({ error: "用户不存在" });
  }
  const wishes = db
    .prepare(
      "SELECT id, nickname, content, type, status, approved, done_image, created_at FROM wishes WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
    )
    .all(userId)
    .map((wish) => ({
      id: wish.id,
      nickname: wish.nickname,
      content: wish.content,
      type: wish.type,
      status: wish.status || "",
      approved: Boolean(wish.approved),
      doneImage: wish.done_image || "",
      createdAt: wish.created_at
    }));
  const sessionCount = db.prepare("SELECT COUNT(*) AS c FROM user_sessions WHERE user_id = ? AND expires_at > ?").get(userId, new Date().toISOString()).c;
  return res.status(200).json({ user: { ...mapUser(row), sessionCount }, wishes });
}

function userLabel(db, userId) {
  const row = db.prepare("SELECT email FROM users WHERE id = ?").get(userId);
  return row ? row.email : userId;
}

async function updateUser(req, res, userId) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const db = getDb();
  const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }

  if (typeof body.banned === "boolean") {
    db.prepare("UPDATE users SET banned = ? WHERE id = ?").run(body.banned ? 1 : 0, userId);
    if (body.banned) {
      db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
    }
    logAdminAction(body.banned ? "封禁用户" : "解封用户", userLabel(db, userId));
    return res.status(200).json({ ok: true });
  }

  const updates = {};
  if (body.role !== undefined) {
    if (body.role !== "user" && body.role !== "admin") {
      return res.status(400).json({ error: "角色不正确" });
    }
    updates.role = body.role;
  }
  if (body.nickname !== undefined) {
    const nickname = String(body.nickname || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
    if (!nickname) {
      return res.status(400).json({ error: "昵称不能为空" });
    }
    updates.nickname = nickname;
  }
  if (body.recoveryEmail !== undefined) {
    const recoveryEmail = String(body.recoveryEmail || "").trim().toLowerCase().slice(0, 200);
    if (recoveryEmail && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(recoveryEmail)) {
      return res.status(400).json({ error: "保密邮箱格式不正确" });
    }
    updates.recovery_email = recoveryEmail;
  }
  if (!Object.keys(updates).length) {
    return res.status(400).json({ error: "参数不正确" });
  }
  const sets = Object.keys(updates).map((key) => `${key} = ?`).join(", ");
  db.prepare(`UPDATE users SET ${sets} WHERE id = ?`).run(...Object.values(updates), userId);
  if (updates.role !== undefined && updates.role !== (user.role || "user")) {
    logAdminAction(updates.role === "admin" ? "设为管理员" : "取消管理员", userLabel(db, userId));
  } else {
    logAdminAction("编辑用户资料", userLabel(db, userId));
  }
  return res.status(200).json({ ok: true });
}

async function resetUserPassword(req, res, userId) {
  if (!isJsonRequest(req)) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }
  const body = await readJson(req);
  const password = String(body.password || "");
  if (password.length < 6 || password.length > 72) {
    return res.status(400).json({ error: "新密码长度需为 6-72 位" });
  }
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  const { hashPassword } = require("../lib/users");
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), userId);
  db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
  logAdminAction("重置用户密码", userLabel(db, userId));
  return res.status(200).json({ ok: true, message: "密码已重置，该用户需要用新密码重新登录" });
}

async function grantPoints(req, res, userId) {
  const body = await readJson(req);
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100000) {
    return res.status(400).json({ error: "积分数量要是非零整数（正数赠送、负数扣减），单次不超过 100000" });
  }
  const db = getDb();
  const user = db.prepare("SELECT id, email, points FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  const next = Math.max(0, (user.points || 0) + amount);
  const applied = next - (user.points || 0);
  const nowIso = new Date().toISOString();
  db.prepare("UPDATE users SET points = ? WHERE id = ?").run(next, userId);
  db.prepare("INSERT INTO point_logs (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)").run(userId, applied, "管理员赠送", nowIso);
  const { createNotification } = require("../lib/notify");
  if (applied > 0) {
    createNotification(db, userId, "收到积分赠送", `管理员赠送了你 ${applied} 积分，你现在的积分是 ${next}。`);
  } else if (applied < 0) {
    createNotification(db, userId, "积分调整", `管理员扣减了你 ${-applied} 积分，你现在的积分是 ${next}。`);
  }
  logAdminAction("赠送积分", `${user.email} · ${applied > 0 ? "+" : ""}${applied} 分，余额 ${next}`);
  return res.status(200).json({ ok: true, points: next, message: `已调整积分，当前 ${next}` });
}

async function grantVip(req, res, userId) {
  const body = await readJson(req);
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return res.status(400).json({ error: "VIP 天数要是 1 到 3650 之间的整数" });
  }
  const db = getDb();
  const user = db.prepare("SELECT id, email, vip_until FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  const { extendVip } = require("../lib/vip");
  const newUntil = extendVip(user.vip_until, days);
  db.prepare("UPDATE users SET vip_until = ? WHERE id = ?").run(newUntil, userId);
  const { createNotification } = require("../lib/notify");
  createNotification(db, userId, "收到 VIP 赠送", `管理员赠送了你 ${days} 天 VIP，VIP 到期时间 ${new Date(newUntil).toLocaleDateString("zh-CN")}。`);
  logAdminAction("赠送VIP", `${user.email} · ${days} 天，到期 ${newUntil.slice(0, 10)}`);
  return res.status(200).json({ ok: true, vipUntil: newUntil, message: `已赠送 ${days} 天 VIP` });
}

function kickUser(res, userId) {
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
  logAdminAction("强制用户下线", userLabel(db, userId));
  return res.status(200).json({ ok: true, message: "该用户的所有登录已退出" });
}

function deleteUser(res, userId) {
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
  if (!user) {
    return res.status(404).json({ error: "用户不存在" });
  }
  const label = userLabel(db, userId);
  db.prepare("DELETE FROM wishes WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  logAdminAction("删除用户", label);
  return res.status(200).json({ ok: true });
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
