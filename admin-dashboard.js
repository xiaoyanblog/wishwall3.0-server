(function () {
  "use strict";

  const apiUrl = "/api/admin-wishes";
  const securityApiUrl = "/api/security-settings";
  const notificationApiUrl = "/api/notification-settings";
  const editLogsApiUrl = "/api/edit-logs";
  const adminLogsApiUrl = "/api/admin-logs";
  const usersApiUrl = "/api/users";
  const ticketsApiUrl = "/api/tickets";
  const codesApiUrl = "/api/redeem-codes";
  const loginUrl = "./admin.html";
  const tokenKey = "wishWallAdminToken";
  const typeLabels = {
    love: "Love",
    wish: "心愿",
    feedback: "反馈"
  };
  const statusLabels = {
    "": "无",
    doing: "进行中",
    done: "已达成"
  };
  const panelText = {
    wishesPanel: {
      title: "留言管理",
      desc: "审核留言、隐藏不合适内容、更新心愿状态，把这面墙照顾得干净又有生命力。"
    },
    wishDetailPanel: {
      title: "留言详情",
      desc: "编辑这条留言的全部内容：正文、分类、状态、达成备注和 AI 回复。"
    },
    securityPanel: {
      title: "安全管理",
      desc: "配置 IP 记录、每日留言限制和验证码，让公开墙面更稳、更少被刷屏。"
    },
    notificationPanel: {
      title: "通知管理",
      desc: "配置新留言邮件通知，查看每次通知是否已经送达。"
    },
    dataPanel: {
      title: "数据迁移",
      desc: "导出一份 JSON 备份，换服务器时在新后台导入即可搬走全部数据。"
    },
    editLogPanel: {
      title: "修改记录",
      desc: "查看注册游客在个人中心修改或删除自己留言的历史，改前改后都有留痕。"
    },
    adminLogPanel: {
      title: "后台日志",
      desc: "查看后台的重要操作记录：登录、改设置、管留言和用户、导入导出。"
    },
    usersPanel: {
      title: "用户管理",
      desc: "查看注册游客账号，可以封禁或删除用户；删除用户会一并删除他名下的留言。"
    },
    redeemCodesPanel: {
      title: "兑换码",
      desc: "生成和管理 VIP 兑换码，访客在积分中心输入即可兑换 VIP。"
    },
    ticketsPanel: {
      title: "工单管理",
      desc: "处理访客通过「联系我们」提交的工单：删帖、注销、隐私问题等，回复会同时发邮件通知对方。"
    },
    ticketDetailPanel: {
      title: "工单详情",
      desc: "查看工单的完整对话并回复处理。"
    },
    userDetailPanel: {
      title: "用户详情",
      desc: "这个用户的账号信息、全部留言和可执行的操作。"
    }
  };

  let wishes = [];
  let notificationLogs = [];

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    if (!getToken()) {
      redirectToLogin();
      return;
    }

    bindMenu();
    bindToolbar();
    bindSecurityForm();
    bindNotificationForm();
    bindDataPanel();
    bindUserDetail();
    on("reloadEditLogsBtn", "click", async () => {
      const count = await loadEditLogs();
      if (count !== null) {
        toast(`修改记录已刷新（共 ${count} 条）`);
      }
    });
    on("downloadEditLogsBtn", "click", () => downloadLogCsv(editLogsApiUrl, "wishwall-edit-logs"));
    on("downloadAdminLogsBtn", "click", () => downloadLogCsv(adminLogsApiUrl, "wishwall-admin-logs"));
    on("reloadAdminLogsBtn", "click", async () => {
      const count = await loadAdminLogs();
      if (count !== null) {
        toast(`后台日志已刷新（共 ${count} 条）`);
      }
    });
    on("reloadUsersBtn", "click", async () => {
      await loadUsers();
      toast("用户列表已刷新");
    });
    on("reloadTicketsBtn", "click", async () => {
      await loadTickets();
      toast("工单列表已刷新");
    });
    on("reloadCodesBtn", "click", async () => {
      await loadRedeemCodes();
      toast("兑换码列表已刷新");
    });
    on("generateCodesBtn", "click", async () => {
      const days = Number(document.getElementById("codeDays").value);
      const count = Number(document.getElementById("codeCount").value);
      const note = document.getElementById("codeNote").value.trim();
      if (!Number.isInteger(days) || days < 1 || !Number.isInteger(count) || count < 1) {
        toast("请填写正确的天数和数量");
        return;
      }
      try {
        const data = await requestJson(codesApiUrl, {
          method: "POST",
          body: JSON.stringify({ days, count, note })
        });
        document.getElementById("codesGeneratedNote").textContent = `刚生成 ${data.codes.length} 个：${data.codes.join("、")}`;
        toast(`已生成 ${data.codes.length} 个兑换码`);
        loadRedeemCodes().catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "生成失败");
      }
    });
    on("ticketStatusFilter", "change", () => {
      loadTickets().catch((error) => console.error(error));
    });
    on("backToTicketsBtn", "click", () => {
      selectedTicket = null;
      showPanel("ticketsPanel");
    });
    on("ticketReplyForm", "submit", async (event) => {
      event.preventDefault();
      await replyTicket();
    });
    on("ticketReopenBtn", "click", () => setTicketStatus("open"));
    on("ticketCloseBtn", "click", () => setTicketStatus("closed"));
    on("ticketDeleteBtn", "click", deleteTicket);
    loadWishes().catch((error) => console.error(error));
    loadSecuritySettings().catch((error) => console.error(error));
    loadNotificationSettings().catch((error) => console.error(error));
    loadEditLogs().catch((error) => console.error(error));
    loadUsers().catch((error) => console.error(error));
  }

  function bindMenu() {
    document.querySelectorAll(".sidebar-menu-btn").forEach((button) => {
      button.addEventListener("click", () => {
        showPanel(button.dataset.panel);
      });
    });
  }

  function bindToolbar() {
    on("refreshBtn", "click", loadWishes);
    on("backToWishesBtn", "click", backToWishList);
    on("logoutBtn", "click", () => {
      sessionStorage.removeItem(tokenKey);
      redirectToLogin();
    });
    on("searchInput", "input", renderWishes);
    on("statusFilter", "change", renderWishes);
  }

  function updateProviderFields() {
    const provider = document.getElementById("captchaProvider");
    const hcaptchaBox = document.getElementById("hcaptchaFields");
    const recaptchaBox = document.getElementById("recaptchaFields");
    if (!provider) {
      return;
    }
    if (hcaptchaBox) {
      hcaptchaBox.hidden = provider.value !== "hcaptcha";
    }
    if (recaptchaBox) {
      recaptchaBox.hidden = provider.value !== "recaptcha";
    }
    const altchaBox = document.getElementById("altchaFields");
    if (altchaBox) {
      altchaBox.hidden = provider.value !== "altcha";
    }
    updateRecaptchaVersionFields();
  }

  function updateRecaptchaVersionFields() {
    const version = document.getElementById("recaptchaVersion");
    const v2Box = document.getElementById("recaptchaV2Fields");
    const v3Box = document.getElementById("recaptchaV3Fields");
    if (!version) {
      return;
    }
    if (v2Box) {
      v2Box.hidden = version.value !== "v2";
    }
    if (v3Box) {
      v3Box.hidden = version.value !== "v3";
    }
  }

  function bindSecurityForm() {
    const form = document.getElementById("securityForm");
    if (!form) {
      return;
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      await saveSecuritySettings();
    });
    on("reloadSecurityBtn", "click", loadSecuritySettings);
    on("captchaProvider", "change", updateProviderFields);
    on("recaptchaVersion", "change", updateRecaptchaVersionFields);
  }

  function bindNotificationForm() {
    const form = document.getElementById("notificationForm");
    if (!form) {
      return;
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      await saveNotificationSettings();
    });
    on("reloadNotificationBtn", "click", loadNotificationSettings);
    on("testNotificationBtn", "click", sendTestNotification);
    on("notificationProvider", "change", updateProviderCards);
  }

  function on(id, eventName, handler) {
    const element = document.getElementById(id);
    if (element) {
      element.addEventListener(eventName, handler);
    }
  }

  function showPanel(panelId) {
    const text = panelText[panelId] || panelText.wishesPanel;

    document.querySelectorAll(".sidebar-menu-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.panel === panelId);
    });
    document.querySelectorAll(".admin-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === panelId);
    });

    document.getElementById("panelTitle").textContent = text.title;
    document.getElementById("panelDesc").textContent = text.desc;

    if (panelId === "editLogPanel") {
      loadEditLogs().catch((error) => console.error(error));
    }
    if (panelId === "adminLogPanel") {
      loadAdminLogs().catch((error) => console.error(error));
    }
    if (panelId === "usersPanel") {
      loadUsers().catch((error) => console.error(error));
    }
    if (panelId === "ticketsPanel") {
      loadTickets().catch((error) => console.error(error));
    }
    if (panelId === "redeemCodesPanel") {
      loadRedeemCodes().catch((error) => console.error(error));
    }
  }

  async function loadRedeemCodes() {
    const data = await requestJson(codesApiUrl);
    const list = document.getElementById("codeList");
    const empty = document.getElementById("codeEmptyState");
    const codes = data.codes || [];
    list.innerHTML = "";
    empty.hidden = codes.length > 0;
    codes.forEach((entry) => {
      const row = document.createElement("article");
      row.className = "notification-item";
      const info = document.createElement("div");
      if (!entry.usedBy) {
        const badge = document.createElement("span");
        badge.className = "notification-status sent";
        badge.textContent = "未使用";
        info.appendChild(badge);
      }
      const codeEl = document.createElement("strong");
      codeEl.textContent = entry.code;
      const meta = document.createElement("p");
      const parts = [`${entry.vipDays} 天 VIP`, `生成于 ${formatDate(entry.createdAt)}`];
      if (entry.note) {
        parts.push(entry.note);
      }
      if (entry.usedBy) {
        parts.push(`已被 ${entry.usedEmail || entry.usedBy} 于 ${formatDate(entry.usedAt)} 使用`);
      }
      meta.textContent = parts.join(" · ");
      info.appendChild(codeEl);
      info.appendChild(meta);
      row.appendChild(info);
      if (!entry.usedBy) {
        const actions = document.createElement("div");
        actions.className = "notification-meta pill-actions";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "quiet-btn danger-btn";
        delBtn.textContent = "删除";
        delBtn.addEventListener("click", async () => {
          if (!window.confirm(`确定要删除兑换码 ${entry.code} 吗？`)) {
            return;
          }
          try {
            await requestJson(`${codesApiUrl}?id=${entry.id}`, { method: "DELETE" });
            toast("兑换码已删除");
            loadRedeemCodes().catch((error) => console.error(error));
          } catch (error) {
            toast(error.message || "删除失败");
          }
        });
        actions.appendChild(delBtn);
        row.appendChild(actions);
      }
      list.appendChild(row);
    });
  }

  async function loadWishes() {
    try {
      const data = await requestJson(apiUrl);
      wishes = data.wishes || [];
      renderStats();
      renderWishes();
      toast("后台数据已刷新");
    } catch (error) {
      console.error(error);

      if (error.status === 401) {
        sessionStorage.removeItem(tokenKey);
        redirectToLogin();
        return;
      }

      toast(error.message || "读取后台数据失败");
    }
  }

  function renderStats() {
    const total = wishes.length;
    const approved = wishes.filter((wish) => wish.approved).length;
    const done = wishes.filter((wish) => wish.status === "done").length;

    setText("statTotal", total);
    setText("statApproved", approved);
    setText("statHidden", total - approved);
    setText("statDone", done);
  }

  let selectedWish = null;

  function renderWishes() {
    const list = document.getElementById("wishList");
    const empty = document.getElementById("emptyState");
    const filtered = getFilteredWishes();

    list.innerHTML = "";
    filtered.forEach((wish) => {
      const row = document.createElement("article");
      row.className = "notification-item user-row wish-row";
      row.title = "点击查看留言详情";

      const info = document.createElement("div");
      info.className = "wish-row-main";
      const pills = document.createElement("div");
      pills.className = "wish-row-pills";
      const typePill = document.createElement("span");
      typePill.className = "type-pill";
      typePill.textContent = `${typeLabels[wish.type] || wish.type} / ${statusLabels[wish.status] || "无"}`;
      const visPill = document.createElement("span");
      visPill.className = `notification-status ${wish.approved ? "sent" : "failed"}`;
      visPill.textContent = wish.approved ? "公开显示" : "已隐藏";
      const time = document.createElement("time");
      time.textContent = formatDate(wish.createdAt);
      pills.appendChild(typePill);
      pills.appendChild(visPill);
      pills.appendChild(time);
      const content = document.createElement("strong");
      content.className = "wish-row-content";
      content.textContent = wish.content || "";
      const meta = document.createElement("p");
      const metaParts = [wish.nickname || "匿名"];
      metaParts.push(wish.userId ? `登录用户 ${wish.userEmail || ""}` : "游客留言");
      if (wish.doneImage) {
        metaParts.push("带照片");
      }
      if (wish.status === "done") {
        metaParts.push("已达成");
      }
      meta.textContent = metaParts.join(" · ");
      info.appendChild(pills);
      info.appendChild(content);
      info.appendChild(meta);
      row.appendChild(info);

      const hint = document.createElement("div");
      hint.className = "notification-meta";
      hint.innerHTML = "<span>查看详情 →</span>";
      row.appendChild(hint);

      row.addEventListener("click", () => openWishDetail(wish));
      list.appendChild(row);
    });

    empty.hidden = filtered.length > 0;
  }

  function openWishDetail(wish) {
    selectedWish = wish;
    renderWishDetail();
    document.querySelectorAll(".sidebar-menu-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.panel === "wishesPanel");
    });
    document.querySelectorAll(".admin-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === "wishDetailPanel");
    });
    const text = panelText.wishDetailPanel;
    document.getElementById("panelTitle").textContent = text.title;
    document.getElementById("panelDesc").textContent = text.desc;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function backToWishList() {
    selectedWish = null;
    showPanel("wishesPanel");
  }

  function renderWishDetail() {
    if (!selectedWish) {
      return;
    }
    const wish = selectedWish;
    document.getElementById("wishDetailTitle").textContent =
      `留言详情 · ${(wish.content || "").slice(0, 20)}`;

    const fields = [
      ["留言 ID", wish.id],
      ["昵称", wish.nickname || "匿名"],
      ["发布来源", wish.userId ? `登录用户：${wish.userEmail || ""}${wish.userNickname ? `（${wish.userNickname}）` : ""}` : "游客（未登录）"],
      ["分类", typeLabels[wish.type] || wish.type],
      ["状态", statusLabels[wish.status] || "无"],
      ["是否公开", wish.approved ? "公开显示" : "已隐藏"],
      ["发布时间", formatDate(wish.createdAt)],
      ["IP", wish.ipRecorded && wish.ipAddress ? wish.ipAddress : "未记录"]
    ];
    const grid = document.getElementById("wishDetailInfo");
    grid.innerHTML = "";
    fields.forEach(([label, value]) => {
      const item = document.createElement("div");
      item.className = "info-item";
      const dt = document.createElement("span");
      dt.className = "info-label";
      dt.textContent = label;
      const dd = document.createElement("strong");
      dd.textContent = value;
      item.appendChild(dt);
      item.appendChild(dd);
      grid.appendChild(item);
    });

    const userAction = document.getElementById("wishDetailUserAction");
    if (userAction) {
      userAction.hidden = !wish.userId;
      const viewBtn = document.getElementById("viewWishUserBtn");
      if (viewBtn && wish.userId) {
        viewBtn.textContent = `查看发布账号：${wish.userEmail || ""}`;
        viewBtn.onclick = () => openUserDetail(wish.userId);
      }
    }

    const container = document.getElementById("wishDetailCard");
    const template = document.getElementById("wishAdminTemplate");
    container.innerHTML = "";
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.id = wish.id;
    fillCard(card, wish);
    const detailBtn = card.querySelector(".detail-btn");
    if (detailBtn) {
      detailBtn.style.display = "none";
    }
    container.appendChild(card);
  }

  function fillCard(card, wish) {
    card.querySelector(".type-pill").textContent = `${typeLabels[wish.type] || wish.type} / ${statusLabels[wish.status] || "无"}${wish.pinned ? ` · 已置顶（${String(wish.pinnedUntil || "").startsWith("9999") ? "无限期" : `到期 ${formatDate(wish.pinnedUntil).split(" ")[0]}`}）` : ""}`;

    const visibility = card.querySelector(".visibility-pill");
    visibility.textContent = wish.approved ? "公开显示" : "已隐藏";
    visibility.classList.toggle("hidden", !wish.approved);

    card.querySelector("time").textContent = formatDate(wish.createdAt);
    card.querySelector(".content-input").value = wish.content || "";
    card.querySelector(".nickname-input").value = wish.nickname || "匿名";
    card.querySelector(".type-input").value = wish.type || "love";
    card.querySelector(".color-input").value = wish.color || "green";
    card.querySelector(".status-input").value = wish.status || "";
    card.querySelector(".done-note-input").value = wish.doneNote || "";
    card.querySelector(".done-image-input").value = wish.doneImage || "";
    card.querySelector(".ai-reply-input").value = wish.aiReply || "";

    const toggleButton = card.querySelector(".toggle-approve-btn");
    toggleButton.textContent = wish.approved ? "隐藏" : "公开";
    toggleButton.classList.toggle("hide", wish.approved);
    toggleButton.addEventListener("click", () => updateWish(wish.id, { approved: !wish.approved }));

    const pinButton = card.querySelector(".pin-btn");
    pinButton.textContent = wish.pinned ? "取消置顶" : "置顶";
    const pinDaysSelect = card.querySelector(".pin-days");
    if (pinDaysSelect) {
      pinDaysSelect.style.display = wish.pinned ? "none" : "";
    }
    pinButton.addEventListener("click", () => {
      if (wish.pinned) {
        updateWish(wish.id, { pinned: false });
        return;
      }
      const choice = pinDaysSelect ? pinDaysSelect.value : "7";
      if (choice === "forever") {
        updateWish(wish.id, { pinned: true, pinForever: true });
      } else {
        updateWish(wish.id, { pinned: true, pinDays: Number(choice) || 7 });
      }
    });

    card.querySelector(".save-btn").addEventListener("click", () => saveCard(card, wish.id));
    card.querySelector(".detail-btn").addEventListener("click", () => showWishDetail(wish));
    card.querySelector(".delete-btn").addEventListener("click", () => deleteWish(wish.id));
  }

  async function saveCard(card, id) {
    const payload = {
      id,
      content: card.querySelector(".content-input").value,
      nickname: card.querySelector(".nickname-input").value,
      type: card.querySelector(".type-input").value,
      color: card.querySelector(".color-input").value,
      status: card.querySelector(".status-input").value,
      doneNote: card.querySelector(".done-note-input").value,
      doneImage: card.querySelector(".done-image-input").value,
      aiReply: card.querySelector(".ai-reply-input").value
    };

    await updateWish(id, payload);
  }

  async function updateWish(id, payload) {
    try {
      const data = await requestJson(apiUrl, {
        method: "PATCH",
        body: JSON.stringify({ id, ...payload })
      });
      replaceWish(data.wish);
      renderStats();
      renderWishes();
      if (selectedWish && selectedWish.id === id) {
        selectedWish = wishes.find((item) => item.id === id) || selectedWish;
        renderWishDetail();
      }
      toast("已保存");
    } catch (error) {
      console.error(error);
      toast(error.message || "保存失败");
    }
  }

  async function deleteWish(id) {
    const wish = wishes.find((item) => item.id === id);
    const preview = wish ? `“${wish.content.slice(0, 18)}”` : "这条留言";

    if (!window.confirm(`确定删除 ${preview} 吗？这个操作不可恢复。`)) {
      return;
    }

    try {
      await requestJson(`${apiUrl}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      wishes = wishes.filter((item) => item.id !== id);
      renderStats();
      renderWishes();
      if (selectedWish && selectedWish.id === id) {
        backToWishList();
      }
      toast("已删除");
    } catch (error) {
      console.error(error);
      toast(error.message || "删除失败");
    }
  }

  function showWishDetail(wish) {
    const lines = [
      `留言 ID：${wish.id}`,
      `昵称：${wish.nickname || "匿名"}`,
      `分类：${typeLabels[wish.type] || wish.type}`,
      `状态：${statusLabels[wish.status] || "无"}`,
      `发布时间：${formatDate(wish.createdAt)}`,
      `IP：${wish.ipRecorded && wish.ipAddress ? wish.ipAddress : "未记录"}`
    ];

    window.alert(lines.join("\n"));
  }

  async function loadSecuritySettings() {
    try {
      const data = await requestJson(securityApiUrl);
      fillSecurityForm(data.settings || {});
    } catch (error) {
      console.error(error);
      toast(error.message || "读取安全设置失败");
    }
  }

  async function saveSecuritySettings() {
    const button = document.getElementById("saveSecurityBtn");
    const payload = {
      recordIp: document.getElementById("recordIp").checked,
      requireLoginToPost: document.getElementById("requireLoginToPost").checked,
      introDisplay: document.getElementById("introDisplay").value,
      dailyLimitEnabled: document.getElementById("dailyLimitEnabled").checked,
      dailyLimitCount: document.getElementById("dailyLimitCount").value,
      captchaEnabled: document.getElementById("captchaEnabled").checked,
      adminCaptchaEnabled: document.getElementById("adminCaptchaEnabled").checked,
      captchaProvider: document.getElementById("captchaProvider").value,
      recaptchaVersion: document.getElementById("recaptchaVersion").value,
      recaptchaChina: document.getElementById("recaptchaChina").checked,
      recaptchaThreshold: document.getElementById("recaptchaThreshold").value,
      captchaProfiles: {
        hcaptcha: {
          siteKey: document.getElementById("hcaptchaSiteKey").value,
          secret: document.getElementById("hcaptchaSecret").value,
          verifyUrl: document.getElementById("hcaptchaVerifyUrl").value
        },
        recaptchaV2: {
          siteKey: document.getElementById("recaptchaV2SiteKey").value,
          secret: document.getElementById("recaptchaV2Secret").value,
          verifyUrl: document.getElementById("recaptchaV2VerifyUrl").value
        },
        recaptchaV3: {
          siteKey: document.getElementById("recaptchaV3SiteKey").value,
          secret: document.getElementById("recaptchaV3Secret").value,
          verifyUrl: document.getElementById("recaptchaV3VerifyUrl").value
        }
      },
      altchaSecret: document.getElementById("altchaSecret").value,
      altchaCodeEnabled: document.getElementById("altchaCodeEnabled").checked,
      captchaActions: {
        postAnon: document.getElementById("capActPostAnon").checked,
        postUser: document.getElementById("capActPostUser").checked,
        login: document.getElementById("capActLogin").checked,
        register: document.getElementById("capActRegister").checked,
        forgot: document.getElementById("capActForgot").checked,
        sendCode: document.getElementById("capActSendCode").checked,
        ticket: document.getElementById("capActTicket").checked
      },
      captchaHelp: document.getElementById("captchaHelp").value
    };

    button.disabled = true;
    button.textContent = "保存中...";

    try {
      const data = await requestJson(securityApiUrl, {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      fillSecurityForm(data.settings || {});
      toast("安全设置已保存");
    } catch (error) {
      console.error(error);
      toast(error.message || "保存安全设置失败");
    } finally {
      button.disabled = false;
      button.textContent = "保存安全设置";
    }
  }

  function fillSecurityForm(settings) {
    setChecked("recordIp", settings.recordIp);
    setChecked("requireLoginToPost", settings.requireLoginToPost);
    document.getElementById("introDisplay").value = settings.introDisplay || "popup";
    setChecked("dailyLimitEnabled", settings.dailyLimitEnabled);
    setValue("dailyLimitCount", settings.dailyLimitCount || 5);
    setChecked("captchaEnabled", settings.captchaEnabled);
    setChecked("adminCaptchaEnabled", settings.adminCaptchaEnabled);
    setValue("captchaProvider", settings.captchaProvider || "hcaptcha");
    setValue("recaptchaVersion", settings.recaptchaVersion || "v2");
    setChecked("recaptchaChina", settings.recaptchaChina);
    setValue("recaptchaThreshold", settings.recaptchaThreshold ?? 0.5);
    updateProviderFields();
    const profiles = settings.captchaProfiles || {};
    const legacyProfile = {
      siteKey: settings.captchaSiteKey || "",
      secret: settings.captchaSecret || "",
      verifyUrl: settings.captchaVerifyUrl || ""
    };
    const hcaptchaProfile = profiles.hcaptcha && (profiles.hcaptcha.siteKey || profiles.hcaptcha.secret)
      ? profiles.hcaptcha
      : (settings.captchaProvider === "hcaptcha" ? legacyProfile : (profiles.hcaptcha || {}));
    const hasKeys = (p) => Boolean(p && (p.siteKey || p.secret));
    const v2Profile = hasKeys(profiles.recaptchaV2)
      ? profiles.recaptchaV2
      : (settings.recaptchaVersion !== "v3" && hasKeys(profiles.recaptcha) ? profiles.recaptcha : (profiles.recaptchaV2 || {}));
    const v3Profile = hasKeys(profiles.recaptchaV3)
      ? profiles.recaptchaV3
      : (settings.recaptchaVersion === "v3" && hasKeys(profiles.recaptcha) ? profiles.recaptcha : (profiles.recaptchaV3 || {}));
    setValue("hcaptchaSiteKey", hcaptchaProfile.siteKey || "");
    setValue("hcaptchaSecret", hcaptchaProfile.secret || "");
    setValue("hcaptchaVerifyUrl", hcaptchaProfile.verifyUrl || "");
    setValue("recaptchaV2SiteKey", v2Profile.siteKey || "");
    setValue("recaptchaV2Secret", v2Profile.secret || "");
    setValue("recaptchaV2VerifyUrl", v2Profile.verifyUrl || "");
    setValue("recaptchaV3SiteKey", v3Profile.siteKey || "");
    setValue("recaptchaV3Secret", v3Profile.secret || "");
    setValue("recaptchaV3VerifyUrl", v3Profile.verifyUrl || "");
    updateRecaptchaVersionFields();
    setValue("altchaSecret", settings.altchaSecret || "");
    setChecked("altchaCodeEnabled", settings.altchaCodeEnabled !== false);
    var acts = settings.captchaActions || {};
    setChecked("capActPostAnon", acts.postAnon !== false);
    setChecked("capActPostUser", acts.postUser !== false);
    setChecked("capActLogin", Boolean(acts.login));
    setChecked("capActRegister", Boolean(acts.register));
    setChecked("capActForgot", Boolean(acts.forgot));
    setChecked("capActSendCode", Boolean(acts.sendCode));
    setChecked("capActTicket", acts.ticket !== false);
    setValue("captchaHelp", settings.captchaHelp || "");
  }

  async function loadNotificationSettings() {
    try {
      const data = await requestJson(notificationApiUrl);
      fillNotificationForm(data.settings || {});
      notificationLogs = data.logs || [];
      renderNotificationLogs();
    } catch (error) {
      console.error(error);
      toast(error.message || "读取通知设置失败");
    }
  }

  async function saveNotificationSettings() {
    const button = document.getElementById("saveNotificationBtn");
    const payload = getNotificationPayload();

    button.disabled = true;
    button.textContent = "保存中...";

    try {
      const data = await requestJson(notificationApiUrl, {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      fillNotificationForm(data.settings || {});
      toast("通知设置已保存");
    } catch (error) {
      console.error(error);
      toast(error.message || "保存通知设置失败");
    } finally {
      button.disabled = false;
      button.textContent = "保存通知设置";
    }
  }

  async function sendTestNotification() {
    const button = document.getElementById("testNotificationBtn");

    button.disabled = true;
    button.textContent = "发送中...";

    try {
      await saveNotificationSettings();
      await requestJson(notificationApiUrl, {
        method: "POST",
        body: JSON.stringify({ action: "test" })
      });
      await loadNotificationSettings();
      toast("测试邮件已发送");
    } catch (error) {
      console.error(error);
      await loadNotificationSettings();
      toast(error.message || "测试邮件发送失败");
    } finally {
      button.disabled = false;
      button.textContent = "发送测试邮件";
    }
  }

  function getNotificationPayload() {
    return {
      enabled: document.getElementById("notificationEnabled").checked,
      provider: document.getElementById("notificationProvider").value,
      recipientEmail: document.getElementById("notificationRecipientEmail").value,
      senderEmail: document.getElementById("notificationSenderEmail").value,
      senderName: document.getElementById("notificationSenderName").value,
      subjectPrefix: document.getElementById("notificationSubjectPrefix").value,
      brevoApiKey: document.getElementById("brevoApiKey").value,
      smtpHost: document.getElementById("smtpHost").value,
      smtpPort: document.getElementById("smtpPort").value,
      smtpSecure: document.getElementById("smtpSecure").checked,
      smtpUser: document.getElementById("smtpUser").value,
      smtpPass: document.getElementById("smtpPass").value
    };
  }

  function fillNotificationForm(settings) {
    setChecked("notificationEnabled", settings.enabled);
    setValue("notificationProvider", settings.provider || "brevo");
    setValue("notificationRecipientEmail", settings.recipientEmail || "");
    setValue("notificationSenderEmail", settings.senderEmail || "");
    setValue("notificationSenderName", settings.senderName || "Wish Wall");
    setValue("notificationSubjectPrefix", settings.subjectPrefix || "New wish");
    setValue("brevoApiKey", settings.brevoApiKey || "");
    setValue("smtpHost", settings.smtpHost || "");
    setValue("smtpPort", settings.smtpPort || 587);
    setChecked("smtpSecure", settings.smtpSecure);
    setValue("smtpUser", settings.smtpUser || "");
    setValue("smtpPass", settings.smtpPass || "");
    updateProviderCards();
  }

  function updateProviderCards() {
    const provider = document.getElementById("notificationProvider")?.value || "brevo";
    document.querySelectorAll("[data-provider-card]").forEach((card) => {
      card.hidden = card.dataset.providerCard !== provider;
    });
  }

  async function loadEditLogs() {
    const list = document.getElementById("editLogList");
    if (!list) {
      return;
    }
    try {
      const data = await requestJson(editLogsApiUrl);
      renderEditLogs(data.logs || []);
      return (data.logs || []).length;
    } catch (error) {
      toast(error.message || "读取修改记录失败");
      return null;
    }
  }

  function renderEditLogs(logs) {
    const list = document.getElementById("editLogList");
    const empty = document.getElementById("editLogEmptyState");
    if (!list || !empty) {
      return;
    }

    list.innerHTML = "";
    logs.forEach((item) => {
      const row = document.createElement("article");
      row.className = "notification-item";
      const isDelete = item.action === "delete";
      let detail = "";
      if (isDelete) {
        detail = `<p class="edit-log-old">被删除的内容：${escapeHtml(item.oldContent || "")}</p>`;
        if (item.oldDoneImage) {
          detail += `<p>原照片：${escapeHtml(item.oldDoneImage)}</p>`;
        }
      } else {
        if (item.oldContent !== item.newContent) {
          detail += `<p class="edit-log-old">改前：${escapeHtml(item.oldContent || "")}</p>`;
          detail += `<p class="edit-log-new">改后：${escapeHtml(item.newContent || "")}</p>`;
        }
        if (item.oldDoneImage !== item.newDoneImage) {
          detail += `<p>照片：${escapeHtml(item.oldDoneImage || "（无）")} → ${escapeHtml(item.newDoneImage || "（无）")}</p>`;
        }
      }
      row.innerHTML = `
        <div>
          <span class="notification-status ${isDelete ? "failed" : "sent"}">${isDelete ? "删除留言" : "修改留言"}</span>
          <strong>${escapeHtml(item.userEmail || "未知用户")}</strong>
          ${detail}
        </div>
        <div class="notification-meta">
          <time>${formatDate(item.createdAt)}</time>
        </div>
      `;
      list.appendChild(row);
    });

    empty.hidden = logs.length > 0;
  }

  async function downloadLogCsv(apiUrl, baseName) {
    try {
      const response = await fetch(`${apiUrl}?download=1`, {
        headers: { Authorization: `Bearer ${getToken()}` }
      });
      if (!response.ok) {
        throw new Error("下载失败");
      }
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${baseName}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
      toast("已开始下载");
    } catch (error) {
      toast(error.message || "下载失败");
    }
  }

  async function loadAdminLogs() {
    const list = document.getElementById("adminLogList");
    if (!list) {
      return null;
    }
    try {
      const data = await requestJson(adminLogsApiUrl);
      renderAdminLogs(data.logs || []);
      return (data.logs || []).length;
    } catch (error) {
      toast(error.message || "读取后台日志失败");
      return null;
    }
  }

  function renderAdminLogs(logs) {
    const list = document.getElementById("adminLogList");
    const empty = document.getElementById("adminLogEmptyState");
    if (!list || !empty) {
      return;
    }
    list.innerHTML = "";
    logs.forEach((item) => {
      const row = document.createElement("article");
      row.className = "notification-item";
      row.innerHTML = `
        <div>
          <span class="notification-status sent">${escapeHtml(item.action || "操作")}</span>
          ${item.detail ? `<strong>${escapeHtml(item.detail)}</strong>` : ""}
        </div>
        <div class="notification-meta">
          <time>${formatDate(item.createdAt)}</time>
        </div>
      `;
      list.appendChild(row);
    });
    empty.hidden = logs.length > 0;
  }

  let selectedTicket = null;
  let selectedUser = null;
  let selectedUserWishes = [];

  async function loadUsers() {
    const list = document.getElementById("userList");
    if (!list) {
      return;
    }
    const q = (document.getElementById("userSearchInput")?.value || "").trim();
    const status = document.getElementById("userStatusFilter")?.value || "";
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    try {
      const data = await requestJson(`${usersApiUrl}?${params.toString()}`);
      renderUsers(data.users || [], data.total ?? (data.users || []).length);
    } catch (error) {
      toast(error.message || "读取用户列表失败");
    }
  }

  function renderUsers(users, total) {
    const list = document.getElementById("userList");
    const empty = document.getElementById("userEmptyState");
    const count = document.getElementById("userCountText");
    if (!list || !empty) {
      return;
    }
    if (count) {
      count.textContent = `共 ${total} 个注册用户，当前显示 ${users.length} 个`;
    }

    list.innerHTML = "";
    users.forEach((user) => {
      const row = document.createElement("article");
      row.className = "notification-item user-row";
      row.title = "点击查看用户详情";

      const info = document.createElement("div");
      const status = document.createElement("span");
      status.className = `notification-status ${user.banned ? "failed" : "sent"}`;
      status.textContent = user.banned ? "已封禁" : "正常";
      const name = document.createElement("strong");
      name.textContent = user.nickname || "（无昵称）";
      const detail = document.createElement("p");
      const isVipNow = Boolean(user.vipUntil && new Date(user.vipUntil).getTime() > Date.now());
      const parts = [
        user.email,
        `注册于 ${formatDate(user.createdAt)}`,
        `留言 ${user.wishCount} 条`,
        `积分 ${user.points ?? 0}`
      ];
      if (isVipNow) {
        parts.push(`VIP 到期 ${formatDate(user.vipUntil)}`);
      }
      if (user.lastLoginAt) {
        parts.push(`最近登录 ${formatDate(user.lastLoginAt)}`);
      }
      if (user.recoveryEmail) {
        parts.push(`保密邮箱 ${user.recoveryEmail}`);
      }
      detail.textContent = parts.join(" · ");
      info.appendChild(status);
      if (user.role === "admin") {
        const roleBadge = document.createElement("span");
        roleBadge.className = "notification-status sent";
        roleBadge.textContent = "管理员";
        info.appendChild(roleBadge);
      }
      if (isVipNow) {
        const vipBadge = document.createElement("span");
        vipBadge.className = "notification-status sent";
        vipBadge.textContent = "VIP";
        info.appendChild(vipBadge);
      }
      info.appendChild(name);
      info.appendChild(detail);
      row.appendChild(info);

      const hint = document.createElement("div");
      hint.className = "notification-meta";
      hint.innerHTML = "<span>查看详情 →</span>";
      row.appendChild(hint);

      row.addEventListener("click", () => openUserDetail(user.id));
      list.appendChild(row);
    });

    empty.hidden = users.length > 0;
  }

  async function openUserDetail(userId) {
    try {
      const data = await requestJson(`${usersApiUrl}/${userId}`);
      selectedUser = data.user;
      selectedUserWishes = data.wishes || [];
      renderUserDetail();
      showUserDetailPanel();
    } catch (error) {
      toast(error.message || "读取用户详情失败");
    }
  }

  function showUserDetailPanel() {
    document.querySelectorAll(".sidebar-menu-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.panel === "usersPanel");
    });
    document.querySelectorAll(".admin-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === "userDetailPanel");
    });
    const text = panelText.userDetailPanel;
    document.getElementById("panelTitle").textContent = text.title;
    document.getElementById("panelDesc").textContent = text.desc;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function backToUserList() {
    selectedUser = null;
    showPanel("usersPanel");
    loadUsers().catch((error) => console.error(error));
  }

  const ticketStatusLabels = {
    open: "待处理",
    replied: "已回复",
    closed: "已关闭"
  };

  async function loadTickets() {
    const filter = document.getElementById("ticketStatusFilter");
    const status = filter ? filter.value : "";
    const data = await requestJson(status ? `${ticketsApiUrl}?status=${status}` : ticketsApiUrl);
    renderTickets(data.tickets || [], data.stats || {});
  }

  function renderTickets(tickets, stats) {
    const list = document.getElementById("ticketList");
    const empty = document.getElementById("ticketEmptyState");
    if (!list || !empty) {
      return;
    }
    document.getElementById("ticketStatTotal").textContent = stats.total || 0;
    document.getElementById("ticketStatOpen").textContent = stats.open || 0;
    document.getElementById("ticketStatReplied").textContent = stats.replied || 0;
    document.getElementById("ticketStatClosed").textContent = stats.closed || 0;
    const count = document.getElementById("ticketCountText");
    if (count) {
      count.textContent = `当前显示 ${tickets.length} 张工单`;
    }
    list.innerHTML = "";
    tickets.forEach((ticket) => {
      const row = document.createElement("article");
      row.className = "notification-item user-row";
      row.title = "点击查看工单详情";
      const info = document.createElement("div");
      const badge = document.createElement("span");
      badge.className = `notification-status ${ticket.status === "open" ? "failed" : "sent"}`;
      badge.textContent = ticketStatusLabels[ticket.status] || ticket.status;
      const cat = document.createElement("span");
      cat.className = "notification-status sent";
      cat.textContent = ticket.category;
      const title = document.createElement("strong");
      title.textContent = `${ticket.ticketNo} · ${ticket.subject}`;
      const detail = document.createElement("p");
      detail.textContent = [
        `${ticket.name}（${ticket.email}）`,
        `提交于 ${formatDate(ticket.createdAt)}`,
        `共 ${ticket.messageCount || 0} 条消息`
      ].join(" · ");
      info.appendChild(badge);
      info.appendChild(cat);
      info.appendChild(title);
      info.appendChild(detail);
      row.appendChild(info);
      const hint = document.createElement("div");
      hint.className = "notification-meta";
      hint.innerHTML = "<span>查看详情 →</span>";
      row.appendChild(hint);
      row.addEventListener("click", () => openTicketDetail(ticket.id));
      list.appendChild(row);
    });
    empty.hidden = tickets.length > 0;
  }

  async function openTicketDetail(ticketId) {
    try {
      const data = await requestJson(ticketsApiUrl, {
        method: "POST",
        body: JSON.stringify({ action: "read", ticketId })
      });
      selectedTicket = data.ticket;
      renderTicketDetail(data);
      showTicketDetailPanel();
    } catch (error) {
      toast(error.message || "读取工单失败");
    }
  }

  function showTicketDetailPanel() {
    document.querySelectorAll(".sidebar-menu-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.panel === "ticketsPanel");
    });
    document.querySelectorAll(".admin-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === "ticketDetailPanel");
    });
    const text = panelText.ticketDetailPanel;
    document.getElementById("panelTitle").textContent = text.title;
    document.getElementById("panelDesc").textContent = text.desc;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderTicketDetail(data) {
    const ticket = data.ticket;
    selectedTicket = ticket;
    document.getElementById("ticketDetailTitle").textContent = `${ticket.ticketNo} · ${ticket.subject}`;
    document.getElementById("ticketDetailSub").textContent = [
      `分类：${ticket.category}`,
      `状态：${ticketStatusLabels[ticket.status] || ticket.status}`,
      `提交人：${ticket.name}（${ticket.email}）`,
      `提交于 ${formatDate(ticket.createdAt)}`
    ].join(" · ");
    const thread = document.getElementById("ticketThread");
    thread.innerHTML = "";
    (data.messages || []).forEach((msg) => {
      const item = document.createElement("div");
      item.className = `ticket-msg ${msg.sender === "admin" ? "ticket-msg-admin" : ""}`;
      const head = document.createElement("p");
      head.className = "ticket-msg-head";
      head.textContent = `${msg.sender === "admin" ? "管理员" : ticket.name} · ${formatDate(msg.created_at)}`;
      const body = document.createElement("p");
      body.className = "ticket-msg-body";
      body.textContent = msg.content;
      item.appendChild(head);
      item.appendChild(body);
      thread.appendChild(item);
    });
  }

  async function replyTicket() {
    if (!selectedTicket) {
      return;
    }
    const input = document.getElementById("ticketReplyContent");
    const content = input.value.trim();
    if (!content) {
      toast("回复内容不能为空");
      return;
    }
    const button = document.getElementById("ticketReplySubmit");
    button.disabled = true;
    try {
      const data = await requestJson(ticketsApiUrl, {
        method: "POST",
        body: JSON.stringify({ action: "reply", ticketId: selectedTicket.id, content })
      });
      input.value = "";
      renderTicketDetail(data);
      toast("回复已发送（已同时邮件通知对方）");
    } catch (error) {
      toast(error.message || "回复失败");
    } finally {
      button.disabled = false;
    }
  }

  async function setTicketStatus(status) {
    if (!selectedTicket) {
      return;
    }
    try {
      const data = await requestJson(ticketsApiUrl, {
        method: "POST",
        body: JSON.stringify({ action: "status", ticketId: selectedTicket.id, status })
      });
      renderTicketDetail(data);
      toast(status === "closed" ? "工单已关闭" : "工单已标记为待处理");
    } catch (error) {
      toast(error.message || "操作失败");
    }
  }

  async function deleteTicket() {
    if (!selectedTicket) {
      return;
    }
    if (!window.confirm(`确定删除工单 ${selectedTicket.ticketNo} 吗？删除后无法恢复。`)) {
      return;
    }
    try {
      await requestJson(ticketsApiUrl, {
        method: "POST",
        body: JSON.stringify({ action: "delete", ticketId: selectedTicket.id })
      });
      selectedTicket = null;
      showPanel("ticketsPanel");
      toast("工单已删除");
    } catch (error) {
      toast(error.message || "删除失败");
    }
  }

  function renderUserDetail() {
    if (!selectedUser) {
      return;
    }
    const user = selectedUser;
    document.getElementById("userDetailTitle").textContent = `用户详情 · ${user.nickname || user.email}`;
    document.getElementById("userDetailSub").textContent = user.banned
      ? "该用户已被封禁，无法登录。"
      : "该用户状态正常。";
    document.getElementById("detailNickname").value = user.nickname || "";
    document.getElementById("detailRecoveryEmail").value = user.recoveryEmail || "";
    document.getElementById("detailRole").value = user.role === "admin" ? "admin" : "user";
    document.getElementById("banUserBtn").textContent = user.banned ? "解封" : "封禁";

    const fields = [
      ["账号邮箱", user.email],
      ["保密邮箱", user.recoveryEmail || "未设置"],
      ["状态", user.banned ? "已封禁" : "正常"],
      ["角色", user.role === "admin" ? "管理员" : "普通用户"],
      ["留言数量", `${user.wishCount} 条`],
      ["积分", `${user.points ?? 0} 分`],
      ["VIP", user.vipUntil && new Date(user.vipUntil).getTime() > Date.now() ? `到期 ${formatDate(user.vipUntil)}` : "未开通"],
      ["注册时间", formatDate(user.createdAt)],
      ["注册 IP", user.registerIp || "未记录"],
      ["最近登录", user.lastLoginAt ? formatDate(user.lastLoginAt) : "暂无"],
      ["最近登录 IP", user.lastLoginIp || "暂无"],
      ["在线会话", `${user.sessionCount ?? 0} 个`],
      ["用户 ID", user.id]
    ];
    const grid = document.getElementById("userDetailInfo");
    grid.innerHTML = "";
    fields.forEach(([label, value]) => {
      const item = document.createElement("div");
      item.className = "info-item";
      const dt = document.createElement("span");
      dt.className = "info-label";
      dt.textContent = label;
      const dd = document.createElement("strong");
      dd.textContent = value;
      item.appendChild(dt);
      item.appendChild(dd);
      grid.appendChild(item);
    });

    renderUserWishes();
  }

  function renderUserWishes() {
    const list = document.getElementById("userWishList");
    const empty = document.getElementById("userWishEmpty");
    if (!list || !empty) {
      return;
    }
    list.innerHTML = "";
    selectedUserWishes.forEach((wish) => {
      const row = document.createElement("article");
      row.className = "notification-item";

      const info = document.createElement("div");
      const status = document.createElement("span");
      status.className = `notification-status ${wish.approved ? "sent" : "failed"}`;
      status.textContent = wish.approved ? "公开显示" : "已隐藏";
      const content = document.createElement("strong");
      content.textContent = wish.content;
      const meta = document.createElement("p");
      meta.textContent = `${formatDate(wish.createdAt)}${wish.doneImage ? " · 带照片" : ""}`;
      info.appendChild(status);
      info.appendChild(content);
      info.appendChild(meta);
      row.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "notification-meta user-actions pill-actions";
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "quiet-btn";
      toggleBtn.textContent = wish.approved ? "隐藏" : "公开";
      toggleBtn.addEventListener("click", async () => {
        toggleBtn.disabled = true;
        try {
          await requestJson(apiUrl, {
            method: "PATCH",
            body: JSON.stringify({ id: wish.id, approved: !wish.approved })
          });
          wish.approved = !wish.approved;
          renderUserWishes();
          loadWishes().catch((error) => console.error(error));
          toast(wish.approved ? "已公开" : "已隐藏");
        } catch (error) {
          toast(error.message || "操作失败");
          toggleBtn.disabled = false;
        }
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "quiet-btn danger-btn";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", async () => {
        if (!window.confirm("确定要删除这条留言吗？无法恢复。")) {
          return;
        }
        delBtn.disabled = true;
        try {
          await requestJson(`${apiUrl}?id=${encodeURIComponent(wish.id)}`, { method: "DELETE" });
          selectedUserWishes = selectedUserWishes.filter((item) => item.id !== wish.id);
          if (selectedUser) {
            selectedUser.wishCount = Math.max(0, (selectedUser.wishCount || 1) - 1);
          }
          renderUserWishes();
          loadWishes().catch((error) => console.error(error));
          toast("留言已删除");
        } catch (error) {
          toast(error.message || "删除失败");
          delBtn.disabled = false;
        }
      });
      actions.appendChild(toggleBtn);
      actions.appendChild(delBtn);
      row.appendChild(actions);
      list.appendChild(row);
    });
    empty.hidden = selectedUserWishes.length > 0;
  }

  function bindUserDetail() {
    on("backToUsersBtn", "click", backToUserList);
    on("userSearchInput", "input", () => {
      window.clearTimeout(bindUserDetail._t);
      bindUserDetail._t = window.setTimeout(loadUsers, 300);
    });
    on("userStatusFilter", "change", loadUsers);

    on("saveUserProfileBtn", "click", async () => {
      if (!selectedUser) return;
      try {
        await requestJson(`${usersApiUrl}/${selectedUser.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            nickname: document.getElementById("detailNickname").value.trim(),
            recoveryEmail: document.getElementById("detailRecoveryEmail").value.trim(),
            role: document.getElementById("detailRole").value
          })
        });
        toast("资料已保存");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
        loadUsers().catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "保存失败");
      }
    });

    on("resetUserPasswordBtn", "click", async () => {
      if (!selectedUser) return;
      const password = document.getElementById("detailNewPassword").value;
      if (password.length < 6) {
        toast("新密码至少 6 位");
        return;
      }
      if (!window.confirm(`确定要把 ${selectedUser.email} 的密码重置为你输入的新密码吗？该用户会被强制下线，需要用新密码重新登录。`)) {
        return;
      }
      try {
        const data = await requestJson(`${usersApiUrl}/${selectedUser.id}/reset-password`, {
          method: "POST",
          body: JSON.stringify({ password })
        });
        document.getElementById("detailNewPassword").value = "";
        toast(data.message || "密码已重置");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "重置失败");
      }
    });

    on("grantPointsBtn", "click", async () => {
      if (!selectedUser) return;
      const amount = Number(document.getElementById("detailGrantPoints").value);
      if (!Number.isInteger(amount) || amount === 0) {
        toast("请输入非零的积分数量");
        return;
      }
      if (!window.confirm(`确定要给 ${selectedUser.email} ${amount > 0 ? "赠送" : "扣减"} ${Math.abs(amount)} 积分吗？`)) {
        return;
      }
      try {
        const data = await requestJson(`${usersApiUrl}/${selectedUser.id}/grant-points`, {
          method: "POST",
          body: JSON.stringify({ amount })
        });
        document.getElementById("detailGrantPoints").value = "";
        toast(data.message || "积分已调整");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "操作失败");
      }
    });

    on("grantVipBtn", "click", async () => {
      if (!selectedUser) return;
      const days = Number(document.getElementById("detailGrantVipDays").value);
      if (!Number.isInteger(days) || days < 1) {
        toast("请输入至少 1 天");
        return;
      }
      if (!window.confirm(`确定要给 ${selectedUser.email} 赠送 ${days} 天 VIP 吗？`)) {
        return;
      }
      try {
        const data = await requestJson(`${usersApiUrl}/${selectedUser.id}/grant-vip`, {
          method: "POST",
          body: JSON.stringify({ days })
        });
        document.getElementById("detailGrantVipDays").value = "";
        toast(data.message || "VIP 已赠送");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "操作失败");
      }
    });

    on("kickUserBtn", "click", async () => {
      if (!selectedUser) return;
      try {
        const data = await requestJson(`${usersApiUrl}/${selectedUser.id}/kick`, { method: "POST" });
        toast(data.message || "已强制下线");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "操作失败");
      }
    });

    on("banUserBtn", "click", async () => {
      if (!selectedUser) return;
      const target = !selectedUser.banned;
      if (target && !window.confirm(`确定要封禁 ${selectedUser.email} 吗？封禁后立即无法登录，已有会话失效，留言保留。`)) {
        return;
      }
      try {
        await requestJson(`${usersApiUrl}/${selectedUser.id}`, {
          method: "PATCH",
          body: JSON.stringify({ banned: target })
        });
        toast(target ? "已封禁该用户" : "已解封该用户");
        openUserDetail(selectedUser.id).catch((error) => console.error(error));
        loadUsers().catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "操作失败");
      }
    });

    on("deleteUserBtn", "click", async () => {
      if (!selectedUser) return;
      if (!window.confirm(`确定要删除用户 ${selectedUser.email} 吗？该账号和他名下的 ${selectedUser.wishCount} 条留言都会一并删除，无法恢复。`)) {
        return;
      }
      try {
        await requestJson(`${usersApiUrl}/${selectedUser.id}`, { method: "DELETE" });
        toast("用户已删除");
        backToUserList();
        loadWishes().catch((error) => console.error(error));
      } catch (error) {
        toast(error.message || "删除失败");
      }
    });
  }

  function renderNotificationLogs() {
    const list = document.getElementById("notificationList");
    const empty = document.getElementById("notificationEmptyState");

    if (!list || !empty) {
      return;
    }

    list.innerHTML = "";
    notificationLogs.forEach((item) => {
      const row = document.createElement("article");
      row.className = "notification-item";
      row.innerHTML = `
        <div>
          <span class="notification-status ${escapeHtml(item.status || "")}">${escapeHtml(notificationStatusText(item.status))}</span>
          <strong>${escapeHtml(item.subject || "通知")}</strong>
          <p>${escapeHtml(item.recipientEmail || "")}</p>
          ${item.errorMessage ? `<p class="notification-error">${escapeHtml(item.errorMessage)}</p>` : ""}
        </div>
        <div class="notification-meta">
          <span>${escapeHtml(item.provider || "")}</span>
          <time>${formatDate(item.createdAt)}</time>
        </div>
      `;
      list.appendChild(row);
    });

    empty.hidden = notificationLogs.length > 0;
  }

  function notificationStatusText(status) {
    if (status === "sent") {
      return "已发送";
    }
    if (status === "failed") {
      return "发送失败";
    }
    if (status === "skipped") {
      return "已跳过";
    }
    return status || "未知";
  }

  function getFilteredWishes() {
    const keyword = (document.getElementById("searchInput")?.value || "").trim().toLowerCase();
    const status = document.getElementById("statusFilter")?.value || "all";

    return wishes.filter((wish) => {
      const matchedKeyword = !keyword
        || (wish.content || "").toLowerCase().includes(keyword)
        || (wish.nickname || "").toLowerCase().includes(keyword);
      const matchedStatus = status === "all"
        || (status === "approved" && wish.approved)
        || (status === "hidden" && !wish.approved)
        || wish.status === status;

      return matchedKeyword && matchedStatus;
    });
  }

  function bindDataPanel() {
    const exportBtn = document.getElementById("exportDataBtn");
    const importBtn = document.getElementById("importDataBtn");
    const saveBackupBtn = document.getElementById("saveBackupSettingsBtn");
    const sendNowBtn = document.getElementById("sendBackupNowBtn");

    if (exportBtn) {
      exportBtn.addEventListener("click", exportData);
    }
    if (importBtn) {
      importBtn.addEventListener("click", importData);
    }
    if (saveBackupBtn) {
      saveBackupBtn.addEventListener("click", saveBackupSettings);
    }
    if (sendNowBtn) {
      sendNowBtn.addEventListener("click", sendBackupNow);
    }
    loadBackupSettings().catch((error) => console.error(error));
  }

  async function loadBackupSettings() {
    try {
      const data = await requestJson("/api/backup-settings");
      const settings = data.settings || {};
      document.getElementById("backupEmailEnabled").checked = Boolean(settings.enabled);
      document.getElementById("backupLogEmailEnabled").checked = Boolean(settings.logEmailEnabled);
      document.getElementById("backupLogRecipientEmail").value = settings.logRecipientEmail || "";
      document.getElementById("backupEditLogLimit").value = settings.editLogLimit || 200;
      document.getElementById("backupAdminLogLimit").value = settings.adminLogLimit || 500;
      document.getElementById("backupRecipientEmail").value = settings.recipientEmail || "";
      document.getElementById("backupFrequency").value = settings.frequency || "daily";
      document.getElementById("backupLastSent").textContent = settings.lastSentAt
        ? `上次发送：${new Date(settings.lastSentAt).toLocaleString()}`
        : "上次发送：暂无记录";
    } catch (error) {
      console.error(error);
    }
  }

  async function saveBackupSettings() {
    const resultEl = document.getElementById("backupResult");
    try {
      const data = await requestJson("/api/backup-settings", {
        method: "PATCH",
        body: JSON.stringify({
          enabled: document.getElementById("backupEmailEnabled").checked,
          recipientEmail: document.getElementById("backupRecipientEmail").value,
          frequency: document.getElementById("backupFrequency").value,
          logEmailEnabled: document.getElementById("backupLogEmailEnabled").checked,
          logRecipientEmail: document.getElementById("backupLogRecipientEmail").value,
          editLogLimit: Number(document.getElementById("backupEditLogLimit").value || 200),
          adminLogLimit: Number(document.getElementById("backupAdminLogLimit").value || 500)
        })
      });
      resultEl.textContent = data.settings && data.settings.enabled
        ? "已保存，自动邮件备份已开启。"
        : "已保存，自动邮件备份处于关闭状态。";
      toast("备份设置已保存");
      loadBackupSettings().catch((error) => console.error(error));
    } catch (error) {
      console.error(error);
      resultEl.textContent = error.message || "保存失败";
      toast(error.message || "保存失败");
    }
  }

  async function sendBackupNow() {
    const resultEl = document.getElementById("backupResult");
    resultEl.textContent = "正在发送备份邮件…";
    try {
      const data = await requestJson("/api/backup-settings", {
        method: "POST",
        body: JSON.stringify({ action: "send-now" })
      });
      resultEl.textContent = `已发送到 ${data.recipient || "备份邮箱"}，去邮箱里确认附件。`;
      toast("备份邮件已发送");
      loadBackupSettings().catch((error) => console.error(error));
      loadNotificationSettings().catch((error) => console.error(error));
    } catch (error) {
      console.error(error);
      resultEl.textContent = error.message || "发送失败";
      toast(error.message || "发送失败");
    }
  }

  async function exportData() {
    const resultEl = document.getElementById("dataResult");
    try {
      const data = await requestJson("/api/backup");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `wishwall-backup-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const count = data.tables && Array.isArray(data.tables.wishes) ? data.tables.wishes.length : 0;
      resultEl.textContent = `已导出备份：共 ${count} 条留言。把这个文件保存好，换服务器时用它导入。`;
      toast("备份已导出");
    } catch (error) {
      console.error(error);
      resultEl.textContent = error.message || "导出失败";
      toast(error.message || "导出失败");
    }
  }

  async function importData() {
    const resultEl = document.getElementById("dataResult");
    const input = document.getElementById("importFileInput");
    const file = input && input.files && input.files[0];

    if (!file) {
      resultEl.textContent = "先选择一个之前导出的备份 JSON 文件。";
      return;
    }

    if (!window.confirm("导入会覆盖当前全部留言和设置，确定继续吗？")) {
      return;
    }

    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const data = await requestJson("/api/backup", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      const count = data.imported ? data.imported.wishes : 0;
      resultEl.textContent = `导入完成：共恢复 ${count} 条留言。正在刷新数据…`;
      toast("导入完成");
      await loadWishes();
      await loadSecuritySettings();
      await loadNotificationSettings();
    } catch (error) {
      console.error(error);
      resultEl.textContent = error.message || "导入失败，请确认文件是 Wish Wall 的备份";
      toast(error.message || "导入失败");
    }
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${getToken()}`,
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const error = new Error(data.error || "请求失败");
      error.status = response.status;
      throw error;
    }

    return data;
  }

  function replaceWish(nextWish) {
    wishes = wishes.map((wish) => wish.id === nextWish.id ? nextWish : wish);
  }

  function redirectToLogin() {
    window.location.href = loginUrl;
  }

  function getToken() {
    // The master ADMIN_TOKEN (session) or a logged-in admin-role
    // visitor account (localStorage) both work.
    return sessionStorage.getItem(tokenKey) || localStorage.getItem("wishwall_user_token") || "";
  }

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) {
      element.textContent = value;
    }
  }

  function setValue(id, value) {
    const element = document.getElementById(id);
    if (element) {
      element.value = value;
    }
  }

  function setChecked(id, value) {
    const element = document.getElementById(id);
    if (element) {
      element.checked = Boolean(value);
    }
  }

  function formatDate(dateText) {
    const date = new Date(dateText);

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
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
