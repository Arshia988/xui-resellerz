"use strict";
(() => {
  const { esc, fa, bytes, date, datetime, api, toast, modal, confirmBox, busy, on, statCard, formData, badge } = XR;
  XR.state.base = location.pathname.replace(/\/+$/, "") + "/api";
  let me = null, inbounds = [], resellers = [];
  let listState = { page: 1, search: "", status: "", reseller_id: "" };
  let logState = { page: 1, reseller_id: "", action: "", actor_type: "" };
  let rerender = () => {};
  XR.state.onAuthFail = () => showLogin();

  const ACTIONS = { "client.create": "ساخت کاربر", "client.traffic": "تغییر حجم", "client.expiry": "تغییر زمان", "client.renew": "تمدید", "client.enable": "فعال‌سازی", "client.disable": "غیرفعال‌سازی", "client.reset": "ریست مصرف", "client.edit": "ویرایش کاربر", "client.regenerate": "تغییر لینک", "client.delete": "حذف کاربر", "client.transfer": "انتقال کاربر", "client.import": "وارد کردن کاربر", "client.inbounds": "تغییر اینباند", "auth.login": "ورود", "auth.password": "تغییر رمز", "admin.login_failed": "ورود ناموفق مدیر", "reseller.create": "ساخت نماینده", "reseller.update": "ویرایش نماینده", "reseller.credit": "تغییر اعتبار", "reseller.active": "فعال‌سازی نماینده", "reseller.suspended": "مسدودسازی نماینده", "reseller.password": "تغییر رمز نماینده", "reseller.delete": "حذف نماینده", "reseller.lock_clients": "قفل کاربران نماینده", "reseller.unlock_clients": "رفع قفل کاربران" };
  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم", renew: "تمدید", renew_refund: "برگشت باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت حذف", admin_add: "شارژ مدیر", admin_sub: "کسر مدیر", admin_initial: "اعتبار اولیه", admin_import: "وارد کردن کاربر" };

  async function loadRefs() {
    [resellers, inbounds] = await Promise.all([api("/resellers"), api("/inbounds").catch((e) => { toast(e.message, "err"); return []; })]);
    ClientUI.setContext({ isAdmin: true, inbounds, resellers, perms: {}, onChange: () => rerender() });
  }
  function showLogin() {
    XR.loginPage({ brand: "مدیریت نمایندگی", subtitle: "ورود مدیر اصلی", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true }); start();
    } });
  }
  const resName = (id) => { const r = resellers.find((x) => x.id === id); return r ? r.username : (id ? "#" + id : "مدیر"); };

  // ---------------- reseller dialogs ----------------
  function resellerForm(r) {
    const isNew = !r; r = r || { max_users: 0, max_days: 0, max_user_gb: 0, allowed_inbounds: [], allow_refund: true, can_delete: true, can_reset_traffic: false, expire_at: 0, note: "", name: "" };
    const exp = r.expire_at ? new Date(r.expire_at).toISOString().slice(0, 10) : "";
    const m = modal(isNew ? "نماینده جدید" : `ویرایش نماینده ${esc(r.username)}`, `<form class="form" id="rf">
      ${isNew ? `<div class="row"><label class="f">نام کاربری<input type="text" name="username" required minlength="3" maxlength="32" class="ltr"></label>
        <label class="f">رمز عبور<input type="text" name="password" required minlength="8" class="ltr" value="${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}"></label></div>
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
      const [r, cl] = await Promise.all([api(`/resellers/${id}`), api("/credit-logs", { params: { reseller_id: id, size: 30 } })]);
      m.querySelector(".modal-h h3").innerHTML = `${esc(r.username)} ${r.status === "active" ? badge("active") : badge("suspended")}`;
      m.body.innerHTML = `<div class="kv">
          <div><div class="k">نام</div><div class="v">${esc(r.name || "-")}</div></div>
          <div><div class="k">پیشوند</div><div class="v ltr">${esc(r.prefix)}_</div></div>
          <div><div class="k">اعتبار باقی‌مانده</div><div class="v">${bytes(r.credit)}</div></div>
          <div><div class="k">کاربران</div><div class="v">${fa(r.users)}${r.max_users ? " / " + fa(r.max_users) : ""}</div></div>
          <div><div class="k">فعال / غیرفعال</div><div class="v">${fa(r.active)} / ${fa(r.inactive)}</div></div>
          <div><div class="k">منقضی</div><div class="v">${fa(r.expired)}</div></div>
          <div><div class="k">حجم تخصیص‌یافته</div><div class="v">${bytes(r.allocated)}</div></div>
          <div><div class="k">حجم مصرف‌شده</div><div class="v">${bytes(r.used)}</div></div>
          <div><div class="k">کل اعتبار خرج‌شده</div><div class="v">${bytes(r.spent)}</div></div>
          <div><div class="k">آخرین ورود</div><div class="v small">${datetime(r.last_login)}</div></div>
          <div><div class="k">انقضای حساب</div><div class="v small">${r.expire_at ? date(r.expire_at) : "ندارد"}</div></div>
          <div><div class="k">اینباندها</div><div class="v small">${r.allowed_inbounds.map(ClientUI.ibName).map(esc).join("، ") || "-"}</div></div>
        </div>
        <div class="btn-row" style="margin:14px 0">
          <button class="btn primary" data-x="credit">شارژ / کسر اعتبار</button><button class="btn" data-x="edit">ویرایش محدودیت‌ها</button>
          <a class="btn" href="#/users" data-x="users">کاربران این نماینده</a><button class="btn" data-x="pass">تغییر رمز</button>
          ${r.status === "active" ? `<button class="btn danger" data-x="suspend">مسدودسازی</button>` : `<button class="btn ok" data-x="activate">فعال‌سازی</button>`}
          <button class="btn ghost" data-x="delete">حذف نماینده</button></div>
        <h4>گردش اعتبار اخیر</h4><div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>شرح</th><th>تغییر</th><th>مانده</th><th>توسط</th></tr></thead><tbody>
        ${cl.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td><td data-l="تغییر" class="ltr" style="color:${x.delta >= 0 ? "var(--ok)" : "var(--bad)"}">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده">${bytes(x.balance)}</td><td data-l="توسط" class="small ltr">${esc(x.actor)}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">موردی نیست</td></tr>`}
        </tbody></table></div>`;
      const X = (k) => m.body.querySelector(`[data-x="${k}"]`);
      X("edit").addEventListener("click", () => { m.close(); resellerForm(r); });
      X("users").addEventListener("click", () => { listState = { page: 1, search: "", status: "", reseller_id: String(r.id) }; m.close(); });
      X("credit").addEventListener("click", () => {
        const c = modal("تغییر اعتبار " + esc(r.username), `<form class="form" id="crf"><label class="f">مقدار (گیگ) – برای کسر، عدد منفی وارد کنید<input type="number" name="gb" step="0.01" required value="50"></label><label class="f">توضیح / شماره پرداخت<input type="text" name="reason" maxlength="200"></label></form>`, { foot: `<button class="btn primary" data-ok>اعمال</button><button class="btn ghost" data-close>انصراف</button>` });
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
    if (!list.length) return `<div class="empty">هنوز نماینده‌ای ساخته نشده</div>`;
    return `<div class="table-wrap"><table class="t responsive"><thead><tr><th>نماینده</th><th>وضعیت</th><th>اعتبار</th><th>کاربران</th><th>فعال</th><th>تخصیص / مصرف</th><th>آخرین ورود</th></tr></thead><tbody>
      ${list.map((r) => `<tr class="click" data-act="open-reseller" data-id="${r.id}"><td data-l="نماینده"><b class="ltr">${esc(r.username)}</b> <span class="small muted">${esc(r.name)}</span></td>
        <td data-l="وضعیت">${r.status === "active" ? badge("active") : badge("suspended")}</td><td data-l="اعتبار">${bytes(r.credit)}</td>
        <td data-l="کاربران">${fa(r.users)}${r.max_users ? " / " + fa(r.max_users) : ""}</td><td data-l="فعال">${fa(r.active)}</td>
        <td data-l="تخصیص/مصرف" class="small">${bytes(r.allocated)} / ${bytes(r.used)}</td><td data-l="آخرین ورود" class="small muted">${datetime(r.last_login)}</td></tr>`).join("")}
    </tbody></table></div>`;
  }

  // ---------------- import ----------------
  async function importDialog() {
    const m = modal("وارد کردن کاربران موجود پنل", `<div class="toolbar"><input type="search" id="iq" placeholder="جستجوی ایمیل…">
      <select id="ir"><option value="">مالک: مدیر</option>${resellers.map((r) => `<option value="${r.id}">مالک: ${esc(r.username)}</option>`).join("")}</select>
      <label class="check"><input type="checkbox" id="ic"> کسر حجم از اعتبار نماینده</label></div><div id="il"><div class="loading"><span class="spin"></span></div></div>`, { wide: true });
    async function load() {
      const list = await api("/panel-clients", { params: { search: m.querySelector("#iq").value } });
      m.querySelector("#il").innerHTML = list.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>ایمیل</th><th>مصرف</th><th>انقضا</th><th>اینباند</th><th></th></tr></thead><tbody>
        ${list.map((c) => `<tr><td data-l="ایمیل" class="ltr">${esc(c.email)}</td><td data-l="مصرف">${XR.usageBar(c.used, c.total)}</td><td data-l="انقضا" class="small">${XR.expiryText(c)}</td><td data-l="اینباند" class="small">${c.inbound_ids.join(",")}</td>
        <td><button class="btn sm primary" data-imp="${esc(c.email)}">وارد کردن</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">همه کاربران پنل در سیستم ثبت شده‌اند</div>`;
      m.querySelectorAll("[data-imp]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
        const rid = m.querySelector("#ir").value;
        await api("/import", { method: "POST", body: { email: b.dataset.imp, reseller_id: rid ? Number(rid) : null, charge: m.querySelector("#ic").checked } });
        toast("وارد شد", "ok"); b.closest("tr").remove(); rerender();
      }).catch(() => {})));
    }
    let tmr; m.querySelector("#iq").addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(load, 300); });
    load().catch((e) => { m.querySelector("#il").innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; });
  }
  on("import", importDialog);

  // ---------------- pages ----------------
  const routes = {
    dashboard: { title: "داشبورد", render: async (v) => {
      const d = await api("/dashboard");
      const c = d.counts;
      const s = d.sync;
      v.innerHTML = `${s.last_error ? `<div class="alert bad">خطای همگام‌سازی با پنل: ${esc(s.last_error)}</div>` : ""}
        <div class="grid stats">
          ${statCard("نمایندگان", fa(d.reseller_count), `${fa(d.active_resellers)} فعال`, "info")}
          ${statCard("کل کاربران", fa(d.clients), "")}
          ${statCard("کاربران فعال", fa(c.active || 0), "", "ok")}
          ${statCard("منقضی / اتمام حجم", `${fa(c.expired || 0)} / ${fa(c.depleted || 0)}`, "", "bad")}
          ${statCard("رو به اتمام", fa(d.near), "", "warn")}
          ${statCard("حجم تخصیص‌یافته", bytes(d.allocated))}
          ${statCard("حجم مصرف‌شده", bytes(d.used))}
          ${statCard("اعتبار باقی‌مانده نمایندگان", bytes(d.credit_total), "", "info")}
        </div>
        <div class="card section"><div class="card-head"><h3>عملکرد نمایندگان</h3><a class="btn sm ghost" href="#/resellers">مدیریت</a></div>${resellerTable(d.resellers)}</div>
        <div class="small muted section">آخرین همگام‌سازی موفق: ${datetime(s.last_ok)} · حالت API: ${esc(s.mode || "-")} · ${fa(s.panel_clients || 0)} کلاینت در پنل · ${fa(s.missing || 0)} کاربر یافت‌نشده</div>`;
    } },
    resellers: { title: "نمایندگان", render: async (v) => {
      await loadRefs();
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-reseller">+ نماینده جدید</button>`;
      v.innerHTML = `<div class="card">${resellerTable(resellers)}</div>`;
    } },
    users: { title: "همه کاربران", render: async (v) => {
      document.getElementById("top-actions").innerHTML = `<button class="btn ghost" data-act="import">وارد کردن از پنل</button><button class="btn primary" data-act="new-client">+ کاربر جدید</button>`;
      v.innerHTML = `<div class="card"><div class="toolbar"><input type="search" id="q" placeholder="جستجو…" value="${esc(listState.search)}">
        <select id="st">${ClientUI.STATUS_FILTER}</select>
        <select id="rs"><option value="">همه نمایندگان</option><option value="0">فقط مدیر</option>${resellers.map((r) => `<option value="${r.id}">${esc(r.username)}</option>`).join("")}</select></div><div id="list"></div></div>`;
      v.querySelector("#st").value = listState.status; v.querySelector("#rs").value = listState.reseller_id;
      let tmr;
      v.querySelector("#q").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { listState.search = e.target.value; listState.page = 1; loadList(); }, 300); });
      v.querySelector("#st").addEventListener("change", (e) => { listState.status = e.target.value; listState.page = 1; loadList(); });
      v.querySelector("#rs").addEventListener("change", (e) => { listState.reseller_id = e.target.value; listState.page = 1; loadList(); });
      await loadList();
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
        <select id="lr"><option value="">همه نمایندگان</option>${resellers.map((r) => `<option value="${r.id}">${esc(r.username)}</option>`).join("")}</select>
        <select id="la"><option value="">همه نقش‌ها</option><option value="reseller">نماینده</option><option value="admin">مدیر</option><option value="system">سیستم</option></select>
        <select id="lt"><option value="">همه عملیات</option>${Object.entries(ACTIONS).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></div><div id="logs"></div></div>`;
      v.querySelector("#lr").value = logState.reseller_id; v.querySelector("#la").value = logState.actor_type; v.querySelector("#lt").value = logState.action;
      v.querySelector("#lr").addEventListener("change", (e) => { logState.reseller_id = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#la").addEventListener("change", (e) => { logState.actor_type = e.target.value; logState.page = 1; loadLogs(); });
      v.querySelector("#lt").addEventListener("change", (e) => { logState.action = e.target.value; logState.page = 1; loadLogs(); });
      await loadLogs();
    } },
    settings: { title: "تنظیمات و اتصال", render: async (v) => {
      const s = await api("/status");
      v.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
        <div class="card"><h3>اتصال به پنل ثنایی</h3>
          ${s.ok ? `<div class="alert info">اتصال برقرار است – حالت API: <b>${esc(s.mode)}</b> – ${fa(s.inbounds)} اینباند</div>` : `<div class="alert bad">${esc(s.error || "اتصال برقرار نیست")}</div>`}
          <div class="kv"><div><div class="k">آدرس پنل</div><div class="v ltr small">${esc(s.xui_url)}</div></div>
          <div><div class="k">حالت تنظیم‌شده</div><div class="v">${esc(s.configured_mode)}</div></div>
          <div><div class="k">آدرس سابسکریپشن</div><div class="v ltr small">${esc(s.sub_base_url || "تنظیم نشده")}</div></div>
          <div><div class="k">آخرین همگام‌سازی</div><div class="v small">${datetime(s.sync.last_ok)} (${fa(s.sync.duration_ms || 0)}ms)</div></div></div>
          <div class="btn-row" style="margin-top:12px"><button class="btn primary" data-act="sync">همگام‌سازی فوری</button><button class="btn" data-act="reconnect">اتصال مجدد</button></div>
          <p class="hint">تنظیمات اتصال در فایل ‎/opt/xui-reseller/.env قرار دارد. پس از تغییر: <span class="ltr mono">systemctl restart xui-reseller</span></p></div>
        <div class="card"><h3>تغییر رمز مدیر</h3><form class="form" id="pw">
          <label class="f">رمز فعلی<input type="password" name="old_password" required class="ltr"></label>
          <label class="f">رمز جدید<input type="password" name="new_password" required minlength="8" class="ltr"></label>
          <div><button class="btn primary">ذخیره</button></div></form></div></div>`;
      const f = v.querySelector("#pw");
      f.addEventListener("submit", (e) => { e.preventDefault(); busy(f.querySelector("button"), async () => { await api("/password", { method: "POST", body: formData(f) }); toast("رمز تغییر کرد", "ok"); f.reset(); }).catch(() => {}); });
    } },
  };

  async function loadList() {
    const box = document.getElementById("list"); if (!box) return;
    const r = await api("/clients", { params: { page: listState.page, size: 25, search: listState.search, status: listState.status, reseller_id: listState.reseller_id } });
    box.innerHTML = ClientUI.table(r.items, { showReseller: true }) + XR.pager(r.total, r.page, r.size, "page");
  }
  async function loadLogs() {
    const box = document.getElementById("logs"); if (!box) return;
    const r = await api("/logs", { params: { page: logState.page, size: 50, reseller_id: logState.reseller_id, actor_type: logState.actor_type, action: logState.action } });
    box.innerHTML = (r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>انجام‌دهنده</th><th>عملیات</th><th>هدف</th><th>جزئیات</th><th>IP</th><th>نتیجه</th></tr></thead><tbody>
      ${r.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="انجام‌دهنده"><span class="badge ${x.actor_type === "admin" ? "b-info" : x.actor_type === "system" ? "b-gray" : "b-ok"}">${x.actor_type === "admin" ? "مدیر" : x.actor_type === "system" ? "سیستم" : "نماینده"}</span> <span class="ltr">${esc(x.actor)}</span></td>
        <td data-l="عملیات">${ACTIONS[x.action] || esc(x.action)}</td><td data-l="هدف" class="ltr small">${esc(x.target)}</td>
        <td data-l="جزئیات" class="mono" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(x.details)}">${esc(x.details)}</td><td data-l="IP" class="ltr small">${esc(x.ip)}</td>
        <td data-l="نتیجه">${x.ok ? `<span class="badge b-ok">موفق</span>` : `<span class="badge b-bad">ناموفق</span>`}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">موردی نیست</div>`) + XR.pager(r.total, logState.page, 50, "logpage");
  }
  on("page", (t) => { listState.page = Number(t.dataset.page); loadList(); });
  on("logpage", (t) => { logState.page = Number(t.dataset.page); loadLogs(); });
  on("new-client", () => ClientUI.createDialog());
  on("sync", (t) => busy(t, async () => { const s = await api("/sync", { method: "POST" }); toast(s.last_error ? "خطا: " + s.last_error : `همگام‌سازی شد (${fa(s.clients)} کاربر)`, s.last_error ? "err" : "ok"); rerender(); }).catch(() => {}));
  on("reconnect", (t) => busy(t, async () => { const s = await api("/reconnect", { method: "POST" }); toast(s.ok ? "اتصال برقرار شد" : s.error, s.ok ? "ok" : "err"); await loadRefs(); rerender(); }).catch(() => {}));
  on("logout", async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); showLogin(); });

  async function start() {
    try { me = await api("/me"); } catch (e) { return; }
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: "مدیر اصلی", user: me.username, nav: [
      { id: "dashboard", title: "داشبورد", icon: "▦" }, { id: "resellers", title: "نمایندگان", icon: "🏪" },
      { id: "users", title: "همه کاربران", icon: "👥" }, { id: "inbounds", title: "اینباندها", icon: "🔌" },
      { id: "logs", title: "گزارش فعالیت‌ها", icon: "🧾" }, { id: "settings", title: "تنظیمات", icon: "⚙" }] });
    await loadRefs();
    rerender = XR.router(routes, "dashboard");
  }
  api("/me", { noAuthRedirect: true }).then(() => start()).catch(() => showLogin());
})();
