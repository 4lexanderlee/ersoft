from __future__ import annotations

from datetime import date, datetime, time, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, Request, status
from sqlalchemy import Text, and_, cast, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.audit import log_audit
from app.core.security import AuthContext, resolve_branch_scope
from app.modules.catalogo.service import ZERO_MONEY, _model_to_dict, q2
from app.modules.iam_empresa.models import MetodoPago, Sucursal, TipoDocumento, Usuario
from app.modules.iam_empresa.schemas import PaginatedResponse
from app.modules.logistica.models import Lote
from app.modules.pos_ventas.models import (
    CajaSesion,
    CalendarioEvento,
    Cliente,
    CuentaCobrarPagar,
    CuentaFinanciera,
    MovimientoTesoreria,
)
from app.modules.pos_ventas.schemas import validate_cliente_documento_rn04
from app.modules.pos_ventas.service import (
    _extract_client_metadata,
    _format_full_name,
    _normalize_date_bound,
    _resolve_shared_master_sucursal,
)
from app.modules.rendiciones_tesoreria.models import (
    BalanceInicial,
    MovimientoCuentaRendicion,
    Proveedor,
)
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
    LiquidezMonedaOut,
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

IGV_DIVISOR = Decimal("1.18")
VALID_MONEDAS = {"PEN", "USD"}
PENDING_CCP_ESTADOS = ("PENDIENTE", "PARCIAL", "VENCIDO")


# =============================================================================
# HELPERS INTERNOS
# =============================================================================
def _require_master_strict(user: AuthContext, detail: str) -> None:
    if not user.is_master_scope or user.rol_codigo != "MASTER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail,
        )


def _normalize_moneda(value: str | None) -> str:
    return (value or "PEN").strip().upper()


async def _resolve_required_sucursal(
    db: AsyncSession,
    user: AuthContext,
    requested_sucursal_id: UUID | None,
    *,
    allow_master_fallback: bool = True,
) -> tuple[UUID, str]:
    if user.is_master_scope:
        target_id = requested_sucursal_id
        if target_id is None and allow_master_fallback:
            target_id = user.sucursal_id
        if target_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Debe indicar sucursal_id para esta operación.",
            )
    else:
        target_id = resolve_branch_scope(user, requested_sucursal_id)
        assert target_id is not None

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


async def _resolve_and_validate_proveedor_doc(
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
    if td_code == "RUS":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).",
        )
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


def _proveedor_to_out(
    prov: Proveedor,
    *,
    td_codigo: str | None = None,
    td_nombre: str | None = None,
    sucursal_nombre: str | None = None,
) -> ProveedorOut:
    return ProveedorOut(
        id=prov.id,
        empresa_id=prov.empresa_id,
        sucursal_id=prov.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        tipo_documento_id=prov.tipo_documento_id,
        tipo_documento_codigo=td_codigo,
        tipo_documento_nombre=td_nombre,
        numero_documento=prov.numero_documento,
        razon_social=prov.razon_social,
        nombre_comercial=prov.nombre_comercial,
        contacto_nombre=prov.contacto_nombre,
        direccion=prov.direccion,
        telefono=prov.telefono,
        email=prov.email,
        cuenta_bancaria=prov.cuenta_bancaria,
        cci=prov.cci,
        activo=prov.activo,
        created_at=prov.created_at,
        updated_at=prov.updated_at,
    )


def _balance_to_out(
    bal: BalanceInicial,
    *,
    sucursal_nombre: str | None = None,
    usuario_nombre: str | None = None,
) -> BalanceInicialOut:
    return BalanceInicialOut(
        id=bal.id,
        empresa_id=bal.empresa_id,
        sucursal_id=bal.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        usuario_id=bal.usuario_id,
        usuario_nombre=usuario_nombre,
        lote_referencia_id=bal.lote_referencia_id,
        tipo=bal.tipo,  # type: ignore[arg-type]
        concepto=bal.concepto,
        referencia=bal.referencia,
        moneda=_normalize_moneda(bal.moneda),  # type: ignore[arg-type]
        monto=q2(bal.monto),
        fecha=bal.fecha,
        observaciones=bal.observaciones,
        created_at=bal.created_at,
        updated_at=bal.updated_at,
    )


def _cuenta_to_out(
    cta: CuentaFinanciera,
    *,
    sucursal_nombre: str | None = None,
) -> CuentaFinancieraOut:
    return CuentaFinancieraOut(
        id=cta.id,
        empresa_id=cta.empresa_id,
        sucursal_id=cta.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        es_corporativa=cta.es_corporativa,
        codigo=cta.codigo,
        nombre=cta.nombre,
        tipo_cuenta=cta.tipo_cuenta,
        entidad=cta.entidad,
        numero_referencia=cta.numero_referencia,
        cci=cta.cci,
        titular=cta.titular,
        moneda=_normalize_moneda(cta.moneda),  # type: ignore[arg-type]
        saldo_inicial=q2(cta.saldo_inicial),
        saldo_actual=q2(cta.saldo_actual),
        permite_sobregiro=cta.permite_sobregiro,
        activa=cta.activa,
        created_at=cta.created_at,
        updated_at=cta.updated_at,
    )


def _mov_tesoreria_to_out(
    mov: MovimientoTesoreria,
    *,
    sucursal_nombre: str | None = None,
    cuenta_nombre: str | None = None,
    metodo_pago_nombre: str | None = None,
    usuario_nombre: str | None = None,
    conciliado_por_nombre: str | None = None,
) -> MovimientoTesoreriaOut:
    return MovimientoTesoreriaOut(
        id=mov.id,
        empresa_id=mov.empresa_id,
        sucursal_id=mov.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        cuenta_id=mov.cuenta_id,
        cuenta_nombre=cuenta_nombre,
        metodo_pago_id=mov.metodo_pago_id,
        metodo_pago_nombre=metodo_pago_nombre,
        caja_sesion_id=mov.caja_sesion_id,
        venta_id=mov.venta_id,
        usuario_id=mov.usuario_id,
        usuario_nombre=usuario_nombre,
        conciliado_por_id=mov.conciliado_por_id,
        conciliado_por_nombre=conciliado_por_nombre,
        transferencia_ref_id=mov.transferencia_ref_id,
        tipo=mov.tipo,
        origen_modulo=mov.origen_modulo,
        moneda=_normalize_moneda(mov.moneda),  # type: ignore[arg-type]
        monto=q2(mov.monto),
        saldo_anterior=q2(mov.saldo_anterior),
        saldo_posterior=q2(mov.saldo_posterior),
        referencia_documento=mov.referencia_documento,
        concepto=mov.concepto,
        estado_conciliacion=mov.estado_conciliacion,  # type: ignore[arg-type]
        fecha_conciliacion=mov.fecha_conciliacion,
        fecha=mov.fecha,
        created_at=mov.created_at,
    )


def _ccp_to_out(
    ccp: CuentaCobrarPagar,
    *,
    sucursal_nombre: str | None = None,
    cliente_nombre: str | None = None,
    proveedor_nombre: str | None = None,
) -> CuentaCobrarPagarOut:
    return CuentaCobrarPagarOut(
        id=ccp.id,
        empresa_id=ccp.empresa_id,
        sucursal_id=ccp.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        venta_id=ccp.venta_id,
        cliente_id=ccp.cliente_id,
        cliente_nombre=cliente_nombre,
        proveedor_id=ccp.proveedor_id,
        proveedor_nombre=proveedor_nombre,
        usuario_id=ccp.usuario_id,
        tipo=ccp.tipo,  # type: ignore[arg-type]
        tercero_nombre=ccp.tercero_nombre,
        tercero_documento=ccp.tercero_documento,
        comprobante_referencia=ccp.comprobante_referencia,
        concepto=ccp.concepto,
        tiene_credito_fiscal_igv=ccp.tiene_credito_fiscal_igv,
        moneda=_normalize_moneda(ccp.moneda),  # type: ignore[arg-type]
        monto_total=q2(ccp.monto_total),
        subtotal_sin_igv=q2(ccp.subtotal_sin_igv),
        igv_monto=q2(ccp.igv_monto),
        monto_pagado=q2(ccp.monto_pagado),
        saldo_pendiente=q2(ccp.saldo_pendiente),
        cuotas_json=list(ccp.cuotas_json or []),
        estado=ccp.estado,  # type: ignore[arg-type]
        fecha_emision=ccp.fecha_emision,
        fecha_vencimiento=ccp.fecha_vencimiento,
        observaciones=ccp.observaciones,
        created_at=ccp.created_at,
        updated_at=ccp.updated_at,
    )


def _mcr_to_out(
    mcr: MovimientoCuentaRendicion,
    *,
    sucursal_nombre: str | None = None,
    cuenta_financiera_nombre: str | None = None,
    metodo_pago_nombre: str | None = None,
    usuario_responsable_nombre: str | None = None,
    usuario_aprobador_nombre: str | None = None,
) -> MovimientoCuentaRendicionOut:
    return MovimientoCuentaRendicionOut(
        id=mcr.id,
        empresa_id=mcr.empresa_id,
        sucursal_id=mcr.sucursal_id,
        sucursal_nombre=sucursal_nombre,
        tipo_registro=mcr.tipo_registro,
        cuenta_cobrar_pagar_id=mcr.cuenta_cobrar_pagar_id,
        cuenta_financiera_id=mcr.cuenta_financiera_id,
        cuenta_financiera_nombre=cuenta_financiera_nombre,
        movimiento_tesoreria_id=mcr.movimiento_tesoreria_id,
        caja_sesion_id=mcr.caja_sesion_id,
        metodo_pago_id=mcr.metodo_pago_id,
        metodo_pago_nombre=metodo_pago_nombre,
        usuario_responsable_id=mcr.usuario_responsable_id,
        usuario_responsable_nombre=usuario_responsable_nombre,
        usuario_aprobador_id=mcr.usuario_aprobador_id,
        usuario_aprobador_nombre=usuario_aprobador_nombre,
        categoria_gasto=mcr.categoria_gasto,
        concepto=mcr.concepto,
        comprobante_referencia=mcr.comprobante_referencia,
        moneda=_normalize_moneda(mcr.moneda),  # type: ignore[arg-type]
        tiene_credito_fiscal_igv=mcr.tiene_credito_fiscal_igv,
        subtotal_sin_igv=q2(mcr.subtotal_sin_igv),
        monto_igv=q2(mcr.monto_igv),
        monto=q2(mcr.monto),
        estado=mcr.estado,
        motivo_rechazo=mcr.motivo_rechazo,
        observaciones=mcr.observaciones,
        fecha_operacion=mcr.fecha_operacion,
        fecha_resolucion=mcr.fecha_resolucion,
        created_at=mcr.created_at,
        updated_at=mcr.updated_at,
    )


def _check_cuenta_manage_permission(
    user: AuthContext,
    *,
    es_corporativa: bool,
    sucursal_id: UUID | None,
) -> UUID | None:
    if es_corporativa:
        if (
            not user.is_master_scope
            or user.rol_codigo != "MASTER"
            or not user.has_permission("tesoreria", "GESTIONAR_CUENTAS_CORPORATIVAS")
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Permiso insuficiente: se requiere rol MASTER y "
                    "'tesoreria.GESTIONAR_CUENTAS_CORPORATIVAS' para cuentas corporativas."
                ),
            )
        if sucursal_id is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Una cuenta corporativa debe tener sucursal_id = null.",
            )
        return None

    if not user.has_permission("tesoreria", "GESTIONAR_CUENTAS_SEDE"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso insuficiente: se requiere 'tesoreria.GESTIONAR_CUENTAS_SEDE'.",
        )
    scoped = resolve_branch_scope(user, sucursal_id)
    if scoped is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Una cuenta de sucursal exige indicar sucursal_id.",
        )
    return scoped


