(function () {
  "use strict";

  const maxLen = 200;
  const apiUrl = "/api/wishes";
  const securityApiUrl = "/api/security-settings?public=true";
  const types = [
    { slug: "love", displayName: "Love" },
    { slug: "wish", displayName: "心愿" },
    { slug: "feedback", displayName: "反馈" }
  ];
  const cardColors = {
    green: "rgb(217,242,217)",
    yellow: "rgb(249,247,217)",
    purple: "rgb(229,215,255)",
    pink: "rgb(255,224,227)",
    blue: "rgb(199,240,255)",
    orange: "rgb(255,216,168)",
    gold: "linear-gradient(135deg, #f9dc7a 0%, #eec54f 45%, #f7e08b 70%, #e0a92e 100%)",
    violet: "rgb(176,143,246)",
    mint: "rgb(110,222,183)"
  };

  let wishes = [];
  let currentFilter = "all";
  let selectedColor = "green";
  let currentTypeIndex = 0;
  let zCounter = 200;
  let captchaWidgetId = null;
  let captchaRenderedWith = "";
  let captchaScriptLoading = null;
  let captchaSubmitting = false;
  let securitySettings = {
    captchaEnabled: false,
    captchaSiteKey: "",
    captchaHelp: "",
    dailyLimitEnabled: false,
    dailyLimitCount: 5,
    requireLoginToPost: false,
    introDisplay: "popup",
    captchaProvider: "hcaptcha",
    recaptchaVersion: "v2",
    recaptchaChina: false
  };

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    initTabs();
    initColorPicker();
    initTypeToggle();
    initCharCounter();
    initImageInput();
    initKeyboardLayout();
    initSubmit();
    initAuthState();
    await loadSecuritySettings();
    await loadSafeBrowsing();
    await loadApprovedWishes();
  }

  async function loadSecuritySettings() {
    try {
      const response = await fetch(securityApiUrl, { headers: { Accept: "application/json" } });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "读取安全设置失败");
      }

      securitySettings = {
        ...securitySettings,
        ...(data.settings || {})
      };
      renderSecurityControls();
    } catch (error) {
      console.error(error);
      renderSecurityControls();
    }
  }

  let introHandled = false;

  function applyIntroDisplay() {
    if (introHandled) {
      return;
    }
    introHandled = true;
    const mode = securitySettings.introDisplay || "popup";
    const heading = document.getElementById("pageHeading");
    if (mode === "header") {
      if (heading) {
        heading.hidden = false;
      }
      return;
    }
    if (mode !== "popup") {
      return;
    }
    // Show the welcome popup only on a browser's first visit;
    // once dismissed it never pops up again on this browser.
    try {
      if (window.localStorage.getItem("wishwall_intro_seen") === "1") {
        return;
      }
    } catch (error) { /* storage unavailable: fall through and show it */ }
    const dialog = document.getElementById("introDialog");
    if (!dialog) {
      return;
    }
    const close = () => {
      dialog.hidden = true;
      try {
        window.localStorage.setItem("wishwall_intro_seen", "1");
      } catch (error) { /* ignore */ }
    };
    document.getElementById("introCloseBtn").addEventListener("click", close);
    document.getElementById("introOkBtn").addEventListener("click", close);
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        close();
      }
    });
    dialog.hidden = false;
  }

  function renderSecurityControls() {
    applyIntroDisplay();
    const limitHint = document.getElementById("captchaLimitHint");
    const parts = [];
    if (securitySettings.dailyLimitEnabled) {
      parts.push(`每个 IP 每日最多留言 ${securitySettings.dailyLimitCount} 次。`);
    }
    const loggedIn = Boolean(window.localStorage.getItem("wishwall_user_token"));
    const loginBlocked = Boolean(securitySettings.requireLoginToPost) && !loggedIn;
    if (securitySettings.requireLoginToPost) {
      parts.push(loginBlocked ? "本站已开启登录后留言，请先登录或注册。" : "本站已开启登录后留言。");
    }
    limitHint.textContent = parts.join(" ");
    limitHint.hidden = parts.length === 0;

    const submitBtn = document.getElementById("wishSubmitBtn");
    if (submitBtn) {
      if (!submitBtn.dataset.originalText) {
        submitBtn.dataset.originalText = submitBtn.textContent;
      }
      submitBtn.textContent = loginBlocked ? "登录后留言" : submitBtn.dataset.originalText;
    }
  }

  function visitorId() {
    try {
      let id = window.localStorage.getItem("wishwall_visitor_id");
      if (!id) {
        id = window.crypto && crypto.randomUUID
          ? crypto.randomUUID()
          : `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
        window.localStorage.setItem("wishwall_visitor_id", id);
      }
      return id;
    } catch (error) {
      return "";
    }
  }

  async function loadApprovedWishes() {
    try {
      const token = window.localStorage.getItem("wishwall_user_token");
      const headers = { Accept: "application/json" };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const response = await fetch(`${apiUrl}?v=${encodeURIComponent(visitorId())}`, { headers });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "读取失败");
      }

      wishes = data.wishes || [];
      renderCards();
    } catch (error) {
      console.error(error);
      wishes = seedWishes();
      renderCards();
      toast("数据库暂不可用，当前显示演示数据");
    }
  }

  function renderCards() {
    const board = document.getElementById("wishBoard");
    const empty = document.getElementById("wishEmpty");
    const template = document.getElementById("wishCardTemplate");
    const fragment = document.createDocumentFragment();
    const cardsWithImages = [];
    board.querySelectorAll(".wish-card").forEach((card) => card.remove());

    wishes.forEach((wish, index) => {
      const card = template.content.firstElementChild.cloneNode(true);
      card.dataset.id = wish.id;
      card.dataset.type = wish.type;
      card.dataset.color = wish.color || "green";
      card.style.background = cardColors[wish.color] || cardColors.green;
      if (["gold", "violet", "mint"].includes(wish.color)) {
        card.classList.add("vip-card");
        const seal = document.createElement("span");
        seal.className = "wish-card-seal";
        seal.textContent = "VIP";
        const header = card.querySelector(".wish-card-header");
        const label = card.querySelector(".wish-card-label");
        if (header && label) {
          header.insertBefore(seal, label);
        }
      }

      if (wish.pinned) {
        const pinIcon = document.createElement("span");
        pinIcon.className = "wish-pin-icon";
        pinIcon.title = "已置顶";
        pinIcon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 3.5h5.6c.3 2.9 1 4.9 2.2 6.3.2.3.1.7-.2.9-.2.1-.3.3-.3.5v.7H13v5.4l1.6 1.6c.3.3.3.8 0 1.1-.3.3-.8.3-1.1 0L12 18.9l-1.5 1.5c-.3.3-.8.3-1.1 0-.3-.3-.3-.8 0-1.1L11 17.7v-5.4H7.5v-.7c0-.2-.1-.4-.3-.5-.3-.2-.4-.6-.2-.9C8.2 8.4 8.9 6.4 9.2 3.5z"/></svg>';
        card.appendChild(pinIcon);
      }

      card.querySelector(".wish-card-label").textContent = typeLabel(wish.type);
      card.querySelector(".wish-card-content").textContent = wish.content;
      card.querySelector(".wish-status-text").textContent = statusText(wish.status);
      card.querySelector(".wish-card-done-note").textContent = wish.doneNote || "";
      card.querySelector(".wish-card-ai").textContent = wish.aiReply || "";
      card.querySelector(".wish-card-nick").textContent = wish.nickname || "匿名";
      card.querySelector(".wish-card-date").textContent = formatDate(wish.createdAt);

      const image = card.querySelector(".wish-card-done-img");
      const imageUrl = displayImageUrl(wish);
      if (imageUrl) {
        image.dataset.src = imageUrl;
        image.referrerPolicy = "no-referrer";
        card.classList.add("has-image", "image-loading");
        cardsWithImages.push(card);

        const frame = card.querySelector(".wish-card-image-frame");
        frame.title = "图片加载失败时点击重试";
        frame.addEventListener("click", () => {
          if (!card.classList.contains("image-error")) {
            return;
          }
          card.classList.remove("image-error");
          card.classList.add("image-loading");
          delete image.dataset.loadingStarted;
          image.removeAttribute("src");
          loadCardImage(card);
        });
      }

      const likeBtn = card.querySelector(".wish-like");
      if (likeBtn) {
        const likeCount = likeBtn.querySelector(".wish-like-count");
        likeCount.textContent = String(wish.likeCount || 0);
        likeBtn.classList.toggle("liked", Boolean(wish.liked));
        likeBtn.addEventListener("click", async (event) => {
          event.stopPropagation();
          likeBtn.disabled = true;
          try {
            const token = window.localStorage.getItem("wishwall_user_token");
            const likeHeaders = { "Content-Type": "application/json" };
            if (token) {
              likeHeaders.Authorization = `Bearer ${token}`;
            }
            const response = await fetch(apiUrl, {
              method: "POST",
              headers: likeHeaders,
              body: JSON.stringify({ action: "like", wishId: wish.id, visitorId: visitorId() })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
              throw new Error(data.error || "点赞失败");
            }
            wish.liked = data.liked;
            wish.likeCount = data.likeCount;
            likeCount.textContent = String(data.likeCount || 0);
            likeBtn.classList.toggle("liked", Boolean(data.liked));
          } catch (error) {
            toast(error.message || "点赞失败，请稍后再试");
          } finally {
            likeBtn.disabled = false;
          }
        });
      }

      placeCard(card, wish, index);
      initDrag(card, board);
      initCardLayering(card);
      fragment.appendChild(card);
    });

    board.appendChild(fragment);
    filterCards();
    empty.style.display = wishes.length === 0 ? "flex" : "none";
    loadImagesAfterTextPaint(cardsWithImages);
  }

  function loadImagesAfterTextPaint(cards) {
    if (!cards.length) {
      return;
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if ("IntersectionObserver" in window) {
          let loadIndex = 0;
          const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
              if (!entry.isIntersecting) {
                return;
              }

              observer.unobserve(entry.target);
              scheduleImageLoad(entry.target, loadIndex);
              loadIndex += 1;
            });
          }, { rootMargin: "240px" });

          cards.forEach((card) => observer.observe(card));
          return;
        }

        cards.forEach(scheduleImageLoad);
      });
    });
  }

  function scheduleImageLoad(card, index) {
    window.setTimeout(() => loadCardImage(card), Math.min(index * 70, 1200));
  }

  function loadCardImage(card) {
    if (!card.isConnected) {
      return;
    }

    const image = card.querySelector(".wish-card-done-img");
    const imageUrl = image ? image.dataset.src : "";

    if (!imageUrl || image.dataset.loadingStarted) {
      return;
    }

    image.dataset.loadingStarted = "true";
    image.onload = () => {
      applyImageLayout(card, image);
      card.classList.remove("image-loading");
      card.classList.add("image-loaded");
      keepCardInsideBoard(card);
    };
    image.onerror = () => {
      card.classList.remove("image-loading");
      card.classList.add("image-error");
    };

    if ("fetchPriority" in image) {
      image.fetchPriority = "low";
    }

    image.src = imageUrl;
  }

  function applyImageLayout(card, image) {
    const width = image.naturalWidth || 16;
    const height = image.naturalHeight || 9;
    const ratio = width / height;

    card.style.setProperty("--wish-image-ratio", `${width} / ${height}`);
    card.classList.remove("image-landscape", "image-portrait", "image-square");

    if (ratio >= 1.2) {
      card.classList.add("image-landscape");
      return;
    }

    if (ratio <= 0.85) {
      card.classList.add("image-portrait");
      return;
    }

    card.classList.add("image-square");
  }

  function keepCardInsideBoard(card) {
    const board = document.getElementById("wishBoard");
    const margin = window.innerWidth < 768 ? 10 : 8;
    const bounds = getCardBounds(board, card.offsetWidth, card.offsetHeight, margin, 76);

    card.style.left = `${clamp(card.offsetLeft, bounds.minLeft, bounds.maxLeft)}px`;
    card.style.top = `${clamp(card.offsetTop, bounds.minTop, bounds.maxTop)}px`;
  }

  function placeCard(card, wish, index) {
    const board = document.getElementById("wishBoard");
    const mobile = window.innerWidth < 768;
    const cardW = mobile ? (window.innerWidth < 480 ? 124 : 150) : 230;
    const cardH = wish.doneImage ? (mobile ? 176 : 246) : (mobile ? 112 : 144);
    const margin = mobile ? 10 : 8;
    const bounds = getCardBounds(board, cardW, cardH, margin);
    const position = wish.position || randomPosition(bounds);

    card.style.left = `${clamp(position.left, bounds.minLeft, bounds.maxLeft)}px`;
    card.style.top = `${clamp(position.top, bounds.minTop, bounds.maxTop)}px`;
    const savedZ = Number(wish.z);
    card.style.zIndex = savedZ > 0 && savedZ < 9000 ? savedZ : nextCardZ();
    // Keep the drag counter above everything already on the board
    // (including pinned cards), so dragging a card always brings
    // it to the very front.
    const placedZ = Number(card.style.zIndex);
    if (Number.isFinite(placedZ) && placedZ > zCounter) {
      zCounter = placedZ;
    }
    card.style.transform = `rotate(${position.rotate.toFixed(2)}deg)`;
    card.style.animation = `wishCardIn 0.4s ease ${index * 35}ms forwards`;
  }

  function getCardBounds(board, cardW, cardH, margin, topOverhang = 0) {
    let maxLeft = Math.max(margin, board.offsetWidth - cardW - margin);
    let maxTop = Math.max(margin, board.offsetHeight - cardH - margin);

    return {
      minLeft: margin,
      minTop: margin - topOverhang,
      maxLeft: Math.max(margin, maxLeft),
      maxTop: Math.max(margin, maxTop)
    };
  }

  function randomPosition(bounds) {
    return {
      left: bounds.minLeft + Math.random() * (bounds.maxLeft - bounds.minLeft),
      top: bounds.minTop + Math.random() * (bounds.maxTop - bounds.minTop),
      rotate: Math.random() * 6 - 3
    };
  }

  function initCardLayering(card) {
    let leaveTimer = null;

    card.addEventListener("pointerenter", () => {
      window.clearTimeout(leaveTimer);
      if (!card.classList.contains("dragging")) {
        card.classList.add("is-raised");
        card.style.zIndex = nextCardZ();
      }
    });

    card.addEventListener("pointerleave", () => {
      if (card.classList.contains("dragging")) {
        return;
      }
      leaveTimer = window.setTimeout(() => {
        card.classList.remove("is-raised");
      }, 140);
    });

    card.addEventListener("pointerdown", () => {
      window.clearTimeout(leaveTimer);
      card.classList.add("is-raised");
      card.style.zIndex = nextCardZ();
    });
  }

  function initDrag(card, board) {
    const header = card.querySelector(".wish-card-header");
    if (!header) {
      return;
    }

    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;
    let pointerId = null;

    header.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      pointerId = event.pointerId;
      header.setPointerCapture(pointerId);
      card.classList.add("dragging");
      card.style.zIndex = nextCardZ();
      startX = event.clientX;
      startY = event.clientY;
      origX = card.offsetLeft;
      origY = card.offsetTop;
    });

    header.addEventListener("pointermove", (event) => {
      if (pointerId !== event.pointerId || !card.classList.contains("dragging")) {
        return;
      }

      const boardW = board.offsetWidth;
      const cardW = card.offsetWidth;
      const cardH = card.offsetHeight;
      const margin = window.innerWidth < 768 ? 10 : 8;
      const bounds = getCardBounds(board, cardW, cardH, margin, 76);
      let nextLeft = origX + event.clientX - startX;
      let nextTop = origY + event.clientY - startY;

      nextLeft = clamp(nextLeft, bounds.minLeft, Math.min(bounds.maxLeft, Math.max(0, boardW - cardW)));
      nextTop = clamp(nextTop, bounds.minTop, bounds.maxTop);
      card.style.left = `${nextLeft}px`;
      card.style.top = `${nextTop}px`;
    });

    header.addEventListener("pointerup", finishDrag);
    header.addEventListener("pointercancel", finishDrag);

    function finishDrag(event) {
      if (pointerId !== event.pointerId) {
        return;
      }
      card.classList.remove("dragging");
      header.releasePointerCapture(pointerId);
      pointerId = null;
      keepCardInsideBoard(card);
    }
  }

  function initTabs() {
    document.querySelectorAll(".wish-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".wish-tab").forEach((item) => item.classList.remove("active"));
        tab.classList.add("active");
        currentFilter = tab.dataset.filter;
        filterCards();
      });
    });
  }

  function filterCards() {
    const empty = document.getElementById("wishEmpty");
    let visible = 0;

    document.querySelectorAll(".wish-card").forEach((card, index) => {
      const show = currentFilter === "all" || card.dataset.type === currentFilter;
      card.style.display = show ? "" : "none";
      if (show) {
        visible += 1;
        card.style.animation = "none";
        card.style.opacity = "0";
        card.getBoundingClientRect(); // force reflow so the animation restarts
        card.style.animation = `wishCardIn 0.4s ease ${index * 20}ms forwards`;
      }
    });

    empty.style.display = visible === 0 ? "flex" : "none";
  }

  function initColorPicker() {
    const picker = document.getElementById("wishColorPicker");
    const trigger = document.getElementById("wishColorTrigger");
    const pop = document.getElementById("wishColorPop");
    const triggerDot = document.getElementById("wishColorTriggerDot");
    const hint = document.getElementById("vipColorHint");

    function closePop() {
      pop.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
    }

    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const willShow = pop.hidden;
      pop.hidden = !willShow;
      trigger.setAttribute("aria-expanded", String(willShow));
    });
    pop.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    document.addEventListener("click", (event) => {
      if (!pop.hidden && !picker.contains(event.target)) {
        closePop();
      }
    });

    document.querySelectorAll(".wish-color-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        const lockedVip = dot.dataset.vip === "1" && !userIsVip;
        if (hint) {
          hint.hidden = !lockedVip;
        }
        document.querySelectorAll(".wish-color-dot").forEach((item) => item.classList.remove("active"));
        dot.classList.add("active");
        selectedColor = dot.dataset.color;
        if (triggerDot) {
          triggerDot.style.background = dot.style.background;
        }
        if (!lockedVip) {
          closePop();
        }
      });
    });
  }

  function initTypeToggle() {
    const button = document.getElementById("wishTypeToggle");
    button.addEventListener("click", () => {
      currentTypeIndex = (currentTypeIndex + 1) % types.length;
      button.textContent = types[currentTypeIndex].displayName;
    });
  }

  function initCharCounter() {
    const input = document.getElementById("wishContent");
    input.addEventListener("input", updateCharCounter);
    updateCharCounter();
  }

  function updateCharCounter() {
    const input = document.getElementById("wishContent");
    const counter = document.getElementById("wishCharCounter");
    counter.textContent = `${input.value.length}/${maxLen}`;
  }

  function initAuthState() {
    const link = document.getElementById("navAuthLink");
    const token = window.localStorage.getItem("wishwall_user_token");
    if (link && token) {
      link.textContent = "个人中心";
      link.href = "./account.html";
    }
    const nickInput = document.getElementById("wishNick");
    const savedNick = window.localStorage.getItem("wishwall_user_nickname");
    if (nickInput && token && savedNick && !nickInput.value) {
      nickInput.value = savedNick;
    }
  }

  function initImageInput() {
    const toggle = document.getElementById("wishImageToggle");
    const imageField = document.getElementById("wishImageField");
    const imageInput = document.getElementById("wishImageUrl");
    const helpBtn = document.getElementById("wishImageHelpBtn");
    const helpPanel = document.getElementById("wishImageHelp");

    toggle.addEventListener("change", () => {
      imageField.hidden = !toggle.checked;
      if (toggle.checked) {
        imageInput.focus();
      } else {
        imageInput.value = "";
        helpPanel.hidden = true;
        helpBtn.setAttribute("aria-expanded", "false");
      }
    });

    const thirdBtn = document.getElementById("imgSourceThirdBtn");
    const officialBtn = document.getElementById("imgSourceOfficialBtn");
    const thirdWrap = document.getElementById("imgThirdWrap");
    const officialWrap = document.getElementById("imgOfficialWrap");
    const fileInput = document.getElementById("wishImageFile");
    const uploadStatus = document.getElementById("officialUploadStatus");

    function setImageSource(source) {
      imageSource = source;
      thirdBtn.classList.toggle("active", source === "third");
      officialBtn.classList.toggle("active", source === "official");
      thirdWrap.hidden = source !== "third";
      officialWrap.hidden = source !== "official";
      applyOfficialState();
    }
    thirdBtn.addEventListener("click", () => setImageSource("third"));
    officialBtn.addEventListener("click", () => setImageSource("official"));

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      officialImageUrl = "";
      if (!file) {
        return;
      }
      if (!userIsVip) {
        toast("官方图床上传是 VIP 专属功能");
        fileInput.value = "";
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast("图片要在 5MB 以内");
        fileInput.value = "";
        return;
      }
      officialUploading = true;
      uploadStatus.textContent = "上传中...";
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const token = window.localStorage.getItem("wishwall_user_token") || "";
        const response = await fetch("./api/upload-image", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ dataUrl })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.error || "上传失败");
        }
        officialImageUrl = data.url || "";
        uploadStatus.textContent = data.source === "official" ? "已上传到官方图床 ✓" : "已保存到本站，稍后自动同步到官方图床 ✓";
      } catch (error) {
        uploadStatus.textContent = "";
        toast(error.message || "上传失败");
        fileInput.value = "";
      } finally {
        officialUploading = false;
      }
    });

    helpBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const willShow = helpPanel.hidden;
      helpPanel.hidden = !willShow;
      helpBtn.setAttribute("aria-expanded", String(willShow));
    });

    helpPanel.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    const officialHelpBtn = document.getElementById("officialImageHelpBtn");
    const officialHelpPanel = document.getElementById("officialImageHelp");
    officialHelpBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const willShow = officialHelpPanel.hidden;
      officialHelpPanel.hidden = !willShow;
      officialHelpBtn.setAttribute("aria-expanded", String(willShow));
    });
    officialHelpPanel.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    document.addEventListener("click", (event) => {
      if (!helpPanel.hidden && !imageField.contains(event.target)) {
        helpPanel.hidden = true;
        helpBtn.setAttribute("aria-expanded", "false");
      }
      if (!officialHelpPanel.hidden && !imageField.contains(event.target)) {
        officialHelpPanel.hidden = true;
        officialHelpBtn.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !helpPanel.hidden) {
        helpPanel.hidden = true;
        helpBtn.setAttribute("aria-expanded", "false");
      }
    });
  }

  function initKeyboardLayout() {
    const inputBar = document.getElementById("wishInputBar");
    const focusable = inputBar.querySelectorAll("input, button");

    focusable.forEach((item) => {
      item.addEventListener("focus", () => {
        document.body.classList.add("input-focused");
        updateKeyboardOffset();
      });
      item.addEventListener("blur", () => {
        window.setTimeout(() => {
          if (!inputBar.contains(document.activeElement)) {
            document.body.classList.remove("input-focused");
            document.documentElement.style.setProperty("--keyboard-offset", "0px");
          }
        }, 120);
      });
    });

    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", updateKeyboardOffset);
      window.visualViewport.addEventListener("scroll", updateKeyboardOffset);
    }
  }

  function updateKeyboardOffset() {
    if (!window.visualViewport || !document.body.classList.contains("input-focused")) {
      return;
    }

    const viewport = window.visualViewport;
    const hiddenHeight = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    const offset = window.innerWidth < 768 ? hiddenHeight : 0;
    document.documentElement.style.setProperty("--keyboard-offset", `${Math.round(offset)}px`);
  }

  function initSubmit() {
    const button = document.getElementById("wishSubmitBtn");
    const input = document.getElementById("wishContent");
    const closeButton = document.getElementById("captchaCloseBtn");

    button.addEventListener("click", () => submitWish());
    closeButton.addEventListener("click", hideCaptchaDialog);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitWish().catch((error) => console.error(error));
      }
    });
  }

  async function submitWish(captchaToken = "") {
    const button = document.getElementById("wishSubmitBtn");
    const contentInput = document.getElementById("wishContent");
    const nickInput = document.getElementById("wishNick");
    const imageToggle = document.getElementById("wishImageToggle");
    const imageInput = document.getElementById("wishImageUrl");
    const content = contentInput.value.trim();
    const fileInput = document.getElementById("wishImageFile");
    let doneImage = "";
    if (imageToggle.checked) {
      if (imageSource === "official") {
        if (officialUploading) {
          toast("照片还在上传中，请稍等");
          return;
        }
        if (fileInput && fileInput.files && fileInput.files.length && !officialImageUrl) {
          toast("照片还没上传完成，请重新选择照片");
          return;
        }
        doneImage = officialImageUrl;
      } else {
        doneImage = safeImageUrl(imageInput.value);
      }
    }

    if (!content) {
      toast("写点什么吧");
      return;
    }

    if (["gold", "violet", "mint"].includes(selectedColor) && !userIsVip) {
      if (window.localStorage.getItem("wishwall_user_token")) {
        toast("这个颜色是 VIP 专属颜色，正在带你去积分中心兑换 VIP...");
        window.setTimeout(() => {
          window.location.href = "./points.html";
        }, 900);
      } else {
        toast("这个颜色是 VIP 专属颜色，请先登录并开通 VIP，正在带你去登录...");
        window.setTimeout(() => {
          window.location.href = "./login.html";
        }, 900);
      }
      return;
    }

    if (imageToggle.checked && imageSource === "third" && imageInput.value.trim() && !doneImage) {
      toast("图片地址需要是 https 链接");
      return;
    }

    if (securitySettings.requireLoginToPost && !window.localStorage.getItem("wishwall_user_token")) {
      toast("本站已开启登录后留言，正在带你去登录...");
      window.setTimeout(() => {
        window.location.href = "./login.html";
      }, 700);
      return;
    }

    var captchaActions = securitySettings.captchaActions || {};
    var isLoggedInPoster = Boolean(window.localStorage.getItem("wishwall_user_token"));
    var postCaptchaNeeded = securitySettings.captchaEnabled && (isLoggedInPoster ? captchaActions.postUser !== false : captchaActions.postAnon !== false);

    if (postCaptchaNeeded && !captchaToken) {
      if (securitySettings.captchaProvider === "recaptcha" && securitySettings.recaptchaVersion === "v3") {
        runRecaptchaV3().catch((error) => console.error(error));
      } else {
        showCaptchaDialog().catch((error) => console.error(error));
      }
      return;
    }

    if (captchaSubmitting) {
      return;
    }

    captchaSubmitting = true;
    button.disabled = true;
    button.textContent = "提交中...";

    try {
      const submitHeaders = { "Content-Type": "application/json", Accept: "application/json" };
      const userToken = window.localStorage.getItem("wishwall_user_token");
      if (userToken) {
        submitHeaders.Authorization = `Bearer ${userToken}`;
      }
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: submitHeaders,
        body: JSON.stringify({
          type: types[currentTypeIndex].slug,
          color: selectedColor,
          content,
          nickname: nickInput.value.trim() || "匿名",
          status: types[currentTypeIndex].slug === "wish" ? "doing" : "",
          doneImage,
          captchaToken
        })
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "提交失败");
      }

      contentInput.value = "";
      imageToggle.checked = false;
      imageInput.value = "";
      officialImageUrl = "";
      if (fileInput) {
        fileInput.value = "";
      }
      document.getElementById("officialUploadStatus").textContent = "";
      document.getElementById("wishImageField").hidden = true;
      document.getElementById("wishImageHelp").hidden = true;
      updateCharCounter();
      hideCaptchaDialog();
      toast("发布成功");
      await loadApprovedWishes();
    } catch (error) {
      console.error(error);
      resetCaptchaWidget();
      toast(error.message || "提交失败，请稍后再试");
    } finally {
      button.disabled = false;
      button.textContent = "发布";
      captchaSubmitting = false;
    }
  }

  async function showCaptchaDialog() {
    if (securitySettings.captchaProvider !== "altcha" && !securitySettings.captchaSiteKey) {
      toast("验证码未配置 Site Key");
      return;
    }

    const dialog = document.getElementById("captchaDialog");
    const hint = document.getElementById("captchaDialogHint");
    hint.textContent = securitySettings.captchaHelp || "为了防止刷屏，请先完成验证。";
    dialog.hidden = false;

    try {
      if (securitySettings.captchaProvider === "altcha") {
        await loadAltchaWidget();
        renderAltcha();
      } else if (securitySettings.captchaProvider === "recaptcha") {
        await loadRecaptchaScript("explicit");
        renderRecaptchaV2();
      } else {
        await loadHCaptcha();
        renderHCaptcha();
      }
    } catch (error) {
      console.error(error);
      hint.textContent = "验证码加载失败，请稍后再试（检查网络或 Site Key 配置）。";
      toast("验证码加载失败，请稍后再试");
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

  function renderAltcha() {
    const container = document.getElementById("captchaWidget");
    container.innerHTML = "";
    const widget = document.createElement("altcha-widget");
    widget.setAttribute("challenge", "/api/altcha/challenge");
    widget.setAttribute("configuration", JSON.stringify({ verifyUrl: "/api/altcha/verify" }));
    widget.setAttribute("language", "zh-cn");
    widget.setAttribute("auto", "onload");
    widget.setAttribute("hidefooter", "");
    widget.addEventListener("statechange", (event) => {
      if (event.detail && event.detail.state === "verified" && event.detail.payload) {
        submitWish(event.detail.payload).catch((error) => console.error(error));
      } else if (event.detail && event.detail.state === "error") {
        toast("验证失败，请重试");
      }
    });
    container.appendChild(widget);
  }

  function recaptchaDomain() {
    return securitySettings.recaptchaChina ? "www.recaptcha.net" : "www.google.com";
  }

  let recaptchaScriptLoading = null;
  let recaptchaLoadedMode = "";

  function loadRecaptchaScript(mode) {
    if (window.grecaptcha && recaptchaLoadedMode === mode) {
      return Promise.resolve();
    }
    if (recaptchaScriptLoading) {
      return recaptchaScriptLoading;
    }
    recaptchaScriptLoading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const renderParam = mode === "v3" ? securitySettings.captchaSiteKey : "explicit";
      script.src = `https://${recaptchaDomain()}/recaptcha/api.js?render=${renderParam}`;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        recaptchaLoadedMode = mode;
        resolve();
      };
      script.onerror = reject;
      document.head.appendChild(script);
    });
    return recaptchaScriptLoading;
  }

  function renderRecaptchaV2() {
    const container = document.getElementById("captchaWidget");
    if (!window.grecaptcha || typeof window.grecaptcha.ready !== "function") {
      throw new Error("reCAPTCHA API not ready");
    }
    // api.js "onload" fires before the API is fully initialized; render
    // must wait for grecaptcha.ready or it throws and leaves a blank box.
    window.grecaptcha.ready(() => {
      try {
        if (captchaWidgetId !== null && captchaRenderedWith === "recaptcha") {
          window.grecaptcha.reset(captchaWidgetId);
          return;
        }
        captchaWidgetId = window.grecaptcha.render(container, {
          sitekey: securitySettings.captchaSiteKey,
          callback: (token) => {
            submitWish(token).catch((error) => console.error(error));
          },
          "expired-callback": () => {
            toast("验证码已过期，请重新验证");
          },
          "error-callback": () => {
            toast("验证码验证出错，请重试");
          }
        });
        captchaRenderedWith = "recaptcha";
      } catch (error) {
        console.error(error);
        const hint = document.getElementById("captchaDialogHint");
        if (hint) {
          hint.textContent = "验证码加载失败，请检查 Site Key 是否为 v2 版本，或刷新页面重试。";
        }
      }
    });
  }

  async function runRecaptchaV3() {
    if (!securitySettings.captchaSiteKey) {
      toast("验证码未配置 Site Key");
      return;
    }
    try {
      await loadRecaptchaScript("v3");
      window.grecaptcha.ready(() => {
        window.grecaptcha
          .execute(securitySettings.captchaSiteKey, { action: "submit" })
          .then((token) => submitWish(token))
          .catch((error) => {
            console.error(error);
            toast("验证码验证出错，请重试");
          });
      });
    } catch (error) {
      console.error(error);
      toast("验证码加载失败，请稍后再试");
    }
  }

  function hideCaptchaDialog() {
    const dialog = document.getElementById("captchaDialog");
    dialog.hidden = true;
    resetCaptchaWidget();
  }

  function resetCaptchaWidget() {
    if (captchaWidgetId === null) {
      return;
    }
    if (captchaRenderedWith === "recaptcha" && window.grecaptcha) {
      window.grecaptcha.reset(captchaWidgetId);
    } else if (window.hcaptcha) {
      window.hcaptcha.reset(captchaWidgetId);
    }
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
    const container = document.getElementById("captchaWidget");

    if (captchaWidgetId !== null) {
      window.hcaptcha.reset(captchaWidgetId);
      return;
    }

    captchaWidgetId = window.hcaptcha.render(container, {
      sitekey: securitySettings.captchaSiteKey,
      callback: (token) => {
        submitWish(token).catch((error) => console.error(error));
      },
      "expired-callback": () => {
        toast("验证码已过期，请重新验证");
      },
      "error-callback": () => {
        toast("验证码验证出错，请重试");
      }
    });
    captchaRenderedWith = "hcaptcha";
  }

  function typeLabel(slug) {
    const type = types.find((item) => item.slug === slug);
    return type ? type.displayName : slug;
  }

  function statusText(status) {
    if (status === "doing") {
      return "进行中";
    }
    if (status === "done") {
      return "已达成";
    }
    return "";
  }

  function formatDate(dateText) {
    const date = new Date(dateText);
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function nextCardZ() {
    zCounter = zCounter >= 9000 ? 300 : zCounter + 1;
    return zCounter;
  }

  let safeBrowsingOn = false;
  let userIsVip = false;
  let imageSource = "third";
  let officialImageUrl = "";
  let officialUploading = false;

  async function loadSafeBrowsing() {
    const token = window.localStorage.getItem("wishwall_user_token");
    if (!token) {
      applyVipColorLocks();
      applyOfficialState();
      return;
    }
    try {
      const response = await fetch("./api/auth/me", {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
      });
      const data = await response.json().catch(() => ({}));
      safeBrowsingOn = Boolean(response.ok && data.user && data.user.safeBrowsing);
      userIsVip = Boolean(response.ok && data.user && data.user.isVip);
    } catch (error) {
      safeBrowsingOn = false;
      userIsVip = false;
    }
    applyVipColorLocks();
    applyOfficialState();
  }

  function applyOfficialState() {
    const fileInput = document.getElementById("wishImageFile");
    const status = document.getElementById("officialUploadStatus");
    if (!fileInput || !status) {
      return;
    }
    fileInput.disabled = !userIsVip;
    if (!userIsVip && !officialImageUrl) {
      status.textContent = "官方图床上传是 VIP 专属功能，开通 VIP 后可用。";
    } else if (userIsVip && !officialImageUrl && !officialUploading) {
      status.textContent = "";
    }
  }

  function applyVipColorLocks() {
    document.querySelectorAll(".wish-color-dot[data-vip='1']").forEach((dot) => {
      dot.classList.toggle("locked", !userIsVip);
    });
  }

  // With Safe Browsing on, never load an image straight from a
  // third-party host: prefer the official-host mirror, and relay
  // anything not yet mirrored through this site.
  function displayImageUrl(wish) {
    const raw = String(wish.doneImage || "");
    const url = safeImageUrl(raw);
    if (!url || !safeBrowsingOn) {
      return url;
    }
    try {
      if (new URL(url).hostname === "tc.guoshengsheng.eu.org") {
        return url;
      }
    } catch (error) {
      return url;
    }
    if (wish.doneImageMirror) {
      return wish.doneImageMirror;
    }
    return `./api/img-proxy?u=${encodeURIComponent(raw)}`;
  }

  function safeImageUrl(value) {
    if (!value) {
      return "";
    }

    try {
      const url = new URL(value, window.location.origin);
      return url.origin === window.location.origin || url.protocol === "https:" ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  function toast(message) {
    const toastEl = document.getElementById("wishToast");
    toastEl.textContent = message;
    toastEl.classList.add("show");
    window.clearTimeout(toastEl.timer);
    toastEl.timer = window.setTimeout(() => {
      toastEl.classList.remove("show");
    }, 2200);
  }

  function seedWishes() {
    const now = Date.now();
    const rows = [
      ["我爱你💕～", "Love", "love", "pink", ""],
      ["我爱你💕～", "Love", "love", "green", "doing"],
      ["一定要出人头地啊 各位", "柠檬D-", "wish", "green", ""],
      ["音乐播放器！！！单独插件，非常需要！！！", "Beibing", "feedback", "green", ""],
      ["她好像确实不会来了，但明天还是要好好吃饭。", "夏天永远不会消失", "wish", "blue", ""],
      ["要勇敢一点，我们不会比今天更年轻了。", "RyanJenkins", "feedback", "blue", ""]
    ];

    return rows.map((row, index) => ({
      id: `demo-${index}`,
      content: row[0],
      nickname: row[1],
      type: row[2],
      color: row[3],
      status: row[4],
      createdAt: new Date(now - (index % 7) * 86400000).toISOString(),
      doneNote: "",
      doneImage: "",
      aiReply: "",
      position: null,
      z: 200 + index
    }));
  }
})();
