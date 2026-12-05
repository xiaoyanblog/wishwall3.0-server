// Tiny key/value store for application-level state (first-run setup,
// admin password credential). Kept in its own table so these values
// never flow through the settings APIs.
const { getDb } = require("./localdb");

function getMeta(key) {
  try {
    const row = getDb()
      .prepare("SELECT value FROM app_meta WHERE key = ?")
      .get(key);
    return row ? row.value : "";
  } catch (error) {
    return "";
  }
}

function setMeta(key, value) {
  getDb()
    .prepare(
      "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(key, String(value ?? ""));
}

module.exports = { getMeta, setMeta };
