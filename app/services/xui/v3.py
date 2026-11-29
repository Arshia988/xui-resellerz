"""Adapter for 3x-ui v3.x  (clients API under /panel/api/clients, Bearer API tokens)."""
from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import quote

import httpx

from .base import ClientRef, ClientSpec, PanelClient, XUIAdapter, XUIError, gen_password, gen_uuid, totp_now


def _q(s: str) -> str:
    return quote(s, safe="")


def parse_v3_client(item: dict) -> PanelClient:
    c = item.get("client") if isinstance(item.get("client"), dict) else item
    traffic = item.get("traffic") or c.get("traffic") or {}
    if not isinstance(traffic, dict):
        traffic = {}
    enable = bool(c.get("enable", True))
    t_enable = traffic.get("enable", True)
    inbound_ids = item.get("inboundIds") or c.get("inboundIds") or []
    uid = c.get("uuid") or (c.get("id") if isinstance(c.get("id"), str) else "")
    return PanelClient(
        email=c.get("email", ""),
        enable=enable and bool(t_enable if t_enable is not None else True),
        total=int(c.get("totalGB") or c.get("total") or 0),
        expiry_ms=int(c.get("expiryTime") or 0),
        up=int(traffic.get("up") or 0),
        down=int(traffic.get("down") or 0),
        sub_id=c.get("subId") or "",
        inbound_ids=[int(i) for i in inbound_ids],
        limit_ip=int(c.get("limitIp") or 0),
        comment=c.get("comment") or "",
        uuid=uid or "",
        last_online=int(traffic.get("lastOnline") or c.get("lastOnline") or 0),
        raw=c,
    )


