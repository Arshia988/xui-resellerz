"""Atomic credit ledger.

Every change of a reseller's credit goes through `apply()`, which issues a single
`UPDATE resellers SET credit_bytes = credit_bytes + :delta` (optionally guarded by
`credit_bytes >= :need`) inside the caller's transaction and writes the matching `credit_logs` row
with the resulting balance. There is no read-modify-write in Python, so the background usage sync and
user-initiated operations can never overwrite each other's balance changes. The caller commits; if
anything fails before the commit, both the balance and the log row are rolled back together.
"""
from __future__ import annotations

from sqlalchemy import select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from ..models import CreditLog, Reseller


class InsufficientCredit(Exception):
    def __init__(self, balance: int, need: int):
        super().__init__("insufficient credit")
        self.balance, self.need = balance, need


def balance(db: Session, reseller_id: int) -> int:
    return int(db.execute(select(Reseller.credit_bytes).where(Reseller.id == reseller_id)).scalar_one())


def apply(db: Session, reseller_id: int, delta: int, reason: str, *, email: str = "", actor: str = "",
          require_balance: bool = False, allow_negative: bool = True) -> int:
    """Add `delta` (negative = deduct) to the reseller credit. Returns the new balance.

    require_balance: a deduction only succeeds if the current balance covers it (atomic check).
    allow_negative=False: the resulting balance may not drop below zero (atomic check).
    """
    delta = int(delta)
    stmt = update(Reseller).where(Reseller.id == reseller_id)
    if delta < 0 and require_balance:
        stmt = stmt.where(Reseller.credit_bytes >= -delta)
    elif delta < 0 and not allow_negative:
        stmt = stmt.where(Reseller.credit_bytes + delta >= 0)
    res = db.execute(stmt.values(credit_bytes=Reseller.credit_bytes + delta)
                     .execution_options(synchronize_session=False))
    if res.rowcount != 1:
        raise InsufficientCredit(balance(db, reseller_id), -delta)
    new = balance(db, reseller_id)
    db.add(CreditLog(reseller_id=reseller_id, delta_bytes=delta, balance_after=new, reason=reason[:64],
                     client_email=(email or "")[:128], actor=(actor or "")[:80]))
    # keep an already loaded ORM instance consistent without marking it dirty
    for obj in list(db.identity_map.values()):
        if isinstance(obj, Reseller) and obj.id == reseller_id:
            set_committed_value(obj, "credit_bytes", new)
    return new
