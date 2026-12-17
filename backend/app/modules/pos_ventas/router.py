from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import (
    AuthContext,
    get_current_user,
    require_any_permission,
    require_permission,
)
from app.modules.iam_empresa.schemas import EstadoActivoPatch, PaginatedResponse
from app.modules.pos_ventas import service
from app.modules.pos_ventas.schemas import (
    CajaAbrirRequest,
    CajaCerrarRequest,
    CajaDesbloquearRequest,
    CajaEstadoSedeOut,
    CajaMovimientoManualRequest,
    CajaSesionOut,
    ClienteCreateRequest,
    ClienteDetailOut,
    ClienteOut,
    ClienteUpdateRequest,
    PromocionCreateRequest,
    PromocionOut,
    PromocionUpdateRequest,
    VentaAnularRequest,
    VentaCreateRequest,
    VentaDetailOut,
    VentaListItemOut,
    VentaVincularSolRequest,
)

router = APIRouter()


# =============================================================================
# A. CLIENTES (/api/v1/clientes) — RN-04 (Sin RUS)
# =============================================================================
@router.get(
    "/clientes",
    response_model=PaginatedResponse[ClienteOut],
    tags=["POS & CRM - Clientes"],
)
async def list_clientes_endpoint(
    q: str | None = Query(default=None),
    tipo_documento_id: UUID | None = Query(default=None),
    segmento: str | None = Query(default=None),
    activo: bool | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_permission("crm_clientes", "VER_CLIENTES")
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ClienteOut]:
    return await service.list_clientes_service(
        db,
        user,
        q=q,
        tipo_documento_id=tipo_documento_id,
        segmento=segmento,
        activo=activo,
        sucursal_id=sucursal_id,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/clientes/{cliente_id}",
    response_model=ClienteDetailOut,
    tags=["POS & CRM - Clientes"],
)
async def get_cliente_endpoint(
    cliente_id: UUID,
    user: AuthContext = Depends(
        require_permission("crm_clientes", "VER_CLIENTES")
    ),
    db: AsyncSession = Depends(get_db),
) -> ClienteDetailOut:
    return await service.get_cliente_service(db, user, cliente_id)


@router.post(
    "/clientes",
    response_model=ClienteOut,
    status_code=status.HTTP_201_CREATED,
    tags=["POS & CRM - Clientes"],
)
async def create_cliente_endpoint(
    payload: ClienteCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("crm_clientes", "CREAR_EDITAR_CLIENTE")
    ),
    db: AsyncSession = Depends(get_db),
) -> ClienteOut:
    return await service.create_cliente_service(db, user, payload, request)


@router.put(
    "/clientes/{cliente_id}",
    response_model=ClienteOut,
    tags=["POS & CRM - Clientes"],
)
async def update_cliente_endpoint(
    cliente_id: UUID,
    payload: ClienteUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("crm_clientes", "CREAR_EDITAR_CLIENTE")
    ),
    db: AsyncSession = Depends(get_db),
) -> ClienteOut:
    return await service.update_cliente_service(
        db, user, cliente_id, payload, request
    )


@router.patch(
    "/clientes/{cliente_id}/estado",
    response_model=ClienteOut,
    tags=["POS & CRM - Clientes"],
)
async def toggle_cliente_estado_endpoint(
    cliente_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("crm_clientes", "CREAR_EDITAR_CLIENTE")
    ),
    db: AsyncSession = Depends(get_db),
) -> ClienteOut:
    return await service.toggle_cliente_estado_service(
        db, user, cliente_id, payload.resolved_bool, request
    )


