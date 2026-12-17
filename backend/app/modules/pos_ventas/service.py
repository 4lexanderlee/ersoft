from __future__ import annotations

import re
import uuid
from datetime import date, datetime, time, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, Request, status
from sqlalchemy import func, or_, select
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
from app.modules.iam_empresa.models import (
    Empresa,
    MetodoPago,
    SerieComprobante,
    Sucursal,
    TipoDocumento,
    UnidadMedida,
    Usuario,
)
from app.modules.iam_empresa.schemas import PaginatedResponse
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento, Lote
from app.modules.logistica.service import _inventory_position_filters
from app.modules.pos_ventas.models import (
    CajaSesion,
    CalendarioEvento,
    Cliente,
    CrmOportunidad,
    CuentaCobrarPagar,
    CuentaFinanciera,
    DetalleVenta,
    MovimientoTesoreria,
    Promocion,
    Venta,
)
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
    CuentaCobrarResumenOut,
    DetalleVentaOut,
    PromocionCreateRequest,
    PromocionOut,
    PromocionUpdateRequest,
    VentaAnularRequest,
    VentaCreateRequest,
    VentaDetailOut,
    VentaListItemOut,
    VentaVincularSolRequest,
    validate_cliente_documento_rn04,
    validate_comprobante_sol_format,
)


# =============================================================================
# HELPERS COMPARTIDOS
# =============================================================================
def _extract_client_metadata(
    request: Request | None,
) -> tuple[str | None, str | None, str | None]:
    if request is None:
        return None, None, None

    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        ip_origen = forwarded_for.split(",")[0].strip()[:64]
    elif request.client and request.client.host:
        ip_origen = request.client.host[:64]
    else:
        ip_origen = None

    raw_terminal = request.headers.get("x-terminal-id")
    terminal_id = raw_terminal.strip()[:80] if raw_terminal and raw_terminal.strip() else None

    raw_ua = request.headers.get("user-agent")
    navegador_so = raw_ua.strip()[:120] if raw_ua and raw_ua.strip() else None
    return ip_origen, terminal_id, navegador_so


def _format_full_name(nombres: str | None, apellidos: str | None) -> str | None:
    if not nombres:
        return None
    if apellidos:
        return f"{nombres} {apellidos}".strip()
    return nombres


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


async def _resolve_shared_master_sucursal(
    db: AsyncSession,
    user: AuthContext,
    requested_sucursal_id: UUID | None,
) -> tuple[UUID | None, str | None]:
    """
    Para maestros compartibles (cliente, promocion):
    - MASTER: respeta requested_sucursal_id (None = corporativo global).
    - No-MASTER: fuerza user.sucursal_id (y lanza 403 si pide otra sede).
    Retorna (sucursal_id_resuelto, sucursal_nombre).
    """
    if user.is_master_scope:
        target_id = requested_sucursal_id
    else:
        target_id = resolve_branch_scope(user, requested_sucursal_id)

    if target_id is None:
        return None, None

    sucursal = (
        await db.execute(
            select(Sucursal).where(
                Sucursal.id == target_id,
                Sucursal.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La sucursal indicada no existe.",
        )
    return sucursal.id, sucursal.nombre


def _cliente_to_out(
    cli: Cliente,
    *,
    td_codigo: str | None = None,
    td_nombre: str | None = None,
    sucursal_nombre: str | None = None,
) -> ClienteOut:
    return ClienteOut(
        id=cli.id,
        empresa_id=cli.empresa_id,
        sucursal_id=cli.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        tipo_documento_id=cli.tipo_documento_id,
        tipo_documento_codigo=td_codigo,
        tipo_documento_nombre=td_nombre,
        numero_documento=cli.numero_documento,
        nombres_razon_social=cli.nombres_razon_social,
        apellidos_nombre_comercial=cli.apellidos_nombre_comercial,
        direccion=cli.direccion,
        ubigeo=cli.ubigeo.strip() if cli.ubigeo else None,
        email=cli.email,
        telefono=cli.telefono,
        segmento=cli.segmento,
        limite_credito=q2(cli.limite_credito),
        activo=cli.activo,
        created_at=cli.created_at,
        updated_at=cli.updated_at,
    )


def _promocion_to_out(
    promo: Promocion,
    *,
    sucursal_nombre: str | None = None,
    producto_nombre: str | None = None,
    servicio_nombre: str | None = None,
    categoria_nodo_nombre: str | None = None,
) -> PromocionOut:
    return PromocionOut(
        id=promo.id,
        empresa_id=promo.empresa_id,
        sucursal_id=promo.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        producto_id=promo.producto_id,
        producto_nombre=producto_nombre,
        servicio_id=promo.servicio_id,
        servicio_nombre=servicio_nombre,
        categoria_nodo_id=promo.categoria_nodo_id,
        categoria_nodo_nombre=categoria_nodo_nombre,
        codigo=promo.codigo,
        nombre=promo.nombre,
        descripcion=promo.descripcion,
        tipo=promo.tipo,
        valor_tipo=promo.valor_tipo,
        valor=q2(promo.valor),
        aplica_a=promo.aplica_a,
        compra_minima=q2(promo.compra_minima),
        reglas_json=promo.reglas_json or {},
        prioridad=promo.prioridad,
        vigencia_desde=promo.vigencia_desde,
        vigencia_hasta=promo.vigencia_hasta,
        activa=promo.activa,
        created_at=promo.created_at,
        updated_at=promo.updated_at,
    )


def _caja_sesion_to_out(
    sesion: CajaSesion,
    *,
    sucursal_nombre: str | None = None,
    usuario_nombre: str | None = None,
    usuario_cierre_nombre: str | None = None,
) -> CajaSesionOut:
    return CajaSesionOut(
        id=sesion.id,
        empresa_id=sesion.empresa_id,
        sucursal_id=sesion.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        usuario_id=sesion.usuario_id,
        usuario_nombre=usuario_nombre,
        usuario_cierre_id=sesion.usuario_cierre_id,
        usuario_cierre_nombre=usuario_cierre_nombre,
        codigo_turno=sesion.codigo_turno,
        estado=sesion.estado,
        terminal_id=sesion.terminal_id,
        ip_apertura=sesion.ip_apertura,
        navegador_so=sesion.navegador_so,
        terminal_cierre_id=sesion.terminal_cierre_id,
        ip_cierre=sesion.ip_cierre,
        monto_apertura=q2(sesion.monto_apertura),
        total_ventas_efectivo=q2(sesion.total_ventas_efectivo),
        total_ingresos_manuales=q2(sesion.total_ingresos_manuales),
        total_egresos_manuales=q2(sesion.total_egresos_manuales),
        monto_esperado=q2(sesion.monto_esperado),
        monto_cierre_fisico=(
            q2(sesion.monto_cierre_fisico)
            if sesion.monto_cierre_fisico is not None
            else None
        ),
        diferencia_arqueo=(
            q2(sesion.diferencia_arqueo)
            if sesion.diferencia_arqueo is not None
            else None
        ),
        movimientos_caja_json=list(sesion.movimientos_caja_json or []),
        observaciones=sesion.observaciones,
        fecha_apertura=sesion.fecha_apertura,
        fecha_cierre=sesion.fecha_cierre,
        created_at=sesion.created_at,
        updated_at=sesion.updated_at,
    )


# =============================================================================
# A. CLIENTES (/api/v1/clientes) — RN-04 (Sin RUS)
# =============================================================================
async def _resolve_and_validate_cliente_doc(
    db: AsyncSession,
    tipo_documento_id: UUID,
    tipo_documento_codigo_hint: str | None,
    raw_numero: str,
) -> tuple[TipoDocumento, str]:
    if tipo_documento_codigo_hint and tipo_documento_codigo_hint.strip().upper() == "RUS":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).",
        )

    td = (
        await db.execute(
            select(TipoDocumento).where(TipoDocumento.id == tipo_documento_id)
        )
    ).scalar_one_or_none()
    if td is None or not td.activo:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El tipo_documento_id indicado no existe o se encuentra inactivo.",
        )

    td_code = (td.codigo or "").strip().upper()
    if (
        tipo_documento_codigo_hint
        and tipo_documento_codigo_hint.strip().upper() != td_code
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Inconsistencia de documento: tipo_documento_id corresponde a '{td_code}', "
                f"no a '{tipo_documento_codigo_hint}'."
            ),
        )

    try:
        normalized_num = validate_cliente_documento_rn04(td_code, raw_numero)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    return td, normalized_num


