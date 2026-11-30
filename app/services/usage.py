"""Usage accounting: turns the panel's cumulative traffic counters into exact consumption deltas.

How a delta is computed (per counter):
  * `usage_seen` stores the last counter values we already accounted for (JSON, one key per panel
    counter: the client email on v3, one key per inbound entry on the legacy v2 API).
  * new >= seen  -> delta = new - seen
  * new <  seen  -> the counter was reset on the panel (manual reset, periodic reset, re-created client),
                    so everything currently on the counter is new: delta = new
  * v3 also reports `resetCount`; if it increased, the counter was reset even when it already grew past
    the old value -> delta = new
  * usage_seen = NULL (client existed before this feature / was just imported) -> baseline only, delta 0

Why it can never double-charge:
  * the step `seen -> new` is written with an optimistic lock
    (UPDATE clients ... WHERE id = :id AND usage_version = :read_version). If another sync or an
    operation already processed the client, rowcount is 0 and nothing is recorded or charged;
  * the version bump, the usage rows and the credit deduction are in the same DB transaction, so
    either all of them are committed or none (a crash or error leaves balance and history consistent);
  * operations that reset counters (renew / reset / delete / inbound change) settle the pending delta
    and write the new baseline while holding `exclusive()`, the same lock the sync job holds.
"""
from __future__ import annotations

import asyncio
import json
from collections import defaultdict, deque
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from ..config import settings
from ..models import Client, UsageDaily, UsageHourly, now_ms
from . import ledger
from .xui.base import PanelClient

_exclusive = asyncio.Lock()
USAGE_ACTOR = "system:usage"


def exclusive() -> asyncio.Lock:
    """Lock shared by the sync job and every operation that resets/re-bases usage counters."""
    return _exclusive


def tz() -> ZoneInfo:
    try:
        return ZoneInfo(settings.stats_timezone)
    except Exception:  # noqa: BLE001
        return ZoneInfo("UTC")


# ---------------- delta computation ----------------
def compute(seen: dict | None, cur: dict) -> tuple[int, dict]:
    """Return (delta_bytes, new_seen). Keys starting with '#' carry reset counters, not bytes."""
    new = {k: int(v) for k, v in cur.items()}
    if seen is None:
        return 0, new
    # keys temporarily absent from the snapshot keep their last value: if the entry comes back with the same
    # counter nothing is counted twice, and if it comes back reset (lower) it is handled as a reset
    new = {**{k: int(v) for k, v in seen.items()}, **new}
    delta = 0
    for k, v in new.items():
        if k.startswith("#"):
            continue
        prev = int(seen.get(k, 0) or 0)
        rc_now, rc_prev = new.get("#" + k), seen.get("#" + k)
        reset = v < prev or (rc_now is not None and rc_prev is not None and int(rc_now) > int(rc_prev))
        delta += v if reset else v - prev
    return max(0, delta), new


def counters_v3(email: str, pc: PanelClient | None) -> dict | None:
    if pc is None or not pc.traffic_ok:  # unknown counters are skipped, never treated as zero/reset
        return None
    d = {email: pc.used}
    if pc.reset_count is not None:
        d["#" + email] = int(pc.reset_count)
    return d


def counters_legacy(c: Client, parts: dict[str, PanelClient]) -> dict | None:
    found = {p["email"]: parts[p["email"]] for p in c.lmap.values() if p.get("email") in parts}
    if not found:
        return None
    return {e: pc.used for e, pc in found.items()}


def zero_counters(cur: dict | None) -> dict:
    """Baseline after a reset that we performed ourselves (keeps reset counters, zeroes bytes)."""
    return {k: (v if k.startswith("#") else 0) for k, v in (cur or {}).items()}


# ---------------- recording ----------------
def day_key(ts_ms: int) -> str:
    return datetime.fromtimestamp(ts_ms / 1000, tz()).strftime("%Y-%m-%d")


