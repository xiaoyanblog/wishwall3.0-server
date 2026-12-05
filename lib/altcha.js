// ALTCHA (self-hosted proof-of-work captcha) server helpers.
// Uses the vendored official altcha-lib (MIT) under lib/altcha-lib/.
// The HMAC secret lives in security_settings.altcha_secret and is
// auto-generated on first use; no external service is ever contacted.
//
// On top of the invisible PoW check, an optional image-code escalation
// mirrors ALTCHA Cloud/Sentinel behaviour: IPs that look automated
// (repeated verification failures, rapid-fire posting, challenge
// farming) additionally receive a code challenge whose image is
// generated here and whose expected answer is bound into the signed
// challenge data as a hash.

const crypto = require("crypto");
const { createChallenge, verifySolution, randomInt } = require("./altcha-lib/v2/index.js");
const { deriveKey } = require("./altcha-lib/v2/algorithms/pbkdf2.js");
const { request: dbRequest } = require("./localdb");

const ALGORITHM = "PBKDF2/SHA-256";
const COST = 5000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CODE_LENGTH = 6;

const usedChallenges = new Map(); // challenge signature -> expiry timestamp
const verifiedChallenges = new Map(); // signature -> expiry (code verified at /api/altcha/verify, awaiting submission)
const codeAttempts = new Map(); // signature -> failed code attempts

// Per-IP activity windows used by the escalation rules.
const ipActivity = new Map(); // ip -> { failures: number[], successes: number[], challenges: number[] }

function activityFor(ip) {
  const key = String(ip || "unknown");
  let entry = ipActivity.get(key);
  if (!entry) {
    entry = { failures: [], successes: [], challenges: [] };
    ipActivity.set(key, entry);
  }
  return entry;
}

function pruneWindow(timestamps, windowMs, now) {
  const cutoff = now - windowMs;
  return timestamps.filter((ts) => ts > cutoff);
}

function shouldEscalate(ip) {
  const now = Date.now();
  const entry = activityFor(ip);
  entry.failures = pruneWindow(entry.failures, 10 * 60 * 1000, now);
  entry.successes = pruneWindow(entry.successes, 10 * 60 * 1000, now);
  entry.challenges = pruneWindow(entry.challenges, 5 * 60 * 1000, now);
  return entry.failures.length >= 2 || entry.successes.length >= 5 || entry.challenges.length >= 15;
}

function noteChallengeIssued(ip) {
  activityFor(ip).challenges.push(Date.now());
}

async function getAltchaSecret() {
  const rows = await dbRequest("/rest/v1/security_settings?id=eq.1&select=altcha_secret&limit=1");
  let secret = rows && rows[0] ? String(rows[0].altcha_secret || "") : "";

  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    await dbRequest("/rest/v1/security_settings?id=eq.1", {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ altcha_secret: secret })
    });
  }

  return secret;
}

async function isCodeEscalationEnabled() {
  try {
    const rows = await dbRequest("/rest/v1/security_settings?id=eq.1&select=altcha_code_enabled&limit=1");
    return !rows || !rows[0] || Number(rows[0].altcha_code_enabled ?? 1) !== 0;
  } catch (error) {
    return true;
  }
}

function keySignatureSecret(secret) {
  return crypto.createHash("sha256").update(`${secret}:key-signature`).digest("hex");
}

function hashCode(code, secret) {
  return crypto.createHash("sha256").update(`${secret}:code:${code}`).digest("hex");
}

