// Image relay for the Safe Browsing mode: when a logged-in visitor
// turns Safe Browsing on, wall images that are not yet mirrored to
// the official image host are loaded through this endpoint instead
// of directly from the third-party host, so the visitor's IP is
// never exposed to that host.
//
// This is deliberately NOT an open proxy: the requested URL must be
// the photo of an existing wish (or a mirrored original), the
// response must be an image, and size/time are capped.
const fs = require("fs");
const path = require("path");
const { getDb } = require("../lib/localdb");

const MAP_PATH = path.join(__dirname, "..", "data", "image-mirrors.json");
const MAX_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const UA = "Mozilla/5.0 (compatible; WishWallSafeBrowsing/1.0)";

function isAllowedUrl(target) {
  try {
    const row = getDb().prepare("SELECT COUNT(*) AS c FROM wishes WHERE done_image = ?").get(target);
    if (row && row.c > 0) {
      return true;
    }
  } catch (error) {
    // fall through to the mirror-map check
  }
  try {
    const map = JSON.parse(fs.readFileSync(MAP_PATH, "utf8"));
    return Object.values(map).some((entry) => entry && entry.original === target);
  } catch (error) {
    return false;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const url = new URL(req.url, "http://localhost");
  const target = url.searchParams.get("u") || "";
  let parsed = null;
  try {
    parsed = new URL(target);
  } catch (error) {
    parsed = null;
  }
  if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    return res.status(400).json({ error: "图片地址不正确" });
  }
  if (!isAllowedUrl(target)) {
    return res.status(404).json({ error: "图片不存在" });
  }

  try {
    const response = await fetch(parsed.href, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "follow"
    });
    if (!response.ok) {
      return res.status(502).json({ error: "原图加载失败" });
    }
    const contentType = response.headers.get("content-type") || "";
    if (contentType && !contentType.startsWith("image/") && !contentType.includes("octet-stream")) {
      return res.status(415).json({ error: "不是图片" });
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return res.status(413).json({ error: "图片过大" });
    }
    res.writeHead(200, {
      "Content-Type": contentType || "application/octet-stream",
      "Content-Length": buffer.length,
      "Cache-Control": "public, max-age=86400"
    });
    return res.end(buffer);
  } catch (error) {
    console.error("img-proxy failed", error);
    return res.status(502).json({ error: "原图加载失败" });
  }
};
