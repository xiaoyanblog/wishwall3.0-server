// Log rotation by email: when the visitor edit logs (wish_edit_logs)
// or the admin logs (admin_logs) reach their configured limits, the
// oldest batch is exported as CSV, zipped, emailed to the backup
// recipient and then deleted, so the tables stay small while nothing
// is lost. If email is not configured or the send fails, the rows are
// kept and the next check retries.
const { getDb } = require("./localdb");
const { loadBackupSettings, sendMailWithZip } = require("./backup-mailer");
const { createZip } = require("./zip");

let timer = null;
let rotating = false;

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(headers, rows) {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}

async function rotateTable({ table, limit, label, fileBase, headers, pick, send }) {
  const db = getDb();
  const countRow = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
  if (!countRow || countRow.n < limit) {
    return false;
  }
  const rows = db
    .prepare(`SELECT * FROM ${table} ORDER BY created_at ASC, id ASC LIMIT ?`)
    .all(limit);
  if (!rows.length) {
    return false;
  }
  const csv = toCsv(headers, rows.map(pick));
  const dateStamp = new Date().toISOString().slice(0, 10);
  const zipBuffer = createZip([
    { name: `${fileBase}-${dateStamp}.csv`, data: Buffer.from(csv, "utf8") }
  ]);
  const subject = `Wish Wall ${label}导出 - ${dateStamp}（${rows.length} 条）`;
  const text = [
    `这是 Wish Wall 自动导出的${label}。`,
    "",
    `本次导出：${rows.length} 条（达到设定的 ${limit} 条上限后自动发送）`,
    `时间范围：${rows[0].created_at} ~ ${rows[rows.length - 1].created_at}`,
    "",
    "附件 zip 里是 CSV 文件，可用 Excel 打开。导出成功后，这些记录已从网站数据库中删除，后台只保留未导出的新记录。"
  ].join("\n");
  const result = await send({
    subject,
    text,
    zipName: `${fileBase}-${dateStamp}.zip`,
    zipBuffer
  });
  if (!result.ok) {
    console.error(`log rotation for ${table} failed:`, result.error || "unknown");
    return false;
  }
  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  db.prepare(`DELETE FROM ${table} WHERE id IN (${placeholders})`).run(...ids);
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
    const send = options.send || sendMailWithZip;
    await rotateTable({
      table: "wish_edit_logs",
      limit: settings.editLogLimit,
      label: "修改记录",
      fileBase: "wishwall-edit-logs",
      headers: ["id", "wish_id", "user_email", "action", "old_content", "new_content", "old_done_image", "new_done_image", "created_at"],
      pick: (row) => [row.id, row.wish_id, row.user_email, row.action, row.old_content, row.new_content, row.old_done_image, row.new_done_image, row.created_at],
      send
    });
    await rotateTable({
      table: "admin_logs",
      limit: settings.adminLogLimit,
      label: "后台日志",
      fileBase: "wishwall-admin-logs",
      headers: ["id", "action", "detail", "created_at"],
      pick: (row) => [row.id, row.action, row.detail, row.created_at],
      send
    });
  } catch (error) {
    console.error("log rotation check failed", error);
  } finally {
    rotating = false;
  }
}

function startLogRotation() {
  if (timer) {
    return;
  }
  timer = setInterval(() => {
    checkLogRotation().catch((error) => console.error("log rotation failed", error));
  }, 60 * 1000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  console.log("Log rotation started (checks every minute)");
}

module.exports = { startLogRotation, checkLogRotation };
