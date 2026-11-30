/* Frontend logic + rendering test (node, no browser): runs the real static/js files in a sandbox with a
   minimal DOM stub, renders dashboards/tables/charts from REAL API responses captured by test_features.py,
   and writes the HTML to $OUT for the well-formedness check (tests/check_html.py).
   usage: node tests/test_frontend.js <fixtures-dir> <out-dir> */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const [FX, OUT] = process.argv.slice(2);
const JS = path.join(__dirname, "..", "static", "js");
let passed = 0;
function check(c, name) { if (!c) { console.log("FAIL:", name); process.exit(1); } passed++; console.log("ok  ", name); }
const fx = (n) => JSON.parse(fs.readFileSync(path.join(FX, n + ".json"), "utf8"));
fs.mkdirSync(OUT, { recursive: true });

// ---------------- sandbox with a minimal DOM ----------------
function makeContext(storage, darkOS = false) {
  const attrs = {};
  const listeners = {};
  const el = () => ({ innerHTML: "", style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] });
  const document = {
    hidden: false, documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] },
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    createElement: el, body: el(), title: "",
  };
  const ctx = {
    console, Intl, Date, Math, JSON, Number, String, Set, Map, Array, Object, Promise, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval,
    document, location: { pathname: "/x/", hash: "" },
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } },
    matchMedia: () => ({ matches: darkOS, addEventListener() {} }),
    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    dispatchEvent: (e) => (listeners[e.type] || []).forEach((f) => f(e)),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ctx.__attrs = attrs;
  return ctx;
}
// scripts are executed exactly like classic <script> tags: NO globals are injected. Modules must publish
// themselves on window (window.XR / XRCharts / Dash / ClientUI) - the previous harness injected them, which hid
// the production crash "Cannot read properties of undefined (reading 'ring')".
const load = (ctx, f) => vm.runInContext(fs.readFileSync(path.join(JS, f), "utf8"), ctx, { filename: f });

// ---------------- theme: persists across reloads / logout+login ----------------
const store = {};
let c1 = makeContext(store);
load(c1, "theme.js");
check(c1.__attrs["data-theme"] === "light" && c1.XRTheme.get() === "auto", "default theme follows OS (light)");
check(makeContext({}, true) && (() => { const c = makeContext({}, true); load(c, "theme.js"); return c.__attrs["data-theme"] === "dark"; })(), "default theme follows OS (dark)");
c1.XRTheme.toggle();
check(c1.__attrs["data-theme"] === "dark" && store["xr-theme"] === "dark", "toggle -> dark, stored");
const c2 = makeContext(store); // new page load (e.g. after logout and login again)
load(c2, "theme.js");
check(c2.__attrs["data-theme"] === "dark", "dark theme restored on next page load");
c2.XRTheme.set("auto");
check(store["xr-theme"] === "auto", "auto preference stored");
const src = ["core.js", "dash.js", "clients.js", "admin.js", "reseller.js"].map((f) => fs.readFileSync(path.join(JS, f), "utf8")).join("\n");
check(!/localStorage\.(removeItem|clear)/.test(src), "logout never clears the theme preference");

// ---------------- load UI code ----------------
const ctx = makeContext({});
load(ctx, "theme.js"); load(ctx, "charts.js"); load(ctx, "core.js"); load(ctx, "dash.js"); load(ctx, "clients.js");
const { XR, ClientUI, Dash, XRCharts } = ctx;
check(XR && ClientUI && Dash && XRCharts, "scripts load and publish themselves on window");

// formatting
check(XR.bytes(1024 ** 3) === "۱ گیگ" && XR.bytes(null) === "نامحدود", "bytes formatting");
check(XR.bytes(1536 * 1024 ** 2, true) === "۱٫۵G", "short bytes (axis)");
check(XR.speed(2 * 1024 ** 2).includes("مگ"), "speed formatting");

// ---------------- selection model (import dialog) ----------------
const s = XR.Selection();
const page1 = ["a", "b"], all = ["a", "b", "c", "d", "e"];
page1.forEach((k) => s.add(k));
check(s.size() === 2 && s.pageState(page1) === "all" && s.pageState(["c", "d"]) === "none", "select page");
s.addAll(all);
check(s.size() === 5, "select all across pages");
s.removeAll(page1);
check(s.size() === 3 && s.pageState(page1) === "none" && s.pageState(["b", "c"]) === "some", "deselect one page keeps others");
s.toggle("a", true); s.toggle("c", false);
check(s.has("a") && !s.has("c") && s.size() === 3, "single toggle");
s.addAll(["a", "a", "d"]);
check(s.size() === 3, "duplicates impossible in selection");
s.keepOnly(["a", "x"]);
check(s.values().join() === "a", "already-imported users drop out of the selection");
s.clear();
check(s.size() === 0, "clear selection");

