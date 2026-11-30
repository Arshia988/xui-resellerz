"""End-to-end tests of the new features against the mock panel (both API modes).

Covers: bulk import with select-all + duplicate protection, usage (delta) billing from reseller credit,
no double charge on re-sync / concurrent syncs, panel-side counter resets, settlement before renew/delete,
credit hold, daily/monthly statistics, online status from the panel API, HWID limit + devices,
and reseller isolation of every new endpoint.
"""
from __future__ import annotations

import concurrent.futures as cf
import os
import sys

import httpx

APP = "http://127.0.0.1:9002"
MOCK = "http://127.0.0.1:9001"
ADMIN = os.environ.get("ADMIN_PATH", "/secret-admin")
H = {"X-Requested-With": "xr"}
GB = 1024 ** 3
MB = 1024 ** 2
passed = 0
TOL = 2  # bytes tolerance for rounding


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


def near(a, b):
    return abs(int(a) - int(b)) <= TOL


admin = httpx.Client(base_url=APP + ADMIN + "/api", headers=H, timeout=30)
check(admin.post("/auth/login", json={"username": "root", "password": "rootpass123"}).status_code == 200, "admin login")
st = j(admin.get("/status"))
mode = st["mode"]
hwid_mock = os.environ.get("MOCK_HWID", "1") == "1"
print("mode:", mode, "hwid api:", st["features"]["hwid"])

# ------------------------------------------------------------ foreign clients on the panel
mock = httpx.Client(base_url=MOCK, timeout=30)
if mode == "v3":
    mock.headers["Authorization"] = "Bearer testtoken"
else:
    mock.post("/login", data={"username": "admin", "password": "adminpass"})


def panel_add(email, total_gb=50, sub=None):
    sub = sub or email.replace("_", "")[:16]
    if mode == "v3":
        r = mock.post("/panel/api/clients/add", json={"client": {"email": email, "subId": sub, "totalGB": total_gb * GB,
                                                               "expiryTime": 0, "enable": True}, "inboundIds": [1]})
    else:
        import json as _j
        r = mock.post("/panel/api/inbounds/addClient", json={"id": 1, "settings": _j.dumps({"clients": [
            {"email": email, "id": f"uuid-{email}", "totalGB": total_gb * GB, "expiryTime": 0, "enable": True,
             "subId": sub, "limitIp": 0}]})})
    assert r.json()["success"], r.text


def usage(email, b):
    mock.post(f"/mock/usage/{email}", params={"bytes": int(b)})


for i in range(1, 6):
    panel_add(f"old{i}")
usage("old1", GB)  # consumption BEFORE the import must never be charged

r = admin.post("/resellers", json={"username": "carol", "password": "carolpass1", "prefix": "ca", "credit_gb": 10,
                                   "allowed_inbounds": [1, 2], "can_reset_traffic": True})
check(r.status_code == 200, "create reseller carol (10 GB)")
carol_id = j(r)["id"]
r = admin.post("/resellers", json={"username": "dave", "password": "davepass1", "prefix": "da", "credit_gb": 5,
                                   "allowed_inbounds": [1]})
dave_id = j(r)["id"]
rc = httpx.Client(base_url=APP + "/api/r", headers=H, timeout=30)
rd = httpx.Client(base_url=APP + "/api/r", headers=H, timeout=30)
check(rc.post("/auth/login", json={"username": "carol", "password": "carolpass1"}).status_code == 200, "carol login")
check(rd.post("/auth/login", json={"username": "dave", "password": "davepass1"}).status_code == 200, "dave login")


def credit():
    return j(rc.get("/me"))["credit"]


# ------------------------------------------------------------ import list: paging + select-all source
pg = j(admin.get("/panel-clients", params={"size": 2, "page": 1}))
check(pg["total"] == 5 and len(pg["items"]) == 2 and len(pg["emails"]) == 5,
      "panel-clients paginated; 'emails' covers all pages for select-all")
pg2 = j(admin.get("/panel-clients", params={"size": 2, "page": 3}))
check(len(pg2["items"]) == 1 and pg2["items"][0]["email"] == "old5", "last page")
check(j(admin.get("/panel-clients", params={"search": "old3"}))["emails"] == ["old3"], "search filters candidates")

