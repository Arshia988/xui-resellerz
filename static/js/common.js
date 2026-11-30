/* Shared UI helpers for admin & reseller panels (vanilla JS, CSP-safe: no inline handlers). */
"use strict";
const XR = (() => {
  const GB = 1024 ** 3, DAY = 86400000;
  const state = { base: "", onAuthFail: null, acts: {}, timers: [], features: {} };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fa = (n) => Number(n || 0).toLocaleString("fa-IR");
  function bytes(b, short = false) {
    if (b === null || b === undefined) return "نامحدود";
    b = Number(b);
    const abs = Math.abs(b);
    const f = (v, d) => v.toLocaleString("fa-IR", { maximumFractionDigits: d });
    if (abs >= 1024 ** 4) return f(b / 1024 ** 4, 2) + (short ? "T" : " ترابایت");
    if (abs >= GB) return f(b / GB, short ? 1 : 2) + (short ? "G" : " گیگ");
    if (abs >= 1024 ** 2) return f(b / 1024 ** 2, short ? 0 : 1) + (short ? "M" : " مگ");
    if (abs >= 1024) return f(b / 1024, 0) + (short ? "K" : " کیلو");
    return fa(b) + (short ? "" : " بایت");
  }
  const speed = (bps) => (bps >= 1024 ? bytes(bps) + "/ث" : fa(Math.round(bps || 0)) + " بایت/ث");
  const dfmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit" });
  const dtfmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const dayfmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { month: "short", day: "numeric" });
  const hourfmt = new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" });
  const date = (ms) => (ms ? dfmt.format(new Date(ms)) : "-");
  const datetime = (ms) => (ms ? dtfmt.format(new Date(ms)) : "-");
  const dayLabel = (iso) => dayfmt.format(new Date(iso + "T12:00:00"));
  const hourLabel = (ms) => hourfmt.format(new Date(ms));
  function ago(ms) {
    if (!ms) return "هرگز";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "لحظاتی پیش";
    if (s < 3600) return fa(Math.floor(s / 60)) + " دقیقه پیش";
    if (s < 86400) return fa(Math.floor(s / 3600)) + " ساعت پیش";
    if (s < 86400 * 30) return fa(Math.floor(s / 86400)) + " روز پیش";
    return date(ms);
  }
  function expiryText(c) {
    if (!c.expiry_ms) return "نامحدود";
    if (c.expiry_ms < 0) return fa(Math.round(-c.expiry_ms / DAY)) + " روز (از اولین اتصال)";
    const d = (c.expiry_ms - Date.now()) / DAY;
    if (d <= 0) return "منقضی شده";
    if (d < 1) return fa(Math.max(1, Math.round(d * 24))) + " ساعت";
    return fa(Math.floor(d)) + " روز";
  }

  // ---------------- icons (stroke icons, 24x24) ----------------
  const P = {
    dash: "M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z", users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
    store: "M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8M10 21v-5h4v5", plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
    list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01", cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2", chart: "M3 3v18h18M7 15l4-4 3 3 5-6", bolt: "M13 2L3 14h9l-1 8 10-12h-9z",
    sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
    moon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z", menu: "M3 12h18M3 6h18M3 18h18", x: "M18 6L6 18M6 6l12 12", plus: "M12 5v14M5 12h14",
    search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
    wallet: "M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4M18 12a2 2 0 0 0 0 4h4v-4z", calendar: "M3 4h18v18H3zM16 2v4M8 2v4M3 10h18",
    today: "M12 8v4l3 3M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0", activity: "M22 12h-4l-3 9L9 3l-3 9H2", check: "M20 6L9 17l-5-5", userx: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M17 8l5 5M22 8l-5 5",
    wifi: "M5 12.55a11 11 0 0 1 14 0M1.4 9a16 16 0 0 1 21.2 0M8.5 16.1a6 6 0 0 1 7 0M12 20h.01", phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01",
    download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3", upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
    refresh: "M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15", trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
    info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01", alert: "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
    link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7", box: "M21 16V8l-9-5-9 5v8l9 5zM3.3 7L12 12l8.7-5M12 22V12",
  };
  const icon = (n, cls = "") => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] || P.info}"/></svg>`;

  const STATUS = {
    active: ["فعال", "b-ok"], disabled: ["غیرفعال", "b-gray"], expired: ["منقضی", "b-bad"], depleted: ["اتمام حجم", "b-bad"],
    onhold: ["در انتظار اتصال", "b-info"], missing: ["حذف‌شده از پنل", "b-warn"], locked: ["قفل (تعلیق)", "b-warn"],
    hold: ["توقف: اتمام اعتبار", "b-warn"], suspended: ["مسدود", "b-bad"],
  };
  const badge = (st, near) => {
    const [t, c] = STATUS[st] || [st, "b-gray"];
    return `<span class="badge ${c}">${t}</span>` + (near && st === "active" ? ` <span class="badge b-warn">رو به اتمام</span>` : "");
  };
  function presence(c, withText = true) {
    if (c.online === true) return `<span class="presence on" title="آنلاین (طبق پنل ثنایی)"><span class="dot on"></span>${withText ? "آنلاین" : ""}</span>`;
    if (c.online === false) return `<span class="presence" title="آخرین اتصال: ${esc(datetime(c.last_online))}"><span class="dot off"></span>${withText ? `<span class="muted">${esc(c.last_online ? ago(c.last_online) : "آفلاین")}</span>` : ""}</span>`;
    return `<span class="presence" title="وضعیت اتصال از پنل دریافت نشده"><span class="dot unk"></span>${withText ? `<span class="muted">نامشخص</span>` : ""}</span>`;
  }
  function hwidBadge(c) {
    if (!c.limit_hwid) return `<span class="hw muted">${c.hwid_count > 0 ? fa(c.hwid_count) + " دستگاه" : "بدون محدودیت"}</span>`;
    const n = c.hwid_count >= 0 ? c.hwid_count : null;
    const full = n !== null && n >= c.limit_hwid;
    return `<span class="hw ${full ? "full" : ""}" title="دستگاه‌های ثبت‌شده / سقف">${icon("phone", "sm")}${n === null ? "?" : fa(n)}/${fa(c.limit_hwid)}</span>`;
  }
  function usageBar(used, total) {
    if (!total) return `<div class="usage"><span class="small num">${bytes(used)} / نامحدود</span><div class="bar"><i style="width:0"></i></div></div>`;
    const p = Math.min(100, (used / total) * 100);
    const cls = p >= 100 ? "bad" : p >= 85 ? "warn" : "";
    return `<div class="usage"><span class="small num">${bytes(used)} / ${bytes(total)}</span><div class="bar ${cls}"><i style="width:${p.toFixed(1)}%"></i></div></div>`;
  }

  // ---------------- api ----------------
  async function api(path, opts = {}) {
    const init = { method: opts.method || "GET", headers: { "X-Requested-With": "xr" }, credentials: "same-origin" };
    if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
    let url = state.base + path;
    if (opts.params) {
      const q = new URLSearchParams();
      Object.entries(opts.params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") q.set(k, v); });
      const s = q.toString(); if (s) url += "?" + s;
    }
    let r;
    try { r = await fetch(url, init); } catch (e) { throw new Error("ارتباط با سرور برقرار نشد"); }
    let data = null;
    try { data = await r.json(); } catch (e) { /* empty */ }
    if (r.status === 401 && !opts.noAuthRedirect && state.onAuthFail) { stopTimers(); state.onAuthFail(); throw new Error((data && data.detail) || "نیاز به ورود"); }
    if (!r.ok) throw new Error((data && data.detail) || `خطا (${r.status})`);
    return data;
  }

  // ---------------- timers (auto refresh; cleared on navigation / logout / hidden tab) ----------------
  function every(fn, ms) {
    let busyNow = false;
    const id = setInterval(async () => {
      if (document.hidden || busyNow) return;
      busyNow = true;
      try { await fn(); } catch (e) { /* keep polling */ } finally { busyNow = false; }
    }, ms);
    state.timers.push(id);
    return id;
  }
  function stopTimers() { state.timers.forEach(clearInterval); state.timers = []; }

  // ---------------- toast / modal ----------------
  function toast(msg, type = "") {
    let box = document.querySelector(".toasts");
    if (!box) { box = document.createElement("div"); box.className = "toasts"; box.setAttribute("role", "status"); document.body.appendChild(box); }
    const t = document.createElement("div"); t.className = "toast " + type; t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), type === "err" ? 6000 : 3200);
  }
  function modal(title, body, { wide = false, foot = "" } = {}) {
    const bg = document.createElement("div"); bg.className = "modal-bg";
    bg.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true"><div class="modal-h"><h3>${title}</h3><button class="btn icon ghost sm" data-close aria-label="بستن">${icon("x")}</button></div><div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ""}</div>`;
    bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-close]")) close(); });
    const onKey = (e) => { if (e.key === "Escape" && document.querySelector(".modal-bg:last-of-type") === bg) close(); };
    document.addEventListener("keydown", onKey);
    const closers = [];
    function close() { bg.remove(); document.removeEventListener("keydown", onKey); closers.forEach((f) => f()); if (!document.querySelector(".modal-bg")) document.body.style.overflow = ""; }
    document.body.appendChild(bg);
    document.body.style.overflow = "hidden";
    bg.close = close;
    bg.onClose = (f) => closers.push(f);
    bg.body = bg.querySelector(".modal-b");
    return bg;
  }
  function confirmBox(text, { okText = "تایید", danger = false } = {}) {
    return new Promise((res) => {
      const m = modal("تایید عملیات", `<p style="margin:0">${text}</p>`, { foot: `<button class="btn ${danger ? "danger" : "primary"}" data-ok>${okText}</button><button class="btn ghost" data-close>انصراف</button>` });
      let done = false;
      m.querySelector("[data-ok]").addEventListener("click", () => { done = true; m.close(); res(true); });
      m.onClose(() => { if (!done) res(false); });
    });
  }
  async function busy(btn, fn) {
    const old = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spin"></span>`; }
    try { return await fn(); }
    catch (e) { toast(e.message, "err"); throw e; }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = old; } }
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } finally { ta.remove(); }
    }
    toast("کپی شد", "ok");
  }
  function formData(form) {
    const o = {};
    form.querySelectorAll("[name]").forEach((el) => {
      const n = el.name;
      if (el.type === "checkbox" && el.dataset.multi !== undefined) { (o[n] = o[n] || []); if (el.checked) o[n].push(Number(el.value)); }
      else if (el.type === "checkbox") o[n] = el.checked;
      else if (el.type === "radio") { if (el.checked) o[n] = el.value; }
      else if (el.type === "number") o[n] = el.value === "" ? null : Number(el.value);
      else o[n] = el.value;
    });
    return o;
  }
  function downloadCSV(name, rows) {
    const csv = "\ufeff" + rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---------------- delegated actions ----------------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const fn = state.acts[t.dataset.act];
    if (fn) { e.preventDefault(); fn(t, e); }
  });
  const on = (name, fn) => { state.acts[name] = fn; };

  // ---------------- theme toggle ----------------
  const themeIcon = () => (window.XRTheme && XRTheme.current() === "dark" ? icon("sun") : icon("moon"));
  const themeBtn = (cls = "") => `<button class="btn icon ghost ${cls}" data-act="theme" title="تغییر تم روشن / تاریک" aria-label="تغییر تم">${themeIcon()}</button>`;
  on("theme", () => { if (window.XRTheme) XRTheme.toggle(); });
  window.addEventListener("xr-theme", () => document.querySelectorAll('[data-act="theme"]').forEach((b) => { b.innerHTML = themeIcon(); }));

  // ---------------- shell / router ----------------
  function shell({ brand, subtitle, nav, user }) {
    document.body.innerHTML = `
    <div class="layout">
      <aside class="sidebar" aria-label="منو">
        <div class="brand"><div class="logo">${icon("bolt")}</div><div>${esc(brand)}<small>${esc(subtitle)}</small></div></div>
        <nav class="nav">${nav.map((n) => n.sec ? `<div class="sec">${esc(n.sec)}</div>` : `<a href="#/${n.id}" data-nav="${n.id}">${icon(n.icon)}<span>${n.title}</span></a>`).join("")}</nav>
        <div class="side-foot"><div class="user-chip"><div class="avatar">${esc((user || "?").slice(0, 1).toUpperCase())}</div><div style="min-width:0"><div class="xs muted">وارد شده با</div><div class="bold ltr" style="overflow:hidden;text-overflow:ellipsis">${esc(user)}</div></div></div>
          <div class="btn-row">${themeBtn()}<button class="btn sm ghost" style="flex:1" data-act="logout">${icon("logout", "sm")}خروج</button></div></div>
      </aside>
      <div class="overlay" data-act="menu"></div>
      <main class="main">
        <div class="topbar"><div class="tl"><button class="btn icon ghost menu-btn" data-act="menu" aria-label="منو">${icon("menu")}</button><h1 id="page-title"></h1></div><div class="tr"><div id="top-actions" class="btn-row"></div>${themeBtn("top-theme")}</div></div>
        <div class="content" id="view"></div>
      </main>
    </div>`;
    on("menu", () => document.body.classList.toggle("menu-open"));
    if (window.XRCharts) XRCharts.bindTips(document);
  }
  function router(routes, def) {
    async function go() {
      stopTimers();
      const id = (location.hash.replace(/^#\//, "").split("?")[0]) || def;
      const r = routes[id] || routes[def];
      document.body.classList.remove("menu-open");
      document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (routes[id] ? id : def)));
      document.getElementById("page-title").textContent = r.title;
      document.title = r.title + " · " + (state.brand || "پنل نمایندگی");
      document.getElementById("top-actions").innerHTML = "";
      const view = document.getElementById("view");
      view.innerHTML = `<div class="loading"><span class="spin"></span></div>`;
      try { await r.render(view); } catch (e) { view.innerHTML = `<div class="alert bad">${icon("alert")}${esc(e.message)}</div>`; }
    }
    window.addEventListener("hashchange", go);
    go();
    return go;
  }
  function loginPage({ brand, subtitle, onSubmit }) {
    stopTimers();
    document.body.innerHTML = `<div class="login-wrap"><div class="login-theme">${themeBtn()}</div><div class="card login">
      <div class="brand"><div class="logo">${icon("bolt")}</div><div>${esc(brand)}<small>${esc(subtitle)}</small></div></div>
      <form class="form" id="login-form" autocomplete="on">
        <label class="f">نام کاربری<input type="text" name="username" required autocomplete="username" class="ltr" autofocus></label>
        <label class="f">رمز عبور<input type="password" name="password" required autocomplete="current-password" class="ltr"></label>
        <button class="btn primary" type="submit">ورود</button>
      </form></div></div>`;
    const f = document.getElementById("login-form");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = f.querySelector("button[type=submit]");
      await busy(btn, () => onSubmit(formData(f))).catch(() => {});
    });
  }
  function pager(total, page, size, act) {
    const pages = Math.max(1, Math.ceil(total / size));
    if (pages <= 1) return "";
    return `<div class="pager"><button class="btn sm ghost" data-act="${act}" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>قبلی</button>
      <span class="small muted">صفحه ${fa(page)} از ${fa(pages)} (${fa(total)} مورد)</span>
      <button class="btn sm ghost" data-act="${act}" data-page="${page + 1}" ${page >= pages ? "disabled" : ""}>بعدی</button></div>`;
  }
  const statCard = (label, value, sub = "", cls = "", ico = "", extra = "") => `<div class="card stat ${cls}"><div class="top"><span class="label">${label}</span>${ico ? `<span class="ico">${icon(ico)}</span>` : ""}</div><span class="value num">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ""}${extra}</div>`;
  const emptyBox = (t, ico = "box") => `<div class="empty">${icon(ico)}<span>${t}</span></div>`;

  /** Selection model used by the import dialog: survives paging/search, supports select-all over every page. */
  function Selection() {
    const set = new Set();
    return {
      has: (k) => set.has(k), add: (k) => set.add(k), remove: (k) => set.delete(k), toggle: (k, v) => (v ?? !set.has(k)) ? set.add(k) : set.delete(k),
      addAll: (ks) => ks.forEach((k) => set.add(k)), removeAll: (ks) => ks.forEach((k) => set.delete(k)), clear: () => set.clear(),
      size: () => set.size, values: () => [...set], keepOnly: (ks) => { const keep = new Set(ks); [...set].forEach((k) => { if (!keep.has(k)) set.delete(k); }); },
      pageState: (ks) => { const n = ks.filter((k) => set.has(k)).length; return n === 0 ? "none" : n === ks.length ? "all" : "some"; },
    };
  }

  return { GB, DAY, state, esc, fa, bytes, speed, date, datetime, dayLabel, hourLabel, ago, expiryText, badge, presence, hwidBadge, usageBar, api, every, stopTimers, toast, modal, confirmBox, busy, copy, formData, downloadCSV, on, shell, router, loginPage, pager, statCard, emptyBox, icon, themeBtn, Selection, STATUS };
})();

