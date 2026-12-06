// Official image-host uploads (VIP only).
//
// POST /api/upload-image { dataUrl } — the photo is first tried
// against the official ImgHub right away; if that is unavailable
// it is stored on this server under data/uploads and served from
// /api/img-file/<name>, and the daily mirror job later syncs it to
// the ImgHub and swaps the wish's image link.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DB_PATH } = require("../lib/localdb");
const { currentUser } = require("../lib/users");
const { isVip } = require("../lib/vip");
const { uploadToImgHub } = require("../lib/imghub");

const UPLOAD_DIR = path.join(path.dirname(DB_PATH), "uploads");
const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const EXT_MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const MAX_BYTES = 5 * 1024 * 1024;
const NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;

function readJsonBig(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 9 * 1024 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }
    const user = currentUser(req);
    if (!user) {
      return res.status(401).json({ error: "请先登录" });
    }
    if (!isVip(user)) {
      return res.status(403).json({ error: "官方图床上传是 VIP 功能，开通 VIP 后即可使用（可用积分在积分中心兑换）" });
    }
    const body = await readJsonBig(req);
    const match = String(body.dataUrl || "").match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      return res.status(400).json({ error: "只支持 PNG / JPG / GIF / WebP 图片" });
    }
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > MAX_BYTES) {
      return res.status(400).json({ error: "图片大小要在 5MB 以内" });
    }
    const ext = MIME_EXT[match[1]];
    const filename = `${crypto.randomUUID()}.${ext}`;

    const authCode = process.env.IMGHUB_AUTH_CODE || "";
    if (authCode) {
      try {
        const url = await uploadToImgHub(buffer, filename, match[1], authCode);
        return res.status(200).json({ ok: true, url, source: "official" });
      } catch (error) {
        console.error("imghub upload failed, falling back to local storage", error);
      }
    }
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
    return res.status(200).json({ ok: true, url: `/api/img-file/${filename}`, source: "local" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "上传失败，请稍后再试" });
  }
}

function serveFile(req, res) {
  const name = decodeURIComponent(String(req.url || "")).split("/").pop() || "";
  if (!NAME_RE.test(name)) {
    res.statusCode = 404;
    return res.end("Not found");
  }
  const filePath = path.join(UPLOAD_DIR, name);
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.statusCode = 404;
      return res.end("Not found");
    }
    res.writeHead(200, {
      "Content-Type": EXT_MIME[name.split(".").pop()] || "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable"
    });
    return res.end(data);
  });
}

module.exports = handler;
module.exports.serveFile = serveFile;
module.exports.NAME_RE = NAME_RE;
