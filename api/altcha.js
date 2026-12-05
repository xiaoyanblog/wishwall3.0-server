// GET /api/altcha/challenge — issues a self-hosted ALTCHA proof-of-work
// challenge. Public endpoint (the widget fetches it), lightly rate-limited.

const { createAltchaChallenge } = require("../lib/altcha");

const hits = new Map();

module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!rateLimit(req)) {
    return res.status(429).json({ error: "请求太频繁了，请稍后再试" });
  }

  try {
    const challenge = await createAltchaChallenge();
    return res.status(200).json(challenge);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "验证码初始化失败" });
  }
};

function rateLimit(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const key = forwarded || req.socket?.remoteAddress || "unknown";
  const now = Date.now();
  const entry = hits.get(key) || { count: 0, resetAt: now + 60 * 1000 };

  if (entry.resetAt <= now) {
    entry.count = 0;
    entry.resetAt = now + 60 * 1000;
  }

  entry.count += 1;
  hits.set(key, entry);
  return entry.count <= 120;
}
