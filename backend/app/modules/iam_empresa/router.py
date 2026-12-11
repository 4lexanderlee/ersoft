from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user, require_permission
from app.modules.iam_empresa import service
from app.modules.iam_empresa.schemas import (
    AuditoriaLogOut,
    CuentaFinancieraCatalogoOut,
    EmpresaOut,
    EmpresaUpdateRequest,
    EstadoActivoPatch,
    LoginRequest,
    MetodoPagoCreateRequest,
    MetodoPagoOut,
    MetodoPagoUpdateRequest,
    PaginatedResponse,
    ProfileUpdateRequest,
    RefreshTokenRequest,
    RolCreateRequest,
    RolOut,
    RolUpdateRequest,
    SerieComprobanteCreateRequest,
    SerieComprobanteOut,
    SerieComprobanteUpdateRequest,
    SucursalCreateRequest,
    SucursalOut,
    SucursalUpdateRequest,
    TipoDocumentoOut,
    TokenResponse,
    UnidadMedidaOut,
    UserProfileOut,
    UsuarioCreateRequest,
    UsuarioOut,
    UsuarioUpdateRequest,
)

router = APIRouter()


# =============================================================================
# 1. AUTH & PERFIL (/api/v1/auth)
# =============================================================================
@router.post("/auth/login", response_model=TokenResponse, tags=["Auth & Perfil"])
async def login_endpoint(
    payload: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    auth_adapter: service.SupabaseAuthAdapter = Depends(
        service.get_supabase_auth_adapter
    ),
) -> TokenResponse:
    return await service.login_service(db, payload, auth_adapter, request)


@router.post("/auth/refresh", response_model=TokenResponse, tags=["Auth & Perfil"])
async def refresh_endpoint(
    payload: RefreshTokenRequest,
    db: AsyncSession = Depends(get_db),
    auth_adapter: service.SupabaseAuthAdapter = Depends(
        service.get_supabase_auth_adapter
    ),
) -> TokenResponse:
    return await service.refresh_token_service(db, payload, auth_adapter)


@router.post("/auth/logout", tags=["Auth & Perfil"])
async def logout_endpoint(
    request: Request,
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    auth_adapter: service.SupabaseAuthAdapter = Depends(
        service.get_supabase_auth_adapter
    ),
) -> dict[str, Any]:
    return await service.logout_service(db, user, auth_adapter, request)


@router.get("/auth/me", response_model=UserProfileOut, tags=["Auth & Perfil"])
async def get_me_endpoint(
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserProfileOut:
    return await service.get_me_service(db, user)


@router.patch("/auth/me", response_model=UserProfileOut, tags=["Auth & Perfil"])
async def update_me_endpoint(
    payload: ProfileUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("perfil", "EDITAR_DATOS")),
    db: AsyncSession = Depends(get_db),
) -> UserProfileOut:
    return await service.update_me_service(db, user, payload, request)


