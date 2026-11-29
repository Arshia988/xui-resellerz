"""Request schemas and the client-management routes shared by admin and reseller APIs.

`build_client_routes` registers identical endpoints on both routers; the only difference is the
`resolve` callable which enforces ownership (reseller -> only own clients, admin -> any client)."""
from __future__ import annotations

from typing import Callable, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Client
from ..services import clients as svc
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
    inbound_ids: list[int] | None = Field(None, max_length=50)


class PasswordIn(BaseModel):
    old_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


def filter_clients(rows: list[Client], search: str = "", status: str = "") -> list[Client]:
    s = (search or "").strip().lower()
    out = []
    for c in rows:
        if s and s not in c.username.lower() and s not in c.email.lower() and s not in (c.note or "").lower() \
                and s not in (c.sub_id or "").lower():
            continue
        if status:
            st = svc.status_of(c)
            if status == "near":
                if not svc.is_near(c):
                    continue
            elif status == "inactive":
                if st == "active":
                    continue
            elif st != status:
                continue
        out.append(c)
    return out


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
        c = await svc.edit(db, actor, owner, c, note=body.note, limit_ip=body.limit_ip, inbound_ids=body.inbound_ids)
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

    @router.get("/qr")
    async def qr(data: str, p=Depends(principal_dep)):
        return Response(qr_svg(data), media_type="image/svg+xml", headers={"Cache-Control": "no-store"})
