// Visitor notification center: list own notifications and mark
// them read. Logged-in users only; users only ever see their own.
const { getDb } = require("../lib/localdb");
const { currentUser } = require("../lib/users");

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

module.exports = async function handler(req, res) {
  try {
    const user = currentUser(req);
    if (!user) {
      return res.status(401).json({ error: "请先登录" });
    }
    const db = getDb();
    if (req.method === "GET") {
      const rows = db
        .prepare("SELECT id, title, body, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50")
        .all(user.id);
      const unread = db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0").get(user.id);
      return res.status(200).json({
        unread: unread ? unread.c : 0,
        items: rows.map((row) => ({ id: row.id, title: row.title, body: row.body, read: Boolean(row.is_read), createdAt: row.created_at }))
      });
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    const body = await readJson(req);
    if (body.action === "read-all") {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(user.id);
      return res.status(200).json({ ok: true });
    }
    if (body.action === "read" && Number.isInteger(body.id)) {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND id = ?").run(user.id, body.id);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "未知操作" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "通知中心出错，请稍后再试" });
  }
};
