from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user, require_permission
from app.modules.catalogo import importer, service
from app.modules.catalogo.schemas import (
    CategoriaCreateRequest,
    CategoriaNodoOut,
    CategoriasCatalogoOut,
    CategoriaUpdateRequest,
    ImportConfirmResponse,
    ImportPreviewResponse,
    ProductoCreateRequest,
    ProductoOut,
    ProductoUpdateRequest,
    ServicioCreateRequest,
    ServicioOut,
    ServicioUpdateRequest,
)
from app.modules.iam_empresa.schemas import EstadoActivoPatch, PaginatedResponse

router = APIRouter()


# =============================================================================
# 1. ÁRBOL DE CATEGORÍAS 3 NIVELES (/api/v1/categorias)
# =============================================================================
@router.get(
    "/categorias",
    response_model=CategoriasCatalogoOut,
    tags=["Catálogo - Categorías"],
)
async def list_categorias_endpoint(
    nivel: str | None = Query(default=None),
    parent_id: UUID | None = Query(default=None),
    activo: bool | None = Query(default=None),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CategoriasCatalogoOut:
    return await service.list_categorias_service(
        db, user, nivel=nivel, parent_id=parent_id, activo=activo
    )


@router.post(
    "/categorias",
    response_model=CategoriaNodoOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Catálogo - Categorías"],
)
async def create_categoria_endpoint(
    payload: CategoriaCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_FAMILIAS_CATEGORIAS")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.create_categoria_service(db, user, payload, request)


@router.put(
    "/categorias/{categoria_id}",
    response_model=CategoriaNodoOut,
    tags=["Catálogo - Categorías"],
)
async def update_categoria_endpoint(
    categoria_id: UUID,
    payload: CategoriaUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_FAMILIAS_CATEGORIAS")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.update_categoria_service(
        db, user, categoria_id, payload, request
    )


@router.patch(
    "/categorias/{categoria_id}/estado",
    response_model=CategoriaNodoOut,
    tags=["Catálogo - Categorías"],
)
async def toggle_categoria_estado_endpoint(
    categoria_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_FAMILIAS_CATEGORIAS")
    ),
    db: AsyncSession = Depends(get_db),
) -> Any:
    return await service.toggle_categoria_estado_service(
        db, user, categoria_id, payload.resolved_bool, request
    )


@router.delete(
    "/categorias/{categoria_id}",
    tags=["Catálogo - Categorías"],
)
async def delete_categoria_endpoint(
    categoria_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_FAMILIAS_CATEGORIAS")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_categoria_service(db, user, categoria_id, request)


# =============================================================================
# 2. PRODUCTOS Y VARIANTES (/api/v1/productos)
# =============================================================================
@router.get(
    "/productos",
    response_model=PaginatedResponse[ProductoOut],
    tags=["Catálogo - Productos"],
)
async def list_productos_endpoint(
    q: str | None = Query(default=None),
    familia_id: UUID | None = Query(default=None),
    categoria_id: UUID | None = Query(default=None),
    subcategoria_id: UUID | None = Query(default=None),
    tipo_producto: str | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    almacen_id: UUID | None = Query(default=None),
    lote_id: UUID | None = Query(default=None),
    solo_con_stock: bool = Query(default=False),
    activo: bool | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "VER_PRODUCTOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ProductoOut]:
    return await service.list_productos_service(
        db,
        user,
        q=q,
        familia_id=familia_id,
        categoria_id=categoria_id,
        subcategoria_id=subcategoria_id,
        tipo_producto=tipo_producto,
        sucursal_id=sucursal_id,
        almacen_id=almacen_id,
        lote_id=lote_id,
        solo_con_stock=solo_con_stock,
        activo=activo,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/productos/{producto_id}",
    response_model=ProductoOut,
    tags=["Catálogo - Productos"],
)
async def get_producto_endpoint(
    producto_id: UUID,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "VER_PRODUCTOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> ProductoOut:
    return await service.get_producto_service(db, user, producto_id)


@router.post(
    "/productos",
    response_model=ProductoOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Catálogo - Productos"],
)
async def create_producto_endpoint(
    payload: ProductoCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "CREAR_PRODUCTO")
    ),
    db: AsyncSession = Depends(get_db),
) -> ProductoOut:
    return await service.create_producto_service(db, user, payload, request)


@router.put(
    "/productos/{producto_id}",
    response_model=ProductoOut,
    tags=["Catálogo - Productos"],
)
async def update_producto_endpoint(
    producto_id: UUID,
    payload: ProductoUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "EDITAR_PRODUCTO")
    ),
    db: AsyncSession = Depends(get_db),
) -> ProductoOut:
    return await service.update_producto_service(
        db, user, producto_id, payload, request
    )


