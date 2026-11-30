"""Application configuration loaded from environment / .env file."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        os.environ.setdefault(key, value)


_load_dotenv(Path(os.environ.get("XR_ENV_FILE", BASE_DIR / ".env")))


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None or v == "":
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def _norm_path(p: str) -> str:
    p = "/" + p.strip().strip("/")
    return p if p != "/" else "/admin"


@dataclass
class Settings:
    # --- 3x-ui connection ---
    xui_url: str = field(default_factory=lambda: os.environ.get("XUI_URL", "http://127.0.0.1:2053").rstrip("/"))
    xui_api_mode: str = field(default_factory=lambda: os.environ.get("XUI_API_MODE", "auto").lower())  # auto|v3|legacy
    xui_api_token: str = field(default_factory=lambda: os.environ.get("XUI_API_TOKEN", ""))
    xui_username: str = field(default_factory=lambda: os.environ.get("XUI_USERNAME", ""))
    xui_password: str = field(default_factory=lambda: os.environ.get("XUI_PASSWORD", ""))
    xui_2fa_secret: str = field(default_factory=lambda: os.environ.get("XUI_2FA_SECRET", ""))
    xui_verify_tls: bool = field(default_factory=lambda: _bool("XUI_VERIFY_TLS", False))
    xui_timeout: int = field(default_factory=lambda: _int("XUI_TIMEOUT", 20))
    sub_base_url: str = field(default_factory=lambda: os.environ.get("SUB_BASE_URL", ""))
    link_host: str = field(default_factory=lambda: os.environ.get("LINK_HOST", ""))

    # --- application ---
    secret_key: str = field(default_factory=lambda: os.environ.get("SECRET_KEY", ""))
    app_host: str = field(default_factory=lambda: os.environ.get("APP_HOST", "0.0.0.0"))
    app_port: int = field(default_factory=lambda: _int("APP_PORT", 8443))
    admin_path: str = field(default_factory=lambda: _norm_path(os.environ.get("ADMIN_PATH", "/admin")))
    ssl_cert: str = field(default_factory=lambda: os.environ.get("SSL_CERT", ""))
    ssl_key: str = field(default_factory=lambda: os.environ.get("SSL_KEY", ""))
    cookie_secure: bool = field(default_factory=lambda: _bool("COOKIE_SECURE", False))
    trust_proxy: bool = field(default_factory=lambda: _bool("TRUST_PROXY", False))
    session_hours: int = field(default_factory=lambda: _int("SESSION_HOURS", 12))
    database_url: str = field(default_factory=lambda: os.environ.get("DATABASE_URL", f"sqlite:///{BASE_DIR / 'data' / 'reseller.db'}"))
    sync_interval: int = field(default_factory=lambda: _int("SYNC_INTERVAL", 30))
    # online status is polled separately (light endpoints: onlines + lastOnline)
    online_interval: int = field(default_factory=lambda: _int("ONLINE_INTERVAL", 10))
    # registered HWID devices are refreshed in the background (v3 panels only); 0 disables
    hwid_sync_interval: int = field(default_factory=lambda: _int("HWID_SYNC_INTERVAL", 600))
    # timezone + calendar used for "today" / "this month" statistics
    stats_timezone: str = field(default_factory=lambda: os.environ.get("STATS_TIMEZONE", "Asia/Tehran"))
    stats_calendar: str = field(default_factory=lambda: os.environ.get("STATS_CALENDAR", "jalali").lower())
    # usage-billed clients of a reseller whose credit reached zero are paused on the panel
    usage_hold_on_empty: bool = field(default_factory=lambda: _bool("USAGE_HOLD_ON_EMPTY", True))
    near_expiry_days: int = field(default_factory=lambda: _int("NEAR_EXPIRY_DAYS", 3))
    near_traffic_percent: int = field(default_factory=lambda: _int("NEAR_TRAFFIC_PERCENT", 85))
    brand_name: str = field(default_factory=lambda: os.environ.get("BRAND_NAME", "پنل نمایندگی"))


settings = Settings()

if not settings.secret_key:
    # Persist an auto-generated key so sessions survive restarts.
    import secrets

    key_file = BASE_DIR / "data" / ".secret_key"
    key_file.parent.mkdir(parents=True, exist_ok=True)
    if key_file.exists():
        settings.secret_key = key_file.read_text().strip()
    else:
        settings.secret_key = secrets.token_urlsafe(48)
        key_file.write_text(settings.secret_key)
        try:
            os.chmod(key_file, 0o600)
        except OSError:
            pass

GB = 1024 ** 3
DAY_MS = 86_400_000
