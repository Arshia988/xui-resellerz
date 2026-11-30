"""End-to-end test against the mock panel. Expects mock on :9001 and app on :9002 (see tests/run_tests.sh)."""
from __future__ import annotations

import os
import sys

import httpx

APP = "http://127.0.0.1:9002"
MOCK = "http://127.0.0.1:9001"
ADMIN = os.environ.get("ADMIN_PATH", "/secret-admin")
H = {"X-Requested-With": "xr"}
GB = 1024 ** 3
passed = 0


def check(cond, name):
    global passed
    if not cond:
        print("FAIL:", name)
        sys.exit(1)
    passed += 1
    print("ok  ", name)


def j(r):
    try:
        return r.json()
    except ValueError:
        return {}


admin = httpx.Client(base_url=APP + ADMIN + "/api", headers=H)
r = httpx.post(APP + ADMIN + "/api/auth/login", json={"username": "root", "password": "rootpass123"})
check(r.status_code == 403, "CSRF header required for login")
r = admin.post("/auth/login", json={"username": "root", "password": "wrong-pass"})
check(r.status_code == 401, "wrong admin password rejected")
r = admin.post("/auth/login", json={"username": "root", "password": "rootpass123"})
check(r.status_code == 200, "admin login")
st = j(admin.get("/status"))
check(st.get("ok") is True, f"panel connection ({st.get('mode')})")
mode = st["mode"]
ibs = j(admin.get("/inbounds"))
check(len(ibs) == 3, "list inbounds from panel")

r = admin.post("/resellers", json={"username": "alice", "password": "alicepass1", "prefix": "al", "credit_gb": 10,
                                   "max_users": 3, "max_days": 60, "allowed_inbounds": [1, 2]})
check(r.status_code == 200, "create reseller alice")
alice_id = j(r)["id"]
r = admin.post("/resellers", json={"username": "bob", "password": "bobpass12", "prefix": "bo", "credit_gb": 5,
                                   "allowed_inbounds": [3]})
check(r.status_code == 200, "create reseller bob")
r = admin.post("/resellers", json={"username": "bob2", "password": "bobpass12", "prefix": "bo"})
check(r.status_code == 400, "duplicate prefix rejected")

ra = httpx.Client(base_url=APP + "/api/r", headers=H)
rb = httpx.Client(base_url=APP + "/api/r", headers=H)
check(ra.post("/auth/login", json={"username": "alice", "password": "alicepass1"}).status_code == 200, "alice login")
check(rb.post("/auth/login", json={"username": "bob", "password": "bobpass12"}).status_code == 200, "bob login")
check(len(j(ra.get("/inbounds"))) == 2, "alice sees only allowed inbounds")

# reseller cookie must not work on admin API and vice versa
x = httpx.Client(base_url=APP, headers=H, cookies={"xr_admin": ra.cookies.get("xr_reseller", "")})
check(x.get(ADMIN + "/api/me").status_code == 401, "reseller token rejected by admin API")

r = ra.post("/clients", json={"username": "user1", "gb": 5, "days": 30, "inbound_ids": [1, 2]})
check(r.status_code == 200, f"create client: {j(r).get('detail', '')}")
u1 = j(r)
check(j(ra.get("/me"))["credit"] == 5 * GB, "credit deducted (10 -> 5 GB)")
state = httpx.get(MOCK + "/mock/state").json()
if mode == "v3":
    check("al_user1" in state["v3"] and state["v3"]["al_user1"]["inboundIds"] == [1, 2], "client really created on panel (v3)")
else:
    check(any(c["email"] == "al_user1" for c in state["legacy"]["1"]) and
          any(c["email"] == "al_user1-2" for c in state["legacy"]["2"]), "client really created on panel (legacy, 2 entries)")

check(ra.post("/clients", json={"username": "user2", "gb": 1, "days": 10, "inbound_ids": [3]}).status_code == 403,
      "forbidden inbound rejected")
check(ra.post("/clients", json={"username": "user2", "gb": 6, "days": 10, "inbound_ids": [1]}).status_code == 400,
      "insufficient credit rejected")
check(ra.post("/clients", json={"username": "user2", "gb": 1, "days": 90, "inbound_ids": [1]}).status_code == 400,
      "max_days enforced")
check(ra.post("/clients", json={"username": "user2", "gb": 0, "days": 10, "inbound_ids": [1]}).status_code == 400,
      "unlimited volume forbidden for reseller")
check(ra.post("/clients", json={"username": "user1", "gb": 1, "days": 10, "inbound_ids": [1]}).status_code == 400,
      "duplicate username rejected")