# ------------------------------------------------------------ bulk import + duplicates
r = admin.post("/import/bulk", json={"emails": ["old1", "old2", "old1", "nope@x"], "reseller_id": carol_id,
                                     "billing": "usage"})
res = j(r)
check(r.status_code == 200 and res["count"] == 2, f"bulk import 2 (dedup inside request) -> {res.get('count')}")
check(any(s["email"] == "nope@x" for s in res["skipped"]), "unknown email reported as skipped")
check(all(c["billing"] == "usage" for c in res["imported"]), "imported with usage billing")
r = j(admin.post("/import/bulk", json={"emails": ["old1", "old3"], "reseller_id": carol_id, "billing": "usage"}))
check(r["count"] == 1 and r["skipped"][0]["email"] == "old1", "re-import of an imported user is skipped")
check(admin.post("/import", json={"email": "old2", "reseller_id": carol_id}).status_code == 400,
      "single import of duplicate rejected")
check(j(admin.get("/panel-clients"))["total"] == 2, "imported users disappear from candidates")
check(near(credit(), 10 * GB), "import with usage billing charges nothing up-front (old usage ignored)")

ids = {c["email"]: c["id"] for c in j(rc.get("/clients", params={"size": 100}))["items"]}
check(set(ids) == {"old1", "old2", "old3"}, "carol owns the imported users")

# ------------------------------------------------------------ delta billing
usage("old1", 2 * GB)
admin.post("/sync")
check(near(credit(), 8 * GB), "new consumption (2 GB) deducted from reseller credit")
cl = j(rc.get("/credit-logs"))["items"]
check(cl[0]["reason"] == "usage" and near(cl[0]["delta"], -2 * GB), "usage recorded in credit history")
admin.post("/sync")
admin.post("/sync")
check(near(credit(), 8 * GB), "re-sync does not deduct again")

usage("old2", GB)
with cf.ThreadPoolExecutor(6) as ex:
    list(ex.map(lambda _: admin.post("/sync"), range(6)))
check(near(credit(), 7 * GB), "6 concurrent syncs deduct exactly once (7 GB)")

# panel-side reset (not through our app): only post-reset traffic counts
mock.post("/mock/panel_reset/old1")
usage("old1", 512 * MB)
admin.post("/sync")
check(near(credit(), 7 * GB - 512 * MB), "panel-side reset: counter drop handled, only new 0.5 GB charged")
if mode == "v3":
    mock.post("/mock/panel_reset/old1", params={"rc": 1})
    usage("old1", GB)  # grows beyond the previous 0.5 GB baseline - detected through resetCount
    admin.post("/sync")
    check(near(credit(), 6 * GB - 512 * MB), "reset detected via resetCount even when counter grew past baseline")
base = credit()

if mode == "v3":  # panel answers without traffic data: must be skipped, never treated as a reset
    mock.post("/mock/flags", json={"no_traffic": True})
    usage("old1", 200 * MB)
    admin.post("/sync")
    check(near(credit(), base), "rows without traffic data are skipped (no charge, no false reset)")
    mock.post("/mock/flags", json={"no_traffic": False})
    admin.post("/sync")
    admin.post("/sync")
    check(near(credit(), base - 200 * MB), "charged exactly once when the data is back")
    base = credit()

# settlement before renew (usage since last sync must be billed exactly once)
usage("old3", 300 * MB)
r = rc.post(f"/clients/{ids['old3']}/renew", json={"gb": 20, "days": 30})
check(r.status_code == 200 and j(r)["used"] == 0, "renew usage-billed client")
check(near(credit(), base - 300 * MB), "renew settles pending 300 MB; no allocation charge for usage billing")
admin.post("/sync")
check(near(credit(), base - 300 * MB), "no double charge after renew + sync")
base = credit()

# reset traffic (permission granted) also settles
usage("old3", 100 * MB)
r = rc.post(f"/clients/{ids['old3']}/reset")
check(r.status_code == 200 and near(credit(), base - 100 * MB), "reset settles pending usage")
admin.post("/sync")
check(near(credit(), base - 100 * MB), "no double charge after reset + sync")
base = credit()

