"""Super-admin API, mounted under <ADMIN_PATH>/api so it is separated from the reseller API."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import ActivityLog, Admin, Client, CreditLog, Reseller, now_ms
from ..security import (ADMIN_COOKIE, _DUMMY_HASH, client_ip, current_admin, hash_password, ip_throttle,
                        make_token, require_csrf, set_session_cookie, throttle, verify_password)
from ..services import clients as svc
from ..services import sync as sync_svc
from ..services.audit import Actor, log
from ..services.xui import XUIError, get_xui, reset_xui
from .common import CreateIn, LoginIn, PasswordIn, build_client_routes, filter_clients, paginate

router = APIRouter(prefix=settings.admin_path + "/api", tags=["admin"])
PREFIX_RE = re.compile(r"^[a-z0-9]{2,10}$")
RUSER_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")


def actor_of(request: Request, a: Admin) -> Actor:
    return Actor("admin", a.id, a.username, client_ip(request))


def resolve(request: Request, db: Session, a: Admin, cid: int):
    c = db.get(Client, cid)
    if not c:
        raise HTTPException(404, "کاربر یافت نشد")
    owner = db.get(Reseller, c.reseller_id) if c.reseller_id else None
    return actor_of(request, a), owner, c


def get_reseller(db: Session, rid: int) -> Reseller:
    r = db.get(Reseller, rid)
    if not r:
        raise HTTPException(404, "نماینده یافت نشد")
    return r


def reseller_stats(db: Session, r: Reseller) -> dict:
    rows = db.query(Client).filter(Client.reseller_id == r.id).all()
    now = now_ms()
    active = sum(1 for c in rows if svc.status_of(c, now) == "active")
    return {
        "id": r.id, "username": r.username, "name": r.name, "prefix": r.prefix, "status": r.status,
        "credit": r.credit_bytes, "max_users": r.max_users, "max_days": r.max_days, "max_user_gb": r.max_user_gb,
        "allowed_inbounds": r.inbound_ids, "allow_refund": r.allow_refund, "can_delete": r.can_delete,
        "can_reset_traffic": r.can_reset_traffic, "expire_at": r.expire_at, "note": r.note or "",
        "created_at": r.created_at, "last_login": r.last_login,
        "users": len(rows), "active": active, "inactive": len(rows) - active,
        "expired": sum(1 for c in rows if svc.status_of(c, now) == "expired"),
        "allocated": sum(c.total_bytes for c in rows), "used": sum(c.used for c in rows),
        "spent": -sum(x.delta_bytes for x in db.query(CreditLog).filter(CreditLog.reseller_id == r.id,
                                                                          CreditLog.delta_bytes < 0,
                                                                          ~CreditLog.reason.like("admin%")).all()),
    }


# ---------------- auth ----------------
@router.post("/auth/login")
async def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    require_csrf(request)
    ip = client_ip(request)
    key = f"a:{ip}:{body.username.lower()}"
    wait = throttle.check(key) or ip_throttle.check(ip)
    if wait:
        raise HTTPException(429, f"تلاش‌های ناموفق زیاد. {wait // 60 + 1} دقیقه دیگر تلاش کنید")
    a = db.query(Admin).filter(Admin.username == body.username.strip()).first()
    ok = verify_password(body.password, a.password_hash if a else _DUMMY_HASH)
    if not a or not ok:
        throttle.fail(key)
        ip_throttle.fail(ip)
        db.add(ActivityLog(actor_type="system", actor_name="-", action="admin.login_failed", target=body.username[:64],
                           ip=ip, ok=False))
        db.commit()
        raise HTTPException(401, "نام کاربری یا رمز عبور اشتباه است")
    throttle.ok(key)
    a.last_login = now_ms()
    log(db, actor_of(request, a), "auth.login", a.username)
    db.commit()
    set_session_cookie(response, ADMIN_COOKIE, make_token("admin", a.id, a.token_version), path=settings.admin_path)
    return {"ok": True}


@router.post("/auth/logout")
async def logout(response: Response):
    response.delete_cookie(ADMIN_COOKIE, path=settings.admin_path)
    return {"ok": True}


@router.get("/me")
async def me(a: Admin = Depends(current_admin)):
    return {"id": a.id, "username": a.username, "brand": settings.brand_name}


@router.post("/password")
async def change_password(body: PasswordIn, request: Request, response: Response, a: Admin = Depends(current_admin),
                          db: Session = Depends(get_db)):
    if not verify_password(body.old_password, a.password_hash):
        raise HTTPException(400, "رمز فعلی اشتباه است")
    a.password_hash = hash_password(body.new_password)
    a.token_version += 1
    log(db, actor_of(request, a), "auth.password", a.username)
    db.commit()
    set_session_cookie(response, ADMIN_COOKIE, make_token("admin", a.id, a.token_version), path=settings.admin_path)
    return {"ok": True}


# ---------------- dashboard / status ----------------
@router.get("/dashboard")
async def dashboard(a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    rows = db.query(Client).all()
    now = now_ms()
    counts: dict[str, int] = {}
    for c in rows:
        st = svc.status_of(c, now)
        counts[st] = counts.get(st, 0) + 1
    resellers = [reseller_stats(db, r) for r in db.query(Reseller).order_by(Reseller.id).all()]
    return {
        "clients": len(rows), "counts": counts, "allocated": sum(c.total_bytes for c in rows),
        "used": sum(c.used for c in rows), "resellers": resellers,
        "reseller_count": len(resellers), "active_resellers": sum(1 for r in resellers if r["status"] == "active"),
        "credit_total": sum(r["credit"] for r in resellers), "sync": sync_svc.state,
        "near": sum(1 for c in rows if svc.is_near(c, now)),
    }


@router.get("/status")
async def status(a: Admin = Depends(current_admin)):
    info = {"xui_url": settings.xui_url, "configured_mode": settings.xui_api_mode,
            "sub_base_url": settings.sub_base_url, "sync": sync_svc.state, "ok": False}
    try:
        xui = await get_xui()
        info.update(await xui.ping())
        info["ok"] = True
    except XUIError as e:
        info["error"] = str(e)
    return info


@router.post("/sync")
async def sync_now(a: Admin = Depends(current_admin)):
    return await sync_svc.sync_once()


@router.post("/reconnect")
async def reconnect(a: Admin = Depends(current_admin)):
    await reset_xui()
    return await status(a)


@router.get("/inbounds")
async def inbounds(a: Admin = Depends(current_admin)):
    try:
        return await (await get_xui()).list_inbounds()
    except XUIError as e:
        raise HTTPException(502, f"خطای پنل ثنایی: {e}") from e


# ---------------- resellers ----------------
class ResellerIn(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=8, max_length=128)
    name: str = Field("", max_length=128)
    prefix: str = Field(min_length=2, max_length=10)
    credit_gb: float = Field(0, ge=0, le=10_000_000)
    max_users: int = Field(0, ge=0, le=1_000_000)
    max_days: int = Field(0, ge=0, le=3650)
    max_user_gb: int = Field(0, ge=0, le=100_000)
    allowed_inbounds: list[int] = Field(default_factory=list)
    allow_refund: bool = True
    can_delete: bool = True
    can_reset_traffic: bool = False
    expire_at: int = 0
    note: str = Field("", max_length=1000)


class ResellerUpdate(BaseModel):
    name: str | None = Field(None, max_length=128)
    max_users: int | None = Field(None, ge=0, le=1_000_000)
    max_days: int | None = Field(None, ge=0, le=3650)
    max_user_gb: int | None = Field(None, ge=0, le=100_000)
    allowed_inbounds: list[int] | None = None
    allow_refund: bool | None = None
    can_delete: bool | None = None
    can_reset_traffic: bool | None = None
    expire_at: int | None = None
    note: str | None = Field(None, max_length=1000)


class CreditIn(BaseModel):
    gb: float = Field(ge=-10_000_000, le=10_000_000)
    reason: str = Field("", max_length=200)


class StatusIn(BaseModel):
    status: str = Field(pattern="^(active|suspended)$")
    lock_clients: bool = False


class NewPasswordIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)


@router.get("/resellers")
async def list_resellers(a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    return [reseller_stats(db, r) for r in db.query(Reseller).order_by(Reseller.id).all()]


@router.post("/resellers")
async def create_reseller(body: ResellerIn, request: Request, a: Admin = Depends(current_admin),
                          db: Session = Depends(get_db)):
    username, prefix = body.username.strip().lower(), body.prefix.strip().lower()
    if not RUSER_RE.match(username):
        raise HTTPException(400, "نام کاربری نماینده نامعتبر است (حروف کوچک انگلیسی، عدد، _ . -)")
    if not PREFIX_RE.match(prefix):
        raise HTTPException(400, "پیشوند باید ۲ تا ۱۰ کاراکتر حروف کوچک انگلیسی یا عدد باشد")
    if db.query(Reseller).filter((Reseller.username == username) | (Reseller.prefix == prefix)).first():
        raise HTTPException(400, "نام کاربری یا پیشوند تکراری است")
    r = Reseller(username=username, password_hash=hash_password(body.password), name=body.name, prefix=prefix,
                 credit_bytes=0, max_users=body.max_users, max_days=body.max_days, max_user_gb=body.max_user_gb,
                 allow_refund=body.allow_refund, can_delete=body.can_delete, can_reset_traffic=body.can_reset_traffic,
                 expire_at=body.expire_at, note=body.note)
    r.inbound_ids = body.allowed_inbounds
    db.add(r)
    db.flush()
    actor = actor_of(request, a)
    if body.credit_gb:
        amount = svc.gb_to_bytes(body.credit_gb)
        r.credit_bytes = amount
        db.add(CreditLog(reseller_id=r.id, delta_bytes=amount, balance_after=amount, reason="admin_initial",
                         actor=actor.label))
    log(db, actor, "reseller.create", username, {"credit_gb": body.credit_gb, "inbounds": body.allowed_inbounds},
        reseller_id=r.id)
    db.commit()
    return reseller_stats(db, r)


@router.get("/resellers/{rid}")
async def reseller_detail(rid: int, a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    return reseller_stats(db, get_reseller(db, rid))


@router.put("/resellers/{rid}")
async def update_reseller(rid: int, body: ResellerUpdate, request: Request, a: Admin = Depends(current_admin),
                          db: Session = Depends(get_db)):
    r = get_reseller(db, rid)
    data = body.model_dump(exclude_none=True)
    if "allowed_inbounds" in data:
        r.inbound_ids = data.pop("allowed_inbounds")
    for k, v in data.items():
        setattr(r, k, v)
    log(db, actor_of(request, a), "reseller.update", r.username, body.model_dump(exclude_none=True), reseller_id=r.id)
    db.commit()
    return reseller_stats(db, r)


@router.post("/resellers/{rid}/credit")
async def adjust_credit(rid: int, body: CreditIn, request: Request, a: Admin = Depends(current_admin),
                        db: Session = Depends(get_db)):
    r = get_reseller(db, rid)
    amount = svc.gb_to_bytes(body.gb)
    async with svc.lock_for(r.id):
        db.refresh(r)
        if r.credit_bytes + amount < 0:
            raise HTTPException(400, "موجودی نماینده نمی‌تواند منفی شود")
        actor = actor_of(request, a)
        r.credit_bytes += amount
        db.add(CreditLog(reseller_id=r.id, delta_bytes=amount, balance_after=r.credit_bytes,
                         reason="admin_add" if amount >= 0 else "admin_sub", client_email=body.reason[:128],
                         actor=actor.label))
        log(db, actor, "reseller.credit", r.username, {"gb": body.gb, "reason": body.reason}, reseller_id=r.id)
        db.commit()
    return reseller_stats(db, r)


@router.post("/resellers/{rid}/status")
async def set_status(rid: int, body: StatusIn, request: Request, a: Admin = Depends(current_admin),
                     db: Session = Depends(get_db)):
    r = get_reseller(db, rid)
    actor = actor_of(request, a)
    r.status = body.status
    if body.status == "suspended":
        r.token_version += 1  # kill active sessions
    log(db, actor, "reseller." + body.status, r.username, {"lock_clients": body.lock_clients}, reseller_id=r.id)
    db.commit()
    changed = 0
    if body.status == "suspended" and body.lock_clients:
        changed = await svc.bulk_lock(db, actor, r, True)
    elif body.status == "active":
        changed = await svc.bulk_lock(db, actor, r, False)
    out = reseller_stats(db, r)
    out["clients_changed"] = changed
    return out


@router.post("/resellers/{rid}/password")
async def set_password(rid: int, body: NewPasswordIn, request: Request, a: Admin = Depends(current_admin),
                       db: Session = Depends(get_db)):
    r = get_reseller(db, rid)
    r.password_hash = hash_password(body.password)
    r.token_version += 1
    log(db, actor_of(request, a), "reseller.password", r.username, reseller_id=r.id)
    db.commit()
    return {"ok": True}


@router.delete("/resellers/{rid}")
async def delete_reseller(rid: int, request: Request, delete_clients: bool = False,
                          a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    r = get_reseller(db, rid)
    actor = actor_of(request, a)
    rows = db.query(Client).filter(Client.reseller_id == r.id).all()
    deleted = failed = 0
    if delete_clients:
        for c in rows:
            try:
                await svc.delete(db, actor, r, c)
                deleted += 1
            except HTTPException:
                failed += 1
        if failed:
            raise HTTPException(502, f"{failed} کاربر روی پنل حذف نشد؛ نماینده حذف نشد. دوباره تلاش کنید")
    else:
        for c in rows:  # keep clients on the panel, managed by admin only
            c.reseller_id = None
    log(db, actor, "reseller.delete", r.username, {"delete_clients": delete_clients, "deleted": deleted})
    db.query(CreditLog).filter(CreditLog.reseller_id == r.id).delete()
    db.delete(r)
    db.commit()
    return {"ok": True, "deleted_clients": deleted, "detached_clients": 0 if delete_clients else len(rows)}


# ---------------- clients (all) ----------------
class TransferIn(BaseModel):
    reseller_id: int | None = None


class ImportIn(BaseModel):
    email: str = Field(min_length=1, max_length=128)
    reseller_id: int | None = None
    charge: bool = False


@router.get("/clients")
async def all_clients(search: str = "", status: str = "", reseller_id: int | None = None, page: int = 1,
                      size: int = 25, a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    q = db.query(Client)
    if reseller_id is not None:
        q = q.filter(Client.reseller_id == (reseller_id or None)) if reseller_id else q.filter(Client.reseller_id.is_(None))
    rows = q.order_by(Client.id.desc()).all()
    names = {r.id: r.username for r in db.query(Reseller).all()}
    res = paginate(filter_clients(rows, search, status), page, size)
    res["items"] = [svc.client_out(c, names.get(c.reseller_id)) for c in res["items"]]
    return res


@router.post("/clients")
async def admin_create_client(body: CreateIn, request: Request, a: Admin = Depends(current_admin),
                              db: Session = Depends(get_db)):
    owner = get_reseller(db, body.reseller_id) if body.reseller_id else None
    c = await svc.create(db, actor_of(request, a), owner, username=body.username, gb=body.gb, days=body.days,
                         inbound_ids=body.inbound_ids, limit_ip=body.limit_ip,
                         start_on_first_use=body.start_on_first_use, note=body.note)
    return svc.client_out(c, owner.username if owner else None)


@router.post("/clients/{cid}/transfer")
async def transfer(cid: int, body: TransferIn, request: Request, a: Admin = Depends(current_admin),
                   db: Session = Depends(get_db)):
    c = db.get(Client, cid)
    if not c:
        raise HTTPException(404, "کاربر یافت نشد")
    new = get_reseller(db, body.reseller_id) if body.reseller_id else None
    if new and db.query(Client).filter(Client.reseller_id == new.id, Client.username == c.username,
                                       Client.id != c.id).first():
        raise HTTPException(400, "نماینده مقصد کاربری با همین نام دارد")
    old = c.reseller_id
    c.reseller_id = new.id if new else None
    log(db, actor_of(request, a), "client.transfer", c.email, {"from": old, "to": c.reseller_id},
        reseller_id=c.reseller_id or 0)
    db.commit()
    return svc.client_out(c, new.username if new else None)


@router.get("/panel-clients")
async def panel_clients(search: str = "", a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    """Clients that exist on 3x-ui but are not managed by this system (candidates for import)."""
    try:
        panel = await (await get_xui()).list_clients()
    except XUIError as e:
        raise HTTPException(502, f"خطای پنل ثنایی: {e}") from e
    managed = set()
    for c in db.query(Client).all():
        managed.add(c.email)
        for p in c.lmap.values():
            managed.add(p.get("email"))
    s = search.strip().lower()
    out = [{"email": pc.email, "total": pc.total, "used": pc.used, "expiry_ms": pc.expiry_ms, "enable": pc.enable,
            "inbound_ids": pc.inbound_ids, "sub_id": pc.sub_id}
           for pc in panel.values() if pc.email not in managed and (not s or s in pc.email.lower())]
    return out[:500]


@router.post("/import")
async def import_client(body: ImportIn, request: Request, a: Admin = Depends(current_admin),
                        db: Session = Depends(get_db)):
    owner = get_reseller(db, body.reseller_id) if body.reseller_id else None
    if db.query(Client).filter(Client.email == body.email).first():
        raise HTTPException(400, "این کاربر قبلاً در سیستم ثبت شده است")
    try:
        found = await (await get_xui()).find_client(body.email)
    except XUIError as e:
        raise HTTPException(502, f"خطای پنل ثنایی: {e}") from e
    if not found:
        raise HTTPException(404, "کاربر در پنل ثنایی یافت نشد")
    pc, lmap = found
    username = body.email.lower()
    if owner and username.startswith(owner.prefix + "_"):
        username = username[len(owner.prefix) + 1:]
    username = re.sub(r"[^a-z0-9_.-]", "_", username)[:32] or "user"
    if owner and db.query(Client).filter(Client.reseller_id == owner.id, Client.username == username).first():
        username = (username[:26] + "_" + str(now_ms())[-5:])
    actor = actor_of(request, a)
    c = Client(reseller_id=owner.id if owner else None, username=username, email=pc.email, sub_id=pc.sub_id,
               total_bytes=pc.total, expiry_ms=pc.expiry_ms, limit_ip=pc.limit_ip, enable=pc.enable,
               note=pc.comment)
    c.inbound_ids = pc.inbound_ids
    c.lmap = lmap or {}
    svc.apply_panel(c, pc)
    db.add(c)
    if owner and body.charge and pc.total > 0:
        owner.credit_bytes -= pc.total
        db.add(CreditLog(reseller_id=owner.id, delta_bytes=-pc.total, balance_after=owner.credit_bytes,
                         reason="admin_import", client_email=pc.email, actor=actor.label))
    log(db, actor, "client.import", pc.email, {"reseller_id": body.reseller_id, "charge": body.charge},
        reseller_id=owner.id if owner else 0)
    db.commit()
    return svc.client_out(c, owner.username if owner else None)


build_client_routes(router, current_admin, resolve)


# ---------------- logs ----------------
@router.get("/logs")
async def logs(reseller_id: int | None = None, action: str = "", actor_type: str = "", page: int = 1, size: int = 50,
               a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    q = db.query(ActivityLog)
    if reseller_id:
        q = q.filter(ActivityLog.reseller_id == reseller_id)
    if action:
        q = q.filter(ActivityLog.action.like(f"%{action[:40]}%"))
    if actor_type:
        q = q.filter(ActivityLog.actor_type == actor_type)
    total = q.count()
    size = max(1, min(200, size))
    items = q.order_by(ActivityLog.id.desc()).offset((max(1, page) - 1) * size).limit(size).all()
    return {"total": total, "items": [
        {"id": x.id, "actor_type": x.actor_type, "actor": x.actor_name, "reseller_id": x.reseller_id,
         "action": x.action, "target": x.target, "details": x.details, "ip": x.ip, "ok": x.ok,
         "created_at": x.created_at} for x in items]}


@router.get("/credit-logs")
async def credit_logs(reseller_id: int | None = None, page: int = 1, size: int = 50,
                      a: Admin = Depends(current_admin), db: Session = Depends(get_db)):
    q = db.query(CreditLog)
    if reseller_id:
        q = q.filter(CreditLog.reseller_id == reseller_id)
    total = q.count()
    size = max(1, min(200, size))
    items = q.order_by(CreditLog.id.desc()).offset((max(1, page) - 1) * size).limit(size).all()
    names = {r.id: r.username for r in db.query(Reseller).all()}
    return {"total": total, "items": [
        {"id": x.id, "reseller": names.get(x.reseller_id, x.reseller_id), "delta": x.delta_bytes,
         "balance": x.balance_after, "reason": x.reason, "client": x.client_email, "actor": x.actor,
         "created_at": x.created_at} for x in items]}


