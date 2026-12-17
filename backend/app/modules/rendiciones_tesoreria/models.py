from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CHAR,
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

# Importar modelos base de dominios previos para asegurar registro en Base.metadata
import app.modules.iam_empresa.models  # noqa: F401
import app.modules.logistica.models  # noqa: F401

# Reutilización ORM obligatoria: importar entidades ya declaradas en pos_ventas sin duplicar tablas
from app.modules.pos_ventas.models import (  # noqa: F401
    CajaSesion,
    CalendarioEvento,
    Cliente,
    CuentaCobrarPagar,
    CuentaFinanciera,
    MovimientoTesoreria,
)


class Proveedor(Base):
    __tablename__ = "proveedor"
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
    razon_social: Mapped[str] = mapped_column(String(180), nullable=False)
    nombre_comercial: Mapped[str | None] = mapped_column(String(180), nullable=True)
    contacto_nombre: Mapped[str | None] = mapped_column(String(120), nullable=True)
    direccion: Mapped[str | None] = mapped_column(String(220), nullable=True)
    telefono: Mapped[str | None] = mapped_column(String(25), nullable=True)
    email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    cuenta_bancaria: Mapped[str | None] = mapped_column(String(100), nullable=True)
    cci: Mapped[str | None] = mapped_column(String(40), nullable=True)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class BalanceInicial(Base):
    __tablename__ = "balance_inicial"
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
    usuario_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    lote_referencia_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.lote.id", ondelete="SET NULL"),
        nullable=True,
    )
    tipo: Mapped[str] = mapped_column(String(30), nullable=False)
    concepto: Mapped[str] = mapped_column(String(220), nullable=False)
    referencia: Mapped[str | None] = mapped_column(String(120), nullable=True)
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    monto: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    fecha: Mapped[date] = mapped_column(
        Date, nullable=False, server_default=func.current_date()
    )
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class MovimientoCuentaRendicion(Base):
    __tablename__ = "movimiento_cuenta_rendicion"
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
    tipo_registro: Mapped[str] = mapped_column(String(24), nullable=False)
    cuenta_cobrar_pagar_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cuenta_cobrar_pagar.id", ondelete="RESTRICT"),
        nullable=True,
    )
    cuenta_financiera_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.cuentas_financieras.id", ondelete="RESTRICT"),
        nullable=True,
    )
    movimiento_tesoreria_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.movimientos_tesoreria.id", ondelete="RESTRICT"),
        nullable=True,
    )
    caja_sesion_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.caja_sesion.id", ondelete="RESTRICT"),
        nullable=True,
    )
    metodo_pago_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.metodo_pago.id", ondelete="RESTRICT"),
        nullable=True,
    )
    usuario_responsable_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=False,
    )
    usuario_aprobador_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.usuario.id", ondelete="RESTRICT"),
        nullable=True,
    )
    categoria_gasto: Mapped[str | None] = mapped_column(String(40), nullable=True)
    concepto: Mapped[str] = mapped_column(String(240), nullable=False)
    comprobante_referencia: Mapped[str | None] = mapped_column(
        String(120), nullable=True
    )
    moneda: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    tiene_credito_fiscal_igv: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    subtotal_sin_igv: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    monto_igv: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00")
    )
    monto: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    estado: Mapped[str] = mapped_column(
        String(24), nullable=False, default="PENDIENTE_APROBACION"
    )
    motivo_rechazo: Mapped[str | None] = mapped_column(Text, nullable=True)
    observaciones: Mapped[str | None] = mapped_column(Text, nullable=True)
    fecha_operacion: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    fecha_resolucion: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
