from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user, require_permission
from app.modules.iam_empresa.schemas import EstadoActivoPatch, PaginatedResponse
from app.modules.logistica import service
from app.modules.logistica.schemas import (
    AlmacenCreateRequest,
    AlmacenOut,
    AlmacenUpdateRequest,
    KardexAjusteCreateRequest,
    KardexMovimientoOut,
    LoteCreateRequest,
    LoteEstadoPatch,
    LoteOut,
    LoteUpdateRequest,
    TraspasoCreateRequest,
    TraspasoOut,
    TraspasoRechazarRequest,
)

router = APIRouter()


# =============================================================================
# 1. ALMACENES (/api/v1/almacenes)
# =============================================================================
@router.get(
    "/almacenes",
    response_model=PaginatedResponse[AlmacenOut],
    tags=["Logística - Almacenes"],
)
async def list_almacenes_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    activo: bool | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[AlmacenOut]:
    return await service.list_almacenes_service(
        db,
        user,
        sucursal_id=sucursal_id,
        activo=activo,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/almacenes",
    response_model=AlmacenOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Logística - Almacenes"],
)
async def create_almacen_endpoint(
    payload: AlmacenCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("logistica", "GESTIONAR_ALMACENES")
    ),
    db: AsyncSession = Depends(get_db),
) -> AlmacenOut:
    return await service.create_almacen_service(db, user, payload, request)


@router.put(
    "/almacenes/{almacen_id}",
    response_model=AlmacenOut,
    tags=["Logística - Almacenes"],
)
async def update_almacen_endpoint(
    almacen_id: UUID,
    payload: AlmacenUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("logistica", "GESTIONAR_ALMACENES")
    ),
    db: AsyncSession = Depends(get_db),
) -> AlmacenOut:
    return await service.update_almacen_service(
        db, user, almacen_id, payload, request
    )


@router.patch(
    "/almacenes/{almacen_id}/estado",
    response_model=AlmacenOut,
    tags=["Logística - Almacenes"],
)
async def toggle_almacen_estado_endpoint(
    almacen_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("logistica", "GESTIONAR_ALMACENES")
    ),
    db: AsyncSession = Depends(get_db),
) -> AlmacenOut:
    return await service.toggle_almacen_estado_service(
        db, user, almacen_id, payload.resolved_bool, request
    )


# =============================================================================
# 2. LOTES (/api/v1/lotes)
# =============================================================================
@router.get(
    "/lotes",
    response_model=PaginatedResponse[LoteOut],
    tags=["Logística - Lotes"],
)
async def list_lotes_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    almacen_id: UUID | None = Query(default=None),
    estado: str | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[LoteOut]:
    return await service.list_lotes_service(
        db,
        user,
        sucursal_id=sucursal_id,
        almacen_id=almacen_id,
        estado=estado,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/lotes",
    response_model=LoteOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Logística - Lotes"],
)
async def create_lote_endpoint(
    payload: LoteCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "GESTIONAR_LOTES")),
    db: AsyncSession = Depends(get_db),
) -> LoteOut:
    return await service.create_lote_service(db, user, payload, request)


@router.put(
    "/lotes/{lote_id}",
    response_model=LoteOut,
    tags=["Logística - Lotes"],
)
async def update_lote_endpoint(
    lote_id: UUID,
    payload: LoteUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "GESTIONAR_LOTES")),
    db: AsyncSession = Depends(get_db),
) -> LoteOut:
    return await service.update_lote_service(db, user, lote_id, payload, request)


@router.patch(
    "/lotes/{lote_id}/estado",
    response_model=LoteOut,
    tags=["Logística - Lotes"],
)
async def change_lote_estado_endpoint(
    lote_id: UUID,
    payload: LoteEstadoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "GESTIONAR_LOTES")),
    db: AsyncSession = Depends(get_db),
) -> LoteOut:
    return await service.change_lote_estado_service(
        db, user, lote_id, payload.resolved_estado, request
    )


# =============================================================================
# 3. KARDEX INMUTABLE Y AJUSTES MANUALES (/api/v1/kardex — RN-08 INSERT-ONLY)
# =============================================================================
@router.get(
    "/kardex",
    response_model=PaginatedResponse[KardexMovimientoOut],
    tags=["Logística - Kardex"],
)
async def list_kardex_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    almacen_id: UUID | None = Query(default=None),
    lote_id: UUID | None = Query(default=None),
    producto_id: UUID | None = Query(default=None),
    variante_id: UUID | None = Query(default=None),
    tipo_movimiento: str | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(require_permission("logistica", "VER_KARDEX")),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[KardexMovimientoOut]:
    return await service.list_kardex_service(
        db,
        user,
        sucursal_id=sucursal_id,
        almacen_id=almacen_id,
        lote_id=lote_id,
        producto_id=producto_id,
        variante_id=variante_id,
        tipo_movimiento=tipo_movimiento,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/kardex/ajustes",
    response_model=KardexMovimientoOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Logística - Kardex"],
)
async def create_kardex_ajuste_endpoint(
    payload: KardexAjusteCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("logistica", "AJUSTE_MANUAL_KARDEX")
    ),
    db: AsyncSession = Depends(get_db),
) -> KardexMovimientoOut:
    return await service.create_kardex_ajuste_service(db, user, payload, request)


# =============================================================================
# 4. TRASPASOS LOGÍSTICOS ATÓMICOS (/api/v1/traspasos)
# =============================================================================
@router.get(
    "/traspasos",
    response_model=PaginatedResponse[TraspasoOut],
    tags=["Logística - Traspasos"],
)
async def list_traspasos_endpoint(
    estado: str | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(require_permission("logistica", "VER_TRASPASOS")),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[TraspasoOut]:
    return await service.list_traspasos_service(
        db,
        user,
        estado=estado,
        sucursal_id=sucursal_id,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/traspasos",
    response_model=TraspasoOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Logística - Traspasos"],
)
async def create_traspaso_endpoint(
    payload: TraspasoCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "CREAR_TRASPASO")),
    db: AsyncSession = Depends(get_db),
) -> TraspasoOut:
    return await service.create_traspaso_service(db, user, payload, request)


@router.post(
    "/traspasos/{traspaso_id}/aprobar",
    response_model=TraspasoOut,
    tags=["Logística - Traspasos"],
)
async def aprobar_traspaso_endpoint(
    traspaso_id: UUID,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "APROBAR_TRASPASO")),
    db: AsyncSession = Depends(get_db),
) -> TraspasoOut:
    return await service.aprobar_traspaso_service(db, user, traspaso_id, request)


@router.post(
    "/traspasos/{traspaso_id}/rechazar",
    response_model=TraspasoOut,
    tags=["Logística - Traspasos"],
)
async def rechazar_traspaso_endpoint(
    traspaso_id: UUID,
    payload: TraspasoRechazarRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("logistica", "APROBAR_TRASPASO")),
    db: AsyncSession = Depends(get_db),
) -> TraspasoOut:
    return await service.rechazar_traspaso_service(
        db, user, traspaso_id, payload, request
    )
