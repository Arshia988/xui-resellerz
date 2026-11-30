"""Minimal in-memory imitation of the 3x-ui API (v3 and legacy v2) for integration tests.
Run:  MOCK_MODE=v3|legacy uvicorn tests.mock_xui:app --port 9001"""
from __future__ import annotations

import json
import os
import uuid

from fastapi import FastAPI, Form, Header, HTTPException, Request, Response

MODE = os.environ.get("MOCK_MODE", "v3")
HWID = os.environ.get("MOCK_HWID", "1") == "1"  # 0 = emulate a v3 panel older than 3.7.0 (no HWID API)
TOKEN = "testtoken"
app = FastAPI()

INBOUNDS = {
    1: {"id": 1, "remark": "VLESS-Reality", "protocol": "vless", "port": 443, "enable": True,
        "streamSettings": {"network": "tcp", "security": "reality",
                           "realitySettings": {"serverNames": ["www.google.com"], "shortIds": ["ab12"],
                                               "settings": {"publicKey": "PUBKEY", "fingerprint": "chrome"}}}},
    2: {"id": 2, "remark": "VMESS-WS", "protocol": "vmess", "port": 8080, "enable": True,
        "streamSettings": {"network": "ws", "security": "none", "wsSettings": {"path": "/ws"}}},
    3: {"id": 3, "remark": "Trojan", "protocol": "trojan", "port": 2083, "enable": True,
        "streamSettings": {"network": "tcp", "security": "tls", "tlsSettings": {"serverName": "x.example.com"}}},
}
# v3: email -> client ; legacy: inbound_id -> list of clients, stats email -> {up,down,enable}
V3: dict[str, dict] = {}
LEG: dict[int, list[dict]] = {1: [], 2: [], 3: []}
STATS: dict[str, dict] = {}
SESS = set()
ONLINE: set[str] = set()
LAST: dict[str, int] = {}
DEVICES: dict[str, list[dict]] = {}  # email -> registered devices
_dev_id = [0]
FLAGS = {"no_traffic": False}  # emulate list rows without a traffic block


def ok(obj=None, msg=""):
    return {"success": True, "msg": msg, "obj": obj}


def fail(msg):
    return {"success": False, "msg": msg, "obj": None}


def v3auth(auth):
    if auth != f"Bearer {TOKEN}":
        raise HTTPException(401)


def legauth(request: Request):
    if request.cookies.get("3x-ui") not in SESS:
        raise HTTPException(404)


@app.post("/mock/usage/{email}")
async def mock_usage(email: str, bytes: int):
    st = STATS.setdefault(email, {"up": 0, "down": 0, "enable": True})
    st["down"] += bytes
    import time
    LAST[email] = int(time.time() * 1000)
    # emulate native depletion job
    c = V3.get(email)
    if c and c["totalGB"] and st["up"] + st["down"] >= c["totalGB"]:
        st["enable"] = False
    for lst in LEG.values():
        for lc in lst:
            if lc["email"] == email and lc["totalGB"] and st["up"] + st["down"] >= lc["totalGB"]:
                st["enable"] = False
    return ok(st)


@app.post("/mock/flags")
async def mock_flags(request: Request):
    FLAGS.update(await request.json())
    return ok(FLAGS)


@app.post("/mock/online")
async def mock_online(request: Request):
    body = await request.json()
    ONLINE.clear()
    ONLINE.update(body.get("emails", []))
    import time
    for e in ONLINE:
        LAST[e] = int(time.time() * 1000)
    return ok(sorted(ONLINE))


@app.post("/mock/panel_reset/{email}")
async def mock_panel_reset(email: str, rc: int = 0):
    """Reset done on the panel side (admin button / periodic reset), not through our app."""
    st = STATS.setdefault(email, {"up": 0, "down": 0, "enable": True})
    st["up"] = st["down"] = 0
    st["resetCount"] = st.get("resetCount", 0) + rc
    return ok(st)


@app.get("/sub/{sub_id}")
async def mock_sub(sub_id: str, x_hwid: str = Header("")):
    """Emulates 3x-ui subscription HWID registration (limitHwid enforced at subscription fetch)."""
    c = next((c for c in V3.values() if c.get("subId") == sub_id), None)
    if not c or not HWID:
        raise HTTPException(404)
    limit = int(c.get("limitHwid") or 0)
    devs = DEVICES.setdefault(c["email"], [])
    if limit and not x_hwid:
        raise HTTPException(404)
    if x_hwid and not any(d["hwid"] == x_hwid for d in devs):
        if limit and len(devs) >= limit:
            raise HTTPException(404)
        _dev_id[0] += 1
        devs.append({"id": _dev_id[0], "hwid": x_hwid, "blocked": False, "firstSeen": 1735000000000,
                     "lastSeen": 1735100000000, "userAgent": "Happ/1.0", "deviceOs": "android", "osVersion": "15",
                     "deviceModel": "Pixel 9", "fingerprint": x_hwid[:12]})
    return Response("vless://config", media_type="text/plain")


