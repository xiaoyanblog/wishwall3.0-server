// Builds the full backup object used by /api/backup export and by the
// scheduled backup mailer. Keep the shape stable: import depends on it.

const { request: dbRequest } = require("./localdb");

const WISH_COLUMNS =
  "id,content,nickname,type,color,status,done_note,done_image,ai_reply,position_left,position_top,position_rotate,z_index,approved,ip_address,ip_recorded,created_at";
const SECURITY_COLUMNS =
  "id,record_ip,daily_limit_enabled,daily_limit_count,captcha_enabled,admin_captcha_enabled,captcha_site_key,captcha_secret,captcha_verify_url,captcha_help,updated_at";
const NOTIFICATION_COLUMNS =
  "id,enabled,provider,recipient_email,sender_email,sender_name,subject_prefix,brevo_api_key,smtp_host,smtp_port,smtp_secure,smtp_user,smtp_pass,updated_at";
const LOG_COLUMNS =
  "id,wish_id,provider,recipient_email,subject,status,message_id,error_message,created_at";

async function buildBackup() {
  const [wishes, security, notification, logs] = await Promise.all([
    dbRequest(`/rest/v1/wishes?select=${WISH_COLUMNS}&order=created_at.asc&limit=100000`),
    dbRequest(`/rest/v1/security_settings?id=eq.1&select=${SECURITY_COLUMNS}&limit=1`),
    dbRequest(`/rest/v1/notification_settings?id=eq.1&select=${NOTIFICATION_COLUMNS}&limit=1`),
    dbRequest(`/rest/v1/notification_logs?select=${LOG_COLUMNS}&order=created_at.asc&limit=100000`)
  ]);

  return {
    app: "wishwall",
    version: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      wishes: wishes || [],
      security_settings: (security && security[0]) || null,
      notification_settings: (notification && notification[0]) || null,
      notification_logs: logs || []
    }
  };
}

module.exports = {
  buildBackup,
  WISH_COLUMNS,
  SECURITY_COLUMNS,
  NOTIFICATION_COLUMNS,
  LOG_COLUMNS
};
