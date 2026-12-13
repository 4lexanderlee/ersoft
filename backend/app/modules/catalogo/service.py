from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from uuid import UUID

from fastapi import HTTPException, Request, status
from sqlalchemy import and_, delete, exists, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.audit import log_audit
from app.core.security import AuthContext, resolve_branch_scope
from app.modules.catalogo.models import (
    CategoriaNodo,
    Producto,
    ProductoVariante,
    Servicio,
)
from app.modules.catalogo.schemas import (
    CategoriaCreateRequest,
    CategoriaNodoOut,
    CategoriasCatalogoOut,
    CategoriaTreeNodeOut,
    CategoriaUpdateRequest,
    InventarioPosicionOut,
    ProductoCreateRequest,
    ProductoOut,
    ProductoUpdateRequest,
    ProductoVarianteInput,
    ProductoVarianteOut,
    ServicioCreateRequest,
    ServicioOut,
    ServicioUpdateRequest,
)
from app.modules.iam_empresa.models import Sucursal, UnidadMedida
from app.modules.iam_empresa.schemas import PaginatedResponse
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento, Lote

ZERO_QTY = Decimal("0.000")
ZERO_COST = Decimal("0.0000")
ZERO_MONEY = Decimal("0.00")


def q2(value: Decimal | int | float | str) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def q3(value: Decimal | int | float | str) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


def q4(value: Decimal | int | float | str) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def is_whole_quantity(value: Decimal) -> bool:
    return value == value.to_integral_value()


def can_view_costs(user: AuthContext) -> bool:
    return user.has_permission("inventario_catalogo", "VER_COSTOS_COMPRA")


def _model_to_dict(instance: Any, exclude: set[str] | None = None) -> dict[str, Any]:
    excluded = exclude or set()
    return {
        col.name: getattr(instance, col.name)
        for col in instance.__table__.columns
        if col.name not in excluded
    }


def _generate_sku(prefix: str = "PRD") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


# =============================================================================
# 1. ÁRBOL DE CATEGORÍAS 3 NIVELES (/api/v1/categorias)
# =============================================================================
def _build_category_tree(nodes: list[CategoriaNodo]) -> list[CategoriaTreeNodeOut]:
    by_id: dict[UUID, CategoriaTreeNodeOut] = {}
    children_map: dict[UUID | None, list[CategoriaTreeNodeOut]] = defaultdict(list)

    for node in nodes:
        dto = CategoriaTreeNodeOut(
            id=node.id,
            empresa_id=node.empresa_id,
            sucursal_id=node.sucursal_id,
            parent_id=node.parent_id,
            nivel=node.nivel,
            codigo=node.codigo,
            nombre=node.nombre,
            descripcion=node.descripcion,
            orden=node.orden,
            activo=node.activo,
            created_at=node.created_at,
            updated_at=node.updated_at,
            children=[],
        )
        by_id[node.id] = dto
        children_map[node.parent_id].append(dto)

    for node_id, dto in by_id.items():
        dto.children = children_map.get(node_id, [])

    # Raíces: nodos FAMILIA (parent_id is None) o huérfanos filtrados cuyo padre no esté en el subset
    roots: list[CategoriaTreeNodeOut] = []
    for dto in by_id.values():
        if dto.parent_id is None or dto.parent_id not in by_id:
            roots.append(dto)
    return roots


async def _validate_parent_for_level(
    db: AsyncSession,
    empresa_id: UUID,
    nivel: str,
    parent_id: UUID | None,
    current_id: UUID | None = None,
) -> None:
    if nivel == "FAMILIA":
        if parent_id is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Un nodo de nivel FAMILIA no puede tener parent_id.",
            )
        return

    if parent_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Un nodo de nivel {nivel} requiere parent_id.",
        )

    if current_id is not None and parent_id == current_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Una categoría no puede ser padre de sí misma.",
        )

    parent = (
        await db.execute(
            select(CategoriaNodo).where(
                CategoriaNodo.id == parent_id,
                CategoriaNodo.empresa_id == empresa_id,
            )
        )
    ).scalar_one_or_none()
    if parent is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El nodo padre indicado no existe en la empresa.",
        )

    expected_parent_level = "FAMILIA" if nivel == "CATEGORIA" else "CATEGORIA"
    if parent.nivel != expected_parent_level:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Jerarquía inválida: un nodo {nivel} solo puede ser hijo de un nodo "
                f"{expected_parent_level} (recibido padre de nivel {parent.nivel})."
            ),
        )


async def _ensure_unique_sibling_name(
    db: AsyncSession,
    empresa_id: UUID,
    nivel: str,
    parent_id: UUID | None,
    nombre: str,
    exclude_id: UUID | None = None,
) -> None:
    filters: list[Any] = [
        CategoriaNodo.empresa_id == empresa_id,
        CategoriaNodo.nivel == nivel,
        func.lower(CategoriaNodo.nombre) == nombre.strip().lower(),
    ]
    if parent_id is None:
        filters.append(CategoriaNodo.parent_id.is_(None))
    else:
        filters.append(CategoriaNodo.parent_id == parent_id)
    if exclude_id is not None:
        filters.append(CategoriaNodo.id != exclude_id)

    dup = (
        await db.execute(select(CategoriaNodo.id).where(*filters).limit(1))
    ).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un nodo {nivel} con el nombre '{nombre}' bajo el mismo nivel jerárquico.",
        )


async def list_categorias_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    nivel: str | None = None,
    parent_id: UUID | None = None,
    activo: bool | None = None,
) -> CategoriasCatalogoOut:
    base_filters: list[Any] = [CategoriaNodo.empresa_id == user.empresa_id]
    if activo is not None:
        base_filters.append(CategoriaNodo.activo.is_(activo))

    all_nodes = list(
        (
            await db.execute(
                select(CategoriaNodo)
                .where(*base_filters)
                .order_by(CategoriaNodo.orden.asc(), CategoriaNodo.nombre.asc())
            )
        )
        .scalars()
        .all()
    )

    filtered_items = all_nodes
    if nivel:
        norm_nivel = nivel.strip().upper()
        filtered_items = [n for n in filtered_items if n.nivel == norm_nivel]
    if parent_id is not None:
        filtered_items = [n for n in filtered_items if n.parent_id == parent_id]

    tree = _build_category_tree(all_nodes)
    flat_out = [CategoriaNodoOut.model_validate(n) for n in filtered_items]
    return CategoriasCatalogoOut(tree=tree, items=flat_out, total=len(flat_out))


