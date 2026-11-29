"""Business logic for clients: every write goes to 3x-ui first, and only after the panel accepted it
is the local ownership/credit state committed. All reseller operations are serialised per reseller
with an asyncio lock so credit can never be double-spent."""
from __future__ import annotations

import asyncio
import re
from collections import defaultdict

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..config import DAY_MS, GB, settings
from ..models import Client, CreditLog, Reseller, now_ms
from .audit import Actor, log, log_now
from .xui import ClientRef, ClientSpec, PanelClient, XUIError, gen_sub_id, get_xui

USERNAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$")
_locks: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)


def lock_for(owner_id: int | None) -> asyncio.Lock:
    return _locks[int(owner_id or 0)]


def bad(msg: str, code: int = 400) -> HTTPException:
    return HTTPException(code, msg)


def gb_to_bytes(gb: float) -> int:
    return int(round(float(gb) * GB))


def fmt_gb(b: int) -> str:
    return f"{b / GB:.2f}GB"


# ---------------- helpers ----------------
def ref_of(c: Client) -> ClientRef:
    return ClientRef(email=c.email, sub_id=c.sub_id, inbound_ids=c.inbound_ids, lmap=c.lmap)


def spec_of(c: Client) -> ClientSpec:
    return ClientSpec(email=c.email, total_bytes=c.total_bytes, expiry_ms=c.expiry_ms, inbound_ids=c.inbound_ids,
                      sub_id=c.sub_id, limit_ip=c.limit_ip, enable=c.enable and not c.locked, comment=c.note or "")


def apply_panel(c: Client, pc: PanelClient | None) -> None:
    ts = now_ms()
    c.synced_at = ts
    if pc is None:
        c.panel_state = "missing"
        return
    c.panel_state = "ok"
    c.up, c.down = pc.up, pc.down
    c.total_bytes = pc.total
    c.expiry_ms = pc.expiry_ms
    c.panel_enable = pc.enable
    c.limit_ip = pc.limit_ip
    if pc.last_online:
        c.last_online = pc.last_online
    if pc.sub_id:
        c.sub_id = pc.sub_id
    if pc.inbound_ids and not c.lmap:
        c.inbound_ids = pc.inbound_ids


def status_of(c: Client, now: int | None = None) -> str:
    now = now or now_ms()
    if c.panel_state == "missing":
        return "missing"
    if c.locked:
        return "locked"
    if not c.enable:
        return "disabled"
    if c.total_bytes > 0 and c.used >= c.total_bytes:
        return "depleted"
    if c.expiry_ms > 0 and c.expiry_ms <= now:
        return "expired"
    if c.expiry_ms < 0:
        return "onhold"
    if not c.panel_enable:
        return "disabled"
    return "active"


def is_near(c: Client, now: int | None = None) -> bool:
    now = now or now_ms()
    if status_of(c, now) != "active":
        return False
    if c.total_bytes > 0 and c.used * 100 >= c.total_bytes * settings.near_traffic_percent:
        return True
    return bool(c.expiry_ms > 0 and c.expiry_ms - now <= settings.near_expiry_days * DAY_MS)


def client_out(c: Client, owner_name: str | None = None) -> dict:
    now = now_ms()
    remaining = max(0, c.total_bytes - c.used) if c.total_bytes > 0 else None
    if c.expiry_ms > 0:
        days_left = round((c.expiry_ms - now) / DAY_MS, 1)
    elif c.expiry_ms < 0:
        days_left = round(-c.expiry_ms / DAY_MS, 1)
    else:
        days_left = None
    return {
        "id": c.id, "username": c.username, "email": c.email, "sub_id": c.sub_id, "inbound_ids": c.inbound_ids,
        "total": c.total_bytes, "used": c.used, "up": c.up, "down": c.down, "remaining": remaining,
        "expiry_ms": c.expiry_ms, "days_left": days_left, "limit_ip": c.limit_ip, "enable": c.enable,
        "status": status_of(c, now), "near": is_near(c, now), "note": c.note or "", "created_at": c.created_at,
        "synced_at": c.synced_at, "last_online": c.last_online, "reseller_id": c.reseller_id,
        "reseller": owner_name, "sub_url": sub_url(c),
    }