# allocation-billed user: charged on creation, NOT on consumption
r = rc.post("/clients", json={"username": "alloc1", "gb": 1, "days": 10, "inbound_ids": [1]})
check(r.status_code == 200 and j(r)["billing"] == "alloc", "reseller-created user is allocation billed")
a1 = j(r)
check(near(credit(), base - GB), "allocation charge 1 GB")
usage("ca_alloc1", 400 * MB)
admin.post("/sync")
check(near(credit(), base - GB), "consumption of allocation-billed user is not charged twice")
base = credit()

# admin can switch an existing user between billing modes (baseline = switch time)
r = admin.post(f"/clients/{a1['id']}/billing", json={"billing": "usage"})
check(r.status_code == 200 and j(r)["billing"] == "usage", "admin switches user to usage billing")
check(near(credit(), base), "switching does not charge earlier consumption")
usage("ca_alloc1", 100 * MB)
admin.post("/sync")
check(near(credit(), base - 100 * MB), "after switch, new consumption is charged")
usage("ca_alloc1", 10 * MB)
r = admin.post(f"/clients/{a1['id']}/billing", json={"billing": "alloc"})
check(j(r)["billing"] == "alloc" and near(credit(), base - 110 * MB), "switch back settles pending usage once")
usage("ca_alloc1", 50 * MB)
admin.post("/sync")
check(near(credit(), base - 110 * MB), "allocation billing again: consumption not charged")
check(rc.post(f"/clients/{a1['id']}/billing", json={"billing": "usage"}).status_code in (404, 405),
      "reseller cannot change billing mode")
base = credit()

# ------------------------------------------------------------ statistics
s = j(rc.get("/stats"))
expect_today = 2 * GB + GB + 512 * MB + 300 * MB + 100 * MB + 400 * MB + 160 * MB + (GB + 200 * MB if mode == "v3" else 0)
check(near(s["usage"]["today"], expect_today), f"today usage = sum of deltas ({s['usage']['today']} vs {expect_today})")
check(near(s["usage"]["month"], expect_today), "month usage")
check(near(s["daily"][-1]["bytes"], expect_today) and len(s["daily"]) == 30, "daily series (30 days, today last)")
check(near(sum(h["bytes"] for h in s["hourly"]), expect_today) and len(s["hourly"]) == 24, "hourly series (24 h)")
check(s["counts"]["total"] == 4 and s["credit"]["granted"] == 10 * GB and near(s["credit"]["balance"], base),
      "counts + granted/remaining credit")
check(s["counts"]["usage_billed"] == 3, "usage-billed count")
check("bps" in s["live"] and "series" in s["live"], "live rate block present")
live = j(rc.get("/stats/live"))
check(near(live["today"], expect_today) and near(live["credit"], base), "light live endpoint")
adm = j(admin.get("/stats"))
check(adm["usage"]["today"] >= expect_today and any(x["username"] == "carol" for x in adm["resellers"]),
      "admin global stats")
check(near(j(admin.get("/stats", params={"reseller_id": carol_id}))["usage"]["today"], expect_today),
      "admin per-reseller stats")
cu = j(rc.get(f"/clients/{ids['old1']}/usage"))
check(cu["total"] >= 2 * GB + 512 * MB and cu["billing"] == "usage", "per-client daily usage")
rep = j(rc.get("/usage-report", params={"days": 7}))
check(any(x["email"] == "old1" and x["billed"] > 0 for x in rep["items"]), "usage report per user with billed bytes")

# ------------------------------------------------------------ isolation of new endpoints
check(rd.get(f"/clients/{ids['old1']}/usage").status_code == 404, "dave cannot read carol's client usage")
check(rd.get(f"/clients/{ids['old1']}/devices").status_code == 404, "dave cannot read carol's devices")
check(rd.delete(f"/clients/{ids['old1']}/devices/1").status_code == 404, "dave cannot delete carol's devices")
check(j(rd.get("/stats"))["usage"]["today"] == 0, "dave's stats do not include carol's usage")
check(j(rd.get("/usage-report"))["items"] == [], "dave's usage report is empty")
x = httpx.Client(base_url=APP, headers=H, cookies={"xr_admin": rc.cookies.get("xr_reseller", "")})
check(x.post(ADMIN + "/api/import/bulk", json={"emails": ["old4"]}).status_code == 401,
      "reseller token cannot use admin import")

