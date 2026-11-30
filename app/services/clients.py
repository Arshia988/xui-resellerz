"""Business logic for clients: every write goes to 3x-ui first, and only after the panel accepted it
is the local ownership/credit state committed. All reseller operations are serialised per reseller
with an asyncio lock; credit changes are atomic SQL increments (see ledger.py), and operations that
reset usage counters settle the pending consumption first under usage.exclusive() (see usage.py).

Billing modes of a client (column `billing`):
  alloc - the volume is charged from the reseller credit when it is allocated (create / add / renew);
  usage - nothing is charged up-front; the real consumption reported by the panel is deducted from the
          reseller credit by the sync job (used for users imported from the panel).
"""
from __future__ import annotations

import asyncio
import re
from collections import defaultdict

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..config import DAY_MS, GB, settings
from ..models import Client, Reseller, now_ms
from . import ledger, online, usage
from .audit import Actor, log, log_now
from .xui import ClientRef, ClientSpec, HWIDUnsupported, PanelClient, XUIError, gen_sub_id, get_xui

USERNAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$")
MAX_HWID = 100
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


def panel_enabled(c: Client) -> bool:
    """The enable flag the panel should have: owner wants it AND not locked AND not paused for credit."""
    return bool(c.enable) and not c.locked and not c.credit_hold


def spec_of(c: Client) -> ClientSpec:
    return ClientSpec(email=c.email, total_bytes=c.total_bytes, expiry_ms=c.expiry_ms, inbound_ids=c.inbound_ids,
                      sub_id=c.sub_id, limit_ip=c.limit_ip, enable=panel_enabled(c), comment=c.note or "",
                      limit_hwid=c.limit_hwid or 0)


def apply_panel(c: Client, pc: PanelClient | None) -> None:
    ts = now_ms()
    c.synced_at = ts
    if pc is None:
        c.panel_state = "missing"
        return
    c.panel_state = "ok"
    if pc.traffic_ok:
        c.up, c.down = pc.up, pc.down
    c.total_bytes = pc.total
    c.expiry_ms = pc.expiry_ms
    c.panel_enable = pc.enable
    c.limit_ip = pc.limit_ip
    if "limitHwid" in (pc.raw or {}):  # only v3.7+ reports it; otherwise keep the local value
        c.limit_hwid = pc.limit_hwid
    if pc.last_online:
        c.last_online = max(int(c.last_online or 0), pc.last_online)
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
    if c.credit_hold:
        return "hold"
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
        "synced_at": c.synced_at, "last_online": online.last_seen(c), "online": online.is_online(c),
        "reseller_id": c.reseller_id, "reseller": owner_name, "sub_url": sub_url(c), "billing": c.billing or "alloc",
        "credit_hold": bool(c.credit_hold), "limit_hwid": int(c.limit_hwid or 0),
        "hwid_count": int(c.hwid_count if c.hwid_count is not None else -1),
    }


def sub_url(c: Client) -> str:
    if settings.sub_base_url and c.sub_id:
        return settings.sub_base_url.rstrip("/") + "/" + c.sub_id
    return ""


def charge(db: Session, r: Reseller | None, amount: int, reason: str, email: str, actor: Actor) -> None:
    """Allocation charge. Called only after the panel accepted the change and after precheck_credit()
    under the reseller lock, so the deduction is never refused here (a concurrent usage deduction may
    legitimately take the balance slightly below zero; the ledger records it)."""
    if r is None or actor.type != "reseller" or amount <= 0:
        return
    ledger.apply(db, r.id, -amount, reason, email=email, actor=actor.label)


def refund(db: Session, r: Reseller | None, amount: int, reason: str, email: str, actor: Actor) -> int:
    if r is None or actor.type != "reseller" or amount <= 0 or not r.allow_refund:
        return 0
    ledger.apply(db, r.id, amount, reason, email=email, actor=actor.label)
    return amount


def precheck_credit(db: Session, r: Reseller | None, amount: int, actor: Actor) -> None:
    if r is None or actor.type != "reseller" or amount <= 0:
        return
    bal = ledger.balance(db, r.id)
    if bal < amount:
        raise bad(f"اعتبار حجمی کافی نیست. موجودی: {fmt_gb(bal)} - موردنیاز: {fmt_gb(amount)}")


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


async def _check_hwid(limit_hwid: int) -> None:
    if limit_hwid < 0 or limit_hwid > MAX_HWID:
        raise bad(f"محدودیت دستگاه باید بین ۰ تا {MAX_HWID} باشد")
    if limit_hwid and not await (await get_xui()).hwid_supported():
        raise bad("پنل ثنایی متصل از محدودیت دستگاه (HWID) پشتیبانی نمی‌کند؛ 3x-ui نسخه 3.7.0 یا جدیدتر لازم است")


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


