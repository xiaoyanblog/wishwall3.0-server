// Records admin (backend) actions into admin_logs for the dashboard's
// 后台日志 panel. Fire-and-forget: logging must never break the action
// it describes, and it never stores secrets (tokens, passwords, keys).
const { getDb } = require("./localdb");

function logAdminAction(action, detail) {
  try {
    getDb()
      .prepare("INSERT INTO admin_logs (action, detail, created_at) VALUES (?, ?, ?)")
      .run(
        String(action || "").slice(0, 100),
        String(detail || "").slice(0, 500),
        new Date().toISOString()
      );
    try {
      require("./log-rotation").notifyLogInserted("admin_logs");
    } catch (error) { /* rotation is best-effort */ }
  } catch (error) {
    console.error("admin log failed", error);
  }
}

module.exports = { logAdminAction };