async def create_categoria_service(
    db: AsyncSession,
    user: AuthContext,
    payload: CategoriaCreateRequest,
    request: Request | None = None,
) -> CategoriaNodo:
    scoped_branch: UUID | None = None
    if payload.sucursal_id is not None:
        scoped_branch = resolve_branch_scope(user, payload.sucursal_id)

    await _validate_parent_for_level(
        db, user.empresa_id, payload.nivel, payload.parent_id
    )
    await _ensure_unique_sibling_name(
        db, user.empresa_id, payload.nivel, payload.parent_id, payload.nombre
    )

    nodo = CategoriaNodo(
        empresa_id=user.empresa_id,
        sucursal_id=scoped_branch,
        parent_id=payload.parent_id,
        nivel=payload.nivel,
        codigo=payload.codigo,
        nombre=payload.nombre,
        descripcion=payload.descripcion,
        orden=payload.orden,
        activo=payload.activo,
    )
    db.add(nodo)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una categoría con el mismo nombre en ese nivel.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CREAR_CATEGORIA",
        entidad_nombre="categoria_nodo",
        entidad_id=nodo.id,
        descripcion_legible=f"Creación de {nodo.nivel} '{nodo.nombre}'.",
        datos_nuevos=_model_to_dict(nodo),
        request=request,
    )
    await db.commit()
    await db.refresh(nodo)
    return nodo


async def update_categoria_service(
    db: AsyncSession,
    user: AuthContext,
    categoria_id: UUID,
    payload: CategoriaUpdateRequest,
    request: Request | None = None,
) -> CategoriaNodo:
    nodo = (
        await db.execute(
            select(CategoriaNodo).where(
                CategoriaNodo.id == categoria_id,
                CategoriaNodo.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if nodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Categoría no encontrada."
        )

    effective_parent = (
        None
        if nodo.nivel == "FAMILIA"
        else (payload.parent_id if payload.parent_id is not None else nodo.parent_id)
    )
    if nodo.nivel == "FAMILIA" and payload.parent_id is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Un nodo de nivel FAMILIA no puede tener parent_id.",
        )

    await _validate_parent_for_level(
        db, user.empresa_id, nodo.nivel, effective_parent, current_id=nodo.id
    )
    await _ensure_unique_sibling_name(
        db,
        user.empresa_id,
        nodo.nivel,
        effective_parent,
        payload.nombre,
        exclude_id=nodo.id,
    )

    prev_snapshot = _model_to_dict(nodo)
    nodo.parent_id = effective_parent
    nodo.codigo = payload.codigo
    nodo.nombre = payload.nombre
    nodo.descripcion = payload.descripcion
    nodo.orden = payload.orden
    nodo.activo = payload.activo

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ACTUALIZAR_CATEGORIA",
        entidad_nombre="categoria_nodo",
        entidad_id=nodo.id,
        descripcion_legible=f"Actualización de {nodo.nivel} '{nodo.nombre}'.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(nodo),
        request=request,
    )
    await db.commit()
    await db.refresh(nodo)
    return nodo


async def toggle_categoria_estado_service(
    db: AsyncSession,
    user: AuthContext,
    categoria_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> CategoriaNodo:
    nodo = (
        await db.execute(
            select(CategoriaNodo).where(
                CategoriaNodo.id == categoria_id,
                CategoriaNodo.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if nodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Categoría no encontrada."
        )

    prev_snapshot = _model_to_dict(nodo)
    nodo.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CAMBIAR_ESTADO_CATEGORIA",
        entidad_nombre="categoria_nodo",
        entidad_id=nodo.id,
        descripcion_legible=(
            f"{nodo.nivel} '{nodo.nombre}' {'activada' if activo else 'desactivada'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(nodo),
        request=request,
    )
    await db.commit()
    await db.refresh(nodo)
    return nodo


async def delete_categoria_service(
    db: AsyncSession,
    user: AuthContext,
    categoria_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    nodo = (
        await db.execute(
            select(CategoriaNodo).where(
                CategoriaNodo.id == categoria_id,
                CategoriaNodo.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if nodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Categoría no encontrada."
        )

    child_count = (
        await db.execute(
            select(func.count())
            .select_from(CategoriaNodo)
            .where(
                CategoriaNodo.empresa_id == user.empresa_id,
                CategoriaNodo.parent_id == nodo.id,
            )
        )
    ).scalar_one()
    if child_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"No se puede eliminar '{nodo.nombre}' porque contiene {child_count} subnodo(s) hijos.",
        )

    prod_count = (
        await db.execute(
            select(func.count())
            .select_from(Producto)
            .where(
                Producto.empresa_id == user.empresa_id,
                or_(
                    Producto.familia_id == nodo.id,
                    Producto.categoria_id == nodo.id,
                    Producto.subcategoria_id == nodo.id,
                ),
            )
        )
    ).scalar_one()
    serv_count = (
        await db.execute(
            select(func.count())
            .select_from(Servicio)
            .where(
                Servicio.empresa_id == user.empresa_id,
                or_(
                    Servicio.familia_id == nodo.id,
                    Servicio.categoria_id == nodo.id,
                ),
            )
        )
    ).scalar_one()

    if prod_count > 0 or serv_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"No se puede eliminar '{nodo.nombre}' porque está asociada a "
                f"{prod_count} producto(s) y {serv_count} servicio(s)."
            ),
        )

    prev_snapshot = _model_to_dict(nodo)
    deleted_id = nodo.id
    deleted_name = nodo.nombre
    deleted_nivel = nodo.nivel

    await db.delete(nodo)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ELIMINAR_CATEGORIA",
        entidad_nombre="categoria_nodo",
        entidad_id=deleted_id,
        descripcion_legible=f"Eliminación de {deleted_nivel} '{deleted_name}'.",
        datos_previos=prev_snapshot,
        request=request,
    )
    await db.commit()
    return {"ok": True, "deleted_id": str(deleted_id)}


# =============================================================================
# 2. PRODUCTOS Y VARIANTES (/api/v1/productos) — CERO N+1 + RN-01 + COST MASKING
# =============================================================================
async def _validate_product_category_refs(
    db: AsyncSession,
    empresa_id: UUID,
    familia_id: UUID | None,
    categoria_id: UUID | None,
    subcategoria_id: UUID | None,
) -> None:
    requested_ids = [
        cid for cid in (familia_id, categoria_id, subcategoria_id) if cid is not None
    ]
    if not requested_ids:
        return

    rows = list(
        (
            await db.execute(
                select(CategoriaNodo).where(
                    CategoriaNodo.empresa_id == empresa_id,
                    CategoriaNodo.id.in_(requested_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    by_id = {n.id: n for n in rows}

    if familia_id is not None:
        fam = by_id.get(familia_id)
        if fam is None or fam.nivel != "FAMILIA":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="familia_id no existe o no corresponde a un nodo de nivel FAMILIA.",
            )
    if categoria_id is not None:
        cat = by_id.get(categoria_id)
        if cat is None or cat.nivel != "CATEGORIA":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="categoria_id no existe o no corresponde a un nodo de nivel CATEGORIA.",
            )
        if familia_id is not None and cat.parent_id != familia_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="categoria_id no pertenece a la familia_id seleccionada.",
            )
    if subcategoria_id is not None:
        sub = by_id.get(subcategoria_id)
        if sub is None or sub.nivel != "SUBCATEGORIA":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="subcategoria_id no existe o no corresponde a un nodo de nivel SUBCATEGORIA.",
            )
        if categoria_id is not None and sub.parent_id != categoria_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="subcategoria_id no pertenece a la categoria_id seleccionada.",
            )


async def _validate_product_unidad_medida(
    db: AsyncSession,
    unidad_medida_id: UUID,
) -> UnidadMedida:
    um = (
        await db.execute(
            select(UnidadMedida).where(
                UnidadMedida.id == unidad_medida_id,
                UnidadMedida.activo.is_(True),
            )
        )
    ).scalar_one_or_none()
    if um is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La unidad de medida seleccionada no existe o está inactiva.",
        )
    if um.es_servicio or um.codigo_sunat.strip().upper() == "ZZ":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="La unidad de medida 'ZZ' es exclusiva para Servicios (RN-03); use NIU, KGM, MTR o LTR para Productos.",
        )
    return um


