// In-site notifications for visitors (shown in the personal
// center's notification center). Created on events like redeeming
// VIP or receiving an admin grant.
function createNotification(db, userId, title, body) {
  if (!userId) {
    return;
  }
  db.prepare("INSERT INTO notifications (user_id, title, body, is_read, created_at) VALUES (?, ?, ?, 0, ?)").run(
    userId,
    String(title || "").slice(0, 100),
    String(body || "").slice(0, 500),
    new Date().toISOString()
  );
}

module.exports = { createNotification };
