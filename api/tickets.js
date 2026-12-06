// Support tickets: a private contact channel alongside email.
//
// Public: create a ticket (captcha-gated by the "ticket" action flag,
// rate-limited per IP) and look one up by ticket number + email.
// Admin (dashboard): list, read the thread, reply (the reply is also
// emailed to the submitter), change status, delete. Creating a ticket
// emails the admin's notification recipient so new tickets are not
// missed.
const crypto = require("crypto");
const { getDb } = require("../lib/localdb");
const { sendMail } = require("../lib/mailer");
const { checkActionCaptcha } = require("../lib/captcha");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");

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

function cleanEmail(value) {
  const text = String(value || "").trim().toLowerCase().slice(0, 300);
  return /^[^\s@<>]+@(?:[^\s@<>.]+\.)+[^\s@<>.]+$/.test(text) ? text : "";
}

function notificationRecipient() {
  try {
    const row = getDb().prepare("SELECT recipient_email FROM notification_settings WHERE id = 1").get();
    return row ? row.recipient_email || "" : "";
  } catch (error) {
    return "";
  }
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

async function handleCreate(req, res) {
  if (!rateLimit(createAttempts, getClientIp(req), 5, 60 * 60 * 1000)) {
    return res.status(429).json({ error: "提交太频繁，请稍后再试" });
  }
  const body = await readJson(req);

  const captchaError = await checkActionCaptcha(req, body, "ticket");
  if (captchaError) {
    return res.status(400).json({ error: captchaError });
  }

  const name = cleanText(body.name, 40);
  const email = cleanEmail(body.email);
  const category = CATEGORIES.includes(body.category) ? body.category : "";
  const subject = cleanText(body.subject, 80);
  const content = cleanText(body.content, 2000);
  if (!name || !email || !category || !subject || !content) {
    return res.status(400).json({ error: "请完整填写：称呼、邮箱、分类、标题和内容（邮箱格式需正确）" });
  }

  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare("INSERT INTO tickets (name, email, category, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'open', ?, ?)")
    .run(name, email, category, subject, now, now);
  const id = Number(info.lastInsertRowid);
  const ticketNo = `WW-${String(id).padStart(6, "0")}`;
  db.prepare("UPDATE tickets SET ticket_no = ? WHERE id = ?").run(ticketNo, id);
  db.prepare("INSERT INTO ticket_messages (ticket_id, sender, content, created_at) VALUES (?, 'user', ?, ?)").run(id, content, now);

  const recipient = notificationRecipient();
  if (recipient) {
    sendMail({
      to: recipient,
      subject: `[便签墙工单 ${ticketNo}] ${subject}`,
      text: `收到一张新工单，请到管理后台「工单管理」处理。\n\n工单号：${ticketNo}\n分类：${category}\n提交人：${name}（${email}）\n标题：${subject}\n\n内容：\n${content}`
    }).catch((error) => console.error("ticket notify mail failed", error));
  }

  return res.status(201).json({ ok: true, ticketNo });
}

function handleLookup(req, res, url) {
  const no = cleanText(url.searchParams.get("no"), 20).toUpperCase();
  const email = cleanEmail(url.searchParams.get("email"));
  if (!no || !email) {
    return res.status(400).json({ error: "请填写工单号和提交时用的邮箱" });
  }
  const db = getDb();
  const ticket = db.prepare("SELECT * FROM tickets WHERE ticket_no = ? AND lower(email) = ?").get(no, email);
  if (!ticket) {
    return res.status(404).json({ error: "没有找到这张工单，请核对工单号和邮箱" });
  }
  const data = getTicketWithMessages(ticket.id);
  return res.status(200).json(data);
}

function handleAdminList(req, res, url) {
  const status = STATUSES.includes(url.searchParams.get("status")) ? url.searchParams.get("status") : "";
  const db = getDb();
  const rows = status
    ? db.prepare("SELECT * FROM tickets WHERE status = ? ORDER BY updated_at DESC LIMIT 200").all(status)
    : db.prepare("SELECT * FROM tickets ORDER BY updated_at DESC LIMIT 200").all();
  const counts = db
    .prepare("SELECT ticket_id, COUNT(*) AS c FROM ticket_messages GROUP BY ticket_id")
    .all();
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
  const db = getDb();
  const id = Number(body.ticketId);
  const ticket = Number.isInteger(id) && id > 0 ? db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) : null;
  if (!ticket) {
    return res.status(404).json({ error: "工单不存在" });
  }
  const now = new Date().toISOString();

  if (body.action === "reply") {
    const content = cleanText(body.content, 4000);
    if (!content) {
      return res.status(400).json({ error: "回复内容不能为空" });
    }
    db.prepare("INSERT INTO ticket_messages (ticket_id, sender, content, created_at) VALUES (?, 'admin', ?, ?)").run(id, content, now);
    db.prepare("UPDATE tickets SET status = 'replied', updated_at = ? WHERE id = ?").run(now, id);
    sendMail({
      to: ticket.email,
      subject: `[便签墙工单 ${ticket.ticket_no}] 管理员已回复`,
      text: `你提交的工单（${ticket.ticket_no}：${ticket.subject}）有了管理员回复：\n\n${content}\n\n你也可以在本站「联系我们」页面凭工单号和邮箱查看完整对话。`
    }).catch((error) => console.error("ticket reply mail failed", error));
    return res.status(200).json({ ok: true, ...getTicketWithMessages(id) });
  }

  if (body.action === "status") {
    if (!STATUSES.includes(body.status)) {
      return res.status(400).json({ error: "状态不正确" });
    }
    db.prepare("UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?").run(body.status, now, id);
    return res.status(200).json({ ok: true, ...getTicketWithMessages(id) });
  }

  if (body.action === "delete") {
    db.prepare("DELETE FROM ticket_messages WHERE ticket_id = ?").run(id);
    db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
    return res.status(200).json({ ok: true, deleted: true });
  }

  if (body.action === "read") {
    return res.status(200).json(getTicketWithMessages(id));
  }

  return res.status(400).json({ error: "未知操作" });
}

module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET") {
      if (isAuthorized(req)) {
        return handleAdminList(req, res, url);
      }
      return handleLookup(req, res, url);
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    if (isAuthorized(req)) {
      return await handleAdminAction(req, res);
    }
    return await handleCreate(req, res);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "工单系统出错，请稍后再试" });
  }
};
