(function () {
  "use strict";

  var adminPassword = "";

  function $(id) {
    return document.getElementById(id);
  }

  function showError(id, message) {
    var el = $(id);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  function showStep(step) {
    document.querySelectorAll(".setup-panel").forEach(function (panel) {
      panel.hidden = Number(panel.dataset.step) !== step;
    });
    document.querySelectorAll(".setup-step-dot").forEach(function (dot) {
      var n = Number(dot.dataset.stepDot);
      dot.classList.toggle("active", n === step);
      dot.classList.toggle("done", n < step);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function postSetup(body, withAuth) {
    var headers = { "Content-Type": "application/json" };
    if (withAuth && adminPassword) {
      headers.Authorization = "Bearer " + adminPassword;
    }
    var response = await fetch("./api/setup", {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body)
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      throw new Error(data.error || "操作失败，请重试");
    }
    return data;
  }

  async function init() {
    var note = $("setupProtocolNote");
    if (window.location.protocol === "https:") {
      note.textContent = "检查结果：你正在通过 HTTPS 访问本站，证书已就绪。";
    } else if (["localhost", "127.0.0.1"].indexOf(window.location.hostname) >= 0) {
      note.textContent = "检查结果：本地访问（localhost），开发调试时可以不用证书。";
    } else {
      note.textContent = "提醒：你正在通过 HTTP 访问本站。正式使用前，建议先按部署文档给本站绑定域名并启用 HTTPS（用 Docker 安装时 Caddy 会自动申请证书），再回来继续设置。";
    }

    try {
      var response = await fetch("./api/setup");
      var status = await response.json();
      if (status.configured || status.finished) {
        $("setupAlready").hidden = false;
        $("setupSteps").hidden = true;
        document.querySelectorAll(".setup-panel").forEach(function (panel) {
          panel.hidden = true;
        });
        return;
      }
    } catch (error) {
      // If the status check fails, still let the user try step 2;
      // the server will reject it if the wizard is closed.
    }

    $("setupStartBtn").addEventListener("click", function () {
      showStep(2);
    });

    $("setupPasswordForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      showError("setupPasswordError", "");
      var password = $("setupPassword").value;
      var password2 = $("setupPassword2").value;
      if (password.length < 8) {
        showError("setupPasswordError", "密码至少 8 位");
        return;
      }
      if (password !== password2) {
        showError("setupPasswordError", "两次输入的密码不一致");
        return;
      }
      var button = $("setupPasswordSubmit");
      button.disabled = true;
      try {
        await postSetup({ action: "password", password: password }, false);
        adminPassword = password;
        showStep(3);
      } catch (error) {
        showError("setupPasswordError", error.message);
      } finally {
        button.disabled = false;
      }
    });

    $("setupMailForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      showError("setupMailError", "");
      var button = $("setupMailSubmit");
      button.disabled = true;
      try {
        await postSetup({
          action: "mail",
          brevoApiKey: $("setupBrevoKey").value.trim(),
          senderEmail: $("setupSenderEmail").value.trim(),
          senderName: $("setupSenderName").value.trim(),
          recipientEmail: $("setupRecipientEmail").value.trim(),
          backupEnabled: $("setupBackupEnabled").checked,
          backupRecipient: $("setupBackupRecipient").value.trim()
        }, true);
        showStep(4);
      } catch (error) {
        showError("setupMailError", error.message);
      } finally {
        button.disabled = false;
      }
    });

    $("setupMailSkip").addEventListener("click", function () {
      showStep(4);
    });

    $("setupFinishBtn").addEventListener("click", async function () {
      showError("setupFinishError", "");
      var button = $("setupFinishBtn");
      button.disabled = true;
      try {
        await postSetup({ action: "finish" }, true);
        button.hidden = true;
        $("setupFinishText").hidden = true;
        $("setupDoneActions").hidden = false;
        document.querySelectorAll(".setup-step-dot").forEach(function (dot) {
          dot.classList.add("done");
          dot.classList.remove("active");
        });
      } catch (error) {
        showError("setupFinishError", error.message);
        button.disabled = false;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
