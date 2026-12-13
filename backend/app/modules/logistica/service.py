from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date, datetime, time, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import HTTPException, Request, status
from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.audit import log_audit
from app.core.security import AuthContext, resolve_branch_scope
from app.modules.catalogo.models import Producto, ProductoVariante
from app.modules.catalogo.service import (
    ZERO_COST,
    ZERO_MONEY,
    ZERO_QTY,
    _model_to_dict,
    can_view_costs,
    is_whole_quantity,
    q2,
    q3,
    q4,
)
from app.modules.iam_empresa.models import Sucursal, Usuario
from app.modules.iam_empresa.schemas import PaginatedResponse
from app.modules.logistica.models import (
    Almacen,
    DetalleTraspaso,
    Inventario,
    KardexMovimiento,
    Lote,
    Traspaso,
)
from app.modules.logistica.schemas import (
    AlmacenCreateRequest,
    AlmacenOut,
    AlmacenUpdateRequest,
    DetalleTraspasoOut,
    KardexAjusteCreateRequest,
    KardexMovimientoOut,
    LoteCreateRequest,
    LoteOut,
    LoteUpdateRequest,
    TraspasoCreateRequest,
    TraspasoOut,
    TraspasoRechazarRequest,
)

ENTRADA_KARDEX_TYPES: set[str] = {
    "INVENTARIO_INICIAL",
    "COMPRA_ENTRADA",
    "AJUSTE_POSITIVO",
}
SALIDA_KARDEX_TYPES: set[str] = {
    "AJUSTE_NEGATIVO",
    "MERMA",
}


def compute_weighted_average_cost(
    prev_stock: Decimal,
    prev_cpp: Decimal,
    added_qty: Decimal,
    unit_cost: Decimal,
) -> Decimal:
    new_stock = prev_stock + added_qty
    if new_stock <= ZERO_QTY:
        return q4(unit_cost)
    total_val = (prev_stock * prev_cpp) + (added_qty * unit_cost)
    return q4(total_val / new_stock)


def _normalize_date_bound(
    bound: datetime | date | None, *, end_of_day: bool = False
) -> datetime | None:
    if bound is None:
        return None
    if isinstance(bound, datetime):
        return bound if bound.tzinfo is not None else bound.replace(tzinfo=timezone.utc)
    return datetime.combine(
        bound, time.max if end_of_day else time.min, tzinfo=timezone.utc
    )


def _inventory_position_filters(
    empresa_id: UUID,
    almacen_id: UUID,
    lote_id: UUID | None,
    producto_id: UUID,
    variante_id: UUID | None,
) -> list[Any]:
    conds: list[Any] = [
        Inventario.empresa_id == empresa_id,
        Inventario.almacen_id == almacen_id,
        Inventario.producto_id == producto_id,
    ]
    if lote_id is None:
        conds.append(Inventario.lote_id.is_(None))
    else:
        conds.append(Inventario.lote_id == lote_id)
    if variante_id is None:
        conds.append(Inventario.variante_id.is_(None))
    else:
        conds.append(Inventario.variante_id == variante_id)
    return conds


