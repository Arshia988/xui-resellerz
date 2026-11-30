"""Request schemas and the client-management routes shared by admin and reseller APIs.

`build_client_routes` registers identical endpoints on both routers; the only difference is the
`resolve` callable which enforces ownership (reseller -> only own clients, admin -> any client)."""
from __future__ import annotations

from typing import Callable, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Client, CreditLog, now_ms
from ..services import clients as svc
from ..services import online as online_svc
from ..services import usage
from ..services.qr import qr_svg
from ..services.xui import XUIError, get_xui

MAX_GB = 100_000
MAX_DAYS = 3650


class CreateIn(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    gb: float = Field(ge=0, le=MAX_GB)
    days: int = Field(ge=0, le=MAX_DAYS)
    inbound_ids: list[int] = Field(min_length=1, max_length=50)
    limit_ip: int = Field(0, ge=0, le=1000)
    limit_hwid: int = Field(0, ge=0, le=svc.MAX_HWID)
    start_on_first_use: bool = False
    note: str = Field("", max_length=500)
    reseller_id: int | None = None  # admin only


class TrafficIn(BaseModel):
    mode: Literal["add", "set"] = "add"
    gb: float = Field(ge=-MAX_GB, le=MAX_GB)


class ExpiryIn(BaseModel):
    mode: Literal["add", "set"] = "add"
    days: int = Field(ge=-MAX_DAYS, le=MAX_DAYS)
    start_on_first_use: bool = False


class RenewIn(BaseModel):
    gb: float = Field(ge=0, le=MAX_GB)
    days: int = Field(ge=0, le=MAX_DAYS)
    start_on_first_use: bool = False


class EnableIn(BaseModel):
    enable: bool


class EditIn(BaseModel):
    note: str | None = Field(None, max_length=500)
    limit_ip: int | None = Field(None, ge=0, le=1000)
    limit_hwid: int | None = Field(None, ge=0, le=svc.MAX_HWID)
    inbound_ids: list[int] | None = Field(None, max_length=50)


class PasswordIn(BaseModel):
    old_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


def _matches_status(c: Client, status: str) -> bool:
    st = svc.status_of(c)
    if status in ("online", "offline"):
        on = online_svc.is_online(c)
        return on is not None and on == (status == "online")
    if status == "usage":
        return c.billing == "usage"
    if status == "near":
        return svc.is_near(c)
    if status == "inactive":
        return st != "active"
    if status == "hwid_full":
        return bool(c.limit_hwid) and (c.hwid_count or 0) >= c.limit_hwid
    return st == status


def filter_clients(rows: list[Client], search: str = "", status: str = "", presence: str = "",
                   billing: str = "") -> list[Client]:
    """search: username / panel email / note / subId; status: account state (see _matches_status);
    presence: online | offline (independent of status, so e.g. "active + offline" can be combined);
    billing: usage | alloc."""
    s = (search or "").strip().lower()
    out = []
    for c in rows:
        if s and s not in c.username.lower() and s not in c.email.lower() and s not in (c.note or "").lower() \
                and s not in (c.sub_id or "").lower():
            continue
        if status and not _matches_status(c, status):
            continue
        if presence in ("online", "offline") and not _matches_status(c, presence):
            continue
        if billing in ("usage", "alloc") and (c.billing or "alloc") != billing:
            continue
        out.append(c)
    return out


_INF = float("inf")
# key -> (ascending key function, default direction). Unknown / unlimited values sort last in the default direction.
SORTS: dict[str, tuple[Callable[[Client], object], str]] = {
    "new": (lambda c: c.id or 0, "desc"),
    "name": (lambda c: c.username, "asc"),
    "usage": (lambda c: c.used, "desc"),
    "total": (lambda c: c.total_bytes if c.total_bytes > 0 else _INF, "desc"),
    "remaining": (lambda c: (c.total_bytes - c.used) if c.total_bytes > 0 else _INF, "asc"),
    "expiry": (lambda c: c.expiry_ms if c.expiry_ms > 0 else _INF, "asc"),
    "online": (lambda c: (1 if online_svc.is_online(c) else 0, online_svc.last_seen(c)), "desc"),
    "devices": (lambda c: c.hwid_count if (c.hwid_count or 0) >= 0 else -1, "desc"),
}


def sort_clients(rows: list[Client], sort: str, direction: str = "") -> list[Client]:
    key, default = SORTS.get(sort, SORTS["new"])
    d = direction if direction in ("asc", "desc") else default
    return sorted(rows, key=key, reverse=(d == "desc"))


def build_stats(db: Session, rows: list[Client], rid: int | None, credit: dict | None) -> dict:
    """Dashboard statistics for one reseller (rid), the admin-owned clients (rid=0) or everything (None)."""
    now = now_ms()
    by_status: dict[str, int] = {}
    on = off = 0
    for c in rows:
        st = svc.status_of(c, now)
        by_status[st] = by_status.get(st, 0) + 1
        o = online_svc.is_online(c)
        if o is True:
            on += 1
        elif o is False:
            off += 1
    active = by_status.get("active", 0)
    out = {
        "counts": {"total": len(rows), "active": active, "inactive": len(rows) - active, "by_status": by_status,
                   "online": on, "offline": off, "online_known": online_svc.fresh(),
                   "near": sum(1 for c in rows if svc.is_near(c, now)),
                   "usage_billed": sum(1 for c in rows if c.billing == "usage")},
        "usage": {**usage.usage_summary(db, rid, now), "current_total": sum(c.used for c in rows),
                  "allocated_to_users": sum(c.total_bytes for c in rows)},
        "live": usage.live_rate(rid),
        "hourly": usage.hourly_series(db, rid, 24, now),
        "daily": usage.daily_series(db, rid, 30, now),
        "online_updated_at": online_svc.state["updated_at"],
        "sync_interval": settings.sync_interval, "online_interval": settings.online_interval,
    }
    if credit is not None:
        out["credit"] = credit
    return out


def credit_info(db: Session, rid: int | None, balance: int) -> dict:
    """granted = everything the admin charged (initial + top-ups - deductions); spent = granted - balance."""
    q = db.query(func.coalesce(func.sum(CreditLog.delta_bytes), 0)).filter(
        CreditLog.reason.in_(("admin_initial", "admin_add", "admin_sub")))
    u = db.query(func.coalesce(func.sum(CreditLog.delta_bytes), 0)).filter(CreditLog.reason == "usage")
    if rid is not None:
        q = q.filter(CreditLog.reseller_id == rid)
        u = u.filter(CreditLog.reseller_id == rid)
    granted = int(q.scalar() or 0)
    return {"balance": int(balance), "granted": granted, "spent": max(0, granted - int(balance)),
            "usage_charged": -int(u.scalar() or 0)}


async def features() -> dict:
    try:
        xui = await get_xui()
        return {"mode": xui.mode, "hwid": await xui.hwid_supported(), "panel_ok": True}
    except XUIError as e:
        return {"mode": "", "hwid": False, "panel_ok": False, "error": str(e)}


def report_range(days: int) -> tuple[str, str]:
    from datetime import timedelta

    end = usage.local_today()
    return (end - timedelta(days=max(1, days) - 1)).isoformat(), end.isoformat()


def paginate(items: list, page: int, size: int) -> dict:
    size = max(1, min(200, size))
    page = max(1, page)
    total = len(items)
    return {"total": total, "page": page, "size": size, "items": items[(page - 1) * size: page * size]}


def build_client_routes(router: APIRouter, principal_dep: Callable, resolve: Callable) -> None:
    """resolve(request, db, principal, client_id) -> (actor, owner_reseller_or_None, client)"""

    @router.get("/clients/{cid}")
    async def client_detail(cid: int, request: Request, db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        pc = await svc.live(db, c)
        links: list[str] = []
        link_error = ""
        if pc is not None:
            try:
                links = await (await get_xui()).get_links(svc.ref_of(c))
            except XUIError as e:
                link_error = str(e)
        out = svc.client_out(c, owner.username if owner else None)
        out.update(links=links, link_error=link_error, live=pc is not None)
        return out

    @router.post("/clients/{cid}/traffic")
    async def client_traffic(cid: int, body: TrafficIn, request: Request, db: Session = Depends(get_db),
                             p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.change_traffic(db, actor, owner, c, body.mode, body.gb)
        return svc.client_out(c)

    @router.post("/clients/{cid}/expiry")
    async def client_expiry(cid: int, body: ExpiryIn, request: Request, db: Session = Depends(get_db),
                            p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.change_expiry(db, actor, owner, c, body.mode, body.days, body.start_on_first_use)
        return svc.client_out(c)

    @router.post("/clients/{cid}/renew")
    async def client_renew(cid: int, body: RenewIn, request: Request, db: Session = Depends(get_db),
                           p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.renew(db, actor, owner, c, body.gb, body.days, body.start_on_first_use)
        return svc.client_out(c)

    @router.post("/clients/{cid}/enable")
    async def client_enable(cid: int, body: EnableIn, request: Request, db: Session = Depends(get_db),
                            p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.set_enable(db, actor, owner, c, body.enable)
        return svc.client_out(c)

    @router.post("/clients/{cid}/reset")
    async def client_reset(cid: int, request: Request, db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.reset_traffic(db, actor, owner, c)
        return svc.client_out(c)

    @router.post("/clients/{cid}/edit")
    async def client_edit(cid: int, body: EditIn, request: Request, db: Session = Depends(get_db),
                          p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.edit(db, actor, owner, c, note=body.note, limit_ip=body.limit_ip, inbound_ids=body.inbound_ids,
                           limit_hwid=body.limit_hwid)
        return svc.client_out(c)

    @router.post("/clients/{cid}/regenerate")
    async def client_regen(cid: int, request: Request, db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        c = await svc.regenerate(db, actor, owner, c)
        return svc.client_out(c)

    @router.delete("/clients/{cid}")
    async def client_delete(cid: int, request: Request, db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        refunded = await svc.delete(db, actor, owner, c)
        return {"ok": True, "refunded": refunded}

    @router.get("/clients/{cid}/devices")
    async def client_devices(cid: int, request: Request, db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        return await svc.devices(db, c)

    @router.delete("/clients/{cid}/devices/{hid}")
    async def client_device_delete(cid: int, hid: int, request: Request, db: Session = Depends(get_db),
                                   p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        return await svc.remove_device(db, actor, owner, c, hid)

    @router.delete("/clients/{cid}/devices")
    async def client_devices_clear(cid: int, request: Request, db: Session = Depends(get_db),
                                   p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        return await svc.remove_device(db, actor, owner, c, None)

    @router.get("/clients/{cid}/usage")
    async def client_usage(cid: int, request: Request, days: int = Query(30, ge=1, le=180),
                           db: Session = Depends(get_db), p=Depends(principal_dep)):
        actor, owner, c = resolve(request, db, p, cid)
        # a reseller only sees consumption recorded while the client belonged to them
        scope = owner.id if (actor.type == "reseller" and owner is not None) else None
        series = usage.daily_series(db, scope, days, client_id=c.id)
        return {"daily": series, "total": sum(x["bytes"] for x in series), "billing": c.billing}

    @router.get("/qr")
    async def qr(data: str = Query(max_length=4000), p=Depends(principal_dep)):
        return Response(qr_svg(data), media_type="image/svg+xml", headers={"Cache-Control": "no-store"})
