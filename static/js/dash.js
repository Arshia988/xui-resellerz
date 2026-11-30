/* Dash: dashboard widgets shared by the admin and reseller panels (window.Dash).
   Every widget is rendered from the /stats response; the live widgets are patched in place from /stats/live. */
"use strict";
(function (root) {
  const XR = root.XR, XRCharts = root.XRCharts;
  if (!XR || !XRCharts) throw new Error("dash.js requires core.js and charts.js to be loaded first");
  const { esc, fa, bytes, speed, dayLabel, hourLabel, statCard, icon, ago, datetime } = XR;
  const axis = (v) => bytes(v, true);

  const ACTIONS = {
    "client.create": "ساخت کاربر", "client.traffic": "تغییر حجم", "client.expiry": "تغییر زمان", "client.renew": "تمدید کامل",
    "client.enable": "فعال‌سازی کاربر", "client.disable": "غیرفعال‌سازی کاربر", "client.reset": "ریست مصرف", "client.edit": "ویرایش کاربر",
    "client.regenerate": "تغییر لینک‌ها", "client.delete": "حذف کاربر", "client.transfer": "انتقال کاربر", "client.import": "وارد کردن کاربر از پنل",
    "client.inbounds": "تغییر اینباند", "client.hwid": "محدودیت دستگاه", "client.hwid_remove": "حذف دستگاه", "client.settle": "تسویه مصرف",
    "client.billing": "تغییر روش کسر اعتبار", "auth.login": "ورود به پنل", "auth.password": "تغییر رمز", "admin.login_failed": "ورود ناموفق مدیر",
    "reseller.create": "ساخت نماینده", "reseller.update": "ویرایش نماینده", "reseller.credit": "تغییر اعتبار نماینده", "reseller.active": "فعال‌سازی نماینده",
    "reseller.suspended": "مسدودسازی نماینده", "reseller.password": "تغییر رمز نماینده", "reseller.delete": "حذف نماینده",
    "reseller.lock_clients": "قفل کاربران نماینده", "reseller.unlock_clients": "رفع قفل کاربران", "reseller.credit_hold": "توقف کاربران (اتمام اعتبار)",
    "reseller.credit_release": "ازسرگیری کاربران",
  };
  const actIcon = (a) => a.startsWith("auth") || a.endsWith("login_failed") ? "key" : a.includes("credit") ? "wallet" : a.includes("delete") ? "trash"
    : a.includes("hwid") ? "phone" : a.includes("import") ? "download" : a.includes("create") ? "plus" : a.includes("renew") || a.includes("expiry") ? "renew"
    : a.includes("traffic") || a.includes("reset") ? "gauge" : a.startsWith("reseller") ? "store" : "edit";
  const actTone = (x) => !x.ok ? "bad" : /delete|suspended|hold|lock_clients|failed/.test(x.action) ? "warn" : /create|import|credit_release|active|renew/.test(x.action) ? "ok" : "info";

  const liveSeries = (live) => ((live && live.series) || []).map((p) => ({ value: p.bps, label: hourLabel(p.t) }));

  function creditCard(cr, { title = "اعتبار نمایندگی", sub = "" } = {}) {
    const pct = cr.granted > 0 ? Math.max(0, Math.min(100, (cr.balance / cr.granted) * 100)) : (cr.balance > 0 ? 100 : 0);
    return `<div class="card kpi kpi-credit"><div class="kpi-top"><span class="kpi-label">${title}</span><span class="kpi-ico">${icon("wallet")}</span></div>
      <div class="credit-body"><div class="chart ring-wrap" data-k="ring">${XRCharts.ring(pct, { size: 64, stroke: 7 })}</div>
      <div class="credit-meta"><div class="kpi-value num" data-k="credit">${bytes(cr.balance)}</div><div class="kpi-sub">باقی‌مانده از <b>${bytes(cr.granted)}</b> کل اعتبار</div></div></div>
      <div class="kpi-foot"><span>مصرف‌شده: <b class="num">${bytes(cr.spent)}</b></span>${cr.usage_charged ? `<span>کسر مصرف واقعی: <b class="num">${bytes(cr.usage_charged)}</b></span>` : ""}${sub}</div></div>`;
  }

  /** opts.credit: show the credit card (falls back to "total consumption"); opts.creditTitle */
  function kpis(s, { credit = true, creditTitle = "اعتبار نمایندگی" } = {}) {
    const u = s.usage, lv = s.live || { bps: 0, series: [] }, cr = s.credit;
    const interval = Math.round((lv.interval_ms || s.sync_interval * 1000) / 1000);
    return `<div class="grid kpis">
      ${statCard(`مصرف لحظه‌ای ${lv.fresh ? '<span class="live-dot" title="زنده"></span>' : ""}`, `<span data-k="speed">${speed(lv.bps)}</span>`,
        `میانگین ${fa(interval)} ثانیه اخیر`, "primary", "activity", `<div class="spark chart" data-k="spark">${XRCharts.line(liveSeries(lv), { axis: false, height: 40 })}</div>`)}
      ${statCard("مصرف امروز", `<span data-k="today">${bytes(u.today)}</span>`, `از ساعت ۰۰:۰۰ · ${esc(u.timezone)}`, "info", "today")}
      ${statCard("مصرف این ماه", `<span data-k="month">${bytes(u.month)}</span>`, `از ${XR.date(new Date(u.month_start + "T12:00:00").getTime())} · ${u.calendar === "jalali" ? "شمسی" : "میلادی"}`, "violet", "calendar")}
      ${credit && cr ? creditCard(cr, { title: creditTitle }) : statCard("مجموع مصرف کاربران", `<span data-k="current">${bytes(u.current_total)}</span>`, "طبق شمارنده‌های فعلی پنل", "teal", "chart")}
    </div>`;
  }

  /** online / offline / total users summary (one card, several metrics) */
  function users(s, { extra = "" } = {}) {
    const k = s.counts;
    const unknown = !k.online_known;
    const on = unknown ? 0 : k.online, off = unknown ? 0 : k.offline;
    const total = Math.max(1, k.total);
    const pOn = unknown ? 0 : (on / total) * 100, pOff = unknown ? 0 : (off / total) * 100;
    const cell = (label, val, tone, ico, key = "", hint = "") => `<div class="um ${tone ? "t-" + tone : ""}"><span class="um-ico">${icon(ico, "sm")}</span><div><div class="um-v num" ${key ? `data-k="${key}"` : ""}>${val}</div><div class="um-l">${label}${hint ? ` <span class="muted">${hint}</span>` : ""}</div></div></div>`;
    return `<div class="card users-card section">
      <div class="card-head"><h3>${icon("users")}کاربران</h3><span class="sub" data-k="onsub">${unknown ? "وضعیت اتصال از پنل دریافت نشده" : "وضعیت اتصال طبق پنل ثنایی"}</span></div>
      <div class="um-grid">
        ${cell("کل کاربران", fa(k.total), "", "users", "total")}
        ${cell("آنلاین", unknown ? "—" : fa(on), "ok", "wifi", "online")}
        ${cell("آفلاین", unknown ? "—" : fa(off), "muted", "wifioff", "offline")}
        ${cell("فعال", fa(k.active), "info", "check", "", k.near ? `(${fa(k.near)} رو به اتمام)` : "")}
        ${cell("غیرفعال", fa(k.inactive), "bad", "userx")}
        ${cell("کسر مصرف واقعی", fa(k.usage_billed), "violet", "gauge")}
      </div>
      <div class="presence-bar" data-k="pbar" title="آنلاین / آفلاین"><i class="on" style="width:${pOn.toFixed(1)}%"></i><i class="off" style="width:${pOff.toFixed(1)}%"></i></div>
      ${extra}
    </div>`;
  }

  function statusDonut(s) {
    const st = s.counts.by_status || {};
    const segs = [
      { label: "فعال", value: st.active || 0, cls: "c2" }, { label: "منقضی / اتمام حجم", value: (st.expired || 0) + (st.depleted || 0), cls: "c4" },
      { label: "غیرفعال", value: st.disabled || 0, cls: "c6" }, { label: "در انتظار اتصال", value: st.onhold || 0, cls: "c1" },
      { label: "قفل / توقف اعتبار", value: (st.locked || 0) + (st.hold || 0), cls: "c3" }, { label: "حذف‌شده از پنل", value: st.missing || 0, cls: "c5" },
    ];
    segs.forEach((g) => { g.tip = `${g.label}: ${fa(g.value)}`; });
    const legend = segs.filter((g) => g.value).map((g) => `<li><i class="${g.cls}"></i><span>${g.label}</span><b class="num">${fa(g.value)}</b></li>`).join("") || `<li class="muted">کاربری وجود ندارد</li>`;
    return `<div class="card"><div class="card-head"><h3>${icon("users")}وضعیت حساب‌ها</h3></div>
      <div class="donut-wrap"><div class="chart donut">${XRCharts.donut(segs, { center: fa(s.counts.total), sub: "کاربر" })}</div><ul class="legend">${legend}</ul></div></div>`;
  }

  function usageChart(s) {
    const daily = (s.daily || []).map((d) => ({ label: dayLabel(d.day), value: d.bytes, tip: `${dayLabel(d.day)}: ${bytes(d.bytes)}${d.billed ? ` · کسر از اعتبار: ${bytes(d.billed)}` : ""}` }));
    const hourly = (s.hourly || []).map((h) => ({ label: hourLabel(h.t), value: h.bytes, tip: `${hourLabel(h.t)}: ${bytes(h.bytes)}` }));
    const sum = (a) => a.reduce((x, y) => x + (y.value || 0), 0);
    const id = "uc" + Math.random().toString(36).slice(2, 8);
    const html = `<div class="card" id="${id}"><div class="card-head"><h3>${icon("chart")}مصرف کاربران</h3>
      <div class="seg sm" role="tablist"><button data-uc="d" class="active" role="tab">۳۰ روز</button><button data-uc="h" role="tab">۲۴ ساعت</button></div></div>
      <div class="chart-meta"><span>مجموع بازه: <b class="num" data-ucs>${bytes(sum(daily))}</b></span><span class="muted">جمع مصرف واقعی (Delta)؛ ریست شمارنده‌ها آن را خراب نمی‌کند</span></div>
      <div class="chart" data-ucc>${XRCharts.bars(daily, { height: 220, fmt: axis, labelEvery: 5, highlightLast: true, title: "مصرف روزانه" })}</div></div>`;
    const bind = (rootEl) => {
      const card = rootEl.querySelector("#" + id); if (!card) return;
      card.querySelectorAll("[data-uc]").forEach((b) => b.addEventListener("click", () => {
        card.querySelectorAll("[data-uc]").forEach((x) => x.classList.toggle("active", x === b));
        const d = b.dataset.uc === "d";
        card.querySelector("[data-ucc]").innerHTML = d ? XRCharts.bars(daily, { height: 220, fmt: axis, labelEvery: 5, highlightLast: true, title: "مصرف روزانه" })
          : XRCharts.bars(hourly, { height: 220, fmt: axis, labelEvery: 4, highlightLast: true, title: "مصرف ساعتی" });
        card.querySelector("[data-ucs]").textContent = bytes(sum(d ? daily : hourly));
      }));
    };
    return { html, bind };
  }

  function liveChart(s) {
    return `<div class="card"><div class="card-head"><h3>${icon("activity")}سرعت مصرف (زنده)</h3><span class="sub" data-k="livesub">${s.live && s.live.fresh ? "به‌روزرسانی خودکار" : "در انتظار همگام‌سازی…"}</span></div>
      <div class="chart" data-k="livechart">${XRCharts.line(liveSeries(s.live), { height: 190, fmt: (v) => bytes(v, true) + "/s", title: "سرعت" })}</div></div>`;
  }

  /** recent activity feed. items: /logs items ; opts.showActor */
  function activityList(items, { showActor = true, limit = 8 } = {}) {
    const list = (items || []).filter((x) => x.action !== "auth.login").slice(0, limit);
    if (!list.length) return XR.emptyBox("هنوز فعالیتی ثبت نشده", "list");
    return `<ul class="feed">${list.map((x) => `<li class="t-${actTone(x)}"><span class="feed-ico">${icon(actIcon(x.action), "sm")}</span>
      <div class="feed-b"><div><b>${esc(ACTIONS[x.action] || x.action)}</b>${x.target ? ` <span class="ltr muted">${esc(x.target)}</span>` : ""}${x.ok ? "" : ` <span class="badge b-bad">ناموفق</span>`}</div>
      <div class="feed-m">${showActor && x.actor ? `<span class="ltr">${esc(x.actor)}</span> · ` : ""}<span title="${esc(datetime(x.created_at))}">${esc(ago(x.created_at))}</span></div></div></li>`).join("")}</ul>`;
  }
  function activityCard(items, { href = "", showActor = true } = {}) {
    return `<div class="card"><div class="card-head"><h3>${icon("clock")}فعالیت‌های اخیر</h3>${href ? `<a class="btn sm ghost" href="${href}">همه فعالیت‌ها</a>` : ""}</div><div data-k="feed">${activityList(items, { showActor })}</div></div>`;
  }

  /** full dashboard body (KPIs + users + charts + activity). Returns {html, bind} */
  function body(s, { credit = true, creditTitle, logs = [], logsHref = "", showActor = true, usersExtra = "" } = {}) {
    const uc = usageChart(s);
    const html = `${kpis(s, { credit, creditTitle })}
      ${users(s, { extra: usersExtra })}
      <div class="grid g-21 section">${uc.html}${statusDonut(s)}</div>
      <div class="grid g-2 section">${liveChart(s)}${activityCard(logs, { href: logsHref, showActor })}</div>`;
    return { html, bind: (el) => uc.bind(el) };
  }

  /** update live widgets in place (no full re-render, no flicker) */
  function applyLive(el, l) {
    const set = (k, html) => { const n = el.querySelector(`[data-k="${k}"]`); if (n) n.innerHTML = html; };
    set("speed", speed(l.live.bps));
    set("today", bytes(l.today));
    set("month", bytes(l.month));
    if (l.current_total !== undefined) set("current", bytes(l.current_total));
    if (l.online_known) {
      set("online", fa(l.online));
      if (l.offline !== undefined) set("offline", fa(l.offline));
      if (l.total !== undefined) {
        set("total", fa(l.total));
        const bar = el.querySelector('[data-k="pbar"]');
        if (bar && l.offline !== undefined) { const t = Math.max(1, l.total); bar.innerHTML = `<i class="on" style="width:${((l.online / t) * 100).toFixed(1)}%"></i><i class="off" style="width:${((l.offline / t) * 100).toFixed(1)}%"></i>`; }
      }
      set("onsub", "وضعیت اتصال طبق پنل ثنایی");
    }
    if (l.credit !== undefined && l.credit !== null) set("credit", bytes(l.credit));
    set("spark", XRCharts.line(liveSeries(l.live), { axis: false, height: 40 }));
    set("livechart", XRCharts.line(liveSeries(l.live), { height: 190, fmt: (v) => bytes(v, true) + "/s", title: "سرعت" }));
    set("livesub", l.live.fresh ? "به‌روزرسانی خودکار · " + esc(ago(l.live.ts)) : "در انتظار همگام‌سازی…");
  }

  const Dash = { kpis, users, statusDonut, usageChart, liveChart, activityList, activityCard, body, applyLive, creditCard, ACTIONS };
  root.Dash = Dash;
  if (typeof module !== "undefined" && module.exports) module.exports = Dash;
})(typeof window !== "undefined" ? window : globalThis);
