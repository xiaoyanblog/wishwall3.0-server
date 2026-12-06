// Daily privacy-retention cleanup for Wish Wall.
//
// Implements the retention periods stated in the privacy policy:
//   - wish posting IPs are kept at most 90 days, then cleared
//     (the wish itself is untouched);
//   - wish submission logs older than 90 days are deleted;
//   - expired email verification codes are deleted;
//   - expired login sessions are deleted.
// Run by wishwall-privacy.timer daily. Safe to run any time.

const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.join(__dirname, "..");
const DB_PATH = process.env.WISHWALL_DB || path.join(ROOT, "data", "wishwall.db");
const IP_RETENTION_DAYS = 90;

function main() {
  const db = new DatabaseSync(DB_PATH);
  const cutoff = new Date(Date.now() - IP_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  const wishes = db
    .prepare("UPDATE wishes SET ip_address = '', ip_recorded = 0 WHERE ip_address <> '' AND created_at < ?")
    .run(cutoff);
  const submissionLogs = db
    .prepare("DELETE FROM wish_submission_logs WHERE created_at < ?")
    .run(cutoff);
  const emailCodes = db
    .prepare("DELETE FROM email_codes WHERE expires_at <= ?")
    .run(now);
  const sessions = db
    .prepare("DELETE FROM user_sessions WHERE expires_at <= ?")
    .run(now);

  console.log(
    `privacy-cleanup: cleared ${wishes.changes} wish IPs, deleted ${submissionLogs.changes} submission logs, ${emailCodes.changes} expired codes, ${sessions.changes} expired sessions`
  );
  db.close();
}

main();