async def _validate_stock_location(
    db: AsyncSession,
    user: AuthContext,
    almacen_id: UUID,
    lote_id: UUID | None,
) -> tuple[Almacen, Lote | None]:
    almacen = (
        await db.execute(
            select(Almacen).where(
                Almacen.id == almacen_id,
                Almacen.empresa_id == user.empresa_id,
                Almacen.activo.is_(True),
            )
        )
    ).scalar_one_or_none()
    if almacen is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El almacén indicado para el stock inicial no existe o está inactivo.",
        )
    resolve_branch_scope(user, almacen.sucursal_id)

    lote_obj: Lote | None = None
    if lote_id is not None:
        lote_obj = (
            await db.execute(
                select(Lote).where(
                    Lote.id == lote_id,
                    Lote.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if lote_obj is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El lote indicado no existe.",
            )
        if lote_obj.almacen_id != almacen.id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El lote seleccionado no pertenece al almacén indicado.",
            )
        if lote_obj.estado != "ACTIVO":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"El lote '{lote_obj.nombre}' no se encuentra ACTIVO (estado actual: {lote_obj.estado}).",
            )
    return almacen, lote_obj


async def _hydrate_productos_batch(
    db: AsyncSession,
    user: AuthContext,
    rows: list[Any],
    *,
    scoped_sucursal_id: UUID | None,
    almacen_id: UUID | None = None,
    lote_id: UUID | None = None,
) -> list[ProductoOut]:
    if not rows:
        return []

    show_costs = can_view_costs(user)
    product_ids = [row[0].id for row in rows]

    # 1. Batch query de variantes (0 N+1)
    variantes_rows = list(
        (
            await db.execute(
                select(ProductoVariante)
                .where(ProductoVariante.producto_id.in_(product_ids))
                .order_by(ProductoVariante.created_at.asc(), ProductoVariante.sku.asc())
            )
        )
        .scalars()
        .all()
    )

    # 2. Batch query de posiciones de inventario con JOIN almacen y LEFT JOIN lote (0 N+1)
    inv_filters: list[Any] = [
        Inventario.empresa_id == user.empresa_id,
        Inventario.producto_id.in_(product_ids),
    ]
    if scoped_sucursal_id is not None:
        inv_filters.append(Inventario.sucursal_id == scoped_sucursal_id)
    if almacen_id is not None:
        inv_filters.append(Inventario.almacen_id == almacen_id)
    if lote_id is not None:
        inv_filters.append(Inventario.lote_id == lote_id)

    inv_rows = (
        await db.execute(
            select(
                Inventario,
                Almacen.nombre.label("almacen_nombre"),
                Lote.codigo.label("lote_codigo"),
                Lote.nombre.label("lote_nombre"),
            )
            .join(Almacen, Almacen.id == Inventario.almacen_id)
            .outerjoin(Lote, Lote.id == Inventario.lote_id)
            .where(*inv_filters)
            .order_by(Almacen.nombre.asc(), Inventario.created_at.asc())
        )
    ).all()

    posiciones_by_prod: dict[UUID, list[InventarioPosicionOut]] = defaultdict(list)
    stock_by_variante: dict[UUID, Decimal] = defaultdict(lambda: ZERO_QTY)

    for inv_obj, alm_nombre, lt_codigo, lt_nombre in inv_rows:
        if inv_obj.variante_id is not None:
            stock_by_variante[inv_obj.variante_id] = q3(
                stock_by_variante[inv_obj.variante_id] + Decimal(str(inv_obj.stock_actual))
            )
        posiciones_by_prod[inv_obj.producto_id].append(
            InventarioPosicionOut(
                id=inv_obj.id,
                sucursal_id=inv_obj.sucursal_id,
                almacen_id=inv_obj.almacen_id,
                almacen_nombre=alm_nombre,
                lote_id=inv_obj.lote_id,
                lote_codigo=lt_codigo,
                lote_nombre=lt_nombre,
                producto_id=inv_obj.producto_id,
                variante_id=inv_obj.variante_id,
                stock_actual=q3(inv_obj.stock_actual),
                stock_comprometido=q3(inv_obj.stock_comprometido),
                costo_promedio=q4(inv_obj.costo_promedio) if show_costs else None,
                ubicacion_fisica=inv_obj.ubicacion_fisica,
            )
        )

    variantes_by_prod: dict[UUID, list[ProductoVarianteOut]] = defaultdict(list)
    for var in variantes_rows:
        variantes_by_prod[var.producto_id].append(
            ProductoVarianteOut(
                id=var.id,
                empresa_id=var.empresa_id,
                producto_id=var.producto_id,
                sku=var.sku,
                codigo_barras=var.codigo_barras,
                talla=var.talla,
                color=var.color,
                nombre_variante=var.nombre_variante,
                atributos_json=var.atributos_json or {},
                precio_venta=q2(var.precio_venta),
                costo_compra=q4(var.costo_compra) if show_costs else None,
                stock_actual=stock_by_variante[var.id],
                activo=var.activo,
                created_at=var.created_at,
                updated_at=var.updated_at,
            )
        )

    result: list[ProductoOut] = []
    for (
        prod,
        um_codigo,
        um_simbolo,
        fam_nombre,
        cat_nombre,
        sub_nombre,
        stock_total_agg,
        stock_comp_agg,
    ) in rows:
        result.append(
            ProductoOut(
                id=prod.id,
                empresa_id=prod.empresa_id,
                sucursal_id=prod.sucursal_id,
                unidad_medida_id=prod.unidad_medida_id,
                unidad_medida_codigo=um_codigo,
                unidad_medida_simbolo=um_simbolo,
                familia_id=prod.familia_id,
                familia_nombre=fam_nombre,
                categoria_id=prod.categoria_id,
                categoria_nombre=cat_nombre,
                subcategoria_id=prod.subcategoria_id,
                subcategoria_nombre=sub_nombre,
                sku=prod.sku,
                codigo_barras=prod.codigo_barras,
                codigo_producto_sunat=prod.codigo_producto_sunat,
                nombre=prod.nombre,
                descripcion=prod.descripcion,
                tipo_producto=prod.tipo_producto,
                codigo_afectacion_igv=prod.codigo_afectacion_igv,
                tipo_igv_nubefact=prod.tipo_igv_nubefact,
                permite_decimales=prod.permite_decimales,
                precio_venta=q2(prod.precio_venta),
                costo_compra=q4(prod.costo_compra) if show_costs else None,
                costo_promedio=q4(prod.costo_promedio) if show_costs else None,
                stock_minimo=q3(prod.stock_minimo),
                stock_total=q3(stock_total_agg or ZERO_QTY),
                stock_comprometido_total=q3(stock_comp_agg or ZERO_QTY),
                atributos_json=prod.atributos_json or {},
                imagen_url=prod.imagen_url,
                activo=prod.activo,
                variantes=variantes_by_prod.get(prod.id, []),
                existencias=posiciones_by_prod.get(prod.id, []),
                created_at=prod.created_at,
                updated_at=prod.updated_at,
            )
        )
    return result