def _compute_igv_breakdown(
    monto_total: Decimal, tiene_credito_fiscal_igv: bool
) -> tuple[Decimal, Decimal]:
    total = q2(monto_total)
    if tiene_credito_fiscal_igv:
        subtotal = q2(total / IGV_DIVISOR)
        igv = q2(total - subtotal)
        return subtotal, igv
    return total, ZERO_MONEY


# =============================================================================
# 1. PROVEEDORES (/api/v1/proveedores) — RN-04 (Sin RUS)
# =============================================================================
async def list_proveedores_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    q: str | None = None,
    activo: bool | None = None,
    sucursal_id: UUID | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[ProveedorOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Proveedor.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(
            or_(Proveedor.sucursal_id.is_(None), Proveedor.sucursal_id == scoped_branch)
        )
    if activo is not None:
        filters.append(Proveedor.activo.is_(activo))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Proveedor.razon_social.ilike(term),
                Proveedor.nombre_comercial.ilike(term),
                Proveedor.numero_documento.ilike(term),
                Proveedor.contacto_nombre.ilike(term),
                Proveedor.email.ilike(term),
            )
        )

    total = int(
        (await db.execute(select(func.count(Proveedor.id)).where(*filters))).scalar_one()
        or 0
    )

    stmt = (
        select(
            Proveedor,
            TipoDocumento.codigo.label("td_codigo"),
            TipoDocumento.nombre.label("td_nombre"),
            Sucursal.nombre.label("sucursal_nombre"),
        )
        .outerjoin(TipoDocumento, TipoDocumento.id == Proveedor.tipo_documento_id)
        .outerjoin(Sucursal, Sucursal.id == Proveedor.sucursal_id)
        .where(*filters)
        .order_by(Proveedor.razon_social.asc(), Proveedor.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _proveedor_to_out(
            prov,
            td_codigo=td_cod,
            td_nombre=td_nom,
            sucursal_nombre=suc_nom,
        )
        for prov, td_cod, td_nom, suc_nom in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_proveedor_service(
    db: AsyncSession,
    user: AuthContext,
    payload: ProveedorCreateRequest,
    request: Request | None = None,
) -> ProveedorOut:
    td, normalized_num = await _resolve_and_validate_proveedor_doc(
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
            select(Proveedor.id).where(
                Proveedor.empresa_id == user.empresa_id,
                Proveedor.tipo_documento_id == td.id,
                Proveedor.numero_documento == normalized_num,
            )
        )
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Ya existe un proveedor registrado en la empresa con {td.codigo} '{normalized_num}'."
            ),
        )

    now = datetime.now(timezone.utc)
    prov = Proveedor(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        tipo_documento_id=td.id,
        numero_documento=normalized_num,
        razon_social=payload.razon_social,
        nombre_comercial=payload.nombre_comercial,
        contacto_nombre=payload.contacto_nombre,
        direccion=payload.direccion,
        telefono=payload.telefono,
        email=payload.email,
        cuenta_bancaria=payload.cuenta_bancaria,
        cci=payload.cci,
        activo=payload.activo,
        created_at=now,
        updated_at=now,
    )
    db.add(prov)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Conflicto de unicidad: ya existe un proveedor con {td.codigo} '{normalized_num}'."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CREAR_PROVEEDOR",
        entidad_nombre="proveedor",
        entidad_id=prov.id,
        descripcion_legible=(
            f"Creación de proveedor '{prov.razon_social}' ({td.codigo} {prov.numero_documento})."
        ),
        datos_nuevos=_model_to_dict(prov),
        sucursal_id=prov.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(prov)
    return _proveedor_to_out(
        prov,
        td_codigo=td.codigo,
        td_nombre=td.nombre,
        sucursal_nombre=sucursal_nombre,
    )


