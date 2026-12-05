// Generic outgoing mail for Wish Wall, using the same Brevo / SMTP
// configuration as the admin notification settings, but with an
// arbitrary recipient (verification codes, etc.).

const net = require("net");
const tls = require("tls");
const os = require("os");
const { getDb } = require("./localdb");

function loadSettings() {
  const row = getDb().prepare("SELECT * FROM notification_settings WHERE id = 1").get();
  if (!row) {
    return null;
  }
  return {
    provider: row.provider || "brevo",
    senderEmail: row.sender_email || "",
    senderName: row.sender_name || "Wish Wall",
    brevoApiKey: row.brevo_api_key || "",
    smtpHost: row.smtp_host || "",
    smtpPort: row.smtp_port || 587,
    smtpSecure: Boolean(row.smtp_secure),
    smtpUser: row.smtp_user || "",
    smtpPass: row.smtp_pass || ""
  };
}

async function sendMail({ to, subject, text, html }) {
  const settings = loadSettings();
  if (!settings || !settings.senderEmail) {
    return { ok: false, error: "发件邮箱未配置（请在后台「通知管理」里设置）" };
  }
  if (settings.provider === "smtp") {
    return sendBySmtp(settings, { to, subject, text, html });
  }
  return sendByBrevo(settings, { to, subject, text, html });
}

async function sendByBrevo(settings, message) {
  if (!settings.brevoApiKey) {
    return { ok: false, error: "Brevo API Key 未配置（请在后台「通知管理」里设置）" };
  }
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "api-key": settings.brevoApiKey
      },
      body: JSON.stringify({
        sender: { name: settings.senderName || "Wish Wall", email: settings.senderEmail },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html || `<pre>${escapeHtml(message.text || "")}</pre>`,
        textContent: message.text || ""
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { ok: false, error: data.message || `Brevo API 返回 ${response.status}` };
    }
    return { ok: true, messageId: data.messageId || "" };
  } catch (error) {
    return { ok: false, error: error.message || "Brevo API 请求失败" };
  }
}

async function sendBySmtp(settings, message) {
  if (!settings.smtpHost || !settings.smtpUser || !settings.smtpPass) {
    return { ok: false, error: "SMTP 未完整配置（请在后台「通知管理」里设置）" };
  }
  const client = new SmtpClient({ host: settings.smtpHost, port: settings.smtpPort, secure: settings.smtpSecure });
  try {
    await client.connect();
    await client.ehlo();
    if (!settings.smtpSecure) {
      await client.startTls();
      await client.ehlo();
    }
    await client.authLogin(settings.smtpUser, settings.smtpPass);
    await client.mailFrom(settings.senderEmail);
    await client.rcptTo(message.to);
    await client.data(buildMimeMessage(settings, message));
    await client.quit();
    return { ok: true, messageId: "" };
  } catch (error) {
    client.close();
    return { ok: false, error: error.message || "SMTP 发送失败" };
  }
}

class SmtpClient {
  constructor({ host, port, secure }) {
    this.host = host;
    this.port = port;
    this.secure = secure;
    this.socket = null;
    this.buffer = "";
    this.waiters = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const onConnect = () => {
        this.socket.setEncoding("utf8");
        this.socket.on("data", (chunk) => this.onData(chunk));
        this.socket.on("error", reject);
        this.read()
          .then((response) => {
            this.expect(response, [220]);
            resolve();
          })
          .catch(reject);
      };
      this.socket = this.secure
        ? tls.connect({ host: this.host, port: this.port, servername: this.host }, onConnect)
        : net.connect({ host: this.host, port: this.port }, onConnect);
      this.socket.setTimeout(15000, () => {
        this.socket.destroy(new Error("SMTP 连接超时"));
      });
      this.socket.on("error", reject);
    });
  }

  async ehlo() {
    this.expect(await this.command(`EHLO ${os.hostname() || "localhost"}`), [250]);
  }

  async startTls() {
    this.expect(await this.command("STARTTLS"), [220]);
    this.socket.removeAllListeners("data");
    await new Promise((resolve, reject) => {
      this.socket = tls.connect({ socket: this.socket, servername: this.host }, resolve);
      this.socket.once("error", reject);
    });
    this.socket.setEncoding("utf8");
    this.socket.on("data", (chunk) => this.onData(chunk));
  }

  async authLogin(user, pass) {
    this.expect(await this.command("AUTH LOGIN"), [334]);
    this.expect(await this.command(Buffer.from(user).toString("base64")), [334]);
    this.expect(await this.command(Buffer.from(pass).toString("base64")), [235]);
  }

  async mailFrom(email) {
    this.expect(await this.command(`MAIL FROM:<${email}>`), [250]);
  }

  async rcptTo(email) {
    this.expect(await this.command(`RCPT TO:<${email}>`), [250, 251]);
  }

  async data(message) {
    this.expect(await this.command("DATA"), [354]);
    this.expect(await this.command(`${message}\r\n.`), [250]);
  }

  async quit() {
    try {
      await this.command("QUIT");
    } finally {
      this.close();
    }
  }

  command(text) {
    this.socket.write(`${text}\r\n`);
    return this.read();
  }

  read() {
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.flush();
    });
  }

  onData(chunk) {
    this.buffer += chunk;
    this.flush();
  }

  flush() {
    if (!this.waiters.length) {
      return;
    }
    const response = readSmtpResponse(this.buffer);
    if (!response) {
      return;
    }
    this.buffer = this.buffer.slice(response.length);
    this.waiters.shift().resolve(response.text);
  }

  expect(response, codes) {
    const code = Number(response.slice(0, 3));
    if (!codes.includes(code)) {
      throw new Error(`SMTP 返回异常：${response.replace(/\s+/g, " ").slice(0, 180)}`);
    }
  }

  close() {
    if (this.socket) {
      this.socket.destroy();
    }
  }
}

function readSmtpResponse(buffer) {
  const lines = buffer.split(/\r?\n/);
  let length = 0;
  for (const line of lines) {
    if (!line) {
      length += 2;
      continue;
    }
    length += line.length + 2;
    if (/^\d{3} /.test(line)) {
      return { text: buffer.slice(0, length), length };
    }
  }
  return null;
}

function buildMimeMessage(settings, message) {
  const boundary = `wishwall-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const headers = [
    `From: ${formatAddress(settings.senderName, settings.senderEmail)}`,
    `To: ${message.to}`,
    `Subject: ${encodeMimeWord(message.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ];
  return [
    ...headers,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    message.text || "",
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    message.html || escapeHtml(message.text || ""),
    `--${boundary}--`
  ]
    .join("\r\n")
    .replace(/^\./gm, "..");
}

function formatAddress(name, email) {
  return `${encodeMimeWord(name || "Wish Wall")} <${email}>`;
}

function encodeMimeWord(value) {
  return `=?UTF-8?B?${Buffer.from(String(value || ""), "utf8").toString("base64")}?=`;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

module.exports = { sendMail, loadSettings };
