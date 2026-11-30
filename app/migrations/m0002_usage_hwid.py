"""0002 - usage accounting (delta billing, daily/hourly statistics), credit hold and HWID limit.

Existing clients keep usage_seen = NULL, so their first observation after the upgrade only records a
baseline: consumption that happened before the upgrade is never charged retroactively."""
from __future__ import annotations

from sqlalchemy import BigInteger, Column, Integer, MetaData, String, Table, UniqueConstraint

from .helpers import add_column, bool_default, drop_columns, has_table

VERSION = "0002"
NAME = "usage_accounting_hwid"

meta = MetaData()
usage_daily = Table("usage_daily", meta,
                    Column("id", Integer, primary_key=True),
                    Column("client_id", Integer, nullable=False, index=True),
                    Column("reseller_id", Integer, nullable=False, default=0, index=True),
                    Column("email", String(128)),
                    Column("day", String(10), nullable=False, index=True),
                    Column("used_bytes", BigInteger, nullable=False, default=0),
                    Column("billed_bytes", BigInteger, nullable=False, default=0),
                    Column("updated_at", BigInteger),
                    UniqueConstraint("client_id", "day", name="uq_usage_daily_client_day"))
usage_hourly = Table("usage_hourly", meta,
                     Column("id", Integer, primary_key=True),
                     Column("reseller_id", Integer, nullable=False, default=0, index=True),
                     Column("hour_ms", BigInteger, nullable=False, index=True),
                     Column("used_bytes", BigInteger, nullable=False, default=0),
                     Column("billed_bytes", BigInteger, nullable=False, default=0),
                     UniqueConstraint("reseller_id", "hour_ms", name="uq_usage_hourly_res_hour"))

CLIENT_COLUMNS = ["billing", "usage_seen", "usage_version", "credit_hold", "limit_hwid", "hwid_count",
                  "hwid_synced_at"]


def upgrade(conn) -> None:
    add_column(conn, "clients", "billing", "VARCHAR(8) NOT NULL DEFAULT 'alloc'")
    add_column(conn, "clients", "usage_seen", "TEXT")
    add_column(conn, "clients", "usage_version", "INTEGER NOT NULL DEFAULT 0")
    add_column(conn, "clients", "credit_hold", f"BOOLEAN NOT NULL DEFAULT {bool_default(conn, False)}")
    add_column(conn, "clients", "limit_hwid", "INTEGER NOT NULL DEFAULT 0")
    add_column(conn, "clients", "hwid_count", "INTEGER NOT NULL DEFAULT -1")
    add_column(conn, "clients", "hwid_synced_at", "BIGINT NOT NULL DEFAULT 0")
    meta.create_all(conn, checkfirst=True)


def downgrade(conn) -> None:
    for t in (usage_hourly, usage_daily):
        if has_table(conn, t.name):
            t.drop(conn)
    drop_columns(conn, "clients", CLIENT_COLUMNS)