@router.delete(
    "/clientes/{cliente_id}",
    tags=["POS & CRM - Clientes"],
)
async def delete_cliente_endpoint(
    cliente_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("crm_clientes", "ELIMINAR_CLIENTE")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_cliente_service(db, user, cliente_id, request)


# =============================================================================
# B. PROMOCIONES (/api/v1/promociones)
# =============================================================================
@router.get(
    "/promociones",
    response_model=PaginatedResponse[PromocionOut],
    tags=["POS - Promociones"],
)
async def list_promociones_endpoint(
    q: str | None = Query(default=None),
    tipo: str | None = Query(default=None),
    aplica_a: str | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    solo_vigentes: bool = Query(default=False),
    activo: bool | None = Query(default=None),
    activa: bool | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_any_permission(("promociones", "VER"), ("ventas_pos", "ACCESO"))
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[PromocionOut]:
    resolved_activo = activa if activa is not None else activo
    return await service.list_promociones_service(
        db,
        user,
        q=q,
        tipo=tipo,
        aplica_a=aplica_a,
        sucursal_id=sucursal_id,
        solo_vigentes=solo_vigentes,
        activo=resolved_activo,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/promociones",
    response_model=PromocionOut,
    status_code=status.HTTP_201_CREATED,
    tags=["POS - Promociones"],
)
async def create_promocion_endpoint(
    payload: PromocionCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("promociones", "CREAR")),
    db: AsyncSession = Depends(get_db),
) -> PromocionOut:
    return await service.create_promocion_service(db, user, payload, request)


@router.put(
    "/promociones/{promocion_id}",
    response_model=PromocionOut,
    tags=["POS - Promociones"],
)
async def update_promocion_endpoint(
    promocion_id: UUID,
    payload: PromocionUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("promociones", "EDITAR")),
    db: AsyncSession = Depends(get_db),
) -> PromocionOut:
    return await service.update_promocion_service(
        db, user, promocion_id, payload, request
    )


@router.patch(
    "/promociones/{promocion_id}/estado",
    response_model=PromocionOut,
    tags=["POS - Promociones"],
)
async def toggle_promocion_estado_endpoint(
    promocion_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("promociones", "EDITAR")),
    db: AsyncSession = Depends(get_db),
) -> PromocionOut:
    return await service.toggle_promocion_estado_service(
        db, user, promocion_id, payload.resolved_bool, request
    )


@router.delete(
    "/promociones/{promocion_id}",
    tags=["POS - Promociones"],
)
async def delete_promocion_endpoint(
    promocion_id: UUID,
    request: Request,
    user: AuthContext = Depends(require_permission("promociones", "ELIMINAR")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_promocion_service(db, user, promocion_id, request)


# =============================================================================
# C. SESIONES DE CAJA Y ARQUEO (/api/v1/caja/sesiones) — RN-01, RN-07
# =============================================================================
@router.get(
    "/caja/sesiones",
    response_model=PaginatedResponse[CajaSesionOut],
    tags=["POS - Caja y Turnos"],
)
async def list_caja_sesiones_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    usuario_id: UUID | None = Query(default=None),
    estado: str | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(require_permission("caja", "VER")),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CajaSesionOut]:
    return await service.list_caja_sesiones_service(
        db,
        user,
        sucursal_id=sucursal_id,
        usuario_id=usuario_id,
        estado=estado,
        desde=desde,
        hasta=hasta,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/caja/sesiones/activa",
    response_model=CajaEstadoSedeOut,
    tags=["POS - Caja y Turnos"],
)
async def get_caja_sesion_activa_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    user: AuthContext = Depends(
        require_any_permission(("caja", "VER"), ("ventas_pos", "ACCESO"))
    ),
    db: AsyncSession = Depends(get_db),
) -> CajaEstadoSedeOut:
    return await service.get_caja_sesion_activa_service(
        db, user, sucursal_id=sucursal_id
    )


@router.post(
    "/caja/sesiones/abrir",
    response_model=CajaSesionOut,
    status_code=status.HTTP_201_CREATED,
    tags=["POS - Caja y Turnos"],
)
async def abrir_caja_sesion_endpoint(
    payload: CajaAbrirRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("caja", "ABRIR_CERRAR_CAJA")
    ),
    db: AsyncSession = Depends(get_db),
) -> CajaSesionOut:
    return await service.abrir_caja_sesion_service(db, user, payload, request)


@router.post(
    "/caja/sesiones/{sesion_id}/movimientos",
    response_model=CajaSesionOut,
    tags=["POS - Caja y Turnos"],
)
async def registrar_movimiento_caja_endpoint(
    sesion_id: UUID,
    payload: CajaMovimientoManualRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("caja", "REGISTRAR_MOVIMIENTO_CAJA")
    ),
    db: AsyncSession = Depends(get_db),
) -> CajaSesionOut:
    return await service.registrar_movimiento_caja_service(
        db, user, sesion_id, payload, request
    )