def sub_url(c: Client) -> str:
    if settings.sub_base_url and c.sub_id:
        return settings.sub_base_url.rstrip("/") + "/" + c.sub_id
    return ""


def _ledger(db: Session, r: Reseller, delta: int, reason: str, email: str, actor: Actor) -> None:
    r.credit_bytes = int(r.credit_bytes) + int(delta)
    db.add(CreditLog(reseller_id=r.id, delta_bytes=int(delta), balance_after=r.credit_bytes, reason=reason,
                     client_email=email, actor=actor.label))


def charge(db: Session, r: Reseller | None, amount: int, reason: str, email: str, actor: Actor) -> None:
    if r is None or actor.type != "reseller" or amount <= 0:
        return
    if r.credit_bytes < amount:
        raise bad(f"اعتبار حجمی کافی نیست. موجودی: {fmt_gb(r.credit_bytes)} - موردنیاز: {fmt_gb(amount)}")
    _ledger(db, r, -amount, reason, email, actor)


def refund(db: Session, r: Reseller | None, amount: int, reason: str, email: str, actor: Actor) -> int:
    if r is None or actor.type != "reseller" or amount <= 0 or not r.allow_refund:
        return 0
    _ledger(db, r, amount, reason, email, actor)
    return amount


def precheck_credit(r: Reseller | None, amount: int, actor: Actor) -> None:
    if r is not None and actor.type == "reseller" and amount > 0 and r.credit_bytes < amount:
        raise bad(f"اعتبار حجمی کافی نیست. موجودی: {fmt_gb(r.credit_bytes)} - موردنیاز: {fmt_gb(amount)}")


def _check_days(r: Reseller | None, actor: Actor, new_expiry: int) -> None:
    if actor.type != "reseller" or r is None:
        return
    if new_expiry == 0:
        raise bad("نماینده نمی‌تواند کاربر با زمان نامحدود بسازد")
    if r.max_days:
        days = (new_expiry - now_ms()) / DAY_MS if new_expiry > 0 else -new_expiry / DAY_MS
        if days > r.max_days + 0.01:
            raise bad(f"حداکثر مدت مجاز برای هر کاربر {r.max_days} روز است")


def _check_volume(r: Reseller | None, actor: Actor, total: int) -> None:
    if actor.type != "reseller" or r is None:
        return
    if total <= 0:
        raise bad("نماینده نمی‌تواند کاربر با حجم نامحدود بسازد")
    if r.max_user_gb and total > r.max_user_gb * GB:
        raise bad(f"حداکثر حجم مجاز برای هر کاربر {r.max_user_gb} گیگابایت است")


async def _panel(db: Session, actor: Actor, action: str, target: str, rid: int, coro):
    try:
        return await coro
    except XUIError as e:
        log_now(db, actor, action, target, {"error": str(e)}, reseller_id=rid, ok=False)
        raise bad(f"خطای پنل ثنایی: {e}", 502) from e


async def live(db: Session, c: Client) -> PanelClient | None:
    xui = await get_xui()
    try:
        pc = await xui.get_client(ref_of(c))
    except XUIError:
        return None
    apply_panel(c, pc)
    db.commit()
    return pc


