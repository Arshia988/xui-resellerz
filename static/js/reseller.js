"use strict";
(() => {
  const { esc, fa, bytes, datetime, api, toast, busy, on, statCard, formData } = XR;
  XR.state.base = "/api/r";
  let me = null;
  let listState = { page: 1, search: "", status: "" };
  let rerender = () => {};

  XR.state.onAuthFail = () => showLogin();

  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم (برگشت)", renew: "تمدید", renew_refund: "برگشت حجم باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت از حذف", admin_add: "شارژ توسط مدیر", admin_sub: "کسر توسط مدیر", admin_initial: "اعتبار اولیه", admin_import: "انتقال کاربر" };
  const ACTIONS = { "client.create": "ساخت کاربر", "client.traffic": "تغییر حجم", "client.expiry": "تغییر زمان", "client.renew": "تمدید", "client.enable": "فعال‌سازی", "client.disable": "غیرفعال‌سازی", "client.reset": "ریست مصرف", "client.edit": "ویرایش", "client.regenerate": "تغییر لینک", "client.delete": "حذف کاربر", "auth.login": "ورود", "auth.password": "تغییر رمز", "client.transfer": "انتقال کاربر", "client.import": "افزودن کاربر توسط مدیر", "reseller.credit": "تغییر اعتبار", "reseller.lock_clients": "قفل کاربران", "reseller.unlock_clients": "رفع قفل کاربران" };

  async function refreshMe() { me = await api("/me"); ClientUI.setContext({ perms: me }); return me; }

  function showLogin() {
    XR.loginPage({ brand: "پنل نمایندگی", subtitle: "ورود نمایندگان", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true });
      start();
    } });
  }

  const routes = {
    dashboard: { title: "داشبورد", render: async (v) => {
      const [d] = await Promise.all([api("/dashboard"), refreshMe()]);
      const userLimit = me.max_users ? ` از ${fa(me.max_users)}` : "";
      v.innerHTML = `
        ${me.expire_at ? `<div class="alert info">اعتبار حساب نمایندگی تا ${XR.date(me.expire_at)}</div>` : ""}
        <div class="grid stats">
          ${statCard("اعتبار حجمی باقی‌مانده", bytes(d.credit), "قابل تخصیص به کاربران جدید", "info")}
          ${statCard("کل کاربران", fa(d.total) + userLimit, `${fa(d.online)} آنلاین`)}
          ${statCard("کاربران فعال", fa(d.counts.active || 0), "", "ok")}
          ${statCard("کاربران غیرفعال", fa(d.inactive), `${fa(d.counts.disabled || 0)} دستی · ${fa(d.counts.onhold || 0)} در انتظار`, "warn")}
          ${statCard("منقضی‌شده", fa(d.counts.expired || 0), `${fa(d.counts.depleted || 0)} اتمام حجم`, "bad")}
          ${statCard("حجم اختصاص‌یافته", bytes(d.allocated))}
          ${statCard("حجم مصرف‌شده", bytes(d.used))}
          ${statCard("رو به اتمام", fa(d.near.length), "حجم یا زمان", "warn")}
        </div>
        <div class="card section"><div class="card-head"><h3>کاربران نزدیک به اتمام حجم یا زمان</h3><a class="btn sm ghost" href="#/users?near">همه</a></div>
          ${ClientUI.table(d.near)}</div>`;
    } },
    users: { title: "کاربران", render: async (v) => {
      await refreshMe();
      if (location.hash.includes("?near")) listState.status = "near";
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-client">+ کاربر جدید</button>`;
      v.innerHTML = `<div class="card"><div class="toolbar">
          <input type="search" id="q" placeholder="جستجوی نام کاربری یا یادداشت…" value="${esc(listState.search)}">
          <select id="st">${ClientUI.STATUS_FILTER}</select><span class="spacer"></span>
          <span class="small muted">اعتبار: <b>${bytes(me.credit)}</b></span></div><div id="list"></div></div>`;
      v.querySelector("#st").value = listState.status;
      let tmr;
      v.querySelector("#q").addEventListener("input", (e) => { clearTimeout(tmr); tmr = setTimeout(() => { listState.search = e.target.value; listState.page = 1; loadList(); }, 300); });
      v.querySelector("#st").addEventListener("change", (e) => { listState.status = e.target.value; listState.page = 1; loadList(); });
      await loadList();
    } },
    history: { title: "تاریخچه", render: async (v) => {
      const [cl, lg] = await Promise.all([api("/credit-logs", { params: { size: 100 } }), api("/logs", { params: { size: 100 } })]);
      v.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">
        <div class="card"><h3>گردش اعتبار</h3><div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>شرح</th><th>تغییر</th><th>مانده</th></tr></thead><tbody>
          ${cl.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td>
            <td data-l="تغییر" style="color:${x.delta >= 0 ? "var(--ok)" : "var(--bad)"}" class="ltr">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده">${bytes(x.balance)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">موردی نیست</td></tr>`}
        </tbody></table></div></div>
        <div class="card"><h3>فعالیت‌ها</h3><div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>عملیات</th><th>هدف</th><th>نتیجه</th></tr></thead><tbody>
          ${lg.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="عملیات">${ACTIONS[x.action] || esc(x.action)}${x.actor !== me.username ? ` <span class="badge b-info">${esc(x.actor)}</span>` : ""}</td>
            <td data-l="هدف" class="ltr small">${esc(x.target)}</td><td data-l="نتیجه">${x.ok ? `<span class="badge b-ok">موفق</span>` : `<span class="badge b-bad">ناموفق</span>`}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">موردی نیست</td></tr>`}
        </tbody></table></div></div></div>`;
    } },
    account: { title: "حساب کاربری", render: async (v) => {
      await refreshMe();
      v.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
        <div class="card"><h3>مشخصات و محدودیت‌ها</h3><div class="kv">
          <div><div class="k">نام کاربری</div><div class="v ltr">${esc(me.username)}</div></div>
          <div><div class="k">اعتبار حجمی</div><div class="v">${bytes(me.credit)}</div></div>
          <div><div class="k">سقف کاربران</div><div class="v">${me.max_users ? fa(me.max_users) : "نامحدود"}</div></div>
          <div><div class="k">حداکثر مدت هر کاربر</div><div class="v">${me.max_days ? fa(me.max_days) + " روز" : "نامحدود"}</div></div>
          <div><div class="k">حداکثر حجم هر کاربر</div><div class="v">${me.max_user_gb ? fa(me.max_user_gb) + " گیگ" : "نامحدود"}</div></div>
          <div><div class="k">برگشت حجم</div><div class="v">${me.allow_refund ? "فعال" : "غیرفعال"}</div></div>
        </div></div>
        <div class="card"><h3>تغییر رمز عبور</h3><form class="form" id="pw">
          <label class="f">رمز فعلی<input type="password" name="old_password" required class="ltr" autocomplete="current-password"></label>
          <label class="f">رمز جدید (حداقل ۸ کاراکتر)<input type="password" name="new_password" required minlength="8" class="ltr" autocomplete="new-password"></label>
          <div><button class="btn primary">ذخیره</button></div></form></div></div>`;
      const f = v.querySelector("#pw");
      f.addEventListener("submit", (e) => { e.preventDefault(); busy(f.querySelector("button"), async () => { await api("/password", { method: "POST", body: formData(f) }); toast("رمز تغییر کرد", "ok"); f.reset(); }).catch(() => {}); });
    } },
  };

  async function loadList() {
    const box = document.getElementById("list"); if (!box) return;
    const r = await api("/clients", { params: { page: listState.page, size: 25, search: listState.search, status: listState.status } });
    box.innerHTML = ClientUI.table(r.items) + XR.pager(r.total, r.page, r.size, "page");
  }
  on("page", (t) => { listState.page = Number(t.dataset.page); loadList(); });
  on("new-client", async () => {
    await refreshMe();
    if (me.max_users && me.users >= me.max_users) return toast("به سقف تعداد کاربران رسیده‌اید", "err");
    ClientUI.createDialog();
  });
  on("logout", async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); showLogin(); });

  async function start() {
    try { await refreshMe(); } catch (e) { return; }
    document.title = me.brand || "پنل نمایندگی";
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: me.name || "نماینده", user: me.username, nav: [
      { id: "dashboard", title: "داشبورد", icon: "▦" }, { id: "users", title: "کاربران", icon: "👥" },
      { id: "history", title: "تاریخچه", icon: "🕘" }, { id: "account", title: "حساب کاربری", icon: "⚙" }] });
    try {
      const ibs = await api("/inbounds");
      ClientUI.setContext({ isAdmin: false, inbounds: ibs, onChange: () => rerender() });
    } catch (e) { toast(e.message, "err"); ClientUI.setContext({ isAdmin: false, inbounds: [], onChange: () => rerender() }); }
    rerender = XR.router(routes, "dashboard");
  }

  api("/me", { noAuthRedirect: true }).then(() => start()).catch(() => showLogin());
})();
