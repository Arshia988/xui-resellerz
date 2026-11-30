/* Minimal DOM used by tests/test_ui_e2e.js to execute the REAL frontend scripts (no browser available in CI).
   Implements: HTML parsing/serialisation (innerHTML), a CSS selector engine (tag #id .class [attr] [attr=v]
   [attr^=v] :checked :disabled :not() descendant / child), events with capture+bubble, default actions
   (checkbox/radio toggle, submit, anchor hash navigation), form values, validity, classList, dataset, style.
   It does NOT do layout or CSS rendering. */
"use strict";
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea"]);
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: "\u00a0" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === "#" ? (e[1] === "x" || e[1] === "X" ? String.fromCodePoint(parseInt(e.slice(2), 16)) : (ENT[e] || String.fromCodePoint(parseInt(e.slice(1), 10)))) : (ENT[e] ?? m));
const escT = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escA = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");

class Event {
  constructor(type, o = {}) { this.type = type; this.bubbles = !!o.bubbles; this.cancelable = o.cancelable !== false; this.defaultPrevented = false; this._stop = false; this.target = null; this.currentTarget = null; Object.assign(this, o.extra || {}); }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = true; this._stopNow = true; }
}

class Node {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; this._ls = {}; }
  get firstChild() { return this.childNodes[0] || null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument; }
  appendChild(c) { if (c.nodeType === 11) { [...c.childNodes].forEach((x) => this.appendChild(x)); return c; } if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(typeof c === "string" ? this.ownerDocument.createTextNode(c) : c)); }
  insertBefore(c, ref) { if (!ref) return this.appendChild(c); if (c.parentNode) c.parentNode.removeChild(c); const i = this.childNodes.indexOf(ref); c.parentNode = this; this.childNodes.splice(i, 0, c); return c; }
  removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  addEventListener(t, f, o) { if (!f) return; const cap = o === true || !!(o && o.capture); (this._ls[t] = this._ls[t] || []).push({ f, cap }); }
  removeEventListener(t, f, o) { const cap = o === true || !!(o && o.capture); this._ls[t] = (this._ls[t] || []).filter((x) => x.f !== f || x.cap !== cap); }
  _fire(e, phase) {
    for (const l of [...(this._ls[e.type] || [])]) {
      if (phase === "capture" && !l.cap) continue;
      if (phase === "bubble" && l.cap) continue;
      e.currentTarget = this;
      try { const r = l.f.call(this, e); if (r && typeof r.catch === "function") r.catch((err) => this.ownerDocument._win.__reportError(err, "async listener " + e.type)); }
      catch (err) { this.ownerDocument._win.__reportError(err, "listener " + e.type); }
      if (e._stopNow) break;
    }
  }
  dispatchEvent(e) {
    e.target = this;
    const path = []; let n = this.parentNode; while (n) { path.push(n); n = n.parentNode; }
    const win = this.ownerDocument._win; if (this.ownerDocument.contains(this) || this === this.ownerDocument) path.push(win);
    for (const p of [...path].reverse()) { p._fire(e, "capture"); if (e._stop) { e.currentTarget = null; return !e.defaultPrevented; } }
    this._fire(e, "at");
    if (e.bubbles) for (const p of path) { if (e._stop) break; p._fire(e, "bubble"); }
    e.currentTarget = null; // like browsers: currentTarget is only valid during dispatch
    return !e.defaultPrevented;
  }
}
class Text extends Node {
  constructor(doc, t) { super(doc); this.nodeType = 3; this.data = t; }
  get textContent() { return this.data; } set textContent(v) { this.data = String(v); }
  get nodeName() { return "#text"; }
}
class Fragment extends Node { constructor(doc) { super(doc); this.nodeType = 11; } }

