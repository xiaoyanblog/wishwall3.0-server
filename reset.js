(function () {
  var errorEl = document.getElementById("resetError");
  var okEl = document.getElementById("resetOk");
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
    WishCaptcha.init("forgot", document.getElementById("captchaSlot")).catch(function () {});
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

  var sendCodeBtn = document.getElementById("resetSendCodeBtn");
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
    var email = document.getElementById("resetEmail").value.trim();
    if (!email) { setError("请先填写账号邮箱"); return; }
    sendCodeBtn.disabled = true;
    sendCodeBtn.textContent = "发送中...";
    try {
      var data = await postJson("./api/auth/forgot-password", { email: email, captchaToken: await captchaTokenFor("forgot") });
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

  document.getElementById("resetForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    setError("");
    okEl.hidden = true;
    var btn = document.getElementById("resetSubmit");
    btn.disabled = true;
    btn.textContent = "重置中...";
    try {
      var data = await postJson("./api/auth/reset-password", {
        captchaToken: await captchaTokenFor("forgot"),
        email: document.getElementById("resetEmail").value.trim(),
        code: document.getElementById("resetCode").value.trim(),
        newPassword: document.getElementById("resetPassword").value
      });
      okEl.textContent = (data.message || "密码已重置") + "，正在跳转到登录页...";
      okEl.hidden = false;
      window.setTimeout(function () { window.location.replace("./login.html"); }, 1200);
    } catch (error) {
      setError(error.message);
      btn.disabled = false;
      btn.textContent = "重置密码";
    }
  });
})();
