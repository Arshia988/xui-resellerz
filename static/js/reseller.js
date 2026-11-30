/* Reseller panel. */
"use strict";
(() => {
  const { esc, fa, bytes, datetime, api, toast, busy, on, formData, icon } = XR;
  XR.state.base = "/api/r";
  let me = null;
  let listState = { page: 1, size: 25, search: "", status: "", presence: "", billing: "", sort: "new", dir: "" };
  let histTab = "credit", repDays = 30;
  let rerender = () => {};
  XR.state.onAuthFail = () => showLogin();
  const ACTIONS = Dash.ACTIONS;
  const REASONS = { create: "ساخت کاربر", traffic_add: "افزایش حجم", traffic_reduce: "کاهش حجم (برگشت)", renew: "تمدید", renew_refund: "برگشت حجم باقی‌مانده", reset_traffic: "ریست مصرف", delete_refund: "برگشت از حذف", admin_add: "شارژ توسط مدیر", admin_sub: "کسر توسط مدیر", admin_initial: "اعتبار اولیه", admin_import: "انتقال کاربر", usage: "کسر مصرف واقعی" };

  async function refreshMe() { me = await api("/me"); XR.state.features = me.features || {}; ClientUI.setContext({ perms: me }); return me; }
  function showLogin() {
    XR.loginPage({ brand: "پنل نمایندگی", subtitle: "ورود نمایندگان", onSubmit: async (d) => {
      await api("/auth/login", { method: "POST", body: d, noAuthRedirect: true });
      await start();
    } });
  }
  const creditTable = (items) => `<div class="table-wrap"><table class="t responsive"><thead><tr><th>زمان</th><th>شرح</th><th>تغییر</th><th>مانده</th><th>توسط</th></tr></thead><tbody>
    ${items.map((x) => `<tr><td data-l="زمان" class="small">${datetime(x.created_at)}</td><td data-l="شرح">${REASONS[x.reason] || esc(x.reason)} <span class="small muted ltr">${esc(x.client)}</span></td>
      <td data-l="تغییر" class="ltr num ${x.delta >= 0 ? "delta-up" : "delta-down"}">${x.delta >= 0 ? "+" : ""}${bytes(x.delta)}</td><td data-l="مانده" class="num">${bytes(x.balance)}</td><td data-l="توسط" class="small">${esc(x.actor)}</td></tr>`).join("") || `<tr><td colspan="5">${XR.emptyBox("موردی نیست", "wallet")}</td></tr>`}
  </tbody></table></div>`;

  const routes = {
    dashboard: { title: "داشبورد", sub: "مصرف، اعتبار و وضعیت کاربران شما", render: async (v) => {
      const [s, d, lg] = await Promise.all([api("/stats"), api("/dashboard"), api("/logs", { params: { size: 20 } }).catch(() => ({ items: [] })), refreshMe()]);
      const held = (s.counts.by_status || {}).hold || 0;
      const lowCredit = s.credit && s.credit.granted > 0 && s.credit.balance <= s.credit.granted * 0.1;
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      const quota = me.max_users ? `<div class="meta-strip"><span>${icon("users", "sm")}سهمیه کاربران: <b>${fa(me.users)} / ${fa(me.max_users)}</b></span>${XR.meter(me.users, me.max_users)}</div>` : "";
      const body = Dash.body(s, { credit: true, logs: lg.items, logsHref: "#/history?tab=logs", showActor: false, usersExtra: quota });
      v.innerHTML = `
        ${me.expire_at ? `<div class="alert info">${icon("calendar")}<div>اعتبار زمانی حساب نمایندگی تا <b>${XR.date(me.expire_at)}</b></div></div>` : ""}
        ${held ? `<div class="alert warn">${icon("wallet")}<div>${fa(held)} کاربر به دلیل اتمام اعتبار متوقف شده‌اند؛ با شارژ اعتبار توسط مدیر خودکار فعال می‌شوند.</div></div>` : lowCredit ? `<div class="alert warn">${icon("alert")}<div>کمتر از ۱۰٪ اعتبار حجمی شما باقی مانده است.</div></div>` : ""}
        ${body.html}
        <div class="card section"><div class="card-head"><h3>${icon("alert")}کاربران نزدیک به اتمام حجم یا زمان</h3><a class="btn sm ghost" href="#/users?status=near">مشاهده همه</a></div>
          ${ClientUI.table(d.near, { compact: true })}</div>`;
      body.bind(v);
      XR.every(async () => { const l = await api("/stats/live"); Dash.applyLive(v, l); }, 10000);
      XR.every(async () => { if (!XR.state.modals.length) await rerender(); }, 120000);
    } },
    users: { title: "کاربران", sub: "ساخت، تمدید و مدیریت کاربران", render: async (v, params) => {
      await refreshMe();
      if (params.status !== undefined) listState.status = params.status;
      document.getElementById("top-actions").innerHTML = `<button class="btn primary" data-act="new-client">${icon("plus", "sm")}<span class="lbl">کاربر جدید</span></button>`;
      ClientUI.listPage(v, { stateObj: listState, load: loadList });
      await loadList();
      XR.every(() => loadList(true), 30000);
    } },
    history: { title: "تاریخچه و گزارش", sub: "گردش اعتبار، مصرف کاربران و فعالیت‌ها", render: async (v, params) => {
      if (params.tab) histTab = params.tab;
      v.innerHTML = `<div class="card"><div class="tabs" role="tablist"><button data-h="credit" role="tab">${icon("wallet", "sm")}گردش اعتبار</button><button data-h="usage" role="tab">${icon("chart", "sm")}گزارش مصرف کاربران</button><button data-h="logs" role="tab">${icon("list", "sm")}فعالیت‌ها</button></div><div id="hist"></div></div>`;
      v.querySelectorAll("[data-h]").forEach((b) => b.addEventListener("click", () => { histTab = b.dataset.h; renderHist(v).catch((e) => { v.querySelector("#hist").innerHTML = XR.errorBox(e.message); }); }));
      await renderHist(v);
    } },
    account: { title: "حساب کاربری", sub: "مشخصات، محدودیت‌ها، ظاهر و رمز عبور", render: async (v) => {
      await refreshMe();
      v.innerHTML = `<div class="grid g-2">
        <div class="card"><div class="card-head"><h3>${icon("shield")}مشخصات و محدودیت‌ها</h3></div><div class="kv">
          <div><span class="k">نام کاربری</span><span class="v ltr">${esc(me.username)}</span></div>
          <div><span class="k">اعتبار حجمی</span><span class="v">${bytes(me.credit)}</span></div>
          <div><span class="k">کاربران</span><span class="v">${fa(me.users)}${me.max_users ? " / " + fa(me.max_users) : " (بدون سقف)"}</span></div>
          <div><span class="k">حداکثر مدت هر کاربر</span><span class="v">${me.max_days ? fa(me.max_days) + " روز" : "نامحدود"}</span></div>
          <div><span class="k">حداکثر حجم هر کاربر</span><span class="v">${me.max_user_gb ? fa(me.max_user_gb) + " گیگ" : "نامحدود"}</span></div>
          <div><span class="k">برگشت حجم</span><span class="v">${me.allow_refund ? "فعال" : "غیرفعال"}</span></div>
          <div><span class="k">حذف کاربر</span><span class="v">${me.can_delete ? "مجاز" : "غیرمجاز"}</span></div>
          <div><span class="k">ریست مصرف</span><span class="v">${me.can_reset_traffic ? "مجاز" : "غیرمجاز"}</span></div>
          <div><span class="k">محدودیت دستگاه (HWID)</span><span class="v">${me.features && me.features.hwid ? "پشتیبانی می‌شود" : "پنل پشتیبانی نمی‌کند"}</span></div>
        </div></div>
        <div class="card"><div class="card-head"><h3>${icon("sun")}ظاهر</h3></div><p class="hint">انتخاب در همین مرورگر ذخیره می‌شود و پس از خروج و ورود دوباره حفظ می‌شود.</p><div id="theme-pick"></div>
          <div class="card-head section"><h3>${icon("key")}تغییر رمز عبور</h3></div><form class="form" id="pw" novalidate>
          <label class="f"><span>رمز فعلی</span><input type="password" name="old_password" required class="ltr" autocomplete="current-password"></label>
          <label class="f"><span>رمز جدید (حداقل ۸ کاراکتر)</span><input type="password" name="new_password" required minlength="8" class="ltr" autocomplete="new-password"></label>
          <div><button class="btn primary" type="submit">ذخیره رمز</button></div></form></div></div>`;
      XR.themePicker(v.querySelector("#theme-pick"));
      const f = v.querySelector("#pw");
      f.addEventListener("submit", (e) => { e.preventDefault(); busy(f.querySelector("button"), async () => { if (!f.reportValidity()) throw new Error("رمز جدید باید حداقل ۸ کاراکتر باشد"); await api("/password", { method: "POST", body: formData(f) }); toast("رمز تغییر کرد", "ok"); f.reset(); }).catch(() => {}); });
    } },
  };

  async function renderHist(v) {
    v.querySelectorAll("[data-h]").forEach((b) => { b.classList.toggle("active", b.dataset.h === histTab); b.setAttribute("aria-selected", String(b.dataset.h === histTab)); });
    const box = v.querySelector("#hist");
    box.innerHTML = XR.loadingBox();
    if (histTab === "credit") {
      const cl = await api("/credit-logs", { params: { size: 200 } });
      box.innerHTML = `<p class="hint">هر تغییر اعتبار با موجودی بعد از آن ثبت می‌شود. «کسر مصرف واقعی» مصرف جدید کاربرانی است که از پنل وارد شده‌اند.</p>${creditTable(cl.items)}`;
    } else if (histTab === "usage") {
      const r = await api("/usage-report", { params: { days: repDays } });
      const total = r.items.reduce((a, x) => a + x.used, 0), billed = r.items.reduce((a, x) => a + x.billed, 0);
      box.innerHTML = `<div class="toolbar"><div class="seg" id="rd">${[1, 7, 30, 90].map((d) => `<button data-d="${d}" class="${d === repDays ? "active" : ""}">${d === 1 ? "امروز" : fa(d) + " روز"}</button>`).join("")}</div>
        <span class="spacer"></span><button class="btn sm ghost" id="csv">${icon("download", "sm")}خروجی CSV</button></div>
        <div class="meta-strip"><span>مجموع مصرف: <b>${bytes(total)}</b></span><span>کسرشده از اعتبار: <b>${bytes(billed)}</b></span></div>
        <div class="chart section">${XRCharts.bars(r.daily.map((d) => ({ label: XR.dayLabel(d.day), value: d.bytes })), { height: 170, fmt: (x) => bytes(x, true), highlightLast: true })}</div>
        <div class="section">${r.items.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>کاربر</th><th>مصرف</th><th>کسر از اعتبار</th><th>روزهای فعال</th></tr></thead><tbody>
        ${r.items.map((x) => `<tr><td data-l="کاربر"><b class="ltr">${esc(x.username)}</b>${x.deleted ? ' <span class="badge b-gray">حذف‌شده</span>' : ""}</td><td data-l="مصرف" class="num">${bytes(x.used)}</td><td data-l="کسر از اعتبار" class="num">${x.billed ? bytes(x.billed) : "-"}</td><td data-l="روزهای فعال" class="num">${fa(x.days)}</td></tr>`).join("")}</tbody></table></div>` : XR.emptyBox("در این بازه مصرفی ثبت نشده", "chart")}</div>`;
      box.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => { repDays = Number(b.dataset.d); renderHist(v).catch((e) => toast(e.message, "err")); }));
      box.querySelector("#csv").addEventListener("click", () => XR.downloadCSV(`usage-${r.from}-${r.to}.csv`, [["username", "email", "used_bytes", "billed_bytes", "days", "deleted"], ...r.items.map((x) => [x.username, x.email, x.used, x.billed, x.days, x.deleted ? 1 : 0])]));
    } else {
      const lg = await api("/logs", { params: { size: 100 } });
      box.innerHTML = lg.items.length ? Dash.activityList(lg.items, { showActor: true, limit: 100 }) : XR.emptyBox("موردی نیست", "list");
    }
  }

  async function loadList(silent = false) {
    const box = document.getElementById("list"); if (!box) return;
    if (silent && XR.state.modals.length) return;
    const r = await api("/clients", { params: ClientUI.listParams(listState) });
    if (r.page > 1 && !r.items.length) { listState.page = 1; return loadList(silent); }
    box.innerHTML = ClientUI.table(r.items, { sort: ClientUI.sortState(listState) }) + XR.pager(r.total, r.page, r.size, "page");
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
    await refreshMe();
    XR.state.brand = me.brand || "پنل نمایندگی";
    XR.shell({ brand: me.brand || "پنل نمایندگی", subtitle: me.name || "پنل نماینده", user: me.username, role: "نماینده", nav: [
      { id: "dashboard", title: "داشبورد", icon: "dash" }, { id: "users", title: "کاربران", icon: "users" },
      { id: "history", title: "تاریخچه و گزارش", icon: "clock" }, { id: "account", title: "حساب کاربری", icon: "cog" }] });
    try {
      const ibs = await api("/inbounds");
      ClientUI.setContext({ isAdmin: false, inbounds: ibs, onChange: () => rerender() });
    } catch (e) { toast(e.message, "err"); ClientUI.setContext({ isAdmin: false, inbounds: [], onChange: () => rerender() }); }
    rerender = XR.router(routes, "dashboard");
  }
  api("/me", { noAuthRedirect: true }).then(() => start().catch((e) => toast(e.message, "err")), () => showLogin());
})();
