#!/usr/bin/env python3
"""Management CLI.

  python manage.py run                         start the server (uses .env)
  python manage.py create-admin USER PASS      create / update a super admin
  python manage.py list-admins
  python manage.py reset-reseller USER PASS    reset a reseller password
  python manage.py test                        test the connection to 3x-ui
  python manage.py info                        print panel URLs
  python manage.py migrate                     apply pending database migrations
  python manage.py migrate status              list migrations
  python manage.py migrate down VERSION        roll back migrations newer than VERSION (0 = all)
"""
from __future__ import annotations

import asyncio
import sys


def run() -> None:
    import uvicorn

    from app.config import settings

    kw = {}
    if settings.ssl_cert and settings.ssl_key:
        kw = {"ssl_certfile": settings.ssl_cert, "ssl_keyfile": settings.ssl_key}
    uvicorn.run("app.main:app", host=settings.app_host, port=settings.app_port, workers=1,
                proxy_headers=settings.trust_proxy, forwarded_allow_ips="*" if settings.trust_proxy else None,
                access_log=False, **kw)


def create_admin(username: str, password: str) -> None:
    from app.db import SessionLocal, init_db
    from app.models import Admin
    from app.security import hash_password

    if len(password) < 8:
        sys.exit("password must be at least 8 characters")
    init_db()
    db = SessionLocal()
    a = db.query(Admin).filter(Admin.username == username).first()
    if a:
        a.password_hash = hash_password(password)
        a.token_version += 1
        print(f"admin '{username}' password updated")
    else:
        db.add(Admin(username=username, password_hash=hash_password(password)))
        print(f"admin '{username}' created")
    db.commit()
    db.close()


def list_admins() -> None:
    from app.db import SessionLocal, init_db
    from app.models import Admin

    init_db()
    db = SessionLocal()
    for a in db.query(Admin).all():
        print(a.id, a.username)
    db.close()


def reset_reseller(username: str, password: str) -> None:
    from app.db import SessionLocal, init_db
    from app.models import Reseller
    from app.security import hash_password

    init_db()
    db = SessionLocal()
    r = db.query(Reseller).filter(Reseller.username == username.lower()).first()
    if not r:
        sys.exit("reseller not found")
    r.password_hash = hash_password(password)
    r.token_version += 1
    db.commit()
    print("ok")


def test() -> None:
    from app.services.xui import XUIError, get_xui

    async def _t():
        try:
            x = await get_xui()
            info = await x.ping()
            ibs = await x.list_inbounds()
            print(f"OK  mode={info['mode']}  inbounds={len(ibs)}")
            for i in ibs:
                print(f"   #{i['id']:<4} {i['protocol']:<12} port={i['port']:<6} {i['remark']}")
            await x.close()
        except XUIError as e:
            print("FAILED:", e)
            sys.exit(1)

    asyncio.run(_t())


def info() -> None:
    from app.config import settings

    scheme = "https" if settings.ssl_cert else "http"
    print(f"reseller panel : {scheme}://<server>:{settings.app_port}/")
    print(f"admin panel    : {scheme}://<server>:{settings.app_port}{settings.admin_path}/")


def migrate(args: list[str]) -> None:
    from app.db import engine
    from app import migrations as m

    if not args:
        ran = m.upgrade(engine)
        print("applied:", ", ".join(ran) if ran else "nothing (up to date)")
    elif args[0] == "status":
        for v, name, done in m.status(engine):
            print(f"  {v}  {'applied' if done else 'pending'}  {name}")
    elif args[0] == "down" and len(args) == 2:
        target = args[1].zfill(4) if args[1] != "0" else "0"
        ran = m.downgrade(engine, target)
        print("rolled back:", ", ".join(ran) if ran else "nothing")
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    args = sys.argv[2:]
    if cmd == "run":
        run()
    elif cmd == "create-admin" and len(args) == 2:
        create_admin(*args)
    elif cmd == "list-admins":
        list_admins()
    elif cmd == "reset-reseller" and len(args) == 2:
        reset_reseller(*args)
    elif cmd == "test":
        test()
    elif cmd == "info":
        info()
    elif cmd == "migrate":
        migrate(args)
    else:
        print(__doc__)
        sys.exit(1)