class V3Adapter(XUIAdapter):
    mode = "v3"

    def __init__(self, base_url: str, token: str = "", username: str = "", password: str = "",
                 totp_secret: str = "", verify: bool = False, timeout: int = 20):
        self.base = base_url.rstrip("/")
        self.token = token
        self.username, self.password, self.totp_secret = username, password, totp_secret
        self._csrf = ""
        self._logged_in = False
        self._login_lock = asyncio.Lock()
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self.http = httpx.AsyncClient(verify=verify, timeout=timeout, headers=headers, follow_redirects=False)

    async def close(self) -> None:
        await self.http.aclose()

    # ---------------- transport ----------------
    async def _login(self) -> None:
        if self.token:
            return
        async with self._login_lock:
            if not self.username:
                raise XUIError("توکن API یا نام کاربری/رمز پنل تنظیم نشده است")
            r = await self.http.get(self.base + "/panel/csrf-token")
            csrf = ""
            try:
                j = r.json()
                csrf = j.get("obj") or j.get("token") or j.get("csrfToken") or ""
                if isinstance(csrf, dict):
                    csrf = csrf.get("token", "")
            except ValueError:
                pass
            data = {"username": self.username, "password": self.password}
            if self.totp_secret:
                data["twoFactorCode"] = totp_now(self.totp_secret)
            r = await self.http.post(self.base + "/login", data=data, headers={"X-CSRF-Token": csrf} if csrf else {})
            try:
                ok = r.json().get("success")
            except ValueError:
                ok = False
            if not ok:
                raise XUIError("ورود به پنل ثنایی ناموفق بود (نام کاربری/رمز/2FA)")
            # some builds rotate the token after login
            r2 = await self.http.get(self.base + "/panel/csrf-token")
            try:
                j = r2.json()
                c2 = j.get("obj") or j.get("token") or ""
                csrf = c2 if isinstance(c2, str) and c2 else csrf
            except ValueError:
                pass
            self._csrf = csrf
            self._logged_in = True

    async def _req(self, method: str, path: str, *, json: Any = None, params: dict | None = None,
                   retry: bool = True) -> Any:
        if not self.token and not self._logged_in:
            await self._login()
        headers = {}
        if not self.token and self._csrf and method != "GET":
            headers["X-CSRF-Token"] = self._csrf
        try:
            r = await self.http.request(method, self.base + path, json=json, params=params, headers=headers)
        except httpx.HTTPError as e:
            raise XUIError(f"عدم دسترسی به پنل ثنایی: {e.__class__.__name__}") from e
        if r.status_code in (401, 403) or (r.status_code in (302, 307) and not self.token):
            if not self.token and retry:
                self._logged_in = False
                await self._login()
                return await self._req(method, path, json=json, params=params, retry=False)
            raise XUIError(f"پنل درخواست را رد کرد (HTTP {r.status_code}) - توکن API را بررسی کنید")
        if r.status_code == 404:
            raise XUIError(f"مسیر API یافت نشد (HTTP 404): {path}")
        try:
            data = r.json()
        except ValueError as e:
            raise XUIError(f"پاسخ نامعتبر از پنل (HTTP {r.status_code})") from e
        if isinstance(data, dict) and "success" in data:
            if not data.get("success"):
                raise XUIError(data.get("msg") or "پنل عملیات را رد کرد")
            return data.get("obj")
        return data

    # ---------------- reads ----------------
    async def ping(self) -> dict:
        obj = await self._req("GET", "/panel/api/inbounds/options")
        return {"mode": self.mode, "inbounds": len(obj or [])}

    async def list_inbounds(self) -> list[dict]:
        try:
            obj = await self._req("GET", "/panel/api/inbounds/options") or []
        except XUIError:
            obj = await self._req("GET", "/panel/api/inbounds/list/slim") or []
        out = []
        for ib in obj:
            out.append({
                "id": int(ib.get("id")), "remark": ib.get("remark", ""), "protocol": ib.get("protocol", ""),
                "port": ib.get("port", 0), "enable": bool(ib.get("enable", True)),
                "network": ib.get("network", ""), "security": ib.get("security", ""),
            })
        return out

    async def list_clients(self) -> dict[str, PanelClient]:
        obj = await self._req("GET", "/panel/api/clients/list") or []
        res = {}
        for item in obj:
            pc = parse_v3_client(item)
            if pc.email:
                res[pc.email] = pc
        return res

    async def get_client(self, ref: ClientRef) -> PanelClient | None:
        try:
            obj = await self._req("GET", f"/panel/api/clients/get/{_q(ref.email)}")
        except XUIError as e:
            if "not found" in str(e).lower() or "یافت" in str(e):
                return None
            raise
        if not obj:
            return None
        pc = parse_v3_client(obj)
        try:
            t = await self._req("GET", f"/panel/api/clients/traffic/{_q(ref.email)}") or {}
            if isinstance(t, dict):
                pc.up, pc.down = int(t.get("up") or 0), int(t.get("down") or 0)
                if t.get("enable") is False:
                    pc.enable = False
                pc.last_online = int(t.get("lastOnline") or pc.last_online or 0)
        except XUIError:
            pass
        return pc

    async def find_client(self, email: str):
        pc = await self.get_client(ClientRef(email, "", [], {}))
        return (pc, {}) if pc else None

    # ---------------- writes ----------------
    async def create_client(self, spec: ClientSpec) -> dict:
        body = {
            "client": {
                "email": spec.email, "subId": spec.sub_id, "totalGB": int(spec.total_bytes),
                "expiryTime": int(spec.expiry_ms), "limitIp": int(spec.limit_ip), "limitHwid": 0,
                "tgId": 0, "enable": bool(spec.enable), "comment": spec.comment,
            },
            "inboundIds": [int(i) for i in spec.inbound_ids],
        }
        await self._req("POST", "/panel/api/clients/add", json=body)
        return {}

    async def update_client(self, ref: ClientRef, changes: dict) -> None:
        body: dict[str, Any] = {"email": ref.email}
        if "total_bytes" in changes:
            body["totalGB"] = int(changes["total_bytes"])
        if "expiry_ms" in changes:
            body["expiryTime"] = int(changes["expiry_ms"])
        if "enable" in changes:
            body["enable"] = bool(changes["enable"])
        if "limit_ip" in changes:
            body["limitIp"] = int(changes["limit_ip"])
        if "comment" in changes:
            body["comment"] = changes["comment"]
        if "sub_id" in changes:
            body["subId"] = changes["sub_id"]
        if "uuid" in changes:
            body["id"] = changes["uuid"]
        if "password" in changes:
            body["password"] = changes["password"]
        await self._req("POST", f"/panel/api/clients/update/{_q(ref.email)}", json=body)

    async def delete_client(self, ref: ClientRef) -> None:
        await self._req("POST", f"/panel/api/clients/del/{_q(ref.email)}")

    async def reset_traffic(self, ref: ClientRef) -> None:
        await self._req("POST", f"/panel/api/clients/resetTraffic/{_q(ref.email)}")

    async def set_inbounds(self, ref: ClientRef, new_ids: list[int], spec: ClientSpec) -> dict:
        cur, new = set(ref.inbound_ids), {int(i) for i in new_ids}
        add, rem = sorted(new - cur), sorted(cur - new)
        if add:
            await self._req("POST", f"/panel/api/clients/{_q(ref.email)}/attach", json={"inboundIds": add})
        if rem:
            await self._req("POST", f"/panel/api/clients/{_q(ref.email)}/detach", json={"inboundIds": rem})
        return {}

    async def regenerate(self, ref: ClientRef, new_sub_id: str) -> dict:
        changes = {"uuid": gen_uuid(), "sub_id": new_sub_id}
        try:
            protos = {ib["id"]: ib["protocol"] for ib in await self.list_inbounds()}
            if any(protos.get(i) == "trojan" for i in ref.inbound_ids):
                changes["password"] = gen_password(16)
        except XUIError:
            pass
        await self.update_client(ref, changes)
        return {}

    async def get_links(self, ref: ClientRef) -> list[str]:
        obj = await self._req("GET", f"/panel/api/clients/links/{_q(ref.email)}") or []
        return [str(x) for x in obj if x]
