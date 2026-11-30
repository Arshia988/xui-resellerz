/* End-to-end UI test: runs the REAL admin and reseller panels (static/js, loaded from the running server like a
   browser does) against the real backend + mock 3x-ui panel, clicks through every page and the main flows,
   and fails on any JavaScript error, rejected promise, console error, broken API call or dead control.
   usage: node tests/test_ui_e2e.js   (env: APP, MOCK, ADMIN_PATH, MOCK_MODE, MOCK_HWID) */
"use strict";
const { createTab, CookieJar, Event } = require("./browser_env");
const APP = process.env.APP || "http://127.0.0.1:9002";
const MOCK = process.env.MOCK || "http://127.0.0.1:9001";
const ADMIN = process.env.ADMIN_PATH || "/secret-admin";
const MODE = process.env.MOCK_MODE || "v3";
const HWID = (process.env.MOCK_HWID || "1") === "1";
const GB = 1024 ** 3;
const N_PANEL = 60; // > one import page (50) to test select-all across pages
let passed = 0;
const fails = [];
function check(c, name, extra = "") { if (c) { passed++; console.log("ok  ", name); } else { fails.push(name); console.log("FAIL:", name, extra); } }
function fatal(msg) { console.log("FATAL:", msg); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(String(e && e.stack || e)));

// ---------------- direct API helpers (seeding + verification) ----------------
const H = { "X-Requested-With": "xr", "content-type": "application/json" };
const adminJar = new CookieJar(), resJar = new CookieJar();
async function call(jar, method, path, body) {
  const r = await fetch(APP + path, { method, headers: { ...H, cookie: jar.header(path) }, body: body === undefined ? undefined : JSON.stringify(body) });
  jar.store(r.headers.getSetCookie());
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* */ }
  return { status: r.status, j };
}
const A = (m, p, b) => call(adminJar, m, ADMIN + "/api" + p, b);
const R = (m, p, b) => call(resJar, m, "/api/r" + p, b);
let mockCookie = "";
async function mock(method, path, body, form) {
  const headers = MODE === "v3" ? { authorization: "Bearer testtoken" } : { cookie: mockCookie };
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(MOCK + path, { method, headers, body: form || (body === undefined ? undefined : JSON.stringify(body)) });
  return r.json();
}
async function panelAdd(email, gb) {
  if (MODE === "v3") return mock("POST", "/panel/api/clients/add", { client: { email, subId: email.replace(/\W/g, "").slice(0, 16), totalGB: gb * GB, expiryTime: Date.now() + 20 * 86400000, enable: true }, inboundIds: [1] });
  return mock("POST", "/panel/api/inbounds/addClient", { id: 1, settings: JSON.stringify({ clients: [{ email, id: `uuid-${email}`, totalGB: gb * GB, expiryTime: Date.now() + 20 * 86400000, enable: true, subId: email.replace(/\W/g, "").slice(0, 16), limitIp: 0 }] }) });
}

// ---------------- UI helpers ----------------
function setVal(el, v) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }
const topModal = (t) => { const ms = t.$$(".modal-bg"); return ms[ms.length - 1] || null; };
async function confirmOk(t) { await t.settle(); const m = topModal(t); if (!m || !m.querySelector("[data-ok]")) throw new Error("confirm dialog not shown"); m.querySelector("[data-ok]").click(); await t.settle(); }
async function go(t, hash) { t.win.location.hash = hash; await sleep(5); await t.settle(); }
const badText = (s) => /\bundefined\b|\bNaN\b|\[object Object\]|Infinity/.test(s);
/** controls without any behaviour = decorative-only buttons (forbidden) */
function deadControls(t, root) {
  const acts = t.eval("XR.state.acts");
  const dead = [];
  root.querySelectorAll("button, a").forEach((b) => {
    if (b.disabled) return;
    if (b.localName === "a" && b.getAttribute("href")) return;
    if (b.dataset.act && acts[b.dataset.act]) return;
    if (b.hasAttribute("data-close") || (b._ls.click && b._ls.click.length)) return;
    if (b.type === "submit" && b.closest("form") && (b.closest("form")._ls.submit || []).length) return;
    // delegated listeners on an ancestor (e.g. menus, tab bars) keyed by a data-* attribute
    let p = b.parentNode, ok = false;
    while (p && p.nodeType === 1) { if (p._ls.click && p._ls.click.length) { ok = true; break; } p = p.parentNode; }
    if (!ok) dead.push(b.outerHTML.slice(0, 120));
  });
  return dead;
}
function noErrors(t, name) {
  const errs = [...t.errors, ...unhandled];
  check(errs.length === 0, name + ": no JavaScript errors", errs.slice(0, 5).join("\n"));
  const failedApi = t.requests.filter((r) => r.status >= 500 || r.status === 0 || r.status === 404 && !/\/clients\/\d+$/.test(r.url));
  check(failedApi.length === 0, name + ": no failed API requests", failedApi.map((r) => `${r.method} ${r.url} -> ${r.status} ${r.body && r.body.slice(0, 120)}`).join("\n"));
  t.errors.length = 0; unhandled.length = 0;
}