# ---------------- operations ----------------
async def create(db: Session, actor: Actor, owner: Reseller | None, *, username: str, gb: float, days: int,
                 inbound_ids: list[int], limit_ip: int = 0, start_on_first_use: bool = False, note: str = "") -> Client:
    username = username.strip().lower()
    if not USERNAME_RE.match(username):
        raise bad("نام کاربری باید ۳ تا ۳۲ کاراکتر و فقط شامل حروف انگلیسی، عدد، _ . - باشد")
    ibs = sorted({int(i) for i in inbound_ids})
    if not ibs:
        raise bad("حداقل یک اینباند انتخاب کنید")
    if owner is not None and actor.type == "reseller":
        not_allowed = set(ibs) - set(owner.inbound_ids)
        if not_allowed:
            raise bad("اینباند انتخاب‌شده برای شما مجاز نیست", 403)
    if gb < 0 or days < 0 or limit_ip < 0:
        raise bad("مقادیر منفی مجاز نیست")
    total = gb_to_bytes(gb)
    if days == 0:
        expiry = 0
    else:
        expiry = -days * DAY_MS if start_on_first_use else now_ms() + days * DAY_MS
    _check_volume(owner, actor, total)
    _check_days(owner, actor, expiry)
    prefix = owner.prefix if owner else "adm"
    email = f"{prefix}_{username}"
    rid = owner.id if owner else 0

    async with lock_for(rid):
        if owner is not None:
            db.refresh(owner)
            if owner.max_users and actor.type == "reseller":
                cnt = db.query(Client).filter(Client.reseller_id == owner.id).count()
                if cnt >= owner.max_users:
                    raise bad(f"به سقف تعداد کاربران ({owner.max_users}) رسیده‌اید")
        if db.query(Client).filter(Client.email == email).first():
            raise bad("این نام کاربری قبلاً استفاده شده است")
        precheck_credit(owner, total, actor)
        spec = ClientSpec(email=email, total_bytes=total, expiry_ms=expiry, inbound_ids=ibs, sub_id=gen_sub_id(),
                          limit_ip=limit_ip, enable=True, comment=note[:200])
        xui = await get_xui()
        lmap = await _panel(db, actor, "client.create", email, rid, xui.create_client(spec))
        c = Client(reseller_id=owner.id if owner else None, username=username, email=email, sub_id=spec.sub_id,
                   total_bytes=total, expiry_ms=expiry, limit_ip=limit_ip, enable=True, note=note[:500])
        c.inbound_ids = ibs
        c.lmap = lmap or {}
        db.add(c)
        charge(db, owner, total, "create", email, actor)
        log(db, actor, "client.create", email, {"gb": gb, "days": days, "inbounds": ibs,
                                                "first_use": start_on_first_use}, reseller_id=rid)
        db.commit()
    return c


async def change_traffic(db: Session, actor: Actor, owner: Reseller | None, c: Client, mode: str, gb: float) -> Client:
    rid = owner.id if owner else 0
    async with lock_for(rid):
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        old = c.total_bytes
        amount = gb_to_bytes(gb)
        if mode == "add":
            if amount <= 0 and actor.type == "reseller":
                raise bad("مقدار افزایش باید بیشتر از صفر باشد")
            if old == 0:
                raise bad("حجم کاربر نامحدود است؛ ابتدا مقدار دقیق حجم را تنظیم کنید")
            new = old + amount
        else:
            new = amount
        if new < 0:
            raise bad("حجم نهایی نمی‌تواند منفی باشد")
        _check_volume(owner, actor, new)
        if actor.type == "reseller" and old == 0:
            raise bad("تغییر حجم کاربر نامحدود فقط توسط مدیر امکان‌پذیر است")
        if new != 0 and new < c.used and actor.type == "reseller":
            raise bad(f"حجم جدید نمی‌تواند کمتر از حجم مصرف‌شده ({fmt_gb(c.used)}) باشد")
        delta = new - old if old else 0
        precheck_credit(owner, delta, actor)
        changes = {"total_bytes": new}
        if c.enable and not c.locked:
            changes["enable"] = True
        xui = await get_xui()
        await _panel(db, actor, "client.traffic", c.email, rid, xui.update_client(ref_of(c), changes))
        if delta > 0:
            charge(db, owner, delta, "traffic_add", c.email, actor)
        elif delta < 0:
            refund(db, owner, -delta, "traffic_reduce", c.email, actor)
        c.total_bytes = new
        c.panel_enable = True
        c.updated_at = now_ms()
        log(db, actor, "client.traffic", c.email, {"mode": mode, "gb": gb, "old": old, "new": new}, reseller_id=rid)
        db.commit()
    return c