async def list_clientes_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    q: str | None = None,
    tipo_documento_id: UUID | None = None,
    segmento: str | None = None,
    activo: bool | None = None,
    sucursal_id: UUID | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[ClienteOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Cliente.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(Cliente.sucursal_id.is_(None), Cliente.sucursal_id == scoped_branch)
        )
    if tipo_documento_id is not None:
        filters.append(Cliente.tipo_documento_id == tipo_documento_id)
    if segmento:
        filters.append(Cliente.segmento == segmento.strip().upper())
    if activo is not None:
        filters.append(Cliente.activo.is_(activo))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Cliente.nombres_razon_social.ilike(term),
                Cliente.apellidos_nombre_comercial.ilike(term),
                Cliente.numero_documento.ilike(term),
                Cliente.email.ilike(term),
                Cliente.telefono.ilike(term),
            )
        )

    total = int(
        (await db.execute(select(func.count(Cliente.id)).where(*filters))).scalar_one()
        or 0
    )

    stmt = (
        select(
            Cliente,
            TipoDocumento.codigo.label("td_codigo"),
            TipoDocumento.nombre.label("td_nombre"),
            Sucursal.nombre.label("sucursal_nombre"),
        )
        .join(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
        .outerjoin(Sucursal, Sucursal.id == Cliente.sucursal_id)
        .where(*filters)
        .order_by(Cliente.created_at.desc(), Cliente.nombres_razon_social.asc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _cliente_to_out(
            cli,
            td_codigo=td_cod,
            td_nombre=td_nom,
            sucursal_nombre=suc_nom,
        )
        for cli, td_cod, td_nom, suc_nom in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def get_cliente_service(
    db: AsyncSession,
    user: AuthContext,
    cliente_id: UUID,
) -> ClienteDetailOut:
    scoped_branch = resolve_branch_scope(user, None)

    ventas_filters: list[Any] = [
        Venta.empresa_id == user.empresa_id,
        Venta.cliente_id == cliente_id,
        Venta.estado_venta == "EMITIDA",
    ]
    cxc_filters: list[Any] = [
        CuentaCobrarPagar.empresa_id == user.empresa_id,
        CuentaCobrarPagar.cliente_id == cliente_id,
        CuentaCobrarPagar.tipo == "POR_COBRAR",
        CuentaCobrarPagar.estado.in_(("PENDIENTE", "PARCIAL", "VENCIDO")),
    ]
    if scoped_branch is not None:
        ventas_filters.append(Venta.sucursal_id == scoped_branch)
        cxc_filters.append(CuentaCobrarPagar.sucursal_id == scoped_branch)

    ventas_agg = (
        select(
            Venta.cliente_id.label("cliente_id"),
            func.count(Venta.id).label("compras_count"),
            func.coalesce(func.sum(Venta.total), ZERO_MONEY).label("compras_monto"),
        )
        .where(*ventas_filters)
        .group_by(Venta.cliente_id)
        .subquery("cli_ventas_agg")
    )

    cxc_agg = (
        select(
            CuentaCobrarPagar.cliente_id.label("cliente_id"),
            func.coalesce(
                func.sum(CuentaCobrarPagar.saldo_pendiente), ZERO_MONEY
            ).label("saldo_cxc"),
        )
        .where(*cxc_filters)
        .group_by(CuentaCobrarPagar.cliente_id)
        .subquery("cli_cxc_agg")
    )

    stmt = (
        select(
            Cliente,
            TipoDocumento.codigo.label("td_codigo"),
            TipoDocumento.nombre.label("td_nombre"),
            Sucursal.nombre.label("sucursal_nombre"),
            func.coalesce(ventas_agg.c.compras_count, 0).label("compras_count"),
            func.coalesce(ventas_agg.c.compras_monto, ZERO_MONEY).label("compras_monto"),
            func.coalesce(cxc_agg.c.saldo_cxc, ZERO_MONEY).label("saldo_cxc"),
        )
        .join(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
        .outerjoin(Sucursal, Sucursal.id == Cliente.sucursal_id)
        .outerjoin(ventas_agg, ventas_agg.c.cliente_id == Cliente.id)
        .outerjoin(cxc_agg, cxc_agg.c.cliente_id == Cliente.id)
        .where(
            Cliente.id == cliente_id,
            Cliente.empresa_id == user.empresa_id,
        )
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cliente no encontrado.",
        )

    cli, td_cod, td_nom, suc_nom, comp_cnt, comp_mto, sld_cxc = row
    if cli.sucursal_id is not None:
        resolve_branch_scope(user, cli.sucursal_id)

    base_out = _cliente_to_out(
        cli, td_codigo=td_cod, td_nombre=td_nom, sucursal_nombre=suc_nom
    )
    return ClienteDetailOut(
        **base_out.model_dump(),
        total_compras_count=int(comp_cnt or 0),
        total_compras_monto=q2(comp_mto or ZERO_MONEY),
        saldo_cxc_pendiente=q2(sld_cxc or ZERO_MONEY),
    )


async def create_cliente_service(
    db: AsyncSession,
    user: AuthContext,
    payload: ClienteCreateRequest,
    request: Request | None = None,
) -> ClienteOut:
    td, normalized_num = await _resolve_and_validate_cliente_doc(
        db,
        payload.tipo_documento_id,
        payload.tipo_documento_codigo,
        payload.numero_documento,
    )
    target_sucursal_id, sucursal_nombre = await _resolve_shared_master_sucursal(
        db, user, payload.sucursal_id
    )

    dup_id = (
        await db.execute(
            select(Cliente.id).where(
                Cliente.empresa_id == user.empresa_id,
                Cliente.tipo_documento_id == td.id,
                Cliente.numero_documento == normalized_num,
            )
        )
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Ya existe un cliente registrado en la empresa con {td.codigo} '{normalized_num}'."
            ),
        )

    now = datetime.now(timezone.utc)
    cli = Cliente(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        tipo_documento_id=td.id,
        numero_documento=normalized_num,
        nombres_razon_social=payload.nombres_razon_social,
        apellidos_nombre_comercial=payload.apellidos_nombre_comercial,
        direccion=payload.direccion,
        ubigeo=payload.ubigeo,
        email=payload.email,
        telefono=payload.telefono,
        segmento=payload.segmento,
        limite_credito=q2(payload.limite_credito),
        activo=payload.activo,
        created_at=now,
        updated_at=now,
    )
    db.add(cli)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Conflicto de unicidad: ya existe un cliente con {td.codigo} '{normalized_num}'."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="crm_clientes",
        tipo_accion="CREAR_CLIENTE",
        entidad_nombre="cliente",
        entidad_id=cli.id,
        descripcion_legible=(
            f"Creación de cliente '{cli.nombres_razon_social}' ({td.codigo} {cli.numero_documento})."
        ),
        datos_nuevos=_model_to_dict(cli),
        sucursal_id=cli.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cli)
    return _cliente_to_out(
        cli,
        td_codigo=td.codigo,
        td_nombre=td.nombre,
        sucursal_nombre=sucursal_nombre,
    )


async def update_cliente_service(
    db: AsyncSession,
    user: AuthContext,
    cliente_id: UUID,
    payload: ClienteUpdateRequest,
    request: Request | None = None,
) -> ClienteOut:
    cli = (
        await db.execute(
            select(Cliente).where(
                Cliente.id == cliente_id,
                Cliente.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if cli is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cliente no encontrado.",
        )
    if cli.sucursal_id is not None:
        resolve_branch_scope(user, cli.sucursal_id)

    td, normalized_num = await _resolve_and_validate_cliente_doc(
        db,
        payload.tipo_documento_id,
        payload.tipo_documento_codigo,
        payload.numero_documento,
    )

    if user.is_master_scope:
        target_sucursal_id, sucursal_nombre = await _resolve_shared_master_sucursal(
            db, user, payload.sucursal_id
        )
    else:
        if payload.sucursal_id is not None:
            resolve_branch_scope(user, payload.sucursal_id)
            target_sucursal_id = payload.sucursal_id
        else:
            target_sucursal_id = cli.sucursal_id
        sucursal_nombre = None

    dup_id = (
        await db.execute(
            select(Cliente.id).where(
                Cliente.empresa_id == user.empresa_id,
                Cliente.tipo_documento_id == td.id,
                Cliente.numero_documento == normalized_num,
                Cliente.id != cli.id,
            )
        )
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Ya existe otro cliente registrado con {td.codigo} '{normalized_num}'."
            ),
        )

    prev_snapshot = _model_to_dict(cli)
    now = datetime.now(timezone.utc)
    cli.sucursal_id = target_sucursal_id
    cli.tipo_documento_id = td.id
    cli.numero_documento = normalized_num
    cli.nombres_razon_social = payload.nombres_razon_social
    cli.apellidos_nombre_comercial = payload.apellidos_nombre_comercial
    cli.direccion = payload.direccion
    cli.ubigeo = payload.ubigeo
    cli.email = payload.email
    cli.telefono = payload.telefono
    cli.segmento = payload.segmento
    cli.limite_credito = q2(payload.limite_credito)
    if payload.activo is not None:
        cli.activo = payload.activo
    cli.updated_at = now

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Conflicto de unicidad: ya existe otro cliente con {td.codigo} '{normalized_num}'."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="crm_clientes",
        tipo_accion="ACTUALIZAR_CLIENTE",
        entidad_nombre="cliente",
        entidad_id=cli.id,
        descripcion_legible=(
            f"Actualización de cliente '{cli.nombres_razon_social}' ({td.codigo} {cli.numero_documento})."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(cli),
        sucursal_id=cli.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cli)
    return _cliente_to_out(
        cli,
        td_codigo=td.codigo,
        td_nombre=td.nombre,
        sucursal_nombre=sucursal_nombre,
    )


async def toggle_cliente_estado_service(
    db: AsyncSession,
    user: AuthContext,
    cliente_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> ClienteOut:
    row = (
        await db.execute(
            select(
                Cliente,
                TipoDocumento.codigo,
                TipoDocumento.nombre,
                Sucursal.nombre,
            )
            .join(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
            .outerjoin(Sucursal, Sucursal.id == Cliente.sucursal_id)
            .where(
                Cliente.id == cliente_id,
                Cliente.empresa_id == user.empresa_id,
            )
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cliente no encontrado.",
        )

    cli, td_cod, td_nom, suc_nom = row
    if cli.sucursal_id is not None:
        resolve_branch_scope(user, cli.sucursal_id)

    prev_snapshot = _model_to_dict(cli)
    cli.activo = activo
    cli.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="crm_clientes",
        tipo_accion="CAMBIAR_ESTADO_CLIENTE",
        entidad_nombre="cliente",
        entidad_id=cli.id,
        descripcion_legible=(
            f"Cliente '{cli.nombres_razon_social}' {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(cli),
        sucursal_id=cli.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cli)
    return _cliente_to_out(
        cli, td_codigo=td_cod, td_nombre=td_nom, sucursal_nombre=suc_nom
    )


async def delete_cliente_service(
    db: AsyncSession,
    user: AuthContext,
    cliente_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    cli = (
        await db.execute(
            select(Cliente).where(
                Cliente.id == cliente_id,
                Cliente.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if cli is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cliente no encontrado.",
        )

    if cli.sucursal_id is not None:
        resolve_branch_scope(user, cli.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER puede eliminar clientes corporativos globales.",
        )

    assoc_row = (
        await db.execute(
            select(
                select(func.count(Venta.id))
                .where(Venta.empresa_id == user.empresa_id, Venta.cliente_id == cli.id)
                .scalar_subquery()
                .label("ventas_cnt"),
                select(func.count(CuentaCobrarPagar.id))
                .where(
                    CuentaCobrarPagar.empresa_id == user.empresa_id,
                    CuentaCobrarPagar.cliente_id == cli.id,
                )
                .scalar_subquery()
                .label("cxc_cnt"),
                select(func.count(CrmOportunidad.id))
                .where(
                    CrmOportunidad.empresa_id == user.empresa_id,
                    CrmOportunidad.cliente_id == cli.id,
                )
                .scalar_subquery()
                .label("crm_cnt"),
            )
        )
    ).first()
    if assoc_row is not None:
        v_cnt, cxc_cnt, crm_cnt = assoc_row
        if int(v_cnt or 0) > 0 or int(cxc_cnt or 0) > 0 or int(crm_cnt or 0) > 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "No se puede eliminar el cliente porque posee ventas, "
                    "cuentas por cobrar u oportunidades CRM asociadas."
                ),
            )

    prev_snapshot = _model_to_dict(cli)
    try:
        await db.delete(cli)
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No se puede eliminar el cliente porque posee registros contables o comerciales asociados."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="crm_clientes",
        tipo_accion="ELIMINAR_CLIENTE",
        entidad_nombre="cliente",
        entidad_id=cliente_id,
        descripcion_legible=(
            f"Eliminación de cliente '{prev_snapshot.get('nombres_razon_social')}' "
            f"({prev_snapshot.get('numero_documento')})."
        ),
        datos_previos=prev_snapshot,
        sucursal_id=cli.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    return {"deleted": True, "id": str(cliente_id)}


# =============================================================================
# B. PROMOCIONES (/api/v1/promociones)
# =============================================================================
async def _validate_promocion_fk_targets(
    db: AsyncSession,
    user: AuthContext,
    payload: PromocionCreateRequest | PromocionUpdateRequest,
) -> tuple[str | None, str | None, str | None]:
    prod_nombre: str | None = None
    serv_nombre: str | None = None
    cat_nombre: str | None = None

    if payload.producto_id is not None:
        prod = (
            await db.execute(
                select(Producto).where(
                    Producto.id == payload.producto_id,
                    Producto.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if prod is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El producto_id indicado en la promoción no existe.",
            )
        prod_nombre = prod.nombre

    if payload.servicio_id is not None:
        serv = (
            await db.execute(
                select(Servicio).where(
                    Servicio.id == payload.servicio_id,
                    Servicio.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if serv is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El servicio_id indicado en la promoción no existe.",
            )
        serv_nombre = serv.nombre

    if payload.categoria_nodo_id is not None:
        nodo = (
            await db.execute(
                select(CategoriaNodo).where(
                    CategoriaNodo.id == payload.categoria_nodo_id,
                    CategoriaNodo.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if nodo is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El categoria_nodo_id indicado en la promoción no existe.",
            )
        if payload.aplica_a == "FAMILIA" and nodo.nivel != "FAMILIA":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Cuando aplica_a es 'FAMILIA', categoria_nodo_id debe ser un nodo de nivel FAMILIA.",
            )
        if payload.aplica_a == "CATEGORIA" and nodo.nivel not in {
            "CATEGORIA",
            "SUBCATEGORIA",
        }:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Cuando aplica_a es 'CATEGORIA', categoria_nodo_id debe ser de nivel CATEGORIA o SUBCATEGORIA.",
            )
        cat_nombre = nodo.nombre

    return prod_nombre, serv_nombre, cat_nombre


async def list_promociones_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    q: str | None = None,
    tipo: str | None = None,
    aplica_a: str | None = None,
    sucursal_id: UUID | None = None,
    solo_vigentes: bool = False,
    activo: bool | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[PromocionOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Promocion.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(Promocion.sucursal_id.is_(None), Promocion.sucursal_id == scoped_branch)
        )
    if tipo:
        filters.append(Promocion.tipo == tipo.strip().upper())
    if aplica_a:
        filters.append(Promocion.aplica_a == aplica_a.strip().upper())
    if activo is not None:
        filters.append(Promocion.activa.is_(activo))
    if solo_vigentes:
        today = date.today()
        filters.append(Promocion.activa.is_(True))
        filters.append(Promocion.vigencia_desde <= today)
        filters.append(
            or_(
                Promocion.vigencia_hasta.is_(None),
                Promocion.vigencia_hasta >= today,
            )
        )
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Promocion.nombre.ilike(term),
                Promocion.codigo.ilike(term),
                Promocion.descripcion.ilike(term),
            )
        )

    total = int(
        (await db.execute(select(func.count(Promocion.id)).where(*filters))).scalar_one()
        or 0
    )

    stmt = (
        select(
            Promocion,
            Sucursal.nombre.label("sucursal_nombre"),
            Producto.nombre.label("producto_nombre"),
            Servicio.nombre.label("servicio_nombre"),
            CategoriaNodo.nombre.label("categoria_nodo_nombre"),
        )
        .outerjoin(Sucursal, Sucursal.id == Promocion.sucursal_id)
        .outerjoin(Producto, Producto.id == Promocion.producto_id)
        .outerjoin(Servicio, Servicio.id == Promocion.servicio_id)
        .outerjoin(CategoriaNodo, CategoriaNodo.id == Promocion.categoria_nodo_id)
        .where(*filters)
        .order_by(Promocion.prioridad.desc(), Promocion.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _promocion_to_out(
            promo,
            sucursal_nombre=suc_nom,
            producto_nombre=prod_nom,
            servicio_nombre=serv_nom,
            categoria_nodo_nombre=cat_nom,
        )
        for promo, suc_nom, prod_nom, serv_nom, cat_nom in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_promocion_service(
    db: AsyncSession,
    user: AuthContext,
    payload: PromocionCreateRequest,
    request: Request | None = None,
) -> PromocionOut:
    target_sucursal_id, sucursal_nombre = await _resolve_shared_master_sucursal(
        db, user, payload.sucursal_id
    )
    prod_nom, serv_nom, cat_nom = await _validate_promocion_fk_targets(
        db, user, payload
    )

    now = datetime.now(timezone.utc)
    codigo = payload.codigo or f"PRM-{uuid.uuid4().hex[:6].upper()}"
    promo = Promocion(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        producto_id=payload.producto_id,
        servicio_id=payload.servicio_id,
        categoria_nodo_id=payload.categoria_nodo_id,
        codigo=codigo,
        nombre=payload.nombre,
        descripcion=payload.descripcion,
        tipo=payload.tipo,
        valor_tipo=payload.valor_tipo,
        valor=q2(payload.valor),
        aplica_a=payload.aplica_a,
        compra_minima=q2(payload.compra_minima),
        reglas_json=payload.reglas_json or {},
        prioridad=payload.prioridad,
        vigencia_desde=payload.vigencia_desde,
        vigencia_hasta=payload.vigencia_hasta,
        activa=payload.activa,
        created_at=now,
        updated_at=now,
    )
    db.add(promo)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="promociones",
        tipo_accion="CREAR_PROMOCION",
        entidad_nombre="promocion",
        entidad_id=promo.id,
        descripcion_legible=f"Creación de promoción '{promo.nombre}' ({promo.codigo}).",
        datos_nuevos=_model_to_dict(promo),
        sucursal_id=promo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(promo)
    return _promocion_to_out(
        promo,
        sucursal_nombre=sucursal_nombre,
        producto_nombre=prod_nom,
        servicio_nombre=serv_nom,
        categoria_nodo_nombre=cat_nom,
    )


async def update_promocion_service(
    db: AsyncSession,
    user: AuthContext,
    promocion_id: UUID,
    payload: PromocionUpdateRequest,
    request: Request | None = None,
) -> PromocionOut:
    promo = (
        await db.execute(
            select(Promocion).where(
                Promocion.id == promocion_id,
                Promocion.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if promo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Promoción no encontrada.",
        )
    if promo.sucursal_id is not None:
        resolve_branch_scope(user, promo.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER puede editar promociones corporativas globales.",
        )

    target_sucursal_id, sucursal_nombre = await _resolve_shared_master_sucursal(
        db, user, payload.sucursal_id
    )
    prod_nom, serv_nom, cat_nom = await _validate_promocion_fk_targets(
        db, user, payload
    )

    prev_snapshot = _model_to_dict(promo)
    promo.sucursal_id = target_sucursal_id
    promo.producto_id = payload.producto_id
    promo.servicio_id = payload.servicio_id
    promo.categoria_nodo_id = payload.categoria_nodo_id
    promo.codigo = payload.codigo or promo.codigo
    promo.nombre = payload.nombre
    promo.descripcion = payload.descripcion
    promo.tipo = payload.tipo
    promo.valor_tipo = payload.valor_tipo
    promo.valor = q2(payload.valor)
    promo.aplica_a = payload.aplica_a
    promo.compra_minima = q2(payload.compra_minima)
    promo.reglas_json = payload.reglas_json or {}
    promo.prioridad = payload.prioridad
    promo.vigencia_desde = payload.vigencia_desde
    promo.vigencia_hasta = payload.vigencia_hasta
    promo.activa = payload.activa
    promo.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="promociones",
        tipo_accion="ACTUALIZAR_PROMOCION",
        entidad_nombre="promocion",
        entidad_id=promo.id,
        descripcion_legible=f"Actualización de promoción '{promo.nombre}' ({promo.codigo}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(promo),
        sucursal_id=promo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(promo)
    return _promocion_to_out(
        promo,
        sucursal_nombre=sucursal_nombre,
        producto_nombre=prod_nom,
        servicio_nombre=serv_nom,
        categoria_nodo_nombre=cat_nom,
    )


async def toggle_promocion_estado_service(
    db: AsyncSession,
    user: AuthContext,
    promocion_id: UUID,
    activa: bool,
    request: Request | None = None,
) -> PromocionOut:
    promo = (
        await db.execute(
            select(Promocion).where(
                Promocion.id == promocion_id,
                Promocion.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if promo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Promoción no encontrada.",
        )
    if promo.sucursal_id is not None:
        resolve_branch_scope(user, promo.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER puede cambiar el estado de promociones globales.",
        )

    prev_snapshot = _model_to_dict(promo)
    promo.activa = activa
    promo.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="promociones",
        tipo_accion="CAMBIAR_ESTADO_PROMOCION",
        entidad_nombre="promocion",
        entidad_id=promo.id,
        descripcion_legible=(
            f"Promoción '{promo.nombre}' {'activada' if activa else 'desactivada'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(promo),
        sucursal_id=promo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(promo)
    return _promocion_to_out(promo)


async def delete_promocion_service(
    db: AsyncSession,
    user: AuthContext,
    promocion_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    promo = (
        await db.execute(
            select(Promocion).where(
                Promocion.id == promocion_id,
                Promocion.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if promo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Promoción no encontrada.",
        )
    if promo.sucursal_id is not None:
        resolve_branch_scope(user, promo.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER puede eliminar promociones corporativas globales.",
        )

    prev_snapshot = _model_to_dict(promo)
    await db.delete(promo)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="promociones",
        tipo_accion="ELIMINAR_PROMOCION",
        entidad_nombre="promocion",
        entidad_id=promocion_id,
        descripcion_legible=f"Eliminación de promoción '{prev_snapshot.get('nombre')}'.",
        datos_previos=prev_snapshot,
        sucursal_id=promo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    return {"deleted": True, "id": str(promocion_id)}


# =============================================================================
# C. SESIONES DE CAJA Y ARQUEO (/api/v1/caja/sesiones) — RN-01, RN-07
# =============================================================================
async def list_caja_sesiones_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    usuario_id: UUID | None = None,
    estado: str | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[CajaSesionOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [CajaSesion.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(CajaSesion.sucursal_id == scoped_branch)

    # Usuarios sin caja.FILTROS_CAJA_ADMIN solo visualizan sus propios turnos
    if not user.has_permission("caja", "FILTROS_CAJA_ADMIN"):
        filters.append(CajaSesion.usuario_id == user.usuario_id)
    elif usuario_id is not None:
        filters.append(CajaSesion.usuario_id == usuario_id)

    if estado:
        filters.append(CajaSesion.estado == estado.strip().upper())

    dt_desde = _normalize_date_bound(desde, end_of_day=False)
    dt_hasta = _normalize_date_bound(hasta, end_of_day=True)
    if dt_desde is not None:
        filters.append(CajaSesion.fecha_apertura >= dt_desde)
    if dt_hasta is not None:
        filters.append(CajaSesion.fecha_apertura <= dt_hasta)

    total = int(
        (await db.execute(select(func.count(CajaSesion.id)).where(*filters))).scalar_one()
        or 0
    )

    u_open = aliased(Usuario)
    u_close = aliased(Usuario)

    stmt = (
        select(
            CajaSesion,
            Sucursal.nombre.label("sucursal_nombre"),
            u_open.nombres.label("u_open_nom"),
            u_open.apellidos.label("u_open_ape"),
            u_close.nombres.label("u_close_nom"),
            u_close.apellidos.label("u_close_ape"),
        )
        .join(Sucursal, Sucursal.id == CajaSesion.sucursal_id)
        .join(u_open, u_open.id == CajaSesion.usuario_id)
        .outerjoin(u_close, u_close.id == CajaSesion.usuario_cierre_id)
        .where(*filters)
        .order_by(CajaSesion.fecha_apertura.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _caja_sesion_to_out(
            sesion,
            sucursal_nombre=suc_nom,
            usuario_nombre=_format_full_name(uo_nom, uo_ape),
            usuario_cierre_nombre=_format_full_name(uc_nom, uc_ape),
        )
        for sesion, suc_nom, uo_nom, uo_ape, uc_nom, uc_ape in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def get_caja_sesion_activa_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
) -> CajaEstadoSedeOut:
    target_sucursal_id = resolve_branch_scope(user, sucursal_id) or user.sucursal_id

    if target_sucursal_id is not None:
        sucursal = (
            await db.execute(
                select(Sucursal).where(
                    Sucursal.id == target_sucursal_id,
                    Sucursal.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
    else:
        sucursal = (
            await db.execute(
                select(Sucursal)
                .where(Sucursal.empresa_id == user.empresa_id)
                .order_by(Sucursal.es_principal.desc(), Sucursal.created_at.asc())
                .limit(1)
            )
        ).scalar_one_or_none()

    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sucursal no encontrada.",
        )

    stmt = (
        select(
            CajaSesion,
            Usuario.nombres.label("u_nom"),
            Usuario.apellidos.label("u_ape"),
        )
        .join(Usuario, Usuario.id == CajaSesion.usuario_id)
        .where(
            CajaSesion.empresa_id == user.empresa_id,
            CajaSesion.sucursal_id == sucursal.id,
            CajaSesion.estado == "ABIERTA",
        )
        .order_by(CajaSesion.fecha_apertura.desc())
    )
    rows = (await db.execute(stmt)).all()
    abiertas_out = [
        _caja_sesion_to_out(
            s,
            sucursal_nombre=sucursal.nombre,
            usuario_nombre=_format_full_name(u_nom, u_ape),
        )
        for s, u_nom, u_ape in rows
    ]
    sesion_propia = next(
        (s for s in abiertas_out if s.usuario_id == user.usuario_id), None
    )

    return CajaEstadoSedeOut(
        sucursal_id=sucursal.id,
        sucursal_nombre=sucursal.nombre,
        limite_cajas=int(sucursal.limite_cajas),
        cajas_abiertas_count=len(abiertas_out),
        sesion_activa=sesion_propia,
        sesiones_abiertas_sede=abiertas_out,
    )


async def abrir_caja_sesion_service(
    db: AsyncSession,
    user: AuthContext,
    payload: CajaAbrirRequest,
    request: Request | None = None,
) -> CajaSesionOut:
    target_sucursal_id = (
        resolve_branch_scope(user, payload.sucursal_id) or user.sucursal_id
    )
    if target_sucursal_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debe indicar 'sucursal_id' para aperturar sesión de caja.",
        )

    # Bloqueo pesimista FOR UPDATE sobre la sucursal para serializar aperturas concurrentes
    sucursal = (
        await db.execute(
            select(Sucursal)
            .where(
                Sucursal.id == target_sucursal_id,
                Sucursal.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La sucursal indicada no existe.",
        )
    if not sucursal.activa:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La sucursal '{sucursal.nombre}' se encuentra inactiva.",
        )

    open_sessions = list(
        (
            await db.execute(
                select(CajaSesion).where(
                    CajaSesion.empresa_id == user.empresa_id,
                    CajaSesion.estado == "ABIERTA",
                    or_(
                        CajaSesion.sucursal_id == sucursal.id,
                        CajaSesion.usuario_id == user.usuario_id,
                    ),
                )
            )
        )
        .scalars()
        .all()
    )

    if any(s.usuario_id == user.usuario_id for s in open_sessions):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "USER_ALREADY_OPEN: El operador ya posee una sesión de caja ABIERTA."
            ),
        )

    branch_open_count = sum(1 for s in open_sessions if s.sucursal_id == sucursal.id)
    if branch_open_count >= int(sucursal.limite_cajas):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"BRANCH_LIMIT_REACHED: La sucursal '{sucursal.nombre}' alcanzó el límite "
                f"máximo de {sucursal.limite_cajas} cajas abiertas simultáneas."
            ),
        )

    ip_apertura, _, navegador_so = _extract_client_metadata(request)
    now = datetime.now(timezone.utc)
    codigo_turno = f"CJ-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    monto_apertura = q2(payload.monto_apertura)

    # RN-01: El fondo de apertura inicializa monto_esperado y jamás se registra como venta ni ingreso en tesorería.
    sesion = CajaSesion(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=sucursal.id,
        usuario_id=user.usuario_id,
        codigo_turno=codigo_turno,
        estado="ABIERTA",
        terminal_id=payload.terminal_id,
        ip_apertura=ip_apertura,
        navegador_so=navegador_so,
        monto_apertura=monto_apertura,
        total_ventas_efectivo=ZERO_MONEY,
        total_ingresos_manuales=ZERO_MONEY,
        total_egresos_manuales=ZERO_MONEY,
        monto_esperado=monto_apertura,
        movimientos_caja_json=[],
        observaciones=payload.observaciones,
        fecha_apertura=now,
        created_at=now,
        updated_at=now,
    )
    db.add(sesion)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="USER_ALREADY_OPEN: Ya existe una sesión de caja ABIERTA para este usuario.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="caja",
        tipo_accion="ABRIR_CAJA",
        entidad_nombre="caja_sesion",
        entidad_id=sesion.id,
        descripcion_legible=(
            f"Apertura de turno {codigo_turno} en '{sucursal.nombre}' "
            f"(terminal '{sesion.terminal_id}', apertura S/ {monto_apertura})."
        ),
        datos_nuevos=_model_to_dict(sesion),
        sucursal_id=sucursal.id,
        request=request,
    )
    await db.commit()
    await db.refresh(sesion)
    return _caja_sesion_to_out(
        sesion,
        sucursal_nombre=sucursal.nombre,
        usuario_nombre=user.nombre_completo,
    )


async def registrar_movimiento_caja_service(
    db: AsyncSession,
    user: AuthContext,
    sesion_id: UUID,
    payload: CajaMovimientoManualRequest,
    request: Request | None = None,
) -> CajaSesionOut:
    _, header_terminal_id, _ = _extract_client_metadata(request)
    effective_terminal = payload.terminal_id or header_terminal_id
    if not effective_terminal:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debe indicar 'terminal_id' en el cuerpo o cabecera X-Terminal-Id.",
        )

    sesion = (
        await db.execute(
            select(CajaSesion)
            .where(
                CajaSesion.id == sesion_id,
                CajaSesion.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if sesion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sesión de caja no encontrada.",
        )
    resolve_branch_scope(user, sesion.sucursal_id)

    if sesion.estado != "ABIERTA":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La sesión de caja no está ABIERTA (estado actual: {sesion.estado}).",
        )
    if sesion.usuario_id != user.usuario_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el cajero titular del turno puede registrar movimientos manuales en esta caja.",
        )
    if sesion.terminal_id != effective_terminal:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Terminal bloqueada: la sesión pertenece a '{sesion.terminal_id}', "
                f"no a '{effective_terminal}'."
            ),
        )

    prev_snapshot = _model_to_dict(sesion)
    monto = q2(payload.monto)
    actual_esperado = q2(sesion.monto_esperado)
    now = datetime.now(timezone.utc)

    if payload.tipo == "INGRESO":
        sesion.total_ingresos_manuales = q2(
            Decimal(str(sesion.total_ingresos_manuales)) + monto
        )
        sesion.monto_esperado = q2(actual_esperado + monto)
    else:
        if monto > actual_esperado:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Efectivo insuficiente en caja: el egreso solicitado (S/ {monto}) "
                    f"supera el monto esperado disponible (S/ {actual_esperado})."
                ),
            )
        sesion.total_egresos_manuales = q2(
            Decimal(str(sesion.total_egresos_manuales)) + monto
        )
        sesion.monto_esperado = q2(actual_esperado - monto)

    mov_entry = {
        "id": str(uuid4()),
        "tipo": payload.tipo,
        "origen": "MANUAL",
        "monto": float(monto),
        "motivo": payload.motivo,
        "terminal_id": effective_terminal,
        "usuario_id": str(user.usuario_id),
        "usuario_nombre": user.nombre_completo,
        "fecha": now.isoformat(),
    }
    updated_movs = list(sesion.movimientos_caja_json or [])
    updated_movs.append(mov_entry)
    sesion.movimientos_caja_json = updated_movs
    sesion.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="caja",
        tipo_accion=f"MOVIMIENTO_CAJA_{payload.tipo}",
        entidad_nombre="caja_sesion",
        entidad_id=sesion.id,
        descripcion_legible=(
            f"{payload.tipo} manual en caja {sesion.codigo_turno or sesion.id} por S/ {monto}: {payload.motivo}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(sesion),
        sucursal_id=sesion.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(sesion)
    return _caja_sesion_to_out(sesion, usuario_nombre=user.nombre_completo)


async def cerrar_caja_sesion_service(
    db: AsyncSession,
    user: AuthContext,
    sesion_id: UUID,
    payload: CajaCerrarRequest,
    request: Request | None = None,
) -> CajaSesionOut:
    wants_consolidacion = (
        payload.cuenta_destino_id is not None
        and payload.monto_depositar is not None
        and payload.monto_depositar > ZERO_MONEY
    )
    if wants_consolidacion and not user.has_permission(
        "caja", "CONSOLIDAR_CIERRE_A_CUENTA"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Permiso insuficiente: se requiere 'caja.CONSOLIDAR_CIERRE_A_CUENTA' "
                "para consolidar efectivo hacia una cuenta financiera."
            ),
        )

    sesion = (
        await db.execute(
            select(CajaSesion)
            .where(
                CajaSesion.id == sesion_id,
                CajaSesion.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if sesion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sesión de caja no encontrada.",
        )
    resolve_branch_scope(user, sesion.sucursal_id)

    if sesion.estado != "ABIERTA":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Solo se puede cerrar una sesión en estado ABIERTA (actual: {sesion.estado}).",
        )

    ip_cierre, header_terminal_id, _ = _extract_client_metadata(request)
    effective_terminal = payload.terminal_id or header_terminal_id

    if not user.is_master_scope:
        if sesion.usuario_id != user.usuario_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo el cajero titular o un usuario MASTER puede cerrar este turno.",
            )
        if effective_terminal and effective_terminal != sesion.terminal_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Terminal no coincide: turno abierto en '{sesion.terminal_id}', "
                    f"intento de cierre desde '{effective_terminal}'."
                ),
            )

    cierre_fisico = q2(payload.monto_cierre_fisico)
    if wants_consolidacion and q2(payload.monto_depositar or ZERO_MONEY) > cierre_fisico:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="monto_depositar no puede superar el monto_cierre_fisico arqueado.",
        )

    prev_snapshot = _model_to_dict(sesion)
    now = datetime.now(timezone.utc)
    esperado = q2(sesion.monto_esperado)
    diferencia_arqueo = q2(cierre_fisico - esperado)

    sesion.monto_cierre_fisico = cierre_fisico
    sesion.diferencia_arqueo = diferencia_arqueo
    sesion.usuario_cierre_id = user.usuario_id
    sesion.terminal_cierre_id = effective_terminal or sesion.terminal_id
    sesion.ip_cierre = ip_cierre
    sesion.fecha_cierre = now
    sesion.estado = "CERRADA"
    if payload.observaciones:
        sesion.observaciones = (
            f"{sesion.observaciones} | {payload.observaciones}"
            if sesion.observaciones
            else payload.observaciones
        )
    sesion.updated_at = now

    consolidacion_info: dict[str, Any] | None = None
    if wants_consolidacion and payload.cuenta_destino_id is not None:
        monto_dep = q2(payload.monto_depositar or ZERO_MONEY)
        cuenta = (
            await db.execute(
                select(CuentaFinanciera)
                .where(
                    CuentaFinanciera.id == payload.cuenta_destino_id,
                    CuentaFinanciera.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if cuenta is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La cuenta financiera destino no existe.",
            )
        if not cuenta.activa:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"La cuenta financiera '{cuenta.nombre}' se encuentra inactiva.",
            )
        if not cuenta.es_corporativa and cuenta.sucursal_id != sesion.sucursal_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La cuenta financiera destino pertenece a otra sucursal.",
            )
        if (cuenta.moneda or "").strip().upper() != "PEN":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="La consolidación de cierre de caja en efectivo exige una cuenta en moneda PEN.",
            )

        saldo_ant = q2(cuenta.saldo_actual)
        saldo_post = q2(saldo_ant + monto_dep)
        cuenta.saldo_actual = saldo_post
        cuenta.updated_at = now

        mov_tes = MovimientoTesoreria(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=sesion.sucursal_id,
            cuenta_id=cuenta.id,
            metodo_pago_id=None,
            caja_sesion_id=sesion.id,
            venta_id=None,
            usuario_id=user.usuario_id,
            tipo="INGRESO",
            origen_modulo="CAJA",
            moneda="PEN",
            monto=monto_dep,
            saldo_anterior=saldo_ant,
            saldo_posterior=saldo_post,
            referencia_documento=sesion.codigo_turno,
            concepto=(
                f"Consolidación cierre de caja {sesion.codigo_turno or sesion.id} hacia '{cuenta.nombre}'"
            )[:240],
            estado_conciliacion="POR_CONCILIAR",
            fecha=now,
            created_at=now,
        )
        db.add(mov_tes)
        consolidacion_info = {
            "cuenta_destino_id": str(cuenta.id),
            "cuenta_nombre": cuenta.nombre,
            "monto_depositado": float(monto_dep),
            "saldo_anterior": float(saldo_ant),
            "saldo_posterior": float(saldo_post),
            "movimiento_tesoreria_id": str(mov_tes.id),
        }

    await db.flush()

    nuevos_audit = _model_to_dict(sesion)
    if consolidacion_info is not None:
        nuevos_audit["consolidacion_tesoreria"] = consolidacion_info

    await log_audit(
        db=db,
        user=user,
        modulo="caja",
        tipo_accion="CERRAR_CAJA",
        entidad_nombre="caja_sesion",
        entidad_id=sesion.id,
        descripcion_legible=(
            f"Cierre de turno {sesion.codigo_turno or sesion.id} "
            f"(esperado S/ {esperado}, físico S/ {cierre_fisico}, diferencia S/ {diferencia_arqueo})."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=nuevos_audit,
        sucursal_id=sesion.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(sesion)
    return _caja_sesion_to_out(
        sesion,
        usuario_cierre_nombre=user.nombre_completo,
    )


async def desbloquear_caja_sesion_service(
    db: AsyncSession,
    user: AuthContext,
    sesion_id: UUID,
    payload: CajaDesbloquearRequest,
    request: Request | None = None,
) -> CajaSesionOut:
    # Protección inamovible RBAC: exclusivo del rol MASTER
    if not user.is_master_scope or user.rol_codigo != "MASTER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operación exclusiva del rol MASTER: prohibido desbloquear terminales de caja.",
        )

    sesion = (
        await db.execute(
            select(CajaSesion)
            .where(
                CajaSesion.id == sesion_id,
                CajaSesion.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if sesion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sesión de caja no encontrada.",
        )
    if sesion.estado == "CERRADA":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="La sesión de caja ya se encuentra CERRADA.",
        )

    prev_snapshot = _model_to_dict(sesion)
    ip_origen, _, _ = _extract_client_metadata(request)
    now = datetime.now(timezone.utc)

    updated_movs = list(sesion.movimientos_caja_json or [])
    if payload.accion == "CERRAR_FORZADO":
        esperado = q2(sesion.monto_esperado)
        sesion.estado = "CERRADA"
        sesion.usuario_cierre_id = user.usuario_id
        sesion.terminal_cierre_id = payload.resolved_terminal_id or sesion.terminal_id
        sesion.ip_cierre = ip_origen
        sesion.monto_cierre_fisico = esperado
        sesion.diferencia_arqueo = ZERO_MONEY
        sesion.fecha_cierre = now
        updated_movs.append(
            {
                "id": str(uuid4()),
                "tipo": "DESBLOQUEO_MASTER",
                "accion": "CERRAR_FORZADO",
                "motivo": payload.motivo,
                "usuario_id": str(user.usuario_id),
                "usuario_nombre": user.nombre_completo,
                "fecha": now.isoformat(),
            }
        )
    else:
        nuevo_terminal = payload.resolved_terminal_id
        if not nuevo_terminal:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Debe indicar el nuevo terminal_id para LIBERAR_TERMINAL.",
            )
        terminal_previo = sesion.terminal_id
        sesion.terminal_id = nuevo_terminal
        if sesion.estado == "BLOQUEADA":
            sesion.estado = "ABIERTA"
        updated_movs.append(
            {
                "id": str(uuid4()),
                "tipo": "DESBLOQUEO_MASTER",
                "accion": "LIBERAR_TERMINAL",
                "terminal_previo": terminal_previo,
                "terminal_nuevo": nuevo_terminal,
                "motivo": payload.motivo,
                "usuario_id": str(user.usuario_id),
                "usuario_nombre": user.nombre_completo,
                "fecha": now.isoformat(),
            }
        )

    nota = f"[MASTER {payload.accion}] {payload.motivo}"
    sesion.observaciones = (
        f"{sesion.observaciones} | {nota}" if sesion.observaciones else nota
    )
    sesion.movimientos_caja_json = updated_movs
    sesion.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="caja",
        tipo_accion=f"DESBLOQUEAR_CAJA_{payload.accion}",
        entidad_nombre="caja_sesion",
        entidad_id=sesion.id,
        descripcion_legible=(
            f"Desbloqueo MASTER ({payload.accion}) sobre turno {sesion.codigo_turno or sesion.id}: {payload.motivo}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(sesion),
        sucursal_id=sesion.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(sesion)
    return _caja_sesion_to_out(sesion)


# =============================================================================
# D. VENTAS POS ATÓMICAS Y TBF (/api/v1/ventas) — RN-02, RN-03, RN-05, RN-06, RN-07, RN-08
# =============================================================================
def _resolve_metodo_pago_label(
    venta: Venta, primary_metodo_nombre: str | None
) -> str | None:
    pagos = venta.pagos_detalle_json or []
    if len(pagos) > 1:
        names = [
            str(p.get("metodo_nombre") or p.get("metodo_codigo") or "").strip()
            for p in pagos
            if p.get("metodo_nombre") or p.get("metodo_codigo")
        ]
        unique_names = list(dict.fromkeys(n for n in names if n))
        if len(unique_names) > 1:
            return " + ".join(unique_names)
        return "Mixto"
    if primary_metodo_nombre:
        return primary_metodo_nombre
    if len(pagos) == 1:
        return str(
            pagos[0].get("metodo_nombre") or pagos[0].get("metodo_codigo") or ""
        ) or None
    if venta.condicion_pago == "CREDITO":
        return "Crédito"
    return None


def _detalle_to_out(det: DetalleVenta, *, show_costs: bool) -> DetalleVentaOut:
    return DetalleVentaOut(
        id=det.id,
        empresa_id=det.empresa_id,
        venta_id=det.venta_id,
        tipo_item=det.tipo_item,
        producto_id=det.producto_id,
        variante_id=det.variante_id,
        servicio_id=det.servicio_id,
        almacen_id=det.almacen_id,
        lote_id=det.lote_id,
        promocion_id=det.promocion_id,
        unidad_medida_sunat=det.unidad_medida_sunat,
        codigo_item=det.codigo_item,
        descripcion=det.descripcion,
        codigo_afectacion_igv=det.codigo_afectacion_igv,
        tipo_igv_nubefact=det.tipo_igv_nubefact,
        cantidad=q3(det.cantidad),
        valor_unitario_sin_igv=q4(det.valor_unitario_sin_igv),
        precio_unitario_con_igv=q4(det.precio_unitario_con_igv),
        descuento_linea=q2(det.descuento_linea),
        subtotal_sin_igv=q2(det.subtotal_sin_igv),
        igv_linea=q2(det.igv_linea),
        total_linea=q2(det.total_linea),
        costo_unitario_snapshot=(
            q4(det.costo_unitario_snapshot) if show_costs else None
        ),
        created_at=det.created_at,
    )


def _cxc_to_resumen_out(cxc: CuentaCobrarPagar | None) -> CuentaCobrarResumenOut | None:
    if cxc is None:
        return None
    return CuentaCobrarResumenOut(
        id=cxc.id,
        tipo=cxc.tipo,
        estado=cxc.estado,
        moneda=(cxc.moneda or "PEN").strip(),
        monto_total=q2(cxc.monto_total),
        subtotal_sin_igv=q2(cxc.subtotal_sin_igv),
        igv_monto=q2(cxc.igv_monto),
        monto_pagado=q2(cxc.monto_pagado),
        saldo_pendiente=q2(cxc.saldo_pendiente),
        fecha_emision=cxc.fecha_emision,
        fecha_vencimiento=cxc.fecha_vencimiento,
        cuotas_json=list(cxc.cuotas_json or []),
    )


def _build_venta_detail_out(
    venta: Venta,
    *,
    detalles: list[DetalleVenta],
    show_costs: bool,
    sucursal_nombre: str | None = None,
    usuario_nombre: str | None = None,
    anulado_por_nombre: str | None = None,
    cliente: Cliente | None = None,
    cliente_tipo_doc: str | None = None,
    serie_obj: SerieComprobante | None = None,
    primary_metodo_nombre: str | None = None,
    cxc: CuentaCobrarPagar | None = None,
) -> VentaDetailOut:
    return VentaDetailOut(
        id=venta.id,
        empresa_id=venta.empresa_id,
        sucursal_id=venta.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        caja_sesion_id=venta.caja_sesion_id,
        usuario_id=venta.usuario_id,
        usuario_nombre=usuario_nombre,
        cliente_id=venta.cliente_id,
        cliente_nombre=cliente.nombres_razon_social if cliente else None,
        cliente_tipo_documento=cliente_tipo_doc,
        cliente_numero_documento=cliente.numero_documento if cliente else None,
        cliente_direccion=cliente.direccion if cliente else None,
        cliente_email=cliente.email if cliente else None,
        serie_comprobante_id=venta.serie_comprobante_id,
        serie_codigo_sunat_tipo=(
            serie_obj.codigo_sunat_tipo if serie_obj else None
        ),
        serie_es_contingencia_sol=(
            serie_obj.es_contingencia_sol if serie_obj else None
        ),
        metodo_pago_id=venta.metodo_pago_id,
        metodo_pago_nombre=_resolve_metodo_pago_label(venta, primary_metodo_nombre),
        tipo_comprobante=venta.tipo_comprobante,
        serie=venta.serie,
        correlativo=venta.correlativo,
        numero_comprobante=venta.numero_comprobante,
        condicion_pago=venta.condicion_pago,
        moneda=(venta.moneda or "PEN").strip(),
        tipo_cambio=q4(venta.tipo_cambio),
        importe_bruto=q2(venta.importe_bruto),
        descuento_total=q2(venta.descuento_total),
        subtotal_sin_igv=q2(venta.subtotal_sin_igv),
        porcentaje_igv=q2(venta.porcentaje_igv),
        igv_total=q2(venta.igv_total),
        total=q2(venta.total),
        adelanto_pagado=q2(venta.adelanto_pagado),
        canal_emision=venta.canal_emision,
        comprobante_externo_sunat=venta.comprobante_externo_sunat,
        estado_venta=venta.estado_venta,
        estado_sunat=venta.estado_sunat,
        cantidad_items=len(detalles),
        fecha=venta.fecha,
        fecha_anulacion=venta.fecha_anulacion,
        motivo_anulacion=venta.motivo_anulacion,
        created_at=venta.created_at,
        updated_at=venta.updated_at,
        oportunidad_origen_id=venta.oportunidad_origen_id,
        anulado_por_id=venta.anulado_por_id,
        anulado_por_nombre=anulado_por_nombre,
        referencia_pago=venta.referencia_pago,
        pagos_detalle_json=list(venta.pagos_detalle_json or []),
        venta_al_credito_json=list(venta.venta_al_credito_json or []),
        aceptada_por_sunat=venta.aceptada_por_sunat,
        sunat_responsecode=venta.sunat_responsecode,
        sunat_description=venta.sunat_description,
        codigo_error_nubefact=venta.codigo_error_nubefact,
        hash_cpe=venta.hash_cpe,
        cadena_qr=venta.cadena_qr,
        enlace_nubefact=venta.enlace_nubefact,
        enlace_pdf=venta.enlace_pdf,
        enlace_xml=venta.enlace_xml,
        enlace_cdr=venta.enlace_cdr,
        observaciones=venta.observaciones,
        detalles=[_detalle_to_out(d, show_costs=show_costs) for d in detalles],
        cuenta_cobrar=_cxc_to_resumen_out(cxc),
    )


async def list_ventas_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    caja_sesion_id: UUID | None = None,
    cliente_id: UUID | None = None,
    usuario_id: UUID | None = None,
    tipo_comprobante: str | None = None,
    condicion_pago: str | None = None,
    estado_venta: str | None = None,
    estado_sunat: str | None = None,
    canal_emision: str | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[VentaListItemOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Venta.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(Venta.sucursal_id == scoped_branch)
    if caja_sesion_id is not None:
        filters.append(Venta.caja_sesion_id == caja_sesion_id)
    if cliente_id is not None:
        filters.append(Venta.cliente_id == cliente_id)
    if usuario_id is not None:
        filters.append(Venta.usuario_id == usuario_id)
    if tipo_comprobante:
        filters.append(Venta.tipo_comprobante == tipo_comprobante.strip().upper())
    if condicion_pago:
        filters.append(Venta.condicion_pago == condicion_pago.strip().upper())
    if estado_venta:
        filters.append(Venta.estado_venta == estado_venta.strip().upper())
    if estado_sunat:
        filters.append(Venta.estado_sunat == estado_sunat.strip().upper())
    if canal_emision:
        filters.append(Venta.canal_emision == canal_emision.strip().upper())

    dt_desde = _normalize_date_bound(desde, end_of_day=False)
    dt_hasta = _normalize_date_bound(hasta, end_of_day=True)
    if dt_desde is not None:
        filters.append(Venta.fecha >= dt_desde)
    if dt_hasta is not None:
        filters.append(Venta.fecha <= dt_hasta)

    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Venta.numero_comprobante.ilike(term),
                Venta.comprobante_externo_sunat.ilike(term),
                Cliente.nombres_razon_social.ilike(term),
                Cliente.numero_documento.ilike(term),
            )
        )

    count_stmt = (
        select(func.count(Venta.id))
        .select_from(Venta)
        .outerjoin(Cliente, Cliente.id == Venta.cliente_id)
        .where(*filters)
    )
    total = int((await db.execute(count_stmt)).scalar_one() or 0)

    items_agg = (
        select(
            DetalleVenta.venta_id.label("venta_id"),
            func.count(DetalleVenta.id).label("cantidad_items"),
        )
        .where(DetalleVenta.empresa_id == user.empresa_id)
        .group_by(DetalleVenta.venta_id)
        .subquery("venta_items_agg")
    )

    stmt = (
        select(
            Venta,
            Sucursal.nombre.label("sucursal_nombre"),
            Usuario.nombres.label("u_nom"),
            Usuario.apellidos.label("u_ape"),
            Cliente.nombres_razon_social.label("cli_nombre"),
            TipoDocumento.codigo.label("cli_td_codigo"),
            Cliente.numero_documento.label("cli_num_doc"),
            MetodoPago.nombre.label("mp_nombre"),
            func.coalesce(items_agg.c.cantidad_items, 0).label("cantidad_items"),
        )
        .join(Sucursal, Sucursal.id == Venta.sucursal_id)
        .join(Usuario, Usuario.id == Venta.usuario_id)
        .outerjoin(Cliente, Cliente.id == Venta.cliente_id)
        .outerjoin(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
        .outerjoin(MetodoPago, MetodoPago.id == Venta.metodo_pago_id)
        .outerjoin(items_agg, items_agg.c.venta_id == Venta.id)
        .where(*filters)
        .order_by(Venta.fecha.desc(), Venta.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()

    items: list[VentaListItemOut] = []
    for (
        v,
        suc_nom,
        u_nom,
        u_ape,
        cli_nom,
        cli_td,
        cli_doc,
        mp_nom,
        cant_items,
    ) in rows:
        items.append(
            VentaListItemOut(
                id=v.id,
                empresa_id=v.empresa_id,
                sucursal_id=v.sucursal_id,
                sucursal_nombre=suc_nom,
                caja_sesion_id=v.caja_sesion_id,
                usuario_id=v.usuario_id,
                usuario_nombre=_format_full_name(u_nom, u_ape),
                cliente_id=v.cliente_id,
                cliente_nombre=cli_nom,
                cliente_tipo_documento=cli_td,
                cliente_numero_documento=cli_doc,
                serie_comprobante_id=v.serie_comprobante_id,
                metodo_pago_id=v.metodo_pago_id,
                metodo_pago_nombre=_resolve_metodo_pago_label(v, mp_nom),
                tipo_comprobante=v.tipo_comprobante,
                serie=v.serie,
                correlativo=v.correlativo,
                numero_comprobante=v.numero_comprobante,
                condicion_pago=v.condicion_pago,
                moneda=(v.moneda or "PEN").strip(),
                tipo_cambio=q4(v.tipo_cambio),
                importe_bruto=q2(v.importe_bruto),
                descuento_total=q2(v.descuento_total),
                subtotal_sin_igv=q2(v.subtotal_sin_igv),
                porcentaje_igv=q2(v.porcentaje_igv),
                igv_total=q2(v.igv_total),
                total=q2(v.total),
                adelanto_pagado=q2(v.adelanto_pagado),
                canal_emision=v.canal_emision,
                comprobante_externo_sunat=v.comprobante_externo_sunat,
                estado_venta=v.estado_venta,
                estado_sunat=v.estado_sunat,
                cantidad_items=int(cant_items or 0),
                fecha=v.fecha,
                fecha_anulacion=v.fecha_anulacion,
                motivo_anulacion=v.motivo_anulacion,
                created_at=v.created_at,
                updated_at=v.updated_at,
            )
        )
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def get_venta_service(
    db: AsyncSession,
    user: AuthContext,
    venta_id: UUID,
) -> VentaDetailOut:
    u_vendedor = aliased(Usuario)
    u_anulador = aliased(Usuario)

    stmt = (
        select(
            Venta,
            Sucursal.nombre.label("suc_nom"),
            u_vendedor.nombres.label("uv_nom"),
            u_vendedor.apellidos.label("uv_ape"),
            u_anulador.nombres.label("ua_nom"),
            u_anulador.apellidos.label("ua_ape"),
            Cliente,
            TipoDocumento.codigo.label("td_codigo"),
            SerieComprobante,
            MetodoPago.nombre.label("mp_nom"),
        )
        .join(Sucursal, Sucursal.id == Venta.sucursal_id)
        .join(u_vendedor, u_vendedor.id == Venta.usuario_id)
        .join(SerieComprobante, SerieComprobante.id == Venta.serie_comprobante_id)
        .outerjoin(u_anulador, u_anulador.id == Venta.anulado_por_id)
        .outerjoin(Cliente, Cliente.id == Venta.cliente_id)
        .outerjoin(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
        .outerjoin(MetodoPago, MetodoPago.id == Venta.metodo_pago_id)
        .where(
            Venta.id == venta_id,
            Venta.empresa_id == user.empresa_id,
        )
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Venta no encontrada.",
        )

    (
        venta,
        suc_nom,
        uv_nom,
        uv_ape,
        ua_nom,
        ua_ape,
        cliente_obj,
        td_cod,
        serie_obj,
        mp_nom,
    ) = row
    resolve_branch_scope(user, venta.sucursal_id)

    detalles = list(
        (
            await db.execute(
                select(DetalleVenta)
                .where(
                    DetalleVenta.venta_id == venta.id,
                    DetalleVenta.empresa_id == user.empresa_id,
                )
                .order_by(DetalleVenta.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    cxc = (
        await db.execute(
            select(CuentaCobrarPagar).where(
                CuentaCobrarPagar.venta_id == venta.id,
                CuentaCobrarPagar.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()

    return _build_venta_detail_out(
        venta,
        detalles=detalles,
        show_costs=can_view_costs(user),
        sucursal_nombre=suc_nom,
        usuario_nombre=_format_full_name(uv_nom, uv_ape),
        anulado_por_nombre=_format_full_name(ua_nom, ua_ape),
        cliente=cliente_obj,
        cliente_tipo_doc=td_cod,
        serie_obj=serie_obj,
        primary_metodo_nombre=mp_nom,
        cxc=cxc,
    )


def _tipo_igv_nubefact_for_afectacion(
    codigo_afectacion: str, default_val: int | None = None
) -> int:
    if codigo_afectacion == "10":
        return 1
    if codigo_afectacion == "20":
        return 8
    if codigo_afectacion == "30":
        return 9
    return int(default_val or 1)


async def create_venta_service(
    db: AsyncSession,
    user: AuthContext,
    payload: VentaCreateRequest,
    request: Request | None = None,
) -> VentaDetailOut:
    # -------------------------------------------------------------------------
    # 1. Guardas RBAC dinámicas por condición de pago y descuentos
    # -------------------------------------------------------------------------
    if payload.condicion_pago == "CONTADO":
        if not user.has_permission("ventas_pos", "VENDER_CONTADO"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso insuficiente: se requiere 'ventas_pos.VENDER_CONTADO'.",
            )
    else:
        if not user.has_permission("ventas_pos", "VENDER_CREDITO"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso insuficiente: se requiere 'ventas_pos.VENDER_CREDITO'.",
            )

    req_header_disc = q2(
        payload.descuento_total
        if payload.descuento_total is not None
        else payload.descuento_global
    )
    has_any_discount = req_header_disc > ZERO_MONEY or any(
        q2(it.descuento_linea) > ZERO_MONEY for it in payload.items
    )
    if has_any_discount and not user.has_permission("ventas_pos", "APLICAR_DESCUENTO"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso insuficiente: se requiere 'ventas_pos.APLICAR_DESCUENTO' para aplicar descuentos.",
        )

    target_sucursal_id = (
        resolve_branch_scope(user, payload.sucursal_id) or user.sucursal_id
    )
    if target_sucursal_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debe indicar 'sucursal_id' para emitir la venta.",
        )

    # -------------------------------------------------------------------------
    # 2. Configuración tributaria de Empresa (RN-02, RN-06) y Serie FOR UPDATE
    # -------------------------------------------------------------------------
    empresa = (
        await db.execute(select(Empresa).where(Empresa.id == user.empresa_id))
    ).scalar_one_or_none()
    if empresa is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Configuración de empresa no encontrada.",
        )

    porcentaje_igv = q2(empresa.porcentaje_igv or Decimal("18.00"))
    igv_divisor = Decimal("1") + (porcentaje_igv / Decimal("100"))
    modo_facturacion = (
        empresa.modo_facturacion or "INTERNO_PRE_FORMALIZACION"
    ).strip().upper()

    serie_obj = (
        await db.execute(
            select(SerieComprobante)
            .where(
                SerieComprobante.id == payload.serie_comprobante_id,
                SerieComprobante.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if serie_obj is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La serie de comprobante indicada no existe.",
        )
    if not serie_obj.activa:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La serie '{serie_obj.serie}' se encuentra inactiva.",
        )
    if serie_obj.sucursal_id != target_sucursal_id:
        resolve_branch_scope(user, serie_obj.sucursal_id)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="La serie de comprobante seleccionada no pertenece a la sucursal de emisión.",
        )

    tipo_comprobante = (payload.tipo_comprobante or serie_obj.tipo_comprobante).upper()
    if tipo_comprobante not in {"NOTA_VENTA", "BOLETA", "FACTURA"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="En el POS solo se permite emitir NOTA_VENTA, BOLETA o FACTURA.",
        )
    if serie_obj.tipo_comprobante != tipo_comprobante:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"La serie '{serie_obj.serie}' está configurada para '{serie_obj.tipo_comprobante}', "
                f"no para '{tipo_comprobante}'."
            ),
        )

    # Reglas de canal_emision y estado_sunat según modo_facturacion (RN-06)
    comprobante_externo_sunat: str | None = None
    if modo_facturacion == "INTERNO_PRE_FORMALIZACION":
        if tipo_comprobante != "NOTA_VENTA":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "En modo INTERNO_PRE_FORMALIZACION solo está permitido emitir NOTA_VENTA (RN-06)."
                ),
            )
        canal_emision = "INTERNO_NV"
        estado_sunat = "NO_APLICA"
    elif modo_facturacion == "HIBRIDO_MANUAL_SOL":
        if tipo_comprobante == "NOTA_VENTA":
            canal_emision = "INTERNO_NV"
            estado_sunat = "NO_APLICA"
        else:
            canal_emision = "PORTAL_SOL_MANUAL"
            if payload.comprobante_externo_sunat:
                try:
                    comprobante_externo_sunat = validate_comprobante_sol_format(
                        payload.comprobante_externo_sunat, tipo_comprobante
                    )
                except ValueError as exc:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=str(exc),
                    ) from exc
                estado_sunat = "EMITIDO_MANUAL_SOL"
            else:
                estado_sunat = "PENDIENTE_SOL"
    elif modo_facturacion in {"NUBEFACT_DEMO", "NUBEFACT_PRODUCCION"}:
        if tipo_comprobante == "NOTA_VENTA":
            canal_emision = "INTERNO_NV"
            estado_sunat = "NO_APLICA"
        else:
            canal_emision = "NUBEFACT_API"
            estado_sunat = "PENDIENTE"
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Modo de facturación '{modo_facturacion}' desconocido.",
        )

    # -------------------------------------------------------------------------
    # 3. Carga de Cliente (si aplica)
    # -------------------------------------------------------------------------
    cliente: Cliente | None = None
    cliente_doc_codigo: str | None = None
    if payload.cliente_id is not None:
        cli_row = (
            await db.execute(
                select(Cliente, TipoDocumento.codigo)
                .join(TipoDocumento, TipoDocumento.id == Cliente.tipo_documento_id)
                .where(
                    Cliente.id == payload.cliente_id,
                    Cliente.empresa_id == user.empresa_id,
                )
            )
        ).first()
        if cli_row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El cliente indicado no existe.",
            )
        cliente, raw_td_code = cli_row
        cliente_doc_codigo = (raw_td_code or "").strip().upper()
        if not cliente.activo:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"El cliente '{cliente.nombres_razon_social}' se encuentra inactivo.",
            )
        if cliente.sucursal_id is not None:
            resolve_branch_scope(user, cliente.sucursal_id)

    # -------------------------------------------------------------------------
    # 4. Carga batch de Catálogo y Almacenes (cero N+1)
    # -------------------------------------------------------------------------
    prod_ids = list(
        {
            it.producto_id
            for it in payload.items
            if it.tipo_item == "PRODUCTO" and it.producto_id is not None
        }
    )
    var_ids = list(
        {
            it.variante_id
            for it in payload.items
            if it.tipo_item == "PRODUCTO" and it.variante_id is not None
        }
    )
    alm_ids = list(
        {
            it.almacen_id
            for it in payload.items
            if it.tipo_item == "PRODUCTO" and it.almacen_id is not None
        }
    )
    lote_ids = list(
        {
            it.lote_id
            for it in payload.items
            if it.tipo_item == "PRODUCTO" and it.lote_id is not None
        }
    )
    serv_ids = list(
        {
            it.servicio_id
            for it in payload.items
            if it.tipo_item == "SERVICIO" and it.servicio_id is not None
        }
    )
    promo_ids = list(
        {it.promocion_id for it in payload.items if it.promocion_id is not None}
    )

    prod_map: dict[UUID, tuple[Producto, str, bool]] = {}
    if prod_ids:
        prod_rows = (
            await db.execute(
                select(
                    Producto,
                    UnidadMedida.codigo_sunat,
                    UnidadMedida.permite_decimales,
                )
                .join(UnidadMedida, UnidadMedida.id == Producto.unidad_medida_id)
                .where(
                    Producto.empresa_id == user.empresa_id,
                    Producto.id.in_(prod_ids),
                )
            )
        ).all()
        prod_map = {
            p.id: (p, (um_sunat or "NIU").strip().upper(), bool(um_dec))
            for p, um_sunat, um_dec in prod_rows
        }

    var_map: dict[UUID, ProductoVariante] = {}
    if var_ids:
        var_rows = (
            await db.execute(
                select(ProductoVariante).where(
                    ProductoVariante.empresa_id == user.empresa_id,
                    ProductoVariante.id.in_(var_ids),
                )
            )
        ).scalars().all()
        var_map = {v.id: v for v in var_rows}

    alm_map: dict[UUID, Almacen] = {}
    if alm_ids:
        alm_rows = (
            await db.execute(
                select(Almacen).where(
                    Almacen.empresa_id == user.empresa_id,
                    Almacen.id.in_(alm_ids),
                )
            )
        ).scalars().all()
        alm_map = {a.id: a for a in alm_rows}

    lote_map: dict[UUID, Lote] = {}
    if lote_ids:
        lote_rows = (
            await db.execute(
                select(Lote).where(
                    Lote.empresa_id == user.empresa_id,
                    Lote.id.in_(lote_ids),
                )
            )
        ).scalars().all()
        lote_map = {lt.id: lt for lt in lote_rows}

    serv_map: dict[UUID, Servicio] = {}
    if serv_ids:
        serv_rows = (
            await db.execute(
                select(Servicio).where(
                    Servicio.empresa_id == user.empresa_id,
                    Servicio.id.in_(serv_ids),
                )
            )
        ).scalars().all()
        serv_map = {s.id: s for s in serv_rows}

    if promo_ids:
        today = date.today()
        promo_rows = (
            await db.execute(
                select(Promocion).where(
                    Promocion.empresa_id == user.empresa_id,
                    Promocion.id.in_(promo_ids),
                )
            )
        ).scalars().all()
        promo_map = {pr.id: pr for pr in promo_rows}
        for pid in promo_ids:
            pr = promo_map.get(pid)
            if pr is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Una de las promociones indicadas no existe.",
                )
            if (
                not pr.activa
                or pr.vigencia_desde > today
                or (pr.vigencia_hasta is not None and pr.vigencia_hasta < today)
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"La promoción '{pr.nombre}' no se encuentra vigente.",
                )

    # -------------------------------------------------------------------------
    # 5. Incremento correlativo atómico y pre-asignación de venta_id
    # -------------------------------------------------------------------------
    now = datetime.now(timezone.utc)
    nuevo_correlativo = int(serie_obj.correlativo_actual) + 1
    serie_obj.correlativo_actual = nuevo_correlativo
    serie_obj.updated_at = now
    numero_comprobante = f"{serie_obj.serie}-{nuevo_correlativo:08d}"
    venta_id = uuid4()

    # -------------------------------------------------------------------------
    # 6. Pre-bloqueo determinista FOR UPDATE de posiciones de inventario (evita deadlocks)
    # -------------------------------------------------------------------------
    unique_inv_keys = sorted(
        {
            (it.almacen_id, it.lote_id, it.producto_id, it.variante_id)
            for it in payload.items
            if it.tipo_item == "PRODUCTO"
            and it.almacen_id is not None
            and it.producto_id is not None
        },
        key=lambda k: (str(k[0]), str(k[1] or ""), str(k[2]), str(k[3] or "")),
    )

    locked_inv_cache: dict[
        tuple[UUID, UUID | None, UUID, UUID | None], Inventario | None
    ] = {}
    for alm_id, lt_id, prd_id, var_id in unique_inv_keys:
        alm_obj = alm_map.get(alm_id)
        if alm_obj is None or not alm_obj.activo:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El almacén indicado en una línea de producto no existe o está inactivo.",
            )
        if alm_obj.sucursal_id != target_sucursal_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"El almacén '{alm_obj.nombre}' no pertenece a la sucursal de la venta.",
            )
        if lt_id is not None:
            lt_obj = lote_map.get(lt_id)
            if lt_obj is None or lt_obj.almacen_id != alm_obj.id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="El lote indicado no pertenece al almacén seleccionado.",
                )
            if lt_obj.estado != "ACTIVO":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El lote '{lt_obj.nombre}' no se encuentra ACTIVO.",
                )

        inv_pos = (
            await db.execute(
                select(Inventario)
                .where(
                    *_inventory_position_filters(
                        user.empresa_id, alm_id, lt_id, prd_id, var_id
                    )
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        locked_inv_cache[(alm_id, lt_id, prd_id, var_id)] = inv_pos

    # -------------------------------------------------------------------------
    # 7. Procesamiento de líneas: IGV 18% (RN-02), Inventario + Kardex (RN-03)
    # -------------------------------------------------------------------------
    detalles_to_add: list[DetalleVenta] = []
    kardex_to_add: list[KardexMovimiento] = []

    sum_bruto = ZERO_MONEY
    sum_desc_lineas = ZERO_MONEY
    sum_gravado_neto = ZERO_MONEY
    sum_no_gravado_neto = ZERO_MONEY

    for it in payload.items:
        cantidad = q3(it.cantidad)

        if it.tipo_item == "PRODUCTO":
            assert it.producto_id is not None and it.almacen_id is not None
            prod_entry = prod_map.get(it.producto_id)
            if prod_entry is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Producto '{it.producto_id}' no encontrado.",
                )
            prod, um_sunat_cat, um_dec_cat = prod_entry
            if not prod.activo:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El producto '{prod.nombre}' se encuentra inactivo.",
                )

            allows_decimals = bool(prod.permite_decimales and um_dec_cat)
            if not allows_decimals and not is_whole_quantity(cantidad):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El producto '{prod.nombre}' no permite cantidades fraccionarias.",
                )

            variante: ProductoVariante | None = None
            if prod.tipo_producto == "VARIANTES" and it.variante_id is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El producto '{prod.nombre}' maneja variantes; debe especificar 'variante_id'.",
                )
            if it.variante_id is not None:
                variante = var_map.get(it.variante_id)
                if variante is None or variante.producto_id != prod.id:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=f"La variante indicada no pertenece al producto '{prod.nombre}'.",
                    )
                if not variante.activo:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"La variante '{variante.sku}' se encuentra inactiva.",
                    )

            unidad_medida_sunat = it.unidad_medida_sunat or um_sunat_cat
            if unidad_medida_sunat == "ZZ":
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Un PRODUCTO no puede tener unidad de medida 'ZZ' (RN-03).",
                )

            codigo_item = variante.sku if variante else prod.sku
            default_desc = (
                f"{prod.nombre} ({variante.nombre_variante or variante.sku})"
                if variante
                else prod.nombre
            )
            descripcion = (it.descripcion or default_desc)[:250]
            codigo_afectacion = (
                it.codigo_afectacion_igv or prod.codigo_afectacion_igv or "10"
            ).strip()
            tipo_igv_nf = _tipo_igv_nubefact_for_afectacion(
                codigo_afectacion, prod.tipo_igv_nubefact
            )
            default_price = (
                variante.precio_venta if variante is not None else prod.precio_venta
            )
            precio_unit_con_igv = q4(
                it.resolved_precio_unitario
                if it.resolved_precio_unitario is not None
                else default_price
            )

            # Descuento de inventario y movimiento VENTA_SALIDA en Kardex
            inv_key = (it.almacen_id, it.lote_id, prod.id, it.variante_id)
            inv = locked_inv_cache.get(inv_key)
            alm_obj = alm_map[it.almacen_id]
            if inv is None or Decimal(str(inv.stock_actual)) < cantidad:
                disp = q3(inv.stock_actual) if inv is not None else ZERO_QTY
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Stock insuficiente para '{descripcion}' en almacén '{alm_obj.nombre}': "
                        f"disponible {disp}, solicitado {cantidad}."
                    ),
                )

            cpp_vigente = q4(inv.costo_promedio)
            nuevo_stock = q3(Decimal(str(inv.stock_actual)) - cantidad)
            inv.stock_actual = nuevo_stock
            inv.updated_at = now
            costo_snapshot = cpp_vigente

            kardex_to_add.append(
                KardexMovimiento(
                    id=uuid4(),
                    empresa_id=user.empresa_id,
                    sucursal_id=target_sucursal_id,
                    almacen_id=alm_obj.id,
                    lote_id=it.lote_id,
                    producto_id=prod.id,
                    variante_id=it.variante_id,
                    traspaso_id=None,
                    venta_id=venta_id,
                    usuario_id=user.usuario_id,
                    tipo_movimiento="VENTA_SALIDA",
                    cantidad=q3(-cantidad),
                    saldo_fisico=nuevo_stock,
                    costo_unitario=cpp_vigente,
                    costo_total=q2(cantidad * cpp_vigente),
                    costo_promedio_ponderado=cpp_vigente,
                    saldo_valorizado=q2(nuevo_stock * cpp_vigente),
                    documento_referencia=numero_comprobante,
                    motivo=f"Venta POS {numero_comprobante}",
                    fecha=now,
                    created_at=now,
                )
            )
            det_almacen_id: UUID | None = alm_obj.id
            det_lote_id: UUID | None = it.lote_id
            det_prod_id: UUID | None = prod.id
            det_var_id: UUID | None = it.variante_id
            det_serv_id: UUID | None = None

        else:
            # RN-03: SERVICIO (ZZ) jamás toca inventario ni escribe en kardex_movimiento
            assert it.servicio_id is not None
            serv = serv_map.get(it.servicio_id)
            if serv is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Servicio '{it.servicio_id}' no encontrado.",
                )
            if not serv.activo:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El servicio '{serv.nombre}' se encuentra inactivo.",
                )
            if not is_whole_quantity(cantidad):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El servicio '{serv.nombre}' (unidad ZZ) no admite cantidades decimales.",
                )

            unidad_medida_sunat = "ZZ"
            codigo_item = serv.codigo
            descripcion = (it.descripcion or serv.nombre)[:250]
            codigo_afectacion = (
                it.codigo_afectacion_igv or serv.codigo_afectacion_igv or "10"
            ).strip()
            tipo_igv_nf = _tipo_igv_nubefact_for_afectacion(
                codigo_afectacion, serv.tipo_igv_nubefact
            )
            precio_unit_con_igv = q4(
                it.resolved_precio_unitario
                if it.resolved_precio_unitario is not None
                else serv.precio_venta
            )
            costo_snapshot = q4(serv.costo_referencial or ZERO_COST)
            det_almacen_id = None
            det_lote_id = None
            det_prod_id = None
            det_var_id = None
            det_serv_id = serv.id

        if codigo_afectacion == "10" and porcentaje_igv > ZERO_MONEY:
            valor_unit_sin_igv = q4(precio_unit_con_igv / igv_divisor)
        else:
            valor_unit_sin_igv = q4(precio_unit_con_igv)

        bruto_linea = q2(cantidad * precio_unit_con_igv)
        descuento_linea = q2(it.descuento_linea)
        if descuento_linea > bruto_linea:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"El descuento_linea (S/ {descuento_linea}) supera el importe bruto de '{descripcion}' (S/ {bruto_linea}).",
            )

        total_linea = q2(bruto_linea - descuento_linea)
        if codigo_afectacion == "10" and porcentaje_igv > ZERO_MONEY:
            subtotal_linea = q2(total_linea / igv_divisor)
            igv_linea = q2(total_linea - subtotal_linea)
            sum_gravado_neto = q2(sum_gravado_neto + total_linea)
        else:
            subtotal_linea = total_linea
            igv_linea = ZERO_MONEY
            sum_no_gravado_neto = q2(sum_no_gravado_neto + total_linea)

        sum_bruto = q2(sum_bruto + bruto_linea)
        sum_desc_lineas = q2(sum_desc_lineas + descuento_linea)

        detalles_to_add.append(
            DetalleVenta(
                id=uuid4(),
                empresa_id=user.empresa_id,
                venta_id=venta_id,
                tipo_item=it.tipo_item,
                producto_id=det_prod_id,
                variante_id=det_var_id,
                servicio_id=det_serv_id,
                almacen_id=det_almacen_id,
                lote_id=det_lote_id,
                promocion_id=it.promocion_id,
                unidad_medida_sunat=unidad_medida_sunat,
                codigo_item=codigo_item,
                descripcion=descripcion,
                codigo_afectacion_igv=codigo_afectacion,
                tipo_igv_nubefact=tipo_igv_nf,
                cantidad=cantidad,
                valor_unitario_sin_igv=valor_unit_sin_igv,
                precio_unitario_con_igv=precio_unit_con_igv,
                descuento_linea=descuento_linea,
                subtotal_sin_igv=subtotal_linea,
                igv_linea=igv_linea,
                total_linea=total_linea,
                costo_unitario_snapshot=costo_snapshot,
                created_at=now,
            )
        )

    # Cálculo de descuento global adicional y cuadre exacto IGV 18% (RN-02)
    if payload.descuento_total is not None:
        if q2(payload.descuento_total) < sum_desc_lineas:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="descuento_total no puede ser menor a la suma de descuentos de las líneas.",
            )
        extra_global_disc = q2(q2(payload.descuento_total) - sum_desc_lineas)
    else:
        extra_global_disc = q2(payload.descuento_global)

    descuento_total = q2(sum_desc_lineas + extra_global_disc)
    if descuento_total > sum_bruto:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El descuento total no puede superar el importe bruto de la venta.",
        )

    total_venta = q2(sum_bruto - descuento_total)
    neto_lineas = q2(sum_gravado_neto + sum_no_gravado_neto)
    if extra_global_disc > ZERO_MONEY and neto_lineas > ZERO_MONEY:
        disc_gravado = q2(extra_global_disc * (sum_gravado_neto / neto_lineas))
        disc_no_gravado = q2(extra_global_disc - disc_gravado)
        gravado_final = max(ZERO_MONEY, q2(sum_gravado_neto - disc_gravado))
        no_gravado_final = max(ZERO_MONEY, q2(sum_no_gravado_neto - disc_no_gravado))
    else:
        gravado_final = sum_gravado_neto
        no_gravado_final = sum_no_gravado_neto

    if porcentaje_igv > ZERO_MONEY and gravado_final > ZERO_MONEY:
        gravado_subtotal = q2(gravado_final / igv_divisor)
        igv_total = q2(gravado_final - gravado_subtotal)
    else:
        gravado_subtotal = gravado_final
        igv_total = ZERO_MONEY

    subtotal_sin_igv = q2(total_venta - igv_total)

    # -------------------------------------------------------------------------
    # 8. Validaciones Tributarias SUNAT de Comprobante y Cliente (RN-05)
    # -------------------------------------------------------------------------
    if tipo_comprobante == "FACTURA":
        if (
            cliente is None
            or cliente_doc_codigo != "RUC"
            or not re.fullmatch(r"\d{11}", (cliente.numero_documento or "").strip())
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Toda FACTURA exige un cliente con RUC válido de 11 dígitos (RN-05).",
            )

    if tipo_comprobante == "BOLETA" and total_venta >= Decimal("700.00"):
        if (
            cliente is None
            or cliente_doc_codigo in {"VARIOS", "SIN_DOC", "0", ""}
            or (cliente.numero_documento or "").strip() in {"", "-"}
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Toda BOLETA por importe igual o mayor a S/ 700.00 exige cliente "
                    "identificado con DNI, CE, RUC o Pasaporte (no VARIOS, RN-05)."
                ),
            )

    if payload.condicion_pago == "CREDITO":
        if (
            cliente is None
            or cliente_doc_codigo in {"VARIOS", "SIN_DOC", "0", ""}
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Toda venta al CREDITO exige un cliente identificado (no VARIOS).",
            )

    # -------------------------------------------------------------------------
    # 9. Procesamiento de Pagos y Enrutamiento de Liquidez (RN-07)
    # -------------------------------------------------------------------------
    sum_pagos = q2(sum((q2(p.monto) for p in payload.pagos), ZERO_MONEY))
    if payload.condicion_pago == "CONTADO":
        if not payload.pagos or sum_pagos != total_venta:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"En ventas al CONTADO la suma de pagos (S/ {sum_pagos}) debe coincidir "
                    f"exactamente con el total del comprobante (S/ {total_venta})."
                ),
            )
        adelanto_pagado = total_venta
    else:
        if payload.adelanto_pagado is not None and payload.pagos:
            if q2(payload.adelanto_pagado) != sum_pagos:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="adelanto_pagado debe coincidir con la suma de los pagos iniciales enviados.",
                )
        if (
            payload.adelanto_pagado is not None
            and payload.adelanto_pagado > ZERO_MONEY
            and not payload.pagos
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Si indica un adelanto_pagado > 0 debe detallar el método de cobro en 'pagos'.",
            )
        adelanto_pagado = sum_pagos
        if adelanto_pagado >= total_venta:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "En ventas al CREDITO el adelanto_pagado debe ser menor al total "
                    "(para cobro completo utilice condicion_pago='CONTADO')."
                ),
            )

    _, header_terminal_id, _ = _extract_client_metadata(request)
    effective_terminal = payload.terminal_id or header_terminal_id

    locked_caja_sesion: CajaSesion | None = None
    locked_cuentas: dict[UUID, CuentaFinanciera] = {}
    tesoreria_to_add: list[MovimientoTesoreria] = []
    pagos_detalle_list: list[dict[str, Any]] = []
    primary_metodo_id: UUID | None = None
    primary_metodo_nombre: str | None = None
    referencias_collected: list[str] = []

    if payload.pagos:
        metodo_ids = list({p.metodo_pago_id for p in payload.pagos})
        metodos_rows = (
            await db.execute(
                select(MetodoPago).where(
                    MetodoPago.empresa_id == user.empresa_id,
                    MetodoPago.id.in_(metodo_ids),
                )
            )
        ).scalars().all()
        metodo_map = {m.id: m for m in metodos_rows}

        for idx, p in enumerate(payload.pagos):
            metodo = metodo_map.get(p.metodo_pago_id)
            if metodo is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Método de pago '{p.metodo_pago_id}' no encontrado.",
                )
            if not metodo.activo or not metodo.disponible_en_pos:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El método de pago '{metodo.nombre}' no está habilitado para POS.",
                )
            if metodo.requiere_referencia and not p.referencia:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"El método de pago '{metodo.nombre}' exige número de operación/referencia.",
                )

            if idx == 0:
                primary_metodo_id = metodo.id
                primary_metodo_nombre = metodo.nombre
            if p.referencia:
                referencias_collected.append(p.referencia)

            monto_pago = q2(p.monto)

            if metodo.es_efectivo:
                # RN-07: Efectivo ingresa exclusivamente a caja_sesion y JAMÁS a movimientos_tesoreria
                if locked_caja_sesion is None:
                    if payload.caja_sesion_id is not None:
                        caja_stmt = (
                            select(CajaSesion)
                            .where(
                                CajaSesion.id == payload.caja_sesion_id,
                                CajaSesion.empresa_id == user.empresa_id,
                            )
                            .with_for_update()
                        )
                    else:
                        caja_stmt = (
                            select(CajaSesion)
                            .where(
                                CajaSesion.empresa_id == user.empresa_id,
                                CajaSesion.sucursal_id == target_sucursal_id,
                                CajaSesion.usuario_id == user.usuario_id,
                                CajaSesion.estado == "ABIERTA",
                            )
                            .with_for_update()
                        )
                    locked_caja_sesion = (await db.execute(caja_stmt)).scalar_one_or_none()
                    if locked_caja_sesion is None or locked_caja_sesion.estado != "ABIERTA":
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail=(
                                "Se requiere una sesión de caja ABIERTA del operador en la sucursal "
                                "para procesar cobros en efectivo."
                            ),
                        )
                    if locked_caja_sesion.sucursal_id != target_sucursal_id:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="La sesión de caja no pertenece a la sucursal de emisión.",
                        )
                    if locked_caja_sesion.usuario_id != user.usuario_id:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail="No puede imputar cobros en efectivo a la sesión de caja de otro operador.",
                        )
                    if (
                        effective_terminal
                        and locked_caja_sesion.terminal_id != effective_terminal
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail=(
                                f"Terminal no coincide con la sesión de caja activa "
                                f"('{locked_caja_sesion.terminal_id}' vs '{effective_terminal}')."
                            ),
                        )

                locked_caja_sesion.total_ventas_efectivo = q2(
                    Decimal(str(locked_caja_sesion.total_ventas_efectivo)) + monto_pago
                )
                locked_caja_sesion.monto_esperado = q2(
                    Decimal(str(locked_caja_sesion.monto_esperado)) + monto_pago
                )
                locked_caja_sesion.updated_at = now

                pagos_detalle_list.append(
                    {
                        "metodo_pago_id": str(metodo.id),
                        "metodo_codigo": metodo.codigo,
                        "metodo_nombre": metodo.nombre,
                        "es_efectivo": True,
                        "monto": float(monto_pago),
                        "caja_sesion_id": str(locked_caja_sesion.id),
                        "cuenta_financiera_id": None,
                        "referencia": p.referencia,
                    }
                )
            else:
                # RN-07: Métodos digitales/bancarios se enrutan a cuentas_financieras y movimientos_tesoreria
                resolved_cuenta_id: UUID | None = None
                if p.cuenta_financiera_id is not None:
                    resolved_cuenta_id = p.cuenta_financiera_id
                elif metodo.modo_enrutamiento == "CUENTA_CORPORATIVA":
                    resolved_cuenta_id = metodo.cuenta_corporativa_id
                elif metodo.modo_enrutamiento == "CUENTA_POR_SUCURSAL":
                    mapeo = metodo.mapeo_sucursales_json or {}
                    mapped_val = mapeo.get(str(target_sucursal_id))
                    if mapped_val:
                        try:
                            resolved_cuenta_id = UUID(str(mapped_val))
                        except ValueError:
                            resolved_cuenta_id = None
                    if resolved_cuenta_id is None:
                        resolved_cuenta_id = metodo.cuenta_corporativa_id

                if resolved_cuenta_id is None:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=(
                            f"El método de pago '{metodo.nombre}' no posee una cuenta financiera "
                            f"destino configurada para esta sucursal."
                        ),
                    )

                cuenta = locked_cuentas.get(resolved_cuenta_id)
                if cuenta is None:
                    cuenta = (
                        await db.execute(
                            select(CuentaFinanciera)
                            .where(
                                CuentaFinanciera.id == resolved_cuenta_id,
                                CuentaFinanciera.empresa_id == user.empresa_id,
                            )
                            .with_for_update()
                        )
                    ).scalar_one_or_none()
                    if cuenta is None:
                        raise HTTPException(
                            status_code=status.HTTP_404_NOT_FOUND,
                            detail=f"La cuenta financiera destino para '{metodo.nombre}' no existe.",
                        )
                    if not cuenta.activa:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail=f"La cuenta financiera '{cuenta.nombre}' se encuentra inactiva.",
                        )
                    if (
                        not cuenta.es_corporativa
                        and cuenta.sucursal_id != target_sucursal_id
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail=(
                                f"La cuenta financiera '{cuenta.nombre}' pertenece a otra sucursal."
                            ),
                        )
                    if (cuenta.moneda or "PEN").strip().upper() != payload.moneda:
                        raise HTTPException(
                            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                            detail=(
                                f"La moneda de la cuenta '{cuenta.nombre}' ({cuenta.moneda}) "
                                f"no coincide con la moneda de la venta ({payload.moneda})."
                            ),
                        )
                    locked_cuentas[cuenta.id] = cuenta

                saldo_ant = q2(cuenta.saldo_actual)
                saldo_post = q2(saldo_ant + monto_pago)
                cuenta.saldo_actual = saldo_post
                cuenta.updated_at = now

                tesoreria_to_add.append(
                    MovimientoTesoreria(
                        id=uuid4(),
                        empresa_id=user.empresa_id,
                        sucursal_id=target_sucursal_id,
                        cuenta_id=cuenta.id,
                        metodo_pago_id=metodo.id,
                        caja_sesion_id=(
                            locked_caja_sesion.id
                            if locked_caja_sesion is not None
                            else payload.caja_sesion_id
                        ),
                        venta_id=venta_id,
                        usuario_id=user.usuario_id,
                        tipo="INGRESO",
                        origen_modulo="VENTA",
                        moneda=payload.moneda,
                        monto=monto_pago,
                        saldo_anterior=saldo_ant,
                        saldo_posterior=saldo_post,
                        referencia_documento=p.referencia or numero_comprobante,
                        concepto=f"Cobro venta {numero_comprobante} ({metodo.nombre})"[:240],
                        estado_conciliacion="POR_CONCILIAR",
                        fecha=now,
                        created_at=now,
                    )
                )
                pagos_detalle_list.append(
                    {
                        "metodo_pago_id": str(metodo.id),
                        "metodo_codigo": metodo.codigo,
                        "metodo_nombre": metodo.nombre,
                        "es_efectivo": False,
                        "monto": float(monto_pago),
                        "caja_sesion_id": None,
                        "cuenta_financiera_id": str(cuenta.id),
                        "referencia": p.referencia,
                    }
                )

    # -------------------------------------------------------------------------
    # 10. Crédito: Cuenta por Cobrar (POR_COBRAR) + Evento Calendario (RECORDATORIO_CXC)
    # -------------------------------------------------------------------------
    saldo_pendiente = q2(total_venta - adelanto_pagado)
    cuotas_serialized: list[dict[str, Any]] = []
    cxc_obj: CuentaCobrarPagar | None = None
    cal_evento: CalendarioEvento | None = None

    if payload.condicion_pago == "CREDITO" and saldo_pendiente > ZERO_MONEY:
        assert cliente is not None
        cuotas_input = payload.resolved_cuotas
        if not cuotas_input:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Toda venta al CREDITO debe incluir el cronograma de cuotas.",
            )

        fecha_emision_date = now.date()
        for c in cuotas_input:
            if c.fecha_de_pago < fecha_emision_date:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="La fecha_de_pago de cada cuota no puede ser anterior a la fecha de emisión.",
                )

        suma_cuotas = q2(sum((q2(c.importe) for c in cuotas_input), ZERO_MONEY))
        if suma_cuotas != saldo_pendiente:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"La suma de las cuotas (S/ {suma_cuotas}) debe ser exactamente igual "
                    f"al saldo pendiente al crédito (S/ {saldo_pendiente})."
                ),
            )

        sorted_cuotas = sorted(
            cuotas_input, key=lambda item: (item.fecha_de_pago, item.cuota)
        )
        cuotas_serialized = [
            {
                "cuota": idx,
                "fecha_de_pago": c.fecha_de_pago.isoformat(),
                "importe": float(q2(c.importe)),
                "pagado": 0.0,
                "estado": "PENDIENTE",
            }
            for idx, c in enumerate(sorted_cuotas, start=1)
        ]

        proximo_vencimiento = sorted_cuotas[0].fecha_de_pago
        ultimo_vencimiento = sorted_cuotas[-1].fecha_de_pago

        cxc_obj = CuentaCobrarPagar(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=target_sucursal_id,
            venta_id=venta_id,
            cliente_id=cliente.id,
            usuario_id=user.usuario_id,
            tipo="POR_COBRAR",
            tercero_nombre=cliente.nombres_razon_social,
            tercero_documento=cliente.numero_documento,
            comprobante_referencia=numero_comprobante,
            concepto=f"Crédito por venta {numero_comprobante}"[:240],
            tiene_credito_fiscal_igv=tipo_comprobante == "FACTURA",
            moneda=payload.moneda,
            monto_total=total_venta,
            subtotal_sin_igv=subtotal_sin_igv,
            igv_monto=igv_total,
            monto_pagado=adelanto_pagado,
            saldo_pendiente=saldo_pendiente,
            cuotas_json=cuotas_serialized,
            estado="PARCIAL" if adelanto_pagado > ZERO_MONEY else "PENDIENTE",
            fecha_emision=fecha_emision_date,
            fecha_vencimiento=ultimo_vencimiento,
            observaciones=payload.observaciones,
            created_at=now,
            updated_at=now,
        )

        cal_evento = CalendarioEvento(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=target_sucursal_id,
            creado_por_id=user.usuario_id,
            responsable_id=user.usuario_id,
            cuenta_cobrar_pagar_id=cxc_obj.id,
            alcance="SUCURSAL",
            tipo="RECORDATORIO_CXC",
            titulo=f"Cobranza CxC {numero_comprobante} - {cliente.nombres_razon_social}"[:180],
            descripcion=(
                f"Vencimiento cuota 1/{len(cuotas_serialized)} de {numero_comprobante} "
                f"por {payload.moneda} {q2(sorted_cuotas[0].importe)} "
                f"(Saldo total pendiente: {payload.moneda} {saldo_pendiente})."
            ),
            color="amber",
            vinculo_operativo=numero_comprobante,
            es_automatico=True,
            todo_el_dia=True,
            completado=False,
            fecha_inicio=datetime.combine(
                proximo_vencimiento, time(9, 0), tzinfo=timezone.utc
            ),
            fecha_fin=datetime.combine(
                proximo_vencimiento, time(18, 0), tzinfo=timezone.utc
            ),
            created_at=now,
            updated_at=now,
        )

    # Si viene de una oportunidad CRM, marcarla como GANADO en la misma transacción
    if payload.oportunidad_origen_id is not None:
        oportunidad = (
            await db.execute(
                select(CrmOportunidad)
                .where(
                    CrmOportunidad.id == payload.oportunidad_origen_id,
                    CrmOportunidad.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if oportunidad is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La oportunidad CRM de origen no existe.",
            )
        resolve_branch_scope(user, oportunidad.sucursal_id)
        oportunidad.etapa = "GANADO"
        oportunidad.venta_convertida_id = venta_id
        oportunidad.updated_at = now

    # -------------------------------------------------------------------------
    # 11. Persistencia respetando orden topológico de FKs + Auditoría + Único COMMIT
    # -------------------------------------------------------------------------
    resolved_caja_id = (
        locked_caja_sesion.id
        if locked_caja_sesion is not None
        else payload.caja_sesion_id
    )
    referencia_header = (
        ", ".join(referencias_collected)[:100] if referencias_collected else None
    )

    venta = Venta(
        id=venta_id,
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        caja_sesion_id=resolved_caja_id,
        usuario_id=user.usuario_id,
        cliente_id=cliente.id if cliente is not None else None,
        serie_comprobante_id=serie_obj.id,
        metodo_pago_id=primary_metodo_id,
        oportunidad_origen_id=payload.oportunidad_origen_id,
        tipo_comprobante=tipo_comprobante,
        serie=serie_obj.serie,
        correlativo=nuevo_correlativo,
        numero_comprobante=numero_comprobante,
        condicion_pago=payload.condicion_pago,
        moneda=payload.moneda,
        tipo_cambio=q4(payload.tipo_cambio),
        importe_bruto=sum_bruto,
        descuento_total=descuento_total,
        subtotal_sin_igv=subtotal_sin_igv,
        porcentaje_igv=porcentaje_igv,
        igv_total=igv_total,
        total=total_venta,
        adelanto_pagado=adelanto_pagado,
        referencia_pago=referencia_header,
        pagos_detalle_json=pagos_detalle_list,
        venta_al_credito_json=cuotas_serialized,
        canal_emision=canal_emision,
        comprobante_externo_sunat=comprobante_externo_sunat,
        estado_venta="EMITIDA",
        estado_sunat=estado_sunat,
        observaciones=payload.observaciones,
        fecha=now,
        created_at=now,
        updated_at=now,
    )

    db.add(venta)
    await db.flush()

    for det in detalles_to_add:
        db.add(det)
    for km in kardex_to_add:
        db.add(km)
    for mt in tesoreria_to_add:
        if mt.caja_sesion_id is None and resolved_caja_id is not None:
            mt.caja_sesion_id = resolved_caja_id
        db.add(mt)
    if cxc_obj is not None:
        db.add(cxc_obj)
    await db.flush()

    if cal_evento is not None:
        db.add(cal_evento)
        await db.flush()

    audit_summary = {
        **_model_to_dict(venta),
        "cantidad_items": len(detalles_to_add),
        "movimientos_kardex": len(kardex_to_add),
        "movimientos_tesoreria": len(tesoreria_to_add),
        "cuenta_cobrar_id": str(cxc_obj.id) if cxc_obj is not None else None,
        "calendario_evento_id": str(cal_evento.id) if cal_evento is not None else None,
    }
    await log_audit(
        db=db,
        user=user,
        modulo="ventas_pos",
        tipo_accion="EMITIR_VENTA",
        entidad_nombre="venta",
        entidad_id=venta.id,
        descripcion_legible=(
            f"Emisión de {tipo_comprobante} {numero_comprobante} ({payload.condicion_pago}) "
            f"por {payload.moneda} {total_venta} [canal={canal_emision}, sunat={estado_sunat}]."
        ),
        datos_nuevos=audit_summary,
        sucursal_id=target_sucursal_id,
        request=request,
    )
    await db.commit()

    return _build_venta_detail_out(
        venta,
        detalles=detalles_to_add,
        show_costs=can_view_costs(user),
        usuario_nombre=user.nombre_completo,
        cliente=cliente,
        cliente_tipo_doc=cliente_doc_codigo,
        serie_obj=serie_obj,
        primary_metodo_nombre=primary_metodo_nombre,
        cxc=cxc_obj,
    )


async def vincular_comprobante_sol_service(
    db: AsyncSession,
    user: AuthContext,
    venta_id: UUID,
    payload: VentaVincularSolRequest,
    request: Request | None = None,
) -> VentaDetailOut:
    venta = (
        await db.execute(
            select(Venta)
            .where(
                Venta.id == venta_id,
                Venta.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if venta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Venta no encontrada.",
        )
    resolve_branch_scope(user, venta.sucursal_id)

    if venta.estado_venta != "EMITIDA":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No se puede vincular un comprobante externo a una venta ANULADA.",
        )
    if (
        venta.tipo_comprobante not in {"BOLETA", "FACTURA"}
        or venta.canal_emision != "PORTAL_SOL_MANUAL"
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "Solo las ventas BOLETA o FACTURA emitidas por el canal PORTAL_SOL_MANUAL "
                "pueden vincularse con un comprobante externo SUNAT SOL."
            ),
        )

    try:
        validated_sol = validate_comprobante_sol_format(
            payload.comprobante_externo_sunat, venta.tipo_comprobante
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    prev_snapshot = _model_to_dict(venta)
    venta.comprobante_externo_sunat = validated_sol
    venta.estado_sunat = "EMITIDO_MANUAL_SOL"
    venta.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tbf",
        tipo_accion="VINCULAR_COMPROBANTE_SOL",
        entidad_nombre="venta",
        entidad_id=venta.id,
        descripcion_legible=(
            f"Vinculación manual SUNAT Portal SOL '{validated_sol}' a venta {venta.numero_comprobante}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(venta),
        sucursal_id=venta.sucursal_id,
        request=request,
    )
    await db.commit()

    detalles = list(
        (
            await db.execute(
                select(DetalleVenta)
                .where(
                    DetalleVenta.venta_id == venta.id,
                    DetalleVenta.empresa_id == user.empresa_id,
                )
                .order_by(DetalleVenta.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    cxc = (
        (
            await db.execute(
                select(CuentaCobrarPagar).where(
                    CuentaCobrarPagar.venta_id == venta.id,
                    CuentaCobrarPagar.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if venta.condicion_pago == "CREDITO"
        else None
    )
    return _build_venta_detail_out(
        venta,
        detalles=detalles,
        show_costs=can_view_costs(user),
        cxc=cxc,
    )


async def anular_venta_service(
    db: AsyncSession,
    user: AuthContext,
    venta_id: UUID,
    payload: VentaAnularRequest,
    request: Request | None = None,
) -> VentaDetailOut:
    venta = (
        await db.execute(
            select(Venta)
            .where(
                Venta.id == venta_id,
                Venta.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if venta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Venta no encontrada.",
        )
    resolve_branch_scope(user, venta.sucursal_id)

    if venta.estado_venta != "EMITIDA":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El comprobante '{venta.numero_comprobante}' ya se encuentra ANULADO.",
        )

    prev_snapshot = _model_to_dict(venta)
    now = datetime.now(timezone.utc)

    # 1. Validar y anular CxC vinculada si existe (protegiendo integridad si ya hubo cobros posteriores)
    cxc: CuentaCobrarPagar | None = None
    if venta.condicion_pago == "CREDITO":
        cxc = (
            await db.execute(
                select(CuentaCobrarPagar)
                .where(
                    CuentaCobrarPagar.venta_id == venta.id,
                    CuentaCobrarPagar.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if cxc is not None:
            if (
                q2(cxc.monto_pagado) > q2(venta.adelanto_pagado)
                or cxc.estado == "PAGADO"
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "No se puede anular el comprobante porque la Cuenta por Cobrar "
                        "asociada ya registra cobros posteriores al adelanto inicial."
                    ),
                )
            if cxc.estado in {"PENDIENTE", "PARCIAL", "VENCIDO"}:
                cxc.estado = "ANULADO"
                cxc.updated_at = now

    # 2. Marcar cabecera de venta como ANULADA
    venta.estado_venta = "ANULADA"
    venta.anulado_por_id = user.usuario_id
    venta.motivo_anulacion = payload.motivo_anulacion
    venta.fecha_anulacion = now
    if venta.canal_emision == "NUBEFACT_API":
        venta.estado_sunat = "BAJA_COMUNICADA"
    venta.updated_at = now

    # 3. Restaurar stock e insertar ANULACION_VENTA_ENTRADA en Kardex (solo PRODUCTO, omite SERVICIO ZZ - RN-03)
    detalles = list(
        (
            await db.execute(
                select(DetalleVenta)
                .where(
                    DetalleVenta.venta_id == venta.id,
                    DetalleVenta.empresa_id == user.empresa_id,
                )
                .order_by(DetalleVenta.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    prod_detalles = sorted(
        [
            d
            for d in detalles
            if d.tipo_item == "PRODUCTO"
            and d.producto_id is not None
            and d.almacen_id is not None
        ],
        key=lambda d: (
            str(d.almacen_id),
            str(d.lote_id or ""),
            str(d.producto_id),
            str(d.variante_id or ""),
        ),
    )

    locked_inv_cache: dict[
        tuple[UUID, UUID | None, UUID, UUID | None], Inventario
    ] = {}
    for det in prod_detalles:
        assert det.almacen_id is not None and det.producto_id is not None
        inv_key = (det.almacen_id, det.lote_id, det.producto_id, det.variante_id)
        inv = locked_inv_cache.get(inv_key)
        if inv is None:
            inv = (
                await db.execute(
                    select(Inventario)
                    .where(
                        *_inventory_position_filters(
                            user.empresa_id,
                            det.almacen_id,
                            det.lote_id,
                            det.producto_id,
                            det.variante_id,
                        )
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if inv is None:
                inv = Inventario(
                    id=uuid4(),
                    empresa_id=user.empresa_id,
                    sucursal_id=venta.sucursal_id,
                    almacen_id=det.almacen_id,
                    lote_id=det.lote_id,
                    producto_id=det.producto_id,
                    variante_id=det.variante_id,
                    stock_actual=ZERO_QTY,
                    stock_comprometido=ZERO_QTY,
                    costo_promedio=q4(det.costo_unitario_snapshot or ZERO_COST),
                    created_at=now,
                    updated_at=now,
                )
                db.add(inv)
            locked_inv_cache[inv_key] = inv

        cant = q3(det.cantidad)
        cpp_actual = q4(
            inv.costo_promedio
            if Decimal(str(inv.costo_promedio)) > ZERO_COST
            else (det.costo_unitario_snapshot or ZERO_COST)
        )
        nuevo_stock = q3(Decimal(str(inv.stock_actual)) + cant)
        inv.stock_actual = nuevo_stock
        inv.costo_promedio = cpp_actual
        inv.updated_at = now

        db.add(
            KardexMovimiento(
                id=uuid4(),
                empresa_id=user.empresa_id,
                sucursal_id=venta.sucursal_id,
                almacen_id=det.almacen_id,
                lote_id=det.lote_id,
                producto_id=det.producto_id,
                variante_id=det.variante_id,
                traspaso_id=None,
                venta_id=venta.id,
                usuario_id=user.usuario_id,
                tipo_movimiento="ANULACION_VENTA_ENTRADA",
                cantidad=cant,
                saldo_fisico=nuevo_stock,
                costo_unitario=cpp_actual,
                costo_total=q2(cant * cpp_actual),
                costo_promedio_ponderado=cpp_actual,
                saldo_valorizado=q2(nuevo_stock * cpp_actual),
                documento_referencia=venta.numero_comprobante,
                motivo=(
                    f"Anulación de venta {venta.numero_comprobante}: {payload.motivo_anulacion}"
                ),
                fecha=now,
                created_at=now,
            )
        )

    # 4. Reversión de liquidez (movimientos_tesoreria INSERT-only + caja_sesion si sigue ABIERTA)
    has_non_cash_in_json = any(
        p.get("es_efectivo") is False for p in (venta.pagos_detalle_json or [])
    )
    movs_tes: list[MovimientoTesoreria] = []
    if has_non_cash_in_json or not venta.pagos_detalle_json:
        movs_tes = list(
            (
                await db.execute(
                    select(MovimientoTesoreria).where(
                        MovimientoTesoreria.venta_id == venta.id,
                        MovimientoTesoreria.empresa_id == user.empresa_id,
                        MovimientoTesoreria.tipo == "INGRESO",
                    )
                )
            )
            .scalars()
            .all()
        )

    locked_cuentas: dict[UUID, CuentaFinanciera] = {}
    for mt in movs_tes:
        cuenta = locked_cuentas.get(mt.cuenta_id)
        if cuenta is None:
            cuenta = (
                await db.execute(
                    select(CuentaFinanciera)
                    .where(
                        CuentaFinanciera.id == mt.cuenta_id,
                        CuentaFinanciera.empresa_id == user.empresa_id,
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if cuenta is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Cuenta financiera del cobro original no encontrada para reversión.",
                )
            locked_cuentas[cuenta.id] = cuenta

        monto_rev = q2(mt.monto)
        saldo_ant = q2(cuenta.saldo_actual)
        if not cuenta.permite_sobregiro and saldo_ant < monto_rev:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Saldo insuficiente en cuenta '{cuenta.nombre}' para revertir S/ {monto_rev} "
                    f"(disponible S/ {saldo_ant})."
                ),
            )
        saldo_post = q2(saldo_ant - monto_rev)
        cuenta.saldo_actual = saldo_post
        cuenta.updated_at = now

        db.add(
            MovimientoTesoreria(
                id=uuid4(),
                empresa_id=user.empresa_id,
                sucursal_id=venta.sucursal_id,
                cuenta_id=cuenta.id,
                metodo_pago_id=mt.metodo_pago_id,
                caja_sesion_id=mt.caja_sesion_id,
                venta_id=venta.id,
                usuario_id=user.usuario_id,
                tipo="EGRESO",
                origen_modulo="VENTA",
                moneda=(mt.moneda or "PEN").strip(),
                monto=monto_rev,
                saldo_anterior=saldo_ant,
                saldo_posterior=saldo_post,
                referencia_documento=venta.numero_comprobante,
                concepto=(
                    f"Reversión por anulación de venta {venta.numero_comprobante}: {payload.motivo_anulacion}"
                )[:240],
                estado_conciliacion="POR_CONCILIAR",
                fecha=now,
                created_at=now,
            )
        )

    monto_efectivo = q2(
        sum(
            (
                Decimal(str(p.get("monto", 0)))
                for p in (venta.pagos_detalle_json or [])
                if p.get("es_efectivo") is True
            ),
            ZERO_MONEY,
        )
    )
    if (
        monto_efectivo == ZERO_MONEY
        and not venta.pagos_detalle_json
        and venta.caja_sesion_id is not None
        and not movs_tes
    ):
        monto_efectivo = q2(
            venta.adelanto_pagado
            if venta.condicion_pago == "CREDITO"
            else venta.total
        )

    if monto_efectivo > ZERO_MONEY and venta.caja_sesion_id is not None:
        sesion_orig = (
            await db.execute(
                select(CajaSesion)
                .where(
                    CajaSesion.id == venta.caja_sesion_id,
                    CajaSesion.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if sesion_orig is not None and sesion_orig.estado == "ABIERTA":
            actual_esp = q2(sesion_orig.monto_esperado)
            if actual_esp < monto_efectivo:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Efectivo insuficiente en el turno de caja abierto para revertir S/ {monto_efectivo} "
                        f"(disponible S/ {actual_esp})."
                    ),
                )
            sesion_orig.total_egresos_manuales = q2(
                Decimal(str(sesion_orig.total_egresos_manuales)) + monto_efectivo
            )
            sesion_orig.monto_esperado = q2(actual_esp - monto_efectivo)
            updated_movs = list(sesion_orig.movimientos_caja_json or [])
            updated_movs.append(
                {
                    "id": str(uuid4()),
                    "tipo": "EGRESO",
                    "origen": "ANULACION_VENTA",
                    "venta_id": str(venta.id),
                    "numero_comprobante": venta.numero_comprobante,
                    "monto": float(monto_efectivo),
                    "motivo": (
                        f"Anulación {venta.numero_comprobante}: {payload.motivo_anulacion}"
                    ),
                    "usuario_id": str(user.usuario_id),
                    "usuario_nombre": user.nombre_completo,
                    "fecha": now.isoformat(),
                }
            )
            sesion_orig.movimientos_caja_json = updated_movs
            sesion_orig.updated_at = now

    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tbf",
        tipo_accion="ANULAR_VENTA",
        entidad_nombre="venta",
        entidad_id=venta.id,
        descripcion_legible=(
            f"Anulación de {venta.tipo_comprobante} {venta.numero_comprobante}: {payload.motivo_anulacion}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(venta),
        sucursal_id=venta.sucursal_id,
        request=request,
    )
    await db.commit()

    return _build_venta_detail_out(
        venta,
        detalles=detalles,
        show_costs=can_view_costs(user),
        anulado_por_nombre=user.nombre_completo,
        cxc=cxc,
    )
