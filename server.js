// Wish Wall 3.0 — self-hosted server.
//
// Serves the static frontend and the /api/* handlers (originally Vercel
// serverless functions) from a single Node.js process. All data lives in a
// local SQLite database on this server (see lib/localdb.js).
//
// Env:
//   PORT         listen port (default 3000, bound to 127.0.0.1)
//   ADMIN_TOKEN  admin password for the dashboard (required by api handlers)
//   WISHWALL_DB  optional path to the SQLite database file

const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' https://hcaptcha.com https://*.hcaptcha.com https://www.google.com https://www.gstatic.com https://www.recaptcha.net; style-src 'self' 'unsafe-inline' https://hcaptcha.com https://*.hcaptcha.com; img-src 'self' https: data:; connect-src 'self' https://hcaptcha.com https://*.hcaptcha.com https://www.google.com https://www.recaptcha.net; frame-src https://hcaptcha.com https://*.hcaptcha.com https://www.google.com https://www.recaptcha.net; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8"
};

const API_ROUTES = {
  "/api/wishes": require("./api/wishes"),
  "/api/admin-wishes": require("./api/admin-wishes"),
  "/api/security-settings": require("./api/security-settings"),
  "/api/notification-settings": require("./api/notification-settings"),
  "/api/backup": require("./api/backup"),
  "/api/backup-settings": require("./api/backup-settings"),
  "/api/edit-logs": require("./api/edit-logs"),
  "/api/admin-logs": require("./api/admin-logs"),
  "/api/setup": require("./api/setup"),
  "/api/tickets": require("./api/tickets"),
  "/api/img-proxy": require("./api/img-proxy"),
  "/api/points": require("./api/points"),
  "/api/notifications": require("./api/notifications"),
  "/api/upload-image": require("./api/upload-image"),
  "/api/redeem-codes": require("./api/redeem-codes"),
  "/api/altcha/challenge": require("./api/altcha"),
  "/api/altcha/verify": require("./api/altcha")
};
const authHandler = require("./api/auth");
const usersHandler = require("./api/users");

// Static serving is allowlist-based: only these extensions are ever
// served, dotfiles/dot-directories (/.env, /.git, ...) are always
// refused, and the resolved path must stay inside the project root.
// (A blocklist approach previously let /.env and the database through
// via encoded paths like /.%2fdata%2fwishwall.db.)
const ALLOWED_EXTENSIONS = new Set([
  ".html", ".css", ".js", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp"
]);

function decorateResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    if (!res.hasHeader("Content-Type")) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    res.end(JSON.stringify(payload));
    return res;
  };
  return res;
}

function serveStatic(req, res, pathname) {
  const filePath = pathname === "/" ? "/index.html" : pathname;

  const segments = filePath.split("/").filter(Boolean);
  if (segments.some((segment) => segment.startsWith("."))) {
    res.statusCode = 404;
    return res.end("Not found");
  }

  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.statusCode = 404;
    return res.end("Not found");
  }

  const resolved = path.normalize(path.join(ROOT, filePath));
  if (
    path.dirname(resolved) !== ROOT ||
    !fs.existsSync(resolved) ||
    !fs.statSync(resolved).isFile()
  ) {
    res.statusCode = 404;
    return res.end("Not found");
  }

  res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  // HTML/JS/CSS are never cached: the admin dashboard must pick up new
  // code immediately after an update (stale JS once left new buttons dead).
  res.setHeader("Cache-Control", [".html", ".js", ".css"].includes(ext) ? "no-cache" : "public, max-age=3600");
  fs.createReadStream(resolved).pipe(res);
}

const server = http.createServer(async (req, res) => {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
  decorateResponse(res);

  let parsed;
  try {
    parsed = new URL(req.url, "http://localhost");
  } catch {
    res.statusCode = 400;
    return res.end("Bad request");
  }

  const pathname = decodeURIComponent(parsed.pathname);
  const handler =
    API_ROUTES[pathname] ||
    (pathname.startsWith("/api/img-file/")
      ? require("./api/upload-image").serveFile
      : pathname.startsWith("/api/auth/")
      ? authHandler
      : pathname === "/api/users" || pathname.startsWith("/api/users/")
        ? usersHandler
        : undefined);

  if (handler) {
    req.query = Object.fromEntries(parsed.searchParams.entries());
    try {
      await handler(req, res);
    } catch (error) {
      console.error(error);
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "服务器内部错误" }));
      }
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    return res.end("Method not allowed");
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`Wish Wall listening on http://${HOST}:${PORT}`);
  require("./lib/backup-mailer").startBackupMailer();
});
