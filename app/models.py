from __future__ import annotations

import json
import time

from sqlalchemy import BigInteger, Boolean, Column, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from .db import Base


def now_ms() -> int:
    return int(time.time() * 1000)


class Admin(Base):
    __tablename__ = "admins"
    id = Column(Integer, primary_key=True)
    username = Column(String(64), unique=True, nullable=False)
    password_hash = Column(String(128), nullable=False)
    token_version = Column(Integer, default=1, nullable=False)
    created_at = Column(BigInteger, default=now_ms)
    last_login = Column(BigInteger, default=0)


class Reseller(Base):
    __tablename__ = "resellers"
    id = Column(Integer, primary_key=True)
    username = Column(String(64), unique=True, nullable=False)
    password_hash = Column(String(128), nullable=False)
    name = Column(String(128), default="")
    prefix = Column(String(16), unique=True, nullable=False)  # used to namespace client emails on the panel
    status = Column(String(16), default="active", nullable=False)  # active | suspended
    credit_bytes = Column(BigInteger, default=0, nullable=False)  # remaining traffic credit
    max_users = Column(Integer, default=0, nullable=False)  # 0 = unlimited
    max_days = Column(Integer, default=0, nullable=False)  # max remaining days per user (0 = unlimited)
    max_user_gb = Column(Integer, default=0, nullable=False)  # max volume per single user (0 = unlimited)
    allowed_inbounds = Column(Text, default="[]", nullable=False)  # JSON list[int]
    allow_refund = Column(Boolean, default=True, nullable=False)
    can_delete = Column(Boolean, default=True, nullable=False)
    can_reset_traffic = Column(Boolean, default=False, nullable=False)
    expire_at = Column(BigInteger, default=0, nullable=False)  # reseller account expiry (ms), 0 = never
    note = Column(Text, default="")
    token_version = Column(Integer, default=1, nullable=False)
    created_at = Column(BigInteger, default=now_ms)
    last_login = Column(BigInteger, default=0)

    @property
    def inbound_ids(self) -> list[int]:
        try:
            return [int(x) for x in json.loads(self.allowed_inbounds or "[]")]
        except (ValueError, TypeError):
            return []

    @inbound_ids.setter
    def inbound_ids(self, ids: list[int]) -> None:
        self.allowed_inbounds = json.dumps(sorted({int(i) for i in ids}))


class Client(Base):
    """A panel client owned by a reseller. The panel (3x-ui) is the source of truth;
    usage fields are a cache refreshed by the sync job."""

    __tablename__ = "clients"
    id = Column(Integer, primary_key=True)
    reseller_id = Column(Integer, ForeignKey("resellers.id", ondelete="SET NULL"), nullable=True, index=True)
    username = Column(String(64), nullable=False)  # name shown to reseller
    email = Column(String(128), unique=True, nullable=False)  # identifier on 3x-ui
    sub_id = Column(String(64), default="")
    inbounds = Column(Text, default="[]")  # JSON list[int]
    legacy_map = Column(Text, default="{}")  # legacy API: {"<inboundId>": {"email": str, "key": str}}
    total_bytes = Column(BigInteger, default=0)
    expiry_ms = Column(BigInteger, default=0)  # 0 none; <0 delayed start (duration)
    limit_ip = Column(Integer, default=0)
    enable = Column(Boolean, default=True)  # desired state set by owner
    locked = Column(Boolean, default=False)  # disabled because reseller got suspended
    note = Column(Text, default="")
    # cache from panel
    up = Column(BigInteger, default=0)
    down = Column(BigInteger, default=0)
    panel_enable = Column(Boolean, default=True)
    panel_state = Column(String(16), default="ok")  # ok | missing
    last_online = Column(BigInteger, default=0)
    synced_at = Column(BigInteger, default=0)
    created_at = Column(BigInteger, default=now_ms)
    updated_at = Column(BigInteger, default=now_ms)
    # --- usage accounting (migration 0002) ---
    # alloc: volume is charged up-front from reseller credit; usage: real consumption is charged (imports)
    billing = Column(String(8), default="alloc", nullable=False)
    # JSON {counter_key: last_seen_bytes}; NULL = not initialised yet (first observation = baseline, no charge)
    usage_seen = Column(Text, nullable=True)
    usage_version = Column(Integer, default=0, nullable=False)  # optimistic lock for the accounting step
    credit_hold = Column(Boolean, default=False, nullable=False)  # paused because reseller credit is empty
    # --- device limit (3x-ui v3.7+) ---
    limit_hwid = Column(Integer, default=0, nullable=False)
    hwid_count = Column(Integer, default=-1, nullable=False)  # -1 = unknown
    hwid_synced_at = Column(BigInteger, default=0, nullable=False)

    @property
    def inbound_ids(self) -> list[int]:
        try:
            return [int(x) for x in json.loads(self.inbounds or "[]")]
        except (ValueError, TypeError):
            return []

    @inbound_ids.setter
    def inbound_ids(self, ids: list[int]) -> None:
        self.inbounds = json.dumps(sorted({int(i) for i in ids}))

    @property
    def lmap(self) -> dict:
        try:
            return json.loads(self.legacy_map or "{}")
        except ValueError:
            return {}

    @lmap.setter
    def lmap(self, value: dict) -> None:
        self.legacy_map = json.dumps(value)

    @property
    def used(self) -> int:
        return int(self.up or 0) + int(self.down or 0)

    @property
    def seen(self) -> dict | None:
        if self.usage_seen is None or self.usage_seen == "":
            return None
        try:
            v = json.loads(self.usage_seen)
            return v if isinstance(v, dict) else None
        except ValueError:
            return None


