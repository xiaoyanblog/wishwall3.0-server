// Points center: daily check-in, points ledger, and the redemption
// mall (points -> VIP time). Logged-in users only.
const { getDb } = require("../lib/localdb");
const { currentUser } = require("../lib/users");
const { CHECKIN_POINTS, MALL_ITEMS, isVip, shanghaiDay, extendVip } = require("../lib/vip");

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

function stateFor(user) {
  const db = getDb();
  const today = shanghaiDay();
  const checked = db.prepare("SELECT COUNT(*) AS c FROM checkins WHERE user_id = ? AND day = ?").get(user.id, today);
  const logs = db
    .prepare("SELECT delta, reason, created_at FROM point_logs WHERE user_id = ? ORDER BY id DESC LIMIT 20")
    .all(user.id);
  const recentCheckins = db
    .prepare("SELECT day, points FROM checkins WHERE user_id = ? ORDER BY day DESC LIMIT 30")
    .all(user.id);
  return {
    points: user.points || 0,
    vipUntil: user.vip_until || "",
    isVip: isVip(user),
    checkedToday: Boolean(checked && checked.c > 0),
    checkinPoints: CHECKIN_POINTS,
    items: MALL_ITEMS,
    logs: logs.map((row) => ({ delta: row.delta, reason: row.reason, createdAt: row.created_at })),
    checkins: recentCheckins.map((row) => ({ day: row.day, points: row.points }))
  };
}

function freshUser(id) {
  return getDb().prepare("SELECT * FROM users WHERE id = ?").get(id);
}

function addPoints(db, user, delta, reason, nowIso) {
  db.prepare("UPDATE users SET points = points + ? WHERE id = ?").run(delta, user.id);
  db.prepare("INSERT INTO point_logs (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)").run(user.id, delta, reason, nowIso);
}

function handleCheckin(req, res, user) {
  const db = getDb();
  const today = shanghaiDay();
  const nowIso = new Date().toISOString();
  try {
    db.prepare("INSERT INTO checkins (user_id, day, points, created_at) VALUES (?, ?, ?, ?)").run(user.id, today, CHECKIN_POINTS, nowIso);
  } catch (error) {
    return res.status(400).json({ error: "今天已经签到过了，明天再来吧" });
  }
  addPoints(db, user, CHECKIN_POINTS, "每日签到", nowIso);
  return res.status(200).json({ ok: true, gained: CHECKIN_POINTS, ...stateFor(freshUser(user.id)) });
}

function handleRedeemCode(req, res, user, body) {
  const code = String(body.code || "").trim().toUpperCase();
  if (!code) {
    return res.status(400).json({ error: "请输入兑换码" });
  }
  const db = getDb();
  const row = db.prepare("SELECT id, code, vip_days, used_by FROM redeem_codes WHERE code = ?").get(code);
  if (!row) {
    return res.status(400).json({ error: "兑换码不正确，请核对后重试" });
  }
  if (row.used_by) {
    return res.status(400).json({ error: "这个兑换码已经被用过了" });
  }
  const nowIso = new Date().toISOString();
  const claim = db.prepare("UPDATE redeem_codes SET used_by = ?, used_at = ? WHERE id = ? AND used_by = ''").run(user.id, nowIso, row.id);
  if (!claim || claim.changes === 0) {
    return res.status(400).json({ error: "这个兑换码已经被用过了" });
  }
  const newUntil = extendVip(user.vip_until, row.vip_days);
  db.prepare("UPDATE users SET vip_until = ? WHERE id = ?").run(newUntil, user.id);
  const { createNotification } = require("../lib/notify");
  createNotification(db, user.id, "兑换码兑换成功", `你使用兑换码兑换了 ${row.vip_days} 天 VIP，VIP 到期时间 ${new Date(newUntil).toLocaleDateString("zh-CN")}。`);
  return res.status(200).json({ ok: true, days: row.vip_days, vipUntil: newUntil, message: `兑换成功，获得 ${row.vip_days} 天 VIP`, ...stateFor(freshUser(user.id)) });
}

function handleRedeem(req, res, user, body) {
  const item = MALL_ITEMS.find((entry) => entry.id === body.itemId);
  if (!item) {
    return res.status(400).json({ error: "兑换项目不存在" });
  }
  if ((user.points || 0) < item.price) {
    return res.status(400).json({ error: `积分不足：需要 ${item.price} 积分，你现在有 ${user.points || 0} 积分` });
  }
  const db = getDb();
  const nowIso = new Date().toISOString();
  const newUntil = extendVip(user.vip_until, item.days);
  addPoints(db, user, -item.price, `兑换 ${item.name}`, nowIso);
  db.prepare("UPDATE users SET vip_until = ? WHERE id = ?").run(newUntil, user.id);
  const { createNotification } = require("../lib/notify");
  createNotification(db, user.id, "兑换成功", `你用 ${item.price} 积分兑换了 ${item.name}，VIP 到期时间 ${new Date(newUntil).toLocaleDateString("zh-CN")}。`);
  return res.status(200).json({ ok: true, item: item.name, vipUntil: newUntil, ...stateFor(freshUser(user.id)) });
}

module.exports = async function handler(req, res) {
  try {
    const user = currentUser(req);
    if (!user) {
      return res.status(401).json({ error: "请先登录" });
    }
    if (req.method === "GET") {
      return res.status(200).json(stateFor(user));
    }
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    if (!isJsonRequest(req)) {
      return res.status(415).json({ error: "Content-Type must be application/json" });
    }
    const body = await readJson(req);
    if (body.action === "checkin") {
      return handleCheckin(req, res, user);
    }
    if (body.action === "redeem") {
      return handleRedeem(req, res, user, body);
    }
    if (body.action === "redeem-code") {
      return handleRedeemCode(req, res, user, body);
    }
    return res.status(400).json({ error: "未知操作" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "积分中心出错，请稍后再试" });
  }
};
