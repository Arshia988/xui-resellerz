"""3x-ui adapters + factory with automatic version detection."""
from __future__ import annotations

import asyncio
import logging

from ...config import settings
from .base import (ClientRef, ClientSpec, HWIDUnsupported, PanelClient, PanelRejected, XUIAdapter,  # noqa: F401
                   XUIError,
                   gen_sub_id)
from .legacy import LegacyAdapter
from .v3 import V3Adapter

log = logging.getLogger("xui")
_adapter: XUIAdapter | None = None
_lock = asyncio.Lock()
last_detect_error = ""


def _v3() -> V3Adapter:
    return V3Adapter(settings.xui_url, token=settings.xui_api_token, username=settings.xui_username,
                     password=settings.xui_password, totp_secret=settings.xui_2fa_secret,
                     verify=settings.xui_verify_tls, timeout=settings.xui_timeout)


def _legacy() -> LegacyAdapter:
    return LegacyAdapter(settings.xui_url, settings.xui_username, settings.xui_password,
                         totp_secret=settings.xui_2fa_secret, verify=settings.xui_verify_tls,
                         timeout=settings.xui_timeout, sub_base_url=settings.sub_base_url,
                         link_host=settings.link_host)


async def _detect() -> XUIAdapter:
    global last_detect_error
    mode = settings.xui_api_mode
    if mode == "v3":
        return _v3()
    if mode == "legacy":
        return _legacy()
    errors = []
    candidates = []
    if settings.xui_api_token:
        candidates.append(_v3)
    if settings.xui_username:
        candidates += [_legacy, _v3]
    for factory in candidates:
        a = factory()
        try:
            await a.ping()
            if isinstance(a, LegacyAdapter):
                # A v3 panel may still accept the legacy login; prefer the v3 API if it exists.
                try:
                    await a._req("GET", "/panel/api/clients/list", retry=False)
                    await a.close()
                    v = _v3()
                    await v.ping()
                    log.info("3x-ui v3 detected (cookie auth)")
                    return v
                except Exception:  # noqa: BLE001
                    pass
            log.info("3x-ui API mode detected: %s", a.mode)
            last_detect_error = ""
            return a
        except Exception as e:  # noqa: BLE001
            errors.append(f"{a.mode}: {e}")
            await a.close()
    last_detect_error = " | ".join(errors) or "هیچ روش احراز هویتی تنظیم نشده است"
    raise XUIError("اتصال به پنل ثنایی برقرار نشد: " + last_detect_error)


async def get_xui() -> XUIAdapter:
    global _adapter
    if _adapter is not None:
        return _adapter
    async with _lock:
        if _adapter is None:
            _adapter = await _detect()
    return _adapter


async def reset_xui() -> None:
    global _adapter
    async with _lock:
        if _adapter is not None:
            await _adapter.close()
        _adapter = None
