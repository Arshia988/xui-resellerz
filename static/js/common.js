/* Shared UI helpers for admin & reseller panels (vanilla JS, CSP-safe: no inline handlers). */
"use strict";
const XR = (() => {
  const GB = 1024 ** 3, DAY = 86400000;
  const state = { base: "", onAuthFail: null, acts: {} };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fa = (n) => Number(n).toLocaleString("fa-IR");
  function bytes(b) {
    if (b === null || b === undefined) return "نامحدود";
    b = Number(b);
    const abs = Math.abs(b);
    if (abs >= 1024 ** 4) return (b / 1024 ** 4).toLocaleString("fa-IR", { maximumFractionDigits: 2 }) + " ترابایت";
    if (abs >= GB) return (b / GB).toLocaleString("fa-IR", { maximumFractionDigits: 2 }) + " گیگ";
    if (abs >= 1024 ** 2) return (b / 1024 ** 2).toLocaleString("fa-IR", { maximumFractionDigits: 1 }) + " مگ";
    if (abs >= 1024) return (b / 1024).toLocaleString("fa-IR", { maximumFractionDigits: 0 }) + " کیلو";
    return fa(b) + " بایت";
  }
  const dfmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit" });
  const dtfmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const date = (ms) => (ms ? dfmt.format(new Date(ms)) : "-");
  const datetime = (ms) => (ms ? dtfmt.format(new Date(ms)) : "-");
  function expiryText(c) {
    if (!c.expiry_ms) return "نامحدود";
    if (c.expiry_ms < 0) return fa(Math.round(-c.expiry_ms / DAY)) + " روز (از اولین اتصال)";
    const d = (c.expiry_ms - Date.now()) / DAY;
    if (d <= 0) return "منقضی شده";
    if (d < 1) return fa(Math.max(1, Math.round(d * 24))) + " ساعت";
    return fa(Math.floor(d)) + " روز";
  }
  const STATUS = {
    active: ["فعال", "b-ok"], disabled: ["غیرفعال", "b-gray"], expired: ["منقضی", "b-bad"], depleted: ["اتمام حجم", "b-bad"],
    onhold: ["در انتظار اتصال", "b-info"], missing: ["حذف‌شده از پنل", "b-warn"], locked: ["قفل (تعلیق)", "b-warn"],
    suspended: ["مسدود", "b-bad"],
  };
  const badge = (st, near) => {
    const [t, c] = STATUS[st] || [st, "b-gray"];
    return `<span class="badge ${c}">${t}</span>` + (near && st === "active" ? ` <span class="badge b-warn">رو به اتمام</span>` : "");
  };
  function usageBar(used, total) {
    if (!total) return `<div class="usage"><span class="small">${bytes(used)} / نامحدود</span><div class="bar"><i style="width:0"></i></div></div>`;
    const p = Math.min(100, (used / total) * 100);
    const cls = p >= 100 ? "bad" : p >= 85 ? "warn" : "";
    return `<div class="usage"><span class="small">${bytes(used)} / ${bytes(total)}</span><div class="bar ${cls}"><i style="width:${p.toFixed(1)}%"></i></div></div>`;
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
    if (r.status === 401 && !opts.noAuthRedirect && state.onAuthFail) { state.onAuthFail(); throw new Error((data && data.detail) || "نیاز به ورود"); }
    if (!r.ok) throw new Error((data && data.detail) || `خطا (${r.status})`);
    return data;
  }

  // ---------------- toast / modal ----------------
  function toast(msg, type = "") {
    let box = document.querySelector(".toasts");
    if (!box) { box = document.createElement("div"); box.className = "toasts"; document.body.appendChild(box); }
    const t = document.createElement("div"); t.className = "toast " + type; t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), type === "err" ? 6000 : 3000);
  }
  function modal(title, body, { wide = false, foot = "" } = {}) {
    const bg = document.createElement("div"); bg.className = "modal-bg";
    bg.innerHTML = `<div class="modal ${wide ? "wide" : ""}"><div class="modal-h"><h3>${title}</h3><button class="btn icon ghost" data-close>✕</button></div><div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ""}</div>`;
    bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-close]")) close(); });
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    function close() { bg.remove(); document.removeEventListener("keydown", onKey); }
    document.body.appendChild(bg);
    bg.close = close;
    bg.body = bg.querySelector(".modal-b");
    return bg;
  }
  function confirmBox(text, { okText = "تایید", danger = false } = {}) {
    return new Promise((res) => {
      const m = modal("تایید عملیات", `<p>${text}</p>`, { foot: `<button class="btn ${danger ? "danger" : "primary"}" data-ok>${okText}</button><button class="btn ghost" data-close>انصراف</button>` });
      m.querySelector("[data-ok]").addEventListener("click", () => { m.close(); res(true); });
      m.addEventListener("click", (e) => { if (e.target.closest("[data-close]") || e.target === m) res(false); });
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
      else if (el.type === "number") o[n] = el.value === "" ? null : Number(el.value);
      else o[n] = el.value;
    });
    return o;
  }

  // ---------------- delegated actions ----------------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const fn = state.acts[t.dataset.act];
    if (fn) { e.preventDefault(); fn(t, e); }
  });
  const on = (name, fn) => { state.acts[name] = fn; };

  // ---------------- shell / router ----------------
  function shell({ brand, subtitle, nav, user }) {
    document.body.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand"><div class="logo">⚡</div><div>${esc(brand)}<small>${esc(subtitle)}</small></div></div>
        <nav class="nav">${nav.map((n) => `<a href="#/${n.id}" data-nav="${n.id}"><span class="ico">${n.icon}</span>${n.title}</a>`).join("")}</nav>
        <div class="side-foot"><div class="small muted">وارد شده با</div><div class="bold">${esc(user)}</div>
          <button class="btn sm ghost" style="margin-top:8px;width:100%" data-act="logout">خروج</button></div>
      </aside>
      <div class="overlay" data-act="menu"></div>
      <main class="main">
        <div class="topbar"><div style="display:flex;gap:10px;align-items:center"><button class="btn icon ghost menu-btn" data-act="menu">☰</button><h1 id="page-title"></h1></div><div id="top-actions" class="btn-row"></div></div>
        <div class="content" id="view"></div>
      </main>
    </div>`;
    on("menu", () => document.body.classList.toggle("menu-open"));
  }
  function router(routes, def) {
    async function go() {
      const id = (location.hash.replace(/^#\//, "").split("?")[0]) || def;
      const r = routes[id] || routes[def];
      document.body.classList.remove("menu-open");
      document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (routes[id] ? id : def)));
      document.getElementById("page-title").textContent = r.title;
      document.getElementById("top-actions").innerHTML = "";
      const view = document.getElementById("view");
      view.innerHTML = `<div class="loading"><span class="spin"></span></div>`;
      try { await r.render(view); } catch (e) { view.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
    }
    window.addEventListener("hashchange", go);
    go();
    return go;
  }
  function loginPage({ brand, subtitle, onSubmit }) {
    document.body.innerHTML = `<div class="login-wrap"><div class="card login">
      <div class="brand"><div class="logo">⚡</div><div>${esc(brand)}<small>${esc(subtitle)}</small></div></div>
      <form class="form" id="login-form" autocomplete="on">
        <label class="f">نام کاربری<input type="text" name="username" required autocomplete="username" class="ltr"></label>
        <label class="f">رمز عبور<input type="password" name="password" required autocomplete="current-password" class="ltr"></label>
        <button class="btn primary" type="submit">ورود</button>
      </form></div></div>`;
    const f = document.getElementById("login-form");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = f.querySelector("button");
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
  const statCard = (label, value, sub = "", cls = "") => `<div class="card stat ${cls}"><span class="label">${label}</span><span class="value">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ""}</div>`;

  return { GB, DAY, state, esc, fa, bytes, date, datetime, expiryText, badge, usageBar, api, toast, modal, confirmBox, busy, copy, formData, on, shell, router, loginPage, pager, statCard, STATUS };
})();

/* ---------- Client management UI shared by both panels ---------- */
const ClientUI = (() => {
  const { esc, fa, bytes, date, datetime, expiryText, badge, usageBar, api, toast, modal, confirmBox, busy, copy, formData, on } = XR;
  let ctx = { isAdmin: false, inbounds: [], resellers: [], perms: {}, onChange: () => {} };
  const setContext = (c) => { ctx = { ...ctx, ...c }; };
  const ibName = (id) => { const i = ctx.inbounds.find((x) => x.id === id); return i ? `${i.remark} (${i.protocol}:${i.port})` : `#${id}`; };

  function inboundChecks(selected = []) {
    if (!ctx.inbounds.length) return `<div class="alert warn">هیچ اینباند مجازی وجود ندارد.</div>`;
    return `<div class="chips">${ctx.inbounds.map((i) => `<label class="chip-check"><input type="checkbox" name="inbound_ids" data-multi value="${i.id}" ${selected.includes(i.id) ? "checked" : ""}>${esc(i.remark)} <span class="muted small">${esc(i.protocol)}:${i.port}</span></label>`).join("")}</div>`;
  }

  function createDialog() {
    const resSel = ctx.isAdmin ? `<label class="f">نماینده مالک<select name="reseller_id"><option value="">بدون نماینده (مدیر)</option>${ctx.resellers.map((r) => `<option value="${r.id}">${esc(r.username)} ${r.name ? "- " + esc(r.name) : ""}</option>`).join("")}</select></label>` : "";
    const credit = ctx.isAdmin ? "" : `<div class="alert info">اعتبار باقی‌مانده شما: <b>${bytes(ctx.perms.credit)}</b>${ctx.perms.max_days ? ` · حداکثر مدت: ${fa(ctx.perms.max_days)} روز` : ""}${ctx.perms.max_user_gb ? ` · حداکثر حجم هر کاربر: ${fa(ctx.perms.max_user_gb)} گیگ` : ""}</div>`;
    const m = modal("ساخت کاربر جدید", `${credit}<form class="form" id="cf">
      ${resSel}
      <label class="f">نام کاربری<input type="text" name="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]{2,31}" class="ltr" placeholder="user123"><span class="hint">فقط حروف انگلیسی، عدد و _ . -</span></label>
      <div class="row"><label class="f">حجم (گیگابایت)<input type="number" name="gb" min="0" step="0.01" required value="30">${ctx.isAdmin ? `<span class="hint">۰ = نامحدود</span>` : ""}</label>
      <label class="f">مدت (روز)<input type="number" name="days" min="0" step="1" required value="30">${ctx.isAdmin ? `<span class="hint">۰ = نامحدود</span>` : ""}</label></div>
      <div class="row"><label class="f">محدودیت تعداد IP<input type="number" name="limit_ip" min="0" value="0"><span class="hint">۰ = بدون محدودیت</span></label>
      <label class="f">یادداشت<input type="text" name="note" maxlength="200"></label></div>
      <label class="check"><input type="checkbox" name="start_on_first_use"> شروع زمان از اولین اتصال</label>
      <div class="f"><span class="small muted">اینباندها</span><span id="cf-ibs">${inboundChecks(ctx.inbounds.length === 1 ? [ctx.inbounds[0].id] : [])}</span></div>
    </form>`, { foot: `<button class="btn primary" data-save>ساخت کاربر</button><button class="btn ghost" data-close>انصراف</button>` });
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
      const c = await api("/clients", { method: "POST", body: d });
      m.close(); toast("کاربر ساخته شد و روی پنل اعمال شد", "ok"); ctx.onChange(); open(c.id);
    }).catch(() => {}));
  }

  async function open(id) {
    const m = modal("مدیریت کاربر", `<div class="loading"><span class="spin"></span></div>`, { wide: true });
    async function load() {
      const c = await api(`/clients/${id}`);
      render(c);
    }
    function render(c) {
      m.querySelector(".modal-h h3").innerHTML = `${esc(c.username)} ${badge(c.status, c.near)}`;
      const links = (c.links || []).map((l, i) => `<div class="link-box"><span class="mono">${esc(l)}</span><button class="btn sm" data-copy="${i}">کپی</button><button class="btn sm ghost" data-qr="${i}">QR</button></div>`).join("");
      const sub = c.sub_url ? `<div class="link-box"><span class="mono">${esc(c.sub_url)}</span><button class="btn sm primary" data-copysub>کپی</button><button class="btn sm ghost" data-qrsub>QR</button></div>` : `<div class="hint">آدرس سابسکریپشن تنظیم نشده (SUB_BASE_URL)</div>`;
      const perms = ctx.perms;
      m.body.innerHTML = `
        ${!c.live ? `<div class="alert warn">اطلاعات زنده از پنل دریافت نشد؛ داده‌ها مربوط به آخرین همگام‌سازی است.</div>` : ""}
        ${c.status === "missing" ? `<div class="alert bad">این کاربر در پنل ثنایی پیدا نشد (احتمالاً مستقیماً از پنل حذف شده است).</div>` : ""}
        <div class="kv">
          <div><div class="k">مصرف</div><div class="v">${usageBar(c.used, c.total)}</div></div>
          <div><div class="k">باقی‌مانده حجم</div><div class="v">${c.total ? bytes(c.remaining) : "نامحدود"}</div></div>
          <div><div class="k">زمان باقی‌مانده</div><div class="v">${expiryText(c)}</div></div>
          <div><div class="k">تاریخ انقضا</div><div class="v">${c.expiry_ms > 0 ? date(c.expiry_ms) : "-"}</div></div>
          <div><div class="k">آپلود / دانلود</div><div class="v small">${bytes(c.up)} / ${bytes(c.down)}</div></div>
          <div><div class="k">محدودیت IP</div><div class="v">${c.limit_ip ? fa(c.limit_ip) : "ندارد"}</div></div>
          <div><div class="k">آخرین اتصال</div><div class="v small">${datetime(c.last_online)}</div></div>
          <div><div class="k">شناسه در پنل</div><div class="v mono">${esc(c.email)}</div></div>
          ${ctx.isAdmin ? `<div><div class="k">نماینده</div><div class="v">${esc(c.reseller || "مدیر")}</div></div>` : ""}
        </div>
        <div class="small muted" style="margin:8px 0 2px">اینباندها: ${c.inbound_ids.map(ibName).map(esc).join("، ")}</div>
        ${c.note ? `<div class="small muted">یادداشت: ${esc(c.note)}</div>` : ""}
        <div class="tabs" style="margin-top:14px">
          <button data-tab="links" class="active">لینک‌ها</button><button data-tab="renew">تمدید</button>
          <button data-tab="traffic">حجم</button><button data-tab="time">زمان</button><button data-tab="edit">ویرایش</button><button data-tab="more">سایر</button>
        </div>
        <div data-pane="links"><h4 style="margin:4px 0 8px">لینک سابسکریپشن</h4>${sub}
          <h4 style="margin:14px 0 8px">کانفیگ‌ها</h4>${links || `<div class="hint">${esc(c.link_error || "لینکی دریافت نشد")}</div>`}<div id="qr-area"></div></div>
        <div data-pane="renew" class="hidden"><form class="form" data-f="renew">
          <div class="hint">تمدید کامل: مصرف صفر می‌شود، حجم و زمان جدید از همین الان شروع می‌شود.${!ctx.isAdmin && perms.allow_refund ? " حجم استفاده‌نشده قبلی به اعتبار شما برمی‌گردد." : ""}</div>
          <div class="row"><label class="f">حجم جدید (گیگ)<input type="number" name="gb" min="0" step="0.01" value="${c.total ? +(c.total / XR.GB).toFixed(2) : 30}" required></label>
          <label class="f">مدت جدید (روز)<input type="number" name="days" min="0" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"> شروع از اولین اتصال</label>
          <div><button class="btn primary" data-do="renew">تمدید کامل</button></div></form></div>
        <div data-pane="traffic" class="hidden"><form class="form" data-f="traffic">
          <div class="row"><label class="f">نوع<select name="mode"><option value="add">افزایش حجم</option><option value="set">تنظیم حجم کل</option></select></label>
          <label class="f">مقدار (گیگ)<input type="number" name="gb" step="0.01" value="10" required><span class="hint">در حالت «تنظیم»، کاهش حجم تا حداقل میزان مصرف‌شده مجاز است.</span></label></div>
          <div><button class="btn primary" data-do="traffic">اعمال</button></div></form></div>
        <div data-pane="time" class="hidden"><form class="form" data-f="expiry">
          <div class="row"><label class="f">نوع<select name="mode"><option value="add">افزودن روز</option><option value="set">تنظیم از امروز</option></select></label>
          <label class="f">روز<input type="number" name="days" step="1" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"> (در حالت تنظیم) شروع از اولین اتصال</label>
          <div><button class="btn primary" data-do="expiry">اعمال</button></div></form></div>
        <div data-pane="edit" class="hidden"><form class="form" data-f="edit">
          <div class="row"><label class="f">محدودیت IP<input type="number" name="limit_ip" min="0" value="${c.limit_ip}"></label>
          <label class="f">یادداشت<input type="text" name="note" value="${esc(c.note)}" maxlength="200"></label></div>
          <div class="f"><span class="small muted">اینباندها</span>${inboundChecks(c.inbound_ids)}</div>
          <div><button class="btn primary" data-do="edit">ذخیره</button></div></form></div>
        <div data-pane="more" class="hidden"><div class="btn-row">
          ${c.enable ? `<button class="btn" data-do="disable">غیرفعال‌سازی</button>` : `<button class="btn ok" data-do="enable">فعال‌سازی</button>`}
          ${ctx.isAdmin || perms.can_reset_traffic ? `<button class="btn" data-do="reset">ریست مصرف</button>` : ""}
          <button class="btn" data-do="regen">تغییر لینک‌ها (UUID/Sub)</button>
          ${ctx.isAdmin || perms.can_delete ? `<button class="btn danger" data-do="delete">حذف کاربر</button>` : ""}
          ${ctx.isAdmin ? `<button class="btn ghost" data-do="transfer">انتقال به نماینده دیگر</button>` : ""}
        </div><p class="hint">${!ctx.isAdmin && perms.can_reset_traffic ? "ریست مصرف معادل حجم مصرف‌شده از اعتبار شما کم می‌کند. " : ""}با تغییر لینک‌ها، لینک‌های قبلی کاربر از کار می‌افتند.</p></div>`;

      m.body.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
        m.body.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("active", x === b));
        m.body.querySelectorAll("[data-pane]").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== b.dataset.tab));
      }));
      const showQR = (text) => { m.body.querySelector("#qr-area").innerHTML = `<div class="qr" style="margin-top:10px"><img alt="QR" src="${XR.state.base}/qr?data=${encodeURIComponent(text)}"></div>`; };
      m.body.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(c.links[+b.dataset.copy])));
      m.body.querySelectorAll("[data-qr]").forEach((b) => b.addEventListener("click", () => showQR(c.links[+b.dataset.qr])));
      const cs = m.body.querySelector("[data-copysub]"); if (cs) cs.addEventListener("click", () => copy(c.sub_url));
      const qs = m.body.querySelector("[data-qrsub]"); if (qs) qs.addEventListener("click", () => showQR(c.sub_url));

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
          else if (what === "edit") { d.limit_ip = d.limit_ip || 0; await act(b, () => api(`/clients/${id}/edit`, { method: "POST", body: d })); }
          else if (what === "enable" || what === "disable") await act(b, () => api(`/clients/${id}/enable`, { method: "POST", body: { enable: what === "enable" } }));
          else if (what === "reset") { if (!(await confirmBox("مصرف این کاربر صفر شود؟"))) return; await act(b, () => api(`/clients/${id}/reset`, { method: "POST" })); }
          else if (what === "regen") { if (!(await confirmBox("لینک‌های فعلی کاربر باطل و لینک جدید ساخته شود؟"))) return; await act(b, () => api(`/clients/${id}/regenerate`, { method: "POST" })); }
          else if (what === "delete") {
            if (!(await confirmBox(`کاربر «${esc(c.username)}» از پنل ثنایی حذف شود؟ این عمل برگشت‌ناپذیر است.`, { danger: true, okText: "حذف" }))) return;
            await busy(b, async () => { const r = await api(`/clients/${id}`, { method: "DELETE" }); toast(r.refunded ? `حذف شد. ${bytes(r.refunded)} به اعتبار برگشت` : "حذف شد", "ok"); });
            m.close(); ctx.onChange();
          } else if (what === "transfer") {
            const t = modal("انتقال کاربر", `<label class="f">نماینده مقصد<select id="tr-sel"><option value="">مدیر (بدون نماینده)</option>${ctx.resellers.map((r) => `<option value="${r.id}">${esc(r.username)}</option>`).join("")}</select></label><p class="hint">اعتبار نمایندگان تغییر نمی‌کند.</p>`, { foot: `<button class="btn primary" data-ok>انتقال</button><button class="btn ghost" data-close>انصراف</button>` });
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
    if (!items.length) return `<div class="empty">کاربری یافت نشد</div>`;
    return `<div class="table-wrap"><table class="t responsive"><thead><tr><th>نام کاربری</th>${showReseller ? "<th>نماینده</th>" : ""}<th>وضعیت</th><th>مصرف</th><th>زمان باقی‌مانده</th><th>ساخت</th><th></th></tr></thead><tbody>
      ${items.map((c) => `<tr class="click" data-act="open-client" data-id="${c.id}">
        <td data-l="نام کاربری"><b class="ltr">${esc(c.username)}</b>${c.note ? `<div class="small muted">${esc(c.note)}</div>` : ""}</td>
        ${showReseller ? `<td data-l="نماینده">${esc(c.reseller || "مدیر")}</td>` : ""}
        <td data-l="وضعیت">${badge(c.status, c.near)}</td>
        <td data-l="مصرف">${usageBar(c.used, c.total)}</td>
        <td data-l="زمان">${expiryText(c)}</td>
        <td data-l="ساخت" class="small muted">${date(c.created_at)}</td>
        <td><button class="btn sm ghost" data-act="open-client" data-id="${c.id}">مدیریت</button></td></tr>`).join("")}
    </tbody></table></div>`;
  }
  on("open-client", (t) => open(Number(t.dataset.id)));

  const STATUS_FILTER = `<option value="">همه وضعیت‌ها</option><option value="active">فعال</option><option value="inactive">غیرفعال (همه)</option><option value="disabled">غیرفعال دستی</option><option value="expired">منقضی</option><option value="depleted">اتمام حجم</option><option value="near">رو به اتمام</option><option value="onhold">در انتظار اتصال</option><option value="missing">حذف‌شده از پنل</option><option value="locked">قفل</option>`;

  return { setContext, createDialog, open, table, STATUS_FILTER, ibName };
})();
