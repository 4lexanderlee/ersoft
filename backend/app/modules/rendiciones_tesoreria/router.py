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
from app.modules.rendiciones_tesoreria import service
from app.modules.rendiciones_tesoreria.schemas import (
    AbonoCuentaCreateRequest,
    AbonoCuentaResultOut,
    BalanceInicialCreateRequest,
    BalanceInicialListResponse,
    BalanceInicialOut,
    BalanceInicialUpdateRequest,
    ConciliarMovimientoRequest,
    CuentaCobrarPagarCreateRequest,
    CuentaCobrarPagarDetailOut,
    CuentaCobrarPagarOut,
    CuentaFinancieraCreateRequest,
    CuentaFinancieraOut,
    CuentaFinancieraUpdateRequest,
    LiquidezResumenOut,
    MovimientoCuentaRendicionOut,
    MovimientoTesoreriaOut,
    ProveedorCreateRequest,
    ProveedorOut,
    ProveedorUpdateRequest,
    RendicionAprobarRequest,
    RendicionCreateRequest,
    RendicionRechazarRequest,
    TransferenciaCreateRequest,
    TransferenciaOut,
)

router = APIRouter()


# =============================================================================
# 1. PROVEEDORES (/api/v1/proveedores) — RN-04 (Sin RUS)
# =============================================================================
@router.get(
    "/proveedores",
    response_model=PaginatedResponse[ProveedorOut],
    tags=["Tesorería - Proveedores"],
)
async def list_proveedores_endpoint(
    q: str | None = Query(default=None),
    activo: bool | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_any_permission(("tesoreria", "VER_CXP"), ("tesoreria", "CREAR_CXP"))
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ProveedorOut]:
    return await service.list_proveedores_service(
        db,
        user,
        q=q,
        activo=activo,
        sucursal_id=sucursal_id,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/proveedores",
    response_model=ProveedorOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - Proveedores"],
)
async def create_proveedor_endpoint(
    payload: ProveedorCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "CREAR_CXP")),
    db: AsyncSession = Depends(get_db),
) -> ProveedorOut:
    return await service.create_proveedor_service(db, user, payload, request)


@router.put(
    "/proveedores/{proveedor_id}",
    response_model=ProveedorOut,
    tags=["Tesorería - Proveedores"],
)
async def update_proveedor_endpoint(
    proveedor_id: UUID,
    payload: ProveedorUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "CREAR_CXP")),
    db: AsyncSession = Depends(get_db),
) -> ProveedorOut:
    return await service.update_proveedor_service(
        db, user, proveedor_id, payload, request
    )


@router.patch(
    "/proveedores/{proveedor_id}/estado",
    response_model=ProveedorOut,
    tags=["Tesorería - Proveedores"],
)
async def toggle_proveedor_estado_endpoint(
    proveedor_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "CREAR_CXP")),
    db: AsyncSession = Depends(get_db),
) -> ProveedorOut:
    return await service.toggle_proveedor_estado_service(
        db, user, proveedor_id, payload.resolved_bool, request
    )


# =============================================================================
# 2. BALANCE INICIAL (/api/v1/tesoreria/balance-inicial) — RN-01
# =============================================================================
@router.get(
    "/tesoreria/balance-inicial",
    response_model=BalanceInicialListResponse,
    tags=["Tesorería - Balance Inicial"],
)
async def list_balance_inicial_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    tipo: str | None = Query(default=None),
    moneda: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_permission("tesoreria", "VER_BALANCE_INICIAL")
    ),
    db: AsyncSession = Depends(get_db),
) -> BalanceInicialListResponse:
    return await service.list_balance_inicial_service(
        db,
        user,
        sucursal_id=sucursal_id,
        tipo=tipo,
        moneda=moneda,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/tesoreria/balance-inicial",
    response_model=BalanceInicialOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - Balance Inicial"],
)
async def create_balance_inicial_endpoint(
    payload: BalanceInicialCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("tesoreria", "EDITAR_BALANCE_INICIAL")
    ),
    db: AsyncSession = Depends(get_db),
) -> BalanceInicialOut:
    return await service.create_balance_inicial_service(db, user, payload, request)


@router.put(
    "/tesoreria/balance-inicial/{balance_id}",
    response_model=BalanceInicialOut,
    tags=["Tesorería - Balance Inicial"],
)
async def update_balance_inicial_endpoint(
    balance_id: UUID,
    payload: BalanceInicialUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("tesoreria", "EDITAR_BALANCE_INICIAL")
    ),
    db: AsyncSession = Depends(get_db),
) -> BalanceInicialOut:
    return await service.update_balance_inicial_service(
        db, user, balance_id, payload, request
    )


