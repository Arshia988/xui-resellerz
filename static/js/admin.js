/* Super-admin panel. */
"use strict";
(() => {
  const { esc, fa, bytes, date, datetime, api, toast, modal, busy, on, formData, badge, icon } = XR;
  XR.state.base = location.pathname.replace(/\/+$/, "") + "/api";
  let me = null, inbounds = [], resellers = [];
  let listState = { page: 1, size: 25, search: "", status: "", presence: "", billing: "", sort: "new", dir: "", reseller_id: "" };
  let logState = { page: 1, reseller_id: "", action: "", actor_type: "" };
  let dashScope = "", repState = { days: 30, reseller_id: "" };
  let rerender = () => {};
  XR.state.onAuthFail = () => showLogin();
  const ACTIONS = Dash.ACTIONS;
  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم", renew: "تمدید", renew_refund: "برگشت باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت حذف", admin_add: "شارژ مدیر", admin_sub: "کسر مدیر", admin_initial: "اعتبار اولیه", admin_import: "وارد کردن کاربر", usage: "کسر مصرف واقعی" };

  async function loadRefs() {
    [resellers, inbounds] = await Promise.all([api("/resellers"), api("/inbounds").catch((e) => { toast(e.message, "err"); return []; })]);
    ClientUI.setContext({ isAdmin: true, inbounds, resellers, perms: {}, onChange: () => rerender() });
  }
  function showLogin() {
    XR.loginPage({ brand: "مدیریت نمایندگی", subtitle: "ورود مدیر اصلی", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true }); await start();
    } });
  }
  const resOptions = (sel = "", { all = "همه نمایندگان", admin = true } = {}) => `<option value="">${all}</option>${admin ? `<option value="0" ${String(sel) === "0" ? "selected" : ""}>فقط مدیر</option>` : ""}${resellers.map((r) => `<option value="${r.id}" ${String(r.id) === String(sel) ? "selected" : ""}>${esc(r.username)}</option>`).join("")}`;
  const creditRows = (items, withRes = false) => `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th>${withRes ? "<th>نماینده</th>" : ""}<th>شرح</th><th>تغییر</th><th>مانده</th><th>توسط</th></tr></thead><tbody>
    ${items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td>${withRes ? `<td data-l="نماینده" class="ltr">${esc(x.reseller)}</td>` : ""}<td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td><td data-l="تغییر" class="ltr num ${x.delta >= 0 ? "delta-up" : "delta-down"}">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده" class="num">${bytes(x.balance)}</td><td data-l="توسط" class="small ltr">${esc(x.actor)}</td></tr>`).join("") || `<tr><td colspan="6">${XR.emptyBox("موردی نیست", "wallet")}</td></tr>`}
  </tbody></table></div>`;

  // ---------------- reseller dialogs ----------------
  function resellerForm(r) {
    const isNew = !r; r = r || { max_users: 0, max_days: 0, max_user_gb: 0, allowed_inbounds: [], allow_refund: true, can_delete: true, can_reset_traffic: false, expire_at: 0, note: "", name: "" };
    const exp = r.expire_at ? new Date(r.expire_at).toISOString().slice(0, 10) : "";
    const pw = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
    const m = modal(isNew ? "نماینده جدید" : `ویرایش نماینده <span class="ltr">${esc(r.username)}</span>`, `<form class="form" id="rf" novalidate>
      ${isNew ? `<fieldset><legend>حساب</legend><div class="row"><label class="f"><span>نام کاربری</span><input type="text" name="username" required minlength="3" maxlength="32" pattern="[a-z0-9][a-z0-9_.\\-]{2,31}" class="ltr" autocomplete="off"></label>
        <label class="f"><span>رمز عبور</span><input type="text" name="password" required minlength="8" class="ltr" value="${pw}"><small class="hint">رمز تصادفی ساخته شد؛ می‌توانید تغییرش دهید</small></label></div>
        <div class="row"><label class="f"><span>پیشوند کاربران</span><input type="text" name="prefix" required minlength="2" maxlength="10" pattern="[a-z0-9]{2,10}" class="ltr" placeholder="ali"><small class="hint">کاربران با نام prefix_username در پنل ساخته می‌شوند</small></label>
        <label class="f"><span>اعتبار اولیه (گیگ)</span><input type="number" name="credit_gb" min="0" step="0.01" value="100"></label></div></fieldset>` : ""}
      <fieldset><legend>مشخصات و محدودیت‌ها</legend>
      <label class="f"><span>نام نمایشی</span><input type="text" name="name" value="${esc(r.name)}"></label>
      <div class="row"><label class="f"><span>سقف تعداد کاربران</span><input type="number" name="max_users" min="0" value="${r.max_users}"><small class="hint">۰ = نامحدود</small></label>
      <label class="f"><span>حداکثر مدت هر کاربر (روز)</span><input type="number" name="max_days" min="0" value="${r.max_days}"><small class="hint">۰ = نامحدود</small></label></div>
      <div class="row"><label class="f"><span>حداکثر حجم هر کاربر (گیگ)</span><input type="number" name="max_user_gb" min="0" value="${r.max_user_gb}"><small class="hint">۰ = نامحدود</small></label>
      <label class="f"><span>انقضای حساب نماینده</span><input type="date" name="expire_date" value="${exp}" class="ltr"><small class="hint">خالی = بدون انقضا</small></label></div></fieldset>
      <fieldset><legend>اینباندهای مجاز</legend><div class="chips">${inbounds.map((i) => `<label class="chip-check"><input type="checkbox" name="allowed_inbounds" data-multi value="${i.id}" ${r.allowed_inbounds.includes(i.id) ? "checked" : ""}><span>${esc(i.remark)}</span><small class="ltr">${esc(i.protocol)}:${i.port}</small></label>`).join("") || `<span class="hint">اینباندی از پنل دریافت نشد</span>`}</div></fieldset>
      <fieldset><legend>مجوزها</legend><div class="checks">
        <label class="check"><input type="checkbox" name="allow_refund" ${r.allow_refund ? "checked" : ""}><span>برگشت حجم استفاده‌نشده (حذف / کاهش)</span></label>
        <label class="check"><input type="checkbox" name="can_delete" ${r.can_delete ? "checked" : ""}><span>اجازه حذف کاربر</span></label>
        <label class="check"><input type="checkbox" name="can_reset_traffic" ${r.can_reset_traffic ? "checked" : ""}><span>اجازه ریست مصرف (با کسر اعتبار)</span></label></div></fieldset>
      <label class="f"><span>یادداشت</span><textarea name="note" rows="2">${esc(r.note)}</textarea></label></form>`,
    { size: "md", icon: isNew ? "plus" : "edit", foot: `<button class="btn primary" data-save>${icon("check", "sm")}ذخیره</button><button class="btn ghost" data-close>انصراف</button>` });
    const f = m.querySelector("#rf");
    m.querySelector("[data-save]").addEventListener("click", (e) => busy(e.currentTarget, async () => {
      if (!f.reportValidity()) throw new Error("فیلدهای فرم را بررسی کنید");
      const d = formData(f);
      d.expire_at = d.expire_date ? new Date(d.expire_date + "T23:59:59").getTime() : 0; delete d.expire_date;
      ["max_users", "max_days", "max_user_gb"].forEach((k) => { d[k] = d[k] || 0; });
      d.allowed_inbounds = d.allowed_inbounds || [];
      if (isNew) { d.username = d.username.trim().toLowerCase(); d.prefix = d.prefix.trim().toLowerCase(); d.credit_gb = d.credit_gb || 0; await api("/resellers", { method: "POST", body: d }); toast(`نماینده ساخته شد. رمز: ${d.password}`, "ok", { title: "نماینده جدید" }); }
      else { await api(`/resellers/${r.id}`, { method: "PUT", body: d }); toast("تغییرات ذخیره شد", "ok"); }
      m.close(); await loadRefs(); rerender();
    }).catch(() => {}));
  }

  async function resellerDetail(id) {
    const m = modal("نماینده", XR.loadingBox(), { size: "lg" });
    async function load() {
      const [r, cl, s] = await Promise.all([api(`/resellers/${id}`), api("/credit-logs", { params: { reseller_id: id, size: 30 } }), api("/stats", { params: { reseller_id: id } })]);
      m.setTitle(`<span class="ltr">${esc(r.username)}</span>${r.status === "active" ? badge("active") : badge("suspended")}`);
      m.body.innerHTML = `<div class="grid g-3">
          ${Dash.creditCard({ balance: r.credit, granted: r.granted, spent: s.credit ? s.credit.spent : 0, usage_charged: s.credit ? s.credit.usage_charged : 0 }, { title: "اعتبار باقی‌مانده" })}
          ${XR.statCard("مصرف امروز", bytes(r.today), `این ماه: ${bytes(r.month)}`, "info", "today")}
          ${XR.statCard("کاربران", `${fa(r.users)}${r.max_users ? `<small> / ${fa(r.max_users)}</small>` : ""}`, `${fa(r.active)} فعال · ${fa(r.online)} آنلاین${r.held ? ` · ${fa(r.held)} متوقف` : ""}`, "ok", "users")}
        </div>
        <div class="card section flat"><div class="card-head"><h3>${icon("chart")}مصرف ۳۰ روز</h3></div><div class="chart">${XRCharts.bars(s.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes })), { height: 150, fmt: (v) => bytes(v, true), labelEvery: 6, highlightLast: true })}</div></div>
        <div class="kv section">
          <div><span class="k">نام</span><span class="v">${esc(r.name || "-")}</span></div>
          <div><span class="k">پیشوند</span><span class="v ltr">${esc(r.prefix)}_</span></div>
          <div><span class="k">حجم تخصیص‌یافته به کاربران</span><span class="v">${bytes(r.allocated)}</span></div>
          <div><span class="k">مصرف فعلی کاربران</span><span class="v">${bytes(r.used)}</span></div>
          <div><span class="k">کل اعتبار خرج‌شده</span><span class="v">${bytes(r.spent)}</span></div>
          <div><span class="k">کاربران با کسر مصرف واقعی</span><span class="v">${fa(r.usage_billed)}</span></div>
          <div><span class="k">آخرین ورود</span><span class="v small">${datetime(r.last_login)}</span></div>
          <div><span class="k">انقضای حساب</span><span class="v small">${r.expire_at ? date(r.expire_at) : "ندارد"}</span></div>
          <div><span class="k">مجوزها</span><span class="v small">${[r.allow_refund && "برگشت حجم", r.can_delete && "حذف", r.can_reset_traffic && "ریست"].filter(Boolean).join("، ") || "-"}</span></div>
          <div><span class="k">اینباندها</span><span class="v small">${r.allowed_inbounds.map(ClientUI.ibName).map(esc).join("، ") || "-"}</span></div>
        </div>
        <div class="action-list section">
          <button class="btn primary" data-x="credit">${icon("wallet", "sm")}شارژ / کسر اعتبار</button><button class="btn" data-x="edit">${icon("edit", "sm")}ویرایش محدودیت‌ها</button>
          <button class="btn" data-x="users">${icon("users", "sm")}کاربران این نماینده</button><button class="btn" data-x="pass">${icon("key", "sm")}تغییر رمز</button>
          ${r.status === "active" ? `<button class="btn soft-danger" data-x="suspend">${icon("shield", "sm")}مسدودسازی</button>` : `<button class="btn ok" data-x="activate">${icon("check", "sm")}فعال‌سازی</button>`}
          <button class="btn soft-danger" data-x="delete">${icon("trash", "sm")}حذف نماینده</button></div>
        <h4 class="pane-h">گردش اعتبار اخیر</h4>${creditRows(cl.items)}`;
      const X = (k) => m.body.querySelector(`[data-x="${k}"]`);
      X("edit").addEventListener("click", () => { m.close(); resellerForm(r); });
      X("users").addEventListener("click", () => { listState = { ...listState, page: 1, search: "", status: "", presence: "", billing: "", reseller_id: String(r.id) }; m.close(); if (location.hash === "#/users") rerender(); else location.hash = "#/users"; });
      X("credit").addEventListener("click", () => {
        const c = modal(`تغییر اعتبار <span class="ltr">${esc(r.username)}</span>`, `<form class="form" id="crf" novalidate><div class="alert info">${icon("wallet")}<div>موجودی فعلی: <b>${bytes(r.credit)}</b></div></div>
          <label class="f"><span>مقدار (گیگ)</span><input type="number" name="gb" step="0.01" required value="50"><small class="hint">برای کسر، عدد منفی وارد کنید</small></label>
          <div class="presets" id="crp">${[10, 50, 100, 500, -10].map((v) => `<button type="button" class="chip" data-v="${v}">${v > 0 ? "+" : ""}${fa(v)} گیگ</button>`).join("")}</div>
          <label class="f"><span>توضیح / شماره پرداخت</span><input type="text" name="reason" maxlength="200"></label>${r.held ? `<div class="alert info">${icon("info")}<div>با شارژ اعتبار، ${fa(r.held)} کاربر متوقف‌شده خودکار فعال می‌شوند.</div></div>` : ""}</form>`,
          { size: "sm", icon: "wallet", foot: `<button class="btn primary" data-ok>اعمال</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelectorAll("#crp [data-v]").forEach((b) => b.addEventListener("click", () => { c.querySelector("[name=gb]").value = b.dataset.v; }));
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => {
          const fm = c.querySelector("#crf"); if (!fm.reportValidity()) throw new Error("مقدار را وارد کنید");
          const d = formData(fm); if (!d.gb) throw new Error("مقدار نمی‌تواند صفر باشد");
          await api(`/resellers/${r.id}/credit`, { method: "POST", body: d }); c.close(); toast("اعتبار به‌روز شد", "ok"); load(); loadRefs().then(() => rerender());
        }).catch(() => {}));
      });
      X("pass").addEventListener("click", () => {
        const c = modal("رمز جدید نماینده", `<label class="f"><span>رمز جدید (حداقل ۸ کاراکتر)</span><input type="text" id="np" minlength="8" class="ltr" required></label><p class="hint">نشست‌های فعلی نماینده باطل می‌شود.</p>`, { size: "sm", icon: "key", foot: `<button class="btn primary" data-ok>ذخیره</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/resellers/${r.id}/password`, { method: "POST", body: { password: c.querySelector("#np").value } }); c.close(); toast("رمز نماینده تغییر کرد", "ok"); }).catch(() => {}));
      });
      const sus = X("suspend");
      if (sus) sus.addEventListener("click", () => {
        const c = modal("مسدودسازی نماینده", `<div class="confirm danger"><span class="confirm-ico">${icon("alert")}</span><div>نماینده دیگر نمی‌تواند وارد شود و نشست‌های فعلی او باطل می‌شود.</div></div><label class="check"><input type="checkbox" id="lk"><span>کاربران این نماینده هم روی پنل غیرفعال شوند</span></label>`, { size: "sm", foot: `<button class="btn danger" data-ok>مسدودسازی</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { const res = await api(`/resellers/${r.id}/status`, { method: "POST", body: { status: "suspended", lock_clients: c.querySelector("#lk").checked } }); c.close(); toast(`مسدود شد${res.clients_changed ? ` · ${fa(res.clients_changed)} کاربر قفل شد` : ""}`, "ok"); load(); loadRefs().then(() => rerender()); }).catch(() => {}));
      });
      const actv = X("activate");
      if (actv) actv.addEventListener("click", (e) => busy(e.currentTarget, async () => { const res = await api(`/resellers/${r.id}/status`, { method: "POST", body: { status: "active" } }); toast(`فعال شد${res.clients_changed ? ` · ${fa(res.clients_changed)} کاربر بازگردانی شد` : ""}`, "ok"); load(); loadRefs().then(() => rerender()); }).catch(() => {}));
      X("delete").addEventListener("click", () => {
        const c = modal("حذف نماینده", `<div class="confirm danger"><span class="confirm-ico">${icon("alert")}</span><div>نماینده «<b class="ltr">${esc(r.username)}</b>» حذف شود؟</div></div><label class="check"><input type="checkbox" id="dc"><span>کاربران او هم از پنل ثنایی حذف شوند (${fa(r.users)} کاربر)</span></label><p class="hint">در غیر این صورت کاربران روی پنل باقی می‌مانند و به مدیر منتقل می‌شوند.</p>`, { size: "sm", foot: `<button class="btn danger" data-ok>حذف نماینده</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/resellers/${r.id}`, { method: "DELETE", params: { delete_clients: c.querySelector("#dc").checked } }); c.close(); m.close(); toast("نماینده حذف شد", "ok"); await loadRefs(); rerender(); }).catch(() => {}));
      });
    }
    try { await load(); } catch (e) { m.body.innerHTML = XR.errorBox(e.message); }
  }
  on("open-reseller", (t) => resellerDetail(Number(t.dataset.id)));
  on("new-reseller", () => resellerForm(null));

  function resellerTable(list) {
    if (!list.length) return XR.emptyBox("هنوز نماینده‌ای ساخته نشده", "store", "با دکمه «نماینده جدید» اولین نماینده را بسازید");
    return `<div class="table-wrap"><table class="t responsive"><thead><tr><th>نماینده</th><th>وضعیت</th><th>اعتبار باقی‌مانده</th><th>کاربران</th><th>آنلاین</th><th>مصرف امروز</th><th>مصرف ماه</th><th>آخرین ورود</th></tr></thead><tbody>
      ${list.map((r) => { const pct = r.granted > 0 ? Math.min(100, Math.max(0, (r.credit / r.granted) * 100)) : 0; return `<tr class="click" data-act="open-reseller" data-id="${r.id}"><td data-l="نماینده"><div class="cell-user"><div class="avatar sm">${esc(r.username.slice(0, 1).toUpperCase())}</div><div class="cu-m"><b class="ltr">${esc(r.username)}</b><small>${esc(r.name)}</small></div></div></td>
        <td data-l="وضعیت">${r.status === "active" ? badge("active") : badge("suspended")}${r.held ? ` <span class="badge b-warn">${fa(r.held)} متوقف</span>` : ""}</td>
        <td data-l="اعتبار"><div class="usage"><span class="small num">${bytes(r.credit)} <span class="muted">/ ${bytes(r.granted)}</span></span><div class="meter"><div class="meter-bar ${pct <= 10 ? "bad" : pct <= 25 ? "warn" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div></div></div></td>
        <td data-l="کاربران" class="num">${fa(r.users)}${r.max_users ? " / " + fa(r.max_users) : ""} <span class="small muted">(${fa(r.active)} فعال)</span></td><td data-l="آنلاین" class="num">${fa(r.online)}</td>
        <td data-l="امروز" class="num">${bytes(r.today)}</td><td data-l="ماه" class="num">${bytes(r.month)}</td><td data-l="آخرین ورود" class="small muted">${datetime(r.last_login)}</td></tr>`; }).join("")}
    </tbody></table></div>`;
  }

  // ---------------- import from the main panel (select-all across pages; duplicates rejected server-side) ----------------
  async function importDialog() {
    const sel = XR.Selection();
    const st = { page: 1, size: 50, search: "", total: 0, emails: [], items: [], managed: 0 };
    const m = modal("وارد کردن کاربران از پنل اصلی", `
      <div class="import-head">
        <div class="row"><label class="f"><span>مالک کاربران واردشده</span><select id="ir"><option value="">مدیر (بدون نماینده)</option>${resellers.map((r) => `<option value="${r.id}">${esc(r.username)}${r.name ? " - " + esc(r.name) : ""}</option>`).join("")}</select></label>
          <label class="f"><span>جستجو در کاربران پنل</span><div class="search">${icon("search", "sm")}<input type="search" id="iq" placeholder="ایمیل یا بخشی از آن…"></div></label></div>
        <div class="f" id="bill-wrap"><span>نحوه محاسبه اعتبار نماینده</span><div class="radio-cards">
          <label class="radio-card"><input type="radio" name="billing" value="usage" checked><div><b>کسر مصرف واقعی <span class="badge b-ok">پیشنهادی</span></b><span>از این به بعد هر مصرف جدید کاربر از اعتبار نماینده کم می‌شود؛ مصرف قبلی محاسبه نمی‌شود.</span></div></label>
          <label class="radio-card"><input type="radio" name="billing" value="alloc_charge"><div><b>کسر کل حجم یک‌جا</b><span>حجم کل فعلی کاربر همین الان از اعتبار کم می‌شود.</span></div></label>
          <label class="radio-card"><input type="radio" name="billing" value="none"><div><b>بدون کسر</b><span>انتقال رایگان؛ فقط تغییرات بعدی (افزایش حجم/تمدید) محاسبه می‌شود.</span></div></label>
        </div><small class="hint" id="bill-hint">برای کاربران مدیر اعتباری کسر نمی‌شود.</small></div>
      </div>
      <div class="selbar" id="selbar"><div class="selbar-info">${icon("check", "sm")}<b id="sc">۰</b><span>کاربر انتخاب شده از <b id="sallN">۰</b></span></div><span class="spacer"></span>
        <button class="btn sm" id="sall">${icon("check", "sm")}انتخاب همه</button><button class="btn sm ghost" id="snone" disabled>لغو انتخاب همه</button></div>
      <div id="il">${XR.loadingBox()}</div>`,
    { size: "lg", icon: "download", foot: `<button class="btn primary" id="simp" disabled>${icon("download", "sm")}<span>وارد کردن <b id="simpN">۰</b> کاربر</span></button><button class="btn ghost" data-close>بستن</button><span class="spacer"></span><span class="small muted" id="imp-managed"></span>` });
    const $ = (q) => m.querySelector(q);
    const billWrap = $("#bill-wrap");
    const syncOwner = () => { const has = !!$("#ir").value; billWrap.classList.toggle("dim", !has); $("#bill-hint").classList.toggle("hidden", has); billWrap.querySelectorAll("input").forEach((i) => { i.disabled = !has; }); };
    $("#ir").addEventListener("change", syncOwner); syncOwner();

    function paintSel() {
      $("#sc").textContent = fa(sel.size());
      $("#simpN").textContent = fa(sel.size());
      $("#sallN").textContent = fa(st.emails.length);
      $("#simp").disabled = sel.size() === 0;
      $("#snone").disabled = sel.size() === 0;
      $("#sall").disabled = !st.emails.length || sel.size() === st.emails.length;
      $("#selbar").classList.toggle("active", sel.size() > 0);
      const pageKeys = st.items.map((c) => c.email);
      const head = $("#ipage");
      if (head) { const ps = sel.pageState(pageKeys); head.checked = ps === "all"; head.indeterminate = ps === "some"; }
      m.querySelectorAll("[data-sel]").forEach((cb) => { cb.checked = sel.has(cb.dataset.sel); cb.closest("tr").classList.toggle("sel", cb.checked); });
    }
    async function load() {
      const r = await api("/panel-clients", { params: { search: st.search, page: st.page, size: st.size } });
      Object.assign(st, { total: r.total, emails: r.emails, items: r.items, managed: r.managed || 0 });
      sel.keepOnly(await allCandidates()); // anything imported meanwhile (or no longer on the panel) leaves the selection
      $("#imp-managed").textContent = `${fa(st.managed)} کاربر قبلاً در سیستم ثبت شده‌اند`;
      $("#il").innerHTML = r.items.length ? `<div class="table-wrap"><table class="t responsive import-t"><thead><tr><th class="chk"><input type="checkbox" id="ipage" title="انتخاب همه موارد این صفحه" aria-label="انتخاب این صفحه"></th><th>ایمیل در پنل</th><th>مصرف</th><th>انقضا</th><th>اینباند</th><th>وضعیت</th></tr></thead><tbody>
        ${r.items.map((c) => `<tr data-row="${esc(c.email)}"><td class="chk" data-l=""><input type="checkbox" data-sel="${esc(c.email)}" aria-label="انتخاب ${esc(c.email)}"></td><td data-l="ایمیل" class="ltr"><b>${esc(c.email)}</b>${c.comment ? `<div class="xs muted">${esc(c.comment)}</div>` : ""}</td><td data-l="مصرف">${XR.usageBar(c.used, c.total)}</td><td data-l="انقضا" class="small">${XR.expiryText(c)}</td><td data-l="اینباند" class="small">${c.inbound_ids.map((i) => esc(ClientUI.ibName(i))).join("، ")}</td><td data-l="وضعیت">${c.enable ? badge("active") : badge("disabled")}</td></tr>`).join("")}</tbody></table></div>${XR.pager(r.total, r.page, r.size, "imp-page")}`
        : XR.emptyBox(st.search ? "موردی با این جستجو پیدا نشد" : "همه کاربران پنل در سیستم ثبت شده‌اند", "check");
      const head = $("#ipage");
      if (head) head.addEventListener("change", () => { const ks = st.items.map((c) => c.email); if (head.checked) sel.addAll(ks); else sel.removeAll(ks); paintSel(); });
      m.querySelectorAll("[data-sel]").forEach((cb) => cb.addEventListener("change", () => { sel.toggle(cb.dataset.sel, cb.checked); paintSel(); }));
      m.querySelectorAll("[data-row]").forEach((tr) => tr.addEventListener("click", (e) => { if (e.target.closest("input")) return; const k = tr.dataset.row; sel.toggle(k); paintSel(); }));
      paintSel();
    }
    on("imp-page", (b) => { st.page = Number(b.dataset.page); load().catch(showErr); });
    let allCache = null;
    async function allCandidates() { // every unmanaged email regardless of the current search
      if (!st.search) { allCache = st.emails; return allCache; }
      if (!allCache) allCache = (await api("/panel-clients", { params: { size: 1 } })).emails;
      return allCache;
    }
    const showErr = (e) => { $("#il").innerHTML = XR.errorBox(e.message); };
    let tmr;
    $("#iq").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { st.search = e.target.value.trim(); st.page = 1; load().catch(showErr); }, 300); });
    $("#sall").addEventListener("click", () => { sel.addAll(st.emails); paintSel(); });
    $("#snone").addEventListener("click", () => { sel.clear(); paintSel(); });
    $("#simp").addEventListener("click", async (e) => {
      const btn = e.currentTarget; // read before any await: currentTarget is null once dispatch has finished
      const rid = $("#ir").value;
      const billing = (m.querySelector("input[name=billing]:checked") || {}).value || "usage";
      const owner = rid ? resellers.find((x) => String(x.id) === rid).username : "مدیر";
      const btext = billing === "usage" ? "کسر مصرف واقعی" : billing === "alloc_charge" ? "کسر کل حجم یک‌جا" : "بدون کسر";
      if (!(await XR.confirmBox(`<b>${fa(sel.size())}</b> کاربر به «<b>${esc(owner)}</b>» منتقل شوند؟${rid ? `<br><span class="small muted">روش اعتبار: ${btext}</span>` : ""}`, { okText: "وارد کردن", title: "وارد کردن کاربران" }))) return;
      busy(btn, async () => {
        const emails = sel.values();
        let imported = 0; const skipped = [];
        for (let i = 0; i < emails.length; i += 500) { // chunks keep each request small
          const res = await api("/import/bulk", { method: "POST", body: { emails: emails.slice(i, i + 500), reseller_id: rid ? Number(rid) : null, billing } });
          imported += res.count; skipped.push(...res.skipped);
        }
        sel.clear(); allCache = null; st.page = 1;
        toast(`${fa(imported)} کاربر وارد شد${skipped.length ? ` · ${fa(skipped.length)} مورد رد شد` : ""}`, imported ? "ok" : "err", { title: "وارد کردن کاربران" });
        if (skipped.length) modal("موارد ردشده", `<p class="small muted">این موارد وارد نشدند (برای جلوگیری از تکرار یا به دلیل نبودن در پنل):</p><div class="table-wrap"><table class="t"><thead><tr><th>ایمیل</th><th>دلیل</th></tr></thead><tbody>${skipped.map((x) => `<tr><td class="ltr">${esc(x.email)}</td><td>${esc(x.reason)}</td></tr>`).join("")}</tbody></table></div>`, { size: "sm", icon: "alert", foot: `<button class="btn" data-close>بستن</button>` });
        await load(); rerender();
      }).catch(() => {});
    });
    load().catch(showErr);
  }
  on("import", importDialog);

  // ---------------- pages ----------------
  const routes = {
    dashboard: { title: "داشبورد", sub: "نمای کلی مصرف، اعتبار و کاربران", render: async (v) => {
      const [s, lg] = await Promise.all([api("/stats", { params: { reseller_id: dashScope } }), api("/logs", { params: { size: 20, reseller_id: dashScope && dashScope !== "0" ? dashScope : "" } }).catch(() => ({ items: [] }))]);
      const sy = s.sync || {};
      document.getElementById("top-actions").innerHTML = `<select id="scope" aria-label="محدوده آمار">${resOptions(dashScope, { all: "کل سیستم" })}</select><button class="btn ghost" data-act="sync" title="همگام‌سازی فوری با پنل">${icon("refresh", "sm")}<span class="lbl">همگام‌سازی</span></button>`;
      document.getElementById("scope").addEventListener("change", (e) => { dashScope = e.target.value; rerender(); });
      const all = dashScope === "";
      const credit = !!s.credit && dashScope !== "0";
      const strip = all ? `<div class="meta-strip">
          <span>${icon("store", "sm")}نمایندگان: <b>${fa(resellers.length)}</b> <span class="muted">(${fa(resellers.filter((r) => r.status === "active").length)} فعال)</span></span>
          <span>${icon("activity", "sm")}کسرشده بابت مصرف واقعی: <b>${bytes(s.credit.usage_charged)}</b></span>
          <span>${icon("box", "sm")}حجم تخصیص‌یافته به کاربران: <b>${bytes(s.usage.allocated_to_users)}</b></span>
          <span>${icon("chart", "sm")}مجموع مصرف فعلی: <b>${bytes(s.usage.current_total)}</b></span></div>` : "";
      const d = Dash.body(s, { credit, creditTitle: all ? "اعتبار کل نمایندگان" : "اعتبار نمایندگی", logs: lg.items, logsHref: "#/logs", usersExtra: strip });
      v.innerHTML = `${sy.last_error ? `<div class="alert bad">${icon("alert")}<div><b>خطای همگام‌سازی با پنل</b><div>${esc(sy.last_error)}</div></div></div>` : ""}
        ${d.html}
        ${all ? `<div class="card section"><div class="card-head"><h3>${icon("store")}عملکرد نمایندگان</h3><a class="btn sm ghost" href="#/resellers">مدیریت نمایندگان</a></div>${resellerTable(s.resellers || [])}</div>` : ""}
        <div class="foot-meta">${icon("refresh", "sm")}آخرین همگام‌سازی موفق: ${datetime(sy.last_ok)} (${fa(sy.duration_ms || 0)}ms) · حالت API: ${esc(sy.mode || "-")} · ${fa(sy.panel_clients || 0)} کلاینت در پنل · ${fa(sy.missing || 0)} کاربر یافت‌نشده · مصرف ثبت‌شده در آخرین دور: ${bytes(sy.accounted || 0)}</div>`;
      d.bind(v);
      XR.every(async () => { const l = await api("/stats/live", { params: { reseller_id: dashScope } }); Dash.applyLive(v, l); }, 10000);
      XR.every(async () => { if (!XR.state.modals.length) await rerender(); }, 120000);
    } },
    resellers: { title: "نمایندگان", sub: "ساخت، شارژ اعتبار و مدیریت دسترسی نمایندگان", render: async (v) => {
      await loadRefs();
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-reseller">${icon("plus", "sm")}<span class="lbl">نماینده جدید</span></button>`;
      v.innerHTML = `<div class="card">${resellerTable(resellers)}</div>`;
    } },
    users: { title: "همه کاربران", sub: "کاربران همه نمایندگان و کاربران مدیر", render: async (v, params) => {
      if (params.reseller_id !== undefined) listState.reseller_id = params.reseller_id;
      document.getElementById("top-actions").innerHTML = `<button class="btn ghost" data-act="import">${icon("download", "sm")}<span class="lbl">وارد کردن از پنل</span></button><button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      ClientUI.listPage(v, { stateObj: listState, load: loadList, extraFilters: `<select id="rs" data-rf aria-label="نماینده">${resOptions(listState.reseller_id)}</select>` });
      v.querySelector("#rs").addEventListener("change", (e) => { listState.reseller_id = e.target.value; listState.page = 1; loadList(); });
      await loadList();
      XR.every(() => loadList(true), 30000);
    } },
    usage: { title: "گزارش مصرف", sub: "مصرف واقعی هر کاربر در بازه انتخابی", render: async (v) => {
      const r = await api("/usage-report", { params: { days: repState.days, reseller_id: repState.reseller_id } });
      const total = r.items.reduce((a, x) => a + x.used, 0), billed = r.items.reduce((a, x) => a + x.billed, 0);
      v.innerHTML = `<div class="card"><div class="toolbar"><div class="seg" id="rd">${[1, 7, 30, 90].map((d) => `<button data-d="${d}" class="${d === repState.days ? "active" : ""}">${d === 1 ? "امروز" : fa(d) + " روز"}</button>`).join("")}</div>
        <select id="rr" aria-label="نماینده">${resOptions(repState.reseller_id)}</select><span class="spacer"></span><button class="btn sm ghost" id="csv">${icon("download", "sm")}خروجی CSV</button></div>
        <div class="meta-strip"><span>مجموع مصرف: <b>${bytes(total)}</b></span><span>کسر از اعتبار: <b>${bytes(billed)}</b></span><span>کاربران: <b>${fa(r.items.length)}</b></span></div>
        <div class="chart section">${XRCharts.bars(r.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes, tip: `${XR.dayLabel(d.day)}: ${bytes(d.bytes)} · کسر: ${bytes(d.billed)}` })), { height: 190, fmt: (x) => bytes(x, true), highlightLast: true })}</div>
        <div class="section">${r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>کاربر</th><th>نماینده</th><th>مصرف</th><th>کسر از اعتبار</th><th>روزهای فعال</th></tr></thead><tbody>
        ${r.items.map((x) => `<tr><td data-l="کاربر"><b class="ltr">${esc(x.username)}</b>${x.deleted ? ' <span class="badge b-gray">حذف‌شده</span>' : ""}</td><td data-l="نماینده">${esc(x.reseller)}</td><td data-l="مصرف" class="num">${bytes(x.used)}</td><td data-l="کسر" class="num">${x.billed ? bytes(x.billed) : "-"}</td><td data-l="روزها" class="num">${fa(x.days)}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("در این بازه مصرفی ثبت نشده", "chart")}</div></div>`;
      v.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => { repState.days = Number(b.dataset.d); rerender(); }));
      v.querySelector("#rr").addEventListener("change", (e) => { repState.reseller_id = e.target.value; rerender(); });
      v.querySelector("#csv").addEventListener("click", () => XR.downloadCSV(`usage-${r.from}-${r.to}.csv`, [["username", "email", "reseller", "used_bytes", "billed_bytes", "days", "deleted"], ...r.items.map((x) => [x.username, x.email, x.reseller, x.used, x.billed, x.days, x.deleted ? 1 : 0])]));
    } },
    credits: { title: "تراکنش‌های اعتبار", sub: "گردش اعتبار همه نمایندگان", render: async (v) => {
      v.innerHTML = `<div class="card"><div class="toolbar"><select id="cr" aria-label="نماینده">${resOptions(logState.credit_res || "", { admin: false })}</select></div><div id="crl">${XR.loadingBox()}</div></div>`;
      const loadC = async () => { const r = await api("/credit-logs", { params: { size: 200, reseller_id: logState.credit_res } }); v.querySelector("#crl").innerHTML = creditRows(r.items, true); };
      v.querySelector("#cr").addEventListener("change", (e) => { logState.credit_res = e.target.value; loadC().catch((er) => toast(er.message, "err")); });
      await loadC();
    } },
    inbounds: { title: "اینباندها", sub: "اینباندهای پنل ثنایی و نمایندگان مجاز", render: async (v) => {
      inbounds = await api("/inbounds");
      v.innerHTML = `<div class="card"><p class="hint">اینباندها از پنل ثنایی خوانده می‌شوند. اینباندهای مجاز هر نماینده در بخش نمایندگان تعیین می‌شود.</p>
        ${inbounds.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>شناسه</th><th>نام</th><th>پروتکل</th><th>پورت</th><th>وضعیت</th><th>نمایندگان مجاز</th></tr></thead><tbody>
        ${inbounds.map((i) => `<tr><td data-l="شناسه" class="num">${i.id}</td><td data-l="نام"><b>${esc(i.remark)}</b></td><td data-l="پروتکل" class="ltr">${esc(i.protocol)} ${i.network ? "/ " + esc(i.network) : ""} ${i.security && i.security !== "none" ? "/ " + esc(i.security) : ""}</td><td data-l="پورت" class="num">${i.port}</td>
          <td data-l="وضعیت">${i.enable ? badge("active") : badge("disabled")}</td><td data-l="نمایندگان" class="small">${resellers.filter((r) => r.allowed_inbounds.includes(i.id)).map((r) => esc(r.username)).join("، ") || "-"}</td></tr>`).join("")}
        </tbody></table></div>` : XR.emptyBox("اینباندی در پنل وجود ندارد", "plug")}</div>`;
    } },
    logs: { title: "گزارش فعالیت‌ها", sub: "همه عملیات انجام‌شده با IP و نتیجه", render: async (v) => {
      v.innerHTML = `<div class="card"><div class="toolbar">
        <select id="lr" aria-label="نماینده">${resOptions(logState.reseller_id, { admin: false })}</select>
        <select id="la" aria-label="نقش"><option value="">همه نقش‌ها</option><option value="reseller">نماینده</option><option value="admin">مدیر</option><option value="system">سیستم</option></select>
        <select id="lt" aria-label="عملیات"><option value="">همه عملیات</option>${Object.entries(ACTIONS).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div><div id="logs">${XR.loadingBox()}</div></div>`;
      v.querySelector("#la").value = logState.actor_type; v.querySelector("#lt").value = logState.action;
      v.querySelector("#lr").addEventListener("change", (e) => { logState.reseller_id = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#la").addEventListener("change", (e) => { logState.actor_type = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#lt").addEventListener("change", (e) => { logState.action = e.target.value; logState.page = 1; loadLogs(); });
      await loadLogs();
    } },
    settings: { title: "تنظیمات و اتصال", sub: "وضعیت اتصال به پنل ثنایی، ظاهر و رمز مدیر", render: async (v) => {
      const s = await api("/status");
      const f = s.features || {};
      v.innerHTML = `<div class="grid g-2">
        <div class="card"><div class="card-head"><h3>${icon("plug")}اتصال به پنل ثنایی</h3></div>
          ${s.ok ? `<div class="alert ok">${icon("check")}<div>اتصال برقرار است · حالت API: <b>${esc(s.mode)}</b> · ${fa(s.inbounds)} اینباند</div></div>` : `<div class="alert bad">${icon("alert")}<div>${esc(s.error || "اتصال برقرار نیست")}</div></div>`}
          <div class="kv"><div><span class="k">آدرس پنل</span><span class="v ltr small">${esc(s.xui_url)}</span></div>
          <div><span class="k">حالت تنظیم‌شده</span><span class="v">${esc(s.configured_mode)}</span></div>
          <div><span class="k">آدرس سابسکریپشن</span><span class="v ltr small">${esc(s.sub_base_url || "تنظیم نشده")}</span></div>
          <div><span class="k">آخرین همگام‌سازی</span><span class="v small">${datetime(s.sync.last_ok)} (${fa(s.sync.duration_ms || 0)}ms · هر ${fa(s.sync_interval)} ثانیه)</span></div>
          <div><span class="k">وضعیت آنلاین</span><span class="v small">${s.online.ok ? `${fa(s.online_count)} آنلاین · ${datetime(s.online.updated_at)}` : `دریافت نشد ${esc(s.online.error || "")}`}</span></div>
          <div><span class="k">محدودیت دستگاه (HWID)</span><span class="v small">${f.hwid ? "پشتیبانی می‌شود" : "پنل پشتیبانی نمی‌کند (3x-ui 3.7.0+ لازم است)"}</span></div>
          <div><span class="k">آمار روزانه / ماهانه</span><span class="v small">${esc(s.stats_timezone)} · ${s.stats_calendar === "jalali" ? "شمسی" : "میلادی"}</span></div>
          <div><span class="k">توقف در اتمام اعتبار</span><span class="v small">${s.usage_hold_on_empty ? "فعال" : "غیرفعال"}</span></div></div>
          <div class="action-list section"><button class="btn primary" data-act="sync">${icon("refresh", "sm")}همگام‌سازی فوری</button><button class="btn" data-act="reconnect">${icon("plug", "sm")}اتصال مجدد</button></div>
          <p class="hint">تنظیمات اتصال در فایل ‎/opt/xui-reseller/.env قرار دارد. پس از تغییر: <span class="ltr mono">systemctl restart xui-reseller</span></p></div>
        <div class="card"><div class="card-head"><h3>${icon("sun")}ظاهر</h3></div><p class="hint">انتخاب در همین مرورگر ذخیره می‌شود و پس از خروج و ورود دوباره حفظ می‌شود. تغییر بدون بارگذاری مجدد صفحه اعمال می‌شود.</p><div id="theme-pick"></div>
          <div class="card-head section"><h3>${icon("key")}تغییر رمز مدیر</h3></div><form class="form" id="pw" novalidate>
          <label class="f"><span>رمز فعلی</span><input type="password" name="old_password" required class="ltr" autocomplete="current-password"></label>
          <label class="f"><span>رمز جدید (حداقل ۸ کاراکتر)</span><input type="password" name="new_password" required minlength="8" class="ltr" autocomplete="new-password"></label>
          <div><button class="btn primary" type="submit">ذخیره رمز</button></div></form></div></div>`;
      XR.themePicker(v.querySelector("#theme-pick"));
      const fm = v.querySelector("#pw");
      fm.addEventListener("submit", (e) => { e.preventDefault(); busy(fm.querySelector("button"), async () => { if (!fm.reportValidity()) throw new Error("رمز جدید باید حداقل ۸ کاراکتر باشد"); await api("/password", { method: "POST", body: formData(fm) }); toast("رمز تغییر کرد", "ok"); fm.reset(); }).catch(() => {}); });
    } },
  };

  async function loadList(silent = false) {
    const box = document.getElementById("list"); if (!box) return;
    if (silent && XR.state.modals.length) return;
    const r = await api("/clients", { params: { ...ClientUI.listParams(listState), reseller_id: listState.reseller_id } });
    if (r.page > 1 && !r.items.length) { listState.page = 1; return loadList(silent); }
    box.innerHTML = ClientUI.table(r.items, { showReseller: true, sort: ClientUI.sortState(listState) }) + XR.pager(r.total, r.page, r.size, "page");
    const meta = document.getElementById("list-meta"); if (meta) meta.textContent = `${fa(r.total)} کاربر`;
  }
  async function loadLogs() {
    const box = document.getElementById("logs"); if (!box) return;
    const r = await api("/logs", { params: { page: logState.page, size: 50, reseller_id: logState.reseller_id, actor_type: logState.actor_type, action: logState.action } });
    box.innerHTML = (r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>انجام‌دهنده</th><th>عملیات</th><th>هدف</th><th>جزئیات</th><th>IP</th><th>نتیجه</th></tr></thead><tbody>
      ${r.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="انجام‌دهنده"><span class="badge ${x.actor_type === "admin" ? "b-info" : x.actor_type === "system" ? "b-gray" : "b-ok"}">${x.actor_type === "admin" ? "مدیر" : x.actor_type === "system" ? "سیستم" : "نماینده"}</span> <span class="ltr">${esc(x.actor)}</span></td>
        <td data-l="عملیات">${ACTIONS[x.action] || esc(x.action)}</td><td data-l="هدف" class="ltr small">${esc(x.target)}</td>
        <td data-l="جزئیات" class="mono ellipsis" title="${esc(x.details)}">${esc(x.details)}</td><td data-l="IP" class="ltr small">${esc(x.ip)}</td>
        <td data-l="نتیجه">${x.ok ? `<span class="badge b-ok">موفق</span>` : `<span class="badge b-bad">ناموفق</span>`}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("موردی نیست", "list")) + XR.pager(r.total, logState.page, 50, "logpage");
  }
  on("page", (t) => { listState.page = Number(t.dataset.page); loadList(); });
  on("logpage", (t) => { logState.page = Number(t.dataset.page); loadLogs(); });
  on("new-client", () => ClientUI.createDialog());
  on("sync", (t) => busy(t, async () => { const s = await api("/sync", { method: "POST" }); toast(s.last_error ? "خطا: " + s.last_error : `همگام‌سازی انجام شد (${fa(s.clients)} کاربر)`, s.last_error ? "err" : "ok"); rerender(); }).catch(() => {}));
  on("reconnect", (t) => busy(t, async () => { const s = await api("/reconnect", { method: "POST" }); toast(s.ok ? "اتصال برقرار شد" : s.error, s.ok ? "ok" : "err"); await loadRefs(); rerender(); }).catch(() => {}));
  on("logout", async () => { XR.stopTimers(); await api("/auth/logout", { method: "POST" }).catch(() => {}); showLogin(); });

  async function start() {
    me = await api("/me");
    XR.state.features = me.features || {};
    XR.state.brand = me.brand || "پنل نمایندگی";
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: "پنل مدیر اصلی", user: me.username, role: "مدیر اصلی", nav: [
      { sec: "عمومی" }, { id: "dashboard", title: "داشبورد", icon: "dash" }, { id: "resellers", title: "نمایندگان", icon: "store" },
      { id: "users", title: "همه کاربران", icon: "users" }, { sec: "گزارش‌ها" }, { id: "usage", title: "گزارش مصرف", icon: "chart" },
      { id: "credits", title: "تراکنش‌های اعتبار", icon: "wallet" }, { id: "logs", title: "گزارش فعالیت‌ها", icon: "list" },
      { sec: "سیستم" }, { id: "inbounds", title: "اینباندها", icon: "plug" }, { id: "settings", title: "تنظیمات", icon: "cog" }] });
    await loadRefs();
    rerender = XR.router(routes, "dashboard");
  }
  api("/me", { noAuthRedirect: true }).then(() => start().catch((e) => toast(e.message, "err")), () => showLogin());
})();