/* ---------- Dashboard widgets shared by both panels ---------- */
const Dash = (() => {
  const { esc, fa, bytes, speed, dayLabel, hourLabel, statCard, icon } = XR;
  const C = () => window.XRCharts;
  const fmtAxis = (v) => bytes(v, true);

  function liveSeries(live) { return (live.series || []).map((p) => ({ value: p.bps, label: hourLabel(p.t), t: p.t })); }

  function kpis(s, { credit = true } = {}) {
    const u = s.usage, k = s.counts, lv = s.live;
    const cr = s.credit;
    const pct = cr && cr.granted > 0 ? Math.max(0, (cr.balance / cr.granted) * 100) : (cr && cr.balance > 0 ? 100 : 0);
    const creditCard = credit && cr ? `<div class="card stat"><div class="top"><span class="label">اعتبار حجمی نمایندگی</span><span class="ico">${icon("wallet")}</span></div>
        <div class="credit"><div class="chart" style="width:86px;flex:none" data-k="ring">${C().ring(pct, { size: 86, stroke: 9 })}</div>
        <div class="meta"><span class="big num" data-k="credit">${bytes(cr.balance)}</span><span class="sub">باقی‌مانده از ${bytes(cr.granted)} اختصاص‌یافته</span>
        <span class="sub">مصرف‌شده از اعتبار: ${bytes(cr.spent)}</span></div></div></div>` : "";
    return `<div class="grid g-4">
      ${creditCard}
      ${statCard(`مصرف لحظه‌ای ${lv.fresh ? '<span class="pulse" title="زنده"></span>' : ""}`, `<span data-k="speed">${speed(lv.bps)}</span>`, `میانگین بازه آخرین همگام‌سازی (${fa(Math.round((lv.interval_ms || s.sync_interval * 1000) / 1000))} ثانیه)`, "hero", "activity", `<div class="spark chart" data-k="spark">${C().line(liveSeries(lv), { axis: false, height: 42 })}</div>`)}
      ${statCard("مصرف امروز", `<span data-k="today">${bytes(u.today)}</span>`, `از ساعت ۰۰:۰۰ (${esc(u.timezone)})`, "info", "today")}
      ${statCard("مصرف این ماه", `<span data-k="month">${bytes(u.month)}</span>`, `از ${XR.date(new Date(u.month_start + "T12:00:00").getTime())} · تقویم ${u.calendar === "jalali" ? "شمسی" : "میلادی"}`, "violet", "calendar")}
      ${credit && cr ? "" : statCard("مجموع مصرف کاربران", bytes(u.current_total), "طبق شمارنده‌های فعلی پنل", "teal", "chart")}
    </div>
    <div class="grid g-4 section">
      ${statCard("کل کاربران", fa(k.total), `${fa(k.usage_billed)} کاربر با کسر مصرف واقعی`, "", "users")}
      ${statCard("کاربران فعال", fa(k.active), `${fa(k.near)} رو به اتمام`, "ok", "check")}
      ${statCard("کاربران غیرفعال", fa(k.inactive), "منقضی، اتمام حجم، غیرفعال یا متوقف", "bad", "userx")}
      ${statCard("آنلاین", `<span data-k="online">${k.online_known ? fa(k.online) : "—"}</span>`, k.online_known ? "طبق لیست اتصال پنل ثنایی" : "وضعیت اتصال از پنل دریافت نشد", "teal", "wifi")}
    </div>
    ${credit && cr ? `<div class="grid g-2 section">${statCard("مجموع مصرف کاربران نمایندگی", bytes(u.current_total), `ثبت‌شده از شروع ردیابی: ${bytes(u.lifetime)}`, "teal", "chart")}
      ${statCard("حجم تخصیص‌یافته به کاربران", bytes(u.allocated_to_users), `کسرشده بابت مصرف واقعی: ${bytes(cr.usage_charged)}`, "", "box")}</div>` : ""}`;
  }

  function charts(s) {
    const daily = s.daily.map((d, i) => ({ label: dayLabel(d.day), value: d.bytes, tip: `${dayLabel(d.day)}: ${bytes(d.bytes)}${d.billed ? ` (کسر از اعتبار: ${bytes(d.billed)})` : ""}`, i }));
    const hourly = s.hourly.map((h) => ({ label: hourLabel(h.t), value: h.bytes }));
    const st = s.counts.by_status || {};
    const segs = [
      { label: "فعال", value: st.active || 0, cls: "c2" }, { label: "منقضی / اتمام حجم", value: (st.expired || 0) + (st.depleted || 0), cls: "c4" },
      { label: "غیرفعال", value: st.disabled || 0, cls: "c6" }, { label: "در انتظار اتصال", value: st.onhold || 0, cls: "c1" },
      { label: "قفل / توقف اعتبار", value: (st.locked || 0) + (st.hold || 0), cls: "c3" }, { label: "حذف‌شده از پنل", value: st.missing || 0, cls: "c5" },
    ];
    const legend = segs.filter((g) => g.value).map((g) => `<span><i class="${g.cls}"></i>${g.label}: ${fa(g.value)}</span>`).join("") || `<span>کاربری وجود ندارد</span>`;
    return `<div class="grid g-21 section">
      <div class="card"><div class="card-head"><h3>${icon("chart")}مصرف ۳۰ روز اخیر</h3><span class="sub">جمع واقعی مصرف (Delta)؛ ریست شمارنده‌ها آن را خراب نمی‌کند</span></div><div class="chart">${C().bars(daily, { height: 210, fmt: fmtAxis, labelEvery: 5, highlightLast: true, title: "مصرف روزانه" })}</div></div>
      <div class="card"><div class="card-head"><h3>${icon("users")}وضعیت کاربران</h3></div><div class="donut-wrap"><div class="chart">${C().donut(segs, { center: fa(s.counts.total), sub: "کاربر" })}</div><div class="legend" style="flex-direction:column">${legend}</div></div></div>
    </div>
    <div class="grid g-2 section">
      <div class="card"><div class="card-head"><h3>${icon("clock")}مصرف ۲۴ ساعت اخیر</h3><span class="sub">ساعتی</span></div><div class="chart">${C().bars(hourly, { height: 180, fmt: fmtAxis, labelEvery: 4, highlightLast: true, title: "مصرف ساعتی" })}</div></div>
      <div class="card"><div class="card-head"><h3>${icon("activity")}سرعت مصرف (زنده)</h3><span class="sub" data-k="livesub">${s.live.fresh ? "به‌روزرسانی خودکار" : "در انتظار همگام‌سازی…"}</span></div><div class="chart" data-k="livechart">${C().line(liveSeries(s.live), { height: 180, fmt: (v) => bytes(v, true) + "/s", title: "سرعت" })}</div></div>
    </div>`;
  }

  /** update the live widgets in place (no full re-render) */
  function applyLive(root, l) {
    const set = (k, html) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.innerHTML = html; };
    set("speed", speed(l.live.bps));
    set("today", bytes(l.today));
    set("month", bytes(l.month));
    if (l.online_known) set("online", fa(l.online));
    if (l.credit !== undefined) set("credit", bytes(l.credit));
    set("spark", C().line(liveSeries(l.live), { axis: false, height: 42 }));
    set("livechart", C().line(liveSeries(l.live), { height: 180, fmt: (v) => bytes(v, true) + "/s" }));
    set("livesub", l.live.fresh ? "به‌روزرسانی خودکار · " + XR.ago(l.live.ts) : "در انتظار همگام‌سازی…");
  }
  return { kpis, charts, applyLive };
})();