@router.delete(
    "/tesoreria/balance-inicial/{balance_id}",
    tags=["Tesorería - Balance Inicial"],
)
async def delete_balance_inicial_endpoint(
    balance_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("tesoreria", "EDITAR_BALANCE_INICIAL")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_balance_inicial_service(db, user, balance_id, request)


# =============================================================================
# 3. CUENTAS FINANCIERAS Y LIQUIDEZ (/api/v1/tesoreria/cuentas, /liquidez)
# =============================================================================
@router.get(
    "/tesoreria/cuentas",
    response_model=PaginatedResponse[CuentaFinancieraOut],
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def list_cuentas_financieras_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    tipo_cuenta: str | None = Query(default=None),
    moneda: str | None = Query(default=None),
    activa: bool | None = Query(default=None),
    incluir_corporativas: bool = Query(default=True),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_permission("tesoreria", "VER_CUENTAS_BANCOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CuentaFinancieraOut]:
    return await service.list_cuentas_financieras_service(
        db,
        user,
        sucursal_id=sucursal_id,
        tipo_cuenta=tipo_cuenta,
        moneda=moneda,
        activa=activa,
        incluir_corporativas=incluir_corporativas,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/tesoreria/cuentas",
    response_model=CuentaFinancieraOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def create_cuenta_financiera_endpoint(
    payload: CuentaFinancieraCreateRequest,
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CuentaFinancieraOut:
    return await service.create_cuenta_financiera_service(db, user, payload, request)


@router.put(
    "/tesoreria/cuentas/{cuenta_id}",
    response_model=CuentaFinancieraOut,
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def update_cuenta_financiera_endpoint(
    cuenta_id: UUID,
    payload: CuentaFinancieraUpdateRequest,
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CuentaFinancieraOut:
    return await service.update_cuenta_financiera_service(
        db, user, cuenta_id, payload, request
    )


@router.patch(
    "/tesoreria/cuentas/{cuenta_id}/estado",
    response_model=CuentaFinancieraOut,
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def toggle_cuenta_financiera_estado_endpoint(
    cuenta_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CuentaFinancieraOut:
    return await service.toggle_cuenta_financiera_estado_service(
        db, user, cuenta_id, payload.resolved_bool, request
    )


@router.delete(
    "/tesoreria/cuentas/{cuenta_id}",
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def delete_cuenta_financiera_endpoint(
    cuenta_id: UUID,
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_cuenta_financiera_service(db, user, cuenta_id, request)


@router.get(
    "/tesoreria/liquidez",
    response_model=LiquidezResumenOut,
    tags=["Tesorería - Cuentas y Liquidez"],
)
async def get_liquidez_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    incluir_corporativas: bool = Query(default=True),
    user: AuthContext = Depends(
        require_any_permission(
            ("tesoreria", "VER_CUENTAS_BANCOS"), ("tesoreria", "VER_CXC")
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> LiquidezResumenOut:
    return await service.get_liquidez_service(
        db,
        user,
        sucursal_id=sucursal_id,
        incluir_corporativas=incluir_corporativas,
    )


# =============================================================================
# 4. KARDEX DE TESORERÍA, TRANSFERENCIAS Y CONCILIACIÓN (RN-08: INSERT-only)
# =============================================================================
@router.get(
    "/tesoreria/movimientos",
    response_model=PaginatedResponse[MovimientoTesoreriaOut],
    tags=["Tesorería - Movimientos y Transferencias"],
)
async def list_movimientos_tesoreria_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    cuenta_id: UUID | None = Query(default=None),
    tipo: str | None = Query(default=None),
    origen_modulo: str | None = Query(default=None),
    moneda: str | None = Query(default=None),
    estado_conciliacion: str | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_permission("tesoreria", "VER_CUENTAS_BANCOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[MovimientoTesoreriaOut]:
    return await service.list_movimientos_tesoreria_service(
        db,
        user,
        sucursal_id=sucursal_id,
        cuenta_id=cuenta_id,
        tipo=tipo,
        origen_modulo=origen_modulo,
        moneda=moneda,
        estado_conciliacion=estado_conciliacion,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/tesoreria/transferencias",
    response_model=TransferenciaOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - Movimientos y Transferencias"],
)
async def create_transferencia_endpoint(
    payload: TransferenciaCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "TRANSFERIR_FONDOS")),
    db: AsyncSession = Depends(get_db),
) -> TransferenciaOut:
    return await service.create_transferencia_service(db, user, payload, request)


@router.patch(
    "/tesoreria/movimientos/{movimiento_id}/conciliar",
    response_model=MovimientoTesoreriaOut,
    tags=["Tesorería - Movimientos y Transferencias"],
)
async def conciliar_movimiento_tesoreria_endpoint(
    movimiento_id: UUID,
    payload: ConciliarMovimientoRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("tesoreria", "CONCILIAR_MOVIMIENTOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> MovimientoTesoreriaOut:
    return await service.conciliar_movimiento_tesoreria_service(
        db, user, movimiento_id, payload, request
    )


# =============================================================================
# 5. CARTERA CxC Y OBLIGACIONES CxP (/api/v1/tesoreria/cuentas-cobrar-pagar)
# =============================================================================
@router.get(
    "/tesoreria/cuentas-cobrar-pagar",
    response_model=PaginatedResponse[CuentaCobrarPagarOut],
    tags=["Tesorería - CxC y CxP"],
)
async def list_cuentas_cobrar_pagar_endpoint(
    tipo: str | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    estado: str | None = Query(default=None),
    moneda: str | None = Query(default=None),
    cliente_id: UUID | None = Query(default=None),
    proveedor_id: UUID | None = Query(default=None),
    desde: date | datetime | None = Query(default=None),
    hasta: date | datetime | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_any_permission(("tesoreria", "VER_CXC"), ("tesoreria", "VER_CXP"))
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CuentaCobrarPagarOut]:
    return await service.list_cuentas_cobrar_pagar_service(
        db,
        user,
        tipo=tipo,
        sucursal_id=sucursal_id,
        estado=estado,
        moneda=moneda,
        cliente_id=cliente_id,
        proveedor_id=proveedor_id,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/tesoreria/cuentas-cobrar-pagar/{cuenta_id}",
    response_model=CuentaCobrarPagarDetailOut,
    tags=["Tesorería - CxC y CxP"],
)
async def get_cuenta_cobrar_pagar_endpoint(
    cuenta_id: UUID,
    user: AuthContext = Depends(
        require_any_permission(("tesoreria", "VER_CXC"), ("tesoreria", "VER_CXP"))
    ),
    db: AsyncSession = Depends(get_db),
) -> CuentaCobrarPagarDetailOut:
    return await service.get_cuenta_cobrar_pagar_service(db, user, cuenta_id)


@router.post(
    "/tesoreria/cuentas-cobrar-pagar",
    response_model=CuentaCobrarPagarOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - CxC y CxP"],
)
async def create_cxp_endpoint(
    payload: CuentaCobrarPagarCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "CREAR_CXP")),
    db: AsyncSession = Depends(get_db),
) -> CuentaCobrarPagarOut:
    return await service.create_cxp_service(db, user, payload, request)


@router.post(
    "/tesoreria/cuentas-cobrar-pagar/{cuenta_id}/abonos",
    response_model=AbonoCuentaResultOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - CxC y CxP"],
)
async def registrar_abono_cuenta_endpoint(
    cuenta_id: UUID,
    payload: AbonoCuentaCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_any_permission(("tesoreria", "COBRAR_CXC"), ("tesoreria", "PAGAR_CXP"))
    ),
    db: AsyncSession = Depends(get_db),
) -> AbonoCuentaResultOut:
    return await service.registrar_abono_cuenta_service(
        db, user, cuenta_id, payload, request
    )


# =============================================================================
# 6. RENDICIONES DE GASTOS (/api/v1/tesoreria/rendiciones)
# =============================================================================
@router.get(
    "/tesoreria/rendiciones",
    response_model=PaginatedResponse[MovimientoCuentaRendicionOut],
    tags=["Tesorería - Rendiciones de Gastos"],
)
async def list_rendiciones_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    estado: str | None = Query(default=None),
    categoria_gasto: str | None = Query(default=None),
    moneda: str | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_any_permission(
            ("tesoreria", "CREAR_RENDICION"), ("tesoreria", "APROBAR_RENDICION")
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[MovimientoCuentaRendicionOut]:
    return await service.list_rendiciones_service(
        db,
        user,
        sucursal_id=sucursal_id,
        estado=estado,
        categoria_gasto=categoria_gasto,
        moneda=moneda,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/tesoreria/rendiciones",
    response_model=MovimientoCuentaRendicionOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Tesorería - Rendiciones de Gastos"],
)
async def create_rendicion_endpoint(
    payload: RendicionCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "CREAR_RENDICION")),
    db: AsyncSession = Depends(get_db),
) -> MovimientoCuentaRendicionOut:
    return await service.create_rendicion_service(db, user, payload, request)


@router.post(
    "/tesoreria/rendiciones/{rendicion_id}/aprobar",
    response_model=MovimientoCuentaRendicionOut,
    tags=["Tesorería - Rendiciones de Gastos"],
)
async def aprobar_rendicion_endpoint(
    rendicion_id: UUID,
    payload: RendicionAprobarRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "APROBAR_RENDICION")),
    db: AsyncSession = Depends(get_db),
) -> MovimientoCuentaRendicionOut:
    return await service.aprobar_rendicion_service(
        db, user, rendicion_id, payload, request
    )


@router.post(
    "/tesoreria/rendiciones/{rendicion_id}/rechazar",
    response_model=MovimientoCuentaRendicionOut,
    tags=["Tesorería - Rendiciones de Gastos"],
)
async def rechazar_rendicion_endpoint(
    rendicion_id: UUID,
    payload: RendicionRechazarRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("tesoreria", "APROBAR_RENDICION")),
    db: AsyncSession = Depends(get_db),
) -> MovimientoCuentaRendicionOut:
    return await service.rechazar_rendicion_service(
        db, user, rendicion_id, payload, request
    )
