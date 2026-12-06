// Admin management of VIP redemption codes: generate batches,
// list them (with who used which), delete unused ones. Visitors
// redeem codes in the points center (api/points.js).
const crypto = require("crypto");
const { isSessionAdmin, isPasswordAdmin } = require("../lib/admin-auth");
const { getDb } = require("../lib/localdb");
const { logAdminAction } = require("../lib/admin-log");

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

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function generateCode(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let body = "";
    const bytes = crypto.randomBytes(12);
    for (let i = 0; i < 12; i += 1) {
      body += ALPHABET[bytes[i] % ALPHABET.length];
    }
    const code = `WW-${body.slice(0, 6)}-${body.slice(6)}`;
    const exists = db.prepare("SELECT COUNT(*) AS c FROM redeem_codes WHERE code = ?").get(code);
    if (!exists || exists.c === 0) {
      return code;
    }
  }
  throw new Error("生成兑换码失败，请重试");
}

module.exports = async function handler(req, res) {
  try {
    if (!isAuthorized(req)) {
      return res.status(401).json({ error: "管理口令不正确" });
    }
    const db = getDb();
    if (req.method === "GET") {
      const rows = db
        .prepare(
          `SELECT c.id, c.code, c.vip_days, c.used_by, c.used_at, c.created_at, c.note, u.email AS used_email
           FROM redeem_codes c LEFT JOIN users u ON u.id = c.used_by
           ORDER BY c.id DESC LIMIT 300`
        )
        .all();
      return res.status(200).json({
        codes: rows.map((row) => ({
          id: row.id,
          code: row.code,
          vipDays: row.vip_days,
          usedBy: row.used_by || "",
          usedEmail: row.used_email || "",
          usedAt: row.used_at || "",
          createdAt: row.created_at,
          note: row.note || ""
        }))
      });
    }
    if (req.method === "POST") {
      const body = await readJson(req);
      const days = Number(body.days);
      const count = Number(body.count);
      const note = String(body.note || "").slice(0, 100);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        return res.status(400).json({ error: "VIP 天数要是 1 到 3650 之间的整数" });
      }
      if (!Number.isInteger(count) || count < 1 || count > 100) {
        return res.status(400).json({ error: "生成数量要是 1 到 100 之间的整数" });
      }
      const nowIso = new Date().toISOString();
      const insert = db.prepare("INSERT INTO redeem_codes (code, vip_days, note, created_at) VALUES (?, ?, ?, ?)");
      const made = [];
      for (let i = 0; i < count; i += 1) {
        const code = generateCode(db);
        insert.run(code, days, note, nowIso);
        made.push(code);
      }
      logAdminAction("生成兑换码", `${count} 个 · 每个 ${days} 天 VIP${note ? ` · ${note}` : ""}`);
      return res.status(200).json({ ok: true, codes: made });
    }
    if (req.method === "DELETE") {
      const url = new URL(req.url, "http://localhost");
      const id = Number(url.searchParams.get("id"));
      if (!Number.isInteger(id)) {
        return res.status(400).json({ error: "参数不正确" });
      }
      const row = db.prepare("SELECT code, used_by FROM redeem_codes WHERE id = ?").get(id);
      if (!row) {
        return res.status(404).json({ error: "兑换码不存在" });
      }
      if (row.used_by) {
        return res.status(400).json({ error: "已使用的兑换码不能删除" });
      }
      db.prepare("DELETE FROM redeem_codes WHERE id = ?").run(id);
      logAdminAction("删除兑换码", row.code);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "兑换码管理出错，请稍后再试" });
  }
};
