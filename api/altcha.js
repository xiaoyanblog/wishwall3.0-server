// ALTCHA self-hosted captcha endpoints.
//   GET  /api/altcha/challenge — issues a proof-of-work challenge
//        (with an image-code challenge attached for escalated IPs).
//   POST /api/altcha/verify    — the widget submits { payload, code }
//        here for code challenges; on success the same payload is
//        returned and marked as code-verified for form submission.

const { createAltchaChallenge, verifyCodeSubmission } = require("../lib/altcha");

const hits = new Map();

module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const ip = clientIp(req);

  if (!rateLimit(ip)) {
    return res.status(429).json({ error: "请求太频繁了，请稍后再试" });
  }

  if (req.method === "GET") {
    try {
      const challenge = await createAltchaChallenge({ ip });
      return res.status(200).json(challenge);
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: "验证码初始化失败" });
    }
  }

  if (req.method === "POST") {
    try {
      const body = await readJson(req);
      const ok = await verifyCodeSubmission(body && body.payload, body && body.code, ip);

      if (!ok) {
        return res.status(400).json({ error: "验证码不正确" });
      }

      return res.status(200).json({ payload: body.payload, verified: true });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: "验证失败" });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
};

function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

function rateLimit(key) {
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

function readJson(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }

  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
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
