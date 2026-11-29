"""Password hashing, signed session tokens, auth dependencies and login throttling."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import threading
import time

import bcrypt
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import Admin, Reseller, now_ms

ADMIN_COOKIE = "xr_admin"
RESELLER_COOKIE = "xr_reseller"
CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "xr"


# ---------------- passwords ----------------
def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode("utf-8")[:72], bcrypt.gensalt(rounds=12)).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode("utf-8")[:72], hashed.encode())
    except (ValueError, TypeError):
        return False


_DUMMY_HASH = hash_password("dummy-password-for-timing")


# ---------------- tokens ----------------
def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _sign(msg: bytes, role: str) -> str:
    # role is mixed into the key so an admin token can never validate as reseller token and vice versa
    key = hashlib.sha256((settings.secret_key + "|" + role).encode()).digest()
    return _b64(hmac.new(key, msg, hashlib.sha256).digest())


def make_token(role: str, uid: int, token_version: int) -> str:
    payload = {"r": role, "u": uid, "v": token_version, "e": int(time.time()) + settings.session_hours * 3600}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    return body + "." + _sign(body.encode(), role)


def read_token(token: str, role: str) -> dict | None:
    try:
        body, sig = token.split(".", 1)
    except (ValueError, AttributeError):
        return None
    if not hmac.compare_digest(sig, _sign(body.encode(), role)):
        return None
    try:
        payload = json.loads(_unb64(body))
    except (ValueError, json.JSONDecodeError):
        return None
    if payload.get("r") != role or int(payload.get("e", 0)) < time.time():
        return None
    return payload


def set_session_cookie(response, name: str, token: str, path: str = "/") -> None:
    response.set_cookie(
        name, token, max_age=settings.session_hours * 3600, httponly=True,
        secure=settings.cookie_secure, samesite="strict", path=path,
    )


# ---------------- client ip ----------------
def client_ip(request: Request) -> str:
    if settings.trust_proxy:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()[:64]
        real = request.headers.get("x-real-ip")
        if real:
            return real.strip()[:64]
    return (request.client.host if request.client else "")[:64]


# ---------------- login throttling ----------------
class LoginThrottle:
    def __init__(self, max_fail: int = 5, window: int = 600, lock: int = 900):
        self.max_fail, self.window, self.lock = max_fail, window, lock
        self._fails: dict[str, list[float]] = {}
        self._locked: dict[str, float] = {}
        self._mx = threading.Lock()

    def check(self, key: str) -> int:
        with self._mx:
            until = self._locked.get(key, 0)
            if until > time.time():
                return int(until - time.time())
            return 0

    def fail(self, key: str) -> None:
        with self._mx:
            now = time.time()
            arr = [t for t in self._fails.get(key, []) if now - t < self.window]
            arr.append(now)
            self._fails[key] = arr
            if len(arr) >= self.max_fail:
                self._locked[key] = now + self.lock
                self._fails[key] = []

    def ok(self, key: str) -> None:
        with self._mx:
            self._fails.pop(key, None)
            self._locked.pop(key, None)


throttle = LoginThrottle()  # per ip+username
ip_throttle = LoginThrottle(max_fail=20, window=600, lock=1800)  # per ip (password spraying)


# ---------------- CSRF guard ----------------
def require_csrf(request: Request) -> None:
    """Mutating requests must carry a custom header. Browsers cannot add it cross-site without CORS
    (which we never enable), and cookies are SameSite=Strict - double protection."""
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        if request.headers.get(CSRF_HEADER, "").lower() != CSRF_VALUE:
            raise HTTPException(403, "درخواست نامعتبر (CSRF)")


# ---------------- dependencies ----------------
def current_admin(request: Request, db: Session = Depends(get_db)) -> Admin:
    require_csrf(request)
    payload = read_token(request.cookies.get(ADMIN_COOKIE, ""), "admin")
    if not payload:
        raise HTTPException(401, "نیاز به ورود")
    admin = db.get(Admin, int(payload["u"]))
    if not admin or admin.token_version != payload.get("v"):
        raise HTTPException(401, "نشست منقضی شده است")
    return admin


def current_reseller(request: Request, db: Session = Depends(get_db)) -> Reseller:
    require_csrf(request)
    payload = read_token(request.cookies.get(RESELLER_COOKIE, ""), "reseller")
    if not payload:
        raise HTTPException(401, "نیاز به ورود")
    r = db.get(Reseller, int(payload["u"]))
    if not r or r.token_version != payload.get("v"):
        raise HTTPException(401, "نشست منقضی شده است")
    if r.status != "active":
        raise HTTPException(403, "حساب نمایندگی شما مسدود شده است")
    if r.expire_at and r.expire_at < now_ms():
        raise HTTPException(403, "اعتبار زمانی حساب نمایندگی شما به پایان رسیده است")
    return r
