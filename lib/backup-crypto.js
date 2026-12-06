// Optional AES-256-GCM encryption for emailed backup archives.
//
// When BACKUP_ENCRYPTION_KEY (64 hex chars = 32 bytes) is present in
// the environment, backup zips are encrypted before they are emailed,
// so a full-database archive never travels or rests in a mailbox in
// plain form. The key must be kept by the site owner somewhere safe:
// without it, an emailed backup cannot be restored after the server
// is gone. Use scripts/decrypt-backup.js to decrypt a .zip.enc file
// back into the original zip. Without a key, behaviour is unchanged
// (plain zip), so other deployments are unaffected.
const crypto = require("crypto");

const MAGIC = Buffer.from("WWENC1", "utf8");

function keyFromHex(hex) {
  const text = String(hex || "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    return null;
  }
  return Buffer.from(text, "hex");
}

function envKey() {
  return keyFromHex(process.env.BACKUP_ENCRYPTION_KEY);
}

function encryptionEnabled() {
  return envKey() !== null;
}

function encryptBuffer(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, iv, tag, ciphertext]);
}

// Returns { name, buffer, encrypted }. Encrypts only when a key is
// configured; otherwise passes the archive through unchanged. The
// encrypted name keeps a trailing .zip ("x.enc.zip") because mail
// providers such as Brevo reject unknown attachment extensions; the
// content is NOT a readable zip until decrypted (see the WWENC1
// magic header checked by decryptBuffer).
function maybeEncrypt(name, buffer) {
  const key = envKey();
  if (!key) {
    return { name, buffer, encrypted: false };
  }
  const encName = name.endsWith(".zip") ? `${name.slice(0, -4)}.enc.zip` : `${name}.enc`;
  return { name: encName, buffer: encryptBuffer(buffer, key), encrypted: true };
}

function decryptBuffer(data, keyHex) {
  const key = keyFromHex(keyHex) || envKey();
  if (!key) {
    throw new Error("缺少有效的 BACKUP_ENCRYPTION_KEY（64 位十六进制）");
  }
  if (data.length <= MAGIC.length + 12 + 16 || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("不是有效的加密备份文件");
  }
  const iv = data.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = data.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const ciphertext = data.subarray(MAGIC.length + 28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

module.exports = { encryptionEnabled, maybeEncrypt, decryptBuffer };
