"""Common types for 3x-ui adapters.

Two adapters exist because 3x-ui changed its client API in v3:
  * V3Adapter     - 3x-ui v3.x  (/panel/api/clients/*, Bearer API token, clients are first-class
                    entities attachable to several inbounds)
  * LegacyAdapter - 3x-ui v2.x  (/panel/api/inbounds/*Client*, cookie session, one client entry per inbound)
Business logic only talks to the abstract interface below, so new panel versions = new adapter.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import string
import struct
import time
import uuid
from dataclasses import dataclass, field
from typing import Any


class XUIError(Exception):
    """Raised when the panel rejects a request or cannot be reached."""


@dataclass
class PanelClient:
    email: str
    enable: bool = True  # effective (enabled AND not depleted/expired on the panel)
    total: int = 0
    expiry_ms: int = 0
    up: int = 0
    down: int = 0
    sub_id: str = ""
    inbound_ids: list[int] = field(default_factory=list)
    limit_ip: int = 0
    comment: str = ""
    uuid: str = ""
    last_online: int = 0
    raw: dict[str, Any] = field(default_factory=dict)
    reset_count: int | None = None  # v3 traffic.resetCount (None when the panel does not report it)
    traffic_ok: bool = True  # False when the panel row carried no traffic block (counters unknown, not zero)
    limit_hwid: int = 0

    @property
    def used(self) -> int:
        return int(self.up or 0) + int(self.down or 0)


@dataclass
class ClientSpec:
    email: str
    total_bytes: int
    expiry_ms: int
    inbound_ids: list[int]
    sub_id: str
    limit_ip: int = 0
    enable: bool = True
    comment: str = ""
    limit_hwid: int = 0


@dataclass
class ClientRef:
    """What the adapter needs to address an existing client (built from our DB row)."""
    email: str
    sub_id: str
    inbound_ids: list[int]
    lmap: dict  # legacy only: {"<inboundId>": {"email": str, "key": str}}


def gen_sub_id(n: int = 16) -> str:
    alphabet = string.ascii_lowercase + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(n))


def gen_uuid() -> str:
    return str(uuid.uuid4())


def gen_password(n: int = 16) -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(n))


def totp_now(secret_b32: str) -> str:
    """RFC 6238 TOTP, used when the 3x-ui admin account has 2FA enabled (cookie login)."""
    key = base64.b32decode(secret_b32.replace(" ", "").upper() + "=" * (-len(secret_b32.replace(" ", "")) % 8))
    counter = struct.pack(">Q", int(time.time()) // 30)
    digest = hmac.new(key, counter, hashlib.sha1).digest()
    o = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


class PanelRejected(XUIError):
    """The panel answered with success=false (the endpoint exists but refused the request)."""


class HWIDUnsupported(XUIError):
    """The connected panel has no HWID device-limit API (needs 3x-ui v3.7.0 or newer)."""


def norm_ts(v: Any) -> int:
    """Panel timestamps are milliseconds; some endpoints return seconds - normalise to ms."""
    try:
        v = int(v or 0)
    except (TypeError, ValueError):
        return 0
    return v * 1000 if 0 < v < 10_000_000_000 else v


class XUIAdapter:
    mode = "base"
    supports_hwid = False

    async def get_onlines(self) -> set[str]: raise NotImplementedError
    async def get_last_online(self) -> dict[str, int]: return {}
    async def counters(self, ref: ClientRef) -> dict | None: raise NotImplementedError
    async def find_many(self, emails: list[str]) -> dict[str, tuple[PanelClient, dict, dict]]: raise NotImplementedError

    async def hwid_supported(self) -> bool:
        return False

    async def list_hwids(self, ref: ClientRef) -> list[dict]:
        raise HWIDUnsupported("این نسخه از پنل ثنایی محدودیت دستگاه (HWID) را پشتیبانی نمی‌کند")

    async def delete_hwid(self, ref: ClientRef, hwid_id: int) -> None:
        raise HWIDUnsupported("این نسخه از پنل ثنایی محدودیت دستگاه (HWID) را پشتیبانی نمی‌کند")

    async def clear_hwids(self, ref: ClientRef) -> None:
        raise HWIDUnsupported("این نسخه از پنل ثنایی محدودیت دستگاه (HWID) را پشتیبانی نمی‌کند")

    async def close(self) -> None: ...
    async def ping(self) -> dict: raise NotImplementedError
    async def list_inbounds(self) -> list[dict]: raise NotImplementedError
    async def list_clients(self) -> dict[str, PanelClient]: raise NotImplementedError
    async def get_client(self, ref: ClientRef) -> PanelClient | None: raise NotImplementedError
    async def create_client(self, spec: ClientSpec) -> dict: raise NotImplementedError  # returns lmap
    async def update_client(self, ref: ClientRef, changes: dict) -> None: raise NotImplementedError
    async def delete_client(self, ref: ClientRef) -> None: raise NotImplementedError
    async def reset_traffic(self, ref: ClientRef) -> None: raise NotImplementedError
    async def set_inbounds(self, ref: ClientRef, new_ids: list[int], spec: ClientSpec) -> dict: raise NotImplementedError
    async def regenerate(self, ref: ClientRef, new_sub_id: str) -> dict: raise NotImplementedError
    async def get_links(self, ref: ClientRef) -> list[str]: raise NotImplementedError
    async def find_client(self, email: str) -> tuple[PanelClient, dict] | None: raise NotImplementedError