async def settle(db: Session, actor: Actor, c: Client, rid: int) -> dict | None:
    """Account the consumption that happened since the last sync (caller holds usage.exclusive()).
    Returns the counters read from the panel (needed to re-base after a reset)."""
    xui = await get_xui()
    cur = await _panel(db, actor, "client.settle", c.email, rid, xui.counters(ref_of(c)))
    rec = usage.Recorder(db)
    usage.account(db, c, cur, rec)
    rec.flush()
    return cur


# ---------------- operations ----------------
async def create(db: Session, actor: Actor, owner: Reseller | None, *, username: str, gb: float, days: int,
                 inbound_ids: list[int], limit_ip: int = 0, start_on_first_use: bool = False, note: str = "",
                 limit_hwid: int = 0) -> Client:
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
    await _check_hwid(limit_hwid)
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
        precheck_credit(db, owner, total, actor)
        spec = ClientSpec(email=email, total_bytes=total, expiry_ms=expiry, inbound_ids=ibs, sub_id=gen_sub_id(),
                          limit_ip=limit_ip, enable=True, comment=note[:200], limit_hwid=limit_hwid)
        xui = await get_xui()
        lmap = await _panel(db, actor, "client.create", email, rid, xui.create_client(spec))
        c = Client(reseller_id=owner.id if owner else None, username=username, email=email, sub_id=spec.sub_id,
                   total_bytes=total, expiry_ms=expiry, limit_ip=limit_ip, enable=True, note=note[:500],
                   billing="alloc", usage_seen="{}", usage_version=0, limit_hwid=limit_hwid, hwid_count=0)
        c.inbound_ids = ibs
        c.lmap = lmap or {}
        db.add(c)
        charge(db, owner, total, "create", email, actor)
        log(db, actor, "client.create", email, {"gb": gb, "days": days, "inbounds": ibs,
                                                "first_use": start_on_first_use, "limit_hwid": limit_hwid},
            reseller_id=rid)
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
        alloc = c.billing != "usage"
        delta = (new - old if old else 0) if alloc else 0
        precheck_credit(db, owner, delta, actor)
        changes = {"total_bytes": new}
        if panel_enabled(c):
            changes["enable"] = True
        xui = await get_xui()
        await _panel(db, actor, "client.traffic", c.email, rid, xui.update_client(ref_of(c), changes))
        if delta > 0:
            charge(db, owner, delta, "traffic_add", c.email, actor)
        elif delta < 0:
            refund(db, owner, -delta, "traffic_reduce", c.email, actor)
        c.total_bytes = new
        c.panel_enable = panel_enabled(c)
        c.updated_at = now_ms()
        log(db, actor, "client.traffic", c.email, {"mode": mode, "gb": gb, "old": old, "new": new,
                                                   "billing": c.billing}, reseller_id=rid)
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
        if panel_enabled(c):
            changes["enable"] = True
        xui = await get_xui()
        await _panel(db, actor, "client.expiry", c.email, rid, xui.update_client(ref_of(c), changes))
        c.expiry_ms = new
        c.panel_enable = panel_enabled(c)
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
    async with lock_for(rid), usage.exclusive():
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        alloc = c.billing != "usage"
        unused = (max(0, c.total_bytes - c.used) if c.total_bytes > 0 else 0) if alloc else 0
        if alloc:
            precheck_credit(db, owner, total - (unused if owner and owner.allow_refund else 0), actor)
        cur = await settle(db, actor, c, rid)
        xui = await get_xui()
        await _panel(db, actor, "client.renew", c.email, rid, xui.reset_traffic(ref_of(c)))
        await _panel(db, actor, "client.renew", c.email, rid, xui.update_client(
            ref_of(c), {"total_bytes": total, "expiry_ms": expiry, "enable": not c.locked and not c.credit_hold}))
        usage.rebase(db, c, usage.zero_counters(cur))
        refunded = 0
        if alloc:
            refunded = refund(db, owner, unused, "renew_refund", c.email, actor)
            charge(db, owner, total, "renew", c.email, actor)
        c.total_bytes, c.expiry_ms, c.up, c.down = total, expiry, 0, 0
        c.enable = True
        c.panel_enable = panel_enabled(c)
        c.updated_at = now_ms()
        log(db, actor, "client.renew", c.email, {"gb": gb, "days": days, "refunded_unused": refunded,
                                                 "billing": c.billing}, reseller_id=rid)
        db.commit()
    return c


