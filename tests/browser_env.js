/* A headless "browser tab" for tests: loads a page from the running server, executes its <script src> files
   exactly like a browser (separate classic scripts sharing one global scope, NO injected globals), with a
   real fetch + cookie jar against the backend, localStorage, hash routing and error capture.
   Every uncaught exception, rejected promise, console.error/warn and HTML-parse problem is recorded. */
"use strict";
const vm = require("vm");
const { Document, Event } = require("./minidom");

class CookieJar {
  constructor() { this.c = new Map(); }
  store(setCookies) {
    for (const sc of setCookies) {
      const parts = sc.split(";").map((x) => x.trim());
      const [nv, ...attrs] = parts; const i = nv.indexOf("="); const name = nv.slice(0, i), value = nv.slice(i + 1);
      let path = "/", expired = false;
      for (const a of attrs) { const [k, v] = a.split("="); const kl = k.toLowerCase(); if (kl === "path") path = v; if (kl === "max-age" && Number(v) <= 0) expired = true; if (kl === "expires" && Date.parse(v) < Date.now()) expired = true; }
      const key = name + "|" + path;
      if (expired || value === '""' || value === "") this.c.delete(key); else this.c.set(key, { name, value, path });
    }
  }
  header(pathname) { return [...this.c.values()].filter((x) => pathname.startsWith(x.path)).map((x) => `${x.name}=${x.value}`).join("; "); }
}