# ------------------------------------------------------------ online status (from panel API)
mock.post("/mock/online", json={"emails": ["old1"]})
admin.post("/sync")
items = {c["email"]: c for c in j(rc.get("/clients", params={"size": 100}))["items"]}
check(items["old1"]["online"] is True and items["old2"]["online"] is False, "online/offline from panel onlines list")
check(items["old1"]["last_online"] > 0, "last online time reported")
check([c["email"] for c in j(rc.get("/clients", params={"status": "online"}))["items"]] == ["old1"],
      "filter by online")
check(j(rc.get("/stats"))["counts"]["online"] == 1, "online count in stats")
mock.post("/mock/online", json={"emails": []})
admin.post("/sync")
check(j(rc.get(f"/clients/{ids['old1']}"))["online"] is False, "goes offline when panel drops it")

# ------------------------------------------------------------ HWID limit
if mode == "v3" and hwid_mock:
    r = rc.post(f"/clients/{a1['id']}/edit", json={"limit_hwid": 2})
    check(r.status_code == 200 and j(r)["limit_hwid"] == 2, "set HWID limit 2")
    check(j(mock.get("/mock/state"))["v3"]["ca_alloc1"]["limitHwid"] == 2, "limitHwid stored on the panel")
    sub = j(rc.get(f"/clients/{a1['id']}"))["sub_id"]
    codes = [httpx.get(f"{MOCK}/sub/{sub}", headers={"x-hwid": h}).status_code for h in ("devA", "devB", "devC")]
    check(codes == [200, 200, 404], f"panel enforces the limit: 3rd device refused {codes}")
    check(httpx.get(f"{MOCK}/sub/{sub}").status_code == 404, "no x-hwid header refused when limit active")
    dv = j(rc.get(f"/clients/{a1['id']}/devices"))
    check(dv["supported"] and dv["count"] == 2 and len(dv["devices"]) == 2, "registered devices listed")
    check(dv["devices"][0]["model"] == "Pixel 9" and dv["devices"][0]["fingerprint"], "device details")
    check(j(rc.get("/clients", params={"size": 100}))["items"][0]["hwid_count"] >= 0, "hwid count in table data")
    dv = j(rc.delete(f"/clients/{a1['id']}/devices/{dv['devices'][0]['id']}"))
    check(dv["count"] == 1, "remove one device")
    check(httpx.get(f"{MOCK}/sub/{sub}", headers={"x-hwid": "devC"}).status_code == 200, "freed slot is usable")
    r = rc.post(f"/clients/{a1['id']}/edit", json={"limit_hwid": 0})
    check(j(r)["limit_hwid"] == 0 and j(mock.get("/mock/state"))["v3"]["ca_alloc1"]["limitHwid"] == 0,
          "disable HWID limit (0)")
    r = rc.post("/clients", json={"username": "hw3", "gb": 1, "days": 5, "inbound_ids": [1], "limit_hwid": 3})
    check(r.status_code == 200 and j(mock.get("/mock/state"))["v3"]["ca_hw3"]["limitHwid"] == 3,
          "create with HWID limit")
    check(rc.post(f"/clients/{a1['id']}/edit", json={"limit_hwid": 1000}).status_code == 422, "HWID limit bounds")
else:
    r = rc.post(f"/clients/{a1['id']}/edit", json={"limit_hwid": 2})
    check(r.status_code == 400, "HWID limit rejected on a panel without the HWID API")
    dv = j(rc.get(f"/clients/{a1['id']}/devices"))
    check(dv["supported"] is False and dv["reason"], "devices endpoint reports unsupported (no fake data)")
    check(rc.post("/clients", json={"username": "hw3", "gb": 1, "days": 5, "inbound_ids": [1],
                                    "limit_hwid": 3}).status_code == 400, "create with HWID limit rejected")

