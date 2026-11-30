"""Periodic synchronisation of usage/state from 3x-ui into the local database.

Each run (under usage.exclusive(), so runs never overlap with each other or with counter resets):
  1. load our clients (with their usage_version)          - read BEFORE the panel snapshot
  2. read every client counter from the panel in one call
  3. per client: account the consumption delta (usage.account, optimistic lock), refresh the cache
  4. write daily/hourly usage rows and deduct usage-billed consumption from reseller credit
  5. pause / resume usage-billed clients whose reseller ran out of / got back credit
  6. commit everything in ONE transaction - on any error nothing (balance, history, baselines) is kept

3x-ui itself disables clients whose quota or time is exhausted (its traffic job), so expiry/quota
enforcement is native. For the legacy (v2) API a user attached to several inbounds has one entry per
inbound, so here we additionally enforce the *combined* quota across those entries.
"""
from __future__ import annotations

import asyncio
import logging
import time

from sqlalchemy import distinct

from ..config import settings
from ..db import SessionLocal
from ..models import Client, Reseller, now_ms
from . import ledger, usage
from .audit import SYSTEM, log
from .clients import apply_panel, ref_of
from .xui import XUIError, get_xui
from .xui.legacy import LegacyAdapter

log_ = logging.getLogger("sync")

state = {"last_run": 0, "last_ok": 0, "last_error": "", "duration_ms": 0, "clients": 0, "missing": 0,
         "panel_clients": 0, "mode": "", "accounted": 0, "billed": 0, "skipped": 0, "held": 0}


async def sync_once() -> dict:
    async with usage.exclusive():
        t0 = time.time()
        ts = now_ms()
        state["last_run"] = ts
        db = SessionLocal()
        try:
            xui = await get_xui()
            state["mode"] = xui.mode
            rows = db.query(Client).all()  # versions are read before the panel snapshot (see usage.py)
            panel = await xui.list_clients()
            state["panel_clients"] = len(panel)
            legacy = isinstance(xui, LegacyAdapter)
            rec = usage.Recorder(db, ts)
            missing = skipped = accounted = billed = 0
            for c in rows:
                if legacy:
                    pc = LegacyAdapter.aggregate(ref_of(c), panel)
                    if (pc is not None and len(c.lmap) > 1 and pc.total > 0 and pc.used >= pc.total
                            and pc.enable):
                        try:
                            await xui.update_client(ref_of(c), {"enable": False})
                            pc.enable = False
                            log_.info("combined quota reached, disabled %s", c.email)
                        except XUIError as e:
                            log_.warning("could not disable %s: %s", c.email, e)
                    cur = usage.counters_legacy(c, panel)
                else:
                    pc = panel.get(c.email)
                    cur = usage.counters_v3(c.email, pc)
                res = usage.account(db, c, cur, rec)
                if res is None:
                    skipped += 1
                else:
                    accounted += res[0]
                    billed += res[1]
                apply_panel(c, pc)
                if pc is None:
                    missing += 1
            per_reseller = dict(rec.per_reseller)
            rec.flush()
            held = await enforce_credit_hold(db, xui)
            db.commit()
            usage.record_rates(per_reseller, [r for (r,) in db.query(Reseller.id).all()], ts)
            state.update(last_ok=now_ms(), last_error="", clients=len(rows), missing=missing, skipped=skipped,
                         accounted=accounted, billed=billed, held=held)
        except Exception as e:  # noqa: BLE001
            db.rollback()
            state["last_error"] = str(e)
            log_.warning("sync failed: %s", e)
        finally:
            db.close()
            state["duration_ms"] = int((time.time() - t0) * 1000)
        return dict(state)


async def enforce_credit_hold(db, xui) -> int:
    """Pause usage-billed clients of resellers with credit <= 0, resume them once credit is positive."""
    held = 0
    rids = [r for (r,) in db.query(distinct(Client.reseller_id)).filter(Client.billing == "usage",
                                                                          Client.reseller_id.isnot(None)).all()]
    for rid in rids:
        bal = ledger.balance(db, rid)
        empty = settings.usage_hold_on_empty and bal <= 0
        rows = db.query(Client).filter(Client.reseller_id == rid, Client.billing == "usage").all()
        changed = 0
        for c in rows:
            if empty and not c.credit_hold:
                try:
                    if c.enable and not c.locked:
                        await xui.update_client(ref_of(c), {"enable": False})
                    c.credit_hold, c.panel_enable = True, False
                    changed += 1
                except XUIError as e:
                    log_.warning("credit hold: could not pause %s: %s", c.email, e)
            elif not empty and c.credit_hold:
                try:
                    target = bool(c.enable) and not c.locked
                    if target:
                        await xui.update_client(ref_of(c), {"enable": True})
                    c.credit_hold, c.panel_enable = False, target
                    changed += 1
                except XUIError as e:
                    log_.warning("credit hold: could not resume %s: %s", c.email, e)
            if c.credit_hold:
                held += 1
        if changed:
            log(db, SYSTEM, "reseller.credit_hold" if empty else "reseller.credit_release", f"reseller:{rid}",
                {"clients": changed, "balance": bal}, reseller_id=rid)
    return held


async def sync_loop() -> None:
    await asyncio.sleep(3)
    while True:
        await sync_once()
        await asyncio.sleep(max(10, settings.sync_interval))


# ---------------- HWID device counts (v3.7+) ----------------
hwid_state = {"last_run": 0, "supported": None, "checked": 0, "error": ""}


async def hwid_refresh(limit_concurrency: int = 4) -> dict:
    hwid_state["last_run"] = now_ms()
    try:
        xui = await get_xui()
        sup = await xui.hwid_supported()
        hwid_state["supported"] = sup
        if not sup:
            return hwid_state
        db = SessionLocal()
        try:
            rows = db.query(Client).filter(Client.panel_state == "ok").all()
            sem = asyncio.Semaphore(limit_concurrency)

            async def one(c):
                async with sem:
                    try:
                        items = await xui.list_hwids(ref_of(c))
                        return c, sum(1 for d in items if not d.get("blocked"))
                    except XUIError:
                        return c, None

            results = await asyncio.gather(*(one(c) for c in rows))
            ts = now_ms()
            for c, n in results:
                if n is not None:
                    c.hwid_count, c.hwid_synced_at = n, ts
            db.commit()
            hwid_state.update(checked=sum(1 for _, n in results if n is not None), error="")
        finally:
            db.close()
    except Exception as e:  # noqa: BLE001
        hwid_state["error"] = str(e)
    return hwid_state


async def hwid_loop() -> None:
    await asyncio.sleep(20)
    while True:
        if settings.hwid_sync_interval > 0:
            await hwid_refresh()
        await asyncio.sleep(max(60, settings.hwid_sync_interval or 600))
