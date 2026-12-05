(function () {
  "use strict";

  const apiUrl = "/api/admin-wishes";
  const securityApiUrl = "/api/security-settings?public=true";
  const dashboardUrl = "./admin-dashboard.html";
  const tokenKey = "wishWallAdminToken";

  let securitySettings = {
    adminCaptchaEnabled: false,
    captchaProvider: "hcaptcha",
    captchaSiteKey: "",
    captchaHelp: ""
  };
  let captchaWidgetId = null;
  let captchaScriptLoading = null;
  let captchaResponseToken = "";
  let pendingLoginToken = null;
  let securitySettingsLoading = null;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    // A registered user with the admin role can go straight in.
    try {
      const userToken = window.localStorage.getItem("wishwall_user_token");
      if (userToken) {
        const meResponse = await fetch("/api/auth/me", {
          headers: { Authorization: "Bearer " + userToken }
        });
        const meData = await meResponse.json().catch(() => ({}));
        if (meResponse.ok && meData.user && meData.user.role === "admin") {
          window.location.href = dashboardUrl;
          return;
        }
      }
    } catch (error) { /* fall through to the token form */ }

    const form = document.getElementById("loginForm");
    const input = document.getElementById("adminToken");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      await login(input.value.trim());
    });

    securitySettingsLoading = loadSecuritySettings();
    await securitySettingsLoading;
  }

  async function login(token) {
    const button = document.getElementById("loginButton");

    clearError();
    if (securitySettingsLoading) {
      await securitySettingsLoading;
    }

    if (!token) {
      showError("请输入管理口令");
      return;
    }

    if (securitySettings.adminCaptchaEnabled && !captchaResponseToken) {
      pendingLoginToken = token;
      await showCaptcha();
      return;
    }

    button.disabled = true;
    button.textContent = "验证中...";

    try {
      await requestJson(`${apiUrl}?verify=true`, token, captchaResponseToken);
      sessionStorage.setItem(tokenKey, token);
      window.location.href = dashboardUrl;
    } catch (error) {
      sessionStorage.removeItem(tokenKey);
      resetCaptchaWidget();
      showError(error.message || "管理口令不正确");
      toast("口令或验证码错误，未进入后台");
    } finally {
      button.disabled = false;
      button.textContent = "进入后台";
    }
  }

  async function loadSecuritySettings() {
    try {
      const response = await fetch(securityApiUrl, { headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || "读取安全设置失败");
      }

      securitySettings = {
        ...securitySettings,
        ...(data.settings || {})
      };
    } catch (error) {
      console.error(error);
    }
  }

  async function showCaptcha() {
    const captcha = document.getElementById("loginCaptcha");
    const hint = document.getElementById("loginCaptchaHint");

    if (securitySettings.captchaProvider !== "altcha" && !securitySettings.captchaSiteKey) {
      showError("验证码 Site Key 尚未配置");
      return;
    }

    captcha.hidden = false;
    hint.textContent = securitySettings.captchaHelp || "请先完成验证码";

    try {
      if (securitySettings.captchaProvider === "altcha") {
        await loadAltchaWidget();
        renderAltcha(hint);
      } else {
        await loadHCaptcha();
        renderHCaptcha();
      }
    } catch (error) {
      console.error(error);
      showError("验证码加载失败，请稍后再试");
    }
  }

  let altchaScriptLoading = null;

  function loadAltchaWidget() {
    if (window.customElements && window.customElements.get("altcha-widget")) {
      return Promise.resolve();
    }

    if (altchaScriptLoading) {
      return altchaScriptLoading;
    }

    altchaScriptLoading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = "/altcha-widget.js";
      script.onload = () => {
        if (window.customElements && window.customElements.get("altcha-widget")) {
          resolve();
        } else {
          window.customElements.whenDefined("altcha-widget").then(resolve, reject);
        }
      };
      script.onerror = reject;
      document.head.appendChild(script);
    });

    return altchaScriptLoading;
  }

  function renderAltcha(hint) {
    const container = document.getElementById("loginCaptchaWidget");
    container.innerHTML = "";
    captchaResponseToken = "";

    const widget = document.createElement("altcha-widget");
    widget.setAttribute("challenge", "/api/altcha/challenge");
    widget.setAttribute("configuration", JSON.stringify({ verifyUrl: "/api/altcha/verify" }));
    widget.setAttribute("language", "zh-cn");
    widget.setAttribute("auto", "onload");
    widget.setAttribute("hidefooter", "");
    widget.addEventListener("statechange", (event) => {
      if (event.detail && event.detail.state === "verified" && event.detail.payload) {
        captchaResponseToken = event.detail.payload;
        clearError();
        finishCaptchaDialog();
      } else if (event.detail && event.detail.state === "error") {
        showError("验证失败，请重试");
      }
    });
    container.appendChild(widget);
  }

  function loadHCaptcha() {
    if (window.hcaptcha) {
      return Promise.resolve();
    }

    if (captchaScriptLoading) {
      return captchaScriptLoading;
    }

    captchaScriptLoading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://js.hcaptcha.com/1/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });

    return captchaScriptLoading;
  }

  function renderHCaptcha() {
    const container = document.getElementById("loginCaptchaWidget");

    if (captchaWidgetId !== null) {
      window.hcaptcha.reset(captchaWidgetId);
      captchaResponseToken = "";
      return;
    }

    captchaWidgetId = window.hcaptcha.render(container, {
      sitekey: securitySettings.captchaSiteKey,
      callback: (token) => {
        captchaResponseToken = token;
        clearError();
        finishCaptchaDialog();
      },
      "expired-callback": () => {
        captchaResponseToken = "";
        showError("验证码已过期，请重新验证");
      },
      "error-callback": () => {
        captchaResponseToken = "";
        showError("验证码验证出错，请重试");
      }
    });
  }

  function finishCaptchaDialog() {
    const captcha = document.getElementById("loginCaptcha");
    if (captcha) {
      captcha.hidden = true;
    }
    if (pendingLoginToken) {
      const token = pendingLoginToken;
      pendingLoginToken = null;
      login(token).catch((error) => console.error(error));
    }
  }

  function cancelCaptchaDialog() {
    const captcha = document.getElementById("loginCaptcha");
    if (captcha) {
      captcha.hidden = true;
    }
    pendingLoginToken = null;
  }

  const loginCaptchaClose = document.getElementById("loginCaptchaClose");
  if (loginCaptchaClose) {
    loginCaptchaClose.addEventListener("click", cancelCaptchaDialog);
  }
  const loginCaptchaDialog = document.getElementById("loginCaptcha");
  if (loginCaptchaDialog) {
    loginCaptchaDialog.addEventListener("click", (event) => {
      if (event.target === loginCaptchaDialog) {
        cancelCaptchaDialog();
      }
    });
  }

  function resetCaptchaWidget() {
    captchaResponseToken = "";

    if (securitySettings.captchaProvider === "altcha") {
      const captchaBox = document.getElementById("loginCaptcha");
      if (!captchaBox || captchaBox.hidden) {
        return;
      }
      const hint = document.getElementById("loginCaptchaHint");
      if (hint) {
        hint.textContent = securitySettings.captchaHelp || "请先完成验证码";
      }
      renderAltcha(hint);
      return;
    }

    if (window.hcaptcha && captchaWidgetId !== null) {
      window.hcaptcha.reset(captchaWidgetId);
    }
  }

  async function requestJson(url, token, captchaToken = "") {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "X-Admin-Captcha-Token": captchaToken
      }
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || "验证失败");
    }

    return data;
  }

  function showError(message) {
    const errorEl = document.getElementById("loginError");
    errorEl.textContent = message;
    errorEl.classList.add("show");
  }

  function clearError() {
    const errorEl = document.getElementById("loginError");
    errorEl.textContent = "";
    errorEl.classList.remove("show");
  }

  function toast(message) {
    const toastEl = document.getElementById("toast");
    toastEl.textContent = message;
    toastEl.classList.add("show");
    window.clearTimeout(toastEl.timer);
    toastEl.timer = window.setTimeout(() => {
      toastEl.classList.remove("show");
    }, 2200);
  }
})();
