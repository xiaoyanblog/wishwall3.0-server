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
    return data.user;
  }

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
          loadWishes();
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
        loadWishes();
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
      if (user) { await loadWishes(); }
    } catch (error) {
      showError("加载失败，请刷新重试");
    }
  })();
})();