# =============================================================================
# 1. ALMACENES (/api/v1/almacenes)
# =============================================================================
async def list_almacenes_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    activo: bool | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[AlmacenOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)
    show_costs = can_view_costs(user)

    lotes_agg = (
        select(
            Lote.almacen_id.label("almacen_id"),
            func.count(Lote.id).label("total_lotes"),
            func.count(case((Lote.estado == "ACTIVO", 1))).label("lotes_activos"),
        )
        .where(Lote.empresa_id == user.empresa_id)
        .group_by(Lote.almacen_id)
        .subquery("lotes_agg")
    )

    inv_agg = (
        select(
            Inventario.almacen_id.label("almacen_id"),
            func.coalesce(func.sum(Inventario.stock_actual), ZERO_QTY).label(
                "stock_fisico"
            ),
            func.coalesce(
                func.sum(Inventario.stock_actual * Inventario.costo_promedio),
                ZERO_MONEY,
            ).label("stock_valorizado"),
        )
        .where(Inventario.empresa_id == user.empresa_id)
        .group_by(Inventario.almacen_id)
        .subquery("inv_alm_agg")
    )

    filters: list[Any] = [Almacen.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(Almacen.sucursal_id == scoped_branch)
    if activo is not None:
        filters.append(Almacen.activo.is_(activo))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Almacen.nombre.ilike(term),
                Almacen.codigo.ilike(term),
                Almacen.direccion.ilike(term),
            )
        )

    total = (
        await db.execute(select(func.count(Almacen.id)).where(*filters))
    ).scalar_one()

    stmt = (
        select(
            Almacen,
            Sucursal.nombre.label("sucursal_nombre"),
            func.coalesce(lotes_agg.c.total_lotes, 0).label("total_lotes"),
            func.coalesce(lotes_agg.c.lotes_activos, 0).label("lotes_activos"),
            func.coalesce(inv_agg.c.stock_fisico, ZERO_QTY).label("stock_fisico"),
            func.coalesce(inv_agg.c.stock_valorizado, ZERO_MONEY).label(
                "stock_valorizado"
            ),
        )
        .join(Sucursal, Sucursal.id == Almacen.sucursal_id)
        .outerjoin(lotes_agg, lotes_agg.c.almacen_id == Almacen.id)
        .outerjoin(inv_agg, inv_agg.c.almacen_id == Almacen.id)
        .where(*filters)
        .order_by(Almacen.es_principal.desc(), Almacen.nombre.asc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        AlmacenOut(
            id=alm.id,
            empresa_id=alm.empresa_id,
            sucursal_id=alm.sucursal_id,
            sucursal_nombre=suc_nom,
            codigo=alm.codigo,
            nombre=alm.nombre,
            direccion=alm.direccion,
            descripcion=alm.descripcion,
            es_principal=alm.es_principal,
            activo=alm.activo,
            total_lotes=int(tot_lt or 0),
            lotes_activos=int(act_lt or 0),
            stock_fisico_total=q3(stk_fis or ZERO_QTY),
            stock_valorizado_total=q2(stk_val or ZERO_MONEY) if show_costs else None,
            created_at=alm.created_at,
            updated_at=alm.updated_at,
        )
        for alm, suc_nom, tot_lt, act_lt, stk_fis, stk_val in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_almacen_service(
    db: AsyncSession,
    user: AuthContext,
    payload: AlmacenCreateRequest,
    request: Request | None = None,
) -> AlmacenOut:
    target_sucursal_id = resolve_branch_scope(user, payload.sucursal_id)
    if target_sucursal_id is None:
        target_sucursal_id = user.sucursal_id
    if target_sucursal_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debe indicar 'sucursal_id' para crear el almacén.",
        )

    sucursal = (
        await db.execute(
            select(Sucursal).where(
                Sucursal.id == target_sucursal_id,
                Sucursal.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La sucursal indicada no existe.",
        )

    codigo = payload.codigo or f"ALM-{uuid.uuid4().hex[:6].upper()}"
    if payload.es_principal:
        await db.execute(
            update(Almacen)
            .where(
                Almacen.empresa_id == user.empresa_id,
                Almacen.sucursal_id == target_sucursal_id,
                Almacen.es_principal.is_(True),
            )
            .values(es_principal=False)
        )

    alm = Almacen(
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        codigo=codigo,
        nombre=payload.nombre,
        direccion=payload.direccion,
        descripcion=payload.descripcion,
        es_principal=payload.es_principal,
        activo=payload.activo,
    )
    db.add(alm)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe un almacén con ese código en la empresa o nombre en la sucursal.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="CREAR_ALMACEN",
        entidad_nombre="almacen",
        entidad_id=alm.id,
        descripcion_legible=f"Creación de almacén '{alm.nombre}' ({alm.codigo}).",
        datos_nuevos=_model_to_dict(alm),
        sucursal_id=alm.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(alm)
    return AlmacenOut(
        id=alm.id,
        empresa_id=alm.empresa_id,
        sucursal_id=alm.sucursal_id,
        sucursal_nombre=sucursal.nombre,
        codigo=alm.codigo,
        nombre=alm.nombre,
        direccion=alm.direccion,
        descripcion=alm.descripcion,
        es_principal=alm.es_principal,
        activo=alm.activo,
        total_lotes=0,
        lotes_activos=0,
        stock_fisico_total=ZERO_QTY,
        stock_valorizado_total=ZERO_MONEY if can_view_costs(user) else None,
        created_at=alm.created_at,
        updated_at=alm.updated_at,
    )


async def update_almacen_service(
    db: AsyncSession,
    user: AuthContext,
    almacen_id: UUID,
    payload: AlmacenUpdateRequest,
    request: Request | None = None,
) -> AlmacenOut:
    alm = (
        await db.execute(
            select(Almacen).where(
                Almacen.id == almacen_id,
                Almacen.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if alm is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Almacén no encontrado."
        )
    resolve_branch_scope(user, alm.sucursal_id)

    prev_snapshot = _model_to_dict(alm)
    if payload.es_principal and not alm.es_principal:
        await db.execute(
            update(Almacen)
            .where(
                Almacen.empresa_id == user.empresa_id,
                Almacen.sucursal_id == alm.sucursal_id,
                Almacen.id != alm.id,
                Almacen.es_principal.is_(True),
            )
            .values(es_principal=False)
        )

    alm.codigo = payload.codigo or alm.codigo
    alm.nombre = payload.nombre
    alm.direccion = payload.direccion
    alm.descripcion = payload.descripcion
    alm.es_principal = payload.es_principal

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe un almacén con ese código o nombre en la sucursal.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="ACTUALIZAR_ALMACEN",
        entidad_nombre="almacen",
        entidad_id=alm.id,
        descripcion_legible=f"Actualización de almacén '{alm.nombre}' ({alm.codigo}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(alm),
        sucursal_id=alm.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(alm)
    return AlmacenOut(
        id=alm.id,
        empresa_id=alm.empresa_id,
        sucursal_id=alm.sucursal_id,
        codigo=alm.codigo,
        nombre=alm.nombre,
        direccion=alm.direccion,
        descripcion=alm.descripcion,
        es_principal=alm.es_principal,
        activo=alm.activo,
        stock_valorizado_total=ZERO_MONEY if can_view_costs(user) else None,
        created_at=alm.created_at,
        updated_at=alm.updated_at,
    )


async def toggle_almacen_estado_service(
    db: AsyncSession,
    user: AuthContext,
    almacen_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> AlmacenOut:
    alm = (
        await db.execute(
            select(Almacen).where(
                Almacen.id == almacen_id,
                Almacen.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if alm is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Almacén no encontrado."
        )
    resolve_branch_scope(user, alm.sucursal_id)

    prev_snapshot = _model_to_dict(alm)
    alm.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="CAMBIAR_ESTADO_ALMACEN",
        entidad_nombre="almacen",
        entidad_id=alm.id,
        descripcion_legible=(
            f"Almacén '{alm.nombre}' ({alm.codigo}) {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(alm),
        sucursal_id=alm.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(alm)
    return AlmacenOut(
        id=alm.id,
        empresa_id=alm.empresa_id,
        sucursal_id=alm.sucursal_id,
        codigo=alm.codigo,
        nombre=alm.nombre,
        direccion=alm.direccion,
        descripcion=alm.descripcion,
        es_principal=alm.es_principal,
        activo=alm.activo,
        stock_valorizado_total=ZERO_MONEY if can_view_costs(user) else None,
        created_at=alm.created_at,
        updated_at=alm.updated_at,
    )


# =============================================================================
# 2. LOTES (/api/v1/lotes)
# =============================================================================
async def list_lotes_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    almacen_id: UUID | None = None,
    estado: str | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[LoteOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    inv_lote_agg = (
        select(
            Inventario.lote_id.label("lote_id"),
            func.count(case((Inventario.stock_actual > ZERO_QTY, 1))).label(
                "total_items"
            ),
            func.coalesce(func.sum(Inventario.stock_actual), ZERO_QTY).label(
                "unidades_stock"
            ),
        )
        .where(
            Inventario.empresa_id == user.empresa_id,
            Inventario.lote_id.is_not(None),
        )
        .group_by(Inventario.lote_id)
        .subquery("inv_lote_agg")
    )

    filters: list[Any] = [Lote.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(Lote.sucursal_id == scoped_branch)
    if almacen_id is not None:
        filters.append(Lote.almacen_id == almacen_id)
    if estado:
        filters.append(Lote.estado == estado.strip().upper())
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Lote.nombre.ilike(term),
                Lote.codigo.ilike(term),
                Lote.observaciones.ilike(term),
            )
        )

    total = (
        await db.execute(select(func.count(Lote.id)).where(*filters))
    ).scalar_one()

    stmt = (
        select(
            Lote,
            Almacen.nombre.label("almacen_nombre"),
            Sucursal.nombre.label("sucursal_nombre"),
            func.coalesce(inv_lote_agg.c.total_items, 0).label("total_items"),
            func.coalesce(inv_lote_agg.c.unidades_stock, ZERO_QTY).label(
                "unidades_stock"
            ),
        )
        .join(Almacen, Almacen.id == Lote.almacen_id)
        .join(Sucursal, Sucursal.id == Lote.sucursal_id)
        .outerjoin(inv_lote_agg, inv_lote_agg.c.lote_id == Lote.id)
        .where(*filters)
        .order_by(Lote.created_at.desc(), Lote.nombre.asc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        LoteOut(
            id=lt.id,
            empresa_id=lt.empresa_id,
            sucursal_id=lt.sucursal_id,
            sucursal_nombre=suc_nom,
            almacen_id=lt.almacen_id,
            almacen_nombre=alm_nom,
            codigo=lt.codigo,
            nombre=lt.nombre,
            fecha_ingreso=lt.fecha_ingreso,
            fecha_vencimiento=lt.fecha_vencimiento,
            estado=lt.estado,
            observaciones=lt.observaciones,
            total_items=int(tot_it or 0),
            unidades_stock=q3(uni_stk or ZERO_QTY),
            created_at=lt.created_at,
            updated_at=lt.updated_at,
        )
        for lt, alm_nom, suc_nom, tot_it, uni_stk in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_lote_service(
    db: AsyncSession,
    user: AuthContext,
    payload: LoteCreateRequest,
    request: Request | None = None,
) -> LoteOut:
    alm = (
        await db.execute(
            select(Almacen).where(
                Almacen.id == payload.almacen_id,
                Almacen.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if alm is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El almacén indicado no existe.",
        )
    resolve_branch_scope(user, alm.sucursal_id)

    codigo = payload.codigo or f"LOT-{uuid.uuid4().hex[:6].upper()}"
    lt = Lote(
        empresa_id=user.empresa_id,
        sucursal_id=alm.sucursal_id,
        almacen_id=alm.id,
        codigo=codigo,
        nombre=payload.nombre,
        fecha_ingreso=payload.fecha_ingreso,
        fecha_vencimiento=payload.fecha_vencimiento,
        estado=payload.estado,
        observaciones=payload.observaciones,
    )
    db.add(lt)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un lote con el código '{codigo}' en el almacén '{alm.nombre}'.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="CREAR_LOTE",
        entidad_nombre="lote",
        entidad_id=lt.id,
        descripcion_legible=f"Creación de lote '{lt.nombre}' ({lt.codigo}) en almacén '{alm.nombre}'.",
        datos_nuevos=_model_to_dict(lt),
        sucursal_id=alm.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(lt)
    return LoteOut(
        id=lt.id,
        empresa_id=lt.empresa_id,
        sucursal_id=lt.sucursal_id,
        almacen_id=lt.almacen_id,
        almacen_nombre=alm.nombre,
        codigo=lt.codigo,
        nombre=lt.nombre,
        fecha_ingreso=lt.fecha_ingreso,
        fecha_vencimiento=lt.fecha_vencimiento,
        estado=lt.estado,
        observaciones=lt.observaciones,
        total_items=0,
        unidades_stock=ZERO_QTY,
        created_at=lt.created_at,
        updated_at=lt.updated_at,
    )


async def update_lote_service(
    db: AsyncSession,
    user: AuthContext,
    lote_id: UUID,
    payload: LoteUpdateRequest,
    request: Request | None = None,
) -> LoteOut:
    lt = (
        await db.execute(
            select(Lote).where(
                Lote.id == lote_id,
                Lote.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if lt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Lote no encontrado."
        )
    resolve_branch_scope(user, lt.sucursal_id)

    prev_snapshot = _model_to_dict(lt)
    lt.codigo = payload.codigo or lt.codigo
    lt.nombre = payload.nombre
    lt.fecha_ingreso = payload.fecha_ingreso
    lt.fecha_vencimiento = payload.fecha_vencimiento
    lt.estado = payload.estado
    lt.observaciones = payload.observaciones

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de código único de lote dentro del almacén.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="ACTUALIZAR_LOTE",
        entidad_nombre="lote",
        entidad_id=lt.id,
        descripcion_legible=f"Actualización de lote '{lt.nombre}' ({lt.codigo}, estado {lt.estado}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(lt),
        sucursal_id=lt.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(lt)
    return LoteOut(
        id=lt.id,
        empresa_id=lt.empresa_id,
        sucursal_id=lt.sucursal_id,
        almacen_id=lt.almacen_id,
        codigo=lt.codigo,
        nombre=lt.nombre,
        fecha_ingreso=lt.fecha_ingreso,
        fecha_vencimiento=lt.fecha_vencimiento,
        estado=lt.estado,
        observaciones=lt.observaciones,
        created_at=lt.created_at,
        updated_at=lt.updated_at,
    )


async def change_lote_estado_service(
    db: AsyncSession,
    user: AuthContext,
    lote_id: UUID,
    nuevo_estado: str,
    request: Request | None = None,
) -> LoteOut:
    lt = (
        await db.execute(
            select(Lote).where(
                Lote.id == lote_id,
                Lote.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if lt is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Lote no encontrado."
        )
    resolve_branch_scope(user, lt.sucursal_id)

    prev_snapshot = _model_to_dict(lt)
    lt.estado = nuevo_estado
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="CAMBIAR_ESTADO_LOTE",
        entidad_nombre="lote",
        entidad_id=lt.id,
        descripcion_legible=f"Lote '{lt.nombre}' ({lt.codigo}) cambió a estado {nuevo_estado}.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(lt),
        sucursal_id=lt.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(lt)
    return LoteOut(
        id=lt.id,
        empresa_id=lt.empresa_id,
        sucursal_id=lt.sucursal_id,
        almacen_id=lt.almacen_id,
        codigo=lt.codigo,
        nombre=lt.nombre,
        fecha_ingreso=lt.fecha_ingreso,
        fecha_vencimiento=lt.fecha_vencimiento,
        estado=lt.estado,
        observaciones=lt.observaciones,
        created_at=lt.created_at,
        updated_at=lt.updated_at,
    )


# =============================================================================
# 3. KARDEX INMUTABLE Y AJUSTES MANUALES (/api/v1/kardex — RN-08)
# =============================================================================
def _kardex_to_out(
    km: KardexMovimiento,
    *,
    show_costs: bool,
    sucursal_nombre: str | None = None,
    almacen_nombre: str | None = None,
    lote_codigo: str | None = None,
    lote_nombre: str | None = None,
    producto_sku: str | None = None,
    producto_nombre: str | None = None,
    variante_sku: str | None = None,
    variante_nombre: str | None = None,
    usuario_nombre: str | None = None,
) -> KardexMovimientoOut:
    return KardexMovimientoOut(
        id=km.id,
        empresa_id=km.empresa_id,
        sucursal_id=km.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        almacen_id=km.almacen_id,
        almacen_nombre=almacen_nombre,
        lote_id=km.lote_id,
        lote_codigo=lote_codigo,
        lote_nombre=lote_nombre,
        producto_id=km.producto_id,
        producto_sku=producto_sku,
        producto_nombre=producto_nombre,
        variante_id=km.variante_id,
        variante_sku=variante_sku,
        variante_nombre=variante_nombre,
        traspaso_id=km.traspaso_id,
        venta_id=km.venta_id,
        usuario_id=km.usuario_id,
        usuario_nombre=usuario_nombre,
        tipo_movimiento=km.tipo_movimiento,
        cantidad=q3(km.cantidad),
        saldo_fisico=q3(km.saldo_fisico),
        costo_unitario=q4(km.costo_unitario) if show_costs else None,
        costo_total=q2(km.costo_total) if show_costs else None,
        costo_promedio_ponderado=(
            q4(km.costo_promedio_ponderado) if show_costs else None
        ),
        saldo_valorizado=q2(km.saldo_valorizado) if show_costs else None,
        documento_referencia=km.documento_referencia,
        motivo=km.motivo,
        fecha=km.fecha,
        created_at=km.created_at,
    )


async def list_kardex_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    almacen_id: UUID | None = None,
    lote_id: UUID | None = None,
    producto_id: UUID | None = None,
    variante_id: UUID | None = None,
    tipo_movimiento: str | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[KardexMovimientoOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)
    show_costs = can_view_costs(user)

    filters: list[Any] = [KardexMovimiento.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(KardexMovimiento.sucursal_id == scoped_branch)
    if almacen_id is not None:
        filters.append(KardexMovimiento.almacen_id == almacen_id)
    if lote_id is not None:
        filters.append(KardexMovimiento.lote_id == lote_id)
    if producto_id is not None:
        filters.append(KardexMovimiento.producto_id == producto_id)
    if variante_id is not None:
        filters.append(KardexMovimiento.variante_id == variante_id)
    if tipo_movimiento:
        filters.append(
            KardexMovimiento.tipo_movimiento == tipo_movimiento.strip().upper()
        )

    dt_desde = _normalize_date_bound(desde, end_of_day=False)
    dt_hasta = _normalize_date_bound(hasta, end_of_day=True)
    if dt_desde is not None:
        filters.append(KardexMovimiento.fecha >= dt_desde)
    if dt_hasta is not None:
        filters.append(KardexMovimiento.fecha <= dt_hasta)

    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Producto.nombre.ilike(term),
                Producto.sku.ilike(term),
                KardexMovimiento.motivo.ilike(term),
                KardexMovimiento.documento_referencia.ilike(term),
            )
        )

    count_stmt = (
        select(func.count(KardexMovimiento.id))
        .select_from(KardexMovimiento)
        .join(Producto, Producto.id == KardexMovimiento.producto_id)
        .where(*filters)
    )
    total = (await db.execute(count_stmt)).scalar_one()

    stmt = (
        select(
            KardexMovimiento,
            Sucursal.nombre.label("sucursal_nombre"),
            Almacen.nombre.label("almacen_nombre"),
            Lote.codigo.label("lote_codigo"),
            Lote.nombre.label("lote_nombre"),
            Producto.sku.label("producto_sku"),
            Producto.nombre.label("producto_nombre"),
            ProductoVariante.sku.label("variante_sku"),
            ProductoVariante.nombre_variante.label("variante_nombre"),
            Usuario.nombres.label("usuario_nombres"),
            Usuario.apellidos.label("usuario_apellidos"),
        )
        .join(Sucursal, Sucursal.id == KardexMovimiento.sucursal_id)
        .join(Almacen, Almacen.id == KardexMovimiento.almacen_id)
        .join(Producto, Producto.id == KardexMovimiento.producto_id)
        .outerjoin(Lote, Lote.id == KardexMovimiento.lote_id)
        .outerjoin(
            ProductoVariante, ProductoVariante.id == KardexMovimiento.variante_id
        )
        .outerjoin(Usuario, Usuario.id == KardexMovimiento.usuario_id)
        .where(*filters)
        .order_by(KardexMovimiento.fecha.desc(), KardexMovimiento.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _kardex_to_out(
            km,
            show_costs=show_costs,
            sucursal_nombre=suc_nom,
            almacen_nombre=alm_nom,
            lote_codigo=lt_cod,
            lote_nombre=lt_nom,
            producto_sku=prod_sku,
            producto_nombre=prod_nom,
            variante_sku=var_sku,
            variante_nombre=var_nom,
            usuario_nombre=(
                f"{u_nom} {u_ape}".strip() if u_nom and u_ape else u_nom
            ),
        )
        for (
            km,
            suc_nom,
            alm_nom,
            lt_cod,
            lt_nom,
            prod_sku,
            prod_nom,
            var_sku,
            var_nom,
            u_nom,
            u_ape,
        ) in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_kardex_ajuste_service(
    db: AsyncSession,
    user: AuthContext,
    payload: KardexAjusteCreateRequest,
    request: Request | None = None,
) -> KardexMovimientoOut:
    alm = (
        await db.execute(
            select(Almacen).where(
                Almacen.id == payload.almacen_id,
                Almacen.empresa_id == user.empresa_id,
                Almacen.activo.is_(True),
            )
        )
    ).scalar_one_or_none()
    if alm is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El almacén indicado no existe o está inactivo.",
        )
    resolve_branch_scope(user, alm.sucursal_id)

    lote_obj: Lote | None = None
    if payload.lote_id is not None:
        lote_obj = (
            await db.execute(
                select(Lote).where(
                    Lote.id == payload.lote_id,
                    Lote.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if lote_obj is None or lote_obj.almacen_id != alm.id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El lote indicado no existe o no pertenece al almacén seleccionado.",
            )
        if payload.tipo_movimiento in ENTRADA_KARDEX_TYPES and lote_obj.estado != "ACTIVO":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"No se pueden ingresar unidades a un lote en estado '{lote_obj.estado}'.",
            )

    producto = (
        await db.execute(
            select(Producto).where(
                Producto.id == payload.producto_id,
                Producto.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if producto is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Producto no encontrado."
        )

    variante: ProductoVariante | None = None
    if producto.tipo_producto == "VARIANTES":
        if payload.variante_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Este producto maneja variantes; debe especificar 'variante_id'.",
            )
        variante = (
            await db.execute(
                select(ProductoVariante).where(
                    ProductoVariante.id == payload.variante_id,
                    ProductoVariante.producto_id == producto.id,
                    ProductoVariante.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if variante is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La variante indicada no pertenece al producto.",
            )
    elif payload.variante_id is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Un producto ESTANDAR no acepta 'variante_id'.",
        )

    if not producto.permite_decimales and not is_whole_quantity(payload.cantidad):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"El producto '{producto.nombre}' no permite cantidades decimales fraccionarias.",
        )

    qty = q3(payload.cantidad)

    # Bloqueo pesimista SELECT ... FOR UPDATE sobre la posición de inventario
    inv = (
        await db.execute(
            select(Inventario)
            .where(
                *_inventory_position_filters(
                    user.empresa_id,
                    alm.id,
                    payload.lote_id,
                    producto.id,
                    payload.variante_id,
                )
            )
            .with_for_update()
        )
    ).scalar_one_or_none()

    prev_stock = q3(inv.stock_actual) if inv is not None else ZERO_QTY
    prev_cpp = q4(inv.costo_promedio) if inv is not None else ZERO_COST
    prev_inv_snapshot = _model_to_dict(inv) if inv is not None else None

    if payload.tipo_movimiento in ENTRADA_KARDEX_TYPES:
        fallback_cost = (
            prev_cpp
            if prev_cpp > ZERO_COST
            else q4(variante.costo_compra if variante is not None else producto.costo_compra)
        )
        unit_cost = (
            q4(payload.costo_unitario)
            if payload.costo_unitario is not None
            else fallback_cost
        )
        new_stock = q3(prev_stock + qty)
        new_cpp = compute_weighted_average_cost(prev_stock, prev_cpp, qty, unit_cost)
        signed_qty = qty
    elif payload.tipo_movimiento in SALIDA_KARDEX_TYPES:
        if inv is None or prev_stock < qty:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Stock insuficiente en '{alm.nombre}' (disponible: {prev_stock}, "
                    f"solicitado: {qty}). El saldo físico nunca puede quedar negativo."
                ),
            )
        new_stock = q3(prev_stock - qty)
        new_cpp = prev_cpp
        unit_cost = prev_cpp
        signed_qty = -qty
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Tipo de movimiento no permitido en ajuste manual: {payload.tipo_movimiento}.",
        )

    if inv is None:
        inv = Inventario(
            empresa_id=user.empresa_id,
            sucursal_id=alm.sucursal_id,
            almacen_id=alm.id,
            lote_id=payload.lote_id,
            producto_id=producto.id,
            variante_id=payload.variante_id,
            stock_actual=new_stock,
            stock_comprometido=ZERO_QTY,
            costo_promedio=new_cpp,
            ubicacion_fisica=payload.ubicacion_fisica,
        )
        db.add(inv)
    else:
        inv.stock_actual = new_stock
        inv.costo_promedio = new_cpp
        if payload.ubicacion_fisica is not None:
            inv.ubicacion_fisica = payload.ubicacion_fisica

    if payload.tipo_movimiento in ENTRADA_KARDEX_TYPES:
        producto.costo_promedio = new_cpp

    total_cost = q2(qty * unit_cost)
    saldo_val = q2(new_stock * new_cpp)

    kardex = KardexMovimiento(
        empresa_id=user.empresa_id,
        sucursal_id=alm.sucursal_id,
        almacen_id=alm.id,
        lote_id=payload.lote_id,
        producto_id=producto.id,
        variante_id=payload.variante_id,
        usuario_id=user.usuario_id,
        tipo_movimiento=payload.tipo_movimiento,
        cantidad=signed_qty,
        saldo_fisico=new_stock,
        costo_unitario=unit_cost,
        costo_total=total_cost,
        costo_promedio_ponderado=new_cpp,
        saldo_valorizado=saldo_val,
        documento_referencia=payload.documento_referencia,
        motivo=payload.motivo,
    )
    db.add(kardex)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="AJUSTE_KARDEX",
        entidad_nombre="kardex_movimiento",
        entidad_id=kardex.id,
        descripcion_legible=(
            f"{payload.tipo_movimiento} de {signed_qty} en '{producto.nombre}' "
            f"(almacén '{alm.nombre}', nuevo saldo: {new_stock})."
        ),
        datos_previos=prev_inv_snapshot,
        datos_nuevos={
            "inventario": _model_to_dict(inv),
            "kardex": _model_to_dict(kardex),
        },
        sucursal_id=alm.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(kardex)

    return _kardex_to_out(
        kardex,
        show_costs=can_view_costs(user),
        almacen_nombre=alm.nombre,
        lote_codigo=lote_obj.codigo if lote_obj else None,
        lote_nombre=lote_obj.nombre if lote_obj else None,
        producto_sku=producto.sku,
        producto_nombre=producto.nombre,
        variante_sku=variante.sku if variante else None,
        variante_nombre=variante.nombre_variante if variante else None,
        usuario_nombre=user.nombre_completo,
    )


# =============================================================================
# 4. TRASPASOS LOGÍSTICOS ATÓMICOS (/api/v1/traspasos)
# =============================================================================
async def _hydrate_traspasos_batch(
    db: AsyncSession,
    user: AuthContext,
    rows: list[Any],
) -> list[TraspasoOut]:
    if not rows:
        return []

    show_costs = can_view_costs(user)
    traspaso_ids = [r[0].id for r in rows]

    det_rows = (
        await db.execute(
            select(
                DetalleTraspaso,
                Producto.sku.label("prod_sku"),
                Producto.nombre.label("prod_nom"),
                ProductoVariante.sku.label("var_sku"),
                ProductoVariante.nombre_variante.label("var_nom"),
            )
            .join(Producto, Producto.id == DetalleTraspaso.producto_id)
            .outerjoin(
                ProductoVariante, ProductoVariante.id == DetalleTraspaso.variante_id
            )
            .where(DetalleTraspaso.traspaso_id.in_(traspaso_ids))
            .order_by(DetalleTraspaso.created_at.asc())
        )
    ).all()

    detalles_by_tr: dict[UUID, list[DetalleTraspasoOut]] = defaultdict(list)
    for det, p_sku, p_nom, v_sku, v_nom in det_rows:
        detalles_by_tr[det.traspaso_id].append(
            DetalleTraspasoOut(
                id=det.id,
                empresa_id=det.empresa_id,
                traspaso_id=det.traspaso_id,
                producto_id=det.producto_id,
                producto_sku=p_sku,
                producto_nombre=p_nom,
                variante_id=det.variante_id,
                variante_sku=v_sku,
                variante_nombre=v_nom,
                cantidad=q3(det.cantidad),
                costo_unitario=q4(det.costo_unitario) if show_costs else None,
                costo_total=q2(det.costo_total) if show_costs else None,
                created_at=det.created_at,
            )
        )

    out: list[TraspasoOut] = []
    for (
        tr,
        suc_orig_nom,
        alm_orig_nom,
        lt_orig_cod,
        lt_orig_nom,
        suc_dest_nom,
        alm_dest_nom,
        lt_dest_cod,
        lt_dest_nom,
        u_env_nom,
        u_env_ape,
        u_res_nom,
        u_res_ape,
    ) in rows:
        out.append(
            TraspasoOut(
                id=tr.id,
                empresa_id=tr.empresa_id,
                sucursal_id=tr.sucursal_id,
                codigo=tr.codigo,
                sucursal_origen_id=tr.sucursal_origen_id,
                sucursal_origen_nombre=suc_orig_nom,
                almacen_origen_id=tr.almacen_origen_id,
                almacen_origen_nombre=alm_orig_nom,
                lote_origen_id=tr.lote_origen_id,
                lote_origen_codigo=lt_orig_cod,
                lote_origen_nombre=lt_orig_nom,
                sucursal_destino_id=tr.sucursal_destino_id,
                sucursal_destino_nombre=suc_dest_nom,
                almacen_destino_id=tr.almacen_destino_id,
                almacen_destino_nombre=alm_dest_nom,
                lote_destino_id=tr.lote_destino_id,
                lote_destino_codigo=lt_dest_cod,
                lote_destino_nombre=lt_dest_nom,
                usuario_envia_id=tr.usuario_envia_id,
                usuario_envia_nombre=(
                    f"{u_env_nom} {u_env_ape}".strip() if u_env_nom and u_env_ape else u_env_nom
                ),
                usuario_resuelve_id=tr.usuario_resuelve_id,
                usuario_resuelve_nombre=(
                    f"{u_res_nom} {u_res_ape}".strip() if u_res_nom and u_res_ape else u_res_nom
                ),
                estado=tr.estado,
                observacion=tr.observacion,
                motivo_rechazo=tr.motivo_rechazo,
                fecha_envio=tr.fecha_envio,
                fecha_resolucion=tr.fecha_resolucion,
                detalles=detalles_by_tr.get(tr.id, []),
                created_at=tr.created_at,
                updated_at=tr.updated_at,
            )
        )
    return out


async def _fetch_single_traspaso_out(
    db: AsyncSession,
    user: AuthContext,
    traspaso_id: UUID,
) -> TraspasoOut:
    suc_orig = aliased(Sucursal)
    suc_dest = aliased(Sucursal)
    alm_orig = aliased(Almacen)
    alm_dest = aliased(Almacen)
    lt_orig = aliased(Lote)
    lt_dest = aliased(Lote)
    u_env = aliased(Usuario)
    u_res = aliased(Usuario)

    stmt = (
        select(
            Traspaso,
            suc_orig.nombre.label("suc_orig_nom"),
            alm_orig.nombre.label("alm_orig_nom"),
            lt_orig.codigo.label("lt_orig_cod"),
            lt_orig.nombre.label("lt_orig_nom"),
            suc_dest.nombre.label("suc_dest_nom"),
            alm_dest.nombre.label("alm_dest_nom"),
            lt_dest.codigo.label("lt_dest_cod"),
            lt_dest.nombre.label("lt_dest_nom"),
            u_env.nombres.label("u_env_nom"),
            u_env.apellidos.label("u_env_ape"),
            u_res.nombres.label("u_res_nom"),
            u_res.apellidos.label("u_res_ape"),
        )
        .join(suc_orig, suc_orig.id == Traspaso.sucursal_origen_id)
        .join(alm_orig, alm_orig.id == Traspaso.almacen_origen_id)
        .join(suc_dest, suc_dest.id == Traspaso.sucursal_destino_id)
        .join(alm_dest, alm_dest.id == Traspaso.almacen_destino_id)
        .join(u_env, u_env.id == Traspaso.usuario_envia_id)
        .outerjoin(lt_orig, lt_orig.id == Traspaso.lote_origen_id)
        .outerjoin(lt_dest, lt_dest.id == Traspaso.lote_destino_id)
        .outerjoin(u_res, u_res.id == Traspaso.usuario_resuelve_id)
        .where(Traspaso.id == traspaso_id, Traspaso.empresa_id == user.empresa_id)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Traspaso no encontrado."
        )
    return (await _hydrate_traspasos_batch(db, user, [row]))[0]


async def list_traspasos_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    estado: str | None = None,
    sucursal_id: UUID | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[TraspasoOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Traspaso.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(
                Traspaso.sucursal_origen_id == scoped_branch,
                Traspaso.sucursal_destino_id == scoped_branch,
            )
        )
    if estado:
        filters.append(Traspaso.estado == estado.strip().upper())

    dt_desde = _normalize_date_bound(desde, end_of_day=False)
    dt_hasta = _normalize_date_bound(hasta, end_of_day=True)
    if dt_desde is not None:
        filters.append(Traspaso.fecha_envio >= dt_desde)
    if dt_hasta is not None:
        filters.append(Traspaso.fecha_envio <= dt_hasta)
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Traspaso.codigo.ilike(term),
                Traspaso.observacion.ilike(term),
            )
        )

    total = (
        await db.execute(select(func.count(Traspaso.id)).where(*filters))
    ).scalar_one()

    suc_orig = aliased(Sucursal)
    suc_dest = aliased(Sucursal)
    alm_orig = aliased(Almacen)
    alm_dest = aliased(Almacen)
    lt_orig = aliased(Lote)
    lt_dest = aliased(Lote)
    u_env = aliased(Usuario)
    u_res = aliased(Usuario)

    stmt = (
        select(
            Traspaso,
            suc_orig.nombre.label("suc_orig_nom"),
            alm_orig.nombre.label("alm_orig_nom"),
            lt_orig.codigo.label("lt_orig_cod"),
            lt_orig.nombre.label("lt_orig_nom"),
            suc_dest.nombre.label("suc_dest_nom"),
            alm_dest.nombre.label("alm_dest_nom"),
            lt_dest.codigo.label("lt_dest_cod"),
            lt_dest.nombre.label("lt_dest_nom"),
            u_env.nombres.label("u_env_nom"),
            u_env.apellidos.label("u_env_ape"),
            u_res.nombres.label("u_res_nom"),
            u_res.apellidos.label("u_res_ape"),
        )
        .join(suc_orig, suc_orig.id == Traspaso.sucursal_origen_id)
        .join(alm_orig, alm_orig.id == Traspaso.almacen_origen_id)
        .join(suc_dest, suc_dest.id == Traspaso.sucursal_destino_id)
        .join(alm_dest, alm_dest.id == Traspaso.almacen_destino_id)
        .join(u_env, u_env.id == Traspaso.usuario_envia_id)
        .outerjoin(lt_orig, lt_orig.id == Traspaso.lote_origen_id)
        .outerjoin(lt_dest, lt_dest.id == Traspaso.lote_destino_id)
        .outerjoin(u_res, u_res.id == Traspaso.usuario_resuelve_id)
        .where(*filters)
        .order_by(Traspaso.fecha_envio.desc(), Traspaso.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = list((await db.execute(stmt)).all())
    items = await _hydrate_traspasos_batch(db, user, rows)
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_traspaso_service(
    db: AsyncSession,
    user: AuthContext,
    payload: TraspasoCreateRequest,
    request: Request | None = None,
) -> TraspasoOut:
    almacenes = list(
        (
            await db.execute(
                select(Almacen).where(
                    Almacen.empresa_id == user.empresa_id,
                    Almacen.id.in_(
                        [payload.almacen_origen_id, payload.almacen_destino_id]
                    ),
                )
            )
        )
        .scalars()
        .all()
    )
    alm_map = {a.id: a for a in almacenes}
    alm_orig = alm_map.get(payload.almacen_origen_id)
    alm_dest = alm_map.get(payload.almacen_destino_id)

    if alm_orig is None or not alm_orig.activo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El almacén de origen no existe o está inactivo.",
        )
    if alm_dest is None or not alm_dest.activo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El almacén de destino no existe o está inactivo.",
        )

    # El operador debe tener alcance autorizado sobre la sucursal de origen
    resolve_branch_scope(user, alm_orig.sucursal_id)

    for lt_id, expected_alm, label in (
        (payload.lote_origen_id, alm_orig, "origen"),
        (payload.lote_destino_id, alm_dest, "destino"),
    ):
        if lt_id is not None:
            lt_obj = (
                await db.execute(
                    select(Lote).where(
                        Lote.id == lt_id,
                        Lote.empresa_id == user.empresa_id,
                    )
                )
            ).scalar_one_or_none()
            if lt_obj is None or lt_obj.almacen_id != expected_alm.id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El lote de {label} no pertenece al almacén de {label}.",
                )
            if lt_obj.estado != "ACTIVO":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El lote de {label} '{lt_obj.nombre}' no está ACTIVO (estado: {lt_obj.estado}).",
                )

    # Orden determinista para evitar deadlocks al adquirir locks FOR UPDATE
    sorted_items = sorted(
        payload.items,
        key=lambda it: (str(it.producto_id), str(it.variante_id or "")),
    )
    prod_ids = list({it.producto_id for it in sorted_items})
    productos = list(
        (
            await db.execute(
                select(Producto).where(
                    Producto.empresa_id == user.empresa_id,
                    Producto.id.in_(prod_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    prod_map = {p.id: p for p in productos}

    var_ids = [it.variante_id for it in sorted_items if it.variante_id is not None]
    var_map: dict[UUID, ProductoVariante] = {}
    if var_ids:
        variantes = list(
            (
                await db.execute(
                    select(ProductoVariante).where(
                        ProductoVariante.empresa_id == user.empresa_id,
                        ProductoVariante.id.in_(var_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        var_map = {v.id: v for v in variantes}

    now_utc = datetime.now(timezone.utc)
    codigo_tr = f"TR-{now_utc.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"

    traspaso = Traspaso(
        empresa_id=user.empresa_id,
        sucursal_id=alm_orig.sucursal_id,
        codigo=codigo_tr,
        sucursal_origen_id=alm_orig.sucursal_id,
        almacen_origen_id=alm_orig.id,
        lote_origen_id=payload.lote_origen_id,
        sucursal_destino_id=alm_dest.sucursal_id,
        almacen_destino_id=alm_dest.id,
        lote_destino_id=payload.lote_destino_id,
        usuario_envia_id=user.usuario_id,
        estado="PENDIENTE",
        observacion=payload.observacion,
        fecha_envio=now_utc,
    )
    db.add(traspaso)
    await db.flush()

    for item in sorted_items:
        prod = prod_map.get(item.producto_id)
        if prod is None or not prod.activo:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Producto {item.producto_id} no encontrado o inactivo.",
            )
        if prod.tipo_producto == "VARIANTES":
            if item.variante_id is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El producto '{prod.nombre}' exige especificar variante_id.",
                )
            var_obj = var_map.get(item.variante_id)
            if var_obj is None or var_obj.producto_id != prod.id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"La variante indicada no pertenece al producto '{prod.nombre}'.",
                )
        elif item.variante_id is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"El producto '{prod.nombre}' es ESTANDAR y no admite variante_id.",
            )

        if not prod.permite_decimales and not is_whole_quantity(item.cantidad):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"El producto '{prod.nombre}' no permite cantidades decimales fraccionarias.",
            )

        qty = q3(item.cantidad)

        inv_orig = (
            await db.execute(
                select(Inventario)
                .where(
                    *_inventory_position_filters(
                        user.empresa_id,
                        alm_orig.id,
                        payload.lote_origen_id,
                        prod.id,
                        item.variante_id,
                    )
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

        avail = q3(inv_orig.stock_actual) if inv_orig is not None else ZERO_QTY
        if inv_orig is None or avail < qty:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Stock insuficiente en origen para '{prod.nombre}' "
                    f"(disponible: {avail}, requerido: {qty})."
                ),
            )

        unit_cost = q4(inv_orig.costo_promedio)
        new_orig_stock = q3(avail - qty)
        inv_orig.stock_actual = new_orig_stock
        line_cost_total = q2(qty * unit_cost)

        db.add(
            DetalleTraspaso(
                empresa_id=user.empresa_id,
                traspaso_id=traspaso.id,
                producto_id=prod.id,
                variante_id=item.variante_id,
                cantidad=qty,
                costo_unitario=unit_cost,
                costo_total=line_cost_total,
            )
        )
        db.add(
            KardexMovimiento(
                empresa_id=user.empresa_id,
                sucursal_id=alm_orig.sucursal_id,
                almacen_id=alm_orig.id,
                lote_id=payload.lote_origen_id,
                producto_id=prod.id,
                variante_id=item.variante_id,
                traspaso_id=traspaso.id,
                usuario_id=user.usuario_id,
                tipo_movimiento="TRASPASO_SALIDA",
                cantidad=-qty,
                saldo_fisico=new_orig_stock,
                costo_unitario=unit_cost,
                costo_total=line_cost_total,
                costo_promedio_ponderado=unit_cost,
                saldo_valorizado=q2(new_orig_stock * unit_cost),
                documento_referencia=traspaso.codigo,
                motivo=f"Salida en tránsito por traspaso {traspaso.codigo} hacia '{alm_dest.nombre}'",
                fecha=now_utc,
            )
        )

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="CREAR_TRASPASO",
        entidad_nombre="traspaso",
        entidad_id=traspaso.id,
        descripcion_legible=(
            f"Envío de traspaso {traspaso.codigo} desde '{alm_orig.nombre}' hacia '{alm_dest.nombre}' "
            f"({len(sorted_items)} línea(s))."
        ),
        datos_nuevos=_model_to_dict(traspaso),
        sucursal_id=alm_orig.sucursal_id,
        request=request,
    )
    await db.commit()
    return await _fetch_single_traspaso_out(db, user, traspaso.id)


async def aprobar_traspaso_service(
    db: AsyncSession,
    user: AuthContext,
    traspaso_id: UUID,
    request: Request | None = None,
) -> TraspasoOut:
    traspaso = (
        await db.execute(
            select(Traspaso)
            .where(
                Traspaso.id == traspaso_id,
                Traspaso.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if traspaso is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Traspaso no encontrado."
        )

    resolve_branch_scope(user, traspaso.sucursal_destino_id)

    if traspaso.estado != "PENDIENTE":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El traspaso {traspaso.codigo} ya fue resuelto (estado actual: {traspaso.estado}).",
        )

    if traspaso.lote_destino_id is not None:
        lt_dest = (
            await db.execute(
                select(Lote).where(
                    Lote.id == traspaso.lote_destino_id,
                    Lote.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if lt_dest is None or lt_dest.estado != "ACTIVO":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="El lote de destino no se encuentra ACTIVO para recepcionar el traspaso.",
            )

    detalles = list(
        (
            await db.execute(
                select(DetalleTraspaso)
                .where(DetalleTraspaso.traspaso_id == traspaso.id)
                .order_by(DetalleTraspaso.producto_id.asc())
            )
        )
        .scalars()
        .all()
    )

    prev_snapshot = _model_to_dict(traspaso)
    now_utc = datetime.now(timezone.utc)

    for det in detalles:
        qty = q3(det.cantidad)
        unit_cost = q4(det.costo_unitario)

        inv_dest = (
            await db.execute(
                select(Inventario)
                .where(
                    *_inventory_position_filters(
                        user.empresa_id,
                        traspaso.almacen_destino_id,
                        traspaso.lote_destino_id,
                        det.producto_id,
                        det.variante_id,
                    )
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

        prev_stock = q3(inv_dest.stock_actual) if inv_dest is not None else ZERO_QTY
        prev_cpp = q4(inv_dest.costo_promedio) if inv_dest is not None else ZERO_COST
        new_stock = q3(prev_stock + qty)
        new_cpp = compute_weighted_average_cost(prev_stock, prev_cpp, qty, unit_cost)

        if inv_dest is None:
            inv_dest = Inventario(
                empresa_id=user.empresa_id,
                sucursal_id=traspaso.sucursal_destino_id,
                almacen_id=traspaso.almacen_destino_id,
                lote_id=traspaso.lote_destino_id,
                producto_id=det.producto_id,
                variante_id=det.variante_id,
                stock_actual=new_stock,
                stock_comprometido=ZERO_QTY,
                costo_promedio=new_cpp,
            )
            db.add(inv_dest)
        else:
            inv_dest.stock_actual = new_stock
            inv_dest.costo_promedio = new_cpp

        db.add(
            KardexMovimiento(
                empresa_id=user.empresa_id,
                sucursal_id=traspaso.sucursal_destino_id,
                almacen_id=traspaso.almacen_destino_id,
                lote_id=traspaso.lote_destino_id,
                producto_id=det.producto_id,
                variante_id=det.variante_id,
                traspaso_id=traspaso.id,
                usuario_id=user.usuario_id,
                tipo_movimiento="TRASPASO_ENTRADA",
                cantidad=qty,
                saldo_fisico=new_stock,
                costo_unitario=unit_cost,
                costo_total=q2(qty * unit_cost),
                costo_promedio_ponderado=new_cpp,
                saldo_valorizado=q2(new_stock * new_cpp),
                documento_referencia=traspaso.codigo,
                motivo=f"Recepción y aceptación de traspaso {traspaso.codigo}",
                fecha=now_utc,
            )
        )

    traspaso.estado = "ACEPTADO"
    traspaso.usuario_resuelve_id = user.usuario_id
    traspaso.fecha_resolucion = now_utc

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="APROBAR_TRASPASO",
        entidad_nombre="traspaso",
        entidad_id=traspaso.id,
        descripcion_legible=f"Aceptación de traspaso {traspaso.codigo} en sede destino.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(traspaso),
        sucursal_id=traspaso.sucursal_destino_id,
        request=request,
    )
    await db.commit()
    return await _fetch_single_traspaso_out(db, user, traspaso.id)


async def rechazar_traspaso_service(
    db: AsyncSession,
    user: AuthContext,
    traspaso_id: UUID,
    payload: TraspasoRechazarRequest,
    request: Request | None = None,
) -> TraspasoOut:
    traspaso = (
        await db.execute(
            select(Traspaso)
            .where(
                Traspaso.id == traspaso_id,
                Traspaso.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if traspaso is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Traspaso no encontrado."
        )

    resolve_branch_scope(user, traspaso.sucursal_destino_id)

    if traspaso.estado != "PENDIENTE":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El traspaso {traspaso.codigo} ya fue resuelto (estado actual: {traspaso.estado}).",
        )

    detalles = list(
        (
            await db.execute(
                select(DetalleTraspaso)
                .where(DetalleTraspaso.traspaso_id == traspaso.id)
                .order_by(DetalleTraspaso.producto_id.asc())
            )
        )
        .scalars()
        .all()
    )

    prev_snapshot = _model_to_dict(traspaso)
    now_utc = datetime.now(timezone.utc)

    for det in detalles:
        qty = q3(det.cantidad)
        unit_cost = q4(det.costo_unitario)

        inv_orig = (
            await db.execute(
                select(Inventario)
                .where(
                    *_inventory_position_filters(
                        user.empresa_id,
                        traspaso.almacen_origen_id,
                        traspaso.lote_origen_id,
                        det.producto_id,
                        det.variante_id,
                    )
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

        prev_stock = q3(inv_orig.stock_actual) if inv_orig is not None else ZERO_QTY
        prev_cpp = q4(inv_orig.costo_promedio) if inv_orig is not None else unit_cost
        new_stock = q3(prev_stock + qty)
        new_cpp = compute_weighted_average_cost(prev_stock, prev_cpp, qty, unit_cost)

        if inv_orig is None:
            inv_orig = Inventario(
                empresa_id=user.empresa_id,
                sucursal_id=traspaso.sucursal_origen_id,
                almacen_id=traspaso.almacen_origen_id,
                lote_id=traspaso.lote_origen_id,
                producto_id=det.producto_id,
                variante_id=det.variante_id,
                stock_actual=new_stock,
                stock_comprometido=ZERO_QTY,
                costo_promedio=new_cpp,
            )
            db.add(inv_orig)
        else:
            inv_orig.stock_actual = new_stock
            inv_orig.costo_promedio = new_cpp

        db.add(
            KardexMovimiento(
                empresa_id=user.empresa_id,
                sucursal_id=traspaso.sucursal_origen_id,
                almacen_id=traspaso.almacen_origen_id,
                lote_id=traspaso.lote_origen_id,
                producto_id=det.producto_id,
                variante_id=det.variante_id,
                traspaso_id=traspaso.id,
                usuario_id=user.usuario_id,
                tipo_movimiento="TRASPASO_ENTRADA",
                cantidad=qty,
                saldo_fisico=new_stock,
                costo_unitario=unit_cost,
                costo_total=q2(qty * unit_cost),
                costo_promedio_ponderado=new_cpp,
                saldo_valorizado=q2(new_stock * new_cpp),
                documento_referencia=traspaso.codigo,
                motivo=f"Reversión en origen por rechazo de traspaso {traspaso.codigo}: {payload.motivo_rechazo}",
                fecha=now_utc,
            )
        )

    traspaso.estado = "RECHAZADO"
    traspaso.motivo_rechazo = payload.motivo_rechazo
    traspaso.usuario_resuelve_id = user.usuario_id
    traspaso.fecha_resolucion = now_utc

    await db.flush()
    await log_audit(
        db=db,
        user=user,
        modulo="logistica",
        tipo_accion="RECHAZAR_TRASPASO",
        entidad_nombre="traspaso",
        entidad_id=traspaso.id,
        descripcion_legible=(
            f"Rechazo de traspaso {traspaso.codigo} con reversión de stock en origen. "
            f"Motivo: {payload.motivo_rechazo}"
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(traspaso),
        sucursal_id=traspaso.sucursal_destino_id,
        request=request,
    )
    await db.commit()
    return await _fetch_single_traspaso_out(db, user, traspaso.id)
