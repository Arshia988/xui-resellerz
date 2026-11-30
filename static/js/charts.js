/* XRCharts - tiny dependency-free SVG charts.
   Colours come from CSS classes bound to theme tokens, so every chart follows light / dark mode live
   (no re-render needed when the theme changes). All functions are pure and return an SVG string.

   IMPORTANT: the module is published explicitly on the global object (window.XRCharts).
   A top-level `const XRCharts = ...` in a classic script is NOT a property of `window`, which is what
   broke the dashboard before ("Cannot read properties of undefined (reading 'ring')"). */
"use strict";
(function (root) {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const r1 = (n) => Math.round(n * 10) / 10;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

  /** nice upper bound for an axis */
  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return step * p;
  }

  /** Bar chart. data: [{label, value, tip}] ; opts: {height, fmt, labelEvery, highlightLast, title, empty} */
  function bars(data, opts = {}) {
    data = Array.isArray(data) ? data : [];
    const W = 640, H = opts.height || 200, padL = 48, padB = 24, padT = 12, padR = 4;
    const fmt = opts.fmt || ((v) => String(v));
    const max = niceMax(Math.max(0, ...data.map((d) => num(d.value))));
    const n = Math.max(1, data.length);
    const cw = (W - padL - padR) / n;
    const bw = Math.max(2, Math.min(26, cw * 0.6));
    const ih = H - padT - padB;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || "نمودار")}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 4; i++) {
      const y = padT + ih - (ih * i) / 4;
      s += `<line class="ch-grid${i === 0 ? " base" : ""}" x1="${padL}" x2="${W - padR}" y1="${r1(y)}" y2="${r1(y)}"/>`;
      s += `<text class="ch-axis" x="${padL - 8}" y="${r1(y + 3.5)}" text-anchor="end">${esc(fmt((max * i) / 4, true))}</text>`;
    }
    const every = opts.labelEvery || Math.ceil(n / 8);
    const allZero = data.every((d) => !num(d.value));
    data.forEach((d, i) => {
      const v = Math.max(0, num(d.value));
      const h = max ? (ih * v) / max : 0;
      const x = padL + i * cw + (cw - bw) / 2;
      const y = padT + ih - h;
      const cls = opts.highlightLast && i === n - 1 ? "ch-bar alt" : "ch-bar";
      const tip = esc(d.tip || `${d.label}: ${fmt(v)}`);
      s += `<rect class="ch-hit" x="${r1(padL + i * cw)}" y="${padT}" width="${r1(cw)}" height="${ih}" data-tip="${tip}"/>`;
      if (h > 0) s += `<rect class="${cls}" x="${r1(x)}" y="${r1(y)}" width="${r1(bw)}" height="${r1(Math.max(1.5, h))}" rx="${r1(Math.min(3, bw / 3))}" data-tip="${tip}"/>`;
      if (i % every === 0 || i === n - 1) s += `<text class="ch-axis" x="${r1(x + bw / 2)}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`;
    });
    if (allZero) s += `<text class="ch-empty" x="${(W + padL) / 2}" y="${padT + ih / 2}" text-anchor="middle">${esc(opts.empty || "هنوز مصرفی ثبت نشده")}</text>`;
    return s + "</svg>";
  }

  /** Area/line chart. data: [{value, label}] ; opts: {height, fmt, axis:false for sparkline, title, empty} */
  function line(data, opts = {}) {
    data = Array.isArray(data) ? data : [];
    const W = 640, H = opts.height || 180;
    const axis = opts.axis !== false;
    const padL = axis ? 56 : 0, padB = axis ? 22 : 0, padT = axis ? 12 : 3, padR = axis ? 4 : 0;
    const fmt = opts.fmt || ((v) => String(v));
    const ih = H - padT - padB, iw = W - padL - padR;
    let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(opts.title || "نمودار")}">`;
    if (data.length < 2) {
      if (axis) s += `<line class="ch-grid base" x1="${padL}" x2="${W - padR}" y1="${padT + ih}" y2="${padT + ih}"/><text class="ch-empty" x="${W / 2}" y="${H / 2}" text-anchor="middle">${esc(opts.empty || "در حال جمع‌آوری داده…")}</text>`;
      return s + "</svg>";
    }
    const max = niceMax(Math.max(0, ...data.map((d) => num(d.value))));
    const x = (i) => padL + (iw * i) / (data.length - 1);
    const y = (v) => padT + ih - (max ? (ih * Math.max(0, num(v))) / max : 0);
    if (axis) for (let i = 0; i <= 3; i++) {
      const yy = padT + ih - (ih * i) / 3;
      s += `<line class="ch-grid${i === 0 ? " base" : ""}" x1="${padL}" x2="${W - padR}" y1="${r1(yy)}" y2="${r1(yy)}"/>`;
      s += `<text class="ch-axis" x="${padL - 8}" y="${r1(yy + 3.5)}" text-anchor="end">${esc(fmt((max * i) / 3, true))}</text>`;
    }
    const pts = data.map((d, i) => `${r1(x(i))},${r1(y(d.value))}`);
    s += `<path class="ch-area" d="M${r1(x(0))},${padT + ih} L${pts.join(" L")} L${r1(x(data.length - 1))},${padT + ih} Z"/>`;
    s += `<path class="ch-line" d="M${pts.join(" L")}"/>`;
    if (axis) {
      const every = Math.ceil(data.length / 6);
      const cw = iw / (data.length - 1);
      data.forEach((d, i) => {
        const tip = esc(`${d.label || ""} ${fmt(num(d.value))}`.trim());
        s += `<rect class="ch-hit" x="${r1(x(i) - cw / 2)}" y="${padT}" width="${r1(cw)}" height="${ih}" data-tip="${tip}"/>`;
        if (d.label && (i % every === 0 || i === data.length - 1)) s += `<text class="ch-axis" x="${r1(x(i))}" y="${H - 5}" text-anchor="middle">${esc(d.label)}</text>`;
      });
      const last = data[data.length - 1];
      s += `<circle class="ch-dot" cx="${r1(x(data.length - 1))}" cy="${r1(y(last.value))}" r="3.5"/>`;
    }
    return s + "</svg>";
  }

  /** Donut. segs: [{label, value, cls:'c1'..'c6', tip}] */
  function donut(segs, opts = {}) {
    segs = Array.isArray(segs) ? segs : [];
    const size = 160, r = 62, sw = opts.stroke || 16, C = 2 * Math.PI * r;
    const total = segs.reduce((a, b) => a + num(b.value), 0);
    let s = `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(opts.title || "نمودار دایره‌ای")}"><g transform="rotate(-90 80 80)">`;
    s += `<circle class="ch-track" cx="80" cy="80" r="${r}" fill="none" stroke-width="${sw}"/>`;
    let off = 0;
    const gap = segs.filter((g) => num(g.value) > 0).length > 1 ? 1.5 : 0;
    if (total > 0) segs.forEach((g) => {
      const v = num(g.value);
      if (!v) return;
      const len = (C * v) / total;
      const vis = Math.max(0.5, len - gap);
      s += `<circle cx="80" cy="80" r="${r}" fill="none" stroke-width="${sw}" class="seg s${esc((g.cls || "c1").slice(1))}" stroke-dasharray="${r1(vis)} ${r1(C - vis)}" stroke-dashoffset="${r1(-off)}" data-tip="${esc(g.tip || `${g.label}: ${v}`)}"/>`;
      off += len;
    });
    s += `</g><text class="ch-center" x="80" y="82" text-anchor="middle" font-size="26">${esc(opts.center ?? total)}</text>`;
    s += `<text class="ch-center-sub" x="80" y="102" text-anchor="middle">${esc(opts.sub || "")}</text></svg>`;
    return s;
  }

  /** Progress ring 0..100 ; opts: {size, stroke, cls, label} */
  function ring(pct, opts = {}) {
    const size = opts.size || 96, sw = opts.stroke || 10, r = (size - sw) / 2, C = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(100, num(pct)));
    const cls = opts.cls || (p <= 10 ? "bad" : p <= 25 ? "warn" : "");
    const c = size / 2;
    return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${r1(p)}%"><g transform="rotate(-90 ${c} ${c})">` +
      `<circle class="ch-track" cx="${c}" cy="${c}" r="${r1(r)}" fill="none" stroke-width="${sw}"/>` +
      `<circle class="ch-ring ${cls}" cx="${c}" cy="${c}" r="${r1(r)}" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${r1(C)}" stroke-dashoffset="${r1(C * (1 - p / 100))}"/></g>` +
      `<text class="ch-center" x="${c}" y="${r1(c + size / 15)}" text-anchor="middle" font-size="${Math.round(size / 4.6)}">${esc(opts.label ?? Math.round(p) + "%")}</text></svg>`;
  }

  /** One floating tooltip for every [data-tip] inside a .chart container. */
  function bindTips(doc) {
    if (!doc || doc.__xrTips) return;
    doc.__xrTips = true;
    let tip = null;
    const hide = () => { if (tip) tip.classList.remove("on"); };
    const show = (target, x, y) => {
      const t = target && target.closest ? target.closest("[data-tip]") : null;
      if (!t || !t.closest(".chart")) return hide();
      if (!tip || !tip.parentNode) { tip = doc.createElement("div"); tip.className = "ch-tip"; doc.body.appendChild(tip); }
      tip.textContent = t.getAttribute("data-tip");
      tip.style.left = x + "px"; tip.style.top = y + "px";
      tip.classList.add("on");
    };
    doc.addEventListener("mousemove", (e) => show(e.target, e.clientX, e.clientY));
    doc.addEventListener("touchstart", (e) => { const p = e.touches && e.touches[0]; if (p) show(e.target, p.clientX, p.clientY); }, { passive: true });
    doc.addEventListener("scroll", hide, true);
  }

  const api = { bars, line, donut, ring, niceMax, bindTips };
  root.XRCharts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
