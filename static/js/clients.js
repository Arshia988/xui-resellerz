/* ClientUI: user (panel client) management shared by both panels (window.ClientUI).
   Table with sortable columns + row action menu, filter toolbar, create dialog and the detail dialog. */
"use strict";
(function (root) {
  const XR = root.XR, XRCharts = root.XRCharts;
  if (!XR || !XRCharts) throw new Error("clients.js requires core.js and charts.js");
  const { esc, fa, bytes, date, datetime, ago, expiryText, badge, presence, hwidBadge, meter, usageBar, api, toast, modal, confirmBox, busy, copy, formData, on, icon } = XR;
  let ctx = { isAdmin: false, inbounds: [], resellers: [], perms: {}, onChange: () => {} };
  const setContext = (c) => { ctx = { ...ctx, ...c }; };
  const hwidOK = () => !!(XR.state.features && XR.state.features.hwid);
  const ibName = (id) => { const i = ctx.inbounds.find((x) => x.id === id); return i ? `${i.remark} (${i.protocol}:${i.port})` : `#${id}`; };
  const BILLING = { usage: ["کسر مصرف واقعی", "b-violet"], alloc: ["پیش‌پرداخت حجم", "b-gray"] };
  const rows = new Map(); // id -> last rendered client (row menus)
  const canDelete = () => ctx.isAdmin || !!ctx.perms.can_delete;

  function inboundChecks(selected = []) {
    if (!ctx.inbounds.length) return `<div class="alert warn">${icon("alert")}<div>هیچ اینباند مجازی وجود ندارد.</div></div>`;
    return `<div class="chips">${ctx.inbounds.map((i) => `<label class="chip-check"><input type="checkbox" name="inbound_ids" data-multi value="${i.id}" ${selected.includes(i.id) ? "checked" : ""}><span>${esc(i.remark)}</span><small class="ltr">${esc(i.protocol)}:${i.port}</small></label>`).join("")}</div>`;
  }
  const hwidField = (val = 0) => hwidOK()
    ? `<label class="f"><span>محدودیت دستگاه (HWID)</span><input type="number" name="limit_hwid" min="0" max="100" value="${val}"><small class="hint">۰ = بدون محدودیت · هنگام دریافت سابسکریپشن اعمال می‌شود</small></label>`
    : `<label class="f"><span>محدودیت دستگاه (HWID)</span><input type="number" value="0" disabled><small class="hint">پنل متصل پشتیبانی نمی‌کند (3x-ui 3.7.0+)</small></label>`;
  const presets = (name, vals, unit) => `<div class="presets" data-preset="${name}">${vals.map((v) => `<button type="button" class="chip" data-v="${v}">${fa(v)} ${unit}</button>`).join("")}</div>`;
  function bindPresets(scope) {
    scope.querySelectorAll("[data-preset]").forEach((g) => g.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => {
      const inp = scope.querySelector(`[name="${g.dataset.preset}"]`); if (inp) inp.value = b.dataset.v;
      g.querySelectorAll("[data-v]").forEach((x) => x.classList.toggle("active", x === b));
    })));
  }

  // ---------------- create ----------------
  function createDialog() {
    const resSel = ctx.isAdmin ? `<label class="f"><span>نماینده مالک</span><select name="reseller_id"><option value="">بدون نماینده (مدیر)</option>${ctx.resellers.map((r) => `<option value="${r.id}">${esc(r.username)}${r.name ? " - " + esc(r.name) : ""}</option>`).join("")}</select></label>` : "";
    const credit = ctx.isAdmin ? "" : `<div class="alert info">${icon("wallet")}<div>اعتبار باقی‌مانده: <b>${bytes(ctx.perms.credit)}</b>${ctx.perms.max_days ? ` · حداکثر مدت: ${fa(ctx.perms.max_days)} روز` : ""}${ctx.perms.max_user_gb ? ` · حداکثر حجم هر کاربر: ${fa(ctx.perms.max_user_gb)} گیگ` : ""}</div></div>`;
    const m = modal("ساخت کاربر جدید", `${credit}<form class="form" id="cf" novalidate>
      <fieldset><legend>مشخصات</legend>
        ${resSel}
        <label class="f"><span>نام کاربری</span><input type="text" name="username" required minlength="3" maxlength="32" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]{2,31}" class="ltr" placeholder="user123" autocomplete="off"><small class="hint">۳ تا ۳۲ کاراکتر: حروف انگلیسی، عدد و _ . -</small></label>
        <label class="f"><span>یادداشت <small class="muted">(اختیاری)</small></span><input type="text" name="note" maxlength="200"></label></fieldset>
      <fieldset><legend>حجم و مدت</legend>
        <div class="row"><label class="f"><span>حجم (گیگابایت)</span><input type="number" name="gb" min="0" step="0.01" required value="30">${ctx.isAdmin ? `<small class="hint">۰ = نامحدود</small>` : ""}</label>
        <label class="f"><span>مدت (روز)</span><input type="number" name="days" min="0" step="1" required value="30">${ctx.isAdmin ? `<small class="hint">۰ = نامحدود</small>` : ""}</label></div>
        <div class="row"><div>${presets("gb", [10, 20, 30, 50, 100], "گیگ")}</div><div>${presets("days", [7, 30, 60, 90], "روز")}</div></div>
        <label class="check"><input type="checkbox" name="start_on_first_use"><span>شروع زمان از اولین اتصال</span></label></fieldset>
      <fieldset><legend>محدودیت‌ها</legend>
        <div class="row"><label class="f"><span>محدودیت تعداد IP</span><input type="number" name="limit_ip" min="0" value="0"><small class="hint">۰ = بدون محدودیت</small></label>${hwidField(0)}</div></fieldset>
      <fieldset><legend>اینباندها</legend><div id="cf-ibs">${inboundChecks(ctx.inbounds.length === 1 ? [ctx.inbounds[0].id] : [])}</div></fieldset>
    </form>`, { size: "md", icon: "plus", foot: `<button class="btn primary" data-save>${icon("plus", "sm")}ساخت کاربر</button><button class="btn ghost" data-close>انصراف</button>` });
    const f = m.querySelector("#cf");
    bindPresets(f);
    if (ctx.isAdmin) {
      f.querySelector("[name=reseller_id]").addEventListener("change", (e) => {
        const r = ctx.resellers.find((x) => String(x.id) === e.target.value);
        const allowed = r ? r.allowed_inbounds : null;
        m.querySelectorAll("#cf-ibs label").forEach((l) => { const id = Number(l.querySelector("input").value); l.classList.toggle("dim", !!allowed && !allowed.includes(id)); });
      });
    }
    m.querySelector("[data-save]").addEventListener("click", (e) => busy(e.currentTarget, async () => {
      if (!f.reportValidity()) throw new Error("فیلدهای فرم را بررسی کنید");
      const d = formData(f);
      d.username = (d.username || "").trim();
      if (!d.inbound_ids || !d.inbound_ids.length) throw new Error("حداقل یک اینباند انتخاب کنید");
      if (ctx.isAdmin) d.reseller_id = d.reseller_id ? Number(d.reseller_id) : null; else delete d.reseller_id;
      d.limit_ip = d.limit_ip || 0;
      d.limit_hwid = d.limit_hwid || 0;
      const c = await api("/clients", { method: "POST", body: d });
      m.close(); toast("کاربر ساخته شد و روی پنل ثنایی اعمال شد", "ok"); ctx.onChange(); open(c.id);
    }).catch(() => {}));
  }

  // ---------------- detail ----------------
  const TABS = [["links", "لینک‌ها", "link"], ["usage", "نمودار مصرف", "chart"], ["devices", "دستگاه‌ها", "phone"], ["renew", "تمدید", "renew"],
    ["traffic", "حجم", "gauge"], ["time", "زمان", "clock"], ["edit", "ویرایش", "edit"], ["more", "سایر", "more"]];
  async function open(id, initialTab = "links") {
    const m = modal("مدیریت کاربر", XR.loadingBox(), { size: "lg" });
    let tab = initialTab;
    async function load() { render(await api(`/clients/${id}`)); }
    function render(c) {
      rows.set(c.id, c);
      m.setTitle(`${presence(c, false)}<span class="ltr">${esc(c.username)}</span>${badge(c.status, c.near)}`);
      const links = (c.links || []).map((l, i) => `<div class="link-box"><code>${esc(l)}</code><button class="btn sm" data-copy="${i}">${icon("copy", "sm")}کپی</button><button class="btn sm ghost icon" data-qr="${i}" title="QR" aria-label="QR">${icon("qr", "sm")}</button></div>`).join("");
      const sub = c.sub_url ? `<div class="link-box"><code>${esc(c.sub_url)}</code><button class="btn sm primary" data-copysub>${icon("copy", "sm")}کپی</button><button class="btn sm ghost icon" data-qrsub title="QR" aria-label="QR">${icon("qr", "sm")}</button></div>` : `<p class="hint">آدرس سابسکریپشن تنظیم نشده (SUB_BASE_URL)</p>`;
      const perms = ctx.perms;
      const [bt, bc] = BILLING[c.billing] || BILLING.alloc;
      const pct = c.total ? Math.min(100, (c.used / c.total) * 100) : 0;
      m.body.innerHTML = `
        ${!c.live ? `<div class="alert warn">${icon("alert")}<div>اطلاعات زنده از پنل دریافت نشد؛ داده‌ها مربوط به آخرین همگام‌سازی است.</div></div>` : ""}
        ${c.status === "missing" ? `<div class="alert bad">${icon("alert")}<div>این کاربر در پنل ثنایی پیدا نشد (احتمالاً مستقیماً از پنل حذف شده است).</div></div>` : ""}
        ${c.credit_hold ? `<div class="alert warn">${icon("wallet")}<div>به دلیل اتمام اعتبار نماینده موقتاً متوقف شده و پس از شارژ اعتبار خودکار فعال می‌شود.</div></div>` : ""}
        <div class="cd-summary">
          <div class="cd-usage"><div class="cd-usage-top"><span class="muted small">مصرف</span><b class="num">${bytes(c.used)} <span class="muted">/ ${c.total ? bytes(c.total) : "نامحدود"}</span></b></div>${meter(c.used, c.total)}
            <div class="cd-usage-foot small"><span>باقی‌مانده: <b>${c.total ? bytes(c.remaining) : "نامحدود"}</b></span>${c.total ? `<span class="muted num">${fa(pct.toFixed(0))}٪</span>` : ""}</div></div>
          <div class="kv">
            <div><span class="k">زمان باقی‌مانده</span><span class="v">${expiryText(c)}</span></div>
            <div><span class="k">تاریخ انقضا</span><span class="v">${c.expiry_ms > 0 ? date(c.expiry_ms) : "-"}</span></div>
            <div><span class="k">وضعیت اتصال</span><span class="v">${presence(c)}</span></div>
            <div><span class="k">آخرین اتصال</span><span class="v small">${datetime(c.last_online)}</span></div>
            <div><span class="k">دستگاه‌ها (HWID)</span><span class="v">${hwidBadge(c)}</span></div>
            <div><span class="k">محدودیت IP</span><span class="v">${c.limit_ip ? fa(c.limit_ip) : "ندارد"}</span></div>
            <div><span class="k">آپلود / دانلود</span><span class="v small num">${bytes(c.up)} / ${bytes(c.down)}</span></div>
            <div><span class="k">نحوه کسر اعتبار</span><span class="v"><span class="badge ${bc}">${bt}</span></span></div>
            <div><span class="k">شناسه در پنل</span><span class="v ltr mono">${esc(c.email)}</span></div>
            ${ctx.isAdmin ? `<div><span class="k">نماینده</span><span class="v">${esc(c.reseller || "مدیر")}</span></div>` : ""}
          </div>
        </div>
        <p class="small muted cd-meta">اینباندها: ${c.inbound_ids.map(ibName).map(esc).join("، ") || "-"}${c.note ? ` · یادداشت: ${esc(c.note)}` : ""}</p>
        <div class="tabs" role="tablist">${TABS.map(([k, t, ic]) => `<button data-tab="${k}" role="tab">${icon(ic, "sm")}${t}</button>`).join("")}</div>
        <div data-pane="links"><h4 class="pane-h">لینک سابسکریپشن</h4>${sub}
          <h4 class="pane-h">کانفیگ‌ها</h4>${links || `<p class="hint">${esc(c.link_error || "لینکی دریافت نشد")}</p>`}<div id="qr-area"></div></div>
        <div data-pane="usage"><div id="cu-chart">${XR.loadingBox()}</div></div>
        <div data-pane="devices"><div id="dev-box">${XR.loadingBox()}</div></div>
        <div data-pane="renew"><form class="form" data-f="renew" novalidate>
          <p class="hint">تمدید کامل: مصرف صفر می‌شود و حجم و زمان جدید از همین الان شروع می‌شود.${c.billing === "usage" ? " مصرف این کاربر «کسر مصرف واقعی» است؛ مصرف تا این لحظه تسویه می‌شود." : !ctx.isAdmin && perms.allow_refund ? " حجم استفاده‌نشده قبلی به اعتبار شما برمی‌گردد." : ""}</p>
          <div class="row"><label class="f"><span>حجم جدید (گیگ)</span><input type="number" name="gb" min="0" step="0.01" value="${c.total ? +(c.total / XR.GB).toFixed(2) : 30}" required></label>
          <label class="f"><span>مدت جدید (روز)</span><input type="number" name="days" min="0" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"><span>شروع از اولین اتصال</span></label>
          <div><button class="btn primary" data-do="renew">${icon("renew", "sm")}تمدید کامل</button></div></form></div>
        <div data-pane="traffic"><form class="form" data-f="traffic" novalidate>
          <div class="row"><label class="f"><span>نوع</span><select name="mode"><option value="add">افزایش حجم</option><option value="set">تنظیم حجم کل</option></select></label>
          <label class="f"><span>مقدار (گیگ)</span><input type="number" name="gb" step="0.01" value="10" required><small class="hint">در حالت «تنظیم»، کاهش تا حداقل میزان مصرف‌شده مجاز است.</small></label></div>
          <div><button class="btn primary" data-do="traffic">اعمال</button></div></form></div>
        <div data-pane="time"><form class="form" data-f="expiry" novalidate>
          <div class="row"><label class="f"><span>نوع</span><select name="mode"><option value="add">افزودن روز</option><option value="set">تنظیم از امروز</option></select></label>
          <label class="f"><span>روز</span><input type="number" name="days" step="1" value="30" required></label></div>
          <label class="check"><input type="checkbox" name="start_on_first_use"><span>(در حالت تنظیم) شروع از اولین اتصال</span></label>
          <div><button class="btn primary" data-do="expiry">اعمال</button></div></form></div>
        <div data-pane="edit"><form class="form" data-f="edit" novalidate>
          <div class="row"><label class="f"><span>محدودیت IP</span><input type="number" name="limit_ip" min="0" value="${c.limit_ip}"></label>${hwidField(c.limit_hwid)}</div>
          <label class="f"><span>یادداشت</span><input type="text" name="note" value="${esc(c.note)}" maxlength="200"></label>
          <div class="f"><span>اینباندها</span>${inboundChecks(c.inbound_ids)}</div>
          <div><button class="btn primary" data-do="edit">ذخیره تغییرات</button></div></form></div>
        <div data-pane="more"><div class="action-list">
          ${c.enable ? `<button class="btn" data-do="disable">${icon("power", "sm")}غیرفعال‌سازی</button>` : `<button class="btn ok" data-do="enable">${icon("power", "sm")}فعال‌سازی</button>`}
          ${ctx.isAdmin || perms.can_reset_traffic ? `<button class="btn" data-do="reset">${icon("gauge", "sm")}ریست مصرف</button>` : ""}
          <button class="btn" data-do="regen">${icon("refresh", "sm")}تغییر لینک‌ها (UUID/Sub)</button>
          ${ctx.isAdmin ? `<button class="btn" data-do="transfer">${icon("store", "sm")}انتقال به نماینده دیگر</button>` : ""}
          ${ctx.isAdmin && c.reseller_id ? `<button class="btn" data-do="billing">${icon("wallet", "sm")}${c.billing === "usage" ? "تغییر به پیش‌پرداخت حجم" : "تغییر به کسر مصرف واقعی"}</button>` : ""}
          ${canDelete() ? `<button class="btn soft-danger" data-do="delete">${icon("trash", "sm")}حذف کاربر</button>` : ""}
        </div><p class="hint">${!ctx.isAdmin && perms.can_reset_traffic && c.billing !== "usage" ? "ریست مصرف معادل حجم مصرف‌شده از اعتبار شما کم می‌کند. " : ""}با تغییر لینک‌ها، لینک‌های قبلی کاربر از کار می‌افتند.</p></div>`;

      const setTab = (t) => {
        if (!TABS.some(([k]) => k === t)) t = "links";
        tab = t;
        m.body.querySelectorAll("[data-tab]").forEach((x) => { x.classList.toggle("active", x.dataset.tab === t); x.setAttribute("aria-selected", String(x.dataset.tab === t)); });
        m.body.querySelectorAll("[data-pane]").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== t));
        if (t === "usage") loadUsage();
        if (t === "devices") loadDevices();
      };
      m.body.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
      setTab(tab);
      const showQR = (text) => { m.body.querySelector("#qr-area").innerHTML = `<div class="qr"><img alt="QR" src="${XR.state.base}/qr?data=${encodeURIComponent(text)}"></div>`; };
      m.body.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(c.links[+b.dataset.copy])));
      m.body.querySelectorAll("[data-qr]").forEach((b) => b.addEventListener("click", () => showQR(c.links[+b.dataset.qr])));
      const cs = m.body.querySelector("[data-copysub]"); if (cs) cs.addEventListener("click", () => copy(c.sub_url));
      const qs = m.body.querySelector("[data-qrsub]"); if (qs) qs.addEventListener("click", () => showQR(c.sub_url));

      async function loadUsage() {
        const box = m.body.querySelector("#cu-chart");
        try {
          const u = await api(`/clients/${id}/usage`, { params: { days: 30 } });
          const data = u.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes, tip: `${XR.dayLabel(d.day)}: ${bytes(d.bytes)}${d.billed ? ` · کسر: ${bytes(d.billed)}` : ""}` }));
          box.innerHTML = `<p class="small muted">مصرف واقعی ۳۰ روز اخیر: <b>${bytes(u.total)}</b></p><div class="chart">${XRCharts.bars(data, { height: 190, fmt: (v) => bytes(v, true), labelEvery: 5, highlightLast: true })}</div>`;
        } catch (e) { box.innerHTML = XR.errorBox(e.message); }
      }
      async function loadDevices() {
        const box = m.body.querySelector("#dev-box");
        try {
          const d = await api(`/clients/${id}/devices`);
          if (!d.supported) { box.innerHTML = `<div class="alert info">${icon("info")}<div>${esc(d.reason)}<br><span class="small">محدودیت دستگاه در 3x-ui هنگام دریافت سابسکریپشن با هدر <span class="ltr mono">x-hwid</span> (مثلاً در اپ Happ) اعمال می‌شود.</span></div></div>`; return; }
          const lim = d.limit ? `${fa(d.count)} از ${fa(d.limit)} دستگاه` : `${fa(d.count)} دستگاه (بدون محدودیت)`;
          box.innerHTML = `<div class="pane-bar"><b>${icon("phone", "sm")}دستگاه‌های ثبت‌شده: ${lim}</b>${d.devices.length ? `<button class="btn sm soft-danger" data-dclear>${icon("trash", "sm")}حذف همه</button>` : ""}</div>
            ${d.devices.map((x) => `<div class="dev"><div class="dev-ico">${icon("phone")}</div><div class="dev-m"><b>${esc(x.model || x.os || "دستگاه")} ${x.blocked ? '<span class="badge b-bad">مسدود</span>' : ""}</b>
              <span class="small muted">${esc([x.os, x.os_version].filter(Boolean).join(" "))}${x.user_agent ? " · " + esc(x.user_agent) : ""}</span>
              <span class="xs muted">شناسه: <span class="mono">${esc(x.fingerprint)}</span> · اولین: ${esc(datetime(x.first_seen))} · آخرین: ${esc(ago(x.last_seen))}</span></div>
              ${x.blocked ? "" : `<button class="btn sm ghost icon" data-ddel="${x.id}" title="حذف دستگاه" aria-label="حذف دستگاه">${icon("trash", "sm")}</button>`}</div>`).join("") || XR.emptyBox("هنوز دستگاهی ثبت نشده", "phone")}
            <p class="hint">حذف دستگاه یک جای خالی آزاد می‌کند؛ اگر همان دستگاه دوباره سابسکریپشن را بگیرد، دوباره ثبت می‌شود. تغییر سقف از تب «ویرایش».</p>`;
          box.querySelectorAll("[data-ddel]").forEach((b) => b.addEventListener("click", () => busy(b, async () => { await api(`/clients/${id}/devices/${b.dataset.ddel}`, { method: "DELETE" }); toast("دستگاه حذف شد", "ok"); loadDevices(); }).catch(() => {})));
          const cl = box.querySelector("[data-dclear]");
          if (cl) cl.addEventListener("click", async () => { if (!(await confirmBox("همه دستگاه‌های ثبت‌شده این کاربر حذف شوند؟", { danger: true, okText: "حذف همه" }))) return; busy(cl, async () => { await api(`/clients/${id}/devices`, { method: "DELETE" }); toast("دستگاه‌ها حذف شدند", "ok"); loadDevices(); }).catch(() => {}); });
        } catch (e) { box.innerHTML = XR.errorBox(e.message); }
      }

      const act = async (btn, fn, msg) => {
        await busy(btn, async () => { const r = await fn(); toast(msg || "انجام شد و روی پنل اعمال شد", "ok"); ctx.onChange(); return r; });
        await load();
      };
      m.body.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", async (e) => {
        e.preventDefault();
        const what = b.dataset.do; const form = b.closest("form"); const d = form ? formData(form) : {};
        try {
          if (form && !form.reportValidity()) { toast("مقادیر فرم را بررسی کنید", "err"); return; }
          if (what === "renew") { if (!(await confirmBox(`تمدید کامل با ${fa(d.gb)} گیگ و ${fa(d.days)} روز انجام شود؟`))) return; await act(b, () => api(`/clients/${id}/renew`, { method: "POST", body: d }), "تمدید انجام شد"); }
          else if (what === "traffic") await act(b, () => api(`/clients/${id}/traffic`, { method: "POST", body: d }));
          else if (what === "expiry") await act(b, () => api(`/clients/${id}/expiry`, { method: "POST", body: d }));
          else if (what === "edit") { d.limit_ip = d.limit_ip || 0; if (hwidOK()) d.limit_hwid = d.limit_hwid || 0; else delete d.limit_hwid; await act(b, () => api(`/clients/${id}/edit`, { method: "POST", body: d }), "تغییرات ذخیره شد"); }
          else if (what === "enable" || what === "disable") await act(b, () => api(`/clients/${id}/enable`, { method: "POST", body: { enable: what === "enable" } }));
          else if (what === "reset") { if (!(await confirmBox("مصرف این کاربر صفر شود؟"))) return; await act(b, () => api(`/clients/${id}/reset`, { method: "POST" })); }
          else if (what === "regen") { if (!(await confirmBox("لینک‌های فعلی کاربر باطل و لینک جدید ساخته شود؟"))) return; await act(b, () => api(`/clients/${id}/regenerate`, { method: "POST" }), "لینک‌های جدید ساخته شد"); }
          else if (what === "delete") { if (await removeClient(c, b)) m.close(); }
          else if (what === "billing") {
            const to = c.billing === "usage" ? "alloc" : "usage";
            const txt = to === "usage" ? "از این لحظه مصرف واقعی این کاربر از اعتبار نماینده کسر شود؟ مصرف قبلی محاسبه نمی‌شود." : "کسر مصرف واقعی متوقف شود؟ مصرف تا این لحظه تسویه می‌شود.";
            if (!(await confirmBox(txt))) return;
            await act(b, () => api(`/clients/${id}/billing`, { method: "POST", body: { billing: to } }));
          } else if (what === "transfer") {
            const t = modal("انتقال کاربر", `<label class="f"><span>نماینده مقصد</span><select id="tr-sel"><option value="">مدیر (بدون نماینده)</option>${ctx.resellers.map((r) => `<option value="${r.id}" ${r.id === c.reseller_id ? "selected" : ""}>${esc(r.username)}</option>`).join("")}</select></label><p class="hint">اعتبار نمایندگان تغییر نمی‌کند. اگر کاربر «کسر مصرف واقعی» دارد، از این به بعد مصرفش از اعتبار نماینده مقصد کسر می‌شود.</p>`,
              { size: "sm", icon: "store", foot: `<button class="btn primary" data-ok>انتقال</button><button class="btn ghost" data-close>انصراف</button>` });
            t.querySelector("[data-ok]").addEventListener("click", (ev) => busy(ev.currentTarget, async () => {
              const v = t.querySelector("#tr-sel").value;
              await api(`/clients/${id}/transfer`, { method: "POST", body: { reseller_id: v ? Number(v) : null } });
              t.close(); toast("کاربر منتقل شد", "ok"); ctx.onChange(); load();
            }).catch(() => {}));
          }
        } catch (err) { /* toast already shown */ }
      }));
    }
    try { await load(); } catch (e) { m.body.innerHTML = XR.errorBox(e.message); }
  }

  async function removeClient(c, btn) {
    if (!(await confirmBox(`کاربر «<b class="ltr">${esc(c.username)}</b>» از پنل ثنایی حذف شود؟<br><span class="small muted">این عمل برگشت‌ناپذیر است.</span>`, { danger: true, okText: "حذف کاربر", title: "حذف کاربر" }))) return false;
    await busy(btn, async () => { const r = await api(`/clients/${c.id}`, { method: "DELETE" }); toast(r.refunded ? `حذف شد · ${bytes(r.refunded)} به اعتبار برگشت` : "کاربر حذف شد", "ok"); });
    rows.delete(c.id); ctx.onChange();
    return true;
  }
  async function toggleClient(c) {
    const en = !c.enable;
    if (!en && !(await confirmBox(`کاربر «<b class="ltr">${esc(c.username)}</b>» غیرفعال شود؟`, { okText: "غیرفعال‌سازی" }))) return;
    await api(`/clients/${c.id}/enable`, { method: "POST", body: { enable: en } });
    toast(en ? "کاربر فعال شد" : "کاربر غیرفعال شد", "ok"); ctx.onChange();
  }
  function rowMenu(anchor, c) {
    const items = [
      { label: "مدیریت و جزئیات", icon: "edit", run: () => open(c.id) },
      { label: "کپی لینک اشتراک", icon: "copy", disabled: !c.sub_url, run: () => copy(c.sub_url) },
      "-",
      { label: "تمدید کامل", icon: "renew", run: () => open(c.id, "renew") },
      { label: "افزایش / تنظیم حجم", icon: "gauge", run: () => open(c.id, "traffic") },
      { label: "تغییر زمان", icon: "clock", run: () => open(c.id, "time") },
      { label: "دستگاه‌ها (HWID)", icon: "phone", run: () => open(c.id, "devices") },
      "-",
      { label: c.enable ? "غیرفعال‌سازی" : "فعال‌سازی", icon: "power", disabled: c.locked || (!c.enable && c.credit_hold), run: () => toggleClient(c) },
    ];
    if (canDelete()) items.push({ label: "حذف کاربر", icon: "trash", danger: true, run: () => removeClient(c, null) });
    XR.menu(anchor, items);
  }
  on("open-client", (t) => open(Number(t.dataset.id)));
  on("client-menu", (t) => { const c = rows.get(Number(t.dataset.id)); if (c) rowMenu(t, c); });

  // ---------------- table ----------------
  const COLS = [ // [key, title, sortKey]
    ["user", "کاربر", "name"], ["reseller", "نماینده", ""], ["status", "وضعیت", ""], ["presence", "اتصال", "online"], ["total", "حجم کل", "total"],
    ["used", "مصرف‌شده", "usage"], ["remaining", "باقی‌مانده", "remaining"], ["expiry", "انقضا", "expiry"], ["hwid", "دستگاه", "devices"],
  ];
  function th(col, sort) {
    const [k, t, sk] = col;
    if (!sort || !sk) return `<th class="c-${k}">${t}</th>`;
    const activeSort = sort.sort === sk;
    const dir = activeSort ? (sort.dir || "") : "";
    return `<th class="c-${k} sortable ${activeSort ? "sorted" : ""}" aria-sort="${activeSort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button data-act="sort" data-sort="${sk}">${t}${icon(activeSort ? (dir === "asc" ? "up" : "down") : "sort", "xs")}</button></th>`;
  }
  /** opts: {showReseller, sort:{sort,dir} (enables sortable headers), compact} */
  function table(items, { showReseller = false, sort = null, compact = false } = {}) {
    if (!items.length) return XR.emptyBox("کاربری یافت نشد", "users", compact ? "" : "فیلترها یا عبارت جستجو را تغییر دهید");
    items.forEach((c) => rows.set(c.id, c));
    const cols = COLS.filter(([k]) => (k !== "reseller" || showReseller) && (!compact || !["total", "remaining"].includes(k)));
    const days = (c) => c.expiry_ms > 0 ? `<div class="xs muted">${date(c.expiry_ms)}</div>` : "";
    const cell = {
      user: (c) => `<td data-l="کاربر" class="c-user"><div class="cell-user">${presence(c, false)}<div class="cu-m"><b class="ltr">${esc(c.username)}</b>${c.note ? `<small>${esc(c.note)}</small>` : c.billing === "usage" ? `<small>کسر مصرف واقعی</small>` : ""}</div></div></td>`,
      reseller: (c) => `<td data-l="نماینده">${esc(c.reseller || "مدیر")}</td>`,
      status: (c) => `<td data-l="وضعیت">${badge(c.status, c.near)}</td>`,
      presence: (c) => `<td data-l="اتصال">${presence(c)}</td>`,
      total: (c) => `<td data-l="حجم کل" class="num">${c.total ? bytes(c.total) : "نامحدود"}</td>`,
      used: (c) => `<td data-l="مصرف‌شده" class="c-used"><div class="usage"><span class="num small">${bytes(c.used)}${compact && c.total ? ` <span class="muted">/ ${bytes(c.total)}</span>` : ""}</span>${meter(c.used, c.total)}</div></td>`,
      remaining: (c) => `<td data-l="باقی‌مانده" class="num">${c.total ? bytes(c.remaining) : "نامحدود"}</td>`,
      expiry: (c) => `<td data-l="انقضا" class="num"><div>${expiryText(c)}</div>${days(c)}</td>`,
      hwid: (c) => `<td data-l="دستگاه">${hwidBadge(c)}</td>`,
    };
    return `<div class="table-wrap"><table class="t responsive users-t"><thead><tr>${cols.map((c) => th(c, sort)).join("")}<th class="c-act"><span class="sr">عملیات</span></th></tr></thead><tbody>
      ${items.map((c) => `<tr class="click" data-act="open-client" data-id="${c.id}">${cols.map(([k]) => cell[k](c)).join("")}
        <td data-l="" class="c-act"><button class="btn icon ghost sm" data-act="client-menu" data-id="${c.id}" aria-haspopup="menu" aria-label="عملیات" title="عملیات">${icon("more")}</button></td></tr>`).join("")}
    </tbody></table></div>`;
  }

  // ---------------- list page (toolbar + list) ----------------
  const STATUS_CHIPS = [["", "همه"], ["active", "فعال"], ["near", "رو به اتمام"], ["inactive", "غیرفعال (همه)"], ["expired", "منقضی"], ["depleted", "اتمام حجم"],
    ["disabled", "غیرفعال دستی"], ["onhold", "در انتظار اتصال"], ["hold", "توقف اعتبار"], ["hwid_full", "سقف دستگاه پر"], ["missing", "حذف‌شده از پنل"], ["locked", "قفل"]];
  const SORT_OPTIONS = [["new", "جدیدترین"], ["online", "آنلاین‌ها اول"], ["usage", "بیشترین مصرف"], ["remaining", "کمترین باقی‌مانده"], ["expiry", "نزدیک‌ترین انقضا"],
    ["total", "بیشترین حجم کل"], ["devices", "بیشترین دستگاه"], ["name", "نام"]];
  const DEFAULT_DIR = { new: "desc", name: "asc", usage: "desc", total: "desc", remaining: "asc", expiry: "asc", online: "desc", devices: "desc" };

  /** stateObj: {page, size, search, status, presence, billing, sort, dir}; load(): reload list */
  function listPage(v, { stateObj, load, extraFilters = "", note = "" }) {
    stateObj.size = stateObj.size || 25;
    v.innerHTML = `${note}<div class="card list-card">
      <div class="toolbar">
        <div class="search">${icon("search", "sm")}<input type="search" id="q" placeholder="جستجوی نام کاربری، یادداشت یا Sub…" value="${esc(stateObj.search)}" aria-label="جستجو"></div>
        <select id="pr" aria-label="وضعیت اتصال"><option value="">همه اتصال‌ها</option><option value="online">آنلاین</option><option value="offline">آفلاین</option></select>
        <select id="bl" aria-label="روش کسر"><option value="">همه روش‌های کسر</option><option value="usage">کسر مصرف واقعی</option><option value="alloc">پیش‌پرداخت حجم</option></select>
        ${extraFilters}
        <div class="sort-ctl"><select id="so" aria-label="مرتب‌سازی">${SORT_OPTIONS.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select><button class="btn icon ghost" id="sd" title="جهت مرتب‌سازی" aria-label="جهت مرتب‌سازی"></button></div>
        <button class="btn ghost" id="reset-f" title="پاک کردن فیلترها">${icon("x", "sm")}<span class="lbl">پاک کردن</span></button>
      </div>
      <div class="chip-row" id="stc" role="tablist" aria-label="فیلتر وضعیت">${STATUS_CHIPS.map(([k, t]) => `<button class="chip" data-st="${k}" role="tab">${t}</button>`).join("")}</div>
      <div class="list-meta"><span id="list-meta" class="small muted"></span><span class="spacer"></span><label class="small muted page-size">نمایش<select id="ps" aria-label="تعداد در صفحه"><option>25</option><option>50</option><option>100</option></select></label></div>
      <div id="list">${XR.loadingBox()}</div></div>`;
    const $ = (q) => v.querySelector(q);
    const paint = () => {
      $("#pr").value = stateObj.presence || ""; $("#bl").value = stateObj.billing || ""; $("#so").value = stateObj.sort || "new"; $("#ps").value = String(stateObj.size);
      const dir = stateObj.dir || DEFAULT_DIR[stateObj.sort || "new"];
      $("#sd").innerHTML = icon(dir === "asc" ? "up" : "down", "sm");
      v.querySelectorAll("[data-st]").forEach((b) => { const a = b.dataset.st === (stateObj.status || ""); b.classList.toggle("active", a); b.setAttribute("aria-selected", String(a)); });
    };
    const reload = () => { stateObj.page = 1; paint(); return load(); };
    paint();
    let tmr;
    $("#q").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { stateObj.search = e.target.value; reload(); }, 300); });
    $("#pr").addEventListener("change", (e) => { stateObj.presence = e.target.value; reload(); });
    $("#bl").addEventListener("change", (e) => { stateObj.billing = e.target.value; reload(); });
    $("#so").addEventListener("change", (e) => { stateObj.sort = e.target.value; stateObj.dir = ""; reload(); });
    $("#ps").addEventListener("change", (e) => { stateObj.size = Number(e.target.value) || 25; reload(); });
    $("#sd").addEventListener("click", () => { const cur = stateObj.dir || DEFAULT_DIR[stateObj.sort || "new"]; stateObj.dir = cur === "asc" ? "desc" : "asc"; reload(); });
    $("#reset-f").addEventListener("click", () => { Object.assign(stateObj, { search: "", status: "", presence: "", billing: "", sort: "new", dir: "" }); $("#q").value = ""; v.querySelectorAll("[data-rf]").forEach((s) => { s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true })); }); reload(); });
    v.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => { stateObj.status = b.dataset.st; reload(); }));
    on("sort", (t) => {
      const k = t.dataset.sort;
      if (stateObj.sort === k) stateObj.dir = (stateObj.dir || DEFAULT_DIR[k]) === "asc" ? "desc" : "asc";
      else { stateObj.sort = k; stateObj.dir = ""; }
      reload();
    });
  }
  const sortState = (st) => ({ sort: st.sort || "new", dir: st.dir || DEFAULT_DIR[st.sort || "new"] });
  const listParams = (st) => ({ page: st.page, size: st.size || 25, search: st.search, status: st.status, presence: st.presence, billing: st.billing, sort: st.sort, dir: st.dir });

  const ClientUI = { setContext, createDialog, open, table, listPage, listParams, sortState, ibName, rowMenu, STATUS_CHIPS };
  root.ClientUI = ClientUI;
  if (typeof module !== "undefined" && module.exports) module.exports = ClientUI;
})(typeof window !== "undefined" ? window : globalThis);