async def set_enable(db: Session, actor: Actor, owner: Reseller | None, c: Client, enable: bool) -> Client:
    rid = owner.id if owner else 0
    if c.locked and actor.type == "reseller":
        raise bad("این کاربر به دلیل مسدودی حساب نمایندگی قفل شده است", 403)
    if enable and c.credit_hold:
        raise bad("این کاربر به دلیل اتمام اعتبار نماینده متوقف شده است؛ پس از شارژ اعتبار خودکار فعال می‌شود", 409)
    async with lock_for(rid):
        xui = await get_xui()
        target = enable and not c.locked
        await _panel(db, actor, "client.enable" if enable else "client.disable", c.email, rid,
                     xui.update_client(ref_of(c), {"enable": target}))
        c.enable = enable
        c.panel_enable = target
        c.updated_at = now_ms()
        log(db, actor, "client.enable" if enable else "client.disable", c.email, reseller_id=rid)
        db.commit()
    return c


async def reset_traffic(db: Session, actor: Actor, owner: Reseller | None, c: Client) -> Client:
    rid = owner.id if owner else 0
    if actor.type == "reseller" and owner is not None and not owner.can_reset_traffic:
        raise bad("مجوز ریست ترافیک برای شما فعال نیست", 403)
    async with lock_for(rid), usage.exclusive():
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        alloc = c.billing != "usage"
        cost = (min(c.used, c.total_bytes) if c.total_bytes > 0 else 0) if alloc else 0
        precheck_credit(db, owner, cost, actor)
        cur = await settle(db, actor, c, rid)
        xui = await get_xui()
        await _panel(db, actor, "client.reset", c.email, rid, xui.reset_traffic(ref_of(c)))
        if panel_enabled(c):
            try:
                await xui.update_client(ref_of(c), {"enable": True})
            except XUIError:
                pass
        usage.rebase(db, c, usage.zero_counters(cur))
        charge(db, owner, cost, "reset_traffic", c.email, actor)
        c.up = c.down = 0
        c.updated_at = now_ms()
        log(db, actor, "client.reset", c.email, {"cost": cost, "billing": c.billing}, reseller_id=rid)
        db.commit()
    return c


async def edit(db: Session, actor: Actor, owner: Reseller | None, c: Client, *, note: str | None = None,
               limit_ip: int | None = None, inbound_ids: list[int] | None = None,
               limit_hwid: int | None = None) -> Client:
    rid = owner.id if owner else 0
    if limit_hwid is not None and limit_hwid != (c.limit_hwid or 0):
        await _check_hwid(limit_hwid)
    async with lock_for(rid):
        xui = await get_xui()
        changes = {}
        if note is not None:
            changes["comment"] = note[:200]
        if limit_ip is not None:
            if limit_ip < 0:
                raise bad("محدودیت IP نامعتبر است")
            changes["limit_ip"] = limit_ip
        hwid_changed = limit_hwid is not None and limit_hwid != (c.limit_hwid or 0)
        if hwid_changed:
            changes["limit_hwid"] = limit_hwid
        if inbound_ids is not None:
            ibs = sorted({int(i) for i in inbound_ids})
            if not ibs:
                raise bad("حداقل یک اینباند لازم است")
            if actor.type == "reseller" and owner is not None and set(ibs) - set(owner.inbound_ids):
                raise bad("اینباند انتخاب‌شده برای شما مجاز نیست", 403)
            if ibs != c.inbound_ids:
                async with usage.exclusive():  # legacy: removed entries take their counters with them
                    await settle(db, actor, c, rid)
                    lmap = await _panel(db, actor, "client.inbounds", c.email, rid,
                                        xui.set_inbounds(ref_of(c), ibs, spec_of(c)))
                    c.inbound_ids = ibs
                    if lmap:
                        c.lmap = lmap
                    db.commit()
        if changes:
            await _panel(db, actor, "client.edit", c.email, rid, xui.update_client(ref_of(c), changes))
        if hwid_changed:
            # read back from the panel: the change counts only if the panel really stored it
            pc = await _panel(db, actor, "client.hwid", c.email, rid, xui.get_client(ref_of(c)))
            if pc is None or "limitHwid" not in (pc.raw or {}) or int(pc.limit_hwid) != int(limit_hwid):
                log_now(db, actor, "client.hwid", c.email, {"error": "panel did not store limitHwid"},
                        reseller_id=rid, ok=False)
                raise bad("پنل ثنایی مقدار محدودیت دستگاه را ذخیره نکرد؛ نسخه پنل را بررسی کنید (3.7.0+)", 502)
            c.limit_hwid = int(limit_hwid)
        if note is not None:
            c.note = note[:500]
        if limit_ip is not None:
            c.limit_ip = limit_ip
        c.updated_at = now_ms()
        log(db, actor, "client.edit", c.email, {"note": note, "limit_ip": limit_ip, "inbounds": inbound_ids,
                                                "limit_hwid": limit_hwid}, reseller_id=rid)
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
    async with lock_for(rid), usage.exclusive():
        if owner is not None:
            db.refresh(owner)
        await live(db, c)
        alloc = c.billing != "usage"
        unused = (max(0, c.total_bytes - c.used) if c.total_bytes > 0 else 0) if alloc else 0
        xui = await get_xui()
        if c.panel_state != "missing":
            await settle(db, actor, c, rid)  # bill the last minutes of consumption before it disappears
            await _panel(db, actor, "client.delete", c.email, rid, xui.delete_client(ref_of(c)))
        refunded = refund(db, owner, unused, "delete_refund", c.email, actor)
        log(db, actor, "client.delete", c.email, {"refunded": refunded, "billing": c.billing}, reseller_id=rid)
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
                target = bool(c.enable) and not c.credit_hold
                try:
                    await xui.update_client(ref_of(c), {"enable": target})
                    c.locked, c.panel_enable = False, target
                    n += 1
                except XUIError:
                    pass
        log(db, actor, "reseller.lock_clients" if lock else "reseller.unlock_clients", r.username, {"count": n},
            reseller_id=r.id)
        db.commit()
    return n


