"use strict";
(() => {
  const { esc, fa, bytes, date, datetime, api, toast, modal, busy, on, formData, badge, icon } = XR;
  XR.state.base = location.pathname.replace(/\/+$/, "") + "/api";
  let me = null, inbounds = [], resellers = [];
  let listState = { page: 1, search: "", status: "", sort: "new", reseller_id: "" };
  let logState = { page: 1, reseller_id: "", action: "", actor_type: "" };
  let dashScope = "", repState = { days: 30, reseller_id: "" };
  let rerender = () => {};
  XR.state.onAuthFail = () => showLogin();

  const ACTIONS = { "client.create": "ساخت کاربر", "client.traffic": "تغییر حجم", "client.expiry": "تغییر زمان", "client.renew": "تمدید", "client.enable": "فعال‌سازی", "client.disable": "غیرفعال‌سازی", "client.reset": "ریست مصرف", "client.edit": "ویرایش کاربر", "client.regenerate": "تغییر لینک", "client.delete": "حذف کاربر", "client.transfer": "انتقال کاربر", "client.import": "وارد کردن کاربر", "client.inbounds": "تغییر اینباند", "client.hwid": "محدودیت دستگاه", "client.hwid_remove": "حذف دستگاه", "client.settle": "تسویه مصرف", "client.billing": "تغییر نحوه کسر", "auth.login": "ورود", "auth.password": "تغییر رمز", "admin.login_failed": "ورود ناموفق مدیر", "reseller.create": "ساخت نماینده", "reseller.update": "ویرایش نماینده", "reseller.credit": "تغییر اعتبار", "reseller.active": "فعال‌سازی نماینده", "reseller.suspended": "مسدودسازی نماینده", "reseller.password": "تغییر رمز نماینده", "reseller.delete": "حذف نماینده", "reseller.lock_clients": "قفل کاربران نماینده", "reseller.unlock_clients": "رفع قفل کاربران", "reseller.credit_hold": "توقف کاربران (اتمام اعتبار)", "reseller.credit_release": "ازسرگیری کاربران" };
  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم", renew: "تمدید", renew_refund: "برگشت باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت حذف", admin_add: "شارژ مدیر", admin_sub: "کسر مدیر", admin_initial: "اعتبار اولیه", admin_import: "وارد کردن کاربر", usage: "کسر مصرف واقعی" };

  async function loadRefs() {
    [resellers, inbounds] = await Promise.all([api("/resellers"), api("/inbounds").catch((e) => { toast(e.message, "err"); return []; })]);
    ClientUI.setContext({ isAdmin: true, inbounds, resellers, perms: {}, onChange: () => rerender() });
  }
  function showLogin() {
    XR.loginPage({ brand: "مدیریت نمایندگی", subtitle: "ورود مدیر اصلی", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true }); start();
    } });
  }
  const resOptions = (sel = "", { all = "همه نمایندگان", admin = true } = {}) => `<option value="">${all}</option>${admin ? `<option value="0">فقط مدیر</option>` : ""}${resellers.map((r) => `<option value="${r.id}" ${String(r.id) === String(sel) ? "selected" : ""}>${esc(r.username)}</option>`).join("")}`;

  // ---------------- reseller dialogs ----------------
  function resellerForm(r) {
    const isNew = !r; r = r || { max_users: 0, max_days: 0, max_user_gb: 0, allowed_inbounds: [], allow_refund: true, can_delete: true, can_reset_traffic: false, expire_at: 0, note: "", name: "" };
    const exp = r.expire_at ? new Date(r.expire_at).toISOString().slice(0, 10) : "";
    const pw = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
    const m = modal(isNew ? "نماینده جدید" : `ویرایش نماینده ${esc(r.username)}`, `<form class="form" id="rf">
      ${isNew ? `<div class="row"><label class="f">نام کاربری<input type="text" name="username" required minlength="3" maxlength="32" class="ltr"></label>
        <label class="f">رمز عبور<input type="text" name="password" required minlength="8" class="ltr" value="${pw}"></label></div>
        <div class="row"><label class="f">پیشوند ایمیل کاربران<input type="text" name="prefix" required minlength="2" maxlength="10" pattern="[a-z0-9]{2,10}" class="ltr" placeholder="ali"><span class="hint">کاربران با نام prefix_username در پنل ساخته می‌شوند</span></label>
        <label class="f">اعتبار اولیه (گیگ)<input type="number" name="credit_gb" min="0" step="0.01" value="100"></label></div>` : ""}
      <label class="f">نام نمایشی<input type="text" name="name" value="${esc(r.name)}"></label>
      <div class="row"><label class="f">سقف تعداد کاربران<input type="number" name="max_users" min="0" value="${r.max_users}"><span class="hint">۰ = نامحدود</span></label>
      <label class="f">حداکثر مدت هر کاربر (روز)<input type="number" name="max_days" min="0" value="${r.max_days}"><span class="hint">۰ = نامحدود</span></label></div>
      <div class="row"><label class="f">حداکثر حجم هر کاربر (گیگ)<input type="number" name="max_user_gb" min="0" value="${r.max_user_gb}"><span class="hint">۰ = نامحدود</span></label>
      <label class="f">انقضای حساب نماینده<input type="date" name="expire_date" value="${exp}" class="ltr"><span class="hint">خالی = بدون انقضا</span></label></div>
      <div class="f"><span class="small muted">اینباندهای مجاز</span><div class="chips">${inbounds.map((i) => `<label class="chip-check"><input type="checkbox" name="allowed_inbounds" data-multi value="${i.id}" ${r.allowed_inbounds.includes(i.id) ? "checked" : ""}>${esc(i.remark)} <span class="muted small">${esc(i.protocol)}:${i.port}</span></label>`).join("") || `<span class="hint">اینباندی از پنل دریافت نشد</span>`}</div></div>
      <div class="chips"><label class="check"><input type="checkbox" name="allow_refund" ${r.allow_refund ? "checked" : ""}> برگشت حجم استفاده‌نشده (حذف/کاهش)</label>
      <label class="check"><input type="checkbox" name="can_delete" ${r.can_delete ? "checked" : ""}> اجازه حذف کاربر</label>
      <label class="check"><input type="checkbox" name="can_reset_traffic" ${r.can_reset_traffic ? "checked" : ""}> اجازه ریست مصرف (با کسر اعتبار)</label></div>
      <label class="f">یادداشت<textarea name="note" rows="2">${esc(r.note)}</textarea></label></form>`,
    { foot: `<button class="btn primary" data-save>ذخیره</button><button class="btn ghost" data-close>انصراف</button>` });
    const f = m.querySelector("#rf");
    m.querySelector("[data-save]").addEventListener("click", (e) => busy(e.currentTarget, async () => {
      if (!f.reportValidity()) return;
      const d = formData(f);
      d.expire_at = d.expire_date ? new Date(d.expire_date + "T23:59:59").getTime() : 0; delete d.expire_date;
      ["max_users", "max_days", "max_user_gb"].forEach((k) => { d[k] = d[k] || 0; });
      d.allowed_inbounds = d.allowed_inbounds || [];
      if (isNew) { d.username = d.username.trim().toLowerCase(); d.prefix = d.prefix.trim().toLowerCase(); d.credit_gb = d.credit_gb || 0; await api("/resellers", { method: "POST", body: d }); toast(`نماینده ساخته شد. رمز: ${d.password}`, "ok"); }
      else { await api(`/resellers/${r.id}`, { method: "PUT", body: d }); toast("ذخیره شد", "ok"); }
      m.close(); await loadRefs(); rerender();
    }).catch(() => {}));
  }

  async function resellerDetail(id) {
    const m = modal("نماینده", `<div class="loading"><span class="spin"></span></div>`, { wide: true });
    async function load() {
      const [r, cl, s] = await Promise.all([api(`/resellers/${id}`), api("/credit-logs", { params: { reseller_id: id, size: 30 } }), api("/stats", { params: { reseller_id: id } })]);
      m.querySelector(".modal-h h3").innerHTML = `<span class="ltr">${esc(r.username)}</span> ${r.status === "active" ? badge("active") : badge("suspended")}`;
      const pct = r.granted > 0 ? Math.max(0, (r.credit / r.granted) * 100) : 0;
      m.body.innerHTML = `<div class="grid g-3" style="margin-bottom:14px">
          <div class="card stat"><div class="top"><span class="label">اعتبار باقی‌مانده</span></div><div class="credit"><div class="chart" style="width:70px;flex:none">${XRCharts.ring(pct, { size: 70, stroke: 8 })}</div><div class="meta"><span class="big num">${bytes(r.credit)}</span><span class="sub">از ${bytes(r.granted)}</span></div></div></div>
          ${XR.statCard("مصرف امروز / این ماه", bytes(r.today), `ماه: ${bytes(r.month)}`, "info", "today")}
          ${XR.statCard("کاربران", `${fa(r.users)}${r.max_users ? " / " + fa(r.max_users) : ""}`, `${fa(r.active)} فعال · ${fa(r.online)} آنلاین${r.held ? ` · ${fa(r.held)} متوقف` : ""}`, "ok", "users")}
        </div>
        <div class="card" style="margin-bottom:14px;padding:14px"><div class="card-head" style="margin-bottom:6px"><h3 style="font-size:14px">${icon("chart")}مصرف ۳۰ روز</h3></div><div class="chart">${XRCharts.bars(s.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes })), { height: 150, fmt: (v) => bytes(v, true), labelEvery: 6, highlightLast: true })}</div></div>
        <div class="kv">
          <div><div class="k">نام</div><div class="v">${esc(r.name || "-")}</div></div>
          <div><div class="k">پیشوند</div><div class="v ltr">${esc(r.prefix)}_</div></div>
          <div><div class="k">حجم تخصیص‌یافته به کاربران</div><div class="v">${bytes(r.allocated)}</div></div>
          <div><div class="k">مصرف فعلی کاربران</div><div class="v">${bytes(r.used)}</div></div>
          <div><div class="k">کل اعتبار خرج‌شده</div><div class="v">${bytes(r.spent)}</div></div>
          <div><div class="k">کاربران با کسر مصرف واقعی</div><div class="v">${fa(r.usage_billed)}</div></div>
          <div><div class="k">آخرین ورود</div><div class="v small">${datetime(r.last_login)}</div></div>
          <div><div class="k">انقضای حساب</div><div class="v small">${r.expire_at ? date(r.expire_at) : "ندارد"}</div></div>
          <div><div class="k">اینباندها</div><div class="v small">${r.allowed_inbounds.map(ClientUI.ibName).map(esc).join("، ") || "-"}</div></div>
        </div>
        <div class="btn-row" style="margin:14px 0">
          <button class="btn primary" data-x="credit">${icon("wallet", "sm")}شارژ / کسر اعتبار</button><button class="btn" data-x="edit">ویرایش محدودیت‌ها</button>
          <a class="btn" href="#/users" data-x="users">کاربران این نماینده</a><button class="btn" data-x="pass">تغییر رمز</button>
          ${r.status === "active" ? `<button class="btn danger" data-x="suspend">مسدودسازی</button>` : `<button class="btn ok" data-x="activate">فعال‌سازی</button>`}
          <button class="btn ghost" data-x="delete">حذف نماینده</button></div>
        <h4>گردش اعتبار اخیر</h4><div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>شرح</th><th>تغییر</th><th>مانده</th><th>توسط</th></tr></thead><tbody>
        ${cl.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td><td data-l="تغییر" class="ltr num ${x.delta >= 0 ? "delta-up" : "delta-down"}">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده" class="num">${bytes(x.balance)}</td><td data-l="توسط" class="small ltr">${esc(x.actor)}</td></tr>`).join("") || `<tr><td colspan="5">${XR.emptyBox("موردی نیست", "wallet")}</td></tr>`}
        </tbody></table></div>`;
      const X = (k) => m.body.querySelector(`[data-x="${k}"]`);
      X("edit").addEventListener("click", () => { m.close(); resellerForm(r); });
      X("users").addEventListener("click", () => { listState = { page: 1, search: "", status: "", sort: "new", reseller_id: String(r.id) }; m.close(); });
      X("credit").addEventListener("click", () => {
        const c = modal("تغییر اعتبار " + esc(r.username), `<form class="form" id="crf"><label class="f">مقدار (گیگ) – برای کسر، عدد منفی وارد کنید<input type="number" name="gb" step="0.01" required value="50"></label><label class="f">توضیح / شماره پرداخت<input type="text" name="reason" maxlength="200"></label>${r.held ? `<div class="alert info">${icon("info")}با شارژ اعتبار، ${fa(r.held)} کاربر متوقف‌شده خودکار فعال می‌شوند.</div>` : ""}</form>`, { foot: `<button class="btn primary" data-ok>اعمال</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/resellers/${r.id}/credit`, { method: "POST", body: formData(c.querySelector("#crf")) }); c.close(); toast("اعتبار به‌روز شد", "ok"); load(); rerender(); }).catch(() => {}));
      });
      X("pass").addEventListener("click", () => {
        const c = modal("رمز جدید", `<label class="f">رمز جدید (حداقل ۸ کاراکتر)<input type="text" id="np" minlength="8" class="ltr"></label><p class="hint">نشست‌های فعلی نماینده باطل می‌شود.</p>`, { foot: `<button class="btn primary" data-ok>ذخیره</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/resellers/${r.id}/password`, { method: "POST", body: { password: c.querySelector("#np").value } }); c.close(); toast("رمز تغییر کرد", "ok"); }).catch(() => {}));
      });
      const sus = X("suspend");
      if (sus) sus.addEventListener("click", () => {
        const c = modal("مسدودسازی نماینده", `<p>نماینده دیگر نمی‌تواند وارد شود و نشست‌های فعلی او باطل می‌شود.</p><label class="check"><input type="checkbox" id="lk"> کاربران این نماینده هم روی پنل غیرفعال شوند</label>`, { foot: `<button class="btn danger" data-ok>مسدودسازی</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { const res = await api(`/resellers/${r.id}/status`, { method: "POST", body: { status: "suspended", lock_clients: c.querySelector("#lk").checked } }); c.close(); toast(`مسدود شد${res.clients_changed ? ` – ${fa(res.clients_changed)} کاربر قفل شد` : ""}`, "ok"); load(); rerender(); }).catch(() => {}));
      });
      const act = X("activate");
      if (act) act.addEventListener("click", (e) => busy(e.currentTarget, async () => { const res = await api(`/resellers/${r.id}/status`, { method: "POST", body: { status: "active" } }); toast(`فعال شد${res.clients_changed ? ` – ${fa(res.clients_changed)} کاربر بازگردانی شد` : ""}`, "ok"); load(); rerender(); }).catch(() => {}));
      X("delete").addEventListener("click", () => {
        const c = modal("حذف نماینده", `<p>نماینده «${esc(r.username)}» حذف شود؟</p><label class="check"><input type="checkbox" id="dc"> کاربران او هم از پنل ثنایی حذف شوند (${fa(r.users)} کاربر)</label><p class="hint">در غیر این صورت کاربران روی پنل باقی می‌مانند و به مدیر منتقل می‌شوند.</p>`, { foot: `<button class="btn danger" data-ok>حذف</button><button class="btn ghost" data-close>انصراف</button>` });
        c.querySelector("[data-ok]").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/resellers/${r.id}`, { method: "DELETE", params: { delete_clients: c.querySelector("#dc").checked } }); c.close(); m.close(); toast("حذف شد", "ok"); await loadRefs(); rerender(); }).catch(() => {}));
      });
    }
    try { await load(); } catch (e) { m.body.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
  }
  on("open-reseller", (t) => resellerDetail(Number(t.dataset.id)));
  on("new-reseller", () => resellerForm(null));

  function resellerTable(list) {
    if (!list.length) return XR.emptyBox("هنوز نماینده‌ای ساخته نشده", "store");
    return `<div class="table-wrap"><table class="t responsive"><thead><tr><th>نماینده</th><th>وضعیت</th><th>اعتبار باقی‌مانده</th><th>کاربران</th><th>آنلاین</th><th>مصرف امروز</th><th>مصرف ماه</th><th>آخرین ورود</th></tr></thead><tbody>
      ${list.map((r) => { const pct = r.granted > 0 ? Math.min(100, Math.max(0, (r.credit / r.granted) * 100)) : 0; return `<tr class="click" data-act="open-reseller" data-id="${r.id}"><td data-l="نماینده"><div class="cell-user"><div class="avatar">${esc(r.username.slice(0, 1).toUpperCase())}</div><div><div class="nm ltr">${esc(r.username)}</div><div class="sub">${esc(r.name)}</div></div></div></td>
        <td data-l="وضعیت">${r.status === "active" ? badge("active") : badge("suspended")}${r.held ? ` <span class="badge b-warn">${fa(r.held)} متوقف</span>` : ""}</td>
        <td data-l="اعتبار"><div class="usage"><span class="small num">${bytes(r.credit)} / ${bytes(r.granted)}</span><div class="bar ${pct <= 10 ? "bad" : pct <= 25 ? "warn" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div></div></td>
        <td data-l="کاربران" class="num">${fa(r.users)}${r.max_users ? " / " + fa(r.max_users) : ""} <span class="small muted">(${fa(r.active)} فعال)</span></td><td data-l="آنلاین" class="num">${fa(r.online)}</td>
        <td data-l="امروز" class="num">${bytes(r.today)}</td><td data-l="ماه" class="num">${bytes(r.month)}</td><td data-l="آخرین ورود" class="small muted">${datetime(r.last_login)}</td></tr>`; }).join("")}
    </tbody></table></div>`;
  }

  // ---------------- import (select all across pages, duplicates excluded server-side) ----------------
  async function importDialog() {
    const sel = XR.Selection();
    const st = { page: 1, size: 50, search: "", total: 0, emails: [], items: [] };
    const m = modal(`${icon("download")}وارد کردن کاربران موجود پنل`, `
      <div class="form" style="margin-bottom:14px">
        <div class="row"><label class="f">مالک کاربران واردشده<select id="ir"><option value="">مدیر (بدون نماینده)</option>${resellers.map((r) => `<option value="${r.id}">${esc(r.username)}${r.name ? " - " + esc(r.name) : ""}</option>`).join("")}</select></label>
        <div class="f"><span>جستجو</span><div class="search" style="position:relative">${icon("search", "sm")}<input type="search" id="iq" placeholder="ایمیل یا بخشی از آن…" style="padding-right:34px"></div></div></div>
        <div class="f" id="bill-wrap"><span>نحوه محاسبه اعتبار نماینده</span><div class="radio-cards">
          <label class="radio-card"><input type="radio" name="billing" value="usage" checked><div><b>کسر مصرف واقعی (پیشنهادی)</b><span>از این به بعد هر مصرف جدید کاربر از اعتبار نماینده کم می‌شود؛ مصرف قبلی محاسبه نمی‌شود.</span></div></label>
          <label class="radio-card"><input type="radio" name="billing" value="alloc_charge"><div><b>کسر کل حجم یک‌جا</b><span>حجم کل فعلی کاربر همین الان از اعتبار کم می‌شود.</span></div></label>
          <label class="radio-card"><input type="radio" name="billing" value="none"><div><b>بدون کسر</b><span>انتقال رایگان؛ فقط تغییرات بعدی (افزایش حجم/تمدید) محاسبه می‌شود.</span></div></label>
        </div></div>
      </div>
      <div class="selbar"><span>${icon("check", "sm")} <span class="count" id="sc">۰</span> کاربر انتخاب شده</span>
        <button class="btn sm ghost" id="sall">انتخاب همه (<span id="sallN">۰</span>)</button><button class="btn sm ghost" id="snone">لغو انتخاب همه</button><span class="spacer"></span>
        <button class="btn sm primary" id="simp" disabled>${icon("download", "sm")}وارد کردن انتخاب‌شده‌ها</button></div>
      <div id="il"><div class="loading"><span class="spin"></span></div></div>`, { wide: true });
    const $ = (q) => m.querySelector(q);
    const billWrap = $("#bill-wrap");
    const syncOwner = () => { billWrap.style.opacity = $("#ir").value ? "1" : ".5"; billWrap.querySelectorAll("input").forEach((i) => { i.disabled = !$("#ir").value; }); };
    $("#ir").addEventListener("change", syncOwner); syncOwner();

    function paintSel() {
      $("#sc").textContent = fa(sel.size());
      $("#sallN").textContent = fa(st.emails.length);
      $("#simp").disabled = sel.size() === 0;
      const pageKeys = st.items.map((c) => c.email);
      const head = $("#ipage");
      if (head) { const ps = sel.pageState(pageKeys); head.checked = ps === "all"; head.indeterminate = ps === "some"; }
      m.querySelectorAll("[data-sel]").forEach((cb) => { cb.checked = sel.has(cb.dataset.sel); cb.closest("tr").classList.toggle("sel", cb.checked); });
    }
    async function load() {
      const r = await api("/panel-clients", { params: { search: st.search, page: st.page, size: st.size } });
      Object.assign(st, { total: r.total, emails: r.emails, items: r.items });
      sel.keepOnly(await allCandidates()); // anything imported meanwhile (or no longer on the panel) leaves the selection
      $("#il").innerHTML = r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th class="chk"><input type="checkbox" id="ipage" title="انتخاب این صفحه" aria-label="انتخاب این صفحه"></th><th>ایمیل</th><th>مصرف</th><th>انقضا</th><th>اینباند</th><th>وضعیت</th></tr></thead><tbody>
        ${r.items.map((c) => `<tr><td class="chk" data-l=""><input type="checkbox" data-sel="${esc(c.email)}" aria-label="انتخاب"></td><td data-l="ایمیل" class="ltr"><b>${esc(c.email)}</b>${c.comment ? `<div class="xs muted">${esc(c.comment)}</div>` : ""}</td><td data-l="مصرف">${XR.usageBar(c.used, c.total)}</td><td data-l="انقضا" class="small">${XR.expiryText(c)}</td><td data-l="اینباند" class="small">${c.inbound_ids.map((i) => esc(ClientUI.ibName(i))).join("، ")}</td><td data-l="وضعیت">${c.enable ? badge("active") : badge("disabled")}</td></tr>`).join("")}</tbody></table></div>${XR.pager(r.total, r.page, r.size, "imp-page")}`
        : XR.emptyBox(st.search ? "موردی با این جستجو پیدا نشد" : "همه کاربران پنل در سیستم ثبت شده‌اند", "check");
      const head = $("#ipage");
      if (head) head.addEventListener("change", () => { const ks = st.items.map((c) => c.email); if (head.checked) sel.addAll(ks); else sel.removeAll(ks); paintSel(); });
      m.querySelectorAll("[data-sel]").forEach((cb) => cb.addEventListener("change", () => { sel.toggle(cb.dataset.sel, cb.checked); paintSel(); }));
      m.querySelectorAll("[data-act=imp-page]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); st.page = Number(b.dataset.page); load().catch(showErr); }));
      paintSel();
    }
    let allCache = null;
    async function allCandidates() { // every unmanaged email regardless of the current search
      if (!st.search) { allCache = st.emails; return allCache; }
      if (!allCache) allCache = (await api("/panel-clients", { params: { size: 1 } })).emails;
      return allCache;
    }
    const showErr = (e) => { $("#il").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; };
    let tmr;
    $("#iq").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { st.search = e.target.value.trim(); st.page = 1; load().catch(showErr); }, 300); });
    $("#sall").addEventListener("click", () => { sel.addAll(st.emails); paintSel(); });
    $("#snone").addEventListener("click", () => { sel.clear(); paintSel(); });
    $("#simp").addEventListener("click", async (e) => {
      const rid = $("#ir").value;
      const billing = (m.querySelector("input[name=billing]:checked") || {}).value || "usage";
      const owner = rid ? resellers.find((x) => String(x.id) === rid).username : "مدیر";
      if (!(await XR.confirmBox(`${fa(sel.size())} کاربر به «${esc(owner)}» منتقل شوند؟${rid ? `<br><span class="small muted">روش اعتبار: ${billing === "usage" ? "کسر مصرف واقعی" : billing === "alloc_charge" ? "کسر کل حجم یک‌جا" : "بدون کسر"}</span>` : ""}`))) return;
      busy(e.currentTarget, async () => {
        const emails = sel.values();
        let imported = 0; const skipped = [];
        for (let i = 0; i < emails.length; i += 500) { // chunks keep each request small
          const res = await api("/import/bulk", { method: "POST", body: { emails: emails.slice(i, i + 500), reseller_id: rid ? Number(rid) : null, billing } });
          imported += res.count; skipped.push(...res.skipped);
        }
        sel.clear(); allCache = null; st.page = 1;
        toast(`${fa(imported)} کاربر وارد شد${skipped.length ? ` · ${fa(skipped.length)} مورد رد شد (تکراری/یافت‌نشده)` : ""}`, imported ? "ok" : "err");
        if (skipped.length) console.info("skipped", skipped);
        await load(); rerender();
      }).catch(() => {});
    });
    load().catch(showErr);
  }
  on("import", importDialog);

  // ---------------- pages ----------------
  const routes = {
    dashboard: { title: "داشبورد", render: async (v) => {
      const s = await api("/stats", { params: { reseller_id: dashScope } });
      const sy = s.sync;
      document.getElementById("top-actions").innerHTML = `<select id="scope" aria-label="محدوده آمار" style="min-width:170px">${resOptions(dashScope, { all: "کل سیستم" })}</select><button class="btn ghost" data-act="sync" title="همگام‌سازی فوری">${icon("refresh", "sm")}<span class="lbl">همگام‌سازی</span></button>`;
      document.getElementById("scope").addEventListener("change", (e) => { dashScope = e.target.value; rerender(); });
      const credit = !!s.credit && dashScope !== "";
      v.innerHTML = `${sy.last_error ? `<div class="alert bad">${icon("alert")}خطای همگام‌سازی با پنل: ${esc(sy.last_error)}</div>` : ""}
        ${dashScope === "" ? `<div class="grid g-4">
          ${XR.statCard("نمایندگان", fa(resellers.length), `${fa(resellers.filter((r) => r.status === "active").length)} فعال`, "info", "store")}
          ${XR.statCard("مجموع اعتبار باقی‌مانده نمایندگان", bytes(s.credit.balance), `از ${bytes(s.credit.granted)} شارژشده`, "violet", "wallet")}
          ${XR.statCard("کسرشده بابت مصرف واقعی", bytes(s.credit.usage_charged), "از اعتبار نمایندگان (کاربران واردشده)", "", "activity")}
          ${XR.statCard("حجم تخصیص‌یافته به کاربران", bytes(s.usage.allocated_to_users), `${fa(s.counts.near)} کاربر رو به اتمام`, "warn", "box")}
        </div><div class="section"></div>` : ""}
        ${Dash.kpis(s, { credit })}
        ${Dash.charts(s)}
        ${dashScope === "" ? `<div class="card section"><div class="card-head"><h3>${icon("store")}عملکرد نمایندگان</h3><a class="btn sm ghost" href="#/resellers">مدیریت</a></div>${resellerTable(s.resellers)}</div>` : ""}
        <div class="small muted section">آخرین همگام‌سازی موفق: ${datetime(sy.last_ok)} (${fa(sy.duration_ms || 0)}ms) · حالت API: ${esc(sy.mode || "-")} · ${fa(sy.panel_clients || 0)} کلاینت در پنل · ${fa(sy.missing || 0)} کاربر یافت‌نشده · مصرف ثبت‌شده در آخرین دور: ${bytes(sy.accounted || 0)}</div>`;
      XR.every(async () => { const l = await api("/stats/live", { params: { reseller_id: dashScope } }); Dash.applyLive(v, l); }, 10000);
      XR.every(async () => { if (!document.querySelector(".modal-bg")) await rerender(); }, 120000);
    } },
    resellers: { title: "نمایندگان", render: async (v) => {
      await loadRefs();
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-reseller">${icon("plus", "sm")}<span class="lbl">نماینده جدید</span></button>`;
      v.innerHTML = `<div class="card">${resellerTable(resellers)}</div>`;
    } },
    users: { title: "همه کاربران", render: async (v) => {
      document.getElementById("top-actions").innerHTML = `<button class="btn ghost" data-act="import">${icon("download", "sm")}<span class="lbl">وارد کردن از پنل</span></button><button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      ClientUI.listPage(v, { stateObj: listState, load: loadList, extraFilters: `<select id="rs" aria-label="نماینده">${resOptions(listState.reseller_id)}</select>` });
      v.querySelector("#rs").addEventListener("change", (e) => { listState.reseller_id = e.target.value; listState.page = 1; loadList(); });
      await loadList();
      XR.every(() => loadList(true), 30000);
    } },
    usage: { title: "گزارش مصرف", render: async (v) => {
      const r = await api("/usage-report", { params: { days: repState.days, reseller_id: repState.reseller_id } });
      const total = r.items.reduce((a, x) => a + x.used, 0), billed = r.items.reduce((a, x) => a + x.billed, 0);
      v.innerHTML = `<div class="card"><div class="toolbar"><div class="seg" id="rd">${[1, 7, 30, 90].map((d) => `<button data-d="${d}" class="${d === repState.days ? "active" : ""}">${d === 1 ? "امروز" : fa(d) + " روز"}</button>`).join("")}</div>
        <select id="rr">${resOptions(repState.reseller_id)}</select><span class="spacer"></span><span class="small muted">مجموع: <b>${bytes(total)}</b> · کسر از اعتبار: <b>${bytes(billed)}</b></span><button class="btn sm ghost" id="csv">${icon("download", "sm")}CSV</button></div>
        <div class="chart" style="margin-bottom:14px">${XRCharts.bars(r.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes, tip: `${XR.dayLabel(d.day)}: ${bytes(d.bytes)} · کسر: ${bytes(d.billed)}` })), { height: 180, fmt: (x) => bytes(x, true), highlightLast: true })}</div>
        ${r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>کاربر</th><th>نماینده</th><th>مصرف</th><th>کسر از اعتبار</th><th>روزهای فعال</th></tr></thead><tbody>
        ${r.items.map((x) => `<tr><td data-l="کاربر"><b class="ltr">${esc(x.username)}</b>${x.deleted ? ' <span class="badge b-gray">حذف‌شده</span>' : ""}</td><td data-l="نماینده">${esc(x.reseller)}</td><td data-l="مصرف" class="num">${bytes(x.used)}</td><td data-l="کسر" class="num">${x.billed ? bytes(x.billed) : "-"}</td><td data-l="روزها">${fa(x.days)}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("در این بازه مصرفی ثبت نشده", "chart")}</div>`;
      v.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => { repState.days = Number(b.dataset.d); rerender(); }));
      v.querySelector("#rr").addEventListener("change", (e) => { repState.reseller_id = e.target.value; rerender(); });
      v.querySelector("#csv").addEventListener("click", () => XR.downloadCSV(`usage-${r.from}-${r.to}.csv`, [["username", "email", "reseller", "used_bytes", "billed_bytes", "days", "deleted"], ...r.items.map((x) => [x.username, x.email, x.reseller, x.used, x.billed, x.days, x.deleted ? 1 : 0])]));
    } },
    inbounds: { title: "اینباندها", render: async (v) => {
      inbounds = await api("/inbounds");
      v.innerHTML = `<div class="card"><p class="hint">اینباندها از پنل ثنایی خوانده می‌شوند. برای هر نماینده می‌توانید اینباندهای مجاز را در بخش نمایندگان تعیین کنید.</p>
        <div class="table-wrap"><table class="t responsive"><thead><tr><th>شناسه</th><th>نام</th><th>پروتکل</th><th>پورت</th><th>وضعیت</th><th>نمایندگان مجاز</th></tr></thead><tbody>
        ${inbounds.map((i) => `<tr><td data-l="شناسه">${i.id}</td><td data-l="نام">${esc(i.remark)}</td><td data-l="پروتکل" class="ltr">${esc(i.protocol)} ${i.network ? "/ " + esc(i.network) : ""} ${i.security && i.security !== "none" ? "/ " + esc(i.security) : ""}</td><td data-l="پورت">${i.port}</td>
          <td data-l="وضعیت">${i.enable ? badge("active") : badge("disabled")}</td><td data-l="نمایندگان" class="small">${resellers.filter((r) => r.allowed_inbounds.includes(i.id)).map((r) => esc(r.username)).join("، ") || "-"}</td></tr>`).join("")}
        </tbody></table></div></div>`;
    } },
    logs: { title: "گزارش فعالیت‌ها", render: async (v) => {
      v.innerHTML = `<div class="card"><div class="toolbar">
        <select id="lr">${resOptions(logState.reseller_id, { admin: false })}</select>
        <select id="la"><option value="">همه نقش‌ها</option><option value="reseller">نماینده</option><option value="admin">مدیر</option><option value="system">سیستم</option></select>
        <select id="lt"><option value="">همه عملیات</option>${Object.entries(ACTIONS).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div><div id="logs"></div></div>`;
      v.querySelector("#la").value = logState.actor_type; v.querySelector("#lt").value = logState.action;
      v.querySelector("#lr").addEventListener("change", (e) => { logState.reseller_id = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#la").addEventListener("change", (e) => { logState.actor_type = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#lt").addEventListener("change", (e) => { logState.action = e.target.value; logState.page = 1; loadLogs(); });
      await loadLogs();
    } },
    settings: { title: "تنظیمات و اتصال", render: async (v) => {
      const s = await api("/status");
      const f = s.features || {};
      const pref = window.XRTheme ? XRTheme.get() : "auto";
      v.innerHTML = `<div class="grid g-2">
        <div class="card"><h3>${icon("plug")}اتصال به پنل ثنایی</h3>
          ${s.ok ? `<div class="alert ok">${icon("check")}اتصال برقرار است – حالت API: <b>${esc(s.mode)}</b> – ${fa(s.inbounds)} اینباند</div>` : `<div class="alert bad">${icon("alert")}${esc(s.error || "اتصال برقرار نیست")}</div>`}
          <div class="kv"><div><div class="k">آدرس پنل</div><div class="v ltr small">${esc(s.xui_url)}</div></div>
          <div><div class="k">حالت تنظیم‌شده</div><div class="v">${esc(s.configured_mode)}</div></div>
          <div><div class="k">آدرس سابسکریپشن</div><div class="v ltr small">${esc(s.sub_base_url || "تنظیم نشده")}</div></div>
          <div><div class="k">آخرین همگام‌سازی</div><div class="v small">${datetime(s.sync.last_ok)} (${fa(s.sync.duration_ms || 0)}ms · هر ${fa(s.sync_interval)} ثانیه)</div></div>
          <div><div class="k">وضعیت آنلاین</div><div class="v small">${s.online.ok ? `${fa(s.online_count)} آنلاین · ${datetime(s.online.updated_at)}` : `دریافت نشد ${esc(s.online.error || "")}`}</div></div>
          <div><div class="k">محدودیت دستگاه (HWID)</div><div class="v small">${f.hwid ? "پشتیبانی می‌شود" : "پنل پشتیبانی نمی‌کند (3x-ui 3.7.0+ لازم است)"}</div></div>
          <div><div class="k">آمار روزانه/ماهانه</div><div class="v small">${esc(s.stats_timezone)} · ${s.stats_calendar === "jalali" ? "شمسی" : "میلادی"}</div></div>
          <div><div class="k">توقف در اتمام اعتبار</div><div class="v small">${s.usage_hold_on_empty ? "فعال" : "غیرفعال"}</div></div></div>
          <div class="btn-row" style="margin-top:12px"><button class="btn primary" data-act="sync">${icon("refresh", "sm")}همگام‌سازی فوری</button><button class="btn" data-act="reconnect">اتصال مجدد</button></div>
          <p class="hint">تنظیمات اتصال در فایل ‎/opt/xui-reseller/.env قرار دارد. پس از تغییر: <span class="ltr mono">systemctl restart xui-reseller</span></p></div>
        <div class="card"><h3>ظاهر</h3><p class="hint">انتخاب شما در همین مرورگر ذخیره می‌شود و بعد از خروج و ورود دوباره هم حفظ می‌شود.</p>
          <div class="seg" id="theme-seg"><button data-t="light">${icon("sun", "sm")} روشن</button><button data-t="dark">${icon("moon", "sm")} تاریک</button><button data-t="auto">خودکار (سیستم)</button></div>
          <h3 style="margin-top:22px">تغییر رمز مدیر</h3><form class="form" id="pw">
          <label class="f">رمز فعلی<input type="password" name="old_password" required class="ltr"></label>
          <label class="f">رمز جدید<input type="password" name="new_password" required minlength="8" class="ltr"></label>
          <div><button class="btn primary">ذخیره</button></div></form></div></div>`;
      const seg = v.querySelector("#theme-seg");
      const mark = (p) => seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === p));
      mark(pref);
      seg.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { XRTheme.set(b.dataset.t); mark(b.dataset.t); }));
      const fm = v.querySelector("#pw");
      fm.addEventListener("submit", (e) => { e.preventDefault(); busy(fm.querySelector("button"), async () => { await api("/password", { method: "POST", body: formData(fm) }); toast("رمز تغییر کرد", "ok"); fm.reset(); }).catch(() => {}); });
    } },
  };

  async function loadList(silent = false) {
    const box = document.getElementById("list"); if (!box) return;
    if (silent && document.querySelector(".modal-bg")) return;
    const r = await api("/clients", { params: { page: listState.page, size: 25, search: listState.search, status: listState.status, sort: listState.sort, reseller_id: listState.reseller_id } });
    box.innerHTML = ClientUI.table(r.items, { showReseller: true }) + XR.pager(r.total, r.page, r.size, "page");
    const meta = document.getElementById("list-meta"); if (meta) meta.textContent = `${fa(r.total)} کاربر`;
  }
  async function loadLogs() {
    const box = document.getElementById("logs"); if (!box) return;
    const r = await api("/logs", { params: { page: logState.page, size: 50, reseller_id: logState.reseller_id, actor_type: logState.actor_type, action: logState.action } });
    box.innerHTML = (r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>انجام‌دهنده</th><th>عملیات</th><th>هدف</th><th>جزئیات</th><th>IP</th><th>نتیجه</th></tr></thead><tbody>
      ${r.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="انجام‌دهنده"><span class="badge ${x.actor_type === "admin" ? "b-info" : x.actor_type === "system" ? "b-gray" : "b-ok"}">${x.actor_type === "admin" ? "مدیر" : x.actor_type === "system" ? "سیستم" : "نماینده"}</span> <span class="ltr">${esc(x.actor)}</span></td>
        <td data-l="عملیات">${ACTIONS[x.action] || esc(x.action)}</td><td data-l="هدف" class="ltr small">${esc(x.target)}</td>
        <td data-l="جزئیات" class="mono" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(x.details)}">${esc(x.details)}</td><td data-l="IP" class="ltr small">${esc(x.ip)}</td>
        <td data-l="نتیجه">${x.ok ? `<span class="badge b-ok">موفق</span>` : `<span class="badge b-bad">ناموفق</span>`}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("موردی نیست", "list")) + XR.pager(r.total, logState.page, 50, "logpage");
  }
  on("page", (t) => { listState.page = Number(t.dataset.page); loadList(); });
  on("logpage", (t) => { logState.page = Number(t.dataset.page); loadLogs(); });
  on("new-client", () => ClientUI.createDialog());
  on("sync", (t) => busy(t, async () => { const s = await api("/sync", { method: "POST" }); toast(s.last_error ? "خطا: " + s.last_error : `همگام‌سازی شد (${fa(s.clients)} کاربر)`, s.last_error ? "err" : "ok"); rerender(); }).catch(() => {}));
  on("reconnect", (t) => busy(t, async () => { const s = await api("/reconnect", { method: "POST" }); toast(s.ok ? "اتصال برقرار شد" : s.error, s.ok ? "ok" : "err"); await loadRefs(); rerender(); }).catch(() => {}));
  on("logout", async () => { XR.stopTimers(); await api("/auth/logout", { method: "POST" }).catch(() => {}); showLogin(); });

  async function start() {
    try { me = await api("/me"); } catch (e) { return; }
    XR.state.features = me.features || {};
    XR.state.brand = me.brand || "پنل نمایندگی";
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: "مدیر اصلی", user: me.username, nav: [
      { id: "dashboard", title: "داشبورد", icon: "dash" }, { id: "resellers", title: "نمایندگان", icon: "store" },
      { id: "users", title: "همه کاربران", icon: "users" }, { id: "usage", title: "گزارش مصرف", icon: "chart" },
      { sec: "سیستم" }, { id: "inbounds", title: "اینباندها", icon: "plug" },
      { id: "logs", title: "گزارش فعالیت‌ها", icon: "list" }, { id: "settings", title: "تنظیمات", icon: "cog" }] });
    await loadRefs();
    rerender = XR.router(routes, "dashboard");
  }
  api("/me", { noAuthRedirect: true }).then(() => start()).catch(() => showLogin());
})();