/* ---------- Client management UI shared by both panels ---------- */
const ClientUI = (() => {
  const { esc, fa, bytes, date, datetime, ago, expiryText, badge, presence, hwidBadge, usageBar, api, toast, modal, confirmBox, busy, copy, formData, on, icon } = XR;
  let ctx = { isAdmin: false, inbounds: [], resellers: [], perms: {}, onChange: () => {} };
  const setContext = (c) => { ctx = { ...ctx, ...c }; };
  const hwidOK = () => !!(XR.state.features && XR.state.features.hwid);
  const ibName = (id) => { const i = ctx.inbounds.find((x) => x.id === id); return i ? `${i.remark} (${i.protocol}:${i.port})` : `#${id}`; };
  const BILLING = { usage: ["کسر مصرف واقعی", "b-violet"], alloc: ["پیش‌پرداخت حجم", "b-gray"] };

  function inboundChecks(selected = []) {
    if (!ctx.inbounds.length) return `<div class="alert warn">${icon("alert")}هیچ اینباند مجازی وجود ندارد.</div>`;
    return `<div class="chips">${ctx.inbounds.map((i) => `<label class="chip-check"><input type="checkbox" name="inbound_ids" data-multi value="${i.id}" ${selected.includes(i.id) ? "checked" : ""}>${esc(i.remark)} <span class="muted small">${esc(i.protocol)}:${i.port}</span></label>`).join("")}</div>`;
  }
  const hwidField = (val = 0) => hwidOK()
    ? `<label class="f">محدودیت دستگاه (HWID)<input type="number" name="limit_hwid" min="0" max="100" value="${val}"><span class="hint">۰ = بدون محدودیت · روی دریافت سابسکریپشن اعمال می‌شود</span></label>`
    : `<label class="f">محدودیت دستگاه (HWID)<input type="number" value="0" disabled><span class="hint">پنل متصل از HWID پشتیبانی نمی‌کند (3x-ui 3.7.0+)</span></label>`;

  function createDialog() {
    const resSel = ctx.isAdmin ? `<label class="f">نماینده مالک<select name="reseller_id"><option value="">بدون نماینده (مدیر)</option>${ctx.resellers.map((r) => `<option value="${r.id}">${esc(r.username)} ${r.name ? "- " + esc(r.name) : ""}</option>`).join("")}</select></label>` : "";
    const credit = ctx.isAdmin ? "" : `<div class="alert info">${icon("wallet")}<div>اعتبار باقی‌مانده شما: <b>${bytes(ctx.perms.credit)}</b>${ctx.perms.max_days ? ` · حداکثر مدت: ${fa(ctx.perms.max_days)} روز` : ""}${ctx.perms.max_user_gb ? ` · حداکثر حجم هر کاربر: ${fa(ctx.perms.max_user_gb)} گیگ` : ""}</div></div>`;
    const m = modal("ساخت کاربر جدید", `${credit}<form class="form" id="cf">
      ${resSel}
      <label class="f">نام کاربری<input type="text" name="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]{2,31}" class="ltr" placeholder="user123"><span class="hint">فقط حروف انگلیسی، عدد و _ . -</span></label>
      <div class="row"><label class="f">حجم (گیگابایت)<input type="number" name="gb" min="0" step="0.01" required value="30">${ctx.isAdmin ? `<span class="hint">۰ = نامحدود</span>` : ""}</label>
      <label class="f">مدت (روز)<input type="number" name="days" min="0" step="1" required value="30">${ctx.isAdmin ? `<span class="hint">۰ = نامحدود</span>` : ""}</label></div>
      <div class="row"><label class="f">محدودیت تعداد IP<input type="number" name="limit_ip" min="0" value="0"><span class="hint">۰ = بدون محدودیت</span></label>${hwidField(0)}</div>
      <label class="f">یادداشت<input type="text" name="note" maxlength="200"></label>
      <label class="check"><input type="checkbox" name="start_on_first_use"> شروع زمان از اولین اتصال</label>
      <div class="f"><span class="small muted">اینباندها</span><span id="cf-ibs">${inboundChecks(ctx.inbounds.length === 1 ? [ctx.inbounds[0].id] : [])}</span></div>
    </form>`, { foot: `<button class="btn primary" data-save>${icon("plus", "sm")}ساخت کاربر</button><button class="btn ghost" data-close>انصراف</button>` });
    const f = m.querySelector("#cf");
    if (ctx.isAdmin) {
      f.querySelector("[name=reseller_id]").addEventListener("change", (e) => {
        const r = ctx.resellers.find((x) => String(x.id) === e.target.value);
        const allowed = r ? r.allowed_inbounds : null;
        m.querySelector("#cf-ibs").querySelectorAll("label").forEach((l) => {
          const id = Number(l.querySelector("input").value);
          l.style.opacity = !allowed || allowed.includes(id) ? "1" : ".45";
        });
      });
    }
    m.querySelector("[data-save]").addEventListener("click", (e) => busy(e.currentTarget, async () => {
      if (!f.reportValidity()) return;
      const d = formData(f);
      d.username = (d.username || "").trim();
      if (!d.inbound_ids || !d.inbound_ids.length) throw new Error("حداقل یک اینباند انتخاب کنید");
      if (ctx.isAdmin) d.reseller_id = d.reseller_id ? Number(d.reseller_id) : null; else delete d.reseller_id;
      d.limit_ip = d.limit_ip || 0;
      d.limit_hwid = d.limit_hwid || 0;
      const c = await api("/clients", { method: "POST", body: d });
      m.close(); toast("کاربر ساخته شد و روی پنل اعمال شد", "ok"); ctx.onChange(); open(c.id);
    }).catch(() => {}));
  }

  async function open(id) {
    const m = modal("مدیریت کاربر", `<div class="loading"><span class="spin"></span></div>`, { wide: true });
    let tab = "links", timer = null;
    m.onClose(() => clearInterval(timer));
    async function load() { render(await api(`/clients/${id}`)); }
    function render(c) {
      m.querySelector(".modal-h h3").innerHTML = `${presence(c, false)} <span class="ltr">${esc(c.username)}</span> ${badge(c.status, c.near)}`;
      const links = (c.links || []).map((l, i) => `<div class="link-box"><span class="mono">${esc(l)}</span><button class="btn sm" data-copy="${i}">کپی</button><button class="btn sm ghost" data-qr="${i}">QR</button></div>`).join("");
      const sub = c.sub_url ? `<div class="link-box"><span class="mono">${esc(c.sub_url)}</span><button class="btn sm primary" data-copysub>کپی</button><button class="btn sm ghost" data-qrsub>QR</button></div>` : `<div class="hint">آدرس سابسکریپشن تنظیم نشده (SUB_BASE_URL)</div>`;
      const perms = ctx.perms;
      const [bt, bc] = BILLING[c.billing] || BILLING.alloc;
      m.body.innerHTML = `
        ${!c.live ? `<div class="alert warn">${icon("alert")}اطلاعات زنده از پنل دریافت نشد؛ داده‌ها مربوط به آخرین همگام‌سازی است.</div>` : ""}
        ${c.status === "missing" ? `<div class="alert bad">${icon("alert")}این کاربر در پنل ثنایی پیدا نشد (احتمالاً مستقیماً از پنل حذف شده است).</div>` : ""}
        ${c.credit_hold ? `<div class="alert warn">${icon("wallet")}این کاربر به دلیل اتمام اعتبار نماینده موقتاً متوقف شده و پس از شارژ اعتبار خودکار فعال می‌شود.</div>` : ""}
        <div class="kv">
          <div style="grid-column:span 2"><div class="k">مصرف</div><div class="v">${usageBar(c.used, c.total)}</div></div>
          <div><div class="k">باقی‌مانده حجم</div><div class="v">${c.total ? bytes(c.remaining) : "نامحدود"}</div></div>
          <div><div class="k">زمان باقی‌مانده</div><div class="v">${expiryText(c)}</div></div>
          <div><div class="k">وضعیت اتصال</div><div class="v">${presence(c)}</div></div>
          <div><div class="k">آخرین اتصال</div><div class="v small">${datetime(c.last_online)}</div></div>
          <div><div class="k">تاریخ انقضا</div><div class="v">${c.expiry_ms > 0 ? date(c.expiry_ms) : "-"}</div></div>
          <div><div class="k">آپلود / دانلود</div><div class="v small num">${bytes(c.up)} / ${bytes(c.down)}</div></div>
          <div><div class="k">محدودیت IP</div><div class="v">${c.limit_ip ? fa(c.limit_ip) : "ندارد"}</div></div>
          <div><div class="k">دستگاه‌ها (HWID)</div><div class="v">${hwidBadge(c)}</div></div>
          <div><div class="k">نحوه کسر اعتبار</div><div class="v"><span class="badge ${bc}">${bt}</span></div></div>
          <div><div class="k">شناسه در پنل</div><div class="v mono">${esc(c.email)}</div></div>
          ${ctx.isAdmin ? `<div><div class="k">نماینده</div><div class="v">${esc(c.reseller || "مدیر")}</div></div>` : ""}
        </div>
        <div class="small muted" style="margin:10px 0 2px">اینباندها: ${c.inbound_ids.map(ibName).map(esc).join("، ")}</div>
        ${c.note ? `<div class="small muted">یادداشت: ${esc(c.note)}</div>` : ""}
        <div class="tabs" style="margin-top:14px" role="tablist">
          <button data-tab="links">لینک‌ها</button><button data-tab="usage">نمودار مصرف</button><button data-tab="devices">دستگاه‌ها</button><button data-tab="renew">تمدید</button>
          <button data-tab="traffic">حجم</button><button data-tab="time">زمان</button><button data-tab="edit">ویرایش</button><button data-tab="more">سایر</button>
        </div>
        <div data-pane="links"><h4 style="margin:4px 0 8px">لینک سابسکریپشن</h4>${sub}
          <h4 style="margin:14px 0 8px">کانفیگ‌ها</h4>${links || `<div class="hint">${esc(c.link_error || "لینکی دریافت نشد")}</div>`}<div id="qr-area"></div></div>
        <div data-pane="usage"><div id="cu-chart"><div class="loading"><span class="spin"></span></div></div></div>
        <div data-pane="devices"><div id="dev-box"><div class="loading"><span class="spin"></span></div></div></div>
        <div data-pane="renew"><form class="form" data-f="renew">
          <div class="hint">تمدید کامل: مصرف صفر می‌شود، حجم و زمان جدید از همین الان شروع می‌شود.${c.billing === "usage" ? " این کاربر با «کسر مصرف واقعی» محاسبه می‌شود؛ مصرف تا این لحظه تسویه و از این به بعد هم مصرف واقعی کسر می‌شود." : !ctx.isAdmin && perms.allow_refund ? " حجم استفاده‌نشده قبلی به اعتبار شما برمی‌گردد." : ""}</div>
          <div class="row"><label class="f">حجم جدید (گیگ)<input type="number" name="gb" min="0" step="0.01" value="${c.total ? +(c.total / XR.GB).toFixed(2) : 30}" required></label>
          <label class="f">مدت جدید (روز)<input type="number" name="days" min="0" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"> شروع از اولین اتصال</label>
          <div><button class="btn primary" data-do="renew">تمدید کامل</button></div></form></div>
        <div data-pane="traffic"><form class="form" data-f="traffic">
          <div class="row"><label class="f">نوع<select name="mode"><option value="add">افزایش حجم</option><option value="set">تنظیم حجم کل</option></select></label>
          <label class="f">مقدار (گیگ)<input type="number" name="gb" step="0.01" value="10" required><span class="hint">در حالت «تنظیم»، کاهش حجم تا حداقل میزان مصرف‌شده مجاز است.</span></label></div>
          <div><button class="btn primary" data-do="traffic">اعمال</button></div></form></div>
        <div data-pane="time"><form class="form" data-f="expiry">
          <div class="row"><label class="f">نوع<select name="mode"><option value="add">افزودن روز</option><option value="set">تنظیم از امروز</option></select></label>
          <label class="f">روز<input type="number" name="days" step="1" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"> (در حالت تنظیم) شروع از اولین اتصال</label>
          <div><button class="btn primary" data-do="expiry">اعمال</button></div></form></div>
        <div data-pane="edit"><form class="form" data-f="edit">
          <div class="row"><label class="f">محدودیت IP<input type="number" name="limit_ip" min="0" value="${c.limit_ip}"></label>${hwidField(c.limit_hwid)}</div>
          <label class="f">یادداشت<input type="text" name="note" value="${esc(c.note)}" maxlength="200"></label>
          <div class="f"><span class="small muted">اینباندها</span>${inboundChecks(c.inbound_ids)}</div>
          <div><button class="btn primary" data-do="edit">ذخیره</button></div></form></div>
        <div data-pane="more"><div class="btn-row">
          ${c.enable ? `<button class="btn" data-do="disable">غیرفعال‌سازی</button>` : `<button class="btn ok" data-do="enable">فعال‌سازی</button>`}
          ${ctx.isAdmin || perms.can_reset_traffic ? `<button class="btn" data-do="reset">ریست مصرف</button>` : ""}
          <button class="btn" data-do="regen">تغییر لینک‌ها (UUID/Sub)</button>
          ${ctx.isAdmin || perms.can_delete ? `<button class="btn danger" data-do="delete">${icon("trash", "sm")}حذف کاربر</button>` : ""}
          ${ctx.isAdmin ? `<button class="btn ghost" data-do="transfer">انتقال به نماینده دیگر</button>` : ""}
          ${ctx.isAdmin && c.reseller_id ? `<button class="btn ghost" data-do="billing">${c.billing === "usage" ? "تغییر به پیش‌پرداخت حجم" : "تغییر به کسر مصرف واقعی"}</button>` : ""}
        </div><p class="hint">${!ctx.isAdmin && perms.can_reset_traffic && c.billing !== "usage" ? "ریست مصرف معادل حجم مصرف‌شده از اعتبار شما کم می‌کند. " : ""}با تغییر لینک‌ها، لینک‌های قبلی کاربر از کار می‌افتند.</p></div>`;

      const setTab = (t) => {
        tab = t;
        m.body.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("active", x.dataset.tab === t));
        m.body.querySelectorAll("[data-pane]").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== t));
        if (t === "usage") loadUsage();
        if (t === "devices") loadDevices();
      };
      m.body.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
      setTab(tab);
      const showQR = (text) => { m.body.querySelector("#qr-area").innerHTML = `<div class="qr" style="margin-top:10px"><img alt="QR" src="${XR.state.base}/qr?data=${encodeURIComponent(text)}"></div>`; };
      m.body.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(c.links[+b.dataset.copy])));
      m.body.querySelectorAll("[data-qr]").forEach((b) => b.addEventListener("click", () => showQR(c.links[+b.dataset.qr])));
      const cs = m.body.querySelector("[data-copysub]"); if (cs) cs.addEventListener("click", () => copy(c.sub_url));
      const qs = m.body.querySelector("[data-qrsub]"); if (qs) qs.addEventListener("click", () => showQR(c.sub_url));

      async function loadUsage() {
        const box = m.body.querySelector("#cu-chart");
        try {
          const u = await api(`/clients/${id}/usage`, { params: { days: 30 } });
          const data = u.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes, tip: `${XR.dayLabel(d.day)}: ${bytes(d.bytes)}${d.billed ? ` · کسر: ${bytes(d.billed)}` : ""}` }));
          box.innerHTML = `<div class="small muted" style="margin-bottom:8px">مصرف واقعی ۳۰ روز اخیر: <b>${bytes(u.total)}</b></div><div class="chart">${XRCharts.bars(data, { height: 190, fmt: (v) => bytes(v, true), labelEvery: 5, highlightLast: true })}</div>`;
        } catch (e) { box.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
      }
      async function loadDevices() {
        const box = m.body.querySelector("#dev-box");
        try {
          const d = await api(`/clients/${id}/devices`);
          if (!d.supported) { box.innerHTML = `<div class="alert info">${icon("info")}<div>${esc(d.reason)}<br><span class="small">محدودیت دستگاه در 3x-ui هنگام دریافت سابسکریپشن با هدر <span class="ltr mono">x-hwid</span> (مثلاً در اپ Happ) اعمال می‌شود.</span></div></div>`; return; }
          const lim = d.limit ? `${fa(d.count)} از ${fa(d.limit)} دستگاه` : `${fa(d.count)} دستگاه (بدون محدودیت)`;
          box.innerHTML = `<div class="card-head"><h3 style="font-size:14px">${icon("phone")}دستگاه‌های ثبت‌شده: ${lim}</h3>${d.devices.length ? `<button class="btn sm soft-danger" data-dclear>حذف همه</button>` : ""}</div>
            ${d.devices.map((x) => `<div class="dev"><div class="di">${icon("phone")}</div><div class="dm"><b>${esc(x.model || x.os || "دستگاه")} ${x.blocked ? '<span class="badge b-bad">مسدود</span>' : ""}</b>
              <span class="small muted">${esc([x.os, x.os_version].filter(Boolean).join(" "))}${x.user_agent ? " · " + esc(x.user_agent) : ""}</span><br>
              <span class="xs muted">شناسه: <span class="mono">${esc(x.fingerprint)}</span> · اولین: ${esc(datetime(x.first_seen))} · آخرین: ${esc(ago(x.last_seen))}</span></div>
              ${x.blocked ? "" : `<button class="btn sm ghost" data-ddel="${x.id}" title="حذف دستگاه">${icon("trash", "sm")}</button>`}</div>`).join("") || XR.emptyBox("هنوز دستگاهی ثبت نشده", "phone")}
            <p class="hint">حذف دستگاه یک جای خالی آزاد می‌کند؛ اگر همان دستگاه دوباره سابسکریپشن را بگیرد، دوباره ثبت می‌شود. تغییر سقف از تب «ویرایش».</p>`;
          box.querySelectorAll("[data-ddel]").forEach((b) => b.addEventListener("click", () => busy(b, async () => { await api(`/clients/${id}/devices/${b.dataset.ddel}`, { method: "DELETE" }); toast("دستگاه حذف شد", "ok"); loadDevices(); }).catch(() => {})));
          const cl = box.querySelector("[data-dclear]");
          if (cl) cl.addEventListener("click", async () => { if (!(await confirmBox("همه دستگاه‌های ثبت‌شده این کاربر حذف شوند؟"))) return; busy(cl, async () => { await api(`/clients/${id}/devices`, { method: "DELETE" }); toast("حذف شد", "ok"); loadDevices(); }).catch(() => {}); });
        } catch (e) { box.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
      }

      const act = async (btn, fn, msg) => {
        await busy(btn, async () => { const r = await fn(); toast(msg || "انجام شد و روی پنل اعمال شد", "ok"); ctx.onChange(); return r; });
        await load();
      };
      m.body.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", async (e) => {
        e.preventDefault();
        const what = b.dataset.do; const form = b.closest("form"); const d = form ? formData(form) : {};
        try {
          if (what === "renew") { if (!(await confirmBox(`تمدید کامل با ${fa(d.gb)} گیگ و ${fa(d.days)} روز؟`))) return; await act(b, () => api(`/clients/${id}/renew`, { method: "POST", body: d })); }
          else if (what === "traffic") await act(b, () => api(`/clients/${id}/traffic`, { method: "POST", body: d }));
          else if (what === "expiry") await act(b, () => api(`/clients/${id}/expiry`, { method: "POST", body: d }));
          else if (what === "edit") { d.limit_ip = d.limit_ip || 0; if (hwidOK()) d.limit_hwid = d.limit_hwid || 0; else delete d.limit_hwid; await act(b, () => api(`/clients/${id}/edit`, { method: "POST", body: d })); }
          else if (what === "enable" || what === "disable") await act(b, () => api(`/clients/${id}/enable`, { method: "POST", body: { enable: what === "enable" } }));
          else if (what === "reset") { if (!(await confirmBox("مصرف این کاربر صفر شود؟"))) return; await act(b, () => api(`/clients/${id}/reset`, { method: "POST" })); }
          else if (what === "regen") { if (!(await confirmBox("لینک‌های فعلی کاربر باطل و لینک جدید ساخته شود؟"))) return; await act(b, () => api(`/clients/${id}/regenerate`, { method: "POST" })); }
          else if (what === "delete") {
            if (!(await confirmBox(`کاربر «${esc(c.username)}» از پنل ثنایی حذف شود؟ این عمل برگشت‌ناپذیر است.`, { danger: true, okText: "حذف" }))) return;
            await busy(b, async () => { const r = await api(`/clients/${id}`, { method: "DELETE" }); toast(r.refunded ? `حذف شد. ${bytes(r.refunded)} به اعتبار برگشت` : "حذف شد", "ok"); });
            m.close(); ctx.onChange();
          } else if (what === "billing") {
            const to = c.billing === "usage" ? "alloc" : "usage";
            const txt = to === "usage" ? "از این لحظه مصرف واقعی این کاربر از اعتبار نماینده کسر شود؟ مصرف قبلی محاسبه نمی‌شود." : "کسر مصرف واقعی متوقف شود؟ مصرف تا این لحظه تسویه می‌شود.";
            if (!(await confirmBox(txt))) return;
            await act(b, () => api(`/clients/${id}/billing`, { method: "POST", body: { billing: to } }));
          } else if (what === "transfer") {
            const t = modal("انتقال کاربر", `<label class="f">نماینده مقصد<select id="tr-sel"><option value="">مدیر (بدون نماینده)</option>${ctx.resellers.map((r) => `<option value="${r.id}">${esc(r.username)}</option>`).join("")}</select></label><p class="hint">اعتبار نمایندگان تغییر نمی‌کند. اگر کاربر «کسر مصرف واقعی» دارد، از این به بعد مصرفش از اعتبار نماینده مقصد کسر می‌شود.</p>`, { foot: `<button class="btn primary" data-ok>انتقال</button><button class="btn ghost" data-close>انصراف</button>` });
            t.querySelector("[data-ok]").addEventListener("click", (ev) => busy(ev.currentTarget, async () => {
              const v = t.querySelector("#tr-sel").value;
              await api(`/clients/${id}/transfer`, { method: "POST", body: { reseller_id: v ? Number(v) : null } });
              t.close(); toast("منتقل شد", "ok"); ctx.onChange(); load();
            }).catch(() => {}));
          }
        } catch (err) { /* toast already shown */ }
      }));
    }
    try { await load(); } catch (e) { m.body.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
  }

  function table(items, { showReseller = false } = {}) {
    if (!items.length) return XR.emptyBox("کاربری یافت نشد", "users");
    return `<div class="table-wrap"><table class="t responsive"><thead><tr><th>کاربر</th>${showReseller ? "<th>نماینده</th>" : ""}<th>وضعیت</th><th>اتصال</th><th>مصرف</th><th>زمان باقی‌مانده</th><th>دستگاه</th><th></th></tr></thead><tbody>
      ${items.map((c) => `<tr class="click" data-act="open-client" data-id="${c.id}">
        <td data-l="کاربر"><div class="cell-user">${presence(c, false)}<div style="min-width:0"><div class="nm ltr">${esc(c.username)}</div>${c.note ? `<div class="sub">${esc(c.note)}</div>` : c.billing === "usage" ? `<div class="sub">کسر مصرف واقعی</div>` : ""}</div></div></td>
        ${showReseller ? `<td data-l="نماینده">${esc(c.reseller || "مدیر")}</td>` : ""}
        <td data-l="وضعیت">${badge(c.status, c.near)}</td>
        <td data-l="اتصال">${presence(c)}</td>
        <td data-l="مصرف">${usageBar(c.used, c.total)}</td>
        <td data-l="زمان" class="num">${expiryText(c)}</td>
        <td data-l="دستگاه">${hwidBadge(c)}</td>
        <td data-l="" class="act"><button class="btn sm ghost" data-act="open-client" data-id="${c.id}">مدیریت</button></td></tr>`).join("")}
    </tbody></table></div>`;
  }
  on("open-client", (t) => open(Number(t.dataset.id)));

  const STATUS_FILTER = `<option value="">همه وضعیت‌ها</option><option value="active">فعال</option><option value="online">آنلاین</option><option value="offline">آفلاین</option><option value="inactive">غیرفعال (همه)</option><option value="disabled">غیرفعال دستی</option><option value="expired">منقضی</option><option value="depleted">اتمام حجم</option><option value="near">رو به اتمام</option><option value="onhold">در انتظار اتصال</option><option value="hold">توقف: اتمام اعتبار</option><option value="usage">کسر مصرف واقعی</option><option value="missing">حذف‌شده از پنل</option><option value="locked">قفل</option>`;
  const SORT_OPTIONS = `<option value="new">جدیدترین</option><option value="online">آنلاین‌ها اول</option><option value="usage">بیشترین مصرف</option><option value="remaining">کمترین حجم باقی‌مانده</option><option value="expiry">نزدیک‌ترین انقضا</option><option value="name">نام</option>`;

  /** users page body shared by both panels */
  function listPage(v, { stateObj, load, extraFilters = "", note = "" }) {
    v.innerHTML = `${note}<div class="card"><div class="toolbar"><div class="search">${icon("search", "sm")}<input type="search" id="q" placeholder="جستجوی نام کاربری، یادداشت یا Sub…" value="${esc(stateObj.search)}"></div>
      <select id="st" aria-label="وضعیت">${STATUS_FILTER}</select><select id="so" aria-label="مرتب‌سازی">${SORT_OPTIONS}</select>${extraFilters}<span class="spacer"></span><span class="small muted" id="list-meta"></span></div><div id="list"></div></div>`;
    v.querySelector("#st").value = stateObj.status; v.querySelector("#so").value = stateObj.sort || "new";
    let tmr;
    v.querySelector("#q").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { stateObj.search = e.target.value; stateObj.page = 1; load(); }, 300); });
    v.querySelector("#st").addEventListener("change", (e) => { stateObj.status = e.target.value; stateObj.page = 1; load(); });
    v.querySelector("#so").addEventListener("change", (e) => { stateObj.sort = e.target.value; stateObj.page = 1; load(); });
  }

  return { setContext, createDialog, open, table, listPage, STATUS_FILTER, ibName };
})();
if (typeof module !== "undefined") module.exports = { XR, ClientUI, Dash };