async def update_proveedor_service(
    db: AsyncSession,
    user: AuthContext,
    proveedor_id: UUID,
    payload: ProveedorUpdateRequest,
    request: Request | None = None,
) -> ProveedorOut:
    prov = (
        await db.execute(
            select(Proveedor).where(
                Proveedor.id == proveedor_id,
                Proveedor.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if prov is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proveedor no encontrado.",
        )
    if prov.sucursal_id is not None:
        resolve_branch_scope(user, prov.sucursal_id)

    td, normalized_num = await _resolve_and_validate_proveedor_doc(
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
            target_sucursal_id = prov.sucursal_id
        sucursal_nombre = None

    dup_id = (
        await db.execute(
            select(Proveedor.id).where(
                Proveedor.empresa_id == user.empresa_id,
                Proveedor.tipo_documento_id == td.id,
                Proveedor.numero_documento == normalized_num,
                Proveedor.id != prov.id,
            )
        )
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Ya existe otro proveedor registrado con {td.codigo} '{normalized_num}'."
            ),
        )

    prev_snapshot = _model_to_dict(prov)
    prov.sucursal_id = target_sucursal_id
    prov.tipo_documento_id = td.id
    prov.numero_documento = normalized_num
    prov.razon_social = payload.razon_social
    prov.nombre_comercial = payload.nombre_comercial
    prov.contacto_nombre = payload.contacto_nombre
    prov.direccion = payload.direccion
    prov.telefono = payload.telefono
    prov.email = payload.email
    prov.cuenta_bancaria = payload.cuenta_bancaria
    prov.cci = payload.cci
    prov.activo = payload.activo
    prov.updated_at = datetime.now(timezone.utc)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Conflicto de unicidad: ya existe otro proveedor con {td.codigo} '{normalized_num}'."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="ACTUALIZAR_PROVEEDOR",
        entidad_nombre="proveedor",
        entidad_id=prov.id,
        descripcion_legible=(
            f"Actualización de proveedor '{prov.razon_social}' ({td.codigo} {prov.numero_documento})."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(prov),
        sucursal_id=prov.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(prov)
    return _proveedor_to_out(
        prov,
        td_codigo=td.codigo,
        td_nombre=td.nombre,
        sucursal_nombre=sucursal_nombre,
    )


async def toggle_proveedor_estado_service(
    db: AsyncSession,
    user: AuthContext,
    proveedor_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> ProveedorOut:
    prov = (
        await db.execute(
            select(Proveedor).where(
                Proveedor.id == proveedor_id,
                Proveedor.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if prov is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proveedor no encontrado.",
        )
    if prov.sucursal_id is not None:
        resolve_branch_scope(user, prov.sucursal_id)

    prev_snapshot = _model_to_dict(prov)
    prov.activo = activo
    prov.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CAMBIAR_ESTADO_PROVEEDOR",
        entidad_nombre="proveedor",
        entidad_id=prov.id,
        descripcion_legible=(
            f"Proveedor '{prov.razon_social}' {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(prov),
        sucursal_id=prov.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(prov)
    return _proveedor_to_out(prov)


# =============================================================================
# 2. BALANCE INICIAL (/api/v1/tesoreria/balance-inicial) — RN-01
# =============================================================================
async def list_balance_inicial_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    tipo: str | None = None,
    moneda: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> BalanceInicialListResponse:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [BalanceInicial.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(BalanceInicial.sucursal_id == scoped_branch)
    if tipo and tipo.strip():
        filters.append(BalanceInicial.tipo == tipo.strip().upper())
    if moneda and moneda.strip():
        mon = moneda.strip().upper()
        if mon not in VALID_MONEDAS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Moneda inválida. Solo se permiten 'PEN' o 'USD'.",
            )
        filters.append(BalanceInicial.moneda == mon)

    total = int(
        (
            await db.execute(select(func.count(BalanceInicial.id)).where(*filters))
        ).scalar_one()
        or 0
    )

    totales_rows = (
        await db.execute(
            select(
                BalanceInicial.moneda,
                func.coalesce(func.sum(BalanceInicial.monto), 0).label("total_monto"),
            )
            .where(*filters)
            .group_by(BalanceInicial.moneda)
        )
    ).all()
    totales_por_moneda: dict[str, Decimal] = {"PEN": ZERO_MONEY, "USD": ZERO_MONEY}
    for mon_raw, sum_val in totales_rows:
        mon_key = _normalize_moneda(mon_raw)
        if mon_key in totales_por_moneda:
            totales_por_moneda[mon_key] = q2(Decimal(str(sum_val or 0)))

    stmt = (
        select(
            BalanceInicial,
            Sucursal.nombre.label("sucursal_nombre"),
            Usuario.nombres.label("usuario_nombres"),
            Usuario.apellidos.label("usuario_apellidos"),
        )
        .outerjoin(Sucursal, Sucursal.id == BalanceInicial.sucursal_id)
        .outerjoin(Usuario, Usuario.id == BalanceInicial.usuario_id)
        .where(*filters)
        .order_by(BalanceInicial.fecha.desc(), BalanceInicial.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _balance_to_out(
            bal,
            sucursal_nombre=suc_nom,
            usuario_nombre=_format_full_name(u_nom, u_ape),
        )
        for bal, suc_nom, u_nom, u_ape in rows
    ]
    return BalanceInicialListResponse(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        totales_por_moneda=totales_por_moneda,
    )


async def create_balance_inicial_service(
    db: AsyncSession,
    user: AuthContext,
    payload: BalanceInicialCreateRequest,
    request: Request | None = None,
) -> BalanceInicialOut:
    _require_master_strict(
        user,
        "Operación exclusiva del rol MASTER: solo MASTER puede editar el Balance Inicial (RN-01).",
    )

    sucursal_nombre: str | None = None
    if payload.sucursal_id is not None:
        sucursal = (
            await db.execute(
                select(Sucursal).where(
                    Sucursal.id == payload.sucursal_id,
                    Sucursal.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if sucursal is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La sucursal indicada no existe.",
            )
        sucursal_nombre = sucursal.nombre

    if payload.lote_referencia_id is not None:
        lote = (
            await db.execute(
                select(Lote.id).where(
                    Lote.id == payload.lote_referencia_id,
                    Lote.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if lote is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El lote_referencia_id indicado no existe.",
            )

    now = datetime.now(timezone.utc)
    bal = BalanceInicial(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=payload.sucursal_id,
        usuario_id=user.usuario_id,
        lote_referencia_id=payload.lote_referencia_id,
        tipo=payload.tipo,
        concepto=payload.concepto,
        referencia=payload.referencia,
        moneda=payload.moneda,
        monto=q2(payload.monto),
        fecha=payload.fecha or now.date(),
        observaciones=payload.observaciones,
        created_at=now,
        updated_at=now,
    )
    db.add(bal)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CREAR_BALANCE_INICIAL",
        entidad_nombre="balance_inicial",
        entidad_id=bal.id,
        descripcion_legible=(
            f"Registro de balance inicial [{bal.tipo}] {bal.moneda} {bal.monto}: {bal.concepto}."
        ),
        datos_nuevos=_model_to_dict(bal),
        sucursal_id=bal.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(bal)
    return _balance_to_out(
        bal,
        sucursal_nombre=sucursal_nombre,
        usuario_nombre=user.nombre_completo,
    )


async def update_balance_inicial_service(
    db: AsyncSession,
    user: AuthContext,
    balance_id: UUID,
    payload: BalanceInicialUpdateRequest,
    request: Request | None = None,
) -> BalanceInicialOut:
    _require_master_strict(
        user,
        "Operación exclusiva del rol MASTER: solo MASTER puede editar el Balance Inicial (RN-01).",
    )

    bal = (
        await db.execute(
            select(BalanceInicial).where(
                BalanceInicial.id == balance_id,
                BalanceInicial.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if bal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registro de balance inicial no encontrado.",
        )

    sucursal_nombre: str | None = None
    if payload.sucursal_id is not None:
        sucursal = (
            await db.execute(
                select(Sucursal).where(
                    Sucursal.id == payload.sucursal_id,
                    Sucursal.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if sucursal is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La sucursal indicada no existe.",
            )
        sucursal_nombre = sucursal.nombre

    if payload.lote_referencia_id is not None:
        lote = (
            await db.execute(
                select(Lote.id).where(
                    Lote.id == payload.lote_referencia_id,
                    Lote.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if lote is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El lote_referencia_id indicado no existe.",
            )

    prev_snapshot = _model_to_dict(bal)
    now = datetime.now(timezone.utc)
    bal.sucursal_id = payload.sucursal_id
    bal.lote_referencia_id = payload.lote_referencia_id
    bal.tipo = payload.tipo
    bal.concepto = payload.concepto
    bal.referencia = payload.referencia
    bal.moneda = payload.moneda
    bal.monto = q2(payload.monto)
    bal.fecha = payload.fecha or bal.fecha
    bal.observaciones = payload.observaciones
    bal.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="ACTUALIZAR_BALANCE_INICIAL",
        entidad_nombre="balance_inicial",
        entidad_id=bal.id,
        descripcion_legible=(
            f"Actualización de balance inicial [{bal.tipo}] {bal.moneda} {bal.monto}: {bal.concepto}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(bal),
        sucursal_id=bal.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(bal)
    return _balance_to_out(
        bal,
        sucursal_nombre=sucursal_nombre,
        usuario_nombre=user.nombre_completo,
    )


async def delete_balance_inicial_service(
    db: AsyncSession,
    user: AuthContext,
    balance_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    _require_master_strict(
        user,
        "Operación exclusiva del rol MASTER: solo MASTER puede eliminar registros de Balance Inicial (RN-01).",
    )

    bal = (
        await db.execute(
            select(BalanceInicial).where(
                BalanceInicial.id == balance_id,
                BalanceInicial.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if bal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registro de balance inicial no encontrado.",
        )

    prev_snapshot = _model_to_dict(bal)
    target_suc = bal.sucursal_id or user.sucursal_id
    await db.delete(bal)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="ELIMINAR_BALANCE_INICIAL",
        entidad_nombre="balance_inicial",
        entidad_id=balance_id,
        descripcion_legible=(
            f"Eliminación de balance inicial [{prev_snapshot.get('tipo')}] "
            f"{prev_snapshot.get('moneda')} {prev_snapshot.get('monto')}."
        ),
        datos_previos=prev_snapshot,
        sucursal_id=target_suc,
        request=request,
    )
    await db.commit()
    return {"deleted": True, "id": str(balance_id)}


# =============================================================================
# 3. CUENTAS FINANCIERAS Y LIQUIDEZ (/api/v1/tesoreria/cuentas y /liquidez)
# =============================================================================
async def list_cuentas_financieras_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    tipo_cuenta: str | None = None,
    moneda: str | None = None,
    activa: bool | None = None,
    incluir_corporativas: bool = True,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[CuentaFinancieraOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [CuentaFinanciera.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        if incluir_corporativas:
            filters.append(
                or_(
                    CuentaFinanciera.sucursal_id == scoped_branch,
                    and_(
                        CuentaFinanciera.es_corporativa.is_(True),
                        CuentaFinanciera.activa.is_(True),
                    ),
                )
            )
        else:
            filters.append(CuentaFinanciera.sucursal_id == scoped_branch)
    if tipo_cuenta and tipo_cuenta.strip():
        filters.append(CuentaFinanciera.tipo_cuenta == tipo_cuenta.strip().upper())
    if moneda and moneda.strip():
        mon = moneda.strip().upper()
        if mon not in VALID_MONEDAS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Moneda inválida. Solo se permiten 'PEN' o 'USD'.",
            )
        filters.append(CuentaFinanciera.moneda == mon)
    if activa is not None:
        filters.append(CuentaFinanciera.activa.is_(activa))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                CuentaFinanciera.nombre.ilike(term),
                CuentaFinanciera.codigo.ilike(term),
                CuentaFinanciera.entidad.ilike(term),
                CuentaFinanciera.numero_referencia.ilike(term),
            )
        )

    total = int(
        (
            await db.execute(select(func.count(CuentaFinanciera.id)).where(*filters))
        ).scalar_one()
        or 0
    )

    stmt = (
        select(CuentaFinanciera, Sucursal.nombre.label("sucursal_nombre"))
        .outerjoin(Sucursal, Sucursal.id == CuentaFinanciera.sucursal_id)
        .where(*filters)
        .order_by(
            CuentaFinanciera.es_corporativa.desc(),
            CuentaFinanciera.nombre.asc(),
        )
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [_cuenta_to_out(cta, sucursal_nombre=suc_nom) for cta, suc_nom in rows]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_cuenta_financiera_service(
    db: AsyncSession,
    user: AuthContext,
    payload: CuentaFinancieraCreateRequest,
    request: Request | None = None,
) -> CuentaFinancieraOut:
    target_sucursal_id = _check_cuenta_manage_permission(
        user,
        es_corporativa=payload.es_corporativa,
        sucursal_id=payload.sucursal_id,
    )

    sucursal_nombre: str | None = None
    if target_sucursal_id is not None:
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
        sucursal_nombre = sucursal.nombre

    dup_filters: list[Any] = [
        CuentaFinanciera.empresa_id == user.empresa_id,
        func.lower(CuentaFinanciera.nombre) == payload.nombre.lower(),
    ]
    if target_sucursal_id is None:
        dup_filters.append(CuentaFinanciera.sucursal_id.is_(None))
    else:
        dup_filters.append(CuentaFinanciera.sucursal_id == target_sucursal_id)

    dup_id = (
        await db.execute(select(CuentaFinanciera.id).where(*dup_filters))
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe una cuenta financiera con el nombre '{payload.nombre}' en este alcance.",
        )

    now = datetime.now(timezone.utc)
    saldo_ini = q2(payload.saldo_inicial)
    cta = CuentaFinanciera(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        es_corporativa=payload.es_corporativa,
        codigo=payload.codigo,
        nombre=payload.nombre,
        tipo_cuenta=payload.tipo_cuenta,
        entidad=payload.entidad,
        numero_referencia=payload.numero_referencia,
        cci=payload.cci,
        titular=payload.titular,
        moneda=payload.moneda,
        saldo_inicial=saldo_ini,
        saldo_actual=saldo_ini,
        permite_sobregiro=payload.permite_sobregiro,
        activa=payload.activa,
        created_at=now,
        updated_at=now,
    )
    db.add(cta)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Conflicto de unicidad al crear la cuenta financiera '{payload.nombre}'.",
        ) from exc

    mov_apertura_id: UUID | None = None
    if saldo_ini > ZERO_MONEY:
        mov_apertura = MovimientoTesoreria(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=target_sucursal_id,
            cuenta_id=cta.id,
            usuario_id=user.usuario_id,
            tipo="APERTURA",
            origen_modulo="APERTURA",
            moneda=cta.moneda,
            monto=saldo_ini,
            saldo_anterior=ZERO_MONEY,
            saldo_posterior=saldo_ini,
            referencia_documento=cta.codigo,
            concepto=f"Saldo inicial de apertura de cuenta '{cta.nombre}'"[:240],
            estado_conciliacion="POR_CONCILIAR",
            fecha=now,
            created_at=now,
        )
        db.add(mov_apertura)
        await db.flush()
        mov_apertura_id = mov_apertura.id

    audit_data = _model_to_dict(cta)
    if mov_apertura_id is not None:
        audit_data["movimiento_apertura_id"] = str(mov_apertura_id)

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CREAR_CUENTA_FINANCIERA",
        entidad_nombre="cuentas_financieras",
        entidad_id=cta.id,
        descripcion_legible=(
            f"Creación de cuenta financiera '{cta.nombre}' "
            f"({'CORPORATIVA' if cta.es_corporativa else 'SEDE'}, {cta.moneda}, saldo inicial {saldo_ini})."
        ),
        datos_nuevos=audit_data,
        sucursal_id=cta.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cta)
    return _cuenta_to_out(cta, sucursal_nombre=sucursal_nombre)


async def update_cuenta_financiera_service(
    db: AsyncSession,
    user: AuthContext,
    cuenta_id: UUID,
    payload: CuentaFinancieraUpdateRequest,
    request: Request | None = None,
) -> CuentaFinancieraOut:
    cta = (
        await db.execute(
            select(CuentaFinanciera).where(
                CuentaFinanciera.id == cuenta_id,
                CuentaFinanciera.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if cta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cuenta financiera no encontrada.",
        )

    _check_cuenta_manage_permission(
        user,
        es_corporativa=cta.es_corporativa,
        sucursal_id=cta.sucursal_id,
    )

    if not payload.permite_sobregiro and q2(cta.saldo_actual) < ZERO_MONEY:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "No se puede deshabilitar permite_sobregiro mientras la cuenta mantenga saldo negativo."
            ),
        )

    dup_filters: list[Any] = [
        CuentaFinanciera.empresa_id == user.empresa_id,
        func.lower(CuentaFinanciera.nombre) == payload.nombre.lower(),
        CuentaFinanciera.id != cta.id,
    ]
    if cta.sucursal_id is None:
        dup_filters.append(CuentaFinanciera.sucursal_id.is_(None))
    else:
        dup_filters.append(CuentaFinanciera.sucursal_id == cta.sucursal_id)

    dup_id = (
        await db.execute(select(CuentaFinanciera.id).where(*dup_filters))
    ).scalar_one_or_none()
    if dup_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe otra cuenta financiera con el nombre '{payload.nombre}' en este alcance.",
        )

    prev_snapshot = _model_to_dict(cta)
    cta.codigo = payload.codigo
    cta.nombre = payload.nombre
    cta.tipo_cuenta = payload.tipo_cuenta
    cta.entidad = payload.entidad
    cta.numero_referencia = payload.numero_referencia
    cta.cci = payload.cci
    cta.titular = payload.titular
    cta.permite_sobregiro = payload.permite_sobregiro
    cta.activa = payload.activa
    cta.updated_at = datetime.now(timezone.utc)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Conflicto de unicidad al actualizar la cuenta '{payload.nombre}'.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="ACTUALIZAR_CUENTA_FINANCIERA",
        entidad_nombre="cuentas_financieras",
        entidad_id=cta.id,
        descripcion_legible=f"Actualización de cuenta financiera '{cta.nombre}'.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(cta),
        sucursal_id=cta.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cta)
    return _cuenta_to_out(cta)


async def toggle_cuenta_financiera_estado_service(
    db: AsyncSession,
    user: AuthContext,
    cuenta_id: UUID,
    activa: bool,
    request: Request | None = None,
) -> CuentaFinancieraOut:
    cta = (
        await db.execute(
            select(CuentaFinanciera).where(
                CuentaFinanciera.id == cuenta_id,
                CuentaFinanciera.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if cta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cuenta financiera no encontrada.",
        )

    _check_cuenta_manage_permission(
        user,
        es_corporativa=cta.es_corporativa,
        sucursal_id=cta.sucursal_id,
    )

    prev_snapshot = _model_to_dict(cta)
    cta.activa = activa
    cta.updated_at = datetime.now(timezone.utc)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CAMBIAR_ESTADO_CUENTA_FINANCIERA",
        entidad_nombre="cuentas_financieras",
        entidad_id=cta.id,
        descripcion_legible=(
            f"Cuenta financiera '{cta.nombre}' {'activada' if activa else 'desactivada'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(cta),
        sucursal_id=cta.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cta)
    return _cuenta_to_out(cta)


async def delete_cuenta_financiera_service(
    db: AsyncSession,
    user: AuthContext,
    cuenta_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    cta = (
        await db.execute(
            select(CuentaFinanciera).where(
                CuentaFinanciera.id == cuenta_id,
                CuentaFinanciera.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if cta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cuenta financiera no encontrada.",
        )

    _check_cuenta_manage_permission(
        user,
        es_corporativa=cta.es_corporativa,
        sucursal_id=cta.sucursal_id,
    )

    mov_count = int(
        (
            await db.execute(
                select(func.count(MovimientoTesoreria.id)).where(
                    MovimientoTesoreria.empresa_id == user.empresa_id,
                    MovimientoTesoreria.cuenta_id == cta.id,
                )
            )
        ).scalar_one()
        or 0
    )
    if mov_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"No se puede eliminar la cuenta '{cta.nombre}' porque posee "
                f"{mov_count} movimiento(s) en el libro de tesorería. Desactívela en su lugar."
            ),
        )

    mp_count = int(
        (
            await db.execute(
                select(func.count(MetodoPago.id)).where(
                    MetodoPago.empresa_id == user.empresa_id,
                    or_(
                        MetodoPago.cuenta_corporativa_id == cta.id,
                        cast(MetodoPago.mapeo_sucursales_json, Text).ilike(
                            f"%{cta.id}%"
                        ),
                    ),
                )
            )
        ).scalar_one()
        or 0
    )
    if mp_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"No se puede eliminar la cuenta '{cta.nombre}' porque está referenciada "
                f"por {mp_count} método(s) de pago."
            ),
        )

    prev_snapshot = _model_to_dict(cta)
    target_suc = cta.sucursal_id or user.sucursal_id
    await db.delete(cta)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"No se puede eliminar la cuenta '{cta.nombre}' porque posee registros vinculados."
            ),
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="ELIMINAR_CUENTA_FINANCIERA",
        entidad_nombre="cuentas_financieras",
        entidad_id=cuenta_id,
        descripcion_legible=f"Eliminación de cuenta financiera '{prev_snapshot.get('nombre')}'.",
        datos_previos=prev_snapshot,
        sucursal_id=target_suc,
        request=request,
    )
    await db.commit()
    return {"deleted": True, "id": str(cuenta_id)}


async def get_liquidez_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    incluir_corporativas: bool = True,
) -> LiquidezResumenOut:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    # 1. Saldos reales en cuentas financieras activas agrupados por moneda
    cta_filters: list[Any] = [
        CuentaFinanciera.empresa_id == user.empresa_id,
        CuentaFinanciera.activa.is_(True),
    ]
    if scoped_branch is not None:
        if incluir_corporativas:
            cta_filters.append(
                or_(
                    CuentaFinanciera.sucursal_id == scoped_branch,
                    CuentaFinanciera.es_corporativa.is_(True),
                )
            )
        else:
            cta_filters.append(CuentaFinanciera.sucursal_id == scoped_branch)

    cta_rows = (
        await db.execute(
            select(
                CuentaFinanciera.moneda,
                func.coalesce(func.sum(CuentaFinanciera.saldo_actual), 0).label(
                    "saldo_total"
                ),
            )
            .where(*cta_filters)
            .group_by(CuentaFinanciera.moneda)
        )
    ).all()

    saldos_cuentas: dict[str, Decimal] = {"PEN": ZERO_MONEY, "USD": ZERO_MONEY}
    for mon_raw, saldo_sum in cta_rows:
        mon_key = _normalize_moneda(mon_raw)
        if mon_key in saldos_cuentas:
            saldos_cuentas[mon_key] = q2(Decimal(str(saldo_sum or 0)))

    # 2. Efectivo en cajas abiertas (moneda base operativa PEN)
    caja_filters: list[Any] = [
        CajaSesion.empresa_id == user.empresa_id,
        CajaSesion.estado == "ABIERTA",
    ]
    if scoped_branch is not None:
        caja_filters.append(CajaSesion.sucursal_id == scoped_branch)

    efectivo_pen_raw = (
        await db.execute(
            select(func.coalesce(func.sum(CajaSesion.monto_esperado), 0)).where(
                *caja_filters
            )
        )
    ).scalar_one()
    efectivo_por_moneda: dict[str, Decimal] = {
        "PEN": q2(Decimal(str(efectivo_pen_raw or 0))),
        "USD": ZERO_MONEY,
    }

    # 3. CxC y CxP pendientes agrupados por (tipo, moneda)
    ccp_filters: list[Any] = [
        CuentaCobrarPagar.empresa_id == user.empresa_id,
        CuentaCobrarPagar.estado.in_(PENDING_CCP_ESTADOS),
    ]
    if scoped_branch is not None:
        ccp_filters.append(CuentaCobrarPagar.sucursal_id == scoped_branch)

    ccp_rows = (
        await db.execute(
            select(
                CuentaCobrarPagar.tipo,
                CuentaCobrarPagar.moneda,
                func.coalesce(func.sum(CuentaCobrarPagar.saldo_pendiente), 0).label(
                    "saldo_pendiente"
                ),
            )
            .where(*ccp_filters)
            .group_by(CuentaCobrarPagar.tipo, CuentaCobrarPagar.moneda)
        )
    ).all()

    cxc_por_moneda: dict[str, Decimal] = {"PEN": ZERO_MONEY, "USD": ZERO_MONEY}
    cxp_por_moneda: dict[str, Decimal] = {"PEN": ZERO_MONEY, "USD": ZERO_MONEY}
    for tipo_val, mon_raw, saldo_sum in ccp_rows:
        mon_key = _normalize_moneda(mon_raw)
        val = q2(Decimal(str(saldo_sum or 0)))
        if tipo_val == "POR_COBRAR" and mon_key in cxc_por_moneda:
            cxc_por_moneda[mon_key] = val
        elif tipo_val == "POR_PAGAR" and mon_key in cxp_por_moneda:
            cxp_por_moneda[mon_key] = val

    def _build_moneda_summary(mon: str) -> LiquidezMonedaOut:
        saldo_ctas = saldos_cuentas[mon]
        efectivo = efectivo_por_moneda[mon]
        saldo_real = q2(saldo_ctas + efectivo)
        cxc = cxc_por_moneda[mon]
        cxp = cxp_por_moneda[mon]
        proyectada = q2(saldo_real + cxc - cxp)
        return LiquidezMonedaOut(
            moneda=mon,  # type: ignore[arg-type]
            saldo_cuentas_financieras=saldo_ctas,
            efectivo_cajas_abiertas=efectivo,
            saldo_real=saldo_real,
            cxc_pendiente=cxc,
            cxp_pendiente=cxp,
            liquidez_proyectada=proyectada,
        )

    pen_out = _build_moneda_summary("PEN")
    usd_out = _build_moneda_summary("USD")
    return LiquidezResumenOut(
        sucursal_id=scoped_branch,
        incluir_corporativas=incluir_corporativas,
        monedas={"PEN": pen_out, "USD": usd_out},
        pen=pen_out,
        usd=usd_out,
    )


# =============================================================================
# 4. KARDEX DE TESORERÍA, TRANSFERENCIAS Y CONCILIACIÓN (RN-08)
# =============================================================================
async def list_movimientos_tesoreria_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    cuenta_id: UUID | None = None,
    tipo: str | None = None,
    origen_modulo: str | None = None,
    moneda: str | None = None,
    estado_conciliacion: str | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[MovimientoTesoreriaOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [MovimientoTesoreria.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(MovimientoTesoreria.sucursal_id == scoped_branch)
    if cuenta_id is not None:
        filters.append(MovimientoTesoreria.cuenta_id == cuenta_id)
    if tipo and tipo.strip():
        filters.append(MovimientoTesoreria.tipo == tipo.strip().upper())
    if origen_modulo and origen_modulo.strip():
        filters.append(
            MovimientoTesoreria.origen_modulo == origen_modulo.strip().upper()
        )
    if moneda and moneda.strip():
        mon = moneda.strip().upper()
        if mon not in VALID_MONEDAS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Moneda inválida. Solo se permiten 'PEN' o 'USD'.",
            )
        filters.append(MovimientoTesoreria.moneda == mon)
    if estado_conciliacion and estado_conciliacion.strip():
        filters.append(
            MovimientoTesoreria.estado_conciliacion
            == estado_conciliacion.strip().upper()
        )

    desde_dt = _normalize_date_bound(desde, end_of_day=False)
    hasta_dt = _normalize_date_bound(hasta, end_of_day=True)
    if desde_dt is not None:
        filters.append(MovimientoTesoreria.fecha >= desde_dt)
    if hasta_dt is not None:
        filters.append(MovimientoTesoreria.fecha <= hasta_dt)
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                MovimientoTesoreria.concepto.ilike(term),
                MovimientoTesoreria.referencia_documento.ilike(term),
            )
        )

    total = int(
        (
            await db.execute(select(func.count(MovimientoTesoreria.id)).where(*filters))
        ).scalar_one()
        or 0
    )

    u_creador = aliased(Usuario)
    u_concil = aliased(Usuario)
    stmt = (
        select(
            MovimientoTesoreria,
            Sucursal.nombre.label("sucursal_nombre"),
            CuentaFinanciera.nombre.label("cuenta_nombre"),
            MetodoPago.nombre.label("metodo_pago_nombre"),
            u_creador.nombres.label("u_nom"),
            u_creador.apellidos.label("u_ape"),
            u_concil.nombres.label("c_nom"),
            u_concil.apellidos.label("c_ape"),
        )
        .outerjoin(Sucursal, Sucursal.id == MovimientoTesoreria.sucursal_id)
        .outerjoin(CuentaFinanciera, CuentaFinanciera.id == MovimientoTesoreria.cuenta_id)
        .outerjoin(MetodoPago, MetodoPago.id == MovimientoTesoreria.metodo_pago_id)
        .outerjoin(u_creador, u_creador.id == MovimientoTesoreria.usuario_id)
        .outerjoin(u_concil, u_concil.id == MovimientoTesoreria.conciliado_por_id)
        .where(*filters)
        .order_by(
            MovimientoTesoreria.fecha.desc(), MovimientoTesoreria.created_at.desc()
        )
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _mov_tesoreria_to_out(
            mov,
            sucursal_nombre=suc_nom,
            cuenta_nombre=cta_nom,
            metodo_pago_nombre=mp_nom,
            usuario_nombre=_format_full_name(u_nom, u_ape),
            conciliado_por_nombre=_format_full_name(c_nom, c_ape),
        )
        for mov, suc_nom, cta_nom, mp_nom, u_nom, u_ape, c_nom, c_ape in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_transferencia_service(
    db: AsyncSession,
    user: AuthContext,
    payload: TransferenciaCreateRequest,
    request: Request | None = None,
) -> TransferenciaOut:
    if payload.cuenta_origen_id == payload.cuenta_destino_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="cuenta_origen_id y cuenta_destino_id deben ser distintas.",
        )

    # Bloqueo determinista por ID (evitar deadlocks en transferencias concurrentes)
    ordered_ids = sorted(
        [payload.cuenta_origen_id, payload.cuenta_destino_id], key=str
    )
    locked_accounts = (
        await db.execute(
            select(CuentaFinanciera)
            .where(
                CuentaFinanciera.empresa_id == user.empresa_id,
                CuentaFinanciera.id.in_(ordered_ids),
            )
            .order_by(CuentaFinanciera.id.asc())
            .with_for_update()
        )
    ).scalars().all()
    acc_map = {acc.id: acc for acc in locked_accounts}

    origen = acc_map.get(payload.cuenta_origen_id)
    destino = acc_map.get(payload.cuenta_destino_id)
    if origen is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta financiera de origen no existe.",
        )
    if destino is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta financiera de destino no existe.",
        )

    if not origen.es_corporativa and origen.sucursal_id is not None:
        resolve_branch_scope(user, origen.sucursal_id)
    if not destino.es_corporativa and destino.sucursal_id is not None:
        resolve_branch_scope(user, destino.sucursal_id)

    if not origen.activa:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La cuenta de origen '{origen.nombre}' se encuentra inactiva.",
        )
    if not destino.activa:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La cuenta de destino '{destino.nombre}' se encuentra inactiva.",
        )

    moneda_origen = _normalize_moneda(origen.moneda)
    moneda_destino = _normalize_moneda(destino.moneda)
    if moneda_origen != moneda_destino:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Transferencia rechazada: las cuentas deben compartir la misma moneda "
                f"(origen: {moneda_origen}, destino: {moneda_destino})."
            ),
        )

    monto = q2(payload.monto)
    origen_ant = q2(origen.saldo_actual)
    if not origen.permite_sobregiro and origen_ant < monto:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Saldo insuficiente en cuenta '{origen.nombre}': disponible "
                f"{moneda_origen} {origen_ant}, solicitado {moneda_origen} {monto}."
            ),
        )

    destino_ant = q2(destino.saldo_actual)
    origen_post = q2(origen_ant - monto)
    destino_post = q2(destino_ant + monto)

    now = datetime.now(timezone.utc)
    origen.saldo_actual = origen_post
    origen.updated_at = now
    destino.saldo_actual = destino_post
    destino.updated_at = now

    scoped_suc = (
        payload.sucursal_id
        if user.is_master_scope
        else resolve_branch_scope(user, payload.sucursal_id)
    )
    suc_salida = origen.sucursal_id or scoped_suc or user.sucursal_id
    suc_entrada = destino.sucursal_id or scoped_suc or user.sucursal_id

    # INSERT-only sin UPDATE posterior (respeta tg_enforce_tesoreria_immutability):
    # mov_salida se inserta primero y mov_entrada enlaza via transferencia_ref_id -> mov_salida.id
    mov_salida = MovimientoTesoreria(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=suc_salida,
        cuenta_id=origen.id,
        usuario_id=user.usuario_id,
        transferencia_ref_id=None,
        tipo="TRANSFERENCIA_SALIDA",
        origen_modulo="TRANSFERENCIA",
        moneda=moneda_origen,
        monto=monto,
        saldo_anterior=origen_ant,
        saldo_posterior=origen_post,
        referencia_documento=payload.referencia_documento,
        concepto=f"Transferencia hacia '{destino.nombre}': {payload.concepto}"[:240],
        estado_conciliacion="POR_CONCILIAR",
        fecha=now,
        created_at=now,
    )
    db.add(mov_salida)
    await db.flush()

    mov_entrada = MovimientoTesoreria(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=suc_entrada,
        cuenta_id=destino.id,
        usuario_id=user.usuario_id,
        transferencia_ref_id=mov_salida.id,
        tipo="TRANSFERENCIA_ENTRADA",
        origen_modulo="TRANSFERENCIA",
        moneda=moneda_destino,
        monto=monto,
        saldo_anterior=destino_ant,
        saldo_posterior=destino_post,
        referencia_documento=payload.referencia_documento,
        concepto=f"Transferencia desde '{origen.nombre}': {payload.concepto}"[:240],
        estado_conciliacion="POR_CONCILIAR",
        fecha=now,
        created_at=now,
    )
    db.add(mov_entrada)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="TRANSFERIR_FONDOS",
        entidad_nombre="movimientos_tesoreria",
        entidad_id=mov_salida.id,
        descripcion_legible=(
            f"Transferencia interna {moneda_origen} {monto} de '{origen.nombre}' "
            f"a '{destino.nombre}': {payload.concepto}."
        ),
        datos_previos={
            "cuenta_origen_id": str(origen.id),
            "cuenta_origen_saldo": float(origen_ant),
            "cuenta_destino_id": str(destino.id),
            "cuenta_destino_saldo": float(destino_ant),
        },
        datos_nuevos={
            "cuenta_origen_id": str(origen.id),
            "cuenta_origen_saldo": float(origen_post),
            "cuenta_destino_id": str(destino.id),
            "cuenta_destino_saldo": float(destino_post),
            "movimiento_salida_id": str(mov_salida.id),
            "movimiento_entrada_id": str(mov_entrada.id),
            "monto": float(monto),
            "moneda": moneda_origen,
        },
        sucursal_id=suc_salida,
        request=request,
    )
    await db.commit()
    await db.refresh(mov_salida)
    await db.refresh(mov_entrada)

    return TransferenciaOut(
        moneda=moneda_origen,  # type: ignore[arg-type]
        monto=monto,
        concepto=payload.concepto,
        cuenta_origen_id=origen.id,
        cuenta_origen_saldo_actual=origen_post,
        cuenta_destino_id=destino.id,
        cuenta_destino_saldo_actual=destino_post,
        movimiento_salida=_mov_tesoreria_to_out(
            mov_salida,
            cuenta_nombre=origen.nombre,
            usuario_nombre=user.nombre_completo,
        ),
        movimiento_entrada=_mov_tesoreria_to_out(
            mov_entrada,
            cuenta_nombre=destino.nombre,
            usuario_nombre=user.nombre_completo,
        ),
    )


async def conciliar_movimiento_tesoreria_service(
    db: AsyncSession,
    user: AuthContext,
    movimiento_id: UUID,
    payload: ConciliarMovimientoRequest,
    request: Request | None = None,
) -> MovimientoTesoreriaOut:
    mov = (
        await db.execute(
            select(MovimientoTesoreria)
            .where(
                MovimientoTesoreria.id == movimiento_id,
                MovimientoTesoreria.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if mov is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Movimiento de tesorería no encontrado.",
        )

    if mov.sucursal_id is not None:
        resolve_branch_scope(user, mov.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER puede conciliar movimientos de cuentas corporativas globales.",
        )

    prev_state = {
        "estado_conciliacion": mov.estado_conciliacion,
        "conciliado_por_id": str(mov.conciliado_por_id)
        if mov.conciliado_por_id
        else None,
        "fecha_conciliacion": mov.fecha_conciliacion.isoformat()
        if mov.fecha_conciliacion
        else None,
    }

    now = datetime.now(timezone.utc)
    # Solo se actualizan los 3 campos permitidos por tg_enforce_tesoreria_immutability (RN-08)
    mov.estado_conciliacion = payload.estado_conciliacion
    if payload.estado_conciliacion == "CONCILIADO":
        mov.conciliado_por_id = user.usuario_id
        mov.fecha_conciliacion = now
    else:
        mov.conciliado_por_id = None
        mov.fecha_conciliacion = None

    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CONCILIAR_MOVIMIENTO",
        entidad_nombre="movimientos_tesoreria",
        entidad_id=mov.id,
        descripcion_legible=(
            f"Conciliación de movimiento {mov.id} actualizada a '{mov.estado_conciliacion}'."
        ),
        datos_previos=prev_state,
        datos_nuevos={
            "estado_conciliacion": mov.estado_conciliacion,
            "conciliado_por_id": str(mov.conciliado_por_id)
            if mov.conciliado_por_id
            else None,
            "fecha_conciliacion": mov.fecha_conciliacion.isoformat()
            if mov.fecha_conciliacion
            else None,
        },
        sucursal_id=mov.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(mov)
    return _mov_tesoreria_to_out(
        mov,
        conciliado_por_nombre=(
            user.nombre_completo if mov.estado_conciliacion == "CONCILIADO" else None
        ),
    )


# =============================================================================
# 5. CARTERA CxC Y OBLIGACIONES CxP (/api/v1/tesoreria/cuentas-cobrar-pagar)
# =============================================================================
async def list_cuentas_cobrar_pagar_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    tipo: str | None = None,
    sucursal_id: UUID | None = None,
    estado: str | None = None,
    moneda: str | None = None,
    cliente_id: UUID | None = None,
    proveedor_id: UUID | None = None,
    desde: date | datetime | None = None,
    hasta: date | datetime | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[CuentaCobrarPagarOut]:
    can_cxc = user.has_permission("tesoreria", "VER_CXC")
    can_cxp = user.has_permission("tesoreria", "VER_CXP")

    tipo_norm = tipo.strip().upper() if tipo and tipo.strip() else None
    if tipo_norm is not None:
        if tipo_norm not in {"POR_COBRAR", "POR_PAGAR"}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="tipo inválido. Debe ser 'POR_COBRAR' o 'POR_PAGAR'.",
            )
        if tipo_norm == "POR_COBRAR" and not can_cxc:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso insuficiente: se requiere 'tesoreria.VER_CXC'.",
            )
        if tipo_norm == "POR_PAGAR" and not can_cxp:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso insuficiente: se requiere 'tesoreria.VER_CXP'.",
            )
    else:
        if not can_cxc and not can_cxp:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso insuficiente: se requiere 'tesoreria.VER_CXC' o 'tesoreria.VER_CXP'.",
            )

    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [CuentaCobrarPagar.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(CuentaCobrarPagar.sucursal_id == scoped_branch)

    if tipo_norm is not None:
        filters.append(CuentaCobrarPagar.tipo == tipo_norm)
    elif can_cxc and not can_cxp:
        filters.append(CuentaCobrarPagar.tipo == "POR_COBRAR")
    elif can_cxp and not can_cxc:
        filters.append(CuentaCobrarPagar.tipo == "POR_PAGAR")

    if estado and estado.strip():
        filters.append(CuentaCobrarPagar.estado == estado.strip().upper())
    if moneda and moneda.strip():
        mon = moneda.strip().upper()
        if mon not in VALID_MONEDAS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Moneda inválida. Solo se permiten 'PEN' o 'USD'.",
            )
        filters.append(CuentaCobrarPagar.moneda == mon)
    if cliente_id is not None:
        filters.append(CuentaCobrarPagar.cliente_id == cliente_id)
    if proveedor_id is not None:
        filters.append(CuentaCobrarPagar.proveedor_id == proveedor_id)
    if desde is not None:
        desde_date = desde.date() if isinstance(desde, datetime) else desde
        filters.append(CuentaCobrarPagar.fecha_emision >= desde_date)
    if hasta is not None:
        hasta_date = hasta.date() if isinstance(hasta, datetime) else hasta
        filters.append(CuentaCobrarPagar.fecha_emision <= hasta_date)
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                CuentaCobrarPagar.tercero_nombre.ilike(term),
                CuentaCobrarPagar.tercero_documento.ilike(term),
                CuentaCobrarPagar.comprobante_referencia.ilike(term),
                CuentaCobrarPagar.concepto.ilike(term),
            )
        )

    total = int(
        (
            await db.execute(select(func.count(CuentaCobrarPagar.id)).where(*filters))
        ).scalar_one()
        or 0
    )

    stmt = (
        select(
            CuentaCobrarPagar,
            Sucursal.nombre.label("sucursal_nombre"),
            Cliente.nombres_razon_social.label("cliente_nombre"),
            Proveedor.razon_social.label("proveedor_nombre"),
        )
        .outerjoin(Sucursal, Sucursal.id == CuentaCobrarPagar.sucursal_id)
        .outerjoin(Cliente, Cliente.id == CuentaCobrarPagar.cliente_id)
        .outerjoin(Proveedor, Proveedor.id == CuentaCobrarPagar.proveedor_id)
        .where(*filters)
        .order_by(
            CuentaCobrarPagar.fecha_vencimiento.asc(),
            CuentaCobrarPagar.created_at.desc(),
        )
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _ccp_to_out(
            ccp,
            sucursal_nombre=suc_nom,
            cliente_nombre=cli_nom,
            proveedor_nombre=prov_nom,
        )
        for ccp, suc_nom, cli_nom, prov_nom in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def get_cuenta_cobrar_pagar_service(
    db: AsyncSession,
    user: AuthContext,
    cuenta_id: UUID,
) -> CuentaCobrarPagarDetailOut:
    row = (
        await db.execute(
            select(
                CuentaCobrarPagar,
                Sucursal.nombre.label("sucursal_nombre"),
                Cliente.nombres_razon_social.label("cliente_nombre"),
                Proveedor.razon_social.label("proveedor_nombre"),
            )
            .outerjoin(Sucursal, Sucursal.id == CuentaCobrarPagar.sucursal_id)
            .outerjoin(Cliente, Cliente.id == CuentaCobrarPagar.cliente_id)
            .outerjoin(Proveedor, Proveedor.id == CuentaCobrarPagar.proveedor_id)
            .where(
                CuentaCobrarPagar.id == cuenta_id,
                CuentaCobrarPagar.empresa_id == user.empresa_id,
            )
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cuenta por cobrar/pagar no encontrada.",
        )

    ccp, suc_nom, cli_nom, prov_nom = row
    resolve_branch_scope(user, ccp.sucursal_id)

    if ccp.tipo == "POR_COBRAR" and not user.has_permission("tesoreria", "VER_CXC"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso insuficiente: se requiere 'tesoreria.VER_CXC'.",
        )
    if ccp.tipo == "POR_PAGAR" and not user.has_permission("tesoreria", "VER_CXP"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso insuficiente: se requiere 'tesoreria.VER_CXP'.",
        )

    u_resp = aliased(Usuario)
    u_aprob = aliased(Usuario)
    abonos_rows = (
        await db.execute(
            select(
                MovimientoCuentaRendicion,
                CuentaFinanciera.nombre.label("cta_nom"),
                MetodoPago.nombre.label("mp_nom"),
                u_resp.nombres.label("r_nom"),
                u_resp.apellidos.label("r_ape"),
                u_aprob.nombres.label("a_nom"),
                u_aprob.apellidos.label("a_ape"),
            )
            .outerjoin(
                CuentaFinanciera,
                CuentaFinanciera.id == MovimientoCuentaRendicion.cuenta_financiera_id,
            )
            .outerjoin(
                MetodoPago, MetodoPago.id == MovimientoCuentaRendicion.metodo_pago_id
            )
            .outerjoin(
                u_resp, u_resp.id == MovimientoCuentaRendicion.usuario_responsable_id
            )
            .outerjoin(
                u_aprob, u_aprob.id == MovimientoCuentaRendicion.usuario_aprobador_id
            )
            .where(
                MovimientoCuentaRendicion.empresa_id == user.empresa_id,
                MovimientoCuentaRendicion.cuenta_cobrar_pagar_id == ccp.id,
            )
            .order_by(
                MovimientoCuentaRendicion.fecha_operacion.desc(),
                MovimientoCuentaRendicion.created_at.desc(),
            )
        )
    ).all()

    abonos = [
        _mcr_to_out(
            mcr,
            sucursal_nombre=suc_nom,
            cuenta_financiera_nombre=cta_nom,
            metodo_pago_nombre=mp_nom,
            usuario_responsable_nombre=_format_full_name(r_nom, r_ape),
            usuario_aprobador_nombre=_format_full_name(a_nom, a_ape),
        )
        for mcr, cta_nom, mp_nom, r_nom, r_ape, a_nom, a_ape in abonos_rows
    ]

    base = _ccp_to_out(
        ccp,
        sucursal_nombre=suc_nom,
        cliente_nombre=cli_nom,
        proveedor_nombre=prov_nom,
    )
    return CuentaCobrarPagarDetailOut(**base.model_dump(), abonos=abonos)


async def create_cxp_service(
    db: AsyncSession,
    user: AuthContext,
    payload: CuentaCobrarPagarCreateRequest,
    request: Request | None = None,
) -> CuentaCobrarPagarOut:
    target_sucursal_id, sucursal_nombre = await _resolve_required_sucursal(
        db, user, payload.sucursal_id
    )

    proveedor: Proveedor | None = None
    if payload.proveedor_id is not None:
        proveedor = (
            await db.execute(
                select(Proveedor).where(
                    Proveedor.id == payload.proveedor_id,
                    Proveedor.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if proveedor is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El proveedor indicado no existe.",
            )

    tercero_nombre = (
        payload.tercero_nombre or (proveedor.razon_social if proveedor else None)
    )
    if not tercero_nombre:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debe indicar tercero_nombre o un proveedor válido.",
        )
    tercero_documento = (
        payload.tercero_documento
        or (proveedor.numero_documento if proveedor else None)
    )

    now = datetime.now(timezone.utc)
    fecha_emision = payload.fecha_emision or now.date()
    if payload.fecha_vencimiento < fecha_emision:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="fecha_vencimiento debe ser mayor o igual a fecha_emision.",
        )

    monto_total = q2(payload.monto_total)
    subtotal_sin_igv, igv_monto = _compute_igv_breakdown(
        monto_total, payload.tiene_credito_fiscal_igv
    )

    cxp = CuentaCobrarPagar(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        venta_id=None,
        cliente_id=None,
        proveedor_id=proveedor.id if proveedor else None,
        usuario_id=user.usuario_id,
        tipo="POR_PAGAR",
        tercero_nombre=tercero_nombre[:180],
        tercero_documento=tercero_documento[:25] if tercero_documento else None,
        comprobante_referencia=payload.comprobante_referencia,
        concepto=payload.concepto,
        tiene_credito_fiscal_igv=payload.tiene_credito_fiscal_igv,
        moneda=payload.moneda,
        monto_total=monto_total,
        subtotal_sin_igv=subtotal_sin_igv,
        igv_monto=igv_monto,
        monto_pagado=ZERO_MONEY,
        saldo_pendiente=monto_total,
        cuotas_json=payload.cuotas_json or [],
        estado="PENDIENTE",
        fecha_emision=fecha_emision,
        fecha_vencimiento=payload.fecha_vencimiento,
        observaciones=payload.observaciones,
        created_at=now,
        updated_at=now,
    )
    db.add(cxp)
    await db.flush()

    ref_label = payload.comprobante_referencia or str(cxp.id)[:8]
    cal_evento = CalendarioEvento(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        creado_por_id=user.usuario_id,
        responsable_id=user.usuario_id,
        cuenta_cobrar_pagar_id=cxp.id,
        alcance="SUCURSAL",
        tipo="RECORDATORIO_CXP",
        titulo=f"Vencimiento CxP {ref_label} - {tercero_nombre}"[:180],
        descripcion=(
            f"Obligación por pagar a {tercero_nombre}: {payload.concepto} "
            f"por {payload.moneda} {monto_total} (vence {payload.fecha_vencimiento.isoformat()})."
        ),
        color="rose",
        vinculo_operativo=(payload.comprobante_referencia or str(cxp.id))[:120],
        es_automatico=True,
        todo_el_dia=True,
        completado=False,
        fecha_inicio=datetime.combine(
            payload.fecha_vencimiento, time(9, 0), tzinfo=timezone.utc
        ),
        fecha_fin=datetime.combine(
            payload.fecha_vencimiento, time(18, 0), tzinfo=timezone.utc
        ),
        created_at=now,
        updated_at=now,
    )
    db.add(cal_evento)
    await db.flush()

    audit_new = _model_to_dict(cxp)
    audit_new["calendario_evento_id"] = str(cal_evento.id)

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CREAR_CXP",
        entidad_nombre="cuenta_cobrar_pagar",
        entidad_id=cxp.id,
        descripcion_legible=(
            f"Registro de obligación CxP para '{cxp.tercero_nombre}' "
            f"por {cxp.moneda} {cxp.monto_total} (vence {cxp.fecha_vencimiento})."
        ),
        datos_nuevos=audit_new,
        sucursal_id=target_sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(cxp)
    return _ccp_to_out(
        cxp,
        sucursal_nombre=sucursal_nombre,
        proveedor_nombre=proveedor.razon_social if proveedor else None,
    )


async def registrar_abono_cuenta_service(
    db: AsyncSession,
    user: AuthContext,
    cuenta_id: UUID,
    payload: AbonoCuentaCreateRequest,
    request: Request | None = None,
) -> AbonoCuentaResultOut:
    ccp = (
        await db.execute(
            select(CuentaCobrarPagar)
            .where(
                CuentaCobrarPagar.id == cuenta_id,
                CuentaCobrarPagar.empresa_id == user.empresa_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if ccp is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cuenta por cobrar/pagar no encontrada.",
        )

    resolve_branch_scope(user, ccp.sucursal_id)

    is_cxc = ccp.tipo == "POR_COBRAR"
    required_action = "COBRAR_CXC" if is_cxc else "PAGAR_CXP"
    if not user.has_permission("tesoreria", required_action):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permiso insuficiente: se requiere 'tesoreria.{required_action}'.",
        )

    if ccp.estado in {"PAGADO", "ANULADO"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La cuenta se encuentra en estado '{ccp.estado}' y no admite nuevos abonos.",
        )

    monto = q2(payload.monto)
    saldo_pendiente_actual = q2(ccp.saldo_pendiente)
    if monto > saldo_pendiente_actual:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"El monto del abono ({ccp.moneda} {monto}) excede el saldo pendiente "
                f"({ccp.moneda} {saldo_pendiente_actual})."
            ),
        )

    metodo = (
        await db.execute(
            select(MetodoPago).where(
                MetodoPago.id == payload.metodo_pago_id,
                MetodoPago.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if metodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El método de pago indicado no existe.",
        )
    if not metodo.activo:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El método de pago '{metodo.nombre}' se encuentra inactivo.",
        )

    now = datetime.now(timezone.utc)
    moneda_ccp = _normalize_moneda(ccp.moneda)
    prev_ccp = _model_to_dict(ccp)

    mov_tesoreria: MovimientoTesoreria | None = None
    cuenta_fin: CuentaFinanciera | None = None
    caja_sesion: CajaSesion | None = None

    concepto_abono = (
        payload.concepto
        or f"{'Abono CxC' if is_cxc else 'Pago CxP'} {ccp.comprobante_referencia or ccp.tercero_nombre}"
    )[:240]

    # Enrutamiento de liquidez (RN-07)
    if metodo.es_efectivo:
        if moneda_ccp != "PEN":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Los cobros/pagos en efectivo mediante sesión de caja operan únicamente en moneda PEN.",
            )

        _, header_terminal_id, _ = _extract_client_metadata(request)
        effective_terminal = payload.terminal_id or header_terminal_id
        if not effective_terminal:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Debe indicar terminal_id (body o header X-Terminal-Id) para operar en efectivo.",
            )

        caja_filters: list[Any] = [
            CajaSesion.empresa_id == user.empresa_id,
            CajaSesion.sucursal_id == ccp.sucursal_id,
            CajaSesion.estado == "ABIERTA",
        ]
        if payload.caja_sesion_id is not None:
            caja_filters.append(CajaSesion.id == payload.caja_sesion_id)
        else:
            caja_filters.append(CajaSesion.usuario_id == user.usuario_id)

        caja_sesion = (
            await db.execute(select(CajaSesion).where(*caja_filters).with_for_update())
        ).scalar_one_or_none()
        if caja_sesion is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "No existe una sesión de caja ABIERTA del usuario en esta sucursal "
                    "para registrar el movimiento en efectivo."
                ),
            )
        if not user.is_master_scope and caja_sesion.usuario_id != user.usuario_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La sesión de caja abierta pertenece a otro usuario.",
            )
        if caja_sesion.terminal_id != effective_terminal:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Terminal no coincide: turno abierto en '{caja_sesion.terminal_id}', "
                    f"solicitud recibida desde '{effective_terminal}'."
                ),
            )

        esperado_actual = q2(caja_sesion.monto_esperado)
        if is_cxc:
            caja_sesion.total_ingresos_manuales = q2(
                Decimal(str(caja_sesion.total_ingresos_manuales)) + monto
            )
            caja_sesion.monto_esperado = q2(esperado_actual + monto)
            caja_mov_tipo = "INGRESO"
        else:
            if esperado_actual < monto:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Saldo insuficiente en caja abierta: disponible S/ {esperado_actual}, "
                        f"solicitado S/ {monto}."
                    ),
                )
            caja_sesion.total_egresos_manuales = q2(
                Decimal(str(caja_sesion.total_egresos_manuales)) + monto
            )
            caja_sesion.monto_esperado = q2(esperado_actual - monto)
            caja_mov_tipo = "EGRESO"

        updated_movs = list(caja_sesion.movimientos_caja_json or [])
        updated_movs.append(
            {
                "id": str(uuid4()),
                "tipo": caja_mov_tipo,
                "origen": "ABONO_CXC" if is_cxc else "PAGO_CXP",
                "cuenta_cobrar_pagar_id": str(ccp.id),
                "monto": float(monto),
                "motivo": concepto_abono,
                "referencia": payload.referencia_documento or ccp.comprobante_referencia,
                "terminal_id": effective_terminal,
                "usuario_id": str(user.usuario_id),
                "usuario_nombre": user.nombre_completo,
                "fecha": now.isoformat(),
            }
        )
        caja_sesion.movimientos_caja_json = updated_movs
        caja_sesion.updated_at = now
        # RN-07: Efectivo NO escribe en movimientos_tesoreria
    else:
        resolved_cuenta_id: UUID | None = None
        if payload.cuenta_financiera_id is not None:
            resolved_cuenta_id = payload.cuenta_financiera_id
        elif metodo.modo_enrutamiento == "CUENTA_CORPORATIVA":
            resolved_cuenta_id = metodo.cuenta_corporativa_id
        elif metodo.modo_enrutamiento == "CUENTA_POR_SUCURSAL":
            mapeo = metodo.mapeo_sucursales_json or {}
            mapped_val = mapeo.get(str(ccp.sucursal_id))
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
                    f"El método de pago '{metodo.nombre}' no tiene una cuenta financiera "
                    f"configurada para esta sucursal. Indique cuenta_financiera_id."
                ),
            )

        cuenta_fin = (
            await db.execute(
                select(CuentaFinanciera)
                .where(
                    CuentaFinanciera.id == resolved_cuenta_id,
                    CuentaFinanciera.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if cuenta_fin is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La cuenta financiera indicada no existe.",
            )
        if not cuenta_fin.activa:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"La cuenta financiera '{cuenta_fin.nombre}' se encuentra inactiva.",
            )
        if not cuenta_fin.es_corporativa and cuenta_fin.sucursal_id != ccp.sucursal_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La cuenta financiera pertenece a otra sucursal.",
            )

        moneda_cta = _normalize_moneda(cuenta_fin.moneda)
        if moneda_cta != moneda_ccp:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"Moneda incompatible: la obligación está en {moneda_ccp} "
                    f"y la cuenta '{cuenta_fin.nombre}' está en {moneda_cta}."
                ),
            )

        saldo_ant = q2(cuenta_fin.saldo_actual)
        if is_cxc:
            saldo_post = q2(saldo_ant + monto)
            mov_tipo = "INGRESO"
            origen_mod = "CXC"
        else:
            if not cuenta_fin.permite_sobregiro and saldo_ant < monto:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Saldo insuficiente en cuenta '{cuenta_fin.nombre}': disponible "
                        f"{moneda_cta} {saldo_ant}, solicitado {moneda_cta} {monto}."
                    ),
                )
            saldo_post = q2(saldo_ant - monto)
            mov_tipo = "EGRESO"
            origen_mod = "CXP"

        cuenta_fin.saldo_actual = saldo_post
        cuenta_fin.updated_at = now

        mov_tesoreria = MovimientoTesoreria(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=ccp.sucursal_id,
            cuenta_id=cuenta_fin.id,
            metodo_pago_id=metodo.id,
            usuario_id=user.usuario_id,
            tipo=mov_tipo,
            origen_modulo=origen_mod,
            moneda=moneda_ccp,
            monto=monto,
            saldo_anterior=saldo_ant,
            saldo_posterior=saldo_post,
            referencia_documento=payload.referencia_documento
            or ccp.comprobante_referencia,
            concepto=concepto_abono,
            estado_conciliacion="POR_CONCILIAR",
            fecha=now,
            created_at=now,
        )
        db.add(mov_tesoreria)
        await db.flush()

    sub_mcr, igv_mcr = _compute_igv_breakdown(monto, ccp.tiene_credito_fiscal_igv)
    mcr = MovimientoCuentaRendicion(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=ccp.sucursal_id,
        tipo_registro="ABONO_CXC" if is_cxc else "PAGO_CXP",
        cuenta_cobrar_pagar_id=ccp.id,
        cuenta_financiera_id=cuenta_fin.id if cuenta_fin else None,
        movimiento_tesoreria_id=mov_tesoreria.id if mov_tesoreria else None,
        caja_sesion_id=caja_sesion.id if caja_sesion else None,
        metodo_pago_id=metodo.id,
        usuario_responsable_id=user.usuario_id,
        usuario_aprobador_id=user.usuario_id,
        categoria_gasto=None,
        concepto=concepto_abono,
        comprobante_referencia=payload.referencia_documento
        or ccp.comprobante_referencia,
        moneda=moneda_ccp,
        tiene_credito_fiscal_igv=ccp.tiene_credito_fiscal_igv,
        subtotal_sin_igv=sub_mcr,
        monto_igv=igv_mcr,
        monto=monto,
        estado="APLICADO",
        observaciones=payload.observaciones,
        fecha_operacion=now,
        fecha_resolucion=now,
        created_at=now,
        updated_at=now,
    )
    db.add(mcr)

    nuevo_pagado = q2(Decimal(str(ccp.monto_pagado)) + monto)
    nuevo_saldo = q2(Decimal(str(ccp.monto_total)) - nuevo_pagado)
    ccp.monto_pagado = nuevo_pagado
    ccp.saldo_pendiente = nuevo_saldo
    ccp.estado = "PAGADO" if nuevo_saldo == ZERO_MONEY else "PARCIAL"
    ccp.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="COBRAR_CXC" if is_cxc else "PAGAR_CXP",
        entidad_nombre="cuenta_cobrar_pagar",
        entidad_id=ccp.id,
        descripcion_legible=(
            f"{'Cobro CxC' if is_cxc else 'Pago CxP'} de {moneda_ccp} {monto} "
            f"a '{ccp.tercero_nombre}' vía '{metodo.nombre}' (nuevo saldo: {moneda_ccp} {nuevo_saldo})."
        ),
        datos_previos=prev_ccp,
        datos_nuevos={
            "cuenta": _model_to_dict(ccp),
            "abono_id": str(mcr.id),
            "movimiento_tesoreria_id": str(mov_tesoreria.id) if mov_tesoreria else None,
            "caja_sesion_id": str(caja_sesion.id) if caja_sesion else None,
        },
        sucursal_id=ccp.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(ccp)
    await db.refresh(mcr)

    return AbonoCuentaResultOut(
        abono=_mcr_to_out(
            mcr,
            cuenta_financiera_nombre=cuenta_fin.nombre if cuenta_fin else None,
            metodo_pago_nombre=metodo.nombre,
            usuario_responsable_nombre=user.nombre_completo,
            usuario_aprobador_nombre=user.nombre_completo,
        ),
        cuenta=_ccp_to_out(ccp),
        movimiento_tesoreria_id=mov_tesoreria.id if mov_tesoreria else None,
        caja_sesion_id=caja_sesion.id if caja_sesion else None,
    )


