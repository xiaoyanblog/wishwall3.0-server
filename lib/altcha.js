// ALTCHA (self-hosted proof-of-work captcha) server helpers.
// Uses the vendored official altcha-lib (MIT) under lib/altcha-lib/.
// The HMAC secret lives in security_settings.altcha_secret and is
// auto-generated on first use; no external service is ever contacted.

const crypto = require("crypto");
const { createChallenge, verifySolution, randomInt } = require("./altcha-lib/v2/index.js");
const { deriveKey } = require("./altcha-lib/v2/algorithms/pbkdf2.js");
const { request: dbRequest } = require("./localdb");

const ALGORITHM = "PBKDF2/SHA-256";
const COST = 5000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const usedChallenges = new Map(); // challenge signature -> expiry timestamp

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

function keySignatureSecret(secret) {
  return crypto.createHash("sha256").update(`${secret}:key-signature`).digest("hex");
}

async function createAltchaChallenge() {
  const secret = await getAltchaSecret();

  return createChallenge({
    algorithm: ALGORITHM,
    cost: COST,
    counter: randomInt(5000, 10000),
    deriveKey,
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    hmacSignatureSecret: secret,
    hmacKeySignatureSecret: keySignatureSecret(secret)
  });
}

async function verifyAltchaPayload(payloadBase64) {
  try {
    const payload = JSON.parse(Buffer.from(String(payloadBase64 || ""), "base64").toString("utf8"));

    if (!payload || !payload.challenge || !payload.solution) {
      return false;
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
      return false;
    }

    // Replay guard: each signed challenge may be consumed only once.
    const signature = String(payload.challenge.signature || "");
    if (!signature) {
      return false;
    }

    const now = Date.now();
    for (const [key, expiresAt] of usedChallenges) {
      if (expiresAt <= now) {
        usedChallenges.delete(key);
      }
    }

    if (usedChallenges.has(signature)) {
      return false;
    }

    usedChallenges.set(signature, now + CHALLENGE_TTL_MS);
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

module.exports = { createAltchaChallenge, verifyAltchaPayload, getAltchaSecret };
