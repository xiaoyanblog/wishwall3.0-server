// Minimal CSV writer (with UTF-8 BOM so Excel opens Chinese text
// correctly) shared by the log rotation and the log download endpoints.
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

module.exports = { toCsv, csvCell };
