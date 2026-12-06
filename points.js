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

  function $(id) {
    return document.getElementById(id);
  }

  function showMsg(id, message) {
    var el = $(id);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  var state = null;

  async function loadState() {
    var response = await fetch("./api/points", { headers: headers });
    if (response.status === 401) {
      window.location.href = "./login.html";
      return;
    }
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      showMsg("pointsError", data.error || "读取积分失败");
      return;
    }
    state = data;
    render();
  }

  async function postAction(payload) {
    var response = await fetch("./api/points", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json" }, headers),
      body: JSON.stringify(payload)
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      throw new Error(data.error || "操作失败");
    }
    return data;
  }

  function render() {
    if (!state) return;
    $("pointsValue").textContent = state.points;
    if (state.isVip) {
      $("vipStatus").textContent = "VIP · 到期 " + new Date(state.vipUntil).toLocaleDateString();
    } else {
      $("vipStatus").textContent = "未开通";
    }
    var btn = $("checkinBtn");
    if (state.checkedToday) {
      btn.disabled = true;
      btn.textContent = "今日已签到 ✓";
      $("checkinNote").textContent = "今天已经签到，明天再来。每天签到可获得 " + state.checkinPoints + " 积分。";
    } else {
      btn.disabled = false;
      btn.textContent = "签到 +" + state.checkinPoints + " 积分";
      $("checkinNote").textContent = "每天签到可获得 " + state.checkinPoints + " 积分，签到按北京时间计算。";
    }

    var checkins = $("checkinList");
    checkins.innerHTML = "";
    (state.checkins || []).slice(0, 7).forEach(function (entry) {
      var p = document.createElement("p");
      p.className = "account-note";
      p.textContent = entry.day + " 签到 +" + entry.points;
      checkins.appendChild(p);
    });

    var mall = $("mallList");
    mall.innerHTML = "";
    (state.items || []).forEach(function (item) {
      var row = document.createElement("div");
      row.className = "mall-row";
      var info = document.createElement("div");
      var name = document.createElement("strong");
      name.textContent = item.name;
      var price = document.createElement("p");
      price.className = "account-note";
      price.textContent = item.price + " 积分" + (state.points < item.price ? "（还差 " + (item.price - state.points) + " 积分）" : "");
      info.appendChild(name);
      info.appendChild(price);
      var button = document.createElement("button");
      button.type = "button";
      button.className = "auth-code-btn";
      button.textContent = "兑换";
      button.disabled = state.points < item.price;
      button.addEventListener("click", async function () {
        button.disabled = true;
        showMsg("pointsError", "");
        showMsg("pointsOk", "");
        try {
          var data = await postAction({ action: "redeem", itemId: item.id });
          state = data;
          render();
          showMsg("pointsOk", "兑换成功：" + item.name + "，VIP 到期时间 " + new Date(data.vipUntil).toLocaleDateString());
        } catch (error) {
          showMsg("pointsError", error.message);
          button.disabled = false;
        }
      });
      row.appendChild(info);
      row.appendChild(button);
      mall.appendChild(row);
    });

    var logs = $("pointLogList");
    logs.innerHTML = "";
    var entries = state.logs || [];
    $("pointLogEmpty").hidden = entries.length > 0;
    entries.forEach(function (log) {
      var p = document.createElement("p");
      p.className = "account-note";
      p.textContent = new Date(log.createdAt).toLocaleString() + " · " + log.reason + " " + (log.delta > 0 ? "+" : "") + log.delta;
      logs.appendChild(p);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadState().catch(function (error) { console.error(error); });
    $("redeemCodeBtn").addEventListener("click", async function () {
      var input = $("redeemCodeInput");
      var code = input.value.trim();
      if (!code) {
        showMsg("pointsError", "请输入兑换码");
        return;
      }
      var btn = $("redeemCodeBtn");
      btn.disabled = true;
      showMsg("pointsError", "");
      showMsg("pointsOk", "");
      try {
        var data = await postAction({ action: "redeem-code", code: code });
        state = data;
        render();
        input.value = "";
        showMsg("pointsOk", data.message || "兑换成功");
      } catch (error) {
        showMsg("pointsError", error.message);
      } finally {
        btn.disabled = false;
      }
    });
    $("checkinBtn").addEventListener("click", async function () {
      var btn = $("checkinBtn");
      btn.disabled = true;
      showMsg("pointsError", "");
      showMsg("pointsOk", "");
      try {
        var data = await postAction({ action: "checkin" });
        state = data;
        render();
        showMsg("pointsOk", "签到成功，+" + data.gained + " 积分");
      } catch (error) {
        showMsg("pointsError", error.message);
        btn.disabled = false;
      }
    });
  });
})();