async def list_productos_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    q: str | None = None,
    familia_id: UUID | None = None,
    categoria_id: UUID | None = None,
    subcategoria_id: UUID | None = None,
    tipo_producto: str | None = None,
    sucursal_id: UUID | None = None,
    almacen_id: UUID | None = None,
    lote_id: UUID | None = None,
    solo_con_stock: bool = False,
    activo: bool | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[ProductoOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    inv_sub_filters: list[Any] = [Inventario.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        inv_sub_filters.append(Inventario.sucursal_id == scoped_branch)
    if almacen_id is not None:
        inv_sub_filters.append(Inventario.almacen_id == almacen_id)
    if lote_id is not None:
        inv_sub_filters.append(Inventario.lote_id == lote_id)

    inv_agg = (
        select(
            Inventario.producto_id.label("producto_id"),
            func.coalesce(func.sum(Inventario.stock_actual), ZERO_QTY).label("stock_total"),
            func.coalesce(func.sum(Inventario.stock_comprometido), ZERO_QTY).label(
                "stock_comprometido_total"
            ),
            func.count(Inventario.id).label("posiciones_count"),
        )
        .where(*inv_sub_filters)
        .group_by(Inventario.producto_id)
        .subquery("inv_agg")
    )

    fam_alias = aliased(CategoriaNodo)
    cat_alias = aliased(CategoriaNodo)
    sub_alias = aliased(CategoriaNodo)

    filters: list[Any] = [Producto.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(Producto.sucursal_id.is_(None), Producto.sucursal_id == scoped_branch)
        )
    if familia_id is not None:
        filters.append(Producto.familia_id == familia_id)
    if categoria_id is not None:
        filters.append(Producto.categoria_id == categoria_id)
    if subcategoria_id is not None:
        filters.append(Producto.subcategoria_id == subcategoria_id)
    if tipo_producto:
        filters.append(Producto.tipo_producto == tipo_producto.strip().upper())
    if activo is not None:
        filters.append(Producto.activo.is_(activo))
    if almacen_id is not None or lote_id is not None:
        filters.append(func.coalesce(inv_agg.c.posiciones_count, 0) > 0)
    if solo_con_stock:
        filters.append(func.coalesce(inv_agg.c.stock_total, ZERO_QTY) > ZERO_QTY)

    if q and q.strip():
        term = f"%{q.strip()}%"
        variant_match = exists(
            select(ProductoVariante.id).where(
                ProductoVariante.producto_id == Producto.id,
                or_(
                    ProductoVariante.sku.ilike(term),
                    ProductoVariante.codigo_barras.ilike(term),
                    ProductoVariante.nombre_variante.ilike(term),
                ),
            )
        )
        filters.append(
            or_(
                Producto.nombre.ilike(term),
                Producto.sku.ilike(term),
                Producto.codigo_barras.ilike(term),
                variant_match,
            )
        )

    count_stmt = (
        select(func.count(Producto.id))
        .select_from(Producto)
        .outerjoin(inv_agg, inv_agg.c.producto_id == Producto.id)
        .where(*filters)
    )
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = (
        select(
            Producto,
            UnidadMedida.codigo.label("um_codigo"),
            UnidadMedida.simbolo.label("um_simbolo"),
            fam_alias.nombre.label("fam_nombre"),
            cat_alias.nombre.label("cat_nombre"),
            sub_alias.nombre.label("sub_nombre"),
            func.coalesce(inv_agg.c.stock_total, ZERO_QTY).label("stock_total"),
            func.coalesce(inv_agg.c.stock_comprometido_total, ZERO_QTY).label(
                "stock_comprometido_total"
            ),
        )
        .join(UnidadMedida, UnidadMedida.id == Producto.unidad_medida_id)
        .outerjoin(fam_alias, fam_alias.id == Producto.familia_id)
        .outerjoin(cat_alias, cat_alias.id == Producto.categoria_id)
        .outerjoin(sub_alias, sub_alias.id == Producto.subcategoria_id)
        .outerjoin(inv_agg, inv_agg.c.producto_id == Producto.id)
        .where(*filters)
        .order_by(Producto.created_at.desc(), Producto.nombre.asc())
        .limit(limit)
        .offset(offset)
    )
    rows = list((await db.execute(stmt)).all())
    items = await _hydrate_productos_batch(
        db,
        user,
        rows,
        scoped_sucursal_id=scoped_branch,
        almacen_id=almacen_id,
        lote_id=lote_id,
    )
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def get_producto_service(
    db: AsyncSession,
    user: AuthContext,
    producto_id: UUID,
) -> ProductoOut:
    scoped_branch = resolve_branch_scope(user, None)

    inv_sub_filters: list[Any] = [
        Inventario.empresa_id == user.empresa_id,
        Inventario.producto_id == producto_id,
    ]
    if scoped_branch is not None:
        inv_sub_filters.append(Inventario.sucursal_id == scoped_branch)

    inv_agg = (
        select(
            Inventario.producto_id.label("producto_id"),
            func.coalesce(func.sum(Inventario.stock_actual), ZERO_QTY).label("stock_total"),
            func.coalesce(func.sum(Inventario.stock_comprometido), ZERO_QTY).label(
                "stock_comprometido_total"
            ),
        )
        .where(*inv_sub_filters)
        .group_by(Inventario.producto_id)
        .subquery("inv_agg_single")
    )

    fam_alias = aliased(CategoriaNodo)
    cat_alias = aliased(CategoriaNodo)
    sub_alias = aliased(CategoriaNodo)

    filters: list[Any] = [
        Producto.id == producto_id,
        Producto.empresa_id == user.empresa_id,
    ]
    if scoped_branch is not None:
        filters.append(
            or_(Producto.sucursal_id.is_(None), Producto.sucursal_id == scoped_branch)
        )

    stmt = (
        select(
            Producto,
            UnidadMedida.codigo.label("um_codigo"),
            UnidadMedida.simbolo.label("um_simbolo"),
            fam_alias.nombre.label("fam_nombre"),
            cat_alias.nombre.label("cat_nombre"),
            sub_alias.nombre.label("sub_nombre"),
            func.coalesce(inv_agg.c.stock_total, ZERO_QTY).label("stock_total"),
            func.coalesce(inv_agg.c.stock_comprometido_total, ZERO_QTY).label(
                "stock_comprometido_total"
            ),
        )
        .join(UnidadMedida, UnidadMedida.id == Producto.unidad_medida_id)
        .outerjoin(fam_alias, fam_alias.id == Producto.familia_id)
        .outerjoin(cat_alias, cat_alias.id == Producto.categoria_id)
        .outerjoin(sub_alias, sub_alias.id == Producto.subcategoria_id)
        .outerjoin(inv_agg, inv_agg.c.producto_id == Producto.id)
        .where(*filters)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Producto no encontrado."
        )

    hydrated = await _hydrate_productos_batch(
        db, user, [row], scoped_sucursal_id=scoped_branch
    )
    return hydrated[0]


async def _register_initial_stock_entry(
    db: AsyncSession,
    user: AuthContext,
    *,
    producto: Producto,
    variante_id: UUID | None,
    cantidad: Decimal,
    costo_unitario: Decimal,
    almacen_id: UUID | None,
    lote_id: UUID | None,
    ubicacion_fisica: str | None = None,
) -> None:
    if cantidad <= ZERO_QTY:
        return
    if almacen_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Se requiere 'almacen_id' cuando se especifica stock_inicial > 0.",
        )
    if not producto.permite_decimales and not is_whole_quantity(cantidad):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"El producto '{producto.nombre}' no permite cantidades decimales fraccionarias.",
        )

    almacen, lote_obj = await _validate_stock_location(db, user, almacen_id, lote_id)
    qty = q3(cantidad)
    unit_cost = q4(costo_unitario)
    total_cost = q2(qty * unit_cost)

    inv = Inventario(
        empresa_id=user.empresa_id,
        sucursal_id=almacen.sucursal_id,
        almacen_id=almacen.id,
        lote_id=lote_obj.id if lote_obj else None,
        producto_id=producto.id,
        variante_id=variante_id,
        stock_actual=qty,
        stock_comprometido=ZERO_QTY,
        costo_promedio=unit_cost,
        ubicacion_fisica=ubicacion_fisica,
    )
    db.add(inv)

    # RN-01: INVENTARIO_INICIAL se registra como patrimonio en Kardex, jamás como venta ni ingreso P&G
    kardex = KardexMovimiento(
        empresa_id=user.empresa_id,
        sucursal_id=almacen.sucursal_id,
        almacen_id=almacen.id,
        lote_id=lote_obj.id if lote_obj else None,
        producto_id=producto.id,
        variante_id=variante_id,
        usuario_id=user.usuario_id,
        tipo_movimiento="INVENTARIO_INICIAL",
        cantidad=qty,
        saldo_fisico=qty,
        costo_unitario=unit_cost,
        costo_total=total_cost,
        costo_promedio_ponderado=unit_cost,
        saldo_valorizado=total_cost,
        documento_referencia=producto.sku,
        motivo=f"Inventario inicial de apertura ({producto.nombre})",
    )
    db.add(kardex)