function createTab({ origin, storage = {}, darkOS = false, jar = new CookieJar(), width = 1280 }) {
  const errors = [], warnings = [], requests = [], copied = [];
  let inflight = 0;
  const intervals = new Map(); let iid = 0;
  const win = {};
  const ls = {};
  Object.assign(win, {
    __errors: errors, __warnings: warnings, __requests: requests, __copied: copied, __jar: jar,
    __reportError: (e, where) => errors.push(`[${where}] ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`),
    __parseWarn: (m) => warnings.push("html: " + m),
    _ls: ls,
    addEventListener: (t, f, o) => { (ls[t] = ls[t] || []).push({ f, cap: o === true || !!(o && o.capture) }); },
    removeEventListener: (t, f) => { ls[t] = (ls[t] || []).filter((x) => x.f !== f); },
    _fire: (e, phase = "at") => { for (const l of [...(ls[e.type] || [])]) { if ((phase === "capture" && !l.cap) || (phase === "bubble" && l.cap)) continue; e.currentTarget = win; try { const r = l.f(e); if (r && r.catch) r.catch((err) => win.__reportError(err, "async window " + e.type)); } catch (err) { win.__reportError(err, "window " + e.type); } } },
    dispatchEvent: (e) => { e.target = e.target || win; win._fire(e); return true; },
    innerWidth: width, innerHeight: 800,
    console: {
      log: () => {}, info: () => {}, debug: () => {},
      warn: (...a) => warnings.push("console.warn: " + a.join(" ")),
      error: (...a) => errors.push("console.error: " + a.map((x) => (x && x.stack) || String(x)).join(" ")),
    },
    Intl, Date, Math, JSON, Number, String, Boolean, Symbol, Set, Map, WeakMap, Array, Object, Promise, RegExp, Error, TypeError, Proxy, Reflect, URLSearchParams, Uint8Array, Blob,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    crypto: globalThis.crypto,
    setTimeout: (f, ms, ...a) => setTimeout(() => { try { f(...a); } catch (e) { win.__reportError(e, "setTimeout"); } }, ms),
    clearTimeout,
    setInterval: (f, ms) => { const id = ++iid; intervals.set(id, { f, ms }); return id; },
    clearInterval: (id) => { intervals.delete(id); },
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; }, clear: () => { Object.keys(storage).forEach((k) => delete storage[k]); } },
    matchMedia: (q) => ({ matches: /dark/.test(q) ? darkOS : false, media: q, addEventListener() {}, removeEventListener() {} }),
    navigator: { clipboard: { writeText: async (t) => { copied.push(t); } }, userAgent: "xr-test" },
    Event, CustomEvent: class extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail; } },
  });
  const U = class extends URL {}; U.createObjectURL = () => "blob:xr"; U.revokeObjectURL = () => {};
  win.URL = U;
  win.window = win; win.self = win; win.globalThis = win;
  const doc = new Document(win);
  win.document = doc;
  // location with hash routing
  let path = "/", hash = "";
  win.location = {
    get pathname() { return path; }, set pathname(v) { path = v; },
    get hash() { return hash; },
    set hash(v) { v = String(v); if (v && !v.startsWith("#")) v = "#" + v; if (v === hash) return; hash = v; setTimeout(() => win.dispatchEvent(new Event("hashchange")), 0); },
    get href() { return origin + path + hash; }, get origin() { return origin; }, search: "", reload() { throw new Error("location.reload() called - the UI must not reload the page"); },
  };
  win.fetch = async (url, init = {}) => {
    const u = new URL(url, origin);
    const headers = { ...(init.headers || {}) };
    const ck = jar.header(u.pathname); if (ck) headers.cookie = ck;
    inflight++;
    const rec = { method: init.method || "GET", url: u.pathname + u.search, status: 0 };
    requests.push(rec);
    try {
      const r = await fetch(u, { method: init.method || "GET", headers, body: init.body, redirect: "manual" });
      jar.store(r.headers.getSetCookie ? r.headers.getSetCookie() : []);
      rec.status = r.status;
      const text = await r.text();
      rec.body = text;
      return { status: r.status, ok: r.ok, headers: r.headers, json: async () => JSON.parse(text), text: async () => text };
    } finally { inflight--; }
  };
  const ctx = vm.createContext(win);
  return {
    win, doc, ctx, errors, warnings, requests, copied, storage, jar,
    get inflight() { return inflight; },
    async load(pagePath) {
      path = pagePath;
      const r = await fetch(origin + pagePath, { headers: { cookie: jar.header(pagePath) } });
      if (r.status !== 200) throw new Error(`GET ${pagePath} -> ${r.status}`);
      const csp = r.headers.get("content-security-policy") || "";
      const html = await r.text();
      const inline = (html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []);
      if (inline.length) throw new Error("inline <script> found (blocked by CSP): " + inline[0]);
      const head = html.match(/<head>([\s\S]*)<\/head>/)[1], body = html.match(/<body>([\s\S]*)<\/body>/)[1];
      doc.head.innerHTML = head.replace(/<script[\s\S]*?<\/script>/g, "");
      doc.documentElement.setAttribute("lang", "fa"); doc.documentElement.setAttribute("dir", "rtl");
      doc.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, "");
      const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
      for (const s of srcs) {
        const sr = await fetch(origin + s);
        if (sr.status !== 200) throw new Error(`script ${s} -> ${sr.status}`);
        const code = await sr.text();
        try { vm.runInContext(code, ctx, { filename: s }); }
        catch (e) { errors.push(`[script ${s}] ${e.stack.split("\n").slice(0, 3).join(" | ")}`); }
      }
      return { csp, scripts: srcs };
    },
    async settle(extra = 30) {
      let calm = 0;
      for (let i = 0; i < 400 && calm < 3; i++) { await new Promise((r) => setTimeout(r, 15)); calm = inflight === 0 ? calm + 1 : 0; }
      await new Promise((r) => setTimeout(r, extra));
    },
    async tickIntervals() { for (const [, it] of [...intervals]) { try { await it.f(); } catch (e) { win.__reportError(e, "interval"); } } },
    intervalCount: () => intervals.size,
    $(sel) { return doc.querySelector(sel); },
    $$(sel) { return doc.querySelectorAll(sel); },
    text(sel = "body") { const n = doc.querySelector(sel); return n ? n.textContent : ""; },
    eval(code) { return vm.runInContext(code, ctx); },
  };
}
module.exports = { createTab, CookieJar, Event };
