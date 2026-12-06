(function () {
  "use strict";

  var TOKEN_KEY = "wishwall_user_token";
  var token = "";
  try {
    token = localStorage.getItem(TOKEN_KEY) || "";
  } catch (error) {
    token = "";
  }
  if (!token) {
    window.location.href = "./login.html";
    return;
  }
  var headers = { Authorization: "Bearer " + token, Accept: "application/json" };

  var STATUS_TEXT = { open: "待处理", replied: "已回复", closed: "已关闭" };
  var currentTicketId = null;

  function $(id) {
    return document.getElementById(id);
  }

  function showError(id, message) {
    var el = $(id);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  async function postJson(url, payload) {
    var response = await fetch(url, {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, headers),
      body: JSON.stringify(payload)
    });
    var data = await response.json().catch(function () { return {}; });
    if (response.status === 401) {
      window.location.href = "./login.html";
      throw new Error("请先登录");
    }
    if (!response.ok) {
      throw new Error(data.error || "请求失败");
    }
    return data;
  }

  async function loadMyTickets() {
    var response = await fetch("./api/tickets", { headers: headers });
    if (response.status === 401) {
      window.location.href = "./login.html";
      return;
    }
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      showError("ticketListError", data.error || "读取工单失败");
      return;
    }
    renderMyTickets(data.tickets || []);
  }

  function renderMyTickets(tickets) {
    var list = $("myTicketList");
    var empty = $("myTicketEmpty");
    list.innerHTML = "";
    empty.hidden = tickets.length > 0;
    tickets.forEach(function (ticket) {
      var item = document.createElement("article");
      item.className = "my-wish-item";
      item.style.cursor = "pointer";
      var meta = document.createElement("div");
      meta.className = "my-wish-meta";
      meta.textContent = ticket.ticketNo + " · " + ticket.category + " · " +
        (STATUS_TEXT[ticket.status] || ticket.status) + " · " +
        new Date(ticket.updatedAt).toLocaleString();
      var content = document.createElement("p");
      content.className = "my-wish-content";
      content.textContent = ticket.subject;
      item.appendChild(meta);
      item.appendChild(content);
      item.addEventListener("click", function () { openMyTicket(ticket.id); });
      list.appendChild(item);
    });
  }

  async function openMyTicket(ticketId) {
    try {
      var data = await postJson("./api/tickets", { action: "read", ticketId: ticketId });
      renderMyTicketDetail(data);
    } catch (error) {
      showError("ticketListError", error.message);
    }
  }

  function renderMyTicketDetail(data) {
    var ticket = data.ticket;
    currentTicketId = ticket.id;
    $("myTicketTitle").textContent = ticket.ticketNo + " · " + ticket.subject;
    $("myTicketMeta").textContent =
      "分类：" + ticket.category + " · 状态：" + (STATUS_TEXT[ticket.status] || ticket.status) +
      " · 提交于 " + new Date(ticket.createdAt).toLocaleString();
    var thread = $("myTicketThread");
    thread.innerHTML = "";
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
      thread.appendChild(item);
    });
    $("ticketFollowForm").hidden = ticket.status === "closed";
    $("myTicketDetail").hidden = false;
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (window.WishCaptcha) {
      WishCaptcha.init("ticket").catch(function () {});
    }
    loadMyTickets().catch(function (error) { console.error(error); });

    $("ticketForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      showError("ticketError", "");
      var okEl = $("ticketOk");
      okEl.hidden = true;
      var button = $("ticketSubmit");
      button.disabled = true;
      try {
        var captchaToken = "";
        if (window.WishCaptcha && WishCaptcha.isRequired("ticket")) {
          captchaToken = await WishCaptcha.requestToken("ticket");
        }
        var data = await postJson("./api/tickets", {
          category: $("ticketCategory").value,
          subject: $("ticketSubject").value.trim(),
          content: $("ticketContent").value.trim(),
          captchaToken: captchaToken
        });
        okEl.textContent = "提交成功，工单号 " + data.ticketNo + "。管理员回复后会发邮件通知你。";
        okEl.hidden = false;
        $("ticketForm").reset();
        await loadMyTickets();
      } catch (error) {
        showError("ticketError", error.message);
      } finally {
        button.disabled = false;
      }
    });

    $("ticketFollowForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!currentTicketId) { return; }
      showError("ticketFollowError", "");
      var input = $("ticketFollowContent");
      var button = $("ticketFollowSubmit");
      button.disabled = true;
      try {
        var data = await postJson("./api/tickets", {
          action: "reply",
          ticketId: currentTicketId,
          content: input.value.trim()
        });
        input.value = "";
        renderMyTicketDetail(data);
        await loadMyTickets();
      } catch (error) {
        showError("ticketFollowError", error.message);
      } finally {
        button.disabled = false;
      }
    });
  });
})();