# ------------------------------------------------------------ credit hold
bal = credit()
usage("old2", bal + GB)
admin.post("/sync")
check(credit() < 0, "usage can take the balance below zero (consumption cannot be refused)")
admin.post("/sync")  # hold is applied in the same sync; second run must not change anything
d = j(rc.get(f"/clients/{ids['old2']}"))
check(d["status"] == "hold" and d["credit_hold"], "usage-billed users paused when credit is empty")
state = j(mock.get("/mock/state"))
en = state["v3"]["old2"]["enable"] if mode == "v3" else next(c for c in state["legacy"]["1"] if c["email"] == "old2")["enable"]
check(en is False, "pause applied on the panel")
check(rc.post(f"/clients/{ids['old2']}/enable", json={"enable": True}).status_code == 409, "cannot re-enable while held")
check(j(rc.get(f"/clients/{a1['id']}"))["status"] != "hold", "allocation-billed users are not paused")
admin.post(f"/resellers/{carol_id}/credit", json={"gb": 20})
admin.post("/sync")
d = j(rc.get(f"/clients/{ids['old2']}"))
check(d["status"] != "hold" and not d["credit_hold"], "resumed after top-up")
state = j(mock.get("/mock/state"))
en = state["v3"]["old2"]["enable"] if mode == "v3" else next(c for c in state["legacy"]["1"] if c["email"] == "old2")["enable"]
check(en is True, "resume applied on the panel")

# ------------------------------------------------------------ delete settles; history survives
base = credit()
usage("old3", 50 * MB)
r = rc.delete(f"/clients/{ids['old3']}")
check(r.status_code == 200 and j(r)["refunded"] == 0, "delete usage-billed user: no refund")
check(near(credit(), base - 50 * MB), "delete settles the last consumption")
rep = j(rc.get("/usage-report"))
check(any(x["email"] == "old3" and x["deleted"] for x in rep["items"]), "history kept after deletion")

# ledger consistency: balance == sum of all credit log deltas
logs = j(admin.get("/credit-logs", params={"reseller_id": carol_id, "size": 200}))["items"]
check(sum(x["delta"] for x in logs) == credit() and logs[0]["balance"] == credit(),
      "ledger consistent: balance equals sum of history")

# ------------------------------------------------------------ alloc_charge import still works
r = admin.post("/import", json={"email": "old4", "reseller_id": dave_id, "billing": "alloc_charge"})
check(r.status_code == 200 and near(j(rd.get("/me"))["credit"], 5 * GB - 50 * GB), "legacy-style import charge")
check(j(r)["billing"] == "alloc", "alloc_charge import uses allocation billing")

# pages still served
check("theme.js" in httpx.get(APP + "/").text and "theme.js" in httpx.get(APP + ADMIN + "/").text,
      "theme script loaded on both panels")
for f in ("charts.js", "theme.js", "core.js", "dash.js", "clients.js", "admin.js", "reseller.js"):
    check(httpx.get(APP + f"/static/js/{f}").status_code == 200, f"static {f}")

# real API responses for the frontend rendering test (tests/test_frontend.js)
fx = os.environ.get("FIXTURES")
if fx:
    import json as _json
    os.makedirs(fx, exist_ok=True)
    first = j(rc.get("/clients", params={"size": 100}))["items"][0]["id"]
    dumps = {"stats_reseller": rc.get("/stats"), "stats_admin": admin.get("/stats"),
             "stats_admin_res": admin.get("/stats", params={"reseller_id": carol_id}),
             "live": rc.get("/stats/live"), "clients": rc.get("/clients", params={"size": 100}),
             "clients_admin": admin.get("/clients", params={"size": 100}), "client": rc.get(f"/clients/{first}"),
             "panel_clients": admin.get("/panel-clients"), "report": rc.get("/usage-report"), "me": rc.get("/me"),
             "resellers": admin.get("/resellers")}
    for k, r in dumps.items():
        assert r.status_code == 200, (k, r.status_code)
        open(os.path.join(fx, k + ".json"), "w").write(_json.dumps(r.json(), ensure_ascii=False))

print(f"\nALL {passed} FEATURE CHECKS PASSED ({mode}{'' if hwid_mock else ', no-hwid panel'})")