async def create_producto_service(
    db: AsyncSession,
    user: AuthContext,
    payload: ProductoCreateRequest,
    request: Request | None = None,
) -> ProductoOut:
    scoped_branch: UUID | None = None
    if payload.sucursal_id is not None:
        scoped_branch = resolve_branch_scope(user, payload.sucursal_id)
    elif not user.is_master_scope:
        scoped_branch = resolve_branch_scope(user, None)

    um = await _validate_product_unidad_medida(db, payload.unidad_medida_id)
    if payload.permite_decimales and not um.permite_decimales:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"La unidad de medida '{um.codigo}' ({um.codigo_sunat}) no admite "
                "fracciones decimales; use KGM, MTR o LTR para permite_decimales=true."
            ),
        )
    effective_permite_decimales = bool(um.permite_decimales and payload.permite_decimales)
    if um.codigo_sunat in {"KGM", "MTR", "LTR"} and not payload.permite_decimales:
        effective_permite_decimales = True

    if not effective_permite_decimales and not is_whole_quantity(payload.stock_minimo):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="stock_minimo debe ser un número entero para esta unidad de medida.",
        )

    await _validate_product_category_refs(
        db,
        user.empresa_id,
        payload.familia_id,
        payload.categoria_id,
        payload.subcategoria_id,
    )

    sku = payload.sku or _generate_sku("PRD")
    dup_sku = (
        await db.execute(
            select(Producto.id).where(
                Producto.empresa_id == user.empresa_id,
                func.upper(Producto.sku) == sku.upper(),
            )
        )
    ).scalar_one_or_none()
    if dup_sku is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El SKU '{sku}' ya está registrado en el catálogo de la empresa.",
        )

    costo_base = q4(payload.costo_compra)
    producto = Producto(
        empresa_id=user.empresa_id,
        sucursal_id=scoped_branch,
        unidad_medida_id=um.id,
        familia_id=payload.familia_id,
        categoria_id=payload.categoria_id,
        subcategoria_id=payload.subcategoria_id,
        sku=sku,
        codigo_barras=payload.codigo_barras,
        codigo_producto_sunat=payload.codigo_producto_sunat,
        nombre=payload.nombre,
        descripcion=payload.descripcion,
        tipo_producto=payload.tipo_producto,
        codigo_afectacion_igv=payload.codigo_afectacion_igv,
        tipo_igv_nubefact=int(payload.tipo_igv_nubefact or 1),
        permite_decimales=effective_permite_decimales,
        precio_venta=q2(payload.precio_venta),
        costo_compra=costo_base,
        costo_promedio=costo_base,
        stock_minimo=q3(payload.stock_minimo),
        atributos_json=payload.atributos_json or {},
        imagen_url=payload.imagen_url,
        activo=payload.activo,
    )
    db.add(producto)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de unicidad al crear el producto.",
        ) from exc

    if payload.tipo_producto == "VARIANTES":
        for idx, var_in in enumerate(payload.variantes, start=1):
            var_sku = var_in.sku or f"{sku}-V{idx:02d}"
            variante = ProductoVariante(
                empresa_id=user.empresa_id,
                producto_id=producto.id,
                sku=var_sku,
                codigo_barras=var_in.codigo_barras,
                talla=var_in.talla,
                color=var_in.color,
                nombre_variante=var_in.nombre_variante,
                atributos_json=var_in.atributos_json or {},
                precio_venta=q2(
                    var_in.precio_venta
                    if var_in.precio_venta > ZERO_MONEY
                    else payload.precio_venta
                ),
                costo_compra=q4(
                    var_in.costo_compra
                    if var_in.costo_compra > ZERO_COST
                    else payload.costo_compra
                ),
                activo=var_in.activo,
            )
            db.add(variante)
            try:
                await db.flush()
            except IntegrityError as exc:
                await db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El SKU de variante '{var_sku}' ya existe en la empresa.",
                ) from exc

            if var_in.stock_inicial > ZERO_QTY:
                await _register_initial_stock_entry(
                    db,
                    user,
                    producto=producto,
                    variante_id=variante.id,
                    cantidad=var_in.stock_inicial,
                    costo_unitario=variante.costo_compra,
                    almacen_id=var_in.almacen_id or payload.almacen_id,
                    lote_id=var_in.lote_id if var_in.lote_id is not None else payload.lote_id,
                    ubicacion_fisica=var_in.ubicacion_fisica or payload.ubicacion_fisica,
                )
    else:
        if payload.stock_inicial > ZERO_QTY:
            await _register_initial_stock_entry(
                db,
                user,
                producto=producto,
                variante_id=None,
                cantidad=payload.stock_inicial,
                costo_unitario=costo_base,
                almacen_id=payload.almacen_id,
                lote_id=payload.lote_id,
                ubicacion_fisica=payload.ubicacion_fisica,
            )

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CREAR_PRODUCTO",
        entidad_nombre="producto",
        entidad_id=producto.id,
        descripcion_legible=(
            f"Creación de producto {producto.tipo_producto} '{producto.nombre}' (SKU: {producto.sku})."
        ),
        datos_nuevos=_model_to_dict(producto),
        sucursal_id=scoped_branch or user.sucursal_id,
        request=request,
    )
    await db.commit()
    return await get_producto_service(db, user, producto.id)


