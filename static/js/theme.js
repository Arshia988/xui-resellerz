/* Theme manager. Loaded synchronously in <head> (before CSS paints) so there is no flash of the wrong theme.
   The choice ("light" | "dark" | "auto") is kept in localStorage, so it survives logout / login and reloads.
   CSP-safe: no inline script needed. */
"use strict";
(function () {
  var KEY = "xr-theme";
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function pref() {
    try { var v = localStorage.getItem(KEY); return v === "light" || v === "dark" || v === "auto" ? v : "auto"; }
    catch (e) { return "auto"; }
  }
  function resolve(p) { return p === "auto" ? (mq && mq.matches ? "dark" : "light") : p; }
  function apply(p) {
    var r = resolve(p);
    var el = document.documentElement;
    el.setAttribute("data-theme", r);
    el.setAttribute("data-theme-pref", p);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", r === "dark" ? "#0c111d" : "#f3f5fa");
    try { window.dispatchEvent(new CustomEvent("xr-theme", { detail: { pref: p, theme: r } })); } catch (e) { /* old browsers */ }
  }
  function set(p) { try { localStorage.setItem(KEY, p); } catch (e) { /* private mode */ } apply(p); }
  function toggle() { set(resolve(pref()) === "dark" ? "light" : "dark"); }
  if (mq) {
    var onChange = function () { if (pref() === "auto") apply("auto"); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  window.addEventListener("storage", function (e) { if (e.key === KEY) apply(pref()); }); // sync between tabs
  window.XRTheme = { get: pref, current: function () { return resolve(pref()); }, set: set, toggle: toggle, KEY: KEY };
  apply(pref());
})();
