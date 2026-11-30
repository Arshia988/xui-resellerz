"""0001 - baseline: the schema of the first release (frozen copy, independent of app.models).

On databases created by the first release (with Base.metadata.create_all) every table already exists,
so upgrade() is a no-op that just records the version."""
from __future__ import annotations

from sqlalchemy import (BigInteger, Boolean, Column, ForeignKey, Index, Integer, MetaData, String, Table, Text)

VERSION = "0001"
NAME = "baseline"

meta = MetaData()
Table("admins", meta,
      Column("id", Integer, primary_key=True),
      Column("username", String(64), unique=True, nullable=False),
      Column("password_hash", String(128), nullable=False),
      Column("token_version", Integer, nullable=False),
      Column("created_at", BigInteger),
      Column("last_login", BigInteger))
Table("resellers", meta,
      Column("id", Integer, primary_key=True),
      Column("username", String(64), unique=True, nullable=False),
      Column("password_hash", String(128), nullable=False),
      Column("name", String(128)),
      Column("prefix", String(16), unique=True, nullable=False),
      Column("status", String(16), nullable=False),
      Column("credit_bytes", BigInteger, nullable=False),
      Column("max_users", Integer, nullable=False),
      Column("max_days", Integer, nullable=False),
      Column("max_user_gb", Integer, nullable=False),
      Column("allowed_inbounds", Text, nullable=False),
      Column("allow_refund", Boolean, nullable=False),
      Column("can_delete", Boolean, nullable=False),
      Column("can_reset_traffic", Boolean, nullable=False),
      Column("expire_at", BigInteger, nullable=False),
      Column("note", Text),
      Column("token_version", Integer, nullable=False),
      Column("created_at", BigInteger),
      Column("last_login", BigInteger))
clients = Table("clients", meta,
                Column("id", Integer, primary_key=True),
                Column("reseller_id", Integer, ForeignKey("resellers.id", ondelete="SET NULL"), nullable=True,
                       index=True),
                Column("username", String(64), nullable=False),
                Column("email", String(128), unique=True, nullable=False),
                Column("sub_id", String(64)),
                Column("inbounds", Text),
                Column("legacy_map", Text),
                Column("total_bytes", BigInteger),
                Column("expiry_ms", BigInteger),
                Column("limit_ip", Integer),
                Column("enable", Boolean),
                Column("locked", Boolean),
                Column("note", Text),
                Column("up", BigInteger),
                Column("down", BigInteger),
                Column("panel_enable", Boolean),
                Column("panel_state", String(16)),
                Column("last_online", BigInteger),
                Column("synced_at", BigInteger),
                Column("created_at", BigInteger),
                Column("updated_at", BigInteger))
Index("ix_clients_reseller_username", clients.c.reseller_id, clients.c.username, unique=True)
Table("credit_logs", meta,
      Column("id", Integer, primary_key=True),
      Column("reseller_id", Integer, ForeignKey("resellers.id", ondelete="CASCADE"), index=True),
      Column("delta_bytes", BigInteger, nullable=False),
      Column("balance_after", BigInteger, nullable=False),
      Column("reason", String(64), nullable=False),
      Column("client_email", String(128)),
      Column("actor", String(80)),
      Column("created_at", BigInteger, index=True))
Table("activity_logs", meta,
      Column("id", Integer, primary_key=True),
      Column("actor_type", String(16), nullable=False),
      Column("actor_id", Integer),
      Column("actor_name", String(64)),
      Column("reseller_id", Integer, index=True),
      Column("action", String(48), nullable=False),
      Column("target", String(128)),
      Column("details", Text),
      Column("ip", String(64)),
      Column("ok", Boolean),
      Column("created_at", BigInteger, index=True))


def upgrade(conn) -> None:
    meta.create_all(conn, checkfirst=True)


def downgrade(conn) -> None:
    meta.drop_all(conn, checkfirst=True)
