// Support tickets: the private "contact the admin" channel.
//
// Tickets live in the personal center: only logged-in visitors can
// create one (anonymous feedback still goes on the wall itself as a
// public "feedback" wish). The ticket carries the account's nickname
// and email automatically. Creating a ticket — and each follow-up
// message from the visitor — emails the admin's notification
// recipient; admin replies are emailed back to the visitor.
const crypto = require("crypto");
const { getDb } = require("../lib/localdb");
const { sendMail } = require("../lib/mailer");
const { checkActionCaptcha } = require("../lib/captcha");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { currentUser } = require("../lib/users");

const CATEGORIES = ["删帖申请", "账号注销", "信息查询与更正", "未成年人信息", "隐私问题", "其他咨询"];
const STATUSES = ["open", "replied", "closed"];

const createAttempts = new Map();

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

function safeTokenEqual(provided, expected) {
  const providedHash = crypto.createHash("sha256").update(String(provided || "")).digest();
  const expectedHash = crypto.createHash("sha256").update(String(expected || "")).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

function isAuthorized(req) {
  const token = process.env.ADMIN_TOKEN || "";
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerToken = req.headers["x-admin-token"] || "";
  return (token !== "" && (safeTokenEqual(bearer, token) || safeTokenEqual(headerToken, token))) || isSessionAdmin(req) || isPasswordAdmin(req);
}

function getClientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

function rateLimit(bucket, key, maxAttempts, windowMs) {
  const now = Date.now();
  const entry = bucket.get(key);
  if (!entry || now - entry.start > windowMs) {
    bucket.set(key, { start: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxAttempts;
}

function cleanText(value, max) {
  return String(value || "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, max);
}

function notificationRecipient() {
  try {
    const row = getDb().prepare("SELECT recipient_email FROM notification_settings WHERE id = 1").get();
    return row ? row.recipient_email || "" : "";
  } catch (error) {
    return "";
  }
}

function notifyAdmin(subject, text) {
  const recipient = notificationRecipient();
  if (!recipient) {
    return;
  }
  sendMail({ to: recipient, subject, text }).catch((error) => console.error("ticket notify mail failed", error));
}

function mapTicket(row, messageCount) {
  return {
    id: row.id,
    ticketNo: row.ticket_no,
    name: row.name,
    email: row.email,
    category: row.category,
    subject: row.subject,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: messageCount ?? undefined
  };
}

function getTicketWithMessages(id) {
  const db = getDb();
  const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
  if (!ticket) {
    return null;
  }
  const messages = db
    .prepare("SELECT id, sender, content, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC")
    .all(id);
  return { ticket: mapTicket(ticket), messages };
}

function findTicket(id) {
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return getDb().prepare("SELECT * FROM tickets WHERE id = ?").get(id) || null;
}

// ---------- visitor (logged-in) ----------

async function handleCreate(req, res, user) {
  if (!rateLimit(createAttempts, `user:${user.id}`, 10, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "提交太频繁，请稍后再试" });
  }
  const body = await readJson(req);

  const captchaError = await checkActionCaptcha(req, body, "ticket");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  const category = CATEGORIES.includes(body.category) ? body.category : "";
  const subject = cleanText(body.subject, 80);
  const content = cleanText(body.content, 2000);
  if (!category || !subject || !content) {
    return res.status(400).json({ error: "请完整填写：分类、标题和内容" });
  }

  const db = getDb();
  const now = new Date().toISOString();
  const name = user.nickname || user.email;
  const info = db
    .prepare("INSERT INTO tickets (user_id, name, email, category, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)")
    .run(user.id, name, user.email, category, subject, now, now);
  const id = Number(info.lastInsertRowid);
  const ticketNo = `WW-${String(id).padStart(6, "0")}`;
  db.prepare("UPDATE tickets SET ticket_no = ? WHERE id = ?").run(ticketNo, id);
  db.prepare("INSERT INTO ticket_messages (ticket_id, sender, content, created_at) VALUES (?, 'user', ?, ?)").run(id, content, now);

  notifyAdmin(
    `[便签墙工单 ${ticketNo}] ${subject}`,
    `收到一张新工单，请到管理后台「工单管理」处理。\n\n工单号：${ticketNo}\n分类：${category}\n提交人：${name}（${user.email}）\n标题：${subject}\n\n内容：\n${content}`
  );

  return res.status(201).json({ ok: true, ticketNo });
}

function handleMyList(req, res, user) {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100").all(user.id);
  const counts = db.prepare("SELECT ticket_id, COUNT(*) AS c FROM ticket_messages GROUP BY ticket_id").all();
  const countMap = new Map(counts.map((row) => [row.ticket_id, row.c]));
  return res.status(200).json({ tickets: rows.map((row) => mapTicket(row, countMap.get(row.id) || 0)) });
}

async function handleUserAction(req, res, user) {
  const body = await readJson(req);
  const ticket = findTicket(Number(body.ticketId));
  if (!ticket || ticket.user_id !== user.id) {
    return res.status(404).json({ error: "工单不存在" });
  }
  const db = getDb();
  const now = new Date().toISOString();

  if (body.action === "read") {
    return res.status(200).json(getTicketWithMessages(ticket.id));
  }

  if (body.action === "reply") {
    const content = cleanText(body.content, 4000);
    if (!content) {
      return res.status(400).json({ error: "内容不能为空" });
    }
    if (ticket.status === "closed") {
      return res.status(400).json({ error: "工单已关闭，如需继续处理请提交一张新工单" });
    }
    db.prepare("INSERT INTO ticket_messages (ticket_id, sender, content, created_at) VALUES (?, 'user', ?, ?)").run(ticket.id, content, now);
    db.prepare("UPDATE tickets SET status = 'open', updated_at = ? WHERE id = ?").run(now, ticket.id);
    notifyAdmin(
      `[便签墙工单 ${ticket.ticket_no}] 提交人有新留言`,
      `工单 ${ticket.ticket_no}（${ticket.subject}）的提交人 ${ticket.name}（${ticket.email}）追加了一条留言：\n\n${content}\n\n请到管理后台「工单管理」查看并回复。`
    );
    return res.status(200).json({ ok: true, ...getTicketWithMessages(ticket.id) });
  }

  return res.status(400).json({ error: "未知操作" });
}

// ---------- admin ----------

function handleAdminList(req, res, url) {
  const status = STATUSES.includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "";
  const db = getDb();
  const rows = status
    ? db.prepare("SELECT * FROM tickets WHERE status = ? ORDER BY updated_at DESC LIMIT 200").all(status)
    : db.prepare("SELECT * FROM tickets ORDER BY updated_at DESC LIMIT 200").all();
  const counts = db.prepare("SELECT ticket_id, COUNT(*) AS c FROM ticket_messages GROUP BY ticket_id").all();
  const countMap = new Map(counts.map((row) => [row.ticket_id, row.c]));
  const stats = { total: 0, open: 0, replied: 0, closed: 0 };
  for (const row of db.prepare("SELECT status, COUNT(*) AS c FROM tickets GROUP BY status").all()) {
    stats[row.status] = row.c;
    stats.total += row.c;
  }
  return res.status(200).json({
    tickets: rows.map((row) => mapTicket(row, countMap.get(row.id) || 0)),
    stats
  });
}

async function handleAdminAction(req, res) {
  const body = await readJson(req);
  const ticket = findTicket(Number(body.ticketId));
  if (!ticket) {
    return res.status(404).json({ error: "工单不存在" });
  }
  const db = getDb();
  const now = new Date().toISOString();

  if (body.action === "reply") {
    const content = cleanText(body.content, 4000);
    if (!content) {
      return res.status(400).json({ error: "回复内容不能为空" });
    }
    db.prepare("INSERT INTO ticket_messages (ticket_id, sender, content, created_at) VALUES (?, 'admin', ?, ?)").run(ticket.id, content, now);
    db.prepare("UPDATE tickets SET status = 'replied', updated_at = ? WHERE id = ?").run(now, ticket.id);
    sendMail({
      to: ticket.email,
      subject: `[便签墙工单 ${ticket.ticket_no}] 管理员已回复`,
      text: `你提交的工单（${ticket.ticket_no}：${ticket.subject}）有了管理员回复：\n\n${content}\n\n登录本站进入「个人中心」，可以查看工单的完整对话并继续留言。`
    }).catch((error) => console.error("ticket reply mail failed", error));
    return res.status(200).json({ ok: true, ...getTicketWithMessages(ticket.id) });
  }

  if (body.action === "status") {
    if (!STATUSES.includes(body.status)) {
      return res.status(400).json({ error: "状态不正确" });
    }
    db.prepare("UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?").run(body.status, now, ticket.id);
    return res.status(200).json({ ok: true, ...getTicketWithMessages(ticket.id) });
  }

  if (body.action === "delete") {
    db.prepare("DELETE FROM ticket_messages WHERE ticket_id = ?").run(ticket.id);
    db.prepare("DELETE FROM tickets WHERE id = ?").run(ticket.id);
    return res.status(200).json({ ok: true, deleted: true });
  }

  if (body.action === "read") {
    return res.status(200).json(getTicketWithMessages(ticket.id));
  }

  return res.status(400).json({ error: "未知操作" });
}

module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const admin = isAuthorized(req);
    const user = admin ? null : currentUser(req);

    if (req.method === "GET") {
      if (admin) {
        return handleAdminList(req, res, url);
      }
      if (user) {
        return handleMyList(req, res, user);
      }
      return res.status(401).json({ error: "请先登录" });
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    if (admin) {
      return await handleAdminAction(req, res);
    }
    if (!user) {
      return res.status(401).json({ error: "请先登录后再提交工单" });
    }
    const body = await readJson(req);
    if (body && body.action) {
      // user follow-up / read on an existing ticket
      req.body = body;
      return await handleUserAction(req, res, user);
    }
    req.body = body;
    return await handleCreate(req, res, user);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "工单系统出错，请稍后再试" });
  }
};
