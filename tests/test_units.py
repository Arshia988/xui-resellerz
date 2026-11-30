"""Unit tests: delta computation, Jalali calendar, atomic ledger, transactional accounting, migrations."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading

TMP = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{TMP}/unit.db"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, inspect, text  # noqa: E402

passed = 0


def check(cond, name):
    global passed
    if not cond:
        print("FAIL:", name)
        sys.exit(1)
    passed += 1
    print("ok  ", name)


from app.services import usage  # noqa: E402

# ---------------- delta computation ----------------
c = usage.compute
check(c(None, {"a": 500}) == (0, {"a": 500}), "first observation = baseline, no charge")
check(c({"a": 100}, {"a": 350})[0] == 250, "normal growth -> difference")
check(c({"a": 350}, {"a": 350})[0] == 0, "no growth -> 0")
check(c({"a": 350}, {"a": 40})[0] == 40, "counter dropped (reset) -> only new value")
check(c({"a": 100, "#a": 0}, {"a": 900, "#a": 1})[0] == 900, "resetCount increased -> whole counter is new")
check(c({"a": 100, "b": 50}, {"a": 150, "b": 10})[0] == 60, "legacy multi-entry: each entry independently")
check(c({"a": 100, "b": 50}, {"a": 150})[0] == 50, "removed entry is not negative")
d, n = c({"a": 100, "b": 50}, {"a": 150})
check(n["b"] == 50 and c(n, {"a": 150, "b": 50})[0] == 0, "entry missing for a while then back: not counted twice")
check(c(n, {"a": 150, "b": 5})[0] == 5, "entry back after a reset: only the new value")
check(c({"a": 100}, {"a": 100, "b": 30})[0] == 30, "added entry counted from zero")
check(usage.zero_counters({"a": 5, "#a": 3}) == {"a": 0, "#a": 3}, "rebase keeps reset counters")

# ---------------- calendar ----------------
check(usage.g2j(2024, 3, 20) == (1403, 1, 1), "1 Farvardin 1403 = 2024-03-20")
check(usage.g2j(2026, 11, 30) == (1405, 9, 9), "2026-11-30 = 9 Azar 1405")
check(usage.j2g(1405, 9, 1) == (2026, 11, 22), "1 Azar 1405 = 2026-11-22")
ok = all(usage.j2g(*usage.g2j(y, m, d)) == (y, m, d) for y in (2023, 2024, 2025, 2028) for m in range(1, 13)
         for d in (1, 15, 28))
check(ok, "Jalali <-> Gregorian round trip")

# ---------------- migrations on a database created by the FIRST release ----------------
from app.migrations import m0001_baseline  # noqa: E402

old_url = f"sqlite:///{TMP}/old.db"
eng = create_engine(old_url)
with eng.begin() as conn:
    m0001_baseline.meta.create_all(conn)  # exactly the old schema, no schema_migrations table
    conn.execute(text("INSERT INTO resellers (id, username, password_hash, name, prefix, status, credit_bytes, max_users,"
                      " max_days, max_user_gb, allowed_inbounds, allow_refund, can_delete, can_reset_traffic, expire_at,"
                      " token_version) VALUES (1,'r','h','','pr','active',777,0,0,0,'[1]',1,1,0,0,1)"))
    conn.execute(text("INSERT INTO clients (id, reseller_id, username, email, inbounds, legacy_map, total_bytes, expiry_ms,"
                      " up, down, enable, locked) VALUES (1,1,'u','pr_u','[1]','{}',100,0,10,20,1,0)"))
from app import migrations as M  # noqa: E402

check(M.upgrade(eng) == ["0001", "0002"], "old DB upgraded (0001 recorded, 0002 applied)")
cols = {x["name"] for x in inspect(eng).get_columns("clients")}
check({"billing", "usage_seen", "usage_version", "credit_hold", "limit_hwid"} <= cols, "new columns added")
with eng.begin() as conn:
    row = conn.execute(text("SELECT email, up, down, billing, usage_seen, usage_version, limit_hwid FROM clients")).one()
    cr = conn.execute(text("SELECT credit_bytes FROM resellers")).scalar()
check(tuple(row) == ("pr_u", 10, 20, "alloc", None, 0, 0) and cr == 777,
      "existing data preserved; old clients get baseline-on-next-sync (usage_seen NULL)")
check({"usage_daily", "usage_hourly"} <= set(inspect(eng).get_table_names()), "new tables created")
check(M.upgrade(eng) == [], "upgrade is idempotent")
check(M.downgrade(eng, "0001") == ["0002"], "rollback 0002")
cols = {x["name"] for x in inspect(eng).get_columns("clients")}
check("billing" not in cols and "usage_daily" not in inspect(eng).get_table_names(), "rollback removed columns/tables")
with eng.begin() as conn:
    check(conn.execute(text("SELECT up FROM clients WHERE email='pr_u'")).scalar() == 10, "data intact after rollback")
check(M.upgrade(eng) == ["0002"], "re-upgrade after rollback")
# old SQLite (<3.35) has no DROP COLUMN: exercise the table-rebuild fallback directly
from app.migrations.helpers import _rebuild_without  # noqa: E402

with eng.begin() as conn:
    _rebuild_without(conn, "clients", ["limit_hwid", "hwid_count"])
cols = {x["name"] for x in inspect(eng).get_columns("clients")}
idx = {i["name"] for i in inspect(eng).get_indexes("clients")}
uq = inspect(eng).get_unique_constraints("clients")
check("limit_hwid" not in cols and "email" in cols and "ix_clients_reseller_username" in idx
      and any(u["column_names"] == ["email"] for u in uq), "rebuild fallback keeps data columns, indexes, uniques")
with eng.begin() as conn:
    check(conn.execute(text("SELECT down FROM clients")).scalar() == 20, "rebuild fallback keeps rows")

# ---------------- atomic ledger + transactional accounting on the app database ----------------
from app.db import SessionLocal, init_db  # noqa: E402
from app.models import Client, CreditLog, Reseller, UsageDaily  # noqa: E402
from app.services import ledger  # noqa: E402

init_db()
db = SessionLocal()
db.add(Reseller(id=1, username="x", password_hash="h", prefix="xx", credit_bytes=0, allowed_inbounds="[]"))
db.commit()
db.close()


def worker(n):
    s = SessionLocal()
    for _ in range(n):
        for attempt in range(20):
            try:
                ledger.apply(s, 1, 10, "t")
                s.commit()
                break
            except Exception:  # noqa: BLE001 - sqlite busy under contention: retry
                s.rollback()
    s.close()


ts = [threading.Thread(target=worker, args=(25,)) for _ in range(8)]
[t.start() for t in ts]
[t.join() for t in ts]
db = SessionLocal()
bal = db.get(Reseller, 1).credit_bytes
logs = db.query(CreditLog).filter(CreditLog.reseller_id == 1).all()
check(bal == 2000 and len(logs) == 200 and sum(x.delta_bytes for x in logs) == bal,
      "200 concurrent ledger updates: no lost update, history == balance")
try:
    ledger.apply(db, 1, -5000, "t", require_balance=True)
    check(False, "insufficient credit raises")
except ledger.InsufficientCredit:
    db.rollback()
    check(db.get(Reseller, 1).credit_bytes == 2000, "guarded deduction refused atomically")

cl = Client(reseller_id=1, username="u", email="xx_u", billing="usage", usage_seen=json.dumps({"xx_u": 0}),
            usage_version=0, inbounds="[1]", legacy_map="{}", total_bytes=0, expiry_ms=0)
db.add(cl)
db.commit()
# failure inside the transaction: nothing (baseline, usage row, credit) may survive
rec = usage.Recorder(db)
usage.account(db, cl, {"xx_u": 300}, rec)
rec.flush()
db.rollback()
db.expire_all()
check(db.get(Reseller, 1).credit_bytes == 2000 and db.query(UsageDaily).count() == 0
      and db.get(Client, cl.id).usage_seen == json.dumps({"xx_u": 0}), "rollback keeps balance/history/baseline consistent")
# success path
cl = db.get(Client, cl.id)
rec = usage.Recorder(db)
res = usage.account(db, cl, {"xx_u": 300}, rec)
rec.flush()
db.commit()
check(res == (300, 300) and db.get(Reseller, 1).credit_bytes == 1700, "usage charged once")
# stale copy (another worker read the same version) must be skipped
other = SessionLocal()
stale = other.get(Client, cl.id)
other.expire(stale)
stale = other.get(Client, cl.id)
cl = db.get(Client, cl.id)
r1 = usage.account(db, cl, {"xx_u": 500}, usage.Recorder(db))
db.commit()
rec2 = usage.Recorder(other)
r2 = usage.account(other, stale, {"xx_u": 500}, rec2)
rec2.flush()
other.commit()
check(r1 == (200, 200) and r2 is None, "optimistic lock: second processor of the same snapshot is skipped")
other.close()
print(f"\nALL {passed} UNIT CHECKS PASSED")
