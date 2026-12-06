// Daily image mirror job for Wish Wall.
//
// For every wish whose photo lives on an EXTERNAL image host:
//   1. Download the photo and re-upload it to the owner's own image
//      host (Sanyue ImgHub), saving the original -> mirror mapping in
//      data/image-mirrors.json.
//   2. Check the original URL is still alive. If it is confirmed dead
//      (3 failed attempts within the run), replace the wish's photo
//      link with the mirrored copy.
//
// The ImgHub auth code comes from IMGHUB_AUTH_CODE in /opt/wishwall/.env
// (or the process environment). Run by wishwall-mirror.timer daily.

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.join(__dirname, "..");
const DB_PATH = process.env.WISHWALL_DB || path.join(ROOT, "data", "wishwall.db");
const MAP_PATH = path.join(ROOT, "data", "image-mirrors.json");
const IMGHUB_BASE = "https://tc.guoshengsheng.eu.org";
const MAX_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT = 20000;
const UA = "Mozilla/5.0 (compatible; WishWallMirror/1.0)";

function loadAuthCode() {
  if (process.env.IMGHUB_AUTH_CODE) {
    return process.env.IMGHUB_AUTH_CODE;
  }
  try {
    const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
    const match = env.match(/^IMGHUB_AUTH_CODE=(.+)$/m);
    if (match) {
      return match[1].trim();
    }
  } catch (error) {
    // fall through
  }
  return "";
}

function log(message) {
  console.log(`[mirror] ${new Date().toISOString()} ${message}`);
}

function loadMap() {
  try {
    return JSON.parse(fs.readFileSync(MAP_PATH, "utf8"));
  } catch (error) {
    return {};
  }
}

function saveMap(map) {
  const tmp = `${MAP_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2));
  fs.renameSync(tmp, MAP_PATH);
}

async function downloadImage(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
    redirect: "follow"
  });
  if (!response.ok) {
    throw new Error(`download HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) {
    throw new Error("download empty");
  }
  if (buffer.length > MAX_BYTES) {
    throw new Error(`download too large (${buffer.length})`);
  }
  return { buffer, contentType: response.headers.get("content-type") || "" };
}

async function uploadToImgHub(buffer, filename, contentType, authCode) {
  const form = new FormData();
  const blob = new Blob([buffer], { type: contentType || "application/octet-stream" });
  form.append("file", blob, filename);
  const response = await fetch(`${IMGHUB_BASE}/upload?authCode=${encodeURIComponent(authCode)}`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) {
    throw new Error(`upload HTTP ${response.status}`);
  }
  const data = await response.json();
  const src = Array.isArray(data) ? data[0] && data[0].src : data && data.data && data.data[0] && data.data[0].src;
  if (!src) {
    throw new Error(`upload unexpected response: ${JSON.stringify(data).slice(0, 200)}`);
  }
  return src.startsWith("http") ? src : `${IMGHUB_BASE}${src}`;
}

async function isAlive(url) {
  // One validity probe: HEAD first, GET fallback. Alive = 2xx/3xx and
  // (for GET) an image-ish content type.
  try {
    const head = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
      redirect: "follow"
    });
    if (head.ok) {
      return true;
    }
    if (head.status !== 405 && head.status !== 501 && head.status < 500) {
      return false; // 404/410/403 etc. — treat as dead after retries by caller
    }
  } catch (error) {
    // network error — fall through to GET probe
  }
  try {
    const get = await fetch(url, {
      headers: { "User-Agent": UA, Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
      redirect: "follow"
    });
    if (!get.ok && get.status !== 206) {
      return false;
    }
    const type = get.headers.get("content-type") || "";
    return type.startsWith("image/") || type === "" || type.includes("octet-stream");
  } catch (error) {
    return false;
  }
}

async function isConfirmedDead(url) {
  // 3 probes spaced out; only swap the live link when all 3 fail.
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (await isAlive(url)) {
      return false;
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 20000));
    }
  }
  return true;
}