@app.get("/mock/state")
async def mock_state():
    return {"v3": V3, "legacy": LEG, "stats": STATS}


# ---------------- v3 ----------------
if MODE == "v3":
    @app.get("/panel/api/inbounds/options")
    async def options(authorization: str = Header("")):
        v3auth(authorization)
        return ok([{k: v for k, v in ib.items() if k != "streamSettings"} for ib in INBOUNDS.values()])

    def v3view(c):
        st = STATS.get(c["email"], {"up": 0, "down": 0, "enable": True})
        if FLAGS["no_traffic"]:
            return {**c, "traffic": None}
        return {**c, "traffic": {"up": st["up"], "down": st["down"], "enable": st["enable"],
                                 "resetCount": st.get("resetCount", 0), "lastOnline": LAST.get(c["email"], 0)}}

    @app.post("/panel/api/clients/onlines")
    async def onlines(authorization: str = Header("")):
        v3auth(authorization)
        return ok(sorted(ONLINE))

    @app.post("/panel/api/clients/lastOnline")
    async def last_online(authorization: str = Header("")):
        v3auth(authorization)
        return ok({e: t // 1000 for e, t in LAST.items()})  # real panel example uses seconds here

    if HWID:
        @app.post("/panel/api/clients/hwids/{email}")
        async def hwids(email: str, authorization: str = Header("")):
            v3auth(authorization)
            return ok([{k: v for k, v in d.items() if k != "hwid"} for d in DEVICES.get(email, [])])

        @app.delete("/panel/api/clients/hwids/{email}/{hid}")
        async def hwid_del(email: str, hid: int, authorization: str = Header("")):
            v3auth(authorization)
            DEVICES[email] = [d for d in DEVICES.get(email, []) if d["id"] != hid]
            return ok()

        @app.delete("/panel/api/clients/hwids/{email}")
        async def hwid_clear(email: str, authorization: str = Header("")):
            v3auth(authorization)
            DEVICES[email] = [d for d in DEVICES.get(email, []) if d["blocked"]]
            return ok()

    @app.get("/panel/api/clients/list")
    async def clist(authorization: str = Header("")):
        v3auth(authorization)
        return ok([v3view(c) for c in V3.values()])

    @app.get("/panel/api/clients/get/{email}")
    async def cget(email: str, authorization: str = Header("")):
        v3auth(authorization)
        if email not in V3:
            return fail("client not found")
        c = V3[email]
        return ok({"client": c, "inboundIds": c["inboundIds"]})

    @app.get("/panel/api/clients/traffic/{email}")
    async def ctraffic(email: str, authorization: str = Header("")):
        v3auth(authorization)
        if email not in V3:
            return fail("client not found")
        st = STATS.get(email, {"up": 0, "down": 0, "enable": True})
        return ok({"email": email, **st, "resetCount": st.get("resetCount", 0), "lastOnline": LAST.get(email, 0),
                   "total": V3[email]["totalGB"], "expiryTime": V3[email]["expiryTime"]})

    @app.post("/panel/api/clients/add")
    async def cadd(request: Request, authorization: str = Header("")):
        v3auth(authorization)
        body = await request.json()
        c = body["client"]
        if c["email"] in V3:
            return fail("email already in use: " + c["email"])
        for i in body["inboundIds"]:
            if i not in INBOUNDS:
                return fail("inbound not found")
        c.setdefault("id", str(uuid.uuid4()))
        c["uuid"] = c["id"]
        if not HWID:
            c.pop("limitHwid", None)
        c["inboundIds"] = body["inboundIds"]
        V3[c["email"]] = c
        STATS[c["email"]] = {"up": 0, "down": 0, "enable": True}
        return ok(None, "Client added")

    @app.post("/panel/api/clients/update/{email}")
    async def cupd(email: str, request: Request, authorization: str = Header("")):
        v3auth(authorization)
        if email not in V3:
            return fail("client not found")
        body = await request.json()
        c = V3[email]
        for k, v in body.items():
            if k == "limitHwid" and not HWID:
                continue  # unknown field silently ignored by older panels
            if k == "id":
                c["uuid"] = v
            c[k] = v
        if body.get("enable") is True:
            st = STATS[email]
            depleted = c["totalGB"] and st["up"] + st["down"] >= c["totalGB"]
            st["enable"] = not depleted
        return ok(None, "Client updated")

    @app.post("/panel/api/clients/del/{email}")
    async def cdel(email: str, authorization: str = Header("")):
        v3auth(authorization)
        if email not in V3:
            return fail("client not found")
        V3.pop(email)
        STATS.pop(email, None)
        return ok(None, "Client deleted")

    @app.post("/panel/api/clients/resetTraffic/{email}")
    async def creset(email: str, authorization: str = Header("")):
        v3auth(authorization)
        STATS[email] = {"up": 0, "down": 0, "enable": True, "resetCount": STATS.get(email, {}).get("resetCount", 0)}
        return ok()

    @app.post("/panel/api/clients/{email}/attach")
    async def cattach(email: str, request: Request, authorization: str = Header("")):
        v3auth(authorization)
        body = await request.json()
        V3[email]["inboundIds"] = sorted(set(V3[email]["inboundIds"]) | set(body["inboundIds"]))
        return ok()

    @app.post("/panel/api/clients/{email}/detach")
    async def cdetach(email: str, request: Request, authorization: str = Header("")):
        v3auth(authorization)
        body = await request.json()
        V3[email]["inboundIds"] = sorted(set(V3[email]["inboundIds"]) - set(body["inboundIds"]))
        return ok()

    @app.get("/panel/api/clients/links/{email}")
    async def clinks(email: str, authorization: str = Header("")):
        v3auth(authorization)
        c = V3[email]
        return ok([f"vless://{c['uuid']}@1.2.3.4:443?type=tcp#{INBOUNDS[i]['remark']}-{email}" for i in c["inboundIds"]])

# ---------------- legacy ----------------
else:
    @app.post("/login")
    async def login(response: Response, username: str = Form(...), password: str = Form(...)):
        if username == "admin" and password == "adminpass":
            sid = uuid.uuid4().hex
            SESS.add(sid)
            response.set_cookie("3x-ui", sid)
            return ok(None, "Login success")
        return fail("wrong credentials")

    @app.get("/panel/api/inbounds/list")
    async def ilist(request: Request):
        legauth(request)
        out = []
        for ib in INBOUNDS.values():
            clients = LEG[ib["id"]]
            out.append({**ib, "settings": json.dumps({"clients": clients, "method": ""}),
                        "streamSettings": json.dumps(ib["streamSettings"]),
                        "clientStats": [{"email": c["email"], **STATS.get(c["email"], {"up": 0, "down": 0, "enable": True}),
                                         "total": c["totalGB"], "expiryTime": c["expiryTime"]} for c in clients]})
        return ok(out)

    @app.post("/panel/api/inbounds/onlines")
    async def lonlines(request: Request):
        legauth(request)
        return ok(sorted(ONLINE))

    @app.post("/panel/api/inbounds/lastOnline")
    async def llast(request: Request):
        legauth(request)
        return ok(dict(LAST))

    def all_emails():
        return {c["email"] for lst in LEG.values() for c in lst}

    @app.post("/panel/api/inbounds/addClient")
    async def addc(request: Request):
        legauth(request)
        body = await request.json()
        ibid = int(body["id"])
        clients = json.loads(body["settings"])["clients"]
        for c in clients:
            if c["email"] in all_emails():
                return fail("Duplicate email: " + c["email"])
            LEG[ibid].append(c)
            STATS[c["email"]] = {"up": 0, "down": 0, "enable": True}
        return ok(None, "Client(s) added")

    def keyof(ibid, c):
        p = INBOUNDS[ibid]["protocol"]
        return c.get("id") if p in ("vless", "vmess") else c.get("password") if p == "trojan" else c["email"]

    @app.post("/panel/api/inbounds/updateClient/{key}")
    async def updc(key: str, request: Request):
        legauth(request)
        body = await request.json()
        ibid = int(body["id"])
        new = json.loads(body["settings"])["clients"][0]
        for idx, c in enumerate(LEG[ibid]):
            if keyof(ibid, c) == key:
                LEG[ibid][idx] = new
                st = STATS[new["email"]]
                if new.get("enable"):
                    st["enable"] = not (new["totalGB"] and st["up"] + st["down"] >= new["totalGB"])
                return ok(None, "Client updated")
        return fail("client not found")

    @app.post("/panel/api/inbounds/{ibid}/delClient/{key}")
    async def delc(ibid: int, key: str, request: Request):
        legauth(request)
        for c in list(LEG[ibid]):
            if keyof(ibid, c) == key:
                LEG[ibid].remove(c)
                STATS.pop(c["email"], None)
                return ok()
        return fail("client not found")

    @app.post("/panel/api/inbounds/{ibid}/resetClientTraffic/{email}")
    async def resetc(ibid: int, email: str, request: Request):
        legauth(request)
        STATS[email] = {"up": 0, "down": 0, "enable": True}
        return ok()