# =============================================================================
# 2. CATÁLOGOS BASE SUNAT (/api/v1/catalogos-base)
# =============================================================================
@router.get(
    "/catalogos-base/tipos-documento",
    response_model=list[TipoDocumentoOut],
    tags=["Catálogos Base"],
)
async def list_tipos_documento_endpoint(
    _user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_tipos_documento_service(db)


@router.get(
    "/catalogos-base/unidades-medida",
    response_model=list[UnidadMedidaOut],
    tags=["Catálogos Base"],
)
async def list_unidades_medida_endpoint(
    _user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_unidades_medida_service(db)


@router.get(
    "/catalogos-base/cuentas-financieras",
    response_model=list[CuentaFinancieraCatalogoOut],
    tags=["Catálogos Base"],
)
async def list_cuentas_financieras_catalogo_endpoint(
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_cuentas_financieras_catalogo_service(db, user)


# =============================================================================
# 3. EMPRESA (/api/v1/empresa)
# =============================================================================
@router.get("/empresa", response_model=EmpresaOut, tags=["Empresa"])
async def get_empresa_endpoint(
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> EmpresaOut:
    return await service.get_empresa_service(db, user)


@router.put("/empresa", response_model=EmpresaOut, tags=["Empresa"])
async def update_empresa_endpoint(
    payload: EmpresaUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "EDITAR_DATOS_UBI")),
    db: AsyncSession = Depends(get_db),
) -> EmpresaOut:
    return await service.update_empresa_service(db, user, payload, request)


# =============================================================================
# 4. SUCURSALES (/api/v1/sucursales)
# =============================================================================
@router.get(
    "/sucursales",
    response_model=PaginatedResponse[SucursalOut],
    tags=["Sucursales"],
)
async def list_sucursales_endpoint(
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_sucursales_service(db, user, limit=limit, offset=offset)


@router.post(
    "/sucursales",
    response_model=SucursalOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Sucursales"],
)
async def create_sucursal_endpoint(
    payload: SucursalCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SUCURSALES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.create_sucursal_service(db, user, payload, request)


@router.put(
    "/sucursales/{sucursal_id}",
    response_model=SucursalOut,
    tags=["Sucursales"],
)
async def update_sucursal_endpoint(
    sucursal_id: UUID,
    payload: SucursalUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SUCURSALES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.update_sucursal_service(
        db, user, sucursal_id, payload, request
    )


@router.patch(
    "/sucursales/{sucursal_id}/estado",
    response_model=SucursalOut,
    tags=["Sucursales"],
)
async def toggle_sucursal_estado_endpoint(
    sucursal_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SUCURSALES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.toggle_sucursal_estado_service(
        db, user, sucursal_id, payload.resolved_bool, request
    )


# =============================================================================
# 5. SERIES DE COMPROBANTE (/api/v1/series)
# =============================================================================
@router.get(
    "/series",
    response_model=PaginatedResponse[SerieComprobanteOut],
    tags=["Series de Comprobante"],
)
async def list_series_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    tipo_comprobante: str | None = Query(default=None),
    activa: bool | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_series_service(
        db,
        user,
        sucursal_id=sucursal_id,
        tipo_comprobante=tipo_comprobante,
        activa=activa,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/series",
    response_model=SerieComprobanteOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Series de Comprobante"],
)
async def create_serie_endpoint(
    payload: SerieComprobanteCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SERIES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.create_serie_service(db, user, payload, request)


@router.put(
    "/series/{serie_id}",
    response_model=SerieComprobanteOut,
    tags=["Series de Comprobante"],
)
async def update_serie_endpoint(
    serie_id: UUID,
    payload: SerieComprobanteUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SERIES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.update_serie_service(db, user, serie_id, payload, request)


@router.patch(
    "/series/{serie_id}/estado",
    response_model=SerieComprobanteOut,
    tags=["Series de Comprobante"],
)
async def toggle_serie_estado_endpoint(
    serie_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_SERIES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.toggle_serie_estado_service(
        db, user, serie_id, payload.resolved_bool, request
    )


# =============================================================================
# 6. MÉTODOS DE PAGO (/api/v1/metodos-pago)
# =============================================================================
@router.get(
    "/metodos-pago",
    response_model=PaginatedResponse[MetodoPagoOut],
    tags=["Métodos de Pago"],
)
async def list_metodos_pago_endpoint(
    activo: bool | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_metodos_pago_service(
        db, user, activo=activo, limit=limit, offset=offset
    )


@router.post(
    "/metodos-pago",
    response_model=MetodoPagoOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Métodos de Pago"],
)
async def create_metodo_pago_endpoint(
    payload: MetodoPagoCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("empresa", "GESTIONAR_METODOS_PAGO")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.create_metodo_pago_service(db, user, payload, request)


@router.put(
    "/metodos-pago/{metodo_id}",
    response_model=MetodoPagoOut,
    tags=["Métodos de Pago"],
)
async def update_metodo_pago_endpoint(
    metodo_id: UUID,
    payload: MetodoPagoUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("empresa", "GESTIONAR_METODOS_PAGO")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.update_metodo_pago_service(
        db, user, metodo_id, payload, request
    )


@router.patch(
    "/metodos-pago/{metodo_id}/estado",
    response_model=MetodoPagoOut,
    tags=["Métodos de Pago"],
)
async def toggle_metodo_pago_estado_endpoint(
    metodo_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("empresa", "GESTIONAR_METODOS_PAGO")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.toggle_metodo_pago_estado_service(
        db, user, metodo_id, payload.resolved_bool, request
    )


@router.delete("/metodos-pago/{metodo_id}", tags=["Métodos de Pago"])
async def delete_metodo_pago_endpoint(
    metodo_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("empresa", "GESTIONAR_METODOS_PAGO")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_metodo_pago_service(db, user, metodo_id, request)


# =============================================================================
# 7. ROLES Y PERMISOS (/api/v1/roles)
# =============================================================================
@router.get(
    "/roles",
    response_model=PaginatedResponse[RolOut],
    tags=["Roles y Permisos"],
)
async def list_roles_endpoint(
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_roles_service(db, user, limit=limit, offset=offset)


@router.post(
    "/roles",
    response_model=RolOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Roles y Permisos"],
)
async def create_rol_endpoint(
    payload: RolCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_ROLES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.create_rol_service(db, user, payload, request)


@router.put(
    "/roles/{rol_id}",
    response_model=RolOut,
    tags=["Roles y Permisos"],
)
async def update_rol_endpoint(
    rol_id: UUID,
    payload: RolUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_ROLES")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.update_rol_service(db, user, rol_id, payload, request)


@router.delete("/roles/{rol_id}", tags=["Roles y Permisos"])
async def delete_rol_endpoint(
    rol_id: UUID,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_ROLES")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_rol_service(db, user, rol_id, request)


# =============================================================================
# 8. USUARIOS (/api/v1/usuarios)
# =============================================================================
@router.get(
    "/usuarios",
    response_model=PaginatedResponse[UsuarioOut],
    tags=["Usuarios"],
)
async def list_usuarios_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    rol_id: UUID | None = Query(default=None),
    activo: bool | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_USUARIOS")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.list_usuarios_service(
        db,
        user,
        sucursal_id=sucursal_id,
        rol_id=rol_id,
        activo=activo,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/usuarios",
    response_model=UsuarioOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Usuarios"],
)
async def create_usuario_endpoint(
    payload: UsuarioCreateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_USUARIOS")),
    db: AsyncSession = Depends(get_db),
    auth_adapter: service.SupabaseAuthAdapter = Depends(
        service.get_supabase_auth_adapter
    ),
) -> UsuarioOut:
    return await service.create_usuario_service(
        db, user, payload, auth_adapter, request
    )


@router.put(
    "/usuarios/{usuario_id}",
    response_model=UsuarioOut,
    tags=["Usuarios"],
)
async def update_usuario_endpoint(
    usuario_id: UUID,
    payload: UsuarioUpdateRequest,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_USUARIOS")),
    db: AsyncSession = Depends(get_db),
    auth_adapter: service.SupabaseAuthAdapter = Depends(
        service.get_supabase_auth_adapter
    ),
) -> UsuarioOut:
    return await service.update_usuario_service(
        db, user, usuario_id, payload, auth_adapter, request
    )


@router.patch(
    "/usuarios/{usuario_id}/estado",
    response_model=UsuarioOut,
    tags=["Usuarios"],
)
async def toggle_usuario_estado_endpoint(
    usuario_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(require_permission("empresa", "GESTIONAR_USUARIOS")),
    db: AsyncSession = Depends(get_db),
) -> UsuarioOut:
    return await service.toggle_usuario_estado_service(
        db, user, usuario_id, payload.resolved_bool, request
    )


# =============================================================================
# 9. AUDITORÍA (/api/v1/auditoria) — ESTRICTAMENTE SOLO LECTURA (RN-08)
# =============================================================================
@router.get(
    "/auditoria",
    response_model=PaginatedResponse[AuditoriaLogOut],
    tags=["Auditoría"],
)
async def list_auditoria_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    modulo: str | None = Query(default=None),
    tipo_accion: str | None = Query(default=None),
    usuario_id: UUID | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[AuditoriaLogOut]:
    return await service.list_auditoria_service(
        db,
        user,
        sucursal_id=sucursal_id,
        modulo=modulo,
        tipo_accion=tipo_accion,
        usuario_id=usuario_id,
        desde=desde,
        hasta=hasta,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get("/auditoria/export", tags=["Auditoría"])
async def export_auditoria_endpoint(
    sucursal_id: UUID | None = Query(default=None),
    modulo: str | None = Query(default=None),
    tipo_accion: str | None = Query(default=None),
    usuario_id: UUID | None = Query(default=None),
    desde: datetime | date | None = Query(default=None),
    hasta: datetime | date | None = Query(default=None),
    q: str | None = Query(default=None),
    user: AuthContext = Depends(require_permission("auditoria", "EXPORTAR_BITACORA")),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    csv_content = await service.export_auditoria_csv_service(
        db,
        user,
        sucursal_id=sucursal_id,
        modulo=modulo,
        tipo_accion=tipo_accion,
        usuario_id=usuario_id,
        desde=desde,
        hasta=hasta,
        q=q,
    )
    return StreamingResponse(
        iter([csv_content]),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="auditoria_ersoft.csv"'
        },
    )
