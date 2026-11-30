"use strict";
(() => {
  const { esc, fa, bytes, datetime, api, toast, busy, on, formData, icon } = XR;
  XR.state.base = "/api/r";
  let me = null;
  let listState = { page: 1, search: "", status: "", sort: "new" };
  let histTab = "credit", repDays = 30;
  let rerender = () => {};

  XR.state.onAuthFail = () => showLogin();

  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم (برگشت)", renew: "تمدید", renew_refund: "برگشت حجم باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت از حذف", admin_add: "شارژ توسط مدیر", admin_sub: "کسر توسط مدیر", admin_initial: "اعتبار اولیه", admin_import: "انتقال کاربر", usage: "کسر مصرف واقعی" };
  const ACTIONS = { "client.create": "ساخت کاربر", "client.traffic": "تغییر حجم", "client.expiry": "تغییر زمان", "client.renew": "تمدید", "client.enable": "فعال‌سازی", "client.disable": "غیرفعال‌سازی", "client.reset": "ریست مصرف", "client.edit": "ویرایش", "client.regenerate": "تغییر لینک", "client.delete": "حذف کاربر", "auth.login": "ورود", "auth.password": "تغییر رمز", "client.transfer": "انتقال کاربر", "client.import": "افزودن کاربر توسط مدیر", "reseller.credit": "تغییر اعتبار", "reseller.lock_clients": "قفل کاربران", "reseller.unlock_clients": "رفع قفل کاربران", "client.hwid_remove": "حذف دستگاه", "client.hwid": "محدودیت دستگاه", "reseller.credit_hold": "توقف کاربران (اتمام اعتبار)", "reseller.credit_release": "ازسرگیری کاربران", "client.settle": "تسویه مصرف" };

  async function refreshMe() { me = await api("/me"); XR.state.features = me.features || {}; ClientUI.setContext({ perms: me }); return me; }

  function showLogin() {
    XR.loginPage({ brand: "پنل نمایندگی", subtitle: "ورود نمایندگان", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true });
      start();
    } });
  }

  const creditTable = (items) => `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>شرح</th><th>تغییر</th><th>مانده</th><th>توسط</th></tr></thead><tbody>
    ${items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td>
      <td data-l="تغییر" class="ltr num ${x.delta >= 0 ? "delta-up" : "delta-down"}">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده" class="num">${bytes(x.balance)}</td><td data-l="توسط" class="small">${esc(x.actor)}</td></tr>`).join("") || `<tr><td colspan="5">${XR.emptyBox("موردی نیست", "wallet")}</td></tr>`}
  </tbody></table></div>`;

  const routes = {
    dashboard: { title: "داشبورد", render: async (v) => {
      const [s] = await Promise.all([api("/stats"), refreshMe()]);
      const d = await api("/dashboard");
      const held = (s.counts.by_status || {}).hold || 0;
      const lowCredit = s.credit && s.credit.granted > 0 && s.credit.balance <= s.credit.granted * 0.1;
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      v.innerHTML = `
        ${me.expire_at ? `<div class="alert info">${icon("calendar")}اعتبار حساب نمایندگی تا ${XR.date(me.expire_at)}</div>` : ""}
        ${held ? `<div class="alert warn">${icon("wallet")}${fa(held)} کاربر به دلیل اتمام اعتبار متوقف شده‌اند؛ با شارژ اعتبار توسط مدیر خودکار فعال می‌شوند.</div>` : lowCredit ? `<div class="alert warn">${icon("alert")}کمتر از ۱۰٪ اعتبار حجمی شما باقی مانده است.</div>` : ""}
        ${Dash.kpis(s)}
        ${Dash.charts(s)}
        <div class="card section"><div class="card-head"><h3>${icon("alert")}کاربران نزدیک به اتمام حجم یا زمان</h3><a class="btn sm ghost" href="#/users?near">همه</a></div>
          ${ClientUI.table(d.near)}</div>`;
      XR.every(async () => { const l = await api("/stats/live"); Dash.applyLive(v, l); }, 10000);
      XR.every(async () => { if (!document.querySelector(".modal-bg")) await rerender(); }, 120000);
    } },
    users: { title: "کاربران", render: async (v) => {
      await refreshMe();
      if (location.hash.includes("?near")) listState.status = "near";
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      ClientUI.listPage(v, { stateObj: listState, load: loadList });
      await loadList();
      XR.every(() => loadList(true), 30000);
    } },
    history: { title: "تاریخچه و گزارش مصرف", render: async (v) => {
      v.innerHTML = `<div class="card"><div class="tabs"><button data-h="credit">${icon("wallet", "sm")}گردش اعتبار</button><button data-h="usage">${icon("chart", "sm")}گزارش مصرف کاربران</button><button data-h="logs">${icon("list", "sm")}فعالیت‌ها</button></div><div id="hist"></div></div>`;
      v.querySelectorAll("[data-h]").forEach((b) => b.addEventListener("click", () => { histTab = b.dataset.h; renderHist(v); }));
      await renderHist(v);
    } },
    account: { title: "حساب کاربری", render: async (v) => {
      await refreshMe();
      const pref = window.XRTheme ? XRTheme.get() : "auto";
      v.innerHTML = `<div class="grid g-2">
        <div class="card"><h3>مشخصات و محدودیت‌ها</h3><div class="kv">
          <div><div class="k">نام کاربری</div><div class="v ltr">${esc(me.username)}</div></div>
          <div><div class="k">اعتبار حجمی</div><div class="v">${bytes(me.credit)}</div></div>
          <div><div class="k">سقف کاربران</div><div class="v">${me.max_users ? fa(me.max_users) : "نامحدود"}</div></div>
          <div><div class="k">حداکثر مدت هر کاربر</div><div class="v">${me.max_days ? fa(me.max_days) + " روز" : "نامحدود"}</div></div>
          <div><div class="k">حداکثر حجم هر کاربر</div><div class="v">${me.max_user_gb ? fa(me.max_user_gb) + " گیگ" : "نامحدود"}</div></div>
          <div><div class="k">برگشت حجم</div><div class="v">${me.allow_refund ? "فعال" : "غیرفعال"}</div></div>
          <div><div class="k">محدودیت دستگاه (HWID)</div><div class="v">${me.features && me.features.hwid ? "پشتیبانی می‌شود" : "پنل پشتیبانی نمی‌کند"}</div></div>
        </div></div>
        <div class="card"><h3>ظاهر</h3><p class="hint">انتخاب شما در همین مرورگر ذخیره می‌شود و بعد از خروج و ورود دوباره هم حفظ می‌شود.</p>
          <div class="seg" id="theme-seg"><button data-t="light">${icon("sun", "sm")} روشن</button><button data-t="dark">${icon("moon", "sm")} تاریک</button><button data-t="auto">خودکار (سیستم)</button></div>
          <h3 style="margin-top:22px">تغییر رمز عبور</h3><form class="form" id="pw">
          <label class="f">رمز فعلی<input type="password" name="old_password" required class="ltr" autocomplete="current-password"></label>
          <label class="f">رمز جدید (حداقل ۸ کاراکتر)<input type="password" name="new_password" required minlength="8" class="ltr" autocomplete="new-password"></label>
          <div><button class="btn primary">ذخیره</button></div></form></div></div>`;
      const seg = v.querySelector("#theme-seg");
      const mark = (p) => seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === p));
      mark(pref);
      seg.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { XRTheme.set(b.dataset.t); mark(b.dataset.t); }));
      const f = v.querySelector("#pw");
      f.addEventListener("submit", (e) => { e.preventDefault(); busy(f.querySelector("button"), async () => { await api("/password", { method: "POST", body: formData(f) }); toast("رمز تغییر کرد", "ok"); f.reset(); }).catch(() => {}); });
    } },
  };

  async function renderHist(v) {
    v.querySelectorAll("[data-h]").forEach((b) => b.classList.toggle("active", b.dataset.h === histTab));
    const box = v.querySelector("#hist");
    box.innerHTML = `<div class="loading"><span class="spin"></span></div>`;
    if (histTab === "credit") {
      const cl = await api("/credit-logs", { params: { size: 200 } });
      box.innerHTML = `<p class="hint">هر تغییر اعتبار با موجودی بعد از آن ثبت می‌شود. «کسر مصرف واقعی» مصرف جدید کاربرانی است که از پنل وارد شده‌اند (هر همگام‌سازی فقط مصرف جدید).</p>${creditTable(cl.items)}`;
    } else if (histTab === "usage") {
      const r = await api("/usage-report", { params: { days: repDays } });
      const total = r.items.reduce((a, x) => a + x.used, 0), billed = r.items.reduce((a, x) => a + x.billed, 0);
      box.innerHTML = `<div class="toolbar"><div class="seg" id="rd">${[1, 7, 30, 90].map((d) => `<button data-d="${d}" class="${d === repDays ? "active" : ""}">${d === 1 ? "امروز" : fa(d) + " روز"}</button>`).join("")}</div>
        <span class="spacer"></span><span class="small muted">مجموع: <b>${bytes(total)}</b> · کسرشده از اعتبار: <b>${bytes(billed)}</b></span><button class="btn sm ghost" id="csv">${icon("download", "sm")}CSV</button></div>
        <div class="chart" style="margin-bottom:14px">${XRCharts.bars(r.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes })), { height: 160, fmt: (x) => bytes(x, true), highlightLast: true })}</div>
        ${r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>کاربر</th><th>مصرف</th><th>کسر از اعتبار</th><th>روزهای فعال</th></tr></thead><tbody>
        ${r.items.map((x) => `<tr><td data-l="کاربر"><b class="ltr">${esc(x.username)}</b>${x.deleted ? ' <span class="badge b-gray">حذف‌شده</span>' : ""}</td><td data-l="مصرف" class="num">${bytes(x.used)}</td><td data-l="کسر از اعتبار" class="num">${x.billed ? bytes(x.billed) : "-"}</td><td data-l="روزهای فعال">${fa(x.days)}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("در این بازه مصرفی ثبت نشده", "chart")}`;
      box.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => { repDays = Number(b.dataset.d); renderHist(v); }));
      box.querySelector("#csv").addEventListener("click", () => XR.downloadCSV(`usage-${r.from}-${r.to}.csv`, [["username", "email", "used_bytes", "billed_bytes", "days", "deleted"], ...r.items.map((x) => [x.username, x.email, x.used, x.billed, x.days, x.deleted ? 1 : 0])]));
    } else {
      const lg = await api("/logs", { params: { size: 100 } });
      box.innerHTML = `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>عملیات</th><th>هدف</th><th>نتیجه</th></tr></thead><tbody>
        ${lg.items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="عملیات">${ACTIONS[x.action] || esc(x.action)}${x.actor !== me.username ? ` <span class="badge b-info">${esc(x.actor)}</span>` : ""}</td>
          <td data-l="هدف" class="ltr small">${esc(x.target)}</td><td data-l="نتیجه">${x.ok ? `<span class="badge b-ok">موفق</span>` : `<span class="badge b-bad">ناموفق</span>`}</td></tr>`).join("") || `<tr><td colspan="4">${XR.emptyBox("موردی نیست", "list")}</td></tr>`}
      </tbody></table></div>`;
    }
  }

  async function loadList(silent = false) {
    const box = document.getElementById("list"); if (!box) return;
    if (silent && document.querySelector(".modal-bg")) return;
    const r = await api("/clients", { params: { page: listState.page, size: 25, search: listState.search, status: listState.status, sort: listState.sort } });
    box.innerHTML = ClientUI.table(r.items) + XR.pager(r.total, r.page, r.size, "page");
    const meta = document.getElementById("list-meta"); if (meta) meta.innerHTML = `${fa(r.total)} کاربر · اعتبار: <b>${bytes(me.credit)}</b>`;
  }
  on("page", (t) => { listState.page = Number(t.dataset.page); loadList(); });
  on("new-client", async () => {
    await refreshMe();
    if (me.max_users && me.users >= me.max_users) return toast("به سقف تعداد کاربران رسیده‌اید", "err");
    ClientUI.createDialog();
  });
  on("logout", async () => { XR.stopTimers(); await api("/auth/logout", { method: "POST" }).catch(() => {}); showLogin(); });

  async function start() {
    try { await refreshMe(); } catch (e) { return; }
    XR.state.brand = me.brand || "پنل نمایندگی";
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: me.name || "نماینده", user: me.username, nav: [
      { id: "dashboard", title: "داشبورد", icon: "dash" }, { id: "users", title: "کاربران", icon: "users" },
      { id: "history", title: "تاریخچه و گزارش", icon: "clock" }, { id: "account", title: "حساب کاربری", icon: "cog" }] });
    try {
      const ibs = await api("/inbounds");
      ClientUI.setContext({ isAdmin: false, inbounds: ibs, onChange: () => rerender() });
    } catch (e) { toast(e.message, "err"); ClientUI.setContext({ isAdmin: false, inbounds: [], onChange: () => rerender() }); }
    rerender = XR.router(routes, "dashboard");
  }

  api("/me", { noAuthRedirect: true }).then(() => start()).catch(() => showLogin());
})();