# =============================================================================
# 6. RENDICIONES DE GASTOS (/api/v1/tesoreria/rendiciones)
# =============================================================================
async def list_rendiciones_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    estado: str | None = None,
    categoria_gasto: str | None = None,
    moneda: str | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[MovimientoCuentaRendicionOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [
        MovimientoCuentaRendicion.empresa_id == user.empresa_id,
        MovimientoCuentaRendicion.tipo_registro == "RENDICION_GASTO",
    ]
    if scoped_branch is not None:
        filters.append(MovimientoCuentaRendicion.sucursal_id == scoped_branch)
    if estado and estado.strip():
        filters.append(MovimientoCuentaRendicion.estado == estado.strip().upper())
    if categoria_gasto and categoria_gasto.strip():
        filters.append(
            MovimientoCuentaRendicion.categoria_gasto == categoria_gasto.strip().upper()
        )
    if moneda and moneda.strip():
        mon = moneda.strip().upper()
        if mon not in VALID_MONEDAS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Moneda inválida. Solo se permiten 'PEN' o 'USD'.",
            )
        filters.append(MovimientoCuentaRendicion.moneda == mon)

    desde_dt = _normalize_date_bound(desde, end_of_day=False)
    hasta_dt = _normalize_date_bound(hasta, end_of_day=True)
    if desde_dt is not None:
        filters.append(MovimientoCuentaRendicion.fecha_operacion >= desde_dt)
    if hasta_dt is not None:
        filters.append(MovimientoCuentaRendicion.fecha_operacion <= hasta_dt)
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                MovimientoCuentaRendicion.concepto.ilike(term),
                MovimientoCuentaRendicion.comprobante_referencia.ilike(term),
                MovimientoCuentaRendicion.observaciones.ilike(term),
            )
        )

    total = int(
        (
            await db.execute(
                select(func.count(MovimientoCuentaRendicion.id)).where(*filters)
            )
        ).scalar_one()
        or 0
    )

    u_resp = aliased(Usuario)
    u_aprob = aliased(Usuario)
    stmt = (
        select(
            MovimientoCuentaRendicion,
            Sucursal.nombre.label("suc_nom"),
            CuentaFinanciera.nombre.label("cta_nom"),
            MetodoPago.nombre.label("mp_nom"),
            u_resp.nombres.label("r_nom"),
            u_resp.apellidos.label("r_ape"),
            u_aprob.nombres.label("a_nom"),
            u_aprob.apellidos.label("a_ape"),
        )
        .outerjoin(Sucursal, Sucursal.id == MovimientoCuentaRendicion.sucursal_id)
        .outerjoin(
            CuentaFinanciera,
            CuentaFinanciera.id == MovimientoCuentaRendicion.cuenta_financiera_id,
        )
        .outerjoin(
            MetodoPago, MetodoPago.id == MovimientoCuentaRendicion.metodo_pago_id
        )
        .outerjoin(
            u_resp, u_resp.id == MovimientoCuentaRendicion.usuario_responsable_id
        )
        .outerjoin(
            u_aprob, u_aprob.id == MovimientoCuentaRendicion.usuario_aprobador_id
        )
        .where(*filters)
        .order_by(
            MovimientoCuentaRendicion.fecha_operacion.desc(),
            MovimientoCuentaRendicion.created_at.desc(),
        )
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [
        _mcr_to_out(
            mcr,
            sucursal_nombre=suc_nom,
            cuenta_financiera_nombre=cta_nom,
            metodo_pago_nombre=mp_nom,
            usuario_responsable_nombre=_format_full_name(r_nom, r_ape),
            usuario_aprobador_nombre=_format_full_name(a_nom, a_ape),
        )
        for mcr, suc_nom, cta_nom, mp_nom, r_nom, r_ape, a_nom, a_ape in rows
    ]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_rendicion_service(
    db: AsyncSession,
    user: AuthContext,
    payload: RendicionCreateRequest,
    request: Request | None = None,
) -> MovimientoCuentaRendicionOut:
    target_sucursal_id, sucursal_nombre = await _resolve_required_sucursal(
        db, user, payload.sucursal_id
    )

    metodo_nombre: str | None = None
    if payload.metodo_pago_id is not None:
        metodo = (
            await db.execute(
                select(MetodoPago).where(
                    MetodoPago.id == payload.metodo_pago_id,
                    MetodoPago.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if metodo is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El método de pago indicado no existe.",
            )
        metodo_nombre = metodo.nombre

    now = datetime.now(timezone.utc)
    monto = q2(payload.monto)
    subtotal = q2(
        payload.subtotal_sin_igv
        if payload.subtotal_sin_igv is not None
        else monto
    )
    igv = q2(payload.monto_igv if payload.monto_igv is not None else ZERO_MONEY)

    rend = MovimientoCuentaRendicion(
        id=uuid4(),
        empresa_id=user.empresa_id,
        sucursal_id=target_sucursal_id,
        tipo_registro="RENDICION_GASTO",
        cuenta_cobrar_pagar_id=None,
        cuenta_financiera_id=None,
        movimiento_tesoreria_id=None,
        caja_sesion_id=None,
        metodo_pago_id=payload.metodo_pago_id,
        usuario_responsable_id=user.usuario_id,
        usuario_aprobador_id=None,
        categoria_gasto=payload.categoria_gasto,
        concepto=payload.concepto,
        comprobante_referencia=payload.comprobante_referencia,
        moneda=payload.moneda,
        tiene_credito_fiscal_igv=payload.tiene_credito_fiscal_igv,
        subtotal_sin_igv=subtotal,
        monto_igv=igv,
        monto=monto,
        estado="PENDIENTE_APROBACION",
        observaciones=payload.observaciones,
        fecha_operacion=now,
        created_at=now,
        updated_at=now,
    )
    db.add(rend)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="CREAR_RENDICION",
        entidad_nombre="movimiento_cuenta_rendicion",
        entidad_id=rend.id,
        descripcion_legible=(
            f"Rendición de gasto [{rend.categoria_gasto}] por {rend.moneda} {rend.monto}: "
            f"{rend.concepto} (PENDIENTE_APROBACION)."
        ),
        datos_nuevos=_model_to_dict(rend),
        sucursal_id=target_sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(rend)
    return _mcr_to_out(
        rend,
        sucursal_nombre=sucursal_nombre,
        metodo_pago_nombre=metodo_nombre,
        usuario_responsable_nombre=user.nombre_completo,
    )


async def aprobar_rendicion_service(
    db: AsyncSession,
    user: AuthContext,
    rendicion_id: UUID,
    payload: RendicionAprobarRequest,
    request: Request | None = None,
) -> MovimientoCuentaRendicionOut:
    rend = (
        await db.execute(
            select(MovimientoCuentaRendicion)
            .where(
                MovimientoCuentaRendicion.id == rendicion_id,
                MovimientoCuentaRendicion.empresa_id == user.empresa_id,
                MovimientoCuentaRendicion.tipo_registro == "RENDICION_GASTO",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if rend is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rendición de gasto no encontrada.",
        )

    resolve_branch_scope(user, rend.sucursal_id)

    if rend.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Solo se pueden aprobar rendiciones en estado PENDIENTE_APROBACION "
                f"(actual: {rend.estado})."
            ),
        )

    metodo_nombre: str | None = None
    if payload.metodo_pago_id is not None:
        metodo = (
            await db.execute(
                select(MetodoPago).where(
                    MetodoPago.id == payload.metodo_pago_id,
                    MetodoPago.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if metodo is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El método de pago indicado no existe.",
            )
        if not metodo.activo:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"El método de pago '{metodo.nombre}' se encuentra inactivo.",
            )
        metodo_nombre = metodo.nombre

    prev_snapshot = _model_to_dict(rend)
    now = datetime.now(timezone.utc)
    monto = q2(rend.monto)
    moneda_rend = _normalize_moneda(rend.moneda)

    cuenta_fin: CuentaFinanciera | None = None
    mov_tesoreria: MovimientoTesoreria | None = None
    caja_sesion: CajaSesion | None = None

    if payload.cuenta_financiera_id is not None:
        cuenta_fin = (
            await db.execute(
                select(CuentaFinanciera)
                .where(
                    CuentaFinanciera.id == payload.cuenta_financiera_id,
                    CuentaFinanciera.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if cuenta_fin is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La cuenta financiera indicada no existe.",
            )
        if not cuenta_fin.activa:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"La cuenta financiera '{cuenta_fin.nombre}' se encuentra inactiva.",
            )
        if not cuenta_fin.es_corporativa and cuenta_fin.sucursal_id != rend.sucursal_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La cuenta financiera pertenece a otra sucursal.",
            )

        moneda_cta = _normalize_moneda(cuenta_fin.moneda)
        if moneda_cta != moneda_rend:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"Moneda incompatible: la rendición está en {moneda_rend} "
                    f"y la cuenta '{cuenta_fin.nombre}' está en {moneda_cta}."
                ),
            )

        saldo_ant = q2(cuenta_fin.saldo_actual)
        if not cuenta_fin.permite_sobregiro and saldo_ant < monto:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Saldo insuficiente en cuenta '{cuenta_fin.nombre}': disponible "
                    f"{moneda_cta} {saldo_ant}, solicitado {moneda_cta} {monto}."
                ),
            )
        saldo_post = q2(saldo_ant - monto)
        cuenta_fin.saldo_actual = saldo_post
        cuenta_fin.updated_at = now

        mov_tesoreria = MovimientoTesoreria(
            id=uuid4(),
            empresa_id=user.empresa_id,
            sucursal_id=rend.sucursal_id,
            cuenta_id=cuenta_fin.id,
            metodo_pago_id=payload.metodo_pago_id or rend.metodo_pago_id,
            usuario_id=user.usuario_id,
            tipo="EGRESO",
            origen_modulo="RENDICION",
            moneda=moneda_rend,
            monto=monto,
            saldo_anterior=saldo_ant,
            saldo_posterior=saldo_post,
            referencia_documento=payload.referencia_documento
            or rend.comprobante_referencia,
            concepto=f"Desembolso rendición [{rend.categoria_gasto}]: {rend.concepto}"[
                :240
            ],
            estado_conciliacion="POR_CONCILIAR",
            fecha=now,
            created_at=now,
        )
        db.add(mov_tesoreria)
        await db.flush()

        rend.cuenta_financiera_id = cuenta_fin.id
        rend.movimiento_tesoreria_id = mov_tesoreria.id
        rend.caja_sesion_id = None
    else:
        assert payload.caja_sesion_id is not None
        if moneda_rend != "PEN":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="El desembolso de rendiciones desde caja en efectivo opera únicamente en PEN.",
            )

        _, header_terminal_id, _ = _extract_client_metadata(request)
        effective_terminal = payload.terminal_id or header_terminal_id
        if not effective_terminal:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Debe indicar terminal_id (body o header X-Terminal-Id) para desembolsar en efectivo.",
            )

        caja_sesion = (
            await db.execute(
                select(CajaSesion)
                .where(
                    CajaSesion.id == payload.caja_sesion_id,
                    CajaSesion.empresa_id == user.empresa_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if caja_sesion is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Sesión de caja no encontrada.",
            )
        if caja_sesion.sucursal_id != rend.sucursal_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La sesión de caja pertenece a otra sucursal.",
            )
        if caja_sesion.estado != "ABIERTA":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"La sesión de caja debe estar ABIERTA (actual: {caja_sesion.estado}).",
            )
        if caja_sesion.terminal_id != effective_terminal:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Terminal no coincide: turno abierto en '{caja_sesion.terminal_id}', "
                    f"solicitud recibida desde '{effective_terminal}'."
                ),
            )

        esperado_actual = q2(caja_sesion.monto_esperado)
        if esperado_actual < monto:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Saldo insuficiente en caja abierta: disponible S/ {esperado_actual}, "
                    f"solicitado S/ {monto}."
                ),
            )

        caja_sesion.total_egresos_manuales = q2(
            Decimal(str(caja_sesion.total_egresos_manuales)) + monto
        )
        caja_sesion.monto_esperado = q2(esperado_actual - monto)
        updated_movs = list(caja_sesion.movimientos_caja_json or [])
        updated_movs.append(
            {
                "id": str(uuid4()),
                "tipo": "EGRESO",
                "origen": "RENDICION_GASTO",
                "rendicion_id": str(rend.id),
                "categoria_gasto": rend.categoria_gasto,
                "monto": float(monto),
                "motivo": rend.concepto,
                "referencia": payload.referencia_documento
                or rend.comprobante_referencia,
                "terminal_id": effective_terminal,
                "usuario_id": str(user.usuario_id),
                "usuario_nombre": user.nombre_completo,
                "fecha": now.isoformat(),
            }
        )
        caja_sesion.movimientos_caja_json = updated_movs
        caja_sesion.updated_at = now

        # RN-07: Desembolso en efectivo no duplica en movimientos_tesoreria
        rend.caja_sesion_id = caja_sesion.id
        rend.cuenta_financiera_id = None
        rend.movimiento_tesoreria_id = None

    if payload.metodo_pago_id is not None:
        rend.metodo_pago_id = payload.metodo_pago_id
    if payload.observaciones:
        rend.observaciones = (
            f"{rend.observaciones} | {payload.observaciones}"
            if rend.observaciones
            else payload.observaciones
        )
    rend.estado = "APROBADO"
    rend.usuario_aprobador_id = user.usuario_id
    rend.fecha_resolucion = now
    rend.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="APROBAR_RENDICION",
        entidad_nombre="movimiento_cuenta_rendicion",
        entidad_id=rend.id,
        descripcion_legible=(
            f"Aprobación y desembolso de rendición [{rend.categoria_gasto}] por "
            f"{moneda_rend} {monto} ({'cuenta ' + cuenta_fin.nombre if cuenta_fin else 'caja ' + str(caja_sesion.id if caja_sesion else '')})."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(rend),
        sucursal_id=rend.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(rend)
    return _mcr_to_out(
        rend,
        cuenta_financiera_nombre=cuenta_fin.nombre if cuenta_fin else None,
        metodo_pago_nombre=metodo_nombre,
        usuario_aprobador_nombre=user.nombre_completo,
    )


async def rechazar_rendicion_service(
    db: AsyncSession,
    user: AuthContext,
    rendicion_id: UUID,
    payload: RendicionRechazarRequest,
    request: Request | None = None,
) -> MovimientoCuentaRendicionOut:
    rend = (
        await db.execute(
            select(MovimientoCuentaRendicion)
            .where(
                MovimientoCuentaRendicion.id == rendicion_id,
                MovimientoCuentaRendicion.empresa_id == user.empresa_id,
                MovimientoCuentaRendicion.tipo_registro == "RENDICION_GASTO",
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if rend is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rendición de gasto no encontrada.",
        )

    resolve_branch_scope(user, rend.sucursal_id)

    if rend.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Solo se pueden rechazar rendiciones en estado PENDIENTE_APROBACION "
                f"(actual: {rend.estado})."
            ),
        )

    prev_snapshot = _model_to_dict(rend)
    now = datetime.now(timezone.utc)
    rend.estado = "RECHAZADO"
    rend.motivo_rechazo = payload.motivo_rechazo
    rend.usuario_aprobador_id = user.usuario_id
    rend.fecha_resolucion = now
    rend.updated_at = now
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="tesoreria",
        tipo_accion="RECHAZAR_RENDICION",
        entidad_nombre="movimiento_cuenta_rendicion",
        entidad_id=rend.id,
        descripcion_legible=(
            f"Rechazo de rendición [{rend.categoria_gasto}] por {rend.moneda} {rend.monto}: "
            f"{payload.motivo_rechazo}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(rend),
        sucursal_id=rend.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(rend)
    return _mcr_to_out(rend, usuario_aprobador_nombre=user.nombre_completo)