Index("ix_clients_reseller_username", Client.reseller_id, Client.username, unique=True)


class CreditLog(Base):
    __tablename__ = "credit_logs"
    id = Column(Integer, primary_key=True)
    reseller_id = Column(Integer, ForeignKey("resellers.id", ondelete="CASCADE"), index=True)
    delta_bytes = Column(BigInteger, nullable=False)
    balance_after = Column(BigInteger, nullable=False)
    reason = Column(String(64), nullable=False)
    client_email = Column(String(128), default="")
    actor = Column(String(80), default="")
    created_at = Column(BigInteger, default=now_ms, index=True)


class ActivityLog(Base):
    __tablename__ = "activity_logs"
    id = Column(Integer, primary_key=True)
    actor_type = Column(String(16), nullable=False)  # admin | reseller | system
    actor_id = Column(Integer, default=0)
    actor_name = Column(String(64), default="")
    reseller_id = Column(Integer, default=0, index=True)  # reseller this event belongs to (for filtering)
    action = Column(String(48), nullable=False)
    target = Column(String(128), default="")
    details = Column(Text, default="")
    ip = Column(String(64), default="")
    ok = Column(Boolean, default=True)
    created_at = Column(BigInteger, default=now_ms, index=True)


class UsageDaily(Base):
    """Real consumption per client per day (stats timezone). Deltas only - survives panel counter resets."""
    __tablename__ = "usage_daily"
    __table_args__ = (UniqueConstraint("client_id", "day", name="uq_usage_daily_client_day"),)
    id = Column(Integer, primary_key=True)
    client_id = Column(Integer, nullable=False, index=True)  # no FK: history must survive client deletion
    reseller_id = Column(Integer, default=0, nullable=False, index=True)  # 0 = admin-owned
    email = Column(String(128), default="")
    day = Column(String(10), nullable=False, index=True)  # YYYY-MM-DD
    used_bytes = Column(BigInteger, default=0, nullable=False)
    billed_bytes = Column(BigInteger, default=0, nullable=False)
    updated_at = Column(BigInteger, default=now_ms)


class UsageHourly(Base):
    """Per-reseller consumption per hour (for charts)."""
    __tablename__ = "usage_hourly"
    __table_args__ = (UniqueConstraint("reseller_id", "hour_ms", name="uq_usage_hourly_res_hour"),)
    id = Column(Integer, primary_key=True)
    reseller_id = Column(Integer, default=0, nullable=False, index=True)
    hour_ms = Column(BigInteger, nullable=False, index=True)  # epoch ms of the hour start
    used_bytes = Column(BigInteger, default=0, nullable=False)
    billed_bytes = Column(BigInteger, default=0, nullable=False)


class SchemaMigration(Base):
    __tablename__ = "schema_migrations"
    version = Column(String(32), primary_key=True)
    name = Column(String(128), default="")
    applied_at = Column(BigInteger, default=now_ms)