# isolation
check(rb.get(f"/clients/{u1['id']}").status_code == 404, "bob cannot read alice's client")
check(rb.post(f"/clients/{u1['id']}/traffic", json={"mode": "add", "gb": 1}).status_code == 404,
      "bob cannot modify alice's client")
check(rb.delete(f"/clients/{u1['id']}").status_code == 404, "bob cannot delete alice's client")
check(j(rb.get("/clients"))["total"] == 0, "bob's list is empty")

d = j(ra.get(f"/clients/{u1['id']}"))
check(d.get("live") and len(d.get("links", [])) >= 1, f"detail with live data + links ({len(d.get('links', []))})")
check(ra.get("/qr", params={"data": d["links"][0]}).headers["content-type"].startswith("image/svg"), "QR svg")

r = ra.post(f"/clients/{u1['id']}/traffic", json={"mode": "add", "gb": 2})
check(r.status_code == 200 and j(r)["total"] == 7 * GB, "add 2GB traffic")
check(j(ra.get("/me"))["credit"] == 3 * GB, "credit 3GB after add")

httpx.post(MOCK + "/mock/usage/al_user1", params={"bytes": GB})
admin.post("/sync")
d = j(ra.get(f"/clients/{u1['id']}"))
check(d["used"] == GB, "usage synced from panel (1GB)")
check(ra.post(f"/clients/{u1['id']}/traffic", json={"mode": "set", "gb": 0.5}).status_code == 400,
      "cannot set volume below usage")
r = ra.post(f"/clients/{u1['id']}/traffic", json={"mode": "set", "gb": 6})
check(r.status_code == 200 and j(ra.get("/me"))["credit"] == 4 * GB, "reduce volume refunds 1GB (credit 4)")

old_exp = d["expiry_ms"]
r = ra.post(f"/clients/{u1['id']}/expiry", json={"mode": "add", "days": 10})
check(r.status_code == 200 and j(r)["expiry_ms"] == old_exp + 10 * 86400000, "extend expiry +10 days")
check(ra.post(f"/clients/{u1['id']}/expiry", json={"mode": "add", "days": 30}).status_code == 400,
      "extension beyond max_days rejected")

r = ra.post(f"/clients/{u1['id']}/enable", json={"enable": False})
check(r.status_code == 200 and j(r)["status"] == "disabled", "disable client")
state = httpx.get(MOCK + "/mock/state").json()
en = state["v3"]["al_user1"]["enable"] if mode == "v3" else state["legacy"]["1"][0]["enable"]
check(en is False, "disable applied on panel")
check(ra.post(f"/clients/{u1['id']}/enable", json={"enable": True}).status_code == 200, "enable client")

check(ra.post(f"/clients/{u1['id']}/reset").status_code == 403, "reset traffic needs permission")

httpx.post(MOCK + "/mock/usage/al_user1", params={"bytes": 6 * GB})
admin.post("/sync")
d = j(ra.get(f"/clients/{u1['id']}"))
check(d["status"] == "depleted", f"depleted status detected ({d['status']})")
dash = j(ra.get("/dashboard"))
check(dash["total"] == 1 and dash["counts"]["depleted"] == 1, "reseller dashboard counts")

r = ra.post(f"/clients/{u1['id']}/renew", json={"gb": 2, "days": 30})
check(r.status_code == 200 and j(r)["used"] == 0 and j(r)["total"] == 2 * GB, "renew (reset + new volume)")
check(j(ra.get("/me"))["credit"] == 2 * GB, "renew charged 2GB")
admin.post("/sync")
d = j(ra.get(f"/clients/{u1['id']}"))
check(d["status"] == "active", "active again after renew")

r = ra.post(f"/clients/{u1['id']}/edit", json={"inbound_ids": [1], "note": "customer A", "limit_ip": 2})
check(r.status_code == 200 and j(r)["inbound_ids"] == [1], "edit inbounds/note/limit")
state = httpx.get(MOCK + "/mock/state").json()
if mode == "v3":
    check(state["v3"]["al_user1"]["inboundIds"] == [1], "detach applied on panel")
else:
    check(not state["legacy"]["2"], "legacy second entry removed")

old_sub = d["sub_id"]
r = ra.post(f"/clients/{u1['id']}/regenerate")
check(r.status_code == 200 and j(r)["sub_id"] != old_sub, "regenerate sub/uuid")

