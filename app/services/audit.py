from __future__ import annotations

import json
from dataclasses import dataclass

from sqlalchemy.orm import Session

from ..models import ActivityLog


@dataclass
class Actor:
    type: str  # admin | reseller | system
    id: int
    name: str
    ip: str = ""

    @property
    def label(self) -> str:
        return f"{self.type}:{self.name}"


SYSTEM = Actor("system", 0, "system")


def log(db: Session, actor: Actor, action: str, target: str = "", details: dict | str | None = None,
        reseller_id: int = 0, ok: bool = True) -> None:
    if isinstance(details, dict):
        details = json.dumps(details, ensure_ascii=False)
    db.add(ActivityLog(actor_type=actor.type, actor_id=actor.id, actor_name=actor.name,
                       reseller_id=reseller_id or (actor.id if actor.type == "reseller" else 0),
                       action=action, target=target[:128], details=(details or "")[:4000], ip=actor.ip, ok=ok))


def log_now(db: Session, *args, **kwargs) -> None:
    """Write a log entry in its own transaction (used for failures after a rollback)."""
    try:
        db.rollback()
        log(db, *args, **kwargs)
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()
