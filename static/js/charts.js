/* Tiny dependency-free SVG charts. Colours come from CSS classes (theme tokens), so the charts follow
   light/dark mode automatically. Every function returns an SVG string; tooltips use data-tip attributes
   and one shared floating element (see bindTips). Works in the browser and under node (pure functions). */
"use strict";
const XRCharts = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const r1 = (n) => Math.round(n * 10) / 10;

  /** nice upper bound for an axis */
  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return step * p;
  }

  /** Bar chart. data: [{label, value, tip}] ; opts: {height, fmt, labelEvery, highlightLast} */
  function bars(data, opts = {}) {
    const W = 600, H = opts.height || 200, padL = 46, padB = 24, padT = 10, padR = 6;
    const fmt = opts.fmt || ((v) => String(v));
    const max = niceMax(Math.max(0, ...data.map((d) => d.value || 0)));
    const n = Math.max(1, data.length);
    const cw = (W - padL - padR) / n;
    const bw = Math.max(2, Math.min(34, cw * 0.62));
    const ih = H - padT - padB;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || "chart")}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 4; i++) {
      const y = padT + ih - (ih * i) / 4;
      s += `<line class="ch-grid" x1="${padL}" x2="${W - padR}" y1="${r1(y)}" y2="${r1(y)}"/>`;
      s += `<text class="ch-axis" x="${padL - 6}" y="${r1(y + 3.5)}" text-anchor="end">${esc(fmt((max * i) / 4, true))}</text>`;
    }
    const every = opts.labelEvery || Math.ceil(n / 8);
    const allZero = data.every((d) => !d.value);
    data.forEach((d, i) => {
      const v = Math.max(0, d.value || 0);
      const h = max ? (ih * v) / max : 0;
      const x = padL + i * cw + (cw - bw) / 2;
      const y = padT + ih - h;
      const cls = opts.highlightLast && i === n - 1 ? "ch-bar alt" : "ch-bar";
      const tip = esc(d.tip || `${d.label}: ${fmt(v)}`);
      s += `<rect class="ch-hit" x="${r1(padL + i * cw)}" y="${padT}" width="${r1(cw)}" height="${ih}" data-tip="${tip}"/>`;
      if (h > 0) s += `<rect class="${cls}" x="${r1(x)}" y="${r1(y)}" width="${r1(bw)}" height="${r1(Math.max(1.5, h))}" rx="${Math.min(4, bw / 3)}" data-tip="${tip}"/>`;
      if (i % every === 0 || i === n - 1) s += `<text class="ch-axis" x="${r1(x + bw / 2)}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`;
    });
    if (allZero) s += `<text class="ch-empty" x="${(W + padL) / 2}" y="${padT + ih / 2}" text-anchor="middle">${esc(opts.empty || "هنوز مصرفی ثبت نشده")}</text>`;
    return s + "</svg>";
  }

  /** Area/line chart. data: [{t, value, label}] ; opts: {height, fmt, axis:false for sparkline} */
  function line(data, opts = {}) {
    const W = 600, H = opts.height || 180;
    const axis = opts.axis !== false;
    const padL = axis ? 54 : 0, padB = axis ? 22 : 0, padT = axis ? 10 : 4, padR = axis ? 6 : 0;
    const fmt = opts.fmt || ((v) => String(v));
    const ih = H - padT - padB, iw = W - padL - padR;
    let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(opts.title || "chart")}">`;
    if (data.length < 2) {
      if (axis) s += `<text class="ch-empty" x="${W / 2}" y="${H / 2}" text-anchor="middle">${esc(opts.empty || "در حال جمع‌آوری داده…")}</text>`;
      return s + "</svg>";
    }
    const max = niceMax(Math.max(0, ...data.map((d) => d.value || 0)));
    const x = (i) => padL + (iw * i) / (data.length - 1);
    const y = (v) => padT + ih - (max ? (ih * Math.max(0, v)) / max : 0);
    if (axis) for (let i = 0; i <= 3; i++) {
      const yy = padT + ih - (ih * i) / 3;
      s += `<line class="ch-grid" x1="${padL}" x2="${W - padR}" y1="${r1(yy)}" y2="${r1(yy)}"/>`;
      s += `<text class="ch-axis" x="${padL - 6}" y="${r1(yy + 3.5)}" text-anchor="end">${esc(fmt((max * i) / 3, true))}</text>`;
    }
    const pts = data.map((d, i) => `${r1(x(i))},${r1(y(d.value))}`);
    s += `<path class="ch-area" d="M${r1(x(0))},${padT + ih} L${pts.join(" L")} L${r1(x(data.length - 1))},${padT + ih} Z"/>`;
    s += `<path class="ch-line" d="M${pts.join(" L")}"/>`;
    if (axis) {
      const every = Math.ceil(data.length / 6);
      data.forEach((d, i) => {
        const tip = esc(`${d.label || ""} ${fmt(d.value)}`.trim());
        const cw = iw / (data.length - 1);
        s += `<rect class="ch-hit" x="${r1(x(i) - cw / 2)}" y="${padT}" width="${r1(cw)}" height="${ih}" data-tip="${tip}"/>`;
        if (d.label && (i % every === 0 || i === data.length - 1)) s += `<text class="ch-axis" x="${r1(x(i))}" y="${H - 5}" text-anchor="middle">${esc(d.label)}</text>`;
      });
      const last = data[data.length - 1];
      s += `<circle class="ch-dot" cx="${r1(x(data.length - 1))}" cy="${r1(y(last.value))}" r="4"/>`;
    }
    return s + "</svg>";
  }

  /** Donut. segs: [{label, value, cls:'c1'..'c6'}] */
  function donut(segs, opts = {}) {
    const size = 160, r = 60, sw = opts.stroke || 20, C = 2 * Math.PI * r;
    const total = segs.reduce((a, b) => a + (b.value || 0), 0);
    let s = `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(opts.title || "donut")}"><g transform="rotate(-90 80 80)">`;
    s += `<circle class="ch-track" cx="80" cy="80" r="${r}" fill="none" stroke-width="${sw}"/>`;
    let off = 0;
    if (total > 0) segs.forEach((g) => {
      if (!g.value) return;
      const len = (C * g.value) / total;
      s += `<circle cx="80" cy="80" r="${r}" fill="none" stroke-width="${sw}" class="seg" style="stroke:var(--chart-${(g.cls || "c1").slice(1)})" stroke-dasharray="${r1(len)} ${r1(C - len)}" stroke-dashoffset="${r1(-off)}" data-tip="${esc(g.tip || `${g.label}: ${g.value}`)}"/>`;
      off += len;
    });
    s += `</g><text class="ch-center" x="80" y="80" text-anchor="middle" font-size="24">${esc(opts.center ?? total)}</text>`;
    s += `<text class="ch-center-sub" x="80" y="100" text-anchor="middle">${esc(opts.sub || "")}</text></svg>`;
    return s;
  }

  /** Progress ring 0..100 */
  function ring(pct, opts = {}) {
    const size = opts.size || 96, sw = opts.stroke || 10, r = (size - sw) / 2, C = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const cls = opts.cls || (p <= 10 ? "bad" : p <= 25 ? "warn" : "");
    const c = size / 2;
    return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${r1(p)}%"><g transform="rotate(-90 ${c} ${c})">` +
      `<circle class="ch-track" cx="${c}" cy="${c}" r="${r1(r)}" fill="none" stroke-width="${sw}"/>` +
      `<circle class="ch-ring ${cls}" cx="${c}" cy="${c}" r="${r1(r)}" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${r1(C)}" stroke-dashoffset="${r1(C * (1 - p / 100))}"/></g>` +
      `<text class="ch-center" x="${c}" y="${c + 5}" text-anchor="middle" font-size="${Math.round(size / 5.2)}">${esc(opts.label ?? Math.round(p) + "%")}</text></svg>`;
  }

  /** One floating tooltip for every [data-tip] inside charts. */
  function bindTips(doc) {
    if (!doc || doc.__xrTips) return;
    doc.__xrTips = true;
    let tip = null;
    const show = (e) => {
      const t = e.target.closest && e.target.closest("[data-tip]");
      if (!t || !t.closest(".chart")) { if (tip) tip.classList.remove("on"); return; }
      if (!tip) { tip = doc.createElement("div"); tip.className = "ch-tip"; doc.body.appendChild(tip); }
      tip.textContent = t.getAttribute("data-tip");
      tip.style.left = e.clientX + "px"; tip.style.top = e.clientY + "px";
      tip.classList.add("on");
    };
    doc.addEventListener("mousemove", show);
    doc.addEventListener("touchstart", (e) => show(e.touches ? Object.assign({}, e, { target: e.target, clientX: e.touches[0].clientX, clientY: e.touches[0].clientY }) : e), { passive: true });
    doc.addEventListener("scroll", () => tip && tip.classList.remove("on"), true);
  }

  return { bars, line, donut, ring, niceMax, bindTips };
})();
if (typeof module !== "undefined") module.exports = XRCharts;
