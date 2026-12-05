// Shared popup captcha for the auth pages (login / register / reset).
// The widget is NOT rendered inline on the page. When an action needs a
// captcha, requestToken(action) opens a dialog (the same pattern as
// posting a wish), mounts the provider widget inside it, and resolves
// with the token once the visitor completes it. Closing the dialog
// rejects the promise with "验证已取消".
// Usage:
//   WishCaptcha.init("login");                        // loads settings
//   const token = await WishCaptcha.requestToken("login"); // "" if not required
(function () {
  var settings = null;
  var settingsPromise = null;
  var requiredMap = {};
  var dialog = null;
  var widgetBox = null;
  var statusEl = null;
  var pending = null;

  function hasConfig(s) {
    if (!s || !s.captchaEnabled) return false;
    if (s.captchaProvider === "altcha") return true;
    return Boolean(s.captchaSiteKey);
  }

  function required(s, act) {
    if (!hasConfig(s)) return false;
    var actions = s.captchaActions || {};
    return actions[act] === true;
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        resolve();
        return;
      }
      var script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  function waitForGlobal(name, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function poll() {
        if (window[name]) {
          resolve(window[name]);
          return;
        }
        if (Date.now() - started > (timeoutMs || 8000)) {
          reject(new Error(name + " load timeout"));
          return;
        }
        window.setTimeout(poll, 100);
      })();
    });
  }

  function recaptchaBase() {
    return settings.recaptchaChina ? "https://www.recaptcha.net" : "https://www.google.com";
  }

  function buildDialog() {
    if (dialog) return;
    dialog = document.createElement("div");
    dialog.className = "captcha-dialog";
    dialog.hidden = true;
    dialog.innerHTML =
      '<div class="captcha-card">' +
      '<button class="captcha-close" type="button" aria-label="关闭验证码">×</button>' +
      '<p class="eyebrow">Verification</p>' +
      "<h2>完成验证码</h2>" +
      "<p>为了防止滥用，请先完成验证，完成后会自动继续。</p>" +
      '<div class="captcha-widget"></div>' +
      '<p class="page-desc captcha-ui-status"></p>' +
      "</div>";
    widgetBox = dialog.querySelector(".captcha-widget");
    statusEl = dialog.querySelector(".captcha-ui-status");
    dialog.querySelector(".captcha-close").addEventListener("click", cancel);
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) cancel();
    });
    document.body.appendChild(dialog);
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || "";
  }

  function openDialog() {
    buildDialog();
    widgetBox.innerHTML = "";
    setStatus("");
    dialog.hidden = false;
  }

  function closeDialog() {
    if (dialog) {
      dialog.hidden = true;
      widgetBox.innerHTML = "";
    }
  }

  function settle(value) {
    var current = pending;
    pending = null;
    closeDialog();
    if (current) current.resolve(value);
  }

  function cancel() {
    var current = pending;
    pending = null;
    closeDialog();
    if (current) current.reject(new Error("验证已取消"));
  }

  async function mountAltcha() {
    await import("./altcha-widget.js");
    if (!pending) return;
    var el = document.createElement("altcha-widget");
    el.setAttribute("challenge", "/api/altcha/challenge");
    el.setAttribute("configuration", JSON.stringify({ verifyUrl: "/api/altcha/verify" }));
    el.setAttribute("language", "zh-cn");
    el.setAttribute("auto", "onload");
    el.setAttribute("hidefooter", "");
    el.addEventListener("statechange", function (event) {
      if (!event.detail) return;
      if (event.detail.state === "verified" && event.detail.payload) {
        settle(event.detail.payload);
      } else if (event.detail.state === "error" || event.detail.state === "expired") {
        setStatus("验证未通过，正在重新加载…");
        window.setTimeout(function () {
          if (pending && widgetBox) {
            widgetBox.innerHTML = "";
            mountAltcha().catch(function () { setStatus("验证码加载失败，请关闭后重试"); });
          }
        }, 600);
      }
    });
    widgetBox.appendChild(el);
  }

  async function mountHcaptcha() {
    var div = document.createElement("div");
    widgetBox.appendChild(div);
    if (!window.hcaptcha) {
      await loadScript("https://hcaptcha.com/1/api.js?render=explicit");
      await waitForGlobal("hcaptcha");
    }
    if (!pending) return;
    window.hcaptcha.render(div, {
      sitekey: settings.captchaSiteKey,
      callback: function (value) { if (value) settle(value); },
      "expired-callback": function () { setStatus("验证码已过期，请重新验证"); },
      "error-callback": function () { setStatus("验证出错，请重试"); }
    });
  }

  async function mountRecaptchaV2() {
    var div = document.createElement("div");
    widgetBox.appendChild(div);
    if (!window.grecaptcha) {
      await loadScript(recaptchaBase() + "/recaptcha/api.js?render=explicit");
      await waitForGlobal("grecaptcha");
    }
    await new Promise(function (resolve) { window.grecaptcha.ready(resolve); });
    if (!pending) return;
    window.grecaptcha.render(div, {
      sitekey: settings.captchaSiteKey,
      callback: function (value) { if (value) settle(value); },
      "expired-callback": function () { setStatus("验证码已过期，请重新验证"); },
      "error-callback": function () { setStatus("验证出错，请重试"); }
    });
  }

  async function runRecaptchaV3() {
    setStatus("正在进行安全验证…");
    if (!window.grecaptcha) {
      await loadScript(recaptchaBase() + "/recaptcha/api.js?render=" + encodeURIComponent(settings.captchaSiteKey));
      await waitForGlobal("grecaptcha");
    }
    await new Promise(function (resolve) { window.grecaptcha.ready(resolve); });
    var value = await window.grecaptcha.execute(settings.captchaSiteKey, { action: "auth" });
    if (pending) settle(value || "");
  }

  function init(actions) {
    if (!settingsPromise) {
      settingsPromise = (async function () {
        try {
          var response = await fetch("./api/security-settings?public=true", { headers: { Accept: "application/json" } });
          var data = await response.json().catch(function () { return {}; });
          settings = data.settings || null;
        } catch (error) {
          settings = null;
        }
        return settings;
      })();
    }
    return settingsPromise.then(function () {
      (Array.isArray(actions) ? actions : [actions]).forEach(function (act) {
        requiredMap[act] = required(settings, act);
      });
      return Object.keys(requiredMap).some(function (key) { return requiredMap[key]; });
    });
  }

  function isRequired(act) {
    return Boolean(requiredMap[act]);
  }

  async function requestToken(act) {
    if (settingsPromise) {
      await settingsPromise;
      if (!(act in requiredMap)) {
        requiredMap[act] = required(settings, act);
      }
    }
    if (!isRequired(act)) {
      return "";
    }
    if (pending) {
      throw new Error("验证正在进行中");
    }
    openDialog();
    var promise = new Promise(function (resolve, reject) {
      pending = { resolve: resolve, reject: reject };
    });
    try {
      if (settings.captchaProvider === "altcha") {
        await mountAltcha();
      } else if (settings.captchaProvider === "recaptcha") {
        if (settings.recaptchaVersion === "v3") {
          await runRecaptchaV3();
        } else {
          await mountRecaptchaV2();
        }
      } else {
        await mountHcaptcha();
      }
    } catch (error) {
      console.error(error);
      setStatus("验证码加载失败，请关闭后重试");
    }
    return promise;
  }

  window.WishCaptcha = {
    init: init,
    isRequired: isRequired,
    requestToken: requestToken,
    getToken: requestToken,
    reset: function () {}
  };
})();
