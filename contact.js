(function () {
  "use strict";

  function $(id) {
    return document.getElementById(id);
  }

  function showError(id, message) {
    var el = $(id);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  var STATUS_TEXT = { open: "待处理", replied: "已回复", closed: "已关闭" };

  function switchTab(which) {
    var create = which === "create";
    $("createPanel").hidden = !create;
    $("lookupPanel").hidden = create;
    $("tabCreateBtn").classList.toggle("active", create);
    $("tabLookupBtn").classList.toggle("active", !create);
  }

  function renderThread(container, data) {
    var ticket = data.ticket;
    $("lookupTitle").textContent = ticket.ticketNo + " · " + ticket.subject;
    $("lookupMeta").textContent =
      "分类：" + ticket.category + " · 状态：" + (STATUS_TEXT[ticket.status] || ticket.status) +
      " · 提交于 " + new Date(ticket.createdAt).toLocaleString();
    container.innerHTML = "";
    (data.messages || []).forEach(function (msg) {
      var item = document.createElement("div");
      item.className = "ticket-msg " + (msg.sender === "admin" ? "ticket-msg-admin" : "ticket-msg-user");
      var head = document.createElement("p");
      head.className = "ticket-msg-head";
      head.textContent = (msg.sender === "admin" ? "管理员" : "我") + " · " + new Date(msg.created_at).toLocaleString();
      var body = document.createElement("p");
      body.className = "ticket-msg-body";
      body.textContent = msg.content;
      item.appendChild(head);
      item.appendChild(body);
      container.appendChild(item);
    });
    $("lookupResult").hidden = false;
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (window.WishCaptcha) {
      WishCaptcha.init("ticket").catch(function () {});
    }

    $("tabCreateBtn").addEventListener("click", function () { switchTab("create"); });
    $("tabLookupBtn").addEventListener("click", function () { switchTab("lookup"); });

    $("ticketForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      showError("ticketError", "");
      $("ticketOk").hidden = true;
      var button = $("ticketSubmit");
      button.disabled = true;
      try {
        var captchaToken = "";
        if (window.WishCaptcha && WishCaptcha.isRequired("ticket")) {
          captchaToken = await WishCaptcha.requestToken("ticket");
        }
        var response = await fetch("./api/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: $("ticketName").value.trim(),
            email: $("ticketEmail").value.trim(),
            category: $("ticketCategory").value,
            subject: $("ticketSubject").value.trim(),
            content: $("ticketContent").value.trim(),
            captchaToken: captchaToken
          })
        });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) {
          throw new Error(data.error || "提交失败，请重试");
        }
        var ok = $("ticketOk");
        ok.textContent = "提交成功！你的工单号是 " + data.ticketNo + "，请记好它：管理员回复后会发邮件通知你，你也可以在「查询工单」里凭工单号和邮箱查看进度。";
        ok.hidden = false;
        $("ticketForm").reset();
      } catch (error) {
        showError("ticketError", error.message);
      } finally {
        button.disabled = false;
      }
    });

    $("lookupForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      showError("lookupError", "");
      var button = $("lookupSubmit");
      button.disabled = true;
      try {
        var params = new URLSearchParams({
          no: $("lookupNo").value.trim(),
          email: $("lookupEmail").value.trim()
        });
        var response = await fetch("./api/tickets?" + params.toString());
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) {
          throw new Error(data.error || "查询失败，请重试");
        }
        renderThread($("lookupThread"), data);
      } catch (error) {
        showError("lookupError", error.message);
        $("lookupResult").hidden = true;
      } finally {
        button.disabled = false;
      }
    });
  });
})();