@router.patch(
    "/productos/{producto_id}/estado",
    response_model=ProductoOut,
    tags=["Catálogo - Productos"],
)
async def toggle_producto_estado_endpoint(
    producto_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "ELIMINAR_PRODUCTO")
    ),
    db: AsyncSession = Depends(get_db),
) -> ProductoOut:
    return await service.toggle_producto_estado_service(
        db, user, producto_id, payload.resolved_bool, request
    )


@router.delete(
    "/productos/{producto_id}",
    tags=["Catálogo - Productos"],
)
async def delete_producto_endpoint(
    producto_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "ELIMINAR_PRODUCTO")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_producto_service(db, user, producto_id, request)


# =============================================================================
# 3. SERVICIOS (/api/v1/servicios — RN-03 Unidad SUNAT ZZ)
# =============================================================================
@router.get(
    "/servicios",
    response_model=PaginatedResponse[ServicioOut],
    tags=["Catálogo - Servicios"],
)
async def list_servicios_endpoint(
    q: str | None = Query(default=None),
    familia_id: UUID | None = Query(default=None),
    categoria_id: UUID | None = Query(default=None),
    sucursal_id: UUID | None = Query(default=None),
    activo: bool | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ServicioOut]:
    return await service.list_servicios_service(
        db,
        user,
        q=q,
        familia_id=familia_id,
        categoria_id=categoria_id,
        sucursal_id=sucursal_id,
        activo=activo,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/servicios",
    response_model=ServicioOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Catálogo - Servicios"],
)
async def create_servicio_endpoint(
    payload: ServicioCreateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_SERVICIOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> ServicioOut:
    return await service.create_servicio_service(db, user, payload, request)


@router.put(
    "/servicios/{servicio_id}",
    response_model=ServicioOut,
    tags=["Catálogo - Servicios"],
)
async def update_servicio_endpoint(
    servicio_id: UUID,
    payload: ServicioUpdateRequest,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_SERVICIOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> ServicioOut:
    return await service.update_servicio_service(
        db, user, servicio_id, payload, request
    )


@router.patch(
    "/servicios/{servicio_id}/estado",
    response_model=ServicioOut,
    tags=["Catálogo - Servicios"],
)
async def toggle_servicio_estado_endpoint(
    servicio_id: UUID,
    payload: EstadoActivoPatch,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_SERVICIOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> ServicioOut:
    return await service.toggle_servicio_estado_service(
        db, user, servicio_id, payload.resolved_bool, request
    )


@router.delete(
    "/servicios/{servicio_id}",
    tags=["Catálogo - Servicios"],
)
async def delete_servicio_endpoint(
    servicio_id: UUID,
    request: Request,
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "GESTIONAR_SERVICIOS")
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await service.delete_servicio_service(db, user, servicio_id, request)


# =============================================================================
# 4. IMPORTADOR MASIVO EXCEL / CSV (/api/v1/catalogo/importar/*)
# =============================================================================
@router.get(
    "/catalogo/importar/plantilla",
    tags=["Catálogo - Importación Masiva"],
)
async def download_import_template_endpoint(
    _user: AuthContext = Depends(
        require_permission("inventario_catalogo", "IMPORTAR_DATASET")
    ),
) -> StreamingResponse:
    xlsx_bytes = importer.generate_template_xlsx_bytes()
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="plantilla_catalogo_ersoft_v1_1.xlsx"'
        },
    )


@router.post(
    "/catalogo/importar/preview",
    response_model=ImportPreviewResponse,
    tags=["Catálogo - Importación Masiva"],
)
async def preview_import_catalogo_endpoint(
    file: UploadFile = File(...),
    sucursal_id: UUID | None = Query(default=None),
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "IMPORTAR_DATASET")
    ),
    db: AsyncSession = Depends(get_db),
) -> ImportPreviewResponse:
    return await importer.preview_import_catalogo_service(
        db, user, file, sucursal_id=sucursal_id
    )


@router.post(
    "/catalogo/importar/confirmar",
    response_model=ImportConfirmResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Catálogo - Importación Masiva"],
)
async def confirm_import_catalogo_endpoint(
    request: Request,
    file: UploadFile = File(...),
    sucursal_id: UUID | None = Query(default=None),
    user: AuthContext = Depends(
        require_permission("inventario_catalogo", "IMPORTAR_DATASET")
    ),
    db: AsyncSession = Depends(get_db),
) -> ImportConfirmResponse:
    return await importer.confirm_import_catalogo_service(
        db, user, file, sucursal_id=sucursal_id, request=request
    )