def hour_start(ts_ms: int) -> int:
    d = datetime.fromtimestamp(ts_ms / 1000, tz()).replace(minute=0, second=0, microsecond=0)
    return int(d.timestamp() * 1000)


class Recorder:
    """Collects deltas of one transaction and writes them with atomic increments."""

    def __init__(self, db: Session, ts: int | None = None):
        self.db, self.ts = db, ts or now_ms()
        self.daily: dict[tuple[int, str], list] = {}
        self.hourly: dict[tuple[int, int], list] = defaultdict(lambda: [0, 0])
        self.per_reseller: dict[int, int] = defaultdict(int)
        self.billed: dict[int, list] = defaultdict(lambda: [0, 0, ""])  # rid -> [bytes, clients, last email]

    def add(self, c: Client, delta: int, billed: int) -> None:
        rid = int(c.reseller_id or 0)
        key = (c.id, day_key(self.ts))
        row = self.daily.setdefault(key, [rid, c.email, 0, 0])
        row[2] += delta
        row[3] += billed
        h = self.hourly[(rid, hour_start(self.ts))]
        h[0] += delta
        h[1] += billed
        self.per_reseller[rid] += delta
        if billed and rid:
            b = self.billed[rid]
            b[0] += billed
            b[1] += 1
            b[2] = c.email

    def flush(self) -> None:
        db = self.db
        for (cid, day), (rid, email, used, billed) in self.daily.items():
            _upsert(db, UsageDaily, {"client_id": cid, "day": day},
                    {"used_bytes": used, "billed_bytes": billed},
                    {"reseller_id": rid, "email": email, "updated_at": self.ts})
        for (rid, hour), (used, billed) in self.hourly.items():
            _upsert(db, UsageHourly, {"reseller_id": rid, "hour_ms": hour},
                    {"used_bytes": used, "billed_bytes": billed}, {})
        for rid, (amount, n, email) in self.billed.items():
            ledger.apply(db, rid, -amount, "usage", email=email if n == 1 else f"{n} users", actor=USAGE_ACTOR,
                         allow_negative=True)
        self.daily.clear()
        self.hourly.clear()
        self.billed.clear()


def _upsert(db: Session, model, keys: dict, incr: dict, extra: dict) -> None:
    cond = [getattr(model, k) == v for k, v in keys.items()]
    values = {k: getattr(model, k) + v for k, v in incr.items()}
    if "updated_at" in extra:
        values["updated_at"] = extra["updated_at"]
    res = db.execute(update(model).where(*cond).values(**values).execution_options(synchronize_session=False))
    if res.rowcount:
        return
    try:
        with db.begin_nested():
            db.add(model(**keys, **incr, **extra))
            db.flush()
    except IntegrityError:  # inserted concurrently -> increment instead
        db.execute(update(model).where(*cond).values(**values).execution_options(synchronize_session=False))


def account(db: Session, c: Client, cur: dict | None, rec: Recorder) -> tuple[int, int] | None:
    """Account the consumption between c.usage_seen and `cur`. Returns (delta, billed),
    (0, 0) when nothing changed, or None when the row was processed concurrently (skipped)."""
    if cur is None:  # client not on the panel right now - keep the old baseline
        return 0, 0
    seen = c.seen
    delta, new = compute(seen, cur)
    if seen == new:
        return 0, 0
    if not _swap_seen(db, c, new):
        return None
    billed = delta if (c.billing == "usage" and c.reseller_id) else 0
    if delta > 0:
        rec.add(c, delta, billed)
    return delta, billed


def _swap_seen(db: Session, c: Client, new: dict) -> bool:
    v = int(c.usage_version or 0)
    payload = json.dumps(new, sort_keys=True)
    res = db.execute(update(Client).where(Client.id == c.id, Client.usage_version == v)
                     .values(usage_seen=payload, usage_version=v + 1).execution_options(synchronize_session=False))
    if res.rowcount != 1:
        return False
    set_committed_value(c, "usage_seen", payload)
    set_committed_value(c, "usage_version", v + 1)
    return True


