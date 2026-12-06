// Shared VIP / points constants and helpers.
//
// VIP is time-based: users.vip_until holds an ISO timestamp (empty =
// never had VIP). Points live in users.points; every change is
// recorded in point_logs. Check-in uses the Asia/Shanghai calendar
// day, since that is where the site's visitors are.
const CHECKIN_POINTS = 10;

const MALL_ITEMS = [
  { id: "vip7", name: "VIP 7 天", days: 7, price: 70 },
  { id: "vip30", name: "VIP 30 天", days: 30, price: 200 },
  { id: "vip365", name: "VIP 365 天", days: 365, price: 1500 }
];

const VIP_COLORS = ["gold", "violet", "mint"];

// Pinning one of your own wishes to the top of the wall stack is
// bought with points, per wish, for a fixed duration.
const PIN_ITEMS = [
  { days: 1, price: 10 },
  { days: 7, price: 50 },
  { days: 30, price: 150 }
];

function isVip(user) {
  if (!user || !user.vip_until) {
    return false;
  }
  return new Date(user.vip_until).getTime() > Date.now();
}

function shanghaiDay(date) {
  return (date || new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

function extendVip(currentUntil, days) {
  const now = Date.now();
  const base = currentUntil && new Date(currentUntil).getTime() > now ? new Date(currentUntil).getTime() : now;
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString();
}

module.exports = { CHECKIN_POINTS, MALL_ITEMS, VIP_COLORS, PIN_ITEMS, isVip, shanghaiDay, extendVip };
