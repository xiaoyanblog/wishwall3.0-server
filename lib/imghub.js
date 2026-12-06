// Upload an image buffer to the owner's ImgHub (the official image
// host). Same protocol the mirror script uses.
const IMGHUB_BASE = "https://tc.guoshengsheng.eu.org";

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
    throw new Error("upload unexpected response");
  }
  return src.startsWith("http") ? src : `${IMGHUB_BASE}${src}`;
}

module.exports = { uploadToImgHub, IMGHUB_BASE };
