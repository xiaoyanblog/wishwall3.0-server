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
  var meUser = null;
  var EDIT_COLORS = [
    ["green", "#c8e6c9"], ["yellow", "#fff9c4"], ["purple", "#e1bee7"],
    ["pink", "#ffcdd2"], ["blue", "#bbdefb"], ["orange", "#ffe0b2"],
    ["gold", "linear-gradient(135deg,#f9dc7a,#e0a92e)"], ["violet", "#b39ddb"], ["mint", "#80cbc4"]
  ];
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

  async function loadNotifications() {
    var response = await fetch("./api/notifications", { headers: headers });
    if (!response.ok) {
      return;
    }
    var data = await response.json();
    var list = document.getElementById("notifyList");
    var empty = document.getElementById("notifyEmpty");
    var badge = document.getElementById("notifyBadge");
    list.innerHTML = "";
    var items = data.items || [];
    empty.hidden = items.length > 0;
    badge.hidden = !data.unread;
    badge.textContent = data.unread || "";
    items.forEach(function (item) {
      var wrap = document.createElement("div");
      wrap.className = "notify-item" + (item.read ? "" : " unread");
      var title = document.createElement("strong");
      title.textContent = item.title;
      var body = document.createElement("p");
      body.className = "account-note";
      body.textContent = item.body;
      var time = document.createElement("time");
      time.textContent = new Date(item.createdAt).toLocaleString();
      wrap.appendChild(title);
      wrap.appendChild(body);
      wrap.appendChild(time);
      list.appendChild(wrap);
    });
  }

  async function loadMe() {
    var response = await fetch("./api/auth/me", { headers: headers });
    if (response.status === 401) { logout(true); return null; }
    var data = await response.json();
    document.getElementById("accountInfo").textContent =
      "账号：" + data.user.email + "（昵称：" + (data.user.nickname || "未设置") + "）";
    document.getElementById("profileNickname").value = data.user.nickname || "";
    document.getElementById("profileRecoveryEmail").value = data.user.recoveryEmail || "";
    var sbToggle = document.getElementById("safeBrowsingToggle");
    sbToggle.checked = Boolean(data.user.safeBrowsing);
    sbToggle.disabled = !data.user.isVip;
    document.getElementById("safeBrowsingNote").hidden = Boolean(data.user.isVip);
    var adminEntry = document.getElementById("adminEntryBtn");
    if (adminEntry) {
      adminEntry.hidden = data.user.role !== "admin";
    }
    var vipLine = document.getElementById("accountVipLine");
    vipLine.innerHTML = "";
    var vipBadge = document.createElement("span");
    if (data.user.isVip) {
      vipBadge.className = "vip-badge vip-badge-gold";
      vipBadge.textContent = "VIP 会员";
      vipLine.appendChild(vipBadge);
      var vipText = document.createElement("span");
      vipText.textContent = " · 到期 " + new Date(data.user.vipUntil).toLocaleDateString();
      vipLine.appendChild(vipText);
    } else {
      vipBadge.className = "vip-badge vip-badge-normal";
      vipBadge.textContent = "普通用户";
      vipLine.appendChild(vipBadge);
      var vipLink = document.createElement("a");
      vipLink.href = "./points.html";
      vipLink.textContent = " 签到攒积分开通 VIP →";
      vipLine.appendChild(vipLink);
    }
    vipLine.hidden = false;
    meUser = data.user;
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
      loadNotifications().catch((error) => console.error(error));
    } catch (error) {
      errorEl2.textContent = error.message;
      errorEl2.hidden = false;
    }
  });

  document.getElementById("notifyReadAllBtn").addEventListener("click", async function () {
    try {
      await postJson("./api/notifications", "POST", { action: "read-all" });
      loadNotifications().catch((error) => console.error(error));
    } catch (error) {
      console.error(error);
    }
  });

  document.getElementById("safeBrowsingToggle").addEventListener("change", async function (event) {
    var toggle = event.target;
    var okEl = document.getElementById("safeBrowsingOk");
    var errorEl = document.getElementById("safeBrowsingError");
    okEl.hidden = true;
    errorEl.hidden = true;
    toggle.disabled = true;
    try {
      await postJson("./api/auth/me", "PATCH", { safeBrowsing: toggle.checked });
      okEl.textContent = toggle.checked ? "安全浏览已开启" : "安全浏览已关闭";
      okEl.hidden = false;
    } catch (error) {
      toggle.checked = !toggle.checked;
      errorEl.textContent = error.message || "保存失败";
      errorEl.hidden = false;
    } finally {
      toggle.disabled = false;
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
      if (wish.pinned) {
        var pinBadge = document.createElement("span");
        pinBadge.className = "pin-badge";
        pinBadge.title = "已置顶 · 到期 " + formatDate(wish.pinnedUntil);
        pinBadge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 3.5h5.6c.3 2.9 1 4.9 2.2 6.3.2.3.1.7-.2.9-.2.1-.3.3-.3.5v.7H13v5.4l1.6 1.6c.3.3.3.8 0 1.1-.3.3-.8.3-1.1 0L12 18.9l-1.5 1.5c-.3.3-.8.3-1.1 0-.3-.3-.3-.8 0-1.1L11 17.7v-5.4H7.5v-.7c0-.2-.1-.4-.3-.5-.3-.2-.4-.6-.2-.9C8.2 8.4 8.9 6.4 9.2 3.5z"/></svg>';
        pinBadge.appendChild(document.createTextNode("置顶到期 " + formatDate(wish.pinnedUntil).split(" ")[0]));
        meta.appendChild(pinBadge);
      }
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
      if (meUser && meUser.isVip) {
        var pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = "auth-code-btn";
        pinBtn.textContent = wish.pinned ? "续费置顶" : "置顶";
        var pinChooser = null;
        pinBtn.addEventListener("click", function () {
          if (pinChooser) { pinChooser.remove(); pinChooser = null; return; }
          pinChooser = document.createElement("div");
          pinChooser.className = "my-wish-actions pin-chooser";
          var pinHint = document.createElement("span");
          pinHint.className = "edit-color-label";
          pinHint.textContent = "用积分置顶（当前 " + (meUser.points || 0) + " 积分）：";
          pinChooser.appendChild(pinHint);
          [[1, 10], [7, 50], [30, 150]].forEach(function (pair) {
            var opt = document.createElement("button");
            opt.type = "button";
            opt.className = "auth-code-btn";
            opt.textContent = pair[0] + " 天 · " + pair[1] + " 积分";
            opt.disabled = (meUser.points || 0) < pair[1];
            opt.addEventListener("click", async function () {
              opt.disabled = true;
              try {
                var response = await fetch("./api/auth/my-wishes/" + wish.id, {
                  method: "PATCH",
                  headers: Object.assign({}, headers, { "Content-Type": "application/json" }),
                  body: JSON.stringify({ pinDays: pair[0] })
                });
                var data = await response.json().catch(function () { return {}; });
                if (!response.ok) { throw new Error(data.error || "置顶失败"); }
                await loadMe();
                loadWishes().catch((error) => console.error(error));
              } catch (error) {
                showError(error.message);
                opt.disabled = false;
              }
            });
            pinChooser.appendChild(opt);
          });
          item.appendChild(pinChooser);
        });
        actions.appendChild(pinBtn);
        if (wish.pinned) {
          var unpinBtn = document.createElement("button");
          unpinBtn.type = "button";
          unpinBtn.className = "auth-code-btn";
          unpinBtn.textContent = "取消置顶";
          unpinBtn.addEventListener("click", async function () {
            if (!window.confirm("确定要取消这条留言的置顶吗？已付的积分不退。")) { return; }
            unpinBtn.disabled = true;
            try {
              var response = await fetch("./api/auth/my-wishes/" + wish.id, {
                method: "PATCH",
                headers: Object.assign({}, headers, { "Content-Type": "application/json" }),
                body: JSON.stringify({ pinned: false })
              });
              var data = await response.json().catch(function () { return {}; });
              if (!response.ok) { throw new Error(data.error || "操作失败"); }
              loadWishes().catch((error) => console.error(error));
            } catch (error) {
              showError(error.message);
              unpinBtn.disabled = false;
            }
          });
          actions.appendChild(unpinBtn);
        }
      }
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

    var chosenColor = wish.color || "green";
    if (meUser && meUser.isVip) {
      var colorRow = document.createElement("div");
      colorRow.className = "edit-color-row";
      var colorLabel = document.createElement("span");
      colorLabel.className = "edit-color-label";
      colorLabel.textContent = "颜色（VIP）：";
      colorRow.appendChild(colorLabel);
      EDIT_COLORS.forEach(function (pair) {
        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "edit-color-dot" + (pair[0] === chosenColor ? " active" : "");
        dot.style.background = pair[1];
        dot.setAttribute("aria-label", pair[0]);
        dot.addEventListener("click", function () {
          chosenColor = pair[0];
          colorRow.querySelectorAll(".edit-color-dot").forEach(function (el) { el.classList.remove("active"); });
          dot.classList.add("active");
        });
        colorRow.appendChild(dot);
      });
      editor.appendChild(colorRow);
    }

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
          body: JSON.stringify(Object.assign(
            { content: textarea.value, doneImage: imageInput.value.trim() },
            meUser && meUser.isVip ? { color: chosenColor } : {}
          ))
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

  (async function () {
    try {
      var user = await loadMe();
      if (user) {
        await loadWishes();
        loadNotifications().catch((error) => console.error(error));
      }
    } catch (error) {
      showError("加载失败，请刷新重试");
    }
  })().catch(function (error) { console.error(error); });
})();