function renderCodeImage(code) {
  const width = 220;
  const height = 64;
  const parts = [`<rect width="${width}" height="${height}" fill="#eef4f5"/>`];

  for (let i = 0; i < 3; i += 1) {
    const x1 = Math.floor(Math.random() * width);
    const y1 = Math.floor(Math.random() * height);
    const x2 = Math.floor(Math.random() * width);
    const y2 = Math.floor(Math.random() * height);
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(90,120,130,0.35)" stroke-width="1.5"/>`);
  }

  for (let i = 0; i < 46; i += 1) {
    const cx = Math.floor(Math.random() * width);
    const cy = Math.floor(Math.random() * height);
    const r = (Math.random() * 1.6 + 0.6).toFixed(1);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(70,100,110,0.4)"/>`);
  }

  const step = width / (code.length + 1);
  [...code].forEach((digit, index) => {
    const x = Math.round(step * (index + 1) - 10 + (Math.random() * 8 - 4));
    const y = Math.round(height / 2 + 12 + (Math.random() * 8 - 4));
    const rotate = Math.round(Math.random() * 36 - 18);
    parts.push(`<text x="${x}" y="${y}" font-family="monospace" font-size="34" font-weight="bold" fill="#23404d" transform="rotate(${rotate} ${x} ${y})">${digit}</text>`);
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join("")}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function generateCode() {
  return String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
}

async function createAltchaChallenge({ ip = "", forceCode = false } = {}) {
  const secret = await getAltchaSecret();
  noteChallengeIssued(ip);

  const options = {
    algorithm: ALGORITHM,
    cost: COST,
    counter: randomInt(5000, 10000),
    deriveKey,
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    hmacSignatureSecret: secret,
    hmacKeySignatureSecret: keySignatureSecret(secret)
  };

  const escalate = forceCode || ((await isCodeEscalationEnabled()) && shouldEscalate(ip));

  if (escalate) {
    const code = generateCode();
    options.data = { codeHash: hashCode(code, secret), codeRequired: "1" };
    const challenge = await createChallenge(options);
    challenge.codeChallenge = { image: renderCodeImage(code), length: CODE_LENGTH };
    return challenge;
  }

  return createChallenge(options);
}

async function checkPowPayload(payload) {
  if (!payload || !payload.challenge || !payload.solution) {
    return { ok: false };
  }

  const secret = await getAltchaSecret();
  const result = await verifySolution({
    challenge: payload.challenge,
    solution: payload.solution,
    deriveKey,
    hmacSignatureSecret: secret,
    hmacKeySignatureSecret: keySignatureSecret(secret)
  });

  if (!result.verified || result.expired) {
    return { ok: false };
  }

  const signature = String(payload.challenge.signature || "");
  if (!signature) {
    return { ok: false };
  }

  const data = payload.challenge.parameters && payload.challenge.parameters.data;
  return { ok: true, secret, signature, needsCode: Boolean(data && data.codeRequired === "1"), data };
}

function pruneMap(map, now) {
  for (const [key, expiresAt] of map) {
    if (expiresAt <= now) {
      map.delete(key);
    }
  }
}

// Called by POST /api/altcha/verify. Once a verifyUrl is configured, the
// widget sends EVERY solved payload here for server verification — plain
// PoW payloads as well as code-challenge ones. A successful check marks
// the challenge as server-verified; the form submission then consumes
// that mark exactly once.
async function verifyCodeSubmission(payloadBase64, code, ip = "") {
  const entry = activityFor(ip);

  try {
    const payload = JSON.parse(Buffer.from(String(payloadBase64 || ""), "base64").toString("utf8"));
    const check = await checkPowPayload(payload);

    if (!check.ok) {
      entry.failures.push(Date.now());
      return false;
    }

    if (usedChallenges.has(check.signature)) {
      entry.failures.push(Date.now());
      return false;
    }

    // Idempotent: the widget may retry the same verification request.
    if (verifiedChallenges.has(check.signature)) {
      return true;
    }

    if (check.needsCode) {
      const attempts = (codeAttempts.get(check.signature) || 0);
      const submitted = String(code || "").trim();

      if (!submitted || hashCode(submitted, check.secret) !== check.data.codeHash) {
        codeAttempts.set(check.signature, attempts + 1);
        if (attempts + 1 >= 5) {
          usedChallenges.set(check.signature, Date.now() + CHALLENGE_TTL_MS);
          codeAttempts.delete(check.signature);
        }
        entry.failures.push(Date.now());
        return false;
      }

      codeAttempts.delete(check.signature);
    }

    verifiedChallenges.set(check.signature, Date.now() + CHALLENGE_TTL_MS);
    return true;
  } catch (error) {
    console.error(error);
    entry.failures.push(Date.now());
    return false;
  }
}

async function verifyAltchaPayload(payloadBase64, ip = "") {
  const entry = activityFor(ip);

  try {
    const payload = JSON.parse(Buffer.from(String(payloadBase64 || ""), "base64").toString("utf8"));
    const check = await checkPowPayload(payload);

    if (!check.ok) {
      entry.failures.push(Date.now());
      return false;
    }

    const now = Date.now();
    pruneMap(usedChallenges, now);
    pruneMap(verifiedChallenges, now);

    if (usedChallenges.has(check.signature)) {
      entry.failures.push(Date.now());
      return false;
    }

    if (verifiedChallenges.has(check.signature)) {
      // Already checked by /api/altcha/verify (PoW + code when required).
      verifiedChallenges.delete(check.signature);
    } else if (check.needsCode) {
      // Code challenges must have passed /api/altcha/verify first.
      entry.failures.push(Date.now());
      return false;
    }

    usedChallenges.set(check.signature, now + CHALLENGE_TTL_MS);
    entry.successes.push(now);
    return true;
  } catch (error) {
    console.error(error);
    entry.failures.push(Date.now());
    return false;
  }
}

module.exports = { createAltchaChallenge, verifyAltchaPayload, verifyCodeSubmission, getAltchaSecret };
