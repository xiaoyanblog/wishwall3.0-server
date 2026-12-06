// Scheduled email backups: sends the full JSON backup as an email
// attachment through the Brevo configuration from notification_settings.
//
// Frequencies (backup_settings.frequency):
//   daily    — once a day, after 03:40 server time
//   weekly   — Mondays, after 03:40 server time
//   onchange — when wishes/settings change and then stay unchanged for
//              5 minutes (debounced, so a burst of activity = one email)
//
// Every attempt (sent or failed) is written to notification_logs, so it
// shows up in the admin notification inbox.

const crypto = require("crypto");
const { request: dbRequest } = require("./localdb");
const { buildBackup } = require("./exporter");

const NOTIFICATION_COLUMNS =
  "id,enabled,provider,recipient_email,sender_email,sender_name,subject_prefix,brevo_api_key,smtp_host,smtp_port,smtp_secure,smtp_user,smtp_pass,updated_at";
const BACKUP_COLUMNS =
  "id,enabled,recipient_email,frequency,last_sent_at,last_signature,log_email_enabled,log_recipient_email,edit_log_limit,admin_log_limit,updated_at";

let timer = null;
let sending = false;
let pendingSignature = "";
let pendingSince = 0;
let tickCount = 0;

async function loadBackupSettings() {
  const rows = await dbRequest(`/rest/v1/backup_settings?id=eq.1&select=${BACKUP_COLUMNS}&limit=1`);
  const row = rows && rows[0];
  return {
    enabled: row ? Boolean(row.enabled) : false,
    recipientEmail: (row && row.recipient_email) || "",
    frequency: row && ["daily", "weekly", "onchange"].includes(row.frequency) ? row.frequency : "daily",
    lastSentAt: (row && row.last_sent_at) || "",
    lastSignature: (row && row.last_signature) || "",
    logEmailEnabled: row ? Number(row.log_email_enabled ?? 0) !== 0 : false,
    logRecipientEmail: (row && row.log_recipient_email) || "",
    editLogLimit: clampLimit(row && row.edit_log_limit, 200),
    adminLogLimit: clampLimit(row && row.admin_log_limit, 500)
  };
}

function clampLimit(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 10) {
    return fallback;
  }
  return Math.min(10000, Math.floor(number));
}

async function loadNotificationSettings() {
  const rows = await dbRequest(`/rest/v1/notification_settings?id=eq.1&select=${NOTIFICATION_COLUMNS}&limit=1`);
  const row = rows && rows[0];
  return {
    recipientEmail: (row && row.recipient_email) || "",
    senderEmail: (row && row.sender_email) || "",
    senderName: (row && row.sender_name) || "Wish Wall",
    brevoApiKey: (row && row.brevo_api_key) || ""
  };
}

async function saveSendState(lastSentAt, lastSignature) {
  await dbRequest("/rest/v1/backup_settings?id=eq.1", {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      last_sent_at: lastSentAt,
      last_signature: lastSignature,
      updated_at: new Date().toISOString()
    })
  });
}

// Signature covers wishes + settings only. notification_logs are excluded
// on purpose: logging a backup email must not itself count as a "change",
// otherwise onchange mode would resend forever.
function computeSignature(backup) {
  const payload = JSON.stringify({
    wishes: backup.tables.wishes,
    security: backup.tables.security_settings,
    notification: backup.tables.notification_settings
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

async function sendBackup(reason) {
  if (sending) {
    return { ok: false, error: "上一次备份邮件还在发送中" };
  }
  sending = true;
  try {
    const [backupSettings, notification] = await Promise.all([
      loadBackupSettings(),
      loadNotificationSettings()
    ]);
    const recipient = backupSettings.recipientEmail || notification.recipientEmail;

    if (!notification.brevoApiKey) {
      return { ok: false, error: "Brevo API Key 未配置（在「通知管理」里填写）" };
    }
    if (!notification.senderEmail) {
      return { ok: false, error: "发件邮箱未配置（在「通知管理」里填写）" };
    }
    if (!recipient) {
      return { ok: false, error: "备份收件邮箱未配置" };
    }

    const backup = await buildBackup();
    const signature = computeSignature(backup);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const reasonLabel = { daily: "每日自动备份", weekly: "每周自动备份", onchange: "数据变动自动备份", manual: "手动发送" }[reason] || "自动备份";
    const subject = `Wish Wall 数据备份 - ${dateStamp}`;
    const wishCount = backup.tables.wishes.length;
    const textLines = [
      `这是 Wish Wall 的${reasonLabel}。`,
      "",
      `留言总数：${wishCount}`,
      `备份时间：${backup.exportedAt}`,
      "",
      "备份文件见附件（zip 压缩包，邮件服务不接受直接发送 json 文件）。",
      "解压后得到 wishwall-backup.json，换服务器时在新服务器后台的「数据迁移」页导入这个 json 文件即可恢复全部数据。"
    ];
    const text = textLines.join("\n");
    const { createZip } = require("./zip");
    const zipBuffer = createZip([
      {
        name: `wishwall-backup-${dateStamp}.json`,
        data: Buffer.from(JSON.stringify(backup, null, 2), "utf8")
      }
    ]);
    const { maybeEncrypt } = require("./backup-crypto");
    const attachmentFile = maybeEncrypt(`wishwall-backup-${dateStamp}.zip`, zipBuffer);
    if (attachmentFile.encrypted) {
      textLines.push(
        "",
        "注意：本备份附件已加密（文件名含 .enc.zip，为兼容邮件服务仍以 .zip 结尾），不能直接解压。",
        "恢复方法：先用项目 scripts/decrypt-backup.js 配合服务器 .env 中的 BACKUP_ENCRYPTION_KEY 解密为 zip，再按上面的方法导入。",
        "请务必把 BACKUP_ENCRYPTION_KEY 另行保存在安全的地方；服务器丢失且密钥遗失时，邮件里的备份将无法恢复。"
      );
    }
    const finalText = textLines.join("\n");

    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "api-key": notification.brevoApiKey
      },
      body: JSON.stringify({
        sender: { name: notification.senderName || "Wish Wall", email: notification.senderEmail },
        to: [{ email: recipient }],
        subject,
        textContent: finalText,
        attachment: [
          {
            name: attachmentFile.name,
            content: attachmentFile.buffer.toString("base64")
          }
        ]
      })
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const error = data.message || `Brevo API 返回 ${response.status}`;
      await recordLog({ recipient, subject, status: "failed", messageId: "", errorMessage: error });
      return { ok: false, error };
    }

    const messageId = data.messageId || "";
    await recordLog({ recipient, subject, status: "sent", messageId, errorMessage: "" });
    await saveSendState(new Date().toISOString(), signature);
    return { ok: true, messageId, recipient, wishCount };
  } catch (error) {
    console.error("backup mail failed", error);
    return { ok: false, error: error.message || "发送失败" };
  } finally {
    sending = false;
  }
}

async function recordLog({ recipient, subject, status, messageId, errorMessage }) {
  try {
    await dbRequest("/rest/v1/notification_logs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        wish_id: null,
        provider: "brevo",
        recipient_email: recipient,
        subject,
        status,
        message_id: String(messageId || "").slice(0, 500),
        error_message: String(errorMessage || "").slice(0, 1000)
      })
    });
  } catch (error) {
    console.error(error);
  }
}

