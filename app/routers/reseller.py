"""Reseller API (/api/r). Every query is scoped by reseller_id of the authenticated reseller."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import ActivityLog, Client, CreditLog, Reseller, now_ms
from ..security import (RESELLER_COOKIE, _DUMMY_HASH, client_ip, current_reseller, hash_password, make_token,
                        require_csrf, set_session_cookie, throttle, ip_throttle, verify_password)
from ..services import clients as svc
from ..services import usage
from ..services.audit import Actor, log
from ..services.xui import XUIError, get_xui
from .common import (CreateIn, LoginIn, PasswordIn, build_client_routes, build_stats, credit_info, features,
                     filter_clients, paginate, report_range, sort_clients)

router = APIRouter(prefix="/api/r", tags=["reseller"])


def actor_of(request: Request, r: Reseller) -> Actor:
    return Actor("reseller", r.id, r.username, client_ip(request))


def resolve(request: Request, db: Session, r: Reseller, cid: int):
    c = db.query(Client).filter(Client.id == cid, Client.reseller_id == r.id).first()
    if not c:  # same answer for "not found" and "belongs to someone else"
        raise HTTPException(404, "کاربر یافت نشد")
    return actor_of(request, r), r, c


def reseller_out(r: Reseller, db: Session) -> dict:
    return {
        "id": r.id, "username": r.username, "name": r.name, "prefix": r.prefix, "credit": r.credit_bytes,
        "max_users": r.max_users, "max_days": r.max_days, "max_user_gb": r.max_user_gb,
        "allowed_inbounds": r.inbound_ids, "allow_refund": r.allow_refund, "can_delete": r.can_delete,
        "can_reset_traffic": r.can_reset_traffic, "expire_at": r.expire_at,
        "users": db.query(Client).filter(Client.reseller_id == r.id).count(), "brand": settings.brand_name,
    }


# ---------------- auth ----------------
@router.post("/auth/login")
async def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    require_csrf(request)
    ip = client_ip(request)
    key = f"r:{ip}:{body.username.lower()}"
    wait = throttle.check(key) or ip_throttle.check(ip)
    if wait:
        raise HTTPException(429, f"تلاش‌های ناموفق زیاد. {wait // 60 + 1} دقیقه دیگر تلاش کنید")
    r = db.query(Reseller).filter(Reseller.username == body.username.strip().lower()).first()
    ok = verify_password(body.password, r.password_hash if r else _DUMMY_HASH)
    if not r or not ok:
        throttle.fail(key)
        ip_throttle.fail(ip)
        raise HTTPException(401, "نام کاربری یا رمز عبور اشتباه است")
    if r.status != "active":
        raise HTTPException(403, "حساب نمایندگی شما مسدود شده است")
    if r.expire_at and r.expire_at < now_ms():
        raise HTTPException(403, "اعتبار زمانی حساب نمایندگی شما به پایان رسیده است")
    throttle.ok(key)
    r.last_login = now_ms()
    log(db, actor_of(request, r), "auth.login", r.username)
    db.commit()
    set_session_cookie(response, RESELLER_COOKIE, make_token("reseller", r.id, r.token_version), path="/api/r")
    return {"ok": True}


@router.post("/auth/logout")
async def logout(response: Response):
    response.delete_cookie(RESELLER_COOKIE, path="/api/r")
    return {"ok": True}


@router.get("/me")
async def me(r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    out = reseller_out(r, db)
    out["features"] = await features()
    return out


@router.post("/password")
async def change_password(body: PasswordIn, request: Request, response: Response,
                          r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    if not verify_password(body.old_password, r.password_hash):
        raise HTTPException(400, "رمز فعلی اشتباه است")
    r.password_hash = hash_password(body.new_password)
    r.token_version += 1
    log(db, actor_of(request, r), "auth.password", r.username)
    db.commit()
    set_session_cookie(response, RESELLER_COOKIE, make_token("reseller", r.id, r.token_version), path="/api/r")
    return {"ok": True}


# ---------------- dashboard ----------------
@router.get("/dashboard")
async def dashboard(r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    rows = db.query(Client).filter(Client.reseller_id == r.id).all()
    now = now_ms()
    counts = {k: 0 for k in ("active", "disabled", "expired", "depleted", "onhold", "missing", "locked")}
    near = []
    for c in rows:
        st = svc.status_of(c, now)
        counts[st] = counts.get(st, 0) + 1
        if svc.is_near(c, now):
            near.append(svc.client_out(c))
    near.sort(key=lambda x: (x["days_left"] if x["days_left"] is not None else 9e9))
    return {
        "total": len(rows), "counts": counts, "inactive": len(rows) - counts["active"],
        "allocated": sum(c.total_bytes for c in rows), "used": sum(c.used for c in rows),
        "credit": r.credit_bytes, "max_users": r.max_users, "near": near[:30],
        "online": sum(1 for c in rows if svc.online.is_online(c)),
    }


@router.get("/stats")
async def stats(r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    rows = db.query(Client).filter(Client.reseller_id == r.id).all()
    return build_stats(db, rows, r.id, credit_info(db, r.id, r.credit_bytes))


@router.get("/stats/live")
async def stats_live(r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    """Light endpoint polled by the dashboard every few seconds."""
    rows = db.query(Client).filter(Client.reseller_id == r.id).all()
    pres = [svc.online.is_online(c) for c in rows]
    summ = usage.usage_summary(db, r.id)
    return {"live": usage.live_rate(r.id), "online": sum(1 for o in pres if o is True),
            "offline": sum(1 for o in pres if o is False), "total": len(rows), "online_known": svc.online.fresh(),
            "today": summ["today"], "month": summ["month"], "credit": r.credit_bytes,
            "current_total": sum(c.used for c in rows)}


@router.get("/usage-report")
async def usage_report(days: int = Query(30, ge=1, le=366), r: Reseller = Depends(current_reseller),
                       db: Session = Depends(get_db)):
    start, end = report_range(days)
    names = {c.id: c.username for c in db.query(Client).filter(Client.reseller_id == r.id).all()}
    items = usage.client_report(db, r.id, start, end)
    for x in items:
        x["username"] = names.get(x["client_id"]) or x["email"]
        x["deleted"] = x["client_id"] not in names
    return {"from": start, "to": end, "items": items, "daily": usage.daily_series(db, r.id, days)}


@router.get("/inbounds")
async def inbounds(r: Reseller = Depends(current_reseller)):
    allowed = set(r.inbound_ids)
    try:
        ibs = await (await get_xui()).list_inbounds()
    except XUIError as e:
        raise HTTPException(502, f"خطای پنل ثنایی: {e}") from e
    return [{"id": i["id"], "remark": i["remark"], "protocol": i["protocol"], "port": i["port"],
             "enable": i["enable"]} for i in ibs if i["id"] in allowed]


# ---------------- clients ----------------
@router.get("/clients")
async def list_clients(search: str = "", status: str = "", sort: str = "new", dir: str = "", presence: str = "",
                       billing: str = "", page: int = 1, size: int = 25,
                       r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    rows = db.query(Client).filter(Client.reseller_id == r.id).order_by(Client.id.desc()).all()
    res = paginate(sort_clients(filter_clients(rows, search, status, presence, billing), sort, dir), page, size)
    res["items"] = [svc.client_out(c) for c in res["items"]]
    return res


@router.post("/clients")
async def create_client(body: CreateIn, request: Request, r: Reseller = Depends(current_reseller),
                        db: Session = Depends(get_db)):
    c = await svc.create(db, actor_of(request, r), r, username=body.username, gb=body.gb, days=body.days,
                         inbound_ids=body.inbound_ids, limit_ip=body.limit_ip,
                         start_on_first_use=body.start_on_first_use, note=body.note, limit_hwid=body.limit_hwid)
    return svc.client_out(c)


build_client_routes(router, current_reseller, resolve)


# ---------------- history ----------------
@router.get("/logs")
async def logs(page: int = 1, size: int = 50, r: Reseller = Depends(current_reseller), db: Session = Depends(get_db)):
    q = db.query(ActivityLog).filter(ActivityLog.reseller_id == r.id)
    total = q.count()
    size = max(1, min(200, size))
    items = q.order_by(ActivityLog.id.desc()).offset((max(1, page) - 1) * size).limit(size).all()
    return {"total": total, "items": [
        {"id": x.id, "actor": f"{x.actor_type}:{x.actor_name}" if x.actor_type != "reseller" else x.actor_name,
         "action": x.action, "target": x.target, "details": x.details, "ok": x.ok, "created_at": x.created_at,
         "ip": x.ip if x.actor_type == "reseller" else ""} for x in items]}


@router.get("/credit-logs")
async def credit_logs(page: int = 1, size: int = 50, r: Reseller = Depends(current_reseller),
                      db: Session = Depends(get_db)):
    q = db.query(CreditLog).filter(CreditLog.reseller_id == r.id)
    total = q.count()
    size = max(1, min(200, size))
    items = q.order_by(CreditLog.id.desc()).offset((max(1, page) - 1) * size).limit(size).all()
    return {"total": total, "items": [
        {"id": x.id, "delta": x.delta_bytes, "balance": x.balance_after, "reason": x.reason,
         "client": x.client_email, "created_at": x.created_at,
         "actor": "مدیر" if x.actor.startswith("admin") else ("سیستم" if x.actor.startswith("system") else "شما")}
        for x in items]}