function filenameFor(url, contentType) {
  let base = "image";
  try {
    base = path.basename(new URL(url).pathname) || base;
  } catch (error) {
    // keep default
  }
  if (!/\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(base)) {
    const ext = (contentType.split("/")[1] || "jpg").split(";")[0].replace("jpeg", "jpg");
    base = `${base}.${ext}`;
  }
  return base;
}

async function main() {
  const authCode = loadAuthCode();
  if (!authCode) {
    log("IMGHUB_AUTH_CODE not configured; aborting.");
    process.exitCode = 1;
    return;
  }

  const db = new DatabaseSync(DB_PATH);
  const wishes = db
    .prepare("SELECT id, content, done_image FROM wishes WHERE done_image IS NOT NULL AND done_image != ''")
    .all();
  const map = loadMap();

  // Official-upload pass: wishes whose photo is still a local
  // server file (/api/img-file/...) get synced to the ImgHub and
  // their link swapped; the local copy is then removed.
  const localWishes = db
    .prepare("SELECT id, done_image FROM wishes WHERE done_image LIKE '/api/img-file/%'")
    .all();
  for (const wish of localWishes) {
    const name = path.basename(wish.done_image);
    const filePath = path.join(path.dirname(DB_PATH), "uploads", name);
    try {
      const buffer = fs.readFileSync(filePath);
      const ext = name.split(".").pop();
      const contentType = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" }[ext] || "application/octet-stream";
      const src = await uploadToImgHub(buffer, name, contentType, authCode);
      db.prepare("UPDATE wishes SET done_image = ? WHERE id = ?").run(src, wish.id);
      fs.unlinkSync(filePath);
      log(`wish ${wish.id}: local upload synced to official host`);
    } catch (error) {
      log(`wish ${wish.id}: local upload sync failed (${error.message}); will retry next run`);
    }
  }

  let mirrored = 0;
  let swapped = 0;
  let checked = 0;

  for (const wish of wishes) {
    const original = wish.done_image;
    let host = "";
    try {
      host = new URL(original).hostname;
    } catch (error) {
      log(`wish ${wish.id}: unparseable image URL, skipped`);
      continue;
    }
    if (host === "tc.guoshengsheng.eu.org") {
      continue; // already on the owner's host
    }

    const entry = map[wish.id];
    if (!entry || entry.original !== original) {
      // New (or changed) external image: mirror it, keep the live link.
      try {
        const { buffer, contentType } = await downloadImage(original);
        const mirror = await uploadToImgHub(buffer, filenameFor(original, contentType), contentType, authCode);
        map[wish.id] = {
          original,
          mirror,
          mirroredAt: new Date().toISOString(),
          lastCheckedAt: "",
          swappedAt: ""
        };
        saveMap(map);
        mirrored += 1;
        log(`wish ${wish.id} (${wish.content || ""}): mirrored -> ${mirror}`);
      } catch (error) {
        log(`wish ${wish.id}: mirror failed: ${error.message}`);
      }
      continue;
    }

    if (entry.swappedAt) {
      continue; // already running on the mirror
    }

    // Existing mirror: watch the original, swap only if confirmed dead.
    checked += 1;
    entry.lastCheckedAt = new Date().toISOString();
    if (await isConfirmedDead(original)) {
      db.prepare("UPDATE wishes SET done_image = ? WHERE id = ? AND done_image = ?").run(
        entry.mirror,
        wish.id,
        original
      );
      entry.swappedAt = new Date().toISOString();
      swapped += 1;
      log(`wish ${wish.id} (${wish.content || ""}): original DEAD, swapped to mirror ${entry.mirror}`);
    }
    saveMap(map);
  }

  db.close();
  log(`done. wishes with images: ${wishes.length}, newly mirrored: ${mirrored}, health-checked: ${checked}, swapped: ${swapped}`);
}

main().catch((error) => {
  log(`fatal: ${error.stack || error.message}`);
  process.exitCode = 1;
});