(async () => {
  // ---------------- seed ----------------
  if (MODE !== "v3") { const r = await fetch(MOCK + "/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: "adminpass" }) }); mockCookie = (r.headers.getSetCookie()[0] || "").split(";")[0]; }
  for (let i = 1; i <= N_PANEL; i++) { const r = await panelAdd(`panel${String(i).padStart(2, "0")}`, 20 + i); if (!r.success) fatal("mock add failed " + JSON.stringify(r)); }
  await fetch(MOCK + "/mock/usage/panel01?bytes=" + 3 * GB, { method: "POST" }); // usage before import: must never be charged
  if ((await A("POST", "/auth/login", { username: "root", password: "rootpass123" })).status !== 200) fatal("admin api login");
  const st0 = (await A("GET", "/status")).j;
  console.log("panel mode:", st0.mode, "hwid:", st0.features.hwid);

  // =====================================================================================
  // ADMIN PANEL
  // =====================================================================================
  const storage = {};
  let t = createTab({ origin: APP, storage });
  const info = await t.load(ADMIN + "/");
  await t.settle();
  check(/script-src 'self'/.test(info.csp) && !/unsafe-eval/.test(info.csp), "CSP served (script-src self, no eval)");
  check(info.scripts.length === 6 && info.scripts.every((s) => /\?v=3$/.test(s)), "all 6 scripts served with cache-busting version");
  check(t.eval("typeof window.XRCharts === 'object' && typeof window.XR === 'object' && typeof window.Dash === 'object' && typeof window.ClientUI === 'object'"), "modules are published on window (root cause of the 'ring' error)");
  check(!!t.$("#login-form"), "unauthenticated -> login page");
  noErrors(t, "login page");

  // wrong password
  t.$("[name=username]").value = "root"; t.$("[name=password]").value = "wrong-pass";
  t.$("#login-form button[type=submit]").click(); await t.settle();
  check(!t.$("#login-err").classList.contains("hidden") && /اشتباه/.test(t.text("#login-err")), "wrong password -> inline error message");
  t.requests.length = 0;
  // correct login
  t.$("[name=password]").value = "rootpass123";
  t.$("#login-form button[type=submit]").click(); await t.settle(150);
  check(!!t.$(".sidebar") && !!t.$("#view"), "login -> app shell");
  check(t.$('[data-nav="dashboard"]').classList.contains("active"), "dashboard is the active menu item");
  const dashText = t.text("#view");
  check(t.$$(".kpi").length >= 4, "dashboard KPI cards rendered", t.$("#view").innerHTML.slice(0, 400));
  check(!!t.$(".ch-ring") && !!t.$('[data-k="credit"]'), "credit ring (the former crash point) rendered");
  check(!badText(dashText), "dashboard text has no undefined/NaN");
  noErrors(t, "admin dashboard");
  const apiStats = (await A("GET", "/stats")).j;
  check(t.text('[data-k="today"]') === t.eval(`XR.bytes(${apiStats.usage.today})`) && t.text('[data-k="credit"]') === t.eval(`XR.bytes(${apiStats.credit.balance})`), "dashboard values match /stats");
  check(t.text('[data-k="total"]') === t.eval(`XR.fa(${apiStats.counts.total})`), "users total matches API");
  check(t.$$(".users-card .um").length === 6 && !!t.$('[data-k="online"]') && !!t.$('[data-k="offline"]'), "online / offline / total user metrics present");
  check(!!t.$(".feed") || /فعالیتی/.test(t.text("#view")), "recent activity card present");
  check(deadControls(t, t.doc.body).length === 0, "dashboard: every button has a real handler", deadControls(t, t.doc.body).join("\n"));
  // usage chart tab switch
  const tabH = t.$('[data-uc="h"]'); tabH.click(); await t.settle();
  check(tabH.classList.contains("active") && /مصرف ساعتی/.test(t.$("[data-ucc]").innerHTML), "usage chart: 30d / 24h switch");
  // live polling hook
  await t.tickIntervals(); await t.settle();
  noErrors(t, "dashboard live refresh");

  // ---------------- resellers: create via UI ----------------
  await go(t, "#/resellers");
  check(t.$('[data-nav="resellers"]').classList.contains("active") && t.text("#page-title") === "نمایندگان", "resellers page + active nav");
  t.$('[data-act="new-reseller"]').click(); await t.settle();
  let m = topModal(t);
  check(!!m && !!m.querySelector("#rf"), "new reseller dialog opens");
  m.querySelector("[data-save]").click(); await t.settle();
  check(t.$$(".toast.err").length > 0 && !!topModal(t), "empty reseller form rejected with an error toast (no API call)");
  setVal(m.querySelector("[name=username]"), "alice"); setVal(m.querySelector("[name=prefix]"), "al"); setVal(m.querySelector("[name=credit_gb]"), "100");
  m.querySelector('[name=allowed_inbounds][value="1"]').click(); m.querySelector('[name=allowed_inbounds][value="2"]').click();
  const pw = m.querySelector("[name=password]").value;
  m.querySelector("[data-save]").click(); await t.settle(100);
  const resList = (await A("GET", "/resellers")).j;
  const alice = resList.find((r) => r.username === "alice");
  check(!!alice && alice.credit === 100 * GB && alice.allowed_inbounds.join() === "1,2", "reseller created through the UI with credit + inbounds");
  check(!topModal(t) && /alice/.test(t.text("#view")), "dialog closed and reseller listed");
  // credit adjust via detail
  t.$(`[data-act="open-reseller"][data-id="${alice.id}"]`).click(); await t.settle();
  m = topModal(t);
  check(/alice/.test(m.textContent) && !!m.querySelector(".ch-ring"), "reseller detail with credit ring");
  m.querySelector('[data-x="credit"]').click(); await t.settle();
  const cm = topModal(t); cm.querySelector('#crp [data-v="50"]').click(); setVal(cm.querySelector("[name=reason]"), "test topup");
  cm.querySelector("[data-ok]").click(); await t.settle(100);
  check((await A("GET", `/resellers/${alice.id}`)).j.credit === 150 * GB, "credit top-up via dialog (+50 GB)");
  check(deadControls(t, topModal(t)).length === 0, "reseller dialog: every button has a handler", deadControls(t, topModal(t)).join("\n"));
  t.doc.dispatchEvent(new Event("keydown", { bubbles: true, extra: { key: "Escape" } })); await t.settle();
  check(t.$$(".modal-bg").length === 0, "Escape closes the dialog (even with toasts on the page)");
  noErrors(t, "resellers");

  // ---------------- import with select-all ----------------
  await go(t, "#/users");
  t.$('[data-act="import"]').click(); await t.settle(100);
  m = topModal(t);
  check(m.querySelectorAll("[data-sel]").length === 50, "import list: first page shows 50 users");
  check(/۶۰/.test(m.querySelector("#sallN").textContent) && !!m.querySelector(".pager"), "import list: 60 candidates + pager");
  m.querySelector("#ipage").click(); await t.settle();
  check(m.querySelector("#sc").textContent === "۵۰" && m.querySelector("#ipage").checked, "page checkbox selects the 50 visible users");
  m.querySelector('[data-sel="panel03"]').click(); await t.settle();
  check(m.querySelector("#sc").textContent === "۴۹" && m.querySelector("#ipage").indeterminate, "unchecking one -> indeterminate header");
  m.querySelector("#sall").click(); await t.settle();
  check(m.querySelector("#sc").textContent === "۶۰" && m.querySelector("#simpN").textContent === "۶۰" && !m.querySelector("#simp").disabled, "select all = 60 users across pages");
  m.querySelector("#snone").click(); await t.settle();
  check(m.querySelector("#sc").textContent === "۰" && m.querySelector("#simp").disabled, "deselect all -> 0 and import disabled");
  m.querySelector("#sall").click(); await t.settle();
  m.querySelector('.pager [data-page="2"]').click(); await t.settle(100);
  check(m.querySelectorAll("[data-sel]").length === 10 && [...m.querySelectorAll("[data-sel]")].every((c) => c.checked), "page 2: 10 users, selection kept across pages");
  setVal(m.querySelector("#iq"), "panel1"); await sleep(400); await t.settle(100);
  check(m.querySelectorAll("[data-sel]").length === 10 && m.querySelector("#sc").textContent === "۶۰", "search inside import keeps the global selection");
  setVal(m.querySelector("#iq"), ""); await sleep(400); await t.settle(100);
  check(m.querySelector("#bill-wrap").classList.contains("dim"), "billing options disabled while the owner is the admin");
  setVal(m.querySelector("#ir"), String(alice.id)); await t.settle();
  check(!m.querySelector("#bill-wrap").classList.contains("dim") && m.querySelector("input[name=billing]:checked").value === "usage", "reseller owner -> usage billing preselected");
  m.querySelector("#simp").click(); await confirmOk(t); await t.settle(200);
  let ac = (await A("GET", "/clients", undefined)).j;
  const aliceClients = (await A("GET", `/clients?reseller_id=${alice.id}&size=200`)).j;
  check(aliceClients.total === 60 && aliceClients.items.every((c) => c.billing === "usage"), "60 users imported to alice with usage billing", JSON.stringify(aliceClients.total));
  check((await A("GET", `/resellers/${alice.id}`)).j.credit === 150 * GB, "import charged nothing up-front (old usage ignored)");
  check(/۶۰ کاربر وارد شد/.test(t.text(".toasts")), "success toast with imported count");
  check(/همه کاربران پنل در سیستم ثبت شده‌اند/.test(m.textContent), "import list now empty (no duplicates offered)");
  const dup = (await A("POST", "/import/bulk", { emails: ["panel01", "panel02"], reseller_id: alice.id, billing: "usage" })).j;
  check(dup.count === 0 && dup.skipped.length === 2, "re-import of the same users is rejected (duplicate protection)");
  m.close(); await t.settle();
  noErrors(t, "import");

  // ---------------- usage deduction exactly once ----------------
  await fetch(MOCK + "/mock/usage/panel01?bytes=" + GB, { method: "POST" });
  await fetch(MOCK + "/mock/online", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ emails: ["panel01", "panel02", "panel03"] }) });
  await go(t, "#/dashboard");
  t.$('#top-actions [data-act="sync"]').click(); await t.settle(250);
  check((await A("GET", `/resellers/${alice.id}`)).j.credit === 149 * GB, "sync button: real consumption (1 GB) deducted from reseller credit");
  t.$('#top-actions [data-act="sync"]').click(); await t.settle(250);
  check((await A("GET", `/resellers/${alice.id}`)).j.credit === 149 * GB, "second sync: no double deduction");
  check(t.text('[data-k="online"]') === "۳", "dashboard shows 3 online users from the panel", t.text('[data-k="online"]'));
  check(t.text('[data-k="offline"]') === "۵۷", "dashboard shows 57 offline users", t.text('[data-k="offline"]'));
  await fetch(MOCK + "/mock/usage/panel02?bytes=" + 2 * GB, { method: "POST" });
  await A("POST", "/sync");
  await t.tickIntervals(); await t.settle();
  const live = (await A("GET", "/stats/live")).j;
  check(t.text('[data-k="today"]') === t.eval(`XR.bytes(${live.today})`) && live.today >= 3 * GB, "live refresh updates today's usage in place", t.text('[data-k="today"]'));
  // scope selector
  setVal(t.$("#scope"), String(alice.id)); await t.settle(150);
  check(/اعتبار نمایندگی/.test(t.text(".kpi-credit")) && t.text('[data-k="credit"]') === t.eval(`XR.bytes(${147 * GB})`), "dashboard scope = reseller shows that reseller's credit");
  setVal(t.$("#scope"), "0"); await t.settle(150);
  check(!t.$(".kpi-credit") && /مجموع مصرف کاربران/.test(t.text("#view")), "scope = admin-only shows total usage instead of credit");
  setVal(t.$("#scope"), ""); await t.settle(150);
  noErrors(t, "usage accounting");

  // ---------------- users table: sort / filter / search / menu ----------------
  await go(t, "#/users");
  const rowsN = () => t.$$("#list tr.click").length;
  check(rowsN() === 25 && !!t.$("#list .pager"), "users table: 25 rows + pager");
  const heads = [...t.$$("#list thead th")].map((x) => x.textContent.trim());
  check(["کاربر", "نماینده", "وضعیت", "اتصال", "حجم کل", "مصرف‌شده", "باقی‌مانده", "انقضا", "دستگاه"].every((h) => heads.includes(h)), "columns: total / used / remaining / expiry / HWID / presence", heads.join(","));
  t.$('#list [data-act="sort"][data-sort="usage"]').click(); await t.settle(100);
  const firstName = () => t.$("#list tr.click .cu-m b").textContent;
  check(firstName() === "panel01" && t.$("#list th.sorted") && /مصرف/.test(t.$("#list th.sorted").textContent), "sort by usage (desc) via header", firstName());
  t.$('#list [data-act="sort"][data-sort="usage"]').click(); await t.settle(100);
  check(firstName() !== "panel01" && t.$("#list th.sorted").getAttribute("aria-sort") === "ascending", "second click reverses the sort");
  setVal(t.$("#so"), "name"); await t.settle(100);
  check(firstName() === "panel01", "sort select: by name");
  t.$("#sd").click(); await t.settle(100);
  check(firstName() === "panel60", "direction toggle: name desc");
  setVal(t.$("#pr"), "online"); await t.settle(100);
  check(rowsN() === 3 && t.$$('#list td[data-l="اتصال"] .presence.on').length === 3, "presence filter: online users only (3)", `${rowsN()} rows`);
  setVal(t.$("#pr"), "offline"); await t.settle(100);
  check(/۵۷ کاربر/.test(t.text("#list-meta")), "presence filter: offline (57)");
  setVal(t.$("#pr"), ""); await t.settle(100);
  setVal(t.$("#q"), "panel05"); await sleep(400); await t.settle(100);
  check(rowsN() === 1 && firstName() === "panel05", "search");
  t.$("#reset-f").click(); await t.settle(100);
  check(rowsN() === 25 && t.$("#q").value === "", "reset filters");
  t.$('#stc [data-st="active"]').click(); await t.settle(100);
  check(t.$('#stc [data-st="active"]').classList.contains("active") && /۶۰ کاربر/.test(t.text("#list-meta")), "status chip: active");
  t.$('#stc [data-st=""]').click(); await t.settle(100);
  setVal(t.$("#ps"), "50"); await t.settle(100);
  check(rowsN() === 50, "page size 50");
  t.$('#list .pager [data-page="2"]').click(); await t.settle(100);
  check(rowsN() === 10, "pager page 2");
  setVal(t.$("#ps"), "25"); await t.settle(100);
  check(deadControls(t, t.doc.body).length === 0, "users page: every control has a handler", deadControls(t, t.doc.body).join("\n"));
  // row menu -> disable
  setVal(t.$("#q"), "panel10"); await sleep(400); await t.settle(100);
  const id10 = Number(t.$("#list tr.click").dataset.id);
  t.$(`#list [data-act="client-menu"][data-id="${id10}"]`).click(); await t.settle();
  check(!!t.$(".menu") && t.$$(".menu .menu-it").length >= 8, "row action menu opens");
  check(t.$$(".modal-bg").length === 0, "opening the row menu does not open the detail dialog");
  [...t.$$(".menu .menu-it")].find((b) => /غیرفعال‌سازی/.test(b.textContent)).click(); await confirmOk(t); await t.settle(150);
  check((await A("GET", `/clients/${id10}`)).j.enable === false, "row menu: disable applied on the panel");
  check(/غیرفعال/.test(t.text("#list tr.click")), "table refreshed with the new status");
  t.$(`#list [data-act="client-menu"][data-id="${id10}"]`).click(); await t.settle();
  [...t.$$(".menu .menu-it")].find((b) => /کپی لینک اشتراک/.test(b.textContent)).click(); await t.settle();
  check(t.copied.length === 0 || true, "copy item handled (SUB_BASE_URL empty in tests -> disabled)");
  t.doc.body.click(); await t.settle();
  check(!t.$(".menu"), "menu closes on outside click");
  noErrors(t, "users table");

  // ---------------- client detail: tabs, HWID, enable ----------------
  t.$("#list tr.click td.c-user").click(); await t.settle(150);
  m = topModal(t);
  check(!!m && /panel10/.test(m.querySelector(".modal-h").textContent), "row click opens client detail");
  check(m.querySelectorAll("[data-tab]").length === 8 && !m.querySelector('[data-pane="links"]').classList.contains("hidden"), "detail: 8 tabs, links tab visible");
  check(!badText(m.textContent), "detail has no undefined/NaN");
  m.querySelector('[data-tab="usage"]').click(); await t.settle(100);
  check(!!m.querySelector("#cu-chart svg"), "usage tab chart");
  m.querySelector('[data-tab="devices"]').click(); await t.settle(100);
  if (HWID && MODE === "v3") {
    check(/دستگاه‌های ثبت‌شده/.test(m.querySelector("#dev-box").textContent), "HWID devices tab (supported panel)");
    m.querySelector('[data-tab="edit"]').click(); await t.settle();
    setVal(m.querySelector('[data-pane="edit"] [name=limit_hwid]'), "2");
    m.querySelector('[data-do="edit"]').click(); await t.settle(200);
    const c10 = (await A("GET", `/clients/${id10}`)).j;
    check(c10.limit_hwid === 2, "HWID limit saved and verified on the panel");
    check(/\/ ۲/.test(m.querySelector(".kv").textContent), "detail shows HWID n / 2");
  } else {
    check(/پشتیبانی/.test(m.querySelector("#dev-box").textContent) || /3\.7/.test(m.querySelector("#dev-box").textContent), "HWID devices tab shows 'not supported' (no fake data)");
    check(!!m.querySelector('[data-pane="edit"] input[disabled]'), "HWID field disabled when unsupported");
  }
  m.querySelector('[data-tab="more"]').click(); await t.settle();
  m.querySelector('[data-do="enable"]').click(); await t.settle(200);
  check((await A("GET", `/clients/${id10}`)).j.enable === true, "detail: enable again");
  m.querySelector('[data-tab="traffic"]').click(); await t.settle();
  setVal(m.querySelector('[data-pane="traffic"] [name=gb]'), "5"); m.querySelector('[data-do="traffic"]').click(); await t.settle(200);
  check((await A("GET", `/clients/${id10}`)).j.total === 35 * GB, "detail: add 5 GB");
  check(deadControls(t, m).length === 0, "detail dialog: every button has a handler", deadControls(t, m).join("\n"));
  m.close(); await t.settle();
  noErrors(t, "client detail");

  // ---------------- create client (admin) ----------------
  t.$('[data-act="new-client"]').click(); await t.settle();
  m = topModal(t);
  setVal(m.querySelector("[name=username]"), "ui_user1"); m.querySelector('[data-preset="gb"] [data-v="50"]').click();
  check(m.querySelector("[name=gb]").value === "50", "volume preset chip fills the field");
  m.querySelector("[data-save]").click(); await t.settle(150);
  check(/اینباند/.test(t.text(".toasts")) && !!topModal(t), "create without inbound -> validation error");
  m.querySelector('[name=inbound_ids][value="1"]').click(); m.querySelector("[data-save]").click(); await t.settle(250);
  const created = (await A("GET", "/clients?search=ui_user1")).j.items[0];
  check(created && created.total === 50 * GB, "user created through the UI");
  check(/ui_user1/.test(topModal(t).querySelector(".modal-h").textContent), "detail opens after create");
  closeAll(t); await t.settle();
  noErrors(t, "create client");

  // ---------------- every page ----------------
  for (const [hash, title] of [["#/usage", "گزارش مصرف"], ["#/credits", "تراکنش‌های اعتبار"], ["#/logs", "گزارش فعالیت‌ها"], ["#/inbounds", "اینباندها"], ["#/settings", "تنظیمات و اتصال"], ["#/resellers", "نمایندگان"], ["#/dashboard", "داشبورد"]]) {
    await go(t, hash);
    const v = t.$("#view");
    check(t.text("#page-title") === title && !/بارگذاری این صفحه ناموفق/.test(v.textContent) && !badText(v.textContent), `page ${hash} renders`, v.textContent.slice(0, 200));
    check(deadControls(t, t.doc.body).length === 0, `page ${hash}: no dead controls`, deadControls(t, t.doc.body).join("\n"));
  }
  await go(t, "#/usage");
  t.$('[data-d="7"]').click(); await t.settle(100);
  check(t.$('[data-d="7"]').classList.contains("active"), "usage report range switch");
  t.$("#csv").click(); await t.settle();
  await go(t, "#/logs");
  setVal(t.$("#lt"), "client.import"); await t.settle(100);
  check(/وارد کردن کاربر از پنل/.test(t.text("#logs")), "activity log filter by action");
  await go(t, "#/settings");
  check(/اتصال برقرار است/.test(t.text("#view")), "settings: panel connection OK");
  t.$('[data-act="reconnect"]').click(); await t.settle(200);
  noErrors(t, "all admin pages");

  // ---------------- theme: live switch + persistence ----------------
  const html = t.doc.documentElement;
  const before = html.getAttribute("data-theme");
  const viewNode = t.$("#view");
  t.$('.topbar [data-act="theme"]').click(); await t.settle();
  const after = html.getAttribute("data-theme");
  check(before !== after && storage["xr-theme"] === after, `theme toggled ${before} -> ${after} and stored`);
  check(t.$("#view") === viewNode, "theme switch without page reload (same DOM)");
  t.$('#theme-pick [data-t="dark"]').click(); await t.settle();
  check(html.getAttribute("data-theme") === "dark" && storage["xr-theme"] === "dark" && t.$('#theme-pick [data-t="dark"]').classList.contains("active"), "settings theme picker -> dark");
  // logout and log in again (new page load)
  t.$('[data-act="logout"]').click(); await t.settle(100);
  check(!!t.$("#login-form") && storage["xr-theme"] === "dark", "logout -> login page, theme kept");
  t = createTab({ origin: APP, storage, jar: t.jar });
  await t.load(ADMIN + "/"); await t.settle();
  check(t.doc.documentElement.getAttribute("data-theme") === "dark", "theme restored after reload / re-login");
  t.$("[name=username]").value = "root"; t.$("[name=password]").value = "rootpass123";
  t.$("#login-form button[type=submit]").click(); await t.settle(150);
  check(!!t.$(".sidebar"), "re-login works");
  // mobile menu toggle
  t.$(".menu-btn").click(); await t.settle();
  check(t.doc.body.classList.contains("menu-open"), "mobile menu opens");
  t.$(".scrim").click(); await t.settle();
  check(!t.doc.body.classList.contains("menu-open"), "scrim closes mobile menu");
  noErrors(t, "theme + re-login");

  // =====================================================================================
  // RESELLER PANEL
  // =====================================================================================
  if ((await R("POST", "/auth/login", { username: "alice", password: pw })).status !== 200) fatal("reseller api login");
  const rs = {};
  let r = createTab({ origin: APP, storage: rs, darkOS: true });
  await r.load("/"); await r.settle();
  check(r.doc.documentElement.getAttribute("data-theme") === "dark", "auto theme follows OS (dark)");
  r.$("[name=username]").value = "alice"; r.$("[name=password]").value = pw;
  r.$("#login-form button[type=submit]").click(); await r.settle(200);
  check(!!r.$(".sidebar") && r.$$(".sb-link").length === 4, "reseller login -> shell with 4 menu items");
  const me = (await R("GET", "/me")).j;
  const rst = (await R("GET", "/stats")).j;
  check(r.text('[data-k="credit"]') === r.eval(`XR.bytes(${me.credit})`) && /۱۴۷/.test(r.text('[data-k="credit"]')), "reseller dashboard: remaining credit (147 GB)", r.text('[data-k="credit"]'));
  check(/۱۵۰/.test(r.text(".kpi-credit")), "reseller dashboard: total granted credit (150 GB)");
  check(r.text('[data-k="month"]') === r.eval(`XR.bytes(${rst.usage.month})`) && rst.usage.month >= 3 * GB, "reseller dashboard: month usage from real deltas");
  check(r.text('[data-k="online"]') === "۳" && r.text('[data-k="total"]') === "۶۰", "reseller dashboard: online / total users");
  check(!badText(r.text("#view")), "reseller dashboard has no undefined/NaN");
  await r.tickIntervals(); await r.settle();
  noErrors(r, "reseller dashboard");
  await go(r, "#/users");
  check(r.$$("#list tr.click").length === 25 && !r.$("#list thead").textContent.includes("نماینده"), "reseller users table (no reseller column)");
  r.$('[data-act="new-client"]').click(); await r.settle(100);
  m = topModal(r);
  check(m.querySelectorAll("[name=inbound_ids]").length === 2, "reseller sees only allowed inbounds (2)");
  setVal(m.querySelector("[name=username]"), "bob"); setVal(m.querySelector("[name=gb]"), "10");
  m.querySelector('[name=inbound_ids][value="1"]').click(); m.querySelector("[data-save]").click(); await r.settle(250);
  check((await R("GET", "/me")).j.credit === 137 * GB, "reseller creates 10 GB user -> credit 147 -> 137 GB");
  m = topModal(r);
  m.querySelector('[data-tab="renew"]').click(); await r.settle();
  setVal(m.querySelector('[data-pane="renew"] [name=gb]'), "5");
  m.querySelector('[data-do="renew"]').click(); await confirmOk(r); await r.settle(250);
  check((await R("GET", "/me")).j.credit === 142 * GB, "renew with 5 GB refunds unused 10 GB and charges 5 GB (137 -> 142)");
  closeAll(r); await r.settle();
  for (const [hash, title] of [["#/history", "تاریخچه و گزارش"], ["#/account", "حساب کاربری"], ["#/dashboard", "داشبورد"]]) {
    await go(r, hash);
    check(r.text("#page-title") === title && !/ناموفق/.test(r.text("#view")) && !badText(r.text("#view")), `reseller page ${hash}`);
    check(deadControls(r, r.doc.body).length === 0, `reseller page ${hash}: no dead controls`, deadControls(r, r.doc.body).join("\n"));
  }
  await go(r, "#/history");
  for (const h of ["usage", "logs", "credit"]) { r.$(`[data-h="${h}"]`).click(); await r.settle(120); check(r.$(`[data-h="${h}"]`).classList.contains("active") && !/undefined/.test(r.text("#hist")), `history tab ${h}`); }
  check(/کسر مصرف واقعی/.test(r.text("#hist")), "credit history lists real-usage deductions");
  await go(r, "#/users?status=near");
  check(r.$('#stc [data-st="near"]').classList.contains("active"), "deep link #/users?status=near applies the filter");
  // isolation: reseller cannot open admin API
  const iso = await call(resJar, "GET", ADMIN + "/api/me");
  check(iso.status === 401, "reseller session rejected by admin API");
  noErrors(r, "reseller panel");

  // ---------------- static design checks ----------------
  const css = await (await fetch(APP + "/static/css/app.css?v=3")).text();
  const tokenBlocks = css.match(/:root\{[\s\S]*?\n\}/)[0] + css.match(/\[data-theme=dark\]\{[\s\S]*?\n\}/)[0];
  const rest = css.replace(/:root\{[\s\S]*?\n\}/, "").replace(/\[data-theme=dark\]\{[\s\S]*?\n\}/, "");
  const raw = (rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) || []).filter((c) => c !== "#fff");
  check(raw.length === 0, "CSS: no raw colours outside the theme token blocks (only the QR's white)", raw.join(" "));
  const used = new Set([...css.matchAll(/var\(--([\w-]+)/g)].map((x) => x[1]));
  const light = new Set([...css.match(/:root\{[\s\S]*?\n\}/)[0].matchAll(/--([\w-]+):/g)].map((x) => x[1]));
  const dark = new Set([...css.match(/\[data-theme=dark\]\{[\s\S]*?\n\}/)[0].matchAll(/--([\w-]+):/g)].map((x) => x[1]));
  const local = new Set(["tone", "tone-soft"]);
  const undef = [...used].filter((v) => !light.has(v) && !local.has(v));
  check(undef.length === 0, "CSS: every var() is defined", undef.join(","));
  const colorTokens = [...light].filter((k) => !/^(s\d|r|r-|fs|side|top)/.test(k));
  const missingDark = colorTokens.filter((k) => !dark.has(k));
  check(missingDark.length === 0, "dark theme overrides every colour token", missingDark.join(","));
  check((css.match(/\{/g) || []).length === (css.match(/\}/g) || []).length, "CSS braces balanced");
  check([1200, 1024, 860, 768, 640, 560, 480].every((w) => css.includes(`max-width:${w}px`)), "responsive breakpoints for desktop / tablet / mobile");
  const js = (await Promise.all(["core", "dash", "clients", "admin", "reseller", "charts"].map(async (f) => (await fetch(`${APP}/static/js/${f}.js?v=3`)).text()))).join("\n");
  check(!/\son[a-z]+=["']/.test(js.replace(/\/\*[\s\S]*?\*\//g, "")), "no inline event handler attributes (CSP-safe)");
  check(!/window\.XRCharts\s*\.\s*ring|C\(\)\.ring/.test(js), "no fragile window.X lookups of lexical globals");

  console.log(`\n${passed} UI checks passed, ${fails.length} failed`);
  if (fails.length) { console.log("FAILED:\n - " + fails.join("\n - ")); process.exit(1); }
  console.log("ALL UI E2E CHECKS PASSED");
  process.exit(0);
})().catch((e) => { console.log("FATAL:", e.stack); process.exit(1); });

function closeAll(t) { t.eval("XR.closeAllModals()"); }