function makeClassList(el) {
  const get = () => (el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
  const set = (a) => el.setAttribute("class", a.join(" "));
  return {
    add: (...c) => { const a = get(); c.forEach((x) => { if (!a.includes(x)) a.push(x); }); set(a); },
    remove: (...c) => set(get().filter((x) => !c.includes(x))),
    toggle: (c, f) => { const has = get().includes(c); const want = f === undefined ? !has : !!f; if (want && !has) set([...get(), c]); else if (!want && has) set(get().filter((x) => x !== c)); return want; },
    contains: (c) => get().includes(c),
    get length() { return get().length; },
  };
}
const camel = (s) => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const kebab = (s) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

class Element extends Node {
  constructor(doc, tag) {
    super(doc); this.nodeType = 1; this.localName = tag.toLowerCase(); this.tagName = tag.toUpperCase(); this.attrs = new Map();
    this.style = {}; this.classList = makeClassList(this);
    this._checked = null; this._value = null; this.indeterminate = false;
    const self = this;
    this.dataset = new Proxy({}, {
      get: (t, k) => typeof k === "string" ? (self.attrs.has("data-" + kebab(k)) ? self.attrs.get("data-" + kebab(k)) : undefined) : undefined,
      set: (t, k, v) => { self.attrs.set("data-" + kebab(k), String(v)); return true; },
      has: (t, k) => self.attrs.has("data-" + kebab(k)),
      deleteProperty: (t, k) => { self.attrs.delete("data-" + kebab(k)); return true; },
      ownKeys: () => [...self.attrs.keys()].filter((k) => k.startsWith("data-")).map((k) => camel(k.slice(5))),
      getOwnPropertyDescriptor: (t, k) => ({ enumerable: true, configurable: true, value: self.dataset[k] }),
    });
  }
  get nodeName() { return this.tagName; }
  getAttribute(k) { k = k.toLowerCase(); return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { k = k.toLowerCase(); this.attrs.set(k, String(v)); if (k === "style") this._parseStyle(String(v)); }
  removeAttribute(k) { this.attrs.delete(k.toLowerCase()); }
  hasAttribute(k) { return this.attrs.has(k.toLowerCase()); }
  toggleAttribute(k, f) { const h = this.hasAttribute(k); const w = f === undefined ? !h : !!f; if (w) this.setAttribute(k, ""); else this.removeAttribute(k); return w; }
  _parseStyle(s) { this.style = {}; s.split(";").forEach((d) => { const i = d.indexOf(":"); if (i > 0) this.style[camel(d.slice(0, i).trim())] = d.slice(i + 1).trim(); }); }
  get id() { return this.getAttribute("id") || ""; } set id(v) { this.setAttribute("id", v); }
  get className() { return this.getAttribute("class") || ""; } set className(v) { this.setAttribute("class", v); }
  get name() { return this.getAttribute("name") || ""; } set name(v) { this.setAttribute("name", v); }
  get type() { const t = this.getAttribute("type"); return this.localName === "button" ? (t || "submit") : this.localName === "input" ? (t || "text").toLowerCase() : this.localName === "select" ? "select-one" : (t || ""); }
  set type(v) { this.setAttribute("type", v); }
  get disabled() { return this.hasAttribute("disabled"); } set disabled(v) { this.toggleAttribute("disabled", !!v); }
  get required() { return this.hasAttribute("required"); }
  get href() { return this.getAttribute("href") || ""; } set href(v) { this.setAttribute("href", v); }
  get src() { return this.getAttribute("src") || ""; } set src(v) { this.setAttribute("src", v); }
  get title() { return this.getAttribute("title") || ""; } set title(v) { this.setAttribute("title", v); }
  get download() { return this.getAttribute("download") || ""; } set download(v) { this.setAttribute("download", v); }
  get checked() { return this._checked === null ? this.hasAttribute("checked") : this._checked; }
  set checked(v) {
    this._checked = !!v;
    if (v && this.type === "radio" && this.name) {
      const scope = this.closest("form") || this.ownerDocument;
      scope.querySelectorAll(`input[type=radio]`).forEach((r) => { if (r !== this && r.name === this.name) r._checked = false; });
    }
  }
  get options() { return this.querySelectorAll("option"); }
  get selectedIndex() { const o = this.options; const i = o.findIndex((x) => x.selected); return i; }
  get value() {
    if (this.localName === "select") { const o = this.options; const s = o.find((x) => x._sel === true) || (o.some((x) => x._sel === true) ? null : o.find((x) => x.hasAttribute("selected"))) || o[0]; return s ? s.value : ""; }
    if (this.localName === "option") return this.hasAttribute("value") ? this.getAttribute("value") : this.textContent.trim();
    if (this.localName === "textarea") return this._value === null ? this.textContent : this._value;
    if (this._value !== null) return this._value;
    if (this.localName === "input" && (this.type === "checkbox" || this.type === "radio")) return this.hasAttribute("value") ? this.getAttribute("value") : "on";
    return this.getAttribute("value") || "";
  }
  set value(v) {
    v = String(v);
    if (this.localName === "select") { this.options.forEach((o) => { o._sel = o.value === v; }); return; }
    this._value = v;
  }
  get selected() { return this._sel === undefined ? this.hasAttribute("selected") : this._sel; }
  set selected(v) { const s = this.closest("select"); if (s && v) s.options.forEach((o) => { o._sel = false; }); this._sel = !!v; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get nextElementSibling() { const p = this.parentNode; if (!p) return null; const c = p.childNodes.filter((n) => n.nodeType === 1); return c[c.indexOf(this) + 1] || null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes.forEach((c) => { c.parentNode = null; }); this.childNodes = []; if (v !== "" && v !== null && v !== undefined) this.appendChild(new Text(this.ownerDocument, String(v))); }
  get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
  get innerHTML() { return this.childNodes.map(serialize).join(""); }
  set innerHTML(html) { this.childNodes.forEach((c) => { c.parentNode = null; }); this.childNodes = []; parseInto(this, String(html)); }
  get outerHTML() { return serialize(this); }
  insertAdjacentHTML(pos, html) { const f = new Element(this.ownerDocument, "div"); f.innerHTML = html; const kids = [...f.childNodes]; if (pos === "beforeend") kids.forEach((k) => this.appendChild(k)); else if (pos === "afterbegin") kids.reverse().forEach((k) => this.insertBefore(k, this.firstChild)); else throw new Error("insertAdjacentHTML " + pos + " not supported"); }
  querySelectorAll(sel) { const m = compile(sel); const out = []; walk(this, (n) => { if (n !== this && m(n, this)) out.push(n); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getElementsByTagName(t) { return this.querySelectorAll(t); }
  matches(sel) { return compile(sel)(this, null); }
  closest(sel) { const m = compile(sel); let n = this; while (n && n.nodeType === 1) { if (m(n, null)) return n; n = n.parentNode; } return null; }
  getBoundingClientRect() { return { left: 100, right: 140, top: 100, bottom: 130, width: 40, height: 30, x: 100, y: 100 }; }
  get offsetWidth() { return 0; } get offsetHeight() { return 0; }
  focus() { this.ownerDocument.activeElement = this; } blur() {} select() {} scrollIntoView() {}
  click() {
    if (this.disabled && ["button", "input", "select", "textarea"].includes(this.localName)) return;
    const isCheck = this.localName === "input" && (this.type === "checkbox" || this.type === "radio");
    const prev = this.checked;
    if (isCheck) { if (this.type === "checkbox") { this.checked = !prev; this.indeterminate = false; } else this.checked = true; }
    const e = new Event("click", { bubbles: true, cancelable: true });
    const ok = this.dispatchEvent(e);
    if (!ok) { if (isCheck) this.checked = prev; return; }
    if (isCheck && this.checked !== prev) { this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })); return; }
    if (this.localName === "label") { const inp = this.querySelector("input"); if (inp && !e.target.closest("input")) inp.click(); return; }
    if ((this.localName === "button" && this.type === "submit") || (this.localName === "input" && this.type === "submit")) {
      const f = this.closest("form"); if (f) f.requestSubmit();
      return;
    }
    if (this.localName === "a") { const h = this.getAttribute("href") || ""; if (h.startsWith("#")) this.ownerDocument._win.location.hash = h; }
  }
  // ---- forms ----
  _controls() { return this.querySelectorAll("input,select,textarea"); }
  checkValidity() {
    if (this.localName === "form") return this._controls().every((c) => c.checkValidity());
    if (this.disabled || !["input", "select", "textarea"].includes(this.localName)) return true;
    const v = this.value;
    if (this.type === "checkbox" || this.type === "radio") return !this.required || this.checked;
    if (this.required && v === "") return false;
    if (v === "") return true;
    const ml = this.getAttribute("minlength"); if (ml && v.length < Number(ml)) return false;
    const xl = this.getAttribute("maxlength"); if (xl && v.length > Number(xl)) return false;
    const pat = this.getAttribute("pattern"); if (pat && !new RegExp("^(?:" + pat + ")$", "v").test(v)) return false;
    if (this.type === "number") { const n = Number(v); if (!Number.isFinite(n)) return false; const mn = this.getAttribute("min"), mx = this.getAttribute("max"); if (mn !== null && n < Number(mn)) return false; if (mx !== null && n > Number(mx)) return false; }
    return true;
  }
  reportValidity() { return this.checkValidity(); }
  requestSubmit() { this.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }
  reset() { this._controls().forEach((c) => { c._value = null; c._checked = null; if (c.localName === "select") c.options.forEach((o) => { o._sel = undefined; }); }); }
}

function serialize(n) {
  if (n.nodeType === 3) return n.parentNode && RAW.has(n.parentNode.localName) ? n.data : escT(n.data);
  if (n.nodeType !== 1) return n.childNodes.map(serialize).join("");
  const a = [...n.attrs].map(([k, v]) => v === "" ? ` ${k}` : ` ${k}="${escA(v)}"`).join("");
  if (VOID.has(n.localName)) return `<${n.localName}${a}>`;
  return `<${n.localName}${a}>${n.childNodes.map(serialize).join("")}</${n.localName}>`;
}
const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
function parseInto(root, html) {
  const doc = root.ownerDocument;
  const stack = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  while (i < html.length) {
    if (html.startsWith("<!--", i)) { const j = html.indexOf("-->", i + 4); i = j < 0 ? html.length : j + 3; continue; }
    if (html[i] === "<" && html[i + 1] === "!") { const j = html.indexOf(">", i); i = j < 0 ? html.length : j + 1; continue; }
    if (html[i] === "<" && html[i + 1] === "/") {
      const j = html.indexOf(">", i); const tag = html.slice(i + 2, j).trim().toLowerCase(); i = j + 1;
      const idx = stack.map((x) => x.localName).lastIndexOf(tag);
      if (idx > 0) stack.length = idx; else doc._win.__parseWarn(`stray </${tag}>`);
      continue;
    }
    if (html[i] === "<" && /[a-zA-Z]/.test(html[i + 1] || "")) {
      // find end of tag respecting quotes
      let j = i + 1, q = null;
      for (; j < html.length; j++) { const ch = html[j]; if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch; else if (ch === ">") break; }
      let inner = html.slice(i + 1, j); i = j + 1;
      const selfClose = /\/\s*$/.test(inner); if (selfClose) inner = inner.replace(/\/\s*$/, "");
      const m = inner.match(/^([a-zA-Z][\w:-]*)/); const tag = m[1].toLowerCase();
      const el = new Element(doc, tag);
      let rest = inner.slice(m[1].length); let am; ATTR_RE.lastIndex = 0;
      while ((am = ATTR_RE.exec(rest))) { const k = am[1].toLowerCase(); const v = am[2] ?? am[3] ?? am[4] ?? ""; el.setAttribute(k, decode(v)); }
      top().appendChild(el);
      if (RAW.has(tag) && !selfClose) {
        const end = html.toLowerCase().indexOf(`</${tag}`, i); const txt = html.slice(i, end < 0 ? html.length : end);
        if (txt) el.appendChild(new Text(doc, tag === "textarea" ? decode(txt) : txt));
        i = end < 0 ? html.length : html.indexOf(">", end) + 1; continue;
      }
      if (!VOID.has(tag) && !selfClose) stack.push(el);
      continue;
    }
    const j = html.indexOf("<", i + (html[i] === "<" ? 1 : 0)); const txt = html.slice(i, j < 0 ? html.length : j); i = j < 0 ? html.length : j;
    if (txt) top().appendChild(new Text(doc, decode(txt)));
  }
  if (stack.length > 1) doc._win.__parseWarn("unclosed: " + stack.slice(1).map((x) => x.localName).join(">"));
}
function walk(n, f) { for (const c of n.childNodes) { if (c.nodeType === 1) { f(c); walk(c, f); } } }

// ---------------- selector engine ----------------
const cache = new Map();
function splitTop(s, sep) { const out = []; let depth = 0, q = null, cur = ""; for (const ch of s) { if (q) { if (ch === q) q = null; cur += ch; continue; } if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; } if (ch === "(" || ch === "[") depth++; if (ch === ")" || ch === "]") depth--; if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()).filter(Boolean); }
function compound(src) {
  const tests = []; let s = src;
  const m = s.match(/^(\*|[a-zA-Z][\w-]*)/); if (m) { const t = m[1].toLowerCase(); if (t !== "*") tests.push((e) => e.localName === t); s = s.slice(m[1].length); }
  while (s.length) {
    let mm;
    if ((mm = s.match(/^#([\w-]+)/))) { const v = mm[1]; tests.push((e) => e.getAttribute("id") === v); }
    else if ((mm = s.match(/^\.([\w-]+)/))) { const v = mm[1]; tests.push((e) => e.classList.contains(v)); }
    else if ((mm = s.match(/^\[\s*([\w-]+)\s*(?:([\^$*~]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]/))) {
      const k = mm[1].toLowerCase(), op = mm[2], v = mm[3] ?? mm[4] ?? mm[5];
      tests.push((e) => { const a = k === "type" && e.localName === "input" ? (e.hasAttribute("type") ? e.getAttribute("type").toLowerCase() : "text") : e.getAttribute(k); if (op === undefined) return e.hasAttribute(k); if (a === null) return false; return op === "=" ? a === v : op === "^=" ? a.startsWith(v) : op === "$=" ? a.endsWith(v) : op === "*=" ? a.includes(v) : a.split(/\s+/).includes(v); });
    }
    else if ((mm = s.match(/^:not\((.+?)\)/))) { const inner = compile(mm[1]); tests.push((e) => !inner(e, null)); }
    else if ((mm = s.match(/^:checked/))) tests.push((e) => !!e.checked && (e.localName === "input" || e.localName === "option"));
    else if ((mm = s.match(/^:disabled/))) tests.push((e) => e.disabled);
    else if ((mm = s.match(/^:last-of-type/))) tests.push((e) => { const p = e.parentNode; if (!p) return true; const sib = p.childNodes.filter((n) => n.nodeType === 1 && n.localName === e.localName); return sib[sib.length - 1] === e; });
    else if ((mm = s.match(/^:first-child/))) tests.push((e) => !e.parentNode || e.parentNode.childNodes.filter((n) => n.nodeType === 1)[0] === e);
    else throw new Error("unsupported selector part: " + s + " in " + src);
    s = s.slice(mm[0].length);
  }
  return (e) => tests.every((t) => t(e));
}
function compile(sel) {
  if (cache.has(sel)) return cache.get(sel);
  const alts = splitTop(sel, ",").map((one) => {
    const toks = one.replace(/\s*>\s*/g, " > ").split(/\s+(?![^\[]*\])/).filter(Boolean);
    const parts = []; let comb = " ";
    for (const t of toks) { if (t === ">") { comb = ">"; continue; } parts.push({ comb, m: compound(t) }); comb = " "; }
    return (el, scope) => {
      const match = (e, idx) => {
        if (!parts[idx].m(e)) return false;
        if (idx === 0) return true;
        const c = parts[idx].comb; let p = e.parentNode;
        if (c === ">") return !!p && p.nodeType === 1 && match(p, idx - 1);
        while (p && p.nodeType === 1) { if (match(p, idx - 1)) return true; p = p.parentNode; }
        return false;
      };
      return match(el, parts.length - 1);
    };
  });
  const fn = (el, scope) => el.nodeType === 1 && alts.some((a) => a(el, scope));
  cache.set(sel, fn);
  return fn;
}

class Document extends Node {
  constructor(win) {
    super(null); this.ownerDocument = this; this._win = win; this.nodeType = 9; this.hidden = false; this.title = ""; this.activeElement = null;
    this.documentElement = new Element(this, "html"); this.appendChild(this.documentElement);
    this.head = new Element(this, "head"); this.body = new Element(this, "body");
    this.documentElement.appendChild(this.head); this.documentElement.appendChild(this.body);
  }
  createElement(t) { return new Element(this, t); }
  createElementNS(ns, t) { return new Element(this, t); }
  createTextNode(t) { return new Text(this, t); }
  createDocumentFragment() { return new Fragment(this); }
  getElementById(id) { return this.documentElement.querySelector("#" + id); }
  querySelector(s) { const m = compile(s); if (m(this.documentElement, null)) return this.documentElement; return this.documentElement.querySelector(s); }
  querySelectorAll(s) { const m = compile(s); const r = this.documentElement.querySelectorAll(s); return m(this.documentElement, null) ? [this.documentElement, ...r] : r; }
  execCommand() { return true; }
}
module.exports = { Document, Element, Text, Event, Node, parseInto, serialize };