async def change_expiry(db: Session, actor: Actor, owner: Reseller | None, c: Client, mode: str, days: int,
                        start_on_first_use: bool = False) -> Client:
    rid = owner.id if owner else 0
    now = now_ms()
    async with lock_for(rid):
        await live(db, c)
        cur = c.expiry_ms
        if mode == "add":
            if days <= 0 and actor.type == "reseller":
                raise bad("تعداد روز باید بیشتر از صفر باشد")
            if cur > now:
                new = cur + days * DAY_MS
            elif cur < 0:
                new = cur - days * DAY_MS
            elif cur == 0:
                if actor.type == "reseller":
                    raise bad("زمان کاربر نامحدود است")
                new = now + days * DAY_MS
            else:
                new = now + days * DAY_MS  # already expired -> start from now
        else:
            if days < 0:
                raise bad("تعداد روز نامعتبر است")
            new = 0 if days == 0 else (-days * DAY_MS if start_on_first_use else now + days * DAY_MS)
        _check_days(owner, actor, new)
        changes = {"expiry_ms": new}
        if c.enable and not c.locked:
            changes["enable"] = True
        xui = await get_xui()
        await _panel(db, actor, "client.expiry", c.email, rid, xui.update_client(ref_of(c), changes))
        c.expiry_ms = new
        c.panel_enable = True
        c.updated_at = now_ms()
        log(db, actor, "client.expiry", c.email, {"mode": mode, "days": days, "old": cur, "new": new}, reseller_id=rid)
        db.commit()
    return c


async def renew(db: Session, actor: Actor, owner: Reseller | None, c: Client, gb: float, days: int,
                start_on_first_use: bool = False) -> Client:
    """Full renewal: reset usage, set a fresh volume and a fresh period starting now."""
    rid = owner.id if owner else 0
    total = gb_to_bytes(gb)
    if days <= 0 and actor.type == "reseller":
        raise bad("تعداد روز باید بیشتر از صفر باشد")
    expiry = 0 if days == 0 else (-days * DAY_MS if start_on_first_use else now_ms() + days * DAY_MS)
    _check_volume(owner, actor, total)
    _check_days(owner, actor, expiry)
    async with lock_for(rid):
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        unused = max(0, c.total_bytes - c.used) if c.total_bytes > 0 else 0
        precheck_credit(owner, total - (unused if owner and owner.allow_refund else 0), actor)
        xui = await get_xui()
        await _panel(db, actor, "client.renew", c.email, rid, xui.reset_traffic(ref_of(c)))
        await _panel(db, actor, "client.renew", c.email, rid, xui.update_client(
            ref_of(c), {"total_bytes": total, "expiry_ms": expiry, "enable": not c.locked}))
        refund(db, owner, unused, "renew_refund", c.email, actor)
        charge(db, owner, total, "renew", c.email, actor)
        c.total_bytes, c.expiry_ms, c.up, c.down = total, expiry, 0, 0
        c.enable = True
        c.panel_enable = not c.locked
        c.updated_at = now_ms()
        log(db, actor, "client.renew", c.email, {"gb": gb, "days": days, "refunded_unused": unused}, reseller_id=rid)
        db.commit()
    return c


async def set_enable(db: Session, actor: Actor, owner: Reseller | None, c: Client, enable: bool) -> Client:
    rid = owner.id if owner else 0
    if c.locked and actor.type == "reseller":
        raise bad("این کاربر به دلیل مسدودی حساب نمایندگی قفل شده است", 403)
    async with lock_for(rid):
        xui = await get_xui()
        await _panel(db, actor, "client.enable" if enable else "client.disable", c.email, rid,
                     xui.update_client(ref_of(c), {"enable": enable}))
        c.enable = enable
        c.panel_enable = enable
        c.updated_at = now_ms()
        log(db, actor, "client.enable" if enable else "client.disable", c.email, reseller_id=rid)
        db.commit()
    return c


async def reset_traffic(db: Session, actor: Actor, owner: Reseller | None, c: Client) -> Client:
    rid = owner.id if owner else 0
    if actor.type == "reseller" and owner is not None and not owner.can_reset_traffic:
        raise bad("مجوز ریست ترافیک برای شما فعال نیست", 403)
    async with lock_for(rid):
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        cost = min(c.used, c.total_bytes) if c.total_bytes > 0 else 0
        precheck_credit(owner, cost, actor)
        xui = await get_xui()
        await _panel(db, actor, "client.reset", c.email, rid, xui.reset_traffic(ref_of(c)))
        if c.enable and not c.locked:
            try:
                await xui.update_client(ref_of(c), {"enable": True})
            except XUIError:
                pass
        charge(db, owner, cost, "reset_traffic", c.email, actor)
        c.up = c.down = 0
        c.updated_at = now_ms()
        log(db, actor, "client.reset", c.email, {"cost": cost}, reseller_id=rid)
        db.commit()
    return c


