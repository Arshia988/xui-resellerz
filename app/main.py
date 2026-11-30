from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import BASE_DIR, settings
from .db import init_db
from .routers import admin, reseller
from .services.online import online_loop
from .services.sync import hwid_loop, sync_loop
from .services.xui import reset_xui

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
STATIC = BASE_DIR / "static"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    tasks = [asyncio.create_task(sync_loop()), asyncio.create_task(online_loop()), asyncio.create_task(hwid_loop())]
    yield
    for t in tasks:
        t.cancel()
    await reset_xui()


app = FastAPI(title="3x-ui Reseller", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "no-referrer"
    h["Content-Security-Policy"] = CSP
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if settings.cookie_secure:
        h["Strict-Transport-Security"] = "max-age=31536000"
    if request.url.path.startswith("/api") or "/api/" in request.url.path:
        h["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(_request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    field = ".".join(str(x) for x in first.get("loc", [])[1:])
    return JSONResponse({"detail": f"ورودی نامعتبر: {field} - {first.get('msg', '')}"}, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_handler(_request: Request, exc: StarletteHTTPException):
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def generic_handler(_request: Request, exc: Exception):
    logging.getLogger("app").exception("unhandled error: %s", exc)
    return JSONResponse({"detail": "خطای داخلی سرور"}, status_code=500)


app.include_router(reseller.router)
app.include_router(admin.router)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/", include_in_schema=False)
async def reseller_page():
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})


@app.get(settings.admin_path, include_in_schema=False)
async def admin_redirect():
    return RedirectResponse(settings.admin_path + "/", status_code=302)


@app.get(settings.admin_path + "/", include_in_schema=False)
async def admin_page():
    return FileResponse(STATIC / "admin.html", headers={"Cache-Control": "no-cache"})


@app.get("/healthz", include_in_schema=False)
async def health():
    return {"ok": True}