# ---------------- HWID devices ----------------
async def devices(db: Session, c: Client) -> dict:
    xui = await get_xui()
    if not await xui.hwid_supported():
        return {"supported": False, "devices": [], "limit": int(c.limit_hwid or 0),
                "reason": "پنل متصل API دستگاه‌ها را ندارد (نیاز به 3x-ui نسخه 3.7.0 یا جدیدتر)"}
    try:
        items = await xui.list_hwids(ref_of(c))
    except HWIDUnsupported as e:
        return {"supported": False, "devices": [], "limit": int(c.limit_hwid or 0), "reason": str(e)}
    except XUIError as e:
        raise bad(f"خطای پنل ثنایی: {e}", 502) from e
    c.hwid_count = sum(1 for d in items if not d.get("blocked"))
    c.hwid_synced_at = now_ms()
    db.commit()
    return {"supported": True, "devices": items, "limit": int(c.limit_hwid or 0), "count": c.hwid_count}


async def remove_device(db: Session, actor: Actor, owner: Reseller | None, c: Client, hwid_id: int | None) -> dict:
    rid = owner.id if owner else 0
    xui = await get_xui()
    try:
        if hwid_id is None:
            await xui.clear_hwids(ref_of(c))
        else:
            await xui.delete_hwid(ref_of(c), hwid_id)
    except HWIDUnsupported as e:
        raise bad(str(e), 400) from e
    except XUIError as e:
        log_now(db, actor, "client.hwid_remove", c.email, {"error": str(e)}, reseller_id=rid, ok=False)
        raise bad(f"خطای پنل ثنایی: {e}", 502) from e
    log(db, actor, "client.hwid_remove", c.email, {"device": hwid_id if hwid_id is not None else "all"},
        reseller_id=rid)
    db.commit()
    return await devices(db, c)


async def set_billing(db: Session, actor: Actor, c: Client, billing: str) -> Client:
    """Switch how a client's consumption is charged. Switching to `usage` starts from the current counters
    (consumption before the switch is never charged); switching to `alloc` stops usage deductions."""
    if billing not in ("usage", "alloc"):
        raise bad("نحوه کسر نامعتبر است")
    if billing == "usage" and not c.reseller_id:
        raise bad("کسر مصرف واقعی فقط برای کاربران یک نماینده معنی دارد")
    if c.billing == billing:
        return c
    rid = int(c.reseller_id or 0)
    async with lock_for(rid), usage.exclusive():
        xui = await get_xui()
        cur = await _panel(db, actor, "client.billing", c.email, rid, xui.counters(ref_of(c)))
        if billing == "usage":
            if cur is None:
                raise bad("کاربر در پنل ثنایی یافت نشد")
            usage.rebase(db, c, cur)  # baseline = now
        else:
            rec = usage.Recorder(db)
            usage.account(db, c, cur, rec)  # settle what was consumed while still usage-billed
            rec.flush()
        old = c.billing
        c.billing = billing
        c.credit_hold = False if billing == "alloc" else c.credit_hold
        log(db, actor, "client.billing", c.email, {"from": old, "to": billing}, reseller_id=rid)
        db.commit()
    return c