function afterDailyTime(now) {
  return now.getHours() * 60 + now.getMinutes() >= 3 * 60 + 40;
}

async function checkOnce() {
  const settings = await loadBackupSettings();
  if (!settings.enabled) {
    return;
  }
  const now = new Date();
  const lastSent = settings.lastSentAt ? new Date(settings.lastSentAt) : null;

  if (settings.frequency === "daily") {
    const todaySendPoint = new Date(now);
    todaySendPoint.setHours(3, 40, 0, 0);
    if (afterDailyTime(now) && (!lastSent || lastSent < todaySendPoint)) {
      await sendBackup("daily");
    }
    return;
  }

  if (settings.frequency === "weekly") {
    const mondaySendPoint = new Date(now);
    mondaySendPoint.setHours(3, 40, 0, 0);
    mondaySendPoint.setDate(mondaySendPoint.getDate() - ((now.getDay() + 6) % 7));
    if (now.getDay() === 1 && afterDailyTime(now) && (!lastSent || lastSent < mondaySendPoint)) {
      await sendBackup("weekly");
    }
    return;
  }

  if (settings.frequency === "onchange") {
    // Check for changes every 5 minutes; send after 5 quiet minutes.
    tickCount += 1;
    if (tickCount % 5 !== 0) {
      return;
    }
    const backup = await buildBackup();
    const signature = computeSignature(backup);
    if (signature === settings.lastSignature) {
      pendingSignature = "";
      pendingSince = 0;
      return;
    }
    if (signature !== pendingSignature) {
      pendingSignature = signature;
      pendingSince = Date.now();
      return;
    }
    if (Date.now() - pendingSince >= 5 * 60 * 1000) {
      const result = await sendBackup("onchange");
      if (result.ok) {
        pendingSignature = "";
        pendingSince = 0;
      }
    }
  }
}

function startBackupMailer() {
  if (timer) {
    return;
  }
  timer = setInterval(() => {
    checkOnce().catch((error) => console.error("backup mailer check failed", error));
  }, 60 * 1000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("Backup mailer started (checks every minute)");
}

// Sends one email with a zip attachment through the same Brevo setup
// as the data backup. Used by the log rotation; returns { ok, error? }.
async function sendMailWithZip({ subject, text, zipName, zipBuffer, recipient }) {
  const notification = await loadNotificationSettings();
  if (!recipient) {
    return { ok: false, error: "收件邮箱未配置" };
  }
  if (!notification.brevoApiKey) {
    return { ok: false, error: "Brevo API Key 未配置" };
  }
  if (!notification.senderEmail) {
    return { ok: false, error: "发件邮箱未配置" };
  }
  const { maybeEncrypt } = require("./backup-crypto");
  const attachmentFile = maybeEncrypt(zipName, zipBuffer);
  const finalText = attachmentFile.encrypted
    ? `${text}\n\n注意：附件已加密（文件名含 .enc.zip），请用项目 scripts/decrypt-backup.js 配合 BACKUP_ENCRYPTION_KEY 解密后使用。`
    : text;
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "api-key": notification.brevoApiKey
      },
      body: JSON.stringify({
        sender: { name: notification.senderName || "Wish Wall", email: notification.senderEmail },
        to: [{ email: recipient }],
        subject,
        textContent: finalText,
        attachment: [{ name: attachmentFile.name, content: attachmentFile.buffer.toString("base64") }]
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = data.message || `Brevo API 返回 ${response.status}`;
      await recordLog({ recipient, subject, status: "failed", messageId: "", errorMessage: error });
      return { ok: false, error };
    }
    await recordLog({ recipient, subject, status: "sent", messageId: data.messageId || "", errorMessage: "" });
    return { ok: true, recipient };
  } catch (error) {
    console.error("log mail failed", error);
    return { ok: false, error: error.message || "发送失败" };
  }
}

module.exports = { startBackupMailer, sendBackup, loadBackupSettings, computeSignature, sendMailWithZip };