async def _sync_product_variants_on_update(
    db: AsyncSession,
    user: AuthContext,
    producto: Producto,
    incoming: list[ProductoVarianteInput],
) -> None:
    existing_vars = list(
        (
            await db.execute(
                select(ProductoVariante).where(
                    ProductoVariante.producto_id == producto.id,
                    ProductoVariante.empresa_id == user.empresa_id,
                )
            )
        )
        .scalars()
        .all()
    )
    by_id = {v.id: v for v in existing_vars}
    by_sku = {v.sku.upper(): v for v in existing_vars}
    kept_ids: set[UUID] = set()

    for idx, var_in in enumerate(incoming, start=1):
        target: ProductoVariante | None = None
        if var_in.id is not None and var_in.id in by_id:
            target = by_id[var_in.id]
        elif var_in.sku and var_in.sku.upper() in by_sku:
            target = by_sku[var_in.sku.upper()]

        resolved_sku = var_in.sku or (
            target.sku if target is not None else f"{producto.sku}-V{idx:02d}"
        )
        if target is not None:
            kept_ids.add(target.id)
            target.sku = resolved_sku
            target.codigo_barras = var_in.codigo_barras
            target.talla = var_in.talla
            target.color = var_in.color
            target.nombre_variante = var_in.nombre_variante
            target.atributos_json = var_in.atributos_json or {}
            target.precio_venta = q2(var_in.precio_venta)
            target.costo_compra = q4(var_in.costo_compra)
            target.activo = var_in.activo
        else:
            new_var = ProductoVariante(
                empresa_id=user.empresa_id,
                producto_id=producto.id,
                sku=resolved_sku,
                codigo_barras=var_in.codigo_barras,
                talla=var_in.talla,
                color=var_in.color,
                nombre_variante=var_in.nombre_variante,
                atributos_json=var_in.atributos_json or {},
                precio_venta=q2(var_in.precio_venta),
                costo_compra=q4(var_in.costo_compra),
                activo=var_in.activo,
            )
            db.add(new_var)

    # Variantes omitidas en el PUT: se desactivan de forma segura sin romper historial de Kardex
    for old_var in existing_vars:
        if old_var.id not in kept_ids:
            old_var.activo = False


