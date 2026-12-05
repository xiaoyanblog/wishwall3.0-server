// Log rotation by email, strictly opt-in and event-driven.
//
// The operator controls everything from the dashboard: a dedicated
// switch (backup_settings.log_email_enabled, default OFF), a dedicated
// recipient (backup_settings.log_recipient_email, default empty) and
// the two limits. Nothing is ever sent to a built-in address.
//
// There is no polling timer. The code that inserts a log row calls
// notifyLogInserted(); an in-memory counter (seeded from the database)
// only wakes the real check when a limit is plausibly reached, and the
// check itself re-reads the true counts and settings. Saving the
// backup settings also triggers a check so a lowered limit applies
// promptly. On a successful send the exported batch is deleted; on
// any failure the rows stay and the next trigger retries.
const { getDb } = require("./localdb");
const { loadBackupSettings, sendMailWithZip } = require("./backup-mailer");
const { createZip } = require("./zip");
const { toCsv } = require("./csv");

let rotating = false;
const counters = { wish_edit_logs: null, admin_logs: null };
const knownLimits = { wish_edit_logs: 200, admin_logs: 500 };

const TABLES = {
  wish_edit_logs: {
    label: "修改记录",
    fileBase: "wishwall-edit-logs",
    headers: ["id", "wish_id", "user_email", "action", "old_content", "new_content", "old_done_image", "new_done_image", "created_at"],
    pick: (row) => [row.id, row.wish_id, row.user_email, row.action, row.old_content, row.new_content, row.old_done_image, row.new_done_image, row.created_at],
    limitOf: (settings) => settings.editLogLimit
  },
  admin_logs: {
    label: "后台日志",
    fileBase: "wishwall-admin-logs",
    headers: ["id", "action", "detail", "created_at"],
    pick: (row) => [row.id, row.action, row.detail, row.created_at],
    limitOf: (settings) => settings.adminLogLimit
  }
};

function countRows(table) {
  return getDb().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

function notifyLogInserted(table) {
  try {
    if (!TABLES[table]) {
      return;
    }
    if (counters[table] === null) {
      counters[table] = countRows(table);
    } else {
      counters[table] += 1;
    }
    if (counters[table] >= knownLimits[table]) {
      checkLogRotation().catch((error) => console.error("log rotation failed", error));
    }
  } catch (error) {
    console.error("log rotation notify failed", error);
  }
}

async function rotateTable(table, settings, send) {
  const spec = TABLES[table];
  const limit = spec.limitOf(settings);
  knownLimits[table] = limit;
  const total = countRows(table);
  counters[table] = total;
  if (total < limit) {
    return false;
  }
  const rows = getDb()
    .prepare(`SELECT * FROM ${table} ORDER BY created_at ASC, id ASC LIMIT ?`)
    .all(limit);
  if (!rows.length) {
    return false;
  }
  const csv = toCsv(spec.headers, rows.map(spec.pick));
  const dateStamp = new Date().toISOString().slice(0, 10);
  const zipBuffer = createZip([
    { name: `${spec.fileBase}-${dateStamp}.csv`, data: Buffer.from(csv, "utf8") }
  ]);
  const subject = `Wish Wall ${spec.label}导出 - ${dateStamp}（${rows.length} 条）`;
  const text = [
    `这是 Wish Wall 自动导出的${spec.label}。`,
    "",
    `本次导出：${rows.length} 条（达到设定的 ${limit} 条上限后自动发送）`,
    `时间范围：${rows[0].created_at} ~ ${rows[rows.length - 1].created_at}`,
    "",
    "附件 zip 里是 CSV 文件，可用 Excel 打开。导出成功后，这些记录已从网站数据库中删除，后台只保留未导出的新记录。"
  ].join("\n");
  const result = await send({
    subject,
    text,
    zipName: `${spec.fileBase}-${dateStamp}.zip`,
    zipBuffer,
    recipient: settings.logRecipientEmail
  });
  if (!result.ok) {
    console.error(`log rotation for ${table} failed:`, result.error || "unknown");
    return false;
  }
  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  getDb().prepare(`DELETE FROM ${table} WHERE id IN (${placeholders})`).run(...ids);
  counters[table] = countRows(table);
  console.log(`log rotation: emailed and removed ${ids.length} rows from ${table}`);
  return true;
}

async function checkLogRotation(options = {}) {
  if (rotating) {
    return;
  }
  rotating = true;
  try {
    const settings = await loadBackupSettings();
    if (!settings.logEmailEnabled) {
      return;
    }
    if (!settings.logRecipientEmail) {
      return;
    }
    const send = options.send || sendMailWithZip;
    await rotateTable("wish_edit_logs", settings, send);
    await rotateTable("admin_logs", settings, send);
  } catch (error) {
    console.error("log rotation check failed", error);
  } finally {
    rotating = false;
  }
}

module.exports = { checkLogRotation, notifyLogInserted };