def rebase(db: Session, c: Client, new: dict) -> None:
    """Set a new baseline without accounting (after our own reset). Must run under exclusive()."""
    db.refresh(c, ["usage_seen", "usage_version"])
    if not _swap_seen(db, c, new):
        raise RuntimeError("usage baseline changed concurrently")


# ---------------- live rate (in-memory, filled by the sync job) ----------------
live = {"ts": 0, "interval_ms": 0, "series": defaultdict(lambda: deque(maxlen=120)), "last": {}}


def record_rates(per_reseller: dict[int, int], reseller_ids: list[int], ts: int) -> None:
    prev = live["ts"]
    live["ts"] = ts
    if not prev or ts <= prev:
        return
    elapsed = ts - prev
    live["interval_ms"] = elapsed
    total = 0
    for rid in set(reseller_ids) | set(per_reseller) | {0}:
        b = per_reseller.get(rid, 0)
        total += b
        bps = b * 1000 / elapsed
        live["series"][rid].append((ts, bps))
        live["last"][rid] = bps
    live["series"]["all"].append((ts, total * 1000 / elapsed))
    live["last"]["all"] = total * 1000 / elapsed


def live_rate(rid: int | None) -> dict:
    key = "all" if rid is None else int(rid)
    series = list(live["series"].get(key, []))
    fresh = bool(live["ts"]) and now_ms() - live["ts"] < max(3 * live["interval_ms"], 3 * settings.sync_interval * 1000)
    return {"bps": live["last"].get(key, 0) if fresh else 0, "fresh": fresh, "ts": live["ts"],
            "interval_ms": live["interval_ms"], "series": [{"t": t, "bps": round(v, 1)} for t, v in series[-60:]]}


