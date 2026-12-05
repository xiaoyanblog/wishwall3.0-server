// Shared inline captcha for the auth pages (login / register / reset).
// Usage:
//   const needed = await WishCaptcha.init("login");  // mounts widget if required
//   const token = await WishCaptcha.getToken();      // "" when not required
//   WishCaptcha.reset();                             // after the token is used
(function () {
  var settings = null;
  var requiredMap = {};
  var container = null;
  var token = "";
  var widgetId = null;
  var altchaEl = null;

  function hasConfig(s) {
    if (!s.captchaEnabled) return false;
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

  async function mountAltcha() {
    await import("./altcha-widget.js");
    altchaEl = document.createElement("altcha-widget");
    altchaEl.setAttribute("challenge", "/api/altcha/challenge");
    altchaEl.setAttribute("configuration", JSON.stringify({ verifyUrl: "/api/altcha/verify" }));
    altchaEl.setAttribute("language", "zh-cn");
    altchaEl.setAttribute("auto", "onload");
    altchaEl.setAttribute("hidefooter", "");
    altchaEl.addEventListener("statechange", function (event) {
      if (event.detail && event.detail.state === "verified") {
        token = event.detail.payload || "";
      } else if (event.detail && (event.detail.state === "expired" || event.detail.state === "error")) {
        token = "";
      }
    });
    container.appendChild(altchaEl);
  }

  async function mountHcaptcha() {
    var div = document.createElement("div");
    container.appendChild(div);
    if (!window.hcaptcha) {
      await loadScript("https://hcaptcha.com/1/api.js?render=explicit");
      await waitForGlobal("hcaptcha");
    }
    widgetId = window.hcaptcha.render(div, {
      sitekey: settings.captchaSiteKey,
      callback: function (value) { token = value || ""; },
      "expired-callback": function () { token = ""; },
      "error-callback": function () { token = ""; }
    });
  }

  async function mountRecaptchaV2() {
    var div = document.createElement("div");
    container.appendChild(div);
    if (!window.grecaptcha) {
      await loadScript(recaptchaBase() + "/recaptcha/api.js?render=explicit");
      await waitForGlobal("grecaptcha");
    }
    await new Promise(function (resolve) { window.grecaptcha.ready(resolve); });
    widgetId = window.grecaptcha.render(div, {
      sitekey: settings.captchaSiteKey,
      callback: function (value) { token = value || ""; },
      "expired-callback": function () { token = ""; },
      "error-callback": function () { token = ""; }
    });
  }

  async function init(actions, slot) {
    try {
      var response = await fetch("./api/security-settings?public=true", { headers: { Accept: "application/json" } });
      var data = await response.json().catch(function () { return {}; });
      settings = data.settings || null;
    } catch (error) {
      settings = null;
    }

    if (!settings) {
      return false;
    }

    (Array.isArray(actions) ? actions : [actions]).forEach(function (act) {
      requiredMap[act] = required(settings, act);
    });

    if (!Object.keys(requiredMap).some(function (key) { return requiredMap[key]; })) {
      return false;
    }

    container = slot;
    container.hidden = false;

    try {
      if (settings.captchaProvider === "altcha") {
        await mountAltcha();
      } else if (settings.captchaProvider === "recaptcha") {
        if (settings.recaptchaVersion !== "v3") {
          await mountRecaptchaV2();
        }
        // v3 is invisible: nothing to mount, getToken() executes it.
      } else {
        await mountHcaptcha();
      }
    } catch (error) {
      console.error(error);
    }

    return true;
  }

  async function getToken(act) {
    if (!settings || !requiredMap[act]) {
      return "";
    }
    if (settings.captchaProvider === "recaptcha" && settings.recaptchaVersion === "v3") {
      if (!window.grecaptcha) {
        await loadScript(recaptchaBase() + "/recaptcha/api.js?render=" + encodeURIComponent(settings.captchaSiteKey));
        await waitForGlobal("grecaptcha");
      }
      await new Promise(function (resolve) { window.grecaptcha.ready(resolve); });
      token = await window.grecaptcha.execute(settings.captchaSiteKey, { action: "auth" });
    }
    return token;
  }

  function reset() {
    token = "";
    try {
      if (settings && settings.captchaProvider === "hcaptcha" && window.hcaptcha && widgetId !== null) {
        window.hcaptcha.reset(widgetId);
      } else if (settings && settings.captchaProvider === "recaptcha" && settings.recaptchaVersion !== "v3" && window.grecaptcha && widgetId !== null) {
        window.grecaptcha.reset(widgetId);
      } else if (altchaEl && container) {
        container.removeChild(altchaEl);
        altchaEl = null;
        mountAltcha().catch(function () {});
      }
    } catch (error) {
      console.error(error);
    }
  }

  function isRequired(act) {
    return Boolean(requiredMap[act]);
  }

  window.WishCaptcha = { init: init, getToken: getToken, reset: reset, isRequired: isRequired };
})();
