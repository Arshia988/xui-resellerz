"""Online / offline status taken from the panel itself.

3x-ui keeps the list of clients that had traffic within its heartbeat window and exposes it as
`POST /panel/api/clients/onlines` (v3) or `POST /panel/api/inbounds/onlines` (v2), plus a map of the last
time each client was seen (`.../lastOnline`). A client is shown as online only if its panel email (or,
on the legacy API, the email of one of its per-inbound entries) is in that list. When the list could not be
fetched recently the status is reported as unknown (None) - never guessed from the account state.
"""
from __future__ import annotations

import asyncio
import logging

from ..config import settings
from ..models import Client, now_ms
from .xui import XUIError, get_xui

log = logging.getLogger("online")
state: dict = {"emails": set(), "last": {}, "updated_at": 0, "error": "", "ok": False}


def fresh() -> bool:
    return state["ok"] and now_ms() - state["updated_at"] <= max(3 * settings.online_interval, 30) * 1000


def emails_of(c: Client) -> list[str]:
    out = [c.email]
    out += [p.get("email") for p in c.lmap.values() if p.get("email") and p.get("email") != c.email]
    return out


def is_online(c: Client) -> bool | None:
    if not fresh():
        return None
    return any(e in state["emails"] for e in emails_of(c))


def last_seen(c: Client) -> int:
    vals = [int(c.last_online or 0)] + [int(state["last"].get(e, 0) or 0) for e in emails_of(c)]
    return max(vals)


async def refresh() -> dict:
    try:
        xui = await get_xui()
        emails = await xui.get_onlines()
        try:
            last = await xui.get_last_online()
        except XUIError:
            last = {}
        state.update(emails=emails, last=last or state["last"], updated_at=now_ms(), error="", ok=True)
    except Exception as e:  # noqa: BLE001
        state.update(error=str(e), ok=False)
        log.debug("online refresh failed: %s", e)
    return state


async def online_loop() -> None:
    await asyncio.sleep(2)
    while True:
        await refresh()
        await asyncio.sleep(max(5, settings.online_interval))