async def update_producto_service(
    db: AsyncSession,
    user: AuthContext,
    producto_id: UUID,
    payload: ProductoUpdateRequest,
    request: Request | None = None,
) -> ProductoOut:
    producto = (
        await db.execute(
            select(Producto).where(
                Producto.id == producto_id,
                Producto.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if producto is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Producto no encontrado."
        )

    if not user.is_master_scope and producto.sucursal_id is not None:
        resolve_branch_scope(user, producto.sucursal_id)

    um = await _validate_product_unidad_medida(db, payload.unidad_medida_id)
    if payload.permite_decimales and not um.permite_decimales:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"La unidad de medida '{um.codigo}' no admite decimales.",
        )
    effective_permite_decimales = bool(um.permite_decimales and payload.permite_decimales)
    if um.codigo_sunat in {"KGM", "MTR", "LTR"} and not payload.permite_decimales:
        effective_permite_decimales = True

    await _validate_product_category_refs(
        db,
        user.empresa_id,
        payload.familia_id,
        payload.categoria_id,
        payload.subcategoria_id,
    )

    new_sku = payload.sku or producto.sku
    if new_sku.upper() != producto.sku.upper():
        dup = (
            await db.execute(
                select(Producto.id).where(
                    Producto.empresa_id == user.empresa_id,
                    Producto.id != producto.id,
                    func.upper(Producto.sku) == new_sku.upper(),
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"El SKU '{new_sku}' ya está en uso por otro producto.",
            )

    prev_snapshot = _model_to_dict(producto)

    # Actualiza exclusivamente datos maestros (el stock solo cambia vía Kardex / Traspasos / Ventas)
    producto.unidad_medida_id = um.id
    producto.familia_id = payload.familia_id
    producto.categoria_id = payload.categoria_id
    producto.subcategoria_id = payload.subcategoria_id
    producto.sku = new_sku
    producto.codigo_barras = payload.codigo_barras
    producto.codigo_producto_sunat = payload.codigo_producto_sunat
    producto.nombre = payload.nombre
    producto.descripcion = payload.descripcion
    producto.tipo_producto = payload.tipo_producto
    producto.codigo_afectacion_igv = payload.codigo_afectacion_igv
    producto.tipo_igv_nubefact = int(payload.tipo_igv_nubefact or 1)
    producto.permite_decimales = effective_permite_decimales
    producto.precio_venta = q2(payload.precio_venta)
    producto.costo_compra = q4(payload.costo_compra)
    producto.stock_minimo = q3(payload.stock_minimo)
    producto.atributos_json = payload.atributos_json or {}
    producto.imagen_url = payload.imagen_url
    producto.activo = payload.activo

    if payload.tipo_producto == "VARIANTES":
        await _sync_product_variants_on_update(db, user, producto, payload.variantes)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de unicidad de SKU al actualizar producto o variantes.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ACTUALIZAR_PRODUCTO",
        entidad_nombre="producto",
        entidad_id=producto.id,
        descripcion_legible=f"Actualización de producto '{producto.nombre}' (SKU: {producto.sku}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(producto),
        sucursal_id=producto.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    return await get_producto_service(db, user, producto.id)


async def toggle_producto_estado_service(
    db: AsyncSession,
    user: AuthContext,
    producto_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> ProductoOut:
    producto = (
        await db.execute(
            select(Producto).where(
                Producto.id == producto_id,
                Producto.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if producto is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Producto no encontrado."
        )

    if not user.is_master_scope and producto.sucursal_id is not None:
        resolve_branch_scope(user, producto.sucursal_id)

    prev_snapshot = _model_to_dict(producto)
    producto.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CAMBIAR_ESTADO_PRODUCTO",
        entidad_nombre="producto",
        entidad_id=producto.id,
        descripcion_legible=(
            f"Producto '{producto.nombre}' ({producto.sku}) {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(producto),
        sucursal_id=producto.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    return await get_producto_service(db, user, producto.id)


async def delete_producto_service(
    db: AsyncSession,
    user: AuthContext,
    producto_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    producto = (
        await db.execute(
            select(Producto).where(
                Producto.id == producto_id,
                Producto.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if producto is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Producto no encontrado."
        )

    if not user.is_master_scope and producto.sucursal_id is not None:
        resolve_branch_scope(user, producto.sucursal_id)

    kardex_count = (
        await db.execute(
            select(func.count())
            .select_from(KardexMovimiento)
            .where(
                KardexMovimiento.empresa_id == user.empresa_id,
                KardexMovimiento.producto_id == producto.id,
            )
        )
    ).scalar_one()
    if kardex_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No se puede eliminar físicamente el producto porque registra movimientos en Kardex. "
                "Desactívelo lógicamente mediante PATCH /api/v1/productos/{id}/estado."
            ),
        )

    has_sales = (
        await db.execute(
            text(
                """
                SELECT EXISTS (
                    SELECT 1 FROM public.detalle_venta
                    WHERE empresa_id = :empresa_id AND producto_id = :producto_id
                )
                """
            ),
            {"empresa_id": user.empresa_id, "producto_id": producto.id},
        )
    ).scalar_one()
    if has_sales:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No se puede eliminar físicamente el producto porque aparece en comprobantes de venta. "
                "Desactívelo lógicamente mediante PATCH /api/v1/productos/{id}/estado."
            ),
        )

    stock_count = (
        await db.execute(
            select(func.count())
            .select_from(Inventario)
            .where(
                Inventario.empresa_id == user.empresa_id,
                Inventario.producto_id == producto.id,
                Inventario.stock_actual > ZERO_QTY,
            )
        )
    ).scalar_one()
    if stock_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No se puede eliminar un producto con stock activo; desactívelo lógicamente.",
        )

    await db.execute(
        delete(Inventario).where(
            Inventario.empresa_id == user.empresa_id,
            Inventario.producto_id == producto.id,
        )
    )
    prev_snapshot = _model_to_dict(producto)
    deleted_id = producto.id
    deleted_sku = producto.sku
    deleted_name = producto.nombre

    await db.delete(producto)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ELIMINAR_PRODUCTO",
        entidad_nombre="producto",
        entidad_id=deleted_id,
        descripcion_legible=f"Eliminación física de producto sin historial '{deleted_name}' ({deleted_sku}).",
        datos_previos=prev_snapshot,
        sucursal_id=user.sucursal_id,
        request=request,
    )
    await db.commit()
    return {"ok": True, "deleted_id": str(deleted_id)}


# =============================================================================
# 3. SERVICIOS (/api/v1/servicios — RN-03 Unidad SUNAT ZZ, cero Kardex/Inventario)
# =============================================================================
async def _resolve_zz_unidad_medida(db: AsyncSession) -> UnidadMedida:
    zz_um = (
        await db.execute(
            select(UnidadMedida)
            .where(
                func.upper(UnidadMedida.codigo_sunat) == "ZZ",
                UnidadMedida.activo.is_(True),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if zz_um is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Catálogo SUNAT incompleto: no se encontró la unidad de medida 'ZZ' para Servicios.",
        )
    return zz_um


def _servicio_to_out(
    srv: Servicio,
    *,
    show_costs: bool,
    familia_nombre: str | None = None,
    categoria_nombre: str | None = None,
) -> ServicioOut:
    return ServicioOut(
        id=srv.id,
        empresa_id=srv.empresa_id,
        sucursal_id=srv.sucursal_id,
        unidad_medida_id=srv.unidad_medida_id,
        familia_id=srv.familia_id,
        familia_nombre=familia_nombre,
        categoria_id=srv.categoria_id,
        categoria_nombre=categoria_nombre,
        codigo=srv.codigo,
        codigo_sunat_unidad="ZZ",
        codigo_afectacion_igv=srv.codigo_afectacion_igv,
        tipo_igv_nubefact=srv.tipo_igv_nubefact,
        nombre=srv.nombre,
        descripcion=srv.descripcion,
        precio_venta=q2(srv.precio_venta),
        costo_referencial=q2(srv.costo_referencial) if show_costs else None,
        duracion_estimada_min=srv.duracion_estimada_min,
        activo=srv.activo,
        created_at=srv.created_at,
        updated_at=srv.updated_at,
    )


async def list_servicios_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    q: str | None = None,
    familia_id: UUID | None = None,
    categoria_id: UUID | None = None,
    sucursal_id: UUID | None = None,
    activo: bool | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[ServicioOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)
    show_costs = can_view_costs(user)

    fam_alias = aliased(CategoriaNodo)
    cat_alias = aliased(CategoriaNodo)

    filters: list[Any] = [Servicio.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(Servicio.sucursal_id.is_(None), Servicio.sucursal_id == scoped_branch)
        )
    if familia_id is not None:
        filters.append(Servicio.familia_id == familia_id)
    if categoria_id is not None:
        filters.append(Servicio.categoria_id == categoria_id)
    if activo is not None:
        filters.append(Servicio.activo.is_(activo))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Servicio.nombre.ilike(term),
                Servicio.codigo.ilike(term),
                Servicio.descripcion.ilike(term),
            )
        )

    total = (
        await db.execute(select(func.count(Servicio.id)).where(*filters))
    ).scalar_one()

    stmt = (
        select(
            Servicio,
            fam_alias.nombre.label("fam_nombre"),
            cat_alias.nombre.label("cat_nombre"),
        )
        .outerjoin(fam_alias, fam_alias.id == Servicio.familia_id)
        .outerjoin(cat_alias, cat_alias.id == Servicio.categoria_id)
        .where(*filters)
        .order_by(Servicio.created_at.desc(), Servicio.nombre.asc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _servicio_to_out(
            srv,
            show_costs=show_costs,
            familia_nombre=fam_nom,
            categoria_nombre=cat_nom,
        )
        for srv, fam_nom, cat_nom in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_servicio_service(
    db: AsyncSession,
    user: AuthContext,
    payload: ServicioCreateRequest,
    request: Request | None = None,
) -> ServicioOut:
    scoped_branch: UUID | None = None
    if payload.sucursal_id is not None:
        scoped_branch = resolve_branch_scope(user, payload.sucursal_id)
    elif not user.is_master_scope:
        scoped_branch = resolve_branch_scope(user, None)

    zz_um = await _resolve_zz_unidad_medida(db)
    await _validate_product_category_refs(
        db, user.empresa_id, payload.familia_id, payload.categoria_id, None
    )

    codigo = payload.codigo or _generate_sku("SRV")
    dup = (
        await db.execute(
            select(Servicio.id).where(
                Servicio.empresa_id == user.empresa_id,
                func.upper(Servicio.codigo) == codigo.upper(),
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El código de servicio '{codigo}' ya existe en la empresa.",
        )

    # RN-03: Fuerza unidad ZZ y jamás escribe en public.inventario ni public.kardex_movimiento
    srv = Servicio(
        empresa_id=user.empresa_id,
        sucursal_id=scoped_branch,
        unidad_medida_id=zz_um.id,
        familia_id=payload.familia_id,
        categoria_id=payload.categoria_id,
        codigo=codigo,
        codigo_sunat_unidad="ZZ",
        codigo_afectacion_igv=payload.codigo_afectacion_igv,
        tipo_igv_nubefact=int(payload.tipo_igv_nubefact or 1),
        nombre=payload.nombre,
        descripcion=payload.descripcion,
        precio_venta=q2(payload.precio_venta),
        costo_referencial=q2(payload.costo_referencial),
        duracion_estimada_min=payload.duracion_estimada_min,
        activo=payload.activo,
    )
    db.add(srv)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CREAR_SERVICIO",
        entidad_nombre="servicio",
        entidad_id=srv.id,
        descripcion_legible=f"Creación de servicio '{srv.nombre}' ({srv.codigo}, unidad ZZ).",
        datos_nuevos=_model_to_dict(srv),
        sucursal_id=scoped_branch or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(srv)
    return _servicio_to_out(srv, show_costs=can_view_costs(user))


async def update_servicio_service(
    db: AsyncSession,
    user: AuthContext,
    servicio_id: UUID,
    payload: ServicioUpdateRequest,
    request: Request | None = None,
) -> ServicioOut:
    srv = (
        await db.execute(
            select(Servicio).where(
                Servicio.id == servicio_id,
                Servicio.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if srv is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Servicio no encontrado."
        )

    if not user.is_master_scope and srv.sucursal_id is not None:
        resolve_branch_scope(user, srv.sucursal_id)

    zz_um = await _resolve_zz_unidad_medida(db)
    await _validate_product_category_refs(
        db, user.empresa_id, payload.familia_id, payload.categoria_id, None
    )

    new_codigo = payload.codigo or srv.codigo
    if new_codigo.upper() != srv.codigo.upper():
        dup = (
            await db.execute(
                select(Servicio.id).where(
                    Servicio.empresa_id == user.empresa_id,
                    Servicio.id != srv.id,
                    func.upper(Servicio.codigo) == new_codigo.upper(),
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"El código de servicio '{new_codigo}' ya está en uso.",
            )

    prev_snapshot = _model_to_dict(srv)
    srv.unidad_medida_id = zz_um.id
    srv.codigo_sunat_unidad = "ZZ"
    srv.familia_id = payload.familia_id
    srv.categoria_id = payload.categoria_id
    srv.codigo = new_codigo
    srv.codigo_afectacion_igv = payload.codigo_afectacion_igv
    srv.tipo_igv_nubefact = int(payload.tipo_igv_nubefact or 1)
    srv.nombre = payload.nombre
    srv.descripcion = payload.descripcion
    srv.precio_venta = q2(payload.precio_venta)
    srv.costo_referencial = q2(payload.costo_referencial)
    srv.duracion_estimada_min = payload.duracion_estimada_min
    srv.activo = payload.activo

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ACTUALIZAR_SERVICIO",
        entidad_nombre="servicio",
        entidad_id=srv.id,
        descripcion_legible=f"Actualización de servicio '{srv.nombre}' ({srv.codigo}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(srv),
        sucursal_id=srv.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(srv)
    return _servicio_to_out(srv, show_costs=can_view_costs(user))


async def toggle_servicio_estado_service(
    db: AsyncSession,
    user: AuthContext,
    servicio_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> ServicioOut:
    srv = (
        await db.execute(
            select(Servicio).where(
                Servicio.id == servicio_id,
                Servicio.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if srv is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Servicio no encontrado."
        )

    if not user.is_master_scope and srv.sucursal_id is not None:
        resolve_branch_scope(user, srv.sucursal_id)

    prev_snapshot = _model_to_dict(srv)
    srv.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="CAMBIAR_ESTADO_SERVICIO",
        entidad_nombre="servicio",
        entidad_id=srv.id,
        descripcion_legible=(
            f"Servicio '{srv.nombre}' ({srv.codigo}) {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(srv),
        sucursal_id=srv.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(srv)
    return _servicio_to_out(srv, show_costs=can_view_costs(user))


async def delete_servicio_service(
    db: AsyncSession,
    user: AuthContext,
    servicio_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    srv = (
        await db.execute(
            select(Servicio).where(
                Servicio.id == servicio_id,
                Servicio.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if srv is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Servicio no encontrado."
        )

    if not user.is_master_scope and srv.sucursal_id is not None:
        resolve_branch_scope(user, srv.sucursal_id)

    has_sales = (
        await db.execute(
            text(
                """
                SELECT EXISTS (
                    SELECT 1 FROM public.detalle_venta
                    WHERE empresa_id = :empresa_id AND servicio_id = :servicio_id
                )
                """
            ),
            {"empresa_id": user.empresa_id, "servicio_id": srv.id},
        )
    ).scalar_one()
    if has_sales:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No se puede eliminar físicamente el servicio porque aparece en comprobantes de venta. "
                "Desactívelo lógicamente."
            ),
        )

    prev_snapshot = _model_to_dict(srv)
    deleted_id = srv.id
    deleted_name = srv.nombre
    deleted_code = srv.codigo

    await db.delete(srv)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="ELIMINAR_SERVICIO",
        entidad_nombre="servicio",
        entidad_id=deleted_id,
        descripcion_legible=f"Eliminación física de servicio '{deleted_name}' ({deleted_code}).",
        datos_previos=prev_snapshot,
        sucursal_id=user.sucursal_id,
        request=request,
    )
    await db.commit()
    return {"ok": True, "deleted_id": str(deleted_id)}