@router.post(
    "/caja/sesiones/{sesion_id}/cerrar",
    response_model=CajaSesionOut,
    tags=["POS - Caja y Turnos"],
)
async def cerrar_caja_sesion_endpoint(
    sesion_id: UUID,
    payload: CajaCerrarRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("caja", "ABRIR_CERRAR_CAJA")
    ),
    db: AsyncSession = Depends(get_db),
) -> CajaSesionOut:
    return await service.cerrar_caja_sesion_service(
        db, user, sesion_id, payload, request
    )


@router.post(
    "/caja/sesiones/{sesion_id}/desbloquear",
    response_model=CajaSesionOut,
    tags=["POS - Caja y Turnos"],
)
async def desbloquear_caja_sesion_endpoint(
    sesion_id: UUID,
    payload: CajaDesbloquearRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("caja", "DESBLOQUEAR_TERMINAL")
    ),
    db: AsyncSession = Depends(get_db),
) -> CajaSesionOut:
    return await service.desbloquear_caja_sesion_service(
        db, user, sesion_id, payload, request
    )


# =============================================================================
# D. VENTAS POS ATÓMICAS Y TBF (/api/v1/ventas)
# =============================================================================
@router.get(
    "/ventas",
    response_model=PaginatedResponse[VentaListItemOut],
    tags=["POS & TBF - Ventas"],
)
async def list_ventas_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    caja_sesion_id: UUID | None = Query(default=None),
    cliente_id: UUID | None = Query(default=None),
    usuario_id: UUID | None = Query(default=None),
    tipo_comprobante: str | None = Query(default=None),
    condicion_pago: str | None = Query(default=None),
    estado_venta: str | None = Query(default=None),
    estado_sunat: str | None = Query(default=None),
    canal_emision: str | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_any_permission(("tbf", "VER"), ("ventas_pos", "ACCESO"))
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[VentaListItemOut]:
    return await service.list_ventas_service(
        db,
        user,
        sucursal_id=sucursal_id,
        caja_sesion_id=caja_sesion_id,
        cliente_id=cliente_id,
        usuario_id=usuario_id,
        tipo_comprobante=tipo_comprobante,
        condicion_pago=condicion_pago,
        estado_venta=estado_venta,
        estado_sunat=estado_sunat,
        canal_emision=canal_emision,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/ventas/{venta_id}",
    response_model=VentaDetailOut,
    tags=["POS & TBF - Ventas"],
)
async def get_venta_endpoint(
    venta_id: UUID,
    user: AuthContext = Depends(
        require_any_permission(("tbf", "VER"), ("ventas_pos", "ACCESO"))
    ),
    db: AsyncSession = Depends(get_db),
) -> VentaDetailOut:
    return await service.get_venta_service(db, user, venta_id)


@router.post(
    "/ventas",
    response_model=VentaDetailOut,
    status_code=status.HTTP_201_CREATED,
    tags=["POS & TBF - Ventas"],
)
async def create_venta_endpoint(
    payload: VentaCreateRequest,
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> VentaDetailOut:
    return await service.create_venta_service(db, user, payload, request)


@router.patch(
    "/ventas/{venta_id}/vincular-sol",
    response_model=VentaDetailOut,
    tags=["POS & TBF - Ventas"],
)
async def vincular_comprobante_sol_endpoint(
    venta_id: UUID,
    payload: VentaVincularSolRequest,
    request: Request,
    user: AuthContext = Depends(
        require_any_permission(
            ("tbf", "CONSULTAR_SUNAT"),
            ("tbf", "VER"),
            ("empresa", "EDITAR_DATOS_UBI"),
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> VentaDetailOut:
    return await service.vincular_comprobante_sol_service(
        db, user, venta_id, payload, request
    )


@router.post(
    "/ventas/{venta_id}/anular",
    response_model=VentaDetailOut,
    tags=["POS & TBF - Ventas"],
)
async def anular_venta_endpoint(
    venta_id: UUID,
    payload: VentaAnularRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("tbf", "ANULAR_COMPROBANTE")
    ),
    db: AsyncSession = Depends(get_db),
) -> VentaDetailOut:
    return await service.anular_venta_service(
        db, user, venta_id, payload, request
    )
