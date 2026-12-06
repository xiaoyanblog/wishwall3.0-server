(function () {
  var TOKEN_KEY = "wishwall_user_token";
  var NICK_KEY = "wishwall_user_nickname";
  function read(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  function remove(key) {
    try { window.localStorage.removeItem(key); } catch (error) { /* ignore */ }
  }
  var token = read(TOKEN_KEY);
  if (!token) {
    window.location.replace("./login.html");
    return;
  }
  var headers = { Authorization: "Bearer " + token, Accept: "application/json" };
  var listEl = document.getElementById("myWishList");
  var emptyEl = document.getElementById("myWishEmpty");
  var errorEl = document.getElementById("accountError");

  function showError(message) {
    errorEl.textContent = message || "";
    errorEl.hidden = !message;
  }

  function logout(localOnly) {
    remove(TOKEN_KEY);
    remove(NICK_KEY);
    if (!localOnly) {
      fetch("./api/auth/logout", { method: "POST", headers: headers }).catch(function () {});
    }
    window.location.replace("./index.html");
  }
  document.getElementById("logoutBtn").addEventListener("click", function () { logout(false); });

  function formatDate(text) {
    var date = new Date(text);
    if (Number.isNaN(date.getTime())) { return ""; }
    return date.getFullYear() + "/" + (date.getMonth() + 1) + "/" + date.getDate() + " " +
      String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  function typeLabel(type) {
    if (type === "wish") { return "心愿"; }
    if (type === "feedback") { return "反馈"; }
    return "Love";
  }

  async function loadMe() {
    var response = await fetch("./api/auth/me", { headers: headers });
    if (response.status === 401) { logout(true); return null; }
    var data = await response.json();
    document.getElementById("accountInfo").textContent =
      "账号：" + data.user.email + "（昵称：" + (data.user.nickname || "未设置") + "）";
    document.getElementById("profileNickname").value = data.user.nickname || "";
    document.getElementById("profileRecoveryEmail").value = data.user.recoveryEmail || "";
    var adminEntry = document.getElementById("adminEntryBtn");
    if (adminEntry) {
      adminEntry.hidden = data.user.role !== "admin";
    }
    return data.user;
  }

  async function postJson(url, method, payload) {
    var response = await fetch(url, {
      method: method,
      headers: Object.assign({ "Content-Type": "application/json" }, headers),
      body: JSON.stringify(payload)
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) { throw new Error(data.error || "请求失败"); }
    return data;
  }

  document.getElementById("profileForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    var errorEl2 = document.getElementById("profileError");
    var okEl = document.getElementById("profileOk");
    errorEl2.hidden = true;
    okEl.hidden = true;
    try {
      var data = await postJson("./api/auth/me", "PATCH", {
        nickname: document.getElementById("profileNickname").value.trim(),
        recoveryEmail: document.getElementById("profileRecoveryEmail").value.trim()
      });
      try { window.localStorage.setItem(NICK_KEY, data.user.nickname || ""); } catch (error) { /* ignore */ }
      okEl.textContent = "资料已保存";
      okEl.hidden = false;
      loadMe().catch((error) => console.error(error));
    } catch (error) {
      errorEl2.textContent = error.message;
      errorEl2.hidden = false;
    }
  });

  document.getElementById("passwordForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    var errorEl3 = document.getElementById("passwordError");
    var okEl3 = document.getElementById("passwordOk");
    errorEl3.hidden = true;
    okEl3.hidden = true;
    try {
      var data = await postJson("./api/auth/change-password", "POST", {
        currentPassword: document.getElementById("currentPassword").value,
        newPassword: document.getElementById("newPassword").value
      });
      okEl3.textContent = data.message || "密码已修改";
      okEl3.hidden = false;
      document.getElementById("currentPassword").value = "";
      document.getElementById("newPassword").value = "";
    } catch (error) {
      errorEl3.textContent = error.message;
      errorEl3.hidden = false;
    }
  });

  async function loadWishes() {
    var response = await fetch("./api/auth/my-wishes", { headers: headers });
    if (response.status === 401) { logout(true); return; }
    var data = await response.json();
    if (!response.ok) {
      showError(data.error || "读取留言失败");
      return;
    }
    render(data.wishes || []);
  }

  function render(wishes) {
    listEl.innerHTML = "";
    emptyEl.hidden = wishes.length > 0;
    wishes.forEach(function (wish) {
      var item = document.createElement("article");
      item.className = "my-wish-item";

      var meta = document.createElement("div");
      meta.className = "my-wish-meta";
      meta.textContent = typeLabel(wish.type) + " · " + formatDate(wish.createdAt) +
        (wish.approved ? "" : " · 已被管理员隐藏");
      item.appendChild(meta);

      var content = document.createElement("p");
      content.className = "my-wish-content";
      content.textContent = wish.content;
      item.appendChild(content);

      if (wish.doneImage) {
        var imgNote = document.createElement("p");
        imgNote.className = "my-wish-imgnote";
        imgNote.textContent = "照片：" + wish.doneImage;
        item.appendChild(imgNote);
      }

      var actions = document.createElement("div");
      actions.className = "my-wish-actions";

      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "auth-code-btn";
      editBtn.textContent = "编辑";
      editBtn.addEventListener("click", function () { startEdit(item, wish); });

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "auth-code-btn danger";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", async function () {
        if (!window.confirm("确定要删除这条留言吗？删了就恢复不了了。")) { return; }
        delBtn.disabled = true;
        try {
          var response = await fetch("./api/auth/my-wishes/" + wish.id, { method: "DELETE", headers: headers });
          var data = await response.json().catch(function () { return {}; });
          if (!response.ok) { throw new Error(data.error || "删除失败"); }
          loadWishes().catch((error) => console.error(error));
        } catch (error) {
          showError(error.message);
          delBtn.disabled = false;
        }
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      item.appendChild(actions);
      listEl.appendChild(item);
    });
  }

  function startEdit(item, wish) {
    if (item.querySelector(".my-wish-edit")) { return; }
    var editor = document.createElement("div");
    editor.className = "my-wish-edit";

    var textarea = document.createElement("textarea");
    textarea.maxLength = 200;
    textarea.value = wish.content;
    editor.appendChild(textarea);

    var imageInput = document.createElement("input");
    imageInput.type = "url";
    imageInput.placeholder = "图片 URL（可空，https 开头）";
    imageInput.value = wish.doneImage || "";
    editor.appendChild(imageInput);

    var row = document.createElement("div");
    row.className = "my-wish-actions";

    var saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "auth-code-btn";
    saveBtn.textContent = "保存";
    saveBtn.addEventListener("click", async function () {
      saveBtn.disabled = true;
      try {
        var response = await fetch("./api/auth/my-wishes/" + wish.id, {
          method: "PATCH",
          headers: Object.assign({}, headers, { "Content-Type": "application/json" }),
          body: JSON.stringify({ content: textarea.value, doneImage: imageInput.value.trim() })
        });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) { throw new Error(data.error || "保存失败"); }
        loadWishes().catch((error) => console.error(error));
      } catch (error) {
        showError(error.message);
        saveBtn.disabled = false;
      }
    });

    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "auth-code-btn";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", function () { editor.remove(); });

    row.appendChild(saveBtn);
    row.appendChild(cancelBtn);
    editor.appendChild(row);
    item.appendChild(editor);
    textarea.focus();
  }

  // ----- tickets (contact the admin) -----
  var TICKET_STATUS_TEXT = { open: "待处理", replied: "已回复", closed: "已关闭" };
  var currentTicketId = null;

  function ticketError(id, message) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  async function loadMyTickets() {
    var response = await fetch("./api/tickets", { headers: headers });
    if (!response.ok) { return; }
    var data = await response.json();
    renderMyTickets(data.tickets || []);
  }

  function renderMyTickets(tickets) {
    var list = document.getElementById("myTicketList");
    var empty = document.getElementById("myTicketEmpty");
    if (!list || !empty) { return; }
    list.innerHTML = "";
    empty.hidden = tickets.length > 0;
    tickets.forEach(function (ticket) {
      var item = document.createElement("article");
      item.className = "my-wish-item";
      item.style.cursor = "pointer";
      var meta = document.createElement("div");
      meta.className = "my-wish-meta";
      meta.textContent = ticket.ticketNo + " · " + ticket.category + " · " +
        (TICKET_STATUS_TEXT[ticket.status] || ticket.status) + " · " +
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
      var data = await postJson("./api/tickets", "POST", { action: "read", ticketId: ticketId });
      renderMyTicketDetail(data);
    } catch (error) {
      ticketError("ticketError", error.message);
    }
  }

  function renderMyTicketDetail(data) {
    var ticket = data.ticket;
    currentTicketId = ticket.id;
    document.getElementById("myTicketTitle").textContent = ticket.ticketNo + " · " + ticket.subject;
    document.getElementById("myTicketMeta").textContent =
      "分类：" + ticket.category + " · 状态：" + (TICKET_STATUS_TEXT[ticket.status] || ticket.status) +
      " · 提交于 " + new Date(ticket.createdAt).toLocaleString();
    var thread = document.getElementById("myTicketThread");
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
    document.getElementById("ticketFollowForm").hidden = ticket.status === "closed";
    document.getElementById("myTicketDetail").hidden = false;
  }

  document.getElementById("ticketForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    ticketError("ticketError", "");
    var okEl = document.getElementById("ticketOk");
    okEl.hidden = true;
    var button = document.getElementById("ticketSubmit");
    button.disabled = true;
    try {
      var captchaToken = "";
      if (window.WishCaptcha && WishCaptcha.isRequired("ticket")) {
        captchaToken = await WishCaptcha.requestToken("ticket");
      }
      var data = await postJson("./api/tickets", "POST", {
        category: document.getElementById("ticketCategory").value,
        subject: document.getElementById("ticketSubject").value.trim(),
        content: document.getElementById("ticketContent").value.trim(),
        captchaToken: captchaToken
      });
      okEl.textContent = "提交成功，工单号 " + data.ticketNo + "。管理员回复后会发邮件通知你。";
      okEl.hidden = false;
      document.getElementById("ticketForm").reset();
      await loadMyTickets();
    } catch (error) {
      ticketError("ticketError", error.message);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("ticketFollowForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    if (!currentTicketId) { return; }
    ticketError("ticketFollowError", "");
    var input = document.getElementById("ticketFollowContent");
    var button = document.getElementById("ticketFollowSubmit");
    button.disabled = true;
    try {
      var data = await postJson("./api/tickets", "POST", {
        action: "reply",
        ticketId: currentTicketId,
        content: input.value.trim()
      });
      input.value = "";
      renderMyTicketDetail(data);
      await loadMyTickets();
    } catch (error) {
      ticketError("ticketFollowError", error.message);
    } finally {
      button.disabled = false;
    }
  });

  (async function () {
    try {
      var user = await loadMe();
      if (user) {
        if (window.WishCaptcha) {
          WishCaptcha.init("ticket").catch(function () {});
        }
        await loadWishes();
        await loadMyTickets();
      }
    } catch (error) {
      showError("加载失败，请刷新重试");
    }
  })().catch(function (error) { console.error(error); });
})();