# admin view + logs
allc = j(admin.get("/clients"))
check(allc["total"] == 1 and allc["items"][0]["reseller"] == "alice", "admin sees all clients")
logs = j(admin.get("/logs", params={"reseller_id": alice_id}))
check(logs["total"] >= 8, f"activity log recorded ({logs['total']})")
check(j(rb.get("/logs"))["total"] >= 1 and all(x["target"] != "al_user1" for x in j(rb.get("/logs"))["items"]),
      "bob logs do not include alice's events")

# suspend
r = admin.post(f"/resellers/{alice_id}/status", json={"status": "suspended", "lock_clients": True})
check(r.status_code == 200 and j(r)["clients_changed"] == 1, "suspend + lock clients")
check(ra.get("/me").status_code in (401, 403), "suspended reseller session killed")
check(ra.post("/auth/login", json={"username": "alice", "password": "alicepass1"}).status_code == 403,
      "suspended reseller cannot login")
r = admin.post(f"/resellers/{alice_id}/status", json={"status": "active"})
check(r.status_code == 200, "re-activate reseller")
check(ra.post("/auth/login", json={"username": "alice", "password": "alicepass1"}).status_code == 200, "login again")
d = j(ra.get(f"/clients/{u1['id']}"))
check(d["status"] == "active", "client unlocked after re-activation")

r = admin.post(f"/resellers/{alice_id}/credit", json={"gb": 3, "reason": "payment"})
check(j(r)["credit"] == 5 * GB, "admin credit adjust")
check(admin.post(f"/resellers/{alice_id}/credit", json={"gb": -100}).status_code == 400, "negative balance blocked")

# admin creates a client directly on panel-side via admin api (no reseller) then imports a foreign one
r = admin.post("/clients", json={"username": "vip", "gb": 0, "days": 0, "inbound_ids": [3]})
check(r.status_code == 200, "admin creates unlimited client")

# delete with refund
before = j(ra.get("/me"))["credit"]
r = ra.delete(f"/clients/{u1['id']}")
check(r.status_code == 200 and j(r)["refunded"] == 2 * GB, "delete refunds unused volume")
check(j(ra.get("/me"))["credit"] == before + 2 * GB, "credit after delete")
state = httpx.get(MOCK + "/mock/state").json()
gone = "al_user1" not in state["v3"] if mode == "v3" else not any(
    c["email"].startswith("al_user1") for lst in state["legacy"].values() for c in lst)
check(gone, "client removed from panel")

# max users
for i in range(3):
    ra.post("/clients", json={"username": f"mu{i}", "gb": 0.5, "days": 5, "inbound_ids": [1]})
check(ra.post("/clients", json={"username": "mu9", "gb": 0.5, "days": 5, "inbound_ids": [1]}).status_code == 400,
      "max_users enforced")

# combined quota across several inbounds
admin.put(f"/resellers/{alice_id}", json={"max_users": 10})
r = ra.post("/clients", json={"username": "combo", "gb": 1, "days": 5, "inbound_ids": [1, 2]})
check(r.status_code == 200, "create multi-inbound client")
cid = j(r)["id"]
if mode == "v3":
    httpx.post(MOCK + "/mock/usage/al_combo", params={"bytes": int(1.2 * GB)})
else:
    httpx.post(MOCK + "/mock/usage/al_combo", params={"bytes": int(0.6 * GB)})
    httpx.post(MOCK + "/mock/usage/al_combo-2", params={"bytes": int(0.6 * GB)})
admin.post("/sync")
d = j(ra.get(f"/clients/{cid}"))
check(d["used"] >= int(1.2 * GB) - 10 and d["status"] == "depleted", "combined usage summed + depleted")
if mode == "legacy":
    state = httpx.get(MOCK + "/mock/state").json()
    parts = [c for lst in state["legacy"].values() for c in lst if c["email"].startswith("al_combo")]
    check(len(parts) == 2 and all(not c["enable"] for c in parts), "legacy: all entries disabled on combined quota")

# web pages
pg = httpx.get(APP + "/")
check(pg.status_code == 200 and "reseller.js" in pg.text and "script-src 'self'" in pg.headers.get("content-security-policy", ""),
      "reseller page + CSP")
check(httpx.get(APP + ADMIN).status_code == 302 and "admin.js" in httpx.get(APP + ADMIN + "/").text, "admin page on secret path")
check(all(httpx.get(APP + f"/static/js/{f}.js").status_code == 200 for f in ("theme", "charts", "core", "dash", "clients", "admin", "reseller")) and httpx.get(APP + "/static/css/app.css").status_code == 200, "static assets")
check(httpx.get(APP + "/admin/").status_code == 404, "default /admin path not exposed")

print(f"\nALL {passed} CHECKS PASSED ({mode})")