// ---------------- charts ----------------
const zero = XRCharts.bars([{ label: "1", value: 0 }, { label: "2", value: 0 }], {});
check(zero.includes("ch-empty") && !zero.includes("NaN"), "empty bar chart shows placeholder, no NaN");
const b = XRCharts.bars([{ label: "a", value: 5 }, { label: "b", value: 10 }], { fmt: String });
check(/height="[\d.]+"/.test(b) && !b.includes("NaN") && !b.includes("Infinity"), "bar chart numbers valid");
check(XRCharts.niceMax(7) === 10 && XRCharts.niceMax(0) === 1 && XRCharts.niceMax(230) === 250, "axis scaling");
check(XRCharts.line([{ value: 1 }], {}).includes("ch-empty"), "line chart with <2 points shows placeholder");
const ln = XRCharts.line([{ value: 1 }, { value: 3 }, { value: 2 }], { fmt: String });
check(ln.includes("ch-line") && !ln.includes("NaN"), "line chart");
const dn = XRCharts.donut([{ label: "x", value: 2, cls: "c1" }, { label: "y", value: 0, cls: "c2" }], { center: "2" });
check((dn.match(/class="seg s\d"/g) || []).length === 1, "donut skips empty segments");
check(XRCharts.ring(150).includes("100%") && XRCharts.ring(-5).includes("0%"), "ring clamps 0..100");

// ---------------- render with real API data ----------------
const write = (n, html) => fs.writeFileSync(path.join(OUT, n + ".html"), html);
const st = fx("stats_reseller");
const kp = Dash.kpis(st), ch = Dash.body(st).html;
check(kp.includes('data-k="speed"') && kp.includes('data-k="today"') && kp.includes('data-k="credit"') && ch.includes('data-k="online"') && ch.includes('data-k="offline"'), "reseller KPI cards + users card with live hooks");
check(kp.includes(XR.bytes(st.usage.today)) && kp.includes(XR.bytes(st.usage.month)) && kp.includes(XR.bytes(st.credit.balance)), "KPI values come from the API");
check(ch.includes("مصرف کاربران") && ch.includes("۲۴ ساعت") && ch.includes("وضعیت حساب‌ها") && ch.includes("فعالیت‌های اخیر"), "chart + activity cards");
check(!/NaN|undefined|Infinity/.test(kp + ch), "no NaN/undefined in dashboard");
const todayBar = st.daily[st.daily.length - 1];
check(ch.includes(XR.bytes(todayBar.bytes)), "today's bar tooltip matches API daily value");
write("dash_reseller", kp + ch);
const sa = fx("stats_admin");
const akp = Dash.kpis(sa, { credit: false }) + Dash.body(sa).html;
check(!/NaN|undefined|Infinity/.test(akp), "admin dashboard renders");
write("dash_admin", akp);
const sr = fx("stats_admin_res");
write("dash_admin_res", Dash.kpis(sr, { credit: true }) + Dash.body(sr).html);

// live in-place update
const nodes = {};
const root = { querySelector: (q) => { const k = q.match(/data-k="(\w+)"/)[1]; return (nodes[k] = nodes[k] || { innerHTML: "" }); } };
const live = fx("live");
Dash.applyLive(root, live);
check(nodes.today.innerHTML === XR.bytes(live.today) && nodes.speed.innerHTML === XR.speed(live.live.bps), "live widgets update in place");

// users table
const cl = fx("clients").items;
const t = ClientUI.table(cl);
check((t.match(/<tr class="click"/g) || []).length === cl.length, "users table rows");
check(t.includes("dot on") === cl.some((c) => c.online === true) && t.includes("dot off"), "online / offline indicators");
check(!/NaN|undefined/.test(t), "table has no NaN/undefined");
write("table_reseller", t);
const ta = ClientUI.table(fx("clients_admin").items, { showReseller: true });
check(/<th class="c-reseller">نماینده<\/th>/.test(ta), "admin table shows reseller column");
write("table_admin", ta);
check(XR.presence({ online: null }).includes("dot unk") && XR.presence({ online: null }).includes("نامشخص"), "unknown status shown as unknown (not guessed)");
check(XR.hwidBadge({ limit_hwid: 2, hwid_count: 2 }).includes("hw full") && XR.hwidBadge({ limit_hwid: 0, hwid_count: -1 }).includes("بدون محدودیت"), "HWID badge states");
check(XR.hwidBadge({ limit_hwid: 3, hwid_count: -1 }).includes("?<"), "unknown device count shown as ?");
const pc = fx("panel_clients");
check(Array.isArray(pc.emails) && pc.emails.length === pc.total, "import list: emails cover every page");

console.log(`\nALL ${passed} FRONTEND CHECKS PASSED`);
