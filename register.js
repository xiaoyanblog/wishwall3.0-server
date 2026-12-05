(function () {
  var TOKEN_KEY = "wishwall_user_token";
  var NICK_KEY = "wishwall_user_nickname";
  function store(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* storage unavailable */ }
  }
  function read(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  if (read(TOKEN_KEY)) {
    window.location.replace("./account.html");
    return;
  }

  var errorEl = document.getElementById("registerError");
  var okEl = document.getElementById("registerOk");
  function setError(message) {
    errorEl.textContent = message || "";
    errorEl.hidden = !message;
  }

  async function postJson(url, payload) {
    var response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) { throw new Error(data.error || "请求失败"); }
    return data;
  }

  if (window.WishCaptcha) {
    WishCaptcha.init(["sendCode", "register"], document.getElementById("captchaSlot")).catch(function () {});
  }

  async function captchaTokenFor(act) {
    if (!window.WishCaptcha || !WishCaptcha.isRequired(act)) {
      return "";
    }
    var value = await WishCaptcha.getToken(act);
    if (!value) {
      throw new Error("请先完成验证码");
    }
    return value;
  }

  var sendCodeBtn = document.getElementById("sendCodeBtn");
  var countdown = 0;
  var timer = null;
  function tick() {
    if (countdown <= 0) {
      sendCodeBtn.disabled = false;
      sendCodeBtn.textContent = "发送验证码";
      if (timer) { window.clearInterval(timer); timer = null; }
      return;
    }
    sendCodeBtn.disabled = true;
    sendCodeBtn.textContent = countdown + " 秒后重发";
    countdown -= 1;
  }
  sendCodeBtn.addEventListener("click", async function () {
    setError("");
    okEl.hidden = true;
    var email = document.getElementById("regEmail").value.trim();
    if (!email) { setError("请先填写邮箱"); return; }
    sendCodeBtn.disabled = true;
    sendCodeBtn.textContent = "发送中...";
    try {
      var data = await postJson("./api/auth/send-code", { email: email, captchaToken: await captchaTokenFor("sendCode") });
      if (window.WishCaptcha) { WishCaptcha.reset(); }
      okEl.textContent = data.message || "验证码已发送，请查收邮箱";
      okEl.hidden = false;
      countdown = 60;
      tick();
      timer = window.setInterval(tick, 1000);
    } catch (error) {
      setError(error.message);
      sendCodeBtn.disabled = false;
      sendCodeBtn.textContent = "发送验证码";
    }
  });

  document.getElementById("registerForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    setError("");
    var btn = document.getElementById("registerSubmit");
    btn.disabled = true;
    btn.textContent = "注册中...";
    try {
      var data = await postJson("./api/auth/register", {
        captchaToken: await captchaTokenFor("register"),
        email: document.getElementById("regEmail").value.trim(),
        code: document.getElementById("regCode").value.trim(),
        nickname: document.getElementById("regNickname").value.trim(),
        recoveryEmail: document.getElementById("regRecoveryEmail").value.trim(),
        password: document.getElementById("regPassword").value
      });
      store(TOKEN_KEY, data.token);
      store(NICK_KEY, (data.user && data.user.nickname) || "");
      window.location.replace("./account.html");
    } catch (error) {
      if (window.WishCaptcha) { WishCaptcha.reset(); }
      setError(error.message);
      btn.disabled = false;
      btn.textContent = "注册并登录";
    }
  });
})();
