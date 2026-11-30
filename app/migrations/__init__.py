"""Versioned, reversible schema migrations.

Every migration module exposes VERSION, NAME, upgrade(conn) and downgrade(conn). Applied versions are
stored in `schema_migrations`. Each step runs in its own transaction, so a failing step leaves the
schema exactly at the previous version.

    python manage.py migrate                 upgrade to the latest version
    python manage.py migrate status          show applied / pending versions
    python manage.py migrate down <version>  roll back every migration newer than <version>
                                             (e.g. `down 0001` undoes 0002; `down 0` removes everything)
"""
from __future__ import annotations

import logging

from sqlalchemy import BigInteger, Column, MetaData, String, Table, select

from . import m0001_baseline, m0002_usage_hwid

log = logging.getLogger("migrations")
MIGRATIONS = [m0001_baseline, m0002_usage_hwid]

_meta = MetaData()
_versions = Table("schema_migrations", _meta,
                  Column("version", String(32), primary_key=True),
                  Column("name", String(128), default=""),
                  Column("applied_at", BigInteger, default=0))


def _now() -> int:
    import time

    return int(time.time() * 1000)


def applied_versions(engine) -> list[str]:
    with engine.begin() as conn:
        _versions.create(conn, checkfirst=True)
        return sorted(r[0] for r in conn.execute(select(_versions.c.version)))


def status(engine) -> list[tuple[str, str, bool]]:
    done = set(applied_versions(engine))
    return [(m.VERSION, m.NAME, m.VERSION in done) for m in MIGRATIONS]


def upgrade(engine, target: str | None = None) -> list[str]:
    done = set(applied_versions(engine))
    ran = []
    for m in MIGRATIONS:
        if target is not None and m.VERSION > target:
            break
        if m.VERSION in done:
            continue
        with engine.begin() as conn:
            m.upgrade(conn)
            conn.execute(_versions.insert().values(version=m.VERSION, name=m.NAME, applied_at=_now()))
        log.info("migration %s (%s) applied", m.VERSION, m.NAME)
        ran.append(m.VERSION)
    return ran


def downgrade(engine, target: str) -> list[str]:
    """Undo every applied migration whose version is greater than `target` (newest first)."""
    done = set(applied_versions(engine))
    ran = []
    for m in reversed(MIGRATIONS):
        if m.VERSION <= target or m.VERSION not in done:
            continue
        with engine.begin() as conn:
            m.downgrade(conn)
            conn.execute(_versions.delete().where(_versions.c.version == m.VERSION))
        log.info("migration %s (%s) rolled back", m.VERSION, m.NAME)
        ran.append(m.VERSION)
    return ran