async def edit(db: Session, actor: Actor, owner: Reseller | None, c: Client, *, note: str | None = None,
               limit_ip: int | None = None, inbound_ids: list[int] | None = None) -> Client:
    rid = owner.id if owner else 0
    async with lock_for(rid):
        xui = await get_xui()
        changes = {}
        if note is not None:
            changes["comment"] = note[:200]
        if limit_ip is not None:
            if limit_ip < 0:
                raise bad("محدودیت IP نامعتبر است")
            changes["limit_ip"] = limit_ip
        if inbound_ids is not None:
            ibs = sorted({int(i) for i in inbound_ids})
            if not ibs:
                raise bad("حداقل یک اینباند لازم است")
            if actor.type == "reseller" and owner is not None and set(ibs) - set(owner.inbound_ids):
                raise bad("اینباند انتخاب‌شده برای شما مجاز نیست", 403)
            if ibs != c.inbound_ids:
                lmap = await _panel(db, actor, "client.inbounds", c.email, rid,
                                    xui.set_inbounds(ref_of(c), ibs, spec_of(c)))
                c.inbound_ids = ibs
                if lmap:
                    c.lmap = lmap
        if changes:
            await _panel(db, actor, "client.edit", c.email, rid, xui.update_client(ref_of(c), changes))
        if note is not None:
            c.note = note[:500]
        if limit_ip is not None:
            c.limit_ip = limit_ip
        c.updated_at = now_ms()
        log(db, actor, "client.edit", c.email, {"note": note, "limit_ip": limit_ip, "inbounds": inbound_ids},
            reseller_id=rid)
        db.commit()
    return c


async def regenerate(db: Session, actor: Actor, owner: Reseller | None, c: Client) -> Client:
    rid = owner.id if owner else 0
    async with lock_for(rid):
        xui = await get_xui()
        new_sub = gen_sub_id()
        lmap = await _panel(db, actor, "client.regenerate", c.email, rid, xui.regenerate(ref_of(c), new_sub))
        c.sub_id = new_sub
        if lmap:
            c.lmap = lmap
        c.updated_at = now_ms()
        log(db, actor, "client.regenerate", c.email, reseller_id=rid)
        db.commit()
    return c


async def delete(db: Session, actor: Actor, owner: Reseller | None, c: Client) -> int:
    rid = owner.id if owner else 0
    if actor.type == "reseller" and owner is not None and not owner.can_delete:
        raise bad("مجوز حذف کاربر برای شما فعال نیست", 403)
    async with lock_for(rid):
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        unused = max(0, c.total_bytes - c.used) if c.total_bytes > 0 else 0
        xui = await get_xui()
        if c.panel_state != "missing":
            await _panel(db, actor, "client.delete", c.email, rid, xui.delete_client(ref_of(c)))
        refunded = refund(db, owner, unused, "delete_refund", c.email, actor)
        log(db, actor, "client.delete", c.email, {"refunded": refunded}, reseller_id=rid)
        db.delete(c)
        db.commit()
    return refunded


async def bulk_lock(db: Session, actor: Actor, r: Reseller, lock: bool) -> int:
    """Disable (lock) or restore every client of a reseller on the panel."""
    xui = await get_xui()
    n = 0
    async with lock_for(r.id):
        for c in db.query(Client).filter(Client.reseller_id == r.id).all():
            if lock and not c.locked:
                try:
                    await xui.update_client(ref_of(c), {"enable": False})
                    c.locked, c.panel_enable = True, False
                    n += 1
                except XUIError:
                    pass
            elif not lock and c.locked:
                try:
                    await xui.update_client(ref_of(c), {"enable": bool(c.enable)})
                    c.locked, c.panel_enable = False, bool(c.enable)
                    n += 1
                except XUIError:
                    pass
        log(db, actor, "reseller.lock_clients" if lock else "reseller.unlock_clients", r.username, {"count": n},
            reseller_id=r.id)
        db.commit()
    return n
