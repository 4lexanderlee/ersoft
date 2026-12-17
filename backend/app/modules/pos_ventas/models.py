from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CHAR,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

# Importar modelos base de dominios previos para asegurar registro en Base.metadata
import app.modules.catalogo.models  # noqa: F401
import app.modules.iam_empresa.models  # noqa: F401
import app.modules.logistica.models  # noqa: F401


class Promocion(Base):
    __tablename__ = "promocion"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="CASCADE"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="CASCADE"),
        nullable=True,
    )
    producto_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.producto.id", ondelete="CASCADE"),
        nullable=True,
    )
    servicio_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.servicio.id", ondelete="CASCADE"),
        nullable=True,
    )
    categoria_nodo_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.categoria_nodo.id", ondelete="CASCADE"),
        nullable=True,
    )
    codigo: Mapped[str | None] = mapped_column(String(40), nullable=True)
    nombre: Mapped[str] = mapped_column(String(120), nullable=False)
    descripcion: Mapped[str | None] = mapped_column(Text, nullable=True)
    tipo: Mapped[str] = mapped_column(
        String(24), nullable=False, default="PORCENTAJE"
    )
    valor_tipo: Mapped[str] = mapped_column(String(10), nullable=False, default="%")
    valor: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    aplica_a: Mapped[str] = mapped_column(
        String(24), nullable=False, default="CATALOGO"
    )
    compra_minima: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    reglas_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    prioridad: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    vigencia_desde: Mapped[date] = mapped_column(
        Date, nullable=False, server_default=func.current_date()
    )
    vigencia_hasta: Mapped[date | None] = mapped_column(Date, nullable=True)
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Cliente(Base):
    __tablename__ = "cliente"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="SET NULL"),
        nullable=True,
    )
    tipo_documento_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.tipo_documento.id", ondelete="RESTRICT"),
        nullable=False,
    )
    numero_documento: Mapped[str] = mapped_column(String(20), nullable=False)
    nombres_razon_social: Mapped[str] = mapped_column(String(180), nullable=False)
    apellidos_nombre_comercial: Mapped[str | None] = mapped_column(
        String(180), nullable=True
    )
    direccion: Mapped[str | None] = mapped_column(String(220), nullable=True)
    ubigeo: Mapped[str | None] = mapped_column(CHAR(6), nullable=True)
    email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    telefono: Mapped[str | None] = mapped_column(String(25), nullable=True)
    segmento: Mapped[str] = mapped_column(
        String(30), nullable=False, default="NUEVO"
    )
    limite_credito: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CajaSesion(Base):
    __tablename__ = "caja_sesion"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=False,
    )
    usuario_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=False,
    )
    usuario_cierre_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    codigo_turno: Mapped[str | None] = mapped_column(String(40), nullable=True)
    estado: Mapped[str] = mapped_column(
        String(20), nullable=False, default="ABIERTA"
    )
    terminal_id: Mapped[str] = mapped_column(String(80), nullable=False)
    ip_apertura: Mapped[str | None] = mapped_column(String(64), nullable=True)
    navegador_so: Mapped[str | None] = mapped_column(String(120), nullable=True)
    terminal_cierre_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ip_cierre: Mapped[str | None] = mapped_column(String(64), nullable=True)
    monto_apertura: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    total_ventas_efectivo: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    total_ingresos_manuales: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    total_egresos_manuales: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    monto_esperado: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    monto_cierre_fisico: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    diferencia_arqueo: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    movimientos_caja_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    fecha_apertura: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    fecha_cierre: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Venta(Base):
    __tablename__ = "venta"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=False,
    )
    caja_sesion_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.caja_sesion.id", ondelete="RESTRICT"),
        nullable=True,
    )
    usuario_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=False,
    )
    cliente_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cliente.id", ondelete="RESTRICT"),
        nullable=True,
    )
    serie_comprobante_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.serie_comprobante.id", ondelete="RESTRICT"),
        nullable=False,
    )
    metodo_pago_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.metodo_pago.id", ondelete="RESTRICT"),
        nullable=True,
    )
    # FK diferido a crm_oportunidad en 2026120603_pos_tesoreria_crm.sql (evita ciclo ORM con venta_convertida_id)
    oportunidad_origen_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), nullable=True
    )
    anulado_por_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    tipo_comprobante: Mapped[str] = mapped_column(String(24), nullable=False)
    serie: Mapped[str] = mapped_column(String(8), nullable=False)
    correlativo: Mapped[int] = mapped_column(Integer, nullable=False)
    numero_comprobante: Mapped[str] = mapped_column(String(24), nullable=False)
    condicion_pago: Mapped[str] = mapped_column(
        String(16), nullable=False, default="CONTADO"
    )
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    tipo_cambio: Mapped[Decimal] = mapped_column(
        Numeric(10, 4), nullable=False, default=Decimal("1.0000")
    )
    importe_bruto: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    descuento_total: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    subtotal_sin_igv: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    porcentaje_igv: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=Decimal("18.00")
    )
    igv_total: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    total: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    adelanto_pagado: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    referencia_pago: Mapped[str | None] = mapped_column(String(100), nullable=True)
    pagos_detalle_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    venta_al_credito_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    canal_emision: Mapped[str] = mapped_column(
        String(24), nullable=False, default="INTERNO_NV"
    )
    comprobante_externo_sunat: Mapped[str | None] = mapped_column(
        String(40), nullable=True
    )
    estado_venta: Mapped[str] = mapped_column(
        String(20), nullable=False, default="EMITIDA"
    )
    estado_sunat: Mapped[str] = mapped_column(
        String(24), nullable=False, default="NO_APLICA"
    )
    aceptada_por_sunat: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    sunat_responsecode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    sunat_description: Mapped[str | None] = mapped_column(Text, nullable=True)
    codigo_error_nubefact: Mapped[int | None] = mapped_column(
        SmallInteger, nullable=True
    )
    hash_cpe: Mapped[str | None] = mapped_column(Text, nullable=True)
    cadena_qr: Mapped[str | None] = mapped_column(Text, nullable=True)
    enlace_nubefact: Mapped[str | None] = mapped_column(Text, nullable=True)
    enlace_pdf: Mapped[str | None] = mapped_column(Text, nullable=True)
    enlace_xml: Mapped[str | None] = mapped_column(Text, nullable=True)
    enlace_cdr: Mapped[str | None] = mapped_column(Text, nullable=True)
    motivo_anulacion: Mapped[str | None] = mapped_column(Text, nullable=True)
    fecha_anulacion: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    fecha: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DetalleVenta(Base):
    __tablename__ = "detalle_venta"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    venta_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.venta.id", ondelete="CASCADE"),
        nullable=False,
    )
    tipo_item: Mapped[str] = mapped_column(String(16), nullable=False)
    producto_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.producto.id", ondelete="RESTRICT"),
        nullable=True,
    )
    variante_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.producto_variante.id", ondelete="RESTRICT"),
        nullable=True,
    )
    servicio_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.servicio.id", ondelete="RESTRICT"),
        nullable=True,
    )
    almacen_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.almacen.id", ondelete="RESTRICT"),
        nullable=True,
    )
    lote_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.lote.id", ondelete="RESTRICT"),
        nullable=True,
    )
    promocion_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.promocion.id", ondelete="SET NULL"),
        nullable=True,
    )
    unidad_medida_sunat: Mapped[str] = mapped_column(
        String(10), nullable=False, default="NIU"
    )
    codigo_item: Mapped[str | None] = mapped_column(String(60), nullable=True)
    descripcion: Mapped[str] = mapped_column(String(250), nullable=False)
    codigo_afectacion_igv: Mapped[str] = mapped_column(
        String(4), nullable=False, default="10"
    )
    tipo_igv_nubefact: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=1
    )
    cantidad: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    valor_unitario_sin_igv: Mapped[Decimal] = mapped_column(
        Numeric(12, 4), nullable=False
    )
    precio_unitario_con_igv: Mapped[Decimal] = mapped_column(
        Numeric(12, 4), nullable=False
    )
    descuento_linea: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    subtotal_sin_igv: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    igv_linea: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, default=Decimal("0.00")
    )
    total_linea: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    costo_unitario_snapshot: Mapped[Decimal] = mapped_column(
        Numeric(12, 4), nullable=False, default=Decimal("0.0000")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CuentaFinanciera(Base):
    __tablename__ = "cuentas_financieras"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=True,
    )
    es_corporativa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    codigo: Mapped[str | None] = mapped_column(String(30), nullable=True)
    nombre: Mapped[str] = mapped_column(String(120), nullable=False)
    tipo_cuenta: Mapped[str] = mapped_column(String(24), nullable=False)
    entidad: Mapped[str | None] = mapped_column(String(80), nullable=True)
    numero_referencia: Mapped[str | None] = mapped_column(String(80), nullable=True)
    cci: Mapped[str | None] = mapped_column(String(40), nullable=True)
    titular: Mapped[str | None] = mapped_column(String(120), nullable=True)
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    saldo_inicial: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    saldo_actual: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    permite_sobregiro: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class MovimientoTesoreria(Base):
    __tablename__ = "movimientos_tesoreria"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=True,
    )
    cuenta_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cuentas_financieras.id", ondelete="RESTRICT"),
        nullable=False,
    )
    metodo_pago_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.metodo_pago.id", ondelete="RESTRICT"),
        nullable=True,
    )
    caja_sesion_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.caja_sesion.id", ondelete="RESTRICT"),
        nullable=True,
    )
    venta_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.venta.id", ondelete="RESTRICT"),
        nullable=True,
    )
    usuario_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    conciliado_por_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    transferencia_ref_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.movimientos_tesoreria.id", ondelete="RESTRICT"),
        nullable=True,
    )
    tipo: Mapped[str] = mapped_column(String(28), nullable=False)
    origen_modulo: Mapped[str] = mapped_column(String(24), nullable=False)
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    monto: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    saldo_anterior: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    saldo_posterior: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    referencia_documento: Mapped[str | None] = mapped_column(
        String(100), nullable=True
    )
    concepto: Mapped[str] = mapped_column(String(240), nullable=False)
    estado_conciliacion: Mapped[str] = mapped_column(
        String(20), nullable=False, default="POR_CONCILIAR"
    )
    fecha_conciliacion: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    fecha: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CuentaCobrarPagar(Base):
    __tablename__ = "cuenta_cobrar_pagar"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=False,
    )
    venta_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.venta.id", ondelete="RESTRICT"),
        nullable=True,
    )
    cliente_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cliente.id", ondelete="RESTRICT"),
        nullable=True,
    )
    # proveedor se mapea en rendiciones_tesoreria (Etapa 5); UUID directo evita NoReferencedTableError
    proveedor_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), nullable=True
    )
    usuario_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    tipo: Mapped[str] = mapped_column(String(16), nullable=False)
    tercero_nombre: Mapped[str] = mapped_column(String(180), nullable=False)
    tercero_documento: Mapped[str | None] = mapped_column(String(25), nullable=True)
    comprobante_referencia: Mapped[str | None] = mapped_column(
        String(60), nullable=True
    )
    concepto: Mapped[str] = mapped_column(String(240), nullable=False)
    tiene_credito_fiscal_igv: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    monto_total: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    subtotal_sin_igv: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    igv_monto: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    monto_pagado: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    saldo_pendiente: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    cuotas_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    estado: Mapped[str] = mapped_column(
        String(20), nullable=False, default="PENDIENTE"
    )
    fecha_emision: Mapped[date] = mapped_column(
        Date, nullable=False, server_default=func.current_date()
    )
    fecha_vencimiento: Mapped[date] = mapped_column(Date, nullable=False)
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CrmOportunidad(Base):
    __tablename__ = "crm_oportunidad"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="RESTRICT"),
        nullable=False,
    )
    cliente_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cliente.id", ondelete="RESTRICT"),
        nullable=False,
    )
    vendedor_asignado_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="SET NULL"),
        nullable=True,
    )
    venta_convertida_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.venta.id", ondelete="SET NULL"),
        nullable=True,
    )
    codigo: Mapped[str] = mapped_column(String(30), nullable=False)
    titulo_pedido: Mapped[str] = mapped_column(String(200), nullable=False)
    etapa: Mapped[str] = mapped_column(
        String(20), nullable=False, default="PROSPECTO"
    )
    prioridad: Mapped[str] = mapped_column(
        String(12), nullable=False, default="MEDIA"
    )
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    monto_estimado: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    fecha_estimada_cierre: Mapped[date | None] = mapped_column(Date, nullable=True)
    items_cotizados_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list
    )
    motivo_perdida: Mapped[str | None] = mapped_column(Text, nullable=True)
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CalendarioEvento(Base):
    __tablename__ = "calendario_evento"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="CASCADE"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="CASCADE"),
        nullable=True,
    )
    creado_por_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="SET NULL"),
        nullable=True,
    )
    responsable_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="SET NULL"),
        nullable=True,
    )
    oportunidad_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.crm_oportunidad.id", ondelete="CASCADE"),
        nullable=True,
    )
    cuenta_cobrar_pagar_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cuenta_cobrar_pagar.id", ondelete="CASCADE"),
        nullable=True,
    )
    alcance: Mapped[str] = mapped_column(
        String(16), nullable=False, default="SUCURSAL"
    )
    tipo: Mapped[str] = mapped_column(String(24), nullable=False, default="EVENTO")
    titulo: Mapped[str] = mapped_column(String(180), nullable=False)
    descripcion: Mapped[str | None] = mapped_column(Text, nullable=True)
    color: Mapped[str] = mapped_column(String(20), nullable=False, default="indigo")
    vinculo_operativo: Mapped[str | None] = mapped_column(String(120), nullable=True)
    es_automatico: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    todo_el_dia: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    completado: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fecha_inicio: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    fecha_fin: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
