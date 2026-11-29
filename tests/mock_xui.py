"""Minimal in-memory imitation of the 3x-ui API (v3 and legacy v2) for integration tests.
Run:  MOCK_MODE=v3|legacy uvicorn tests.mock_xui:app --port 9001"""
from __future__ import annotations

import json
import os
import uuid

from fastapi import FastAPI, Form, Header, HTTPException, Request, Response

MODE = os.environ.get("MOCK_MODE", "v3")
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
    # emulate native depletion job
    c = V3.get(email)
    if c and c["totalGB"] and st["up"] + st["down"] >= c["totalGB"]:
        st["enable"] = False
    for lst in LEG.values():
        for lc in lst:
            if lc["email"] == email and lc["totalGB"] and st["up"] + st["down"] >= lc["totalGB"]:
                st["enable"] = False
    return ok(st)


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
        return {**c, "traffic": {"up": st["up"], "down": st["down"], "enable": st["enable"]}}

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
        return ok({"email": email, **st, "total": V3[email]["totalGB"], "expiryTime": V3[email]["expiryTime"]})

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
        STATS[email] = {"up": 0, "down": 0, "enable": True}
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
