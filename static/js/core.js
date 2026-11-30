/* XR core: formatting, icons, API client, timers, toasts, modals, dropdown menus, app shell and router.
   Vanilla JS, CSP-safe (no inline handlers / inline scripts). Published explicitly as window.XR. */
"use strict";
(function (root) {
  const GB = 1024 ** 3, DAY = 86400000;
  const state = { base: "", onAuthFail: null, acts: {}, timers: [], features: {}, brand: "", modals: [] };

  // ---------------- formatting ----------------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fa = (n) => Number(n || 0).toLocaleString("fa-IR");
  function bytes(b, short = false) {
    if (b === null || b === undefined) return "نامحدود";
    b = Number(b) || 0;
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
    if (c.expiry_ms < 0) return fa(Math.round(-c.expiry_ms / DAY)) + " روز پس از اتصال";
    const d = (c.expiry_ms - Date.now()) / DAY;
    if (d <= 0) return "منقضی شده";
    if (d < 1) return fa(Math.max(1, Math.round(d * 24))) + " ساعت";
    return fa(Math.floor(d)) + " روز";
  }

  // ---------------- icons (one consistent 24px stroke set) ----------------
  const P = {
    dash: "M4 4h6v8H4zM14 4h6v5h-6zM14 13h6v7h-6zM4 16h6v4H4z",
    users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
    store: "M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8M10 21v-5h4v5",
    plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
    list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
    cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2", chart: "M3 3v18h18M7 15l4-4 3 3 5-6", bolt: "M13 2L3 14h9l-1 8 10-12h-9z",
    sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
    moon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z", menu: "M3 12h18M3 6h18M3 18h18", x: "M18 6L6 18M6 6l12 12", plus: "M12 5v14M5 12h14",
    search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
    wallet: "M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4M18 12a2 2 0 0 0 0 4h4v-4z", calendar: "M3 4h18v18H3zM16 2v4M8 2v4M3 10h18",
    today: "M12 8v4l3 3M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0", activity: "M22 12h-4l-3 9L9 3l-3 9H2", check: "M20 6L9 17l-5-5",
    userx: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M17 8l5 5M22 8l-5 5",
    wifi: "M5 12.55a11 11 0 0 1 14 0M1.4 9a16 16 0 0 1 21.2 0M8.5 16.1a6 6 0 0 1 7 0M12 20h.01",
    wifioff: "M1 1l22 22M16.7 11.1A11 11 0 0 1 19 12.6M5 12.6a11 11 0 0 1 5.2-2.5M10.7 5.1A16 16 0 0 1 22.6 9M1.4 9a16 16 0 0 1 4.4-2.8M8.5 16.1a6 6 0 0 1 7 0M12 20h.01",
    phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01",
    download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3", upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
    refresh: "M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15", trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6",
    info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01", alert: "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
    okc: "M22 11.1V12a10 10 0 1 1-5.9-9.1M22 4L12 14l-3-3", errc: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM15 9l-6 6M9 9l6 6",
    link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7", box: "M21 16V8l-9-5-9 5v8l9 5zM3.3 7L12 12l8.7-5M12 22V12",
    more: "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM12 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM12 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
    copy: "M9 9h11v11H9zM5 15H4V4h11v1", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z", power: "M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10",
    renew: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5", gauge: "M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0", key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4",
    shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", sort: "M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4", up: "M12 19V5M5 12l7-7 7 7", down: "M12 5v14M19 12l-7 7-7-7",
    chevl: "M15 18l-6-6 6-6", chevr: "M9 18l6-6-6-6", filter: "M22 3H2l8 9.5V19l4 2v-8.5z", server: "M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01",
    qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4",
  };
  const icon = (n, cls = "") => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] || P.info}"/></svg>`;

  // ---------------- status presentation ----------------
  const STATUS = {
    active: ["فعال", "b-ok"], disabled: ["غیرفعال", "b-gray"], expired: ["منقضی", "b-bad"], depleted: ["اتمام حجم", "b-bad"],
    onhold: ["در انتظار اتصال", "b-info"], missing: ["حذف‌شده از پنل", "b-warn"], locked: ["قفل (تعلیق)", "b-warn"],
    hold: ["توقف: اتمام اعتبار", "b-warn"], suspended: ["مسدود", "b-bad"],
  };
  const badge = (st, near) => {
    const [t, c] = STATUS[st] || [st, "b-gray"];
    return `<span class="badge ${c}">${esc(t)}</span>` + (near && st === "active" ? ` <span class="badge b-warn">رو به اتمام</span>` : "");
  };
  function presence(c, withText = true) {
    if (c.online === true) return `<span class="presence on" title="آنلاین (طبق پنل ثنایی)"><span class="dot on"></span>${withText ? "آنلاین" : ""}</span>`;
    if (c.online === false) return `<span class="presence off" title="آخرین اتصال: ${esc(datetime(c.last_online))}"><span class="dot off"></span>${withText ? `<span>${esc(c.last_online ? ago(c.last_online) : "آفلاین")}</span>` : ""}</span>`;
    return `<span class="presence unk" title="وضعیت اتصال از پنل دریافت نشده"><span class="dot unk"></span>${withText ? "<span>نامشخص</span>" : ""}</span>`;
  }
  function hwidBadge(c) {
    const n = c.hwid_count >= 0 ? c.hwid_count : null;
    if (!c.limit_hwid) return `<span class="hw" title="بدون محدودیت دستگاه">${icon("phone", "sm")}${n === null ? "—" : fa(n)}<span class="muted"> / ∞</span></span>`;
    const full = n !== null && n >= c.limit_hwid;
    return `<span class="hw ${full ? "full" : ""}" title="دستگاه‌های ثبت‌شده / سقف مجاز">${icon("phone", "sm")}${n === null ? "?" : fa(n)}<span class="${full ? "" : "muted"}"> / ${fa(c.limit_hwid)}</span></span>`;
  }
  function meter(used, total) {
    if (!total) return `<div class="meter"><div class="meter-bar"><i style="width:0"></i></div></div>`;
    const p = Math.min(100, (used / total) * 100);
    const cls = p >= 100 ? "bad" : p >= 85 ? "warn" : "";
    return `<div class="meter" title="${p.toFixed(0)}٪"><div class="meter-bar ${cls}"><i style="width:${p.toFixed(1)}%"></i></div></div>`;
  }
  function usageBar(used, total) {
    return `<div class="usage"><span class="small num">${bytes(used)} / ${total ? bytes(total) : "نامحدود"}</span>${meter(used, total)}</div>`;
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
    try { data = await r.json(); } catch (e) { /* empty body */ }
    if (r.status === 401 && !opts.noAuthRedirect && state.onAuthFail) { stopTimers(); closeAllModals(); state.onAuthFail(); throw new Error((data && data.detail) || "نیاز به ورود دوباره"); }
    if (!r.ok) throw new Error((data && data.detail) || `خطا (${r.status})`);
    return data;
  }

  // ---------------- timers (cleared on navigation / logout; skipped while the tab is hidden) ----------------
  function every(fn, ms) {
    let running = false;
    const id = setInterval(async () => {
      if (document.hidden || running) return;
      running = true;
      try { await fn(); } catch (e) { /* keep polling; next tick retries */ } finally { running = false; }
    }, ms);
    state.timers.push(id);
    return id;
  }
  function stopTimers() { state.timers.forEach(clearInterval); state.timers = []; }

  // ---------------- toasts ----------------
  const TOAST_ICON = { ok: "okc", err: "errc", warn: "alert", "": "info" };
  function toast(msg, type = "", { title = "" } = {}) {
    let box = document.querySelector(".toasts");
    if (!box) { box = document.createElement("div"); box.className = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.innerHTML = `${icon(TOAST_ICON[type] || "info")}<div class="toast-b">${title ? `<b>${esc(title)}</b>` : ""}<span></span></div><button class="toast-x" aria-label="بستن">${icon("x", "sm")}</button>`;
    t.querySelector(".toast-b span").textContent = msg;
    const kill = () => { t.classList.add("out"); setTimeout(() => t.remove(), 180); };
    t.querySelector(".toast-x").addEventListener("click", kill);
    box.appendChild(t);
    setTimeout(kill, type === "err" ? 7000 : 3600);
    return t;
  }

  // ---------------- modals (stacked; Escape closes only the top one) ----------------
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (closeMenu()) return;
    const top = state.modals[state.modals.length - 1];
    if (top) top.close();
  });
  function closeAllModals() { [...state.modals].reverse().forEach((m) => m.close()); }
  /** size: "sm" | "md" | "lg" */
  function modal(title, body, { size = "md", wide = false, foot = "", icon: ico = "" } = {}) {
    closeMenu();
    const bg = document.createElement("div");
    bg.className = "modal-bg";
    const sz = wide ? "lg" : size;
    bg.innerHTML = `<div class="modal m-${sz}" role="dialog" aria-modal="true"><div class="modal-h">${ico ? `<span class="modal-ico">${icon(ico)}</span>` : ""}<h3>${title}</h3><button class="btn icon ghost sm" data-close aria-label="بستن">${icon("x")}</button></div><div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ""}</div>`;
    bg.addEventListener("click", (e) => { if (e.target === bg || (e.target.closest && e.target.closest("[data-close]"))) close(); });
    const closers = [];
    let closed = false;
    function close() {
      if (closed) return; closed = true;
      bg.remove();
      state.modals = state.modals.filter((x) => x !== bg);
      closers.forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
      if (!state.modals.length) document.body.classList.remove("no-scroll");
    }
    document.body.appendChild(bg);
    document.body.classList.add("no-scroll");
    state.modals.push(bg);
    bg.close = close;
    bg.onClose = (f) => closers.push(f);
    bg.body = bg.querySelector(".modal-b");
    bg.setTitle = (html) => { bg.querySelector(".modal-h h3").innerHTML = html; };
    const first = bg.querySelector(".modal-b input:not([type=hidden]):not([disabled]), .modal-b select, .modal-b textarea");
    if (first && first.focus) setTimeout(() => { try { first.focus(); } catch (e) { /* ignore */ } }, 30);
    return bg;
  }
  function confirmBox(text, { okText = "تایید", danger = false, title = "تایید عملیات" } = {}) {
    return new Promise((res) => {
      const m = modal(title, `<div class="confirm ${danger ? "danger" : ""}"><span class="confirm-ico">${icon(danger ? "alert" : "info")}</span><div>${text}</div></div>`,
        { size: "sm", foot: `<button class="btn ${danger ? "danger" : "primary"}" data-ok>${esc(okText)}</button><button class="btn ghost" data-close>انصراف</button>` });
      let done = false;
      m.querySelector("[data-ok]").addEventListener("click", () => { done = true; m.close(); res(true); });
      m.onClose(() => { if (!done) res(false); });
    });
  }
  async function busy(btn, fn) {
    const old = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.classList.add("is-busy"); btn.innerHTML = `<span class="spin"></span>${btn.dataset.busyText ? esc(btn.dataset.busyText) : ""}`; }
    try { return await fn(); }
    catch (e) { toast(e.message, "err"); throw e; }
    finally { if (btn) { btn.disabled = false; btn.classList.remove("is-busy"); btn.innerHTML = old; } }
  }
  async function copy(text) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch (e) {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch (e2) { ok = false; } finally { ta.remove(); }
    }
    toast(ok ? "در کلیپ‌بورد کپی شد" : "کپی انجام نشد؛ متن را دستی کپی کنید", ok ? "ok" : "err");
    return ok;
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
    const t = e.target.closest ? e.target.closest("[data-act]") : null;
    if (!t || t.disabled) return;
    const fn = state.acts[t.dataset.act];
    if (fn) { e.preventDefault(); e.stopPropagation(); fn(t, e); }
  });
  const on = (name, fn) => { state.acts[name] = fn; };

  // ---------------- dropdown menu (row actions, etc.) ----------------
  let openMenu = null;
  function closeMenu() { if (!openMenu) return false; openMenu.el.remove(); if (openMenu.anchor) openMenu.anchor.setAttribute("aria-expanded", "false"); openMenu = null; return true; }
  /** items: [{label, icon, run, danger, disabled, hint}] or "-" for a separator */
  function menu(anchor, items) {
    const same = openMenu && openMenu.anchor === anchor;
    closeMenu();
    if (same) return null;
    const el = document.createElement("div");
    el.className = "menu"; el.setAttribute("role", "menu");
    el.innerHTML = items.map((it, i) => it === "-" ? `<div class="menu-sep"></div>` :
      `<button class="menu-it ${it.danger ? "danger" : ""}" role="menuitem" data-mi="${i}" ${it.disabled ? "disabled" : ""}>${icon(it.icon || "chevl", "sm")}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}</button>`).join("");
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 0, right: 0, bottom: 0, top: 0 };
    const vw = root.innerWidth || 1024, vh = root.innerHeight || 768;
    const w = el.offsetWidth || 220, h = el.offsetHeight || 240;
    let left = Math.min(Math.max(8, r.left), vw - w - 8);
    let top = r.bottom + 6;
    if (top + h > vh - 8) top = Math.max(8, r.top - h - 6);
    el.style.left = left + "px"; el.style.top = top + "px";
    anchor.setAttribute("aria-expanded", "true");
    el.addEventListener("click", (e) => {
      const b = e.target.closest ? e.target.closest("[data-mi]") : null;
      if (!b || b.disabled) return;
      e.stopPropagation();
      const it = items[Number(b.dataset.mi)];
      closeMenu();
      Promise.resolve().then(() => it.run && it.run()).catch((err) => toast(err.message, "err"));
    });
    openMenu = { el, anchor };
    return el;
  }
  document.addEventListener("click", (e) => { if (openMenu && !(e.target.closest && (e.target.closest(".menu") || e.target === openMenu.anchor || (openMenu.anchor.contains && openMenu.anchor.contains(e.target))))) closeMenu(); }, true);
  root.addEventListener("resize", () => closeMenu());
  document.addEventListener("scroll", () => closeMenu(), true);

  // ---------------- theme toggle ----------------
  const themeIcon = () => (root.XRTheme && root.XRTheme.current() === "dark" ? icon("sun") : icon("moon"));
  const themeLabel = () => (root.XRTheme && root.XRTheme.current() === "dark" ? "تم روشن" : "تم تاریک");
  const themeBtn = (cls = "") => `<button class="btn icon ghost ${cls}" data-act="theme" title="تغییر به ${themeLabel()}" aria-label="تغییر تم">${themeIcon()}</button>`;
  on("theme", () => { if (root.XRTheme) root.XRTheme.toggle(); });
  root.addEventListener("xr-theme", () => document.querySelectorAll('[data-act="theme"]').forEach((b) => { b.innerHTML = themeIcon(); b.setAttribute("title", "تغییر به " + themeLabel()); }));
  /** segmented light/dark/auto picker (settings pages) */
  function themePicker(container) {
    const pref = root.XRTheme ? root.XRTheme.get() : "auto";
    container.innerHTML = `<div class="seg" role="radiogroup" aria-label="تم">${[["light", "sun", "روشن"], ["dark", "moon", "تاریک"], ["auto", "gauge", "خودکار (سیستم)"]].map(([k, ic, t]) => `<button type="button" data-t="${k}" class="${k === pref ? "active" : ""}" role="radio" aria-checked="${k === pref}">${icon(ic, "sm")}${t}</button>`).join("")}</div>`;
    container.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => {
      if (root.XRTheme) root.XRTheme.set(b.dataset.t);
      container.querySelectorAll("[data-t]").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-checked", String(x === b)); });
    }));
  }

  // ---------------- shell / router ----------------
  function shell({ brand, subtitle, nav, user, role }) {
    closeAllModals();
    document.body.className = "";
    document.body.innerHTML = `
    <div class="app">
      <aside class="sidebar" aria-label="منوی اصلی">
        <div class="sb-head"><div class="logo">${icon("bolt")}</div><div class="sb-title"><b>${esc(brand)}</b><small>${esc(subtitle)}</small></div>
          <button class="btn icon ghost sm sb-close" data-act="menu" aria-label="بستن منو">${icon("x")}</button></div>
        <nav class="sb-nav">${nav.map((n) => n.sec ? `<div class="sb-sec">${esc(n.sec)}</div>` : `<a href="#/${n.id}" data-nav="${n.id}" class="sb-link">${icon(n.icon)}<span>${esc(n.title)}</span></a>`).join("")}</nav>
        <div class="sb-foot"><div class="user-chip"><div class="avatar">${esc((user || "?").slice(0, 1).toUpperCase())}</div><div class="uc-meta"><b class="ltr">${esc(user)}</b><small>${esc(role || "")}</small></div></div>
          <button class="btn icon ghost sm" data-act="logout" title="خروج از حساب" aria-label="خروج">${icon("logout")}</button></div>
      </aside>
      <div class="scrim" data-act="menu"></div>
      <div class="main">
        <header class="topbar">
          <button class="btn icon ghost menu-btn" data-act="menu" aria-label="باز کردن منو">${icon("menu")}</button>
          <div class="tb-title"><h1 id="page-title"></h1><p id="page-sub"></p></div>
          <div class="tb-actions" id="top-actions"></div>
          ${themeBtn("tb-theme")}
        </header>
        <main class="content" id="view"></main>
      </div>
    </div>`;
    on("menu", () => document.body.classList.toggle("menu-open"));
    if (root.XRCharts) root.XRCharts.bindTips(document);
  }
  function parseHash() {
    const h = (location.hash || "").replace(/^#\/?/, "");
    const [id, qs] = h.split("?");
    const params = {};
    if (qs) new URLSearchParams(qs).forEach((v, k) => { params[k] = v; });
    return { id, params };
  }
  function router(routes, def) {
    let seq = 0;
    async function go() {
      stopTimers(); closeMenu();
      const my = ++seq;
      const { id, params } = parseHash();
      const key = routes[id] ? id : def;
      const r = routes[key];
      document.body.classList.remove("menu-open");
      document.querySelectorAll("[data-nav]").forEach((a) => { const act = a.dataset.nav === key; a.classList.toggle("active", act); if (act) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
      document.getElementById("page-title").textContent = r.title;
      document.getElementById("page-sub").textContent = r.sub || "";
      document.title = r.title + " · " + (state.brand || "پنل نمایندگی");
      document.getElementById("top-actions").innerHTML = "";
      const view = document.getElementById("view");
      view.innerHTML = `<div class="loading"><span class="spin lg"></span></div>`;
      try { await r.render(view, params); }
      catch (e) { if (my === seq) view.innerHTML = `<div class="alert bad">${icon("alert")}<div><b>بارگذاری این صفحه ناموفق بود</b><div>${esc(e.message)}</div></div></div><button class="btn" data-act="reload-view">${icon("refresh", "sm")}تلاش دوباره</button>`; }
    }
    on("reload-view", () => go());
    root.addEventListener("hashchange", go);
    go();
    return go;
  }
  function loginPage({ brand, subtitle, onSubmit }) {
    stopTimers(); closeAllModals();
    document.body.className = "";
    document.body.innerHTML = `<div class="login-wrap"><div class="login-theme">${themeBtn()}</div>
      <div class="login-card">
        <div class="login-brand"><div class="logo">${icon("bolt")}</div><h1>${esc(brand)}</h1><p>${esc(subtitle)}</p></div>
        <form class="form" id="login-form" autocomplete="on" novalidate>
          <label class="f"><span>نام کاربری</span><input type="text" name="username" required autocomplete="username" class="ltr" autofocus></label>
          <label class="f"><span>رمز عبور</span><input type="password" name="password" required autocomplete="current-password" class="ltr"></label>
          <div class="login-err hidden" id="login-err" role="alert"></div>
          <button class="btn primary block" type="submit">ورود به پنل</button>
        </form></div></div>`;
    const f = document.getElementById("login-form");
    const err = document.getElementById("login-err");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.classList.add("hidden");
      const d = formData(f);
      if (!d.username || !d.password) { err.textContent = "نام کاربری و رمز عبور را وارد کنید"; err.classList.remove("hidden"); return; }
      const btn = f.querySelector("button[type=submit]");
      const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin"></span>`;
      try { await onSubmit(d); }
      catch (ex) { err.textContent = ex.message; err.classList.remove("hidden"); }
      finally { if (btn.isConnected !== false && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = old; } }
    });
  }
  function pager(total, page, size, act) {
    const pages = Math.max(1, Math.ceil(total / size));
    if (pages <= 1) return total ? `<div class="pager"><span class="muted small">${fa(total)} مورد</span></div>` : "";
    const nums = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
    let prev = 0, out = "";
    [...nums].sort((a, b) => a - b).forEach((p) => {
      if (p - prev > 1) out += `<span class="pg-gap">…</span>`;
      out += `<button class="pg ${p === page ? "active" : ""}" data-act="${act}" data-page="${p}" ${p === page ? 'aria-current="page"' : ""}>${fa(p)}</button>`;
      prev = p;
    });
    return `<div class="pager"><span class="muted small">${fa((page - 1) * size + 1)}–${fa(Math.min(total, page * size))} از ${fa(total)}</span><span class="spacer"></span>
      <button class="pg" data-act="${act}" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""} aria-label="صفحه قبل">${icon("chevr", "sm")}</button>${out}
      <button class="pg" data-act="${act}" data-page="${page + 1}" ${page >= pages ? "disabled" : ""} aria-label="صفحه بعد">${icon("chevl", "sm")}</button></div>`;
  }
  /** KPI / stat card. tone: "" | ok | warn | bad | info | violet | teal */
  const statCard = (label, value, sub = "", tone = "", ico = "", extra = "") =>
    `<div class="card kpi ${tone ? "t-" + tone : ""}"><div class="kpi-top"><span class="kpi-label">${label}</span>${ico ? `<span class="kpi-ico">${icon(ico)}</span>` : ""}</div><div class="kpi-value num">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ""}${extra}</div>`;
  const emptyBox = (t, ico = "box", hint = "") => `<div class="empty">${icon(ico)}<b>${esc(t)}</b>${hint ? `<span>${esc(hint)}</span>` : ""}</div>`;
  const errorBox = (msg) => `<div class="alert bad">${icon("alert")}<div>${esc(msg)}</div></div>`;
  const loadingBox = () => `<div class="loading"><span class="spin"></span></div>`;

  /** Selection model used by the import dialog: survives paging/search, supports select-all over every page. */
  function Selection() {
    const set = new Set();
    return {
      has: (k) => set.has(k), add: (k) => set.add(k), remove: (k) => set.delete(k), toggle: (k, v) => ((v ?? !set.has(k)) ? set.add(k) : set.delete(k)),
      addAll: (ks) => ks.forEach((k) => set.add(k)), removeAll: (ks) => ks.forEach((k) => set.delete(k)), clear: () => set.clear(),
      size: () => set.size, values: () => [...set], keepOnly: (ks) => { const keep = new Set(ks); [...set].forEach((k) => { if (!keep.has(k)) set.delete(k); }); },
      pageState: (ks) => { const n = ks.filter((k) => set.has(k)).length; return n === 0 || !ks.length ? "none" : n === ks.length ? "all" : "some"; },
    };
  }

  const XR = { GB, DAY, state, esc, fa, bytes, speed, date, datetime, dayLabel, hourLabel, ago, expiryText, badge, presence, hwidBadge, meter, usageBar,
    api, every, stopTimers, toast, modal, closeAllModals, confirmBox, busy, copy, formData, downloadCSV, on, menu, closeMenu, shell, router, parseHash,
    loginPage, pager, statCard, emptyBox, errorBox, loadingBox, icon, themeBtn, themePicker, Selection, STATUS };
  root.XR = XR;
  if (typeof module !== "undefined" && module.exports) module.exports = XR;
})(typeof window !== "undefined" ? window : globalThis);
