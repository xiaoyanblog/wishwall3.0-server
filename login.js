(function () {
  var TOKEN_KEY = "wishwall_user_token";
  var NICK_KEY = "wishwall_user_nickname";
  function store(key, value) {
    try {
      if (value === null) { window.localStorage.removeItem(key); }
      else { window.localStorage.setItem(key, value); }
    } catch (error) { /* storage unavailable in this browser */ }
  }
  function read(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  if (read(TOKEN_KEY)) {
    window.location.replace("./account.html");
    return;
  }

  var loginForm = document.getElementById("loginForm");
  var errorEl = document.getElementById("loginError");

  if (window.WishCaptcha) {
    WishCaptcha.init("login", document.getElementById("captchaSlot")).catch(function () {});
  }

  loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    errorEl.hidden = true;
    var btn = document.getElementById("loginSubmit");
    btn.disabled = true;
    btn.textContent = "登录中...";
    try {
      var captchaToken = "";
      if (window.WishCaptcha && WishCaptcha.isRequired("login")) {
        captchaToken = await WishCaptcha.getToken("login");
        if (!captchaToken) {
          throw new Error("请先完成验证码");
        }
      }
      var response = await fetch("./api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          captchaToken: captchaToken,
          email: document.getElementById("loginEmail").value.trim(),
          password: document.getElementById("loginPassword").value
        })
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok) { throw new Error(data.error || "登录失败"); }
      store(TOKEN_KEY, data.token);
      store(NICK_KEY, (data.user && data.user.nickname) || "");
      window.location.replace("./account.html");
    } catch (error) {
      if (window.WishCaptcha) { WishCaptcha.reset(); }
      errorEl.textContent = error.message;
      errorEl.hidden = false;
      btn.disabled = false;
      btn.textContent = "登录";
    }
  });
})();
