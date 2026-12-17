from __future__ import annotations

import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import engine, get_db
from app.core.http_client import close_shared_http_client, init_shared_http_client
from app.modules.catalogo.router import router as catalogo_router
from app.modules.iam_empresa.router import router as iam_empresa_router
from app.modules.logistica.router import router as logistica_router
from app.modules.pos_ventas.router import router as pos_ventas_router
from app.modules.rendiciones_tesoreria.router import (
    router as rendiciones_tesoreria_router,
)


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    """Ciclo de vida asíncrono del backend ERSOFT v1.1.0."""
    application.state.http_client = init_shared_http_client()
    try:
        yield
    finally:
        await close_shared_http_client()
        await engine.dispose()


app = FastAPI(
    title="ERSOFT v1.1.0 API",
    description=(
        "Sistema ERP/POS Single-Tenant Multisucursal con control de inventario, "
        "tesorería multisucursal, CRM, BI y facturación electrónica híbrida progresiva (SUNAT / Nubefact)."
    ),
    version="1.1.0",
    lifespan=lifespan,
)


@app.middleware("http")
async def process_time_diagnostic_middleware(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    if settings.ENVIRONMENT != "development":
        return await call_next(request)
    start_ns = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - start_ns) * 1000.0
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Process-Time-Ms"],
    max_age=3600,
)

api_v1_router = APIRouter(prefix="/api/v1")


@api_v1_router.get("/health", tags=["Health"])
async def health_check(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    """Verifica disponibilidad de la API y conectividad real contra PostgreSQL (Supabase)."""
    try:
        probe = (await db.execute(text("SELECT 1"))).scalar_one()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Base de datos PostgreSQL no disponible.",
        ) from exc

    return {
        "status": "ok" if probe == 1 else "degraded",
        "service": "ersoft-backend",
        "version": "1.1.0",
        "environment": settings.ENVIRONMENT,
        "database": "connected",
    }


api_v1_router.include_router(iam_empresa_router)
api_v1_router.include_router(catalogo_router)
api_v1_router.include_router(logistica_router)
api_v1_router.include_router(pos_ventas_router)
api_v1_router.include_router(rendiciones_tesoreria_router)
app.include_router(api_v1_router)