# ---------------- calendar ----------------
def g2j(gy: int, gm: int, gd: int) -> tuple[int, int, int]:
    """Gregorian -> Jalali (algorithm by Kazimierz M. Borkowski, as used by jdatetime)."""
    g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
    gy2 = gy + 1 if gm > 2 else gy
    days = 355666 + (365 * gy) + ((gy2 + 3) // 4) - ((gy2 + 99) // 100) + ((gy2 + 399) // 400) + gd + g_d_m[gm - 1]
    jy = -1595 + (33 * (days // 12053))
    days %= 12053
    jy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        jy += (days - 1) // 365
        days = (days - 1) % 365
    if days < 186:
        jm, jd = 1 + (days // 31), 1 + (days % 31)
    else:
        jm, jd = 7 + ((days - 186) // 30), 1 + ((days - 186) % 30)
    return jy, jm, jd


def j2g(jy: int, jm: int, jd: int) -> tuple[int, int, int]:
    jy += 1595
    days = -355668 + (365 * jy) + ((jy // 33) * 8) + (((jy % 33) + 3) // 4) + jd
    days += (jm - 1) * 31 if jm < 7 else ((jm - 7) * 30) + 186
    gy = 400 * (days // 146097)
    days %= 146097
    if days > 36524:
        days -= 1
        gy += 100 * (days // 36524)
        days %= 36524
        if days >= 365:
            days += 1
    gy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        gy += (days - 1) // 365
        days = (days - 1) % 365
    gd = days + 1
    leap = (gy % 4 == 0 and gy % 100 != 0) or (gy % 400 == 0)
    sal_a = [0, 31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    gm = 0
    while gm < 13 and gd > sal_a[gm]:
        gd -= sal_a[gm]
        gm += 1
    return gy, gm, gd


def local_today(ts_ms: int | None = None) -> date:
    return datetime.fromtimestamp((ts_ms or now_ms()) / 1000, tz()).date()


def month_start(ts_ms: int | None = None) -> date:
    d = local_today(ts_ms)
    if settings.stats_calendar == "jalali":
        jy, jm, _ = g2j(d.year, d.month, d.day)
        return date(*j2g(jy, jm, 1))
    return d.replace(day=1)


# ---------------- statistics ----------------
def _scope(q, model, rid: int | None):
    return q if rid is None else q.where(model.reseller_id == int(rid))


def usage_summary(db: Session, rid: int | None, ts: int | None = None) -> dict:
    ts = ts or now_ms()
    today = local_today(ts)
    m0 = month_start(ts)
    s_used, s_billed = func.coalesce(func.sum(UsageDaily.used_bytes), 0), func.coalesce(func.sum(UsageDaily.billed_bytes), 0)

    def agg(*cond):
        q = _scope(select(s_used, s_billed), UsageDaily, rid)
        for cnd in cond:
            q = q.where(cnd)
        u, b = db.execute(q).one()
        return int(u), int(b)

    t_used, t_billed = agg(UsageDaily.day == today.isoformat())
    m_used, m_billed = agg(UsageDaily.day >= m0.isoformat())
    l_used, l_billed = agg()
    return {"today": t_used, "today_billed": t_billed, "month": m_used, "month_billed": m_billed,
            "lifetime": l_used, "lifetime_billed": l_billed, "today_date": today.isoformat(),
            "month_start": m0.isoformat(), "calendar": settings.stats_calendar, "timezone": settings.stats_timezone}


def hourly_series(db: Session, rid: int | None, hours: int = 24, ts: int | None = None) -> list[dict]:
    ts = ts or now_ms()
    end = hour_start(ts)
    start = end - (hours - 1) * 3_600_000
    q = _scope(select(UsageHourly.hour_ms, func.sum(UsageHourly.used_bytes)), UsageHourly, rid)
    rows = dict(db.execute(q.where(UsageHourly.hour_ms >= start).group_by(UsageHourly.hour_ms)).all())
    out, h = [], start
    while h <= end:
        out.append({"t": h, "bytes": int(rows.get(h, 0) or 0)})
        h += 3_600_000
    # DST-safe re-alignment is unnecessary for fixed-offset zones; for others buckets still sum correctly
    return out


def daily_series(db: Session, rid: int | None, days: int = 30, ts: int | None = None,
                 client_id: int | None = None) -> list[dict]:
    today = local_today(ts)
    first = today - timedelta(days=days - 1)
    q = select(UsageDaily.day, func.sum(UsageDaily.used_bytes), func.sum(UsageDaily.billed_bytes))
    q = _scope(q, UsageDaily, rid)
    if client_id is not None:
        q = q.where(UsageDaily.client_id == client_id)
    rows = {d: (int(u or 0), int(b or 0)) for d, u, b in
            db.execute(q.where(UsageDaily.day >= first.isoformat()).group_by(UsageDaily.day)).all()}
    out = []
    for i in range(days):
        d = (first + timedelta(days=i)).isoformat()
        u, b = rows.get(d, (0, 0))
        out.append({"day": d, "bytes": u, "billed": b})
    return out


def client_report(db: Session, rid: int | None, start: str, end: str, limit: int = 500) -> list[dict]:
    q = select(UsageDaily.client_id, UsageDaily.email, UsageDaily.reseller_id,
               func.sum(UsageDaily.used_bytes), func.sum(UsageDaily.billed_bytes), func.count(UsageDaily.id))
    q = _scope(q, UsageDaily, rid).where(UsageDaily.day >= start, UsageDaily.day <= end)
    q = q.group_by(UsageDaily.client_id, UsageDaily.email, UsageDaily.reseller_id)
    q = q.order_by(func.sum(UsageDaily.used_bytes).desc()).limit(limit)
    return [{"client_id": cid, "email": e, "reseller_id": r, "used": int(u or 0), "billed": int(b or 0), "days": int(n)}
            for cid, e, r, u, b, n in db.execute(q).all()]
