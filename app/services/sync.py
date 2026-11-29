"""Periodic synchronisation of usage/state from 3x-ui into the local cache.

3x-ui itself disables clients whose quota or time is exhausted (its traffic job), so expiry/quota
enforcement is native. For the legacy (v2) API a user attached to several inbounds has one entry per
inbound, so here we additionally enforce the *combined* quota across those entries."""
from __future__ import annotations

import asyncio
import logging
import time

from ..config import settings
from ..db import SessionLocal
from ..models import Client, now_ms
from .clients import apply_panel, ref_of
from .xui import XUIError, get_xui
from .xui.legacy import LegacyAdapter

log = logging.getLogger("sync")

state = {"last_run": 0, "last_ok": 0, "last_error": "", "duration_ms": 0, "clients": 0, "missing": 0,
         "panel_clients": 0, "mode": ""}
_sync_lock = asyncio.Lock()


async def sync_once() -> dict:
    async with _sync_lock:
        t0 = time.time()
        state["last_run"] = now_ms()
        db = SessionLocal()
        try:
            xui = await get_xui()
            state["mode"] = xui.mode
            panel = await xui.list_clients()
            state["panel_clients"] = len(panel)
            rows = db.query(Client).all()
            missing = 0
            for c in rows:
                if isinstance(xui, LegacyAdapter):
                    pc = LegacyAdapter.aggregate(ref_of(c), panel)
                    if (pc is not None and len(c.lmap) > 1 and pc.total > 0 and pc.used >= pc.total
                            and pc.enable):
                        try:
                            await xui.update_client(ref_of(c), {"enable": False})
                            pc.enable = False
                            log.info("combined quota reached, disabled %s", c.email)
                        except XUIError as e:
                            log.warning("could not disable %s: %s", c.email, e)
                else:
                    pc = panel.get(c.email)
                apply_panel(c, pc)
                if pc is None:
                    missing += 1
            db.commit()
            state.update(last_ok=now_ms(), last_error="", clients=len(rows), missing=missing)
        except Exception as e:  # noqa: BLE001
            db.rollback()
            state["last_error"] = str(e)
            log.warning("sync failed: %s", e)
        finally:
            db.close()
            state["duration_ms"] = int((time.time() - t0) * 1000)
        return dict(state)


async def sync_loop() -> None:
    await asyncio.sleep(3)
    while True:
        await sync_once()
        await asyncio.sleep(max(15, settings.sync_interval))
