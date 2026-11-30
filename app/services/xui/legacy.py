"""Adapter for 3x-ui v2.x (clients live inside each inbound's settings JSON).

Limitations handled here:
  * an email must be unique across the whole panel, so a user attached to several inbounds gets one
    entry per inbound: "<email>" for the first and "<email>-<inboundId>" for the others, all sharing
    the same subId (so the subscription link returns all configs);
  * traffic quota is per entry, therefore the sync job enforces the combined quota (see sync.py).
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
from typing import Any
from urllib.parse import quote, urlencode, urlparse

import httpx

from .base import (ClientRef, ClientSpec, PanelClient, XUIAdapter, XUIError, gen_password, gen_uuid, norm_ts,
                   totp_now)

SUPPORTED = ("vless", "vmess", "trojan", "shadowsocks")


def _loads(v: Any) -> dict:
    if isinstance(v, dict):
        return v
    if isinstance(v, str) and v.strip():
        try:
            return json.loads(v)
        except ValueError:
            return {}
    return {}


def _client_key(protocol: str, c: dict) -> str:
    if protocol in ("vless", "vmess"):
        return c.get("id", "")
    if protocol == "trojan":
        return c.get("password", "")
    return c.get("email", "")


def _ss_password(method: str) -> str:
    if method.startswith("2022-blake3"):
        n = 16 if "aes-128" in method else 32
        return base64.b64encode(os.urandom(n)).decode()
    return gen_password(16)


class LegacyAdapter(XUIAdapter):
    mode = "legacy"
    supports_hwid = False  # 3x-ui v2.x has no HWID device limit

    def __init__(self, base_url: str, username: str, password: str, totp_secret: str = "",
                 verify: bool = False, timeout: int = 20, sub_base_url: str = "", link_host: str = ""):
        self.base = base_url.rstrip("/")
        self.username, self.password, self.totp_secret = username, password, totp_secret
        self.sub_base_url = sub_base_url
        self.link_host = link_host or (urlparse(base_url).hostname or "")
        self.verify = verify
        self.http = httpx.AsyncClient(verify=verify, timeout=timeout, follow_redirects=False,
                                      headers={"Accept": "application/json"})
        self._logged_in = False
        self._lock = asyncio.Lock()
        self._no_last_online = False  # /lastOnline only exists on newer v2 releases

    async def close(self) -> None:
        await self.http.aclose()

    # ---------------- transport ----------------
    async def _login(self) -> None:
        async with self._lock:
            data = {"username": self.username, "password": self.password}
            if self.totp_secret:
                data["twoFactorCode"] = totp_now(self.totp_secret)
            try:
                r = await self.http.post(self.base + "/login", data=data)
                ok = r.json().get("success")
            except (httpx.HTTPError, ValueError) as e:
                raise XUIError(f"عدم دسترسی به صفحه ورود پنل: {e.__class__.__name__}") from e
            if not ok:
                raise XUIError("ورود به پنل ثنایی ناموفق بود (نام کاربری/رمز/2FA)")
            self._logged_in = True

    async def _req(self, method: str, path: str, *, json_body: Any = None, retry: bool = True) -> Any:
        if not self._logged_in:
            await self._login()
        try:
            r = await self.http.request(method, self.base + path, json=json_body)
        except httpx.HTTPError as e:
            raise XUIError(f"عدم دسترسی به پنل ثنایی: {e.__class__.__name__}") from e
        bad_auth = r.status_code in (301, 302, 307, 401, 403, 404)
        data = None
        if not bad_auth:
            try:
                data = r.json()
            except ValueError:
                bad_auth = True  # an HTML login page is returned when the session expired
        if bad_auth:
            if retry:
                self._logged_in = False
                await self._login()
                return await self._req(method, path, json_body=json_body, retry=False)
            raise XUIError(f"پاسخ نامعتبر از پنل (HTTP {r.status_code}) برای {path}")
        if isinstance(data, dict) and "success" in data:
            if not data.get("success"):
                raise XUIError(data.get("msg") or "پنل عملیات را رد کرد")
            return data.get("obj")
        return data

    async def _inbounds(self) -> dict[int, dict]:
        obj = await self._req("GET", "/panel/api/inbounds/list") or []
        res = {}
        for ib in obj:
            ib = dict(ib)
            ib["settings"] = _loads(ib.get("settings"))
            ib["streamSettings"] = _loads(ib.get("streamSettings"))
            res[int(ib["id"])] = ib
        return res

    @staticmethod
    def _find(ib: dict, email: str) -> dict | None:
        for c in ib["settings"].get("clients", []) or []:
            if c.get("email") == email:
                return c
        return None

    # ---------------- reads ----------------
    async def ping(self) -> dict:
        ibs = await self._inbounds()
        return {"mode": self.mode, "inbounds": len(ibs)}

    async def list_inbounds(self) -> list[dict]:
        out = []
        for ib in (await self._inbounds()).values():
            ss = ib["streamSettings"]
            out.append({"id": int(ib["id"]), "remark": ib.get("remark", ""), "protocol": ib.get("protocol", ""),
                        "port": ib.get("port", 0), "enable": bool(ib.get("enable", True)),
                        "network": ss.get("network", ""), "security": ss.get("security", "")})
        return out

    @staticmethod
    def _parts_from(ibs: dict[int, dict]) -> dict[str, PanelClient]:
        res: dict[str, PanelClient] = {}
        for ib in ibs.values():
            stats = {s.get("email"): s for s in (ib.get("clientStats") or [])}
            for c in ib["settings"].get("clients", []) or []:
                email = c.get("email")
                if not email:
                    continue
                st = stats.get(email, {})
                res[email] = PanelClient(
                    email=email,
                    enable=bool(c.get("enable", True)) and bool(st.get("enable", True)),
                    total=int(c.get("totalGB") or 0), expiry_ms=int(c.get("expiryTime") or 0),
                    up=int(st.get("up") or 0), down=int(st.get("down") or 0),
                    sub_id=c.get("subId") or "", inbound_ids=[int(ib["id"])],
                    limit_ip=int(c.get("limitIp") or 0), comment=c.get("comment") or "",
                    uuid=_client_key(ib.get("protocol", ""), c), last_online=norm_ts(st.get("lastOnline") or 0), raw=c,
                )
        return res

    async def list_parts(self) -> dict[str, PanelClient]:
        return self._parts_from(await self._inbounds())

    async def list_clients(self) -> dict[str, PanelClient]:
        # NB: keyed by per-inbound email; aggregation per user happens in aggregate()
        return await self.list_parts()

    @staticmethod
    def aggregate(ref: ClientRef, parts: dict[str, PanelClient]) -> PanelClient | None:
        found = [parts[p["email"]] for p in ref.lmap.values() if p.get("email") in parts]
        if not found:
            return None
        first = found[0]
        return PanelClient(
            email=ref.email, enable=any(p.enable for p in found), total=first.total, expiry_ms=first.expiry_ms,
            up=sum(p.up for p in found), down=sum(p.down for p in found), sub_id=first.sub_id,
            inbound_ids=sorted({i for p in found for i in p.inbound_ids}), limit_ip=first.limit_ip,
            comment=first.comment, uuid=first.uuid, last_online=max(p.last_online for p in found),
        )

    async def get_client(self, ref: ClientRef) -> PanelClient | None:
        return self.aggregate(ref, await self.list_parts())

    async def find_client(self, email: str):
        return self._find_in(await self.list_parts(), email)

    @staticmethod
    def _find_in(parts: dict[str, PanelClient], email: str):
        pc = parts.get(email)
        if not pc:
            return None
        lmap = {}
        for p in parts.values():
            if p.email == email or (pc.sub_id and p.sub_id == pc.sub_id):
                ibid = p.inbound_ids[0]
                if str(ibid) not in lmap:
                    lmap[str(ibid)] = {"email": p.email, "key": p.uuid}
        ref = ClientRef(email, pc.sub_id, [int(k) for k in lmap], lmap)
        return LegacyAdapter.aggregate(ref, parts), lmap

    async def find_many(self, emails: list[str]) -> dict[str, tuple[PanelClient, dict, dict]]:
        parts = await self.list_parts()
        out = {}
        for e in emails:
            f = self._find_in(parts, e)
            if f:
                pc, lmap = f
                out[e] = (pc, lmap, {p["email"]: parts[p["email"]].used for p in lmap.values() if p["email"] in parts})
        return out

    async def counters(self, ref: ClientRef) -> dict | None:
        parts = await self.list_parts()
        found = {p["email"]: parts[p["email"]].used for p in ref.lmap.values() if p.get("email") in parts}
        return found or None

    # ---------------- online status ----------------
    async def get_onlines(self) -> set[str]:
        obj = await self._req("POST", "/panel/api/inbounds/onlines")
        return {str(x) for x in (obj or []) if x}

    async def get_last_online(self) -> dict[str, int]:
        if self._no_last_online:
            return {}
        try:
            obj = await self._req("POST", "/panel/api/inbounds/lastOnline", retry=False)
        except XUIError:
            self._no_last_online = True  # fall back to clientStats.lastOnline from the sync job
            return {}
        return {str(k): norm_ts(v) for k, v in (obj or {}).items()} if isinstance(obj, dict) else {}

    # ---------------- writes ----------------
    def _build_client(self, ib: dict, email: str, spec: ClientSpec) -> tuple[dict, str]:
        proto = ib.get("protocol", "")
        if proto not in SUPPORTED:
            raise XUIError(f"پروتکل {proto} برای ساخت کاربر پشتیبانی نمی‌شود")
        c: dict[str, Any] = {
            "email": email, "limitIp": int(spec.limit_ip), "totalGB": int(spec.total_bytes),
            "expiryTime": int(spec.expiry_ms), "enable": bool(spec.enable), "tgId": "", "subId": spec.sub_id,
            "comment": spec.comment, "reset": 0,
        }
        existing = ib["settings"].get("clients") or []
        if proto == "vless":
            c["id"] = gen_uuid()
            c["flow"] = (existing[0].get("flow", "") if existing else "")
        elif proto == "vmess":
            c["id"] = gen_uuid()
            c["security"] = "auto"
        elif proto == "trojan":
            c["password"] = gen_password(16)
        elif proto == "shadowsocks":
            method = ib["settings"].get("method", "")
            c["method"] = "" if method.startswith("2022") else method
            c["password"] = _ss_password(method)
        return c, _client_key(proto, c)

    async def _add(self, ib: dict, client: dict) -> None:
        await self._req("POST", "/panel/api/inbounds/addClient",
                        json_body={"id": int(ib["id"]), "settings": json.dumps({"clients": [client]})})

    async def _del(self, ibid: int, key: str) -> None:
        try:
            await self._req("POST", f"/panel/api/inbounds/{int(ibid)}/delClient/{quote(key, safe='')}")
        except XUIError as e:
            if "not found" not in str(e).lower():
                raise

    async def create_client(self, spec: ClientSpec, ibs: dict[int, dict] | None = None,
                            used_base: bool = False) -> dict:
        ibs = ibs or await self._inbounds()
        lmap: dict[str, dict] = {}
        try:
            for ibid in spec.inbound_ids:
                ib = ibs.get(int(ibid))
                if not ib:
                    raise XUIError(f"اینباند {ibid} در پنل وجود ندارد")
                email = spec.email if (not lmap and not used_base) else f"{spec.email}-{ibid}"
                client, key = self._build_client(ib, email, spec)
                await self._add(ib, client)
                lmap[str(ibid)] = {"email": email, "key": key}
        except Exception:
            for ibid, p in lmap.items():  # roll back partially created entries
                try:
                    await self._del(int(ibid), p["key"])
                except XUIError:
                    pass
            raise
        return lmap

    async def _update_parts(self, ref: ClientRef, changes: dict, regen: bool = False) -> dict:
        ibs = await self._inbounds()
        new_map = dict(ref.lmap)
        for ibid, part in ref.lmap.items():
            ib = ibs.get(int(ibid))
            if not ib:
                continue
            c = self._find(ib, part["email"])
            if c is None:
                continue
            c = dict(c)
            proto = ib.get("protocol", "")
            old_key = _client_key(proto, c) or part.get("key", "")
            if "total_bytes" in changes:
                c["totalGB"] = int(changes["total_bytes"])
            if "expiry_ms" in changes:
                c["expiryTime"] = int(changes["expiry_ms"])
            if "enable" in changes:
                c["enable"] = bool(changes["enable"])
            if "limit_ip" in changes:
                c["limitIp"] = int(changes["limit_ip"])
            if "comment" in changes:
                c["comment"] = changes["comment"]
            if "sub_id" in changes:
                c["subId"] = changes["sub_id"]
            if regen:
                if proto in ("vless", "vmess"):
                    c["id"] = gen_uuid()
                elif proto == "trojan":
                    c["password"] = gen_password(16)
            await self._req("POST", f"/panel/api/inbounds/updateClient/{quote(old_key, safe='')}",
                            json_body={"id": int(ibid), "settings": json.dumps({"clients": [c]})})
            new_map[ibid] = {"email": part["email"], "key": _client_key(proto, c)}
        return new_map

    async def update_client(self, ref: ClientRef, changes: dict) -> None:
        await self._update_parts(ref, changes)

    async def delete_client(self, ref: ClientRef) -> None:
        for ibid, part in ref.lmap.items():
            await self._del(int(ibid), part["key"])

    async def reset_traffic(self, ref: ClientRef) -> None:
        for ibid, part in ref.lmap.items():
            await self._req("POST", f"/panel/api/inbounds/{int(ibid)}/resetClientTraffic/{quote(part['email'], safe='')}")

    async def set_inbounds(self, ref: ClientRef, new_ids: list[int], spec: ClientSpec) -> dict:
        cur = {int(k) for k in ref.lmap}
        new = {int(i) for i in new_ids}
        lmap = dict(ref.lmap)
        add = sorted(new - cur)
        if add:
            base_used = any(p["email"] == ref.email for p in lmap.values())
            spec.inbound_ids = add
            lmap.update(await self.create_client(spec, used_base=base_used))
        for ibid in sorted(cur - new):
            part = lmap.pop(str(ibid))
            await self._del(ibid, part["key"])
        return lmap

    async def regenerate(self, ref: ClientRef, new_sub_id: str) -> dict:
        return await self._update_parts(ref, {"sub_id": new_sub_id}, regen=True)

    # ---------------- links ----------------
    async def get_links(self, ref: ClientRef) -> list[str]:
        if self.sub_base_url and ref.sub_id:
            try:
                async with httpx.AsyncClient(verify=self.verify, timeout=15) as h:
                    r = await h.get(self.sub_base_url.rstrip("/") + "/" + ref.sub_id)
                text = r.text.strip()
                try:
                    decoded = base64.b64decode(text + "=" * (-len(text) % 4)).decode()
                    if "://" in decoded:
                        text = decoded
                except (ValueError, UnicodeDecodeError):
                    pass
                links = [ln.strip() for ln in text.splitlines() if "://" in ln]
                if links:
                    return links
            except httpx.HTTPError:
                pass
        ibs = await self._inbounds()
        links = []
        for ibid, part in ref.lmap.items():
            ib = ibs.get(int(ibid))
            c = self._find(ib, part["email"]) if ib else None
            if ib and c:
                link = build_link(ib, c, self.link_host)
                if link:
                    links.append(link)
        return links


def build_link(ib: dict, c: dict, default_host: str) -> str:
    """Best-effort share-link builder (fallback when the subscription service is not reachable)."""
    proto = ib.get("protocol")
    ss = ib.get("streamSettings") or {}
    listen = ib.get("listen") or ""
    host = listen if listen and listen not in ("0.0.0.0", "::", "127.0.0.1") else default_host
    port = ib.get("port")
    net = ss.get("network", "tcp") or "tcp"
    sec = ss.get("security", "none") or "none"
    remark = f"{ib.get('remark', '')}-{c.get('email', '')}"
    p: dict[str, str] = {"type": net, "security": sec}
    h_host = path = ""
    if net == "ws":
        w = ss.get("wsSettings", {})
        path, h_host = w.get("path", "/"), w.get("host") or (w.get("headers") or {}).get("Host", "")
    elif net == "grpc":
        g = ss.get("grpcSettings", {})
        p["serviceName"] = g.get("serviceName", "")
        if g.get("multiMode"):
            p["mode"] = "multi"
    elif net in ("httpupgrade", "xhttp", "splithttp"):
        s = ss.get(f"{net}Settings", {})
        path, h_host = s.get("path", "/"), s.get("host", "")
        if net != "httpupgrade" and s.get("mode"):
            p["mode"] = s["mode"]
    elif net == "tcp":
        hdr = (ss.get("tcpSettings") or {}).get("header") or {}
        if hdr.get("type") == "http":
            p["headerType"] = "http"
            req = hdr.get("request") or {}
            path = ",".join(req.get("path") or ["/"])
            h_host = ",".join((req.get("headers") or {}).get("Host") or [])
    if path:
        p["path"] = path
    if h_host:
        p["host"] = h_host
    if sec == "tls":
        t = ss.get("tlsSettings", {})
        if t.get("serverName"):
            p["sni"] = t["serverName"]
        fp = (t.get("settings") or {}).get("fingerprint")
        if fp:
            p["fp"] = fp
        if t.get("alpn"):
            p["alpn"] = ",".join(t["alpn"])
    elif sec == "reality":
        rs = ss.get("realitySettings", {})
        st = rs.get("settings") or {}
        p["pbk"] = st.get("publicKey", "")
        p["fp"] = st.get("fingerprint", "chrome")
        if rs.get("serverNames"):
            p["sni"] = rs["serverNames"][0]
        if rs.get("shortIds"):
            p["sid"] = rs["shortIds"][0]
        if st.get("spiderX"):
            p["spx"] = st["spiderX"]
    tag = quote(remark)
    if proto == "vless":
        p["encryption"] = "none"
        if c.get("flow"):
            p["flow"] = c["flow"]
        return f"vless://{c.get('id')}@{host}:{port}?{urlencode(p)}#{tag}"
    if proto == "trojan":
        return f"trojan://{quote(c.get('password', ''), safe='')}@{host}:{port}?{urlencode(p)}#{tag}"
    if proto == "vmess":
        obj = {"v": "2", "ps": remark, "add": host, "port": str(port), "id": c.get("id"), "aid": "0",
               "scy": c.get("security", "auto"), "net": net, "type": p.get("headerType", "none"),
               "host": h_host, "path": path or p.get("serviceName", ""), "tls": sec if sec == "tls" else "",
               "sni": p.get("sni", ""), "fp": p.get("fp", ""), "alpn": p.get("alpn", "")}
        return "vmess://" + base64.b64encode(json.dumps(obj, ensure_ascii=False).encode()).decode()
    if proto == "shadowsocks":
        st = ib.get("settings") or {}
        method = st.get("method", "")
        cred = f"{method}:{st.get('password')}:{c.get('password')}" if method.startswith("2022") else f"{c.get('method') or method}:{c.get('password')}"
        return f"ss://{base64.urlsafe_b64encode(cred.encode()).decode().rstrip('=')}@{host}:{port}#{tag}"
    return ""
