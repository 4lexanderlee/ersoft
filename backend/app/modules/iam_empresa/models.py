from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CHAR,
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


class TipoDocumento(Base):
    __tablename__ = "tipo_documento"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    codigo: Mapped[str] = mapped_column(String(16), nullable=False, unique=True)
    codigo_sunat: Mapped[str] = mapped_column(String(4), nullable=False, unique=True)
    nombre: Mapped[str] = mapped_column(String(80), nullable=False)
    longitud_exacta: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    longitud_min: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    longitud_max: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=20)
    solo_numerico: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class UnidadMedida(Base):
    __tablename__ = "unidad_medida"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    codigo: Mapped[str] = mapped_column(String(10), nullable=False, unique=True)
    codigo_sunat: Mapped[str] = mapped_column(String(10), nullable=False, unique=True)
    nombre: Mapped[str] = mapped_column(String(80), nullable=False)
    simbolo: Mapped[str] = mapped_column(String(12), nullable=False)
    es_servicio: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    permite_decimales: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Empresa(Base):
    __tablename__ = "empresa"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    tipo_documento_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.tipo_documento.id", ondelete="RESTRICT"),
        nullable=True,
    )
    tipo_documento_codigo: Mapped[str] = mapped_column(
        String(16), nullable=False, default="RUC"
    )
    numero_documento: Mapped[str] = mapped_column(
        String(15), nullable=False, unique=True
    )
    razon_social: Mapped[str] = mapped_column(String(120), nullable=False)
    nombre_comercial: Mapped[str | None] = mapped_column(String(120), nullable=True)
    direccion: Mapped[str] = mapped_column(String(200), nullable=False)
    distrito: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provincia: Mapped[str | None] = mapped_column(String(80), nullable=True)
    departamento: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ciudad: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ubigeo: Mapped[str] = mapped_column(CHAR(6), nullable=False, default="150122")
    codigo_establecimiento: Mapped[str] = mapped_column(
        CHAR(4), nullable=False, default="0000"
    )
    telefono: Mapped[str | None] = mapped_column(String(20), nullable=True)
    email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    encargado: Mapped[str | None] = mapped_column(String(100), nullable=True)
    logo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    qr_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    moneda_base: Mapped[str] = mapped_column(CHAR(3), nullable=False, default="PEN")
    porcentaje_igv: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=Decimal("18.00")
    )
    limite_cajas_simultaneas: Mapped[int] = mapped_column(
        Integer, nullable=False, default=2
    )
    modo_facturacion: Mapped[str] = mapped_column(
        String(32), nullable=False, default="INTERNO_PRE_FORMALIZACION"
    )
    nubefact_ruta_api: Mapped[str | None] = mapped_column(Text, nullable=True)
    nubefact_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    formato_de_pdf: Mapped[str] = mapped_column(
        String(10), nullable=False, default="TICKET"
    )
    enviar_automaticamente_a_la_sunat: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    enviar_automaticamente_al_cliente: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    usuario_sol_secundario: Mapped[str | None] = mapped_column(
        String(80), nullable=True
    )
    pie_factura: Mapped[str | None] = mapped_column(Text, nullable=True)
    cuenta_bancaria_referencia: Mapped[str | None] = mapped_column(
        String(120), nullable=True
    )
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Sucursal(Base):
    __tablename__ = "sucursal"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="RESTRICT"),
        nullable=False,
    )
    codigo: Mapped[str] = mapped_column(String(20), nullable=False)
    codigo_establecimiento_sunat: Mapped[str] = mapped_column(
        CHAR(4), nullable=False, default="0000"
    )
    nombre: Mapped[str] = mapped_column(String(100), nullable=False)
    direccion: Mapped[str | None] = mapped_column(String(200), nullable=True)
    distrito: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ciudad: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ubigeo: Mapped[str | None] = mapped_column(CHAR(6), nullable=True)
    telefono: Mapped[str | None] = mapped_column(String(20), nullable=True)
    email: Mapped[str | None] = mapped_column(String(120), nullable=True)
    encargado: Mapped[str | None] = mapped_column(String(100), nullable=True)
    es_principal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    limite_cajas: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Rol(Base):
    __tablename__ = "rol"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="CASCADE"),
        nullable=False,
    )
    codigo: Mapped[str] = mapped_column(String(50), nullable=False)
    nombre: Mapped[str] = mapped_column(String(80), nullable=False)
    descripcion: Mapped[str | None] = mapped_column(Text, nullable=True)
    es_sistema: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    alcance: Mapped[str] = mapped_column(String(16), nullable=False, default="SUCURSAL")
    permisos_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Usuario(Base):
    __tablename__ = "usuario"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    auth_user_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), nullable=True, unique=True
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
    rol_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.rol.id", ondelete="RESTRICT"),
        nullable=False,
    )
    tipo_documento_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.tipo_documento.id", ondelete="RESTRICT"),
        nullable=True,
    )
    username: Mapped[str] = mapped_column(String(60), nullable=False)
    email: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    nombres: Mapped[str] = mapped_column(String(100), nullable=False)
    apellidos: Mapped[str | None] = mapped_column(String(100), nullable=True)
    sexo: Mapped[str] = mapped_column(
        String(20), nullable=False, default="Masculino", server_default="Masculino"
    )
    numero_documento: Mapped[str | None] = mapped_column(String(20), nullable=True)
    telefono: Mapped[str | None] = mapped_column(String(20), nullable=True)
    es_master: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    ultimo_acceso: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SerieComprobante(Base):
    __tablename__ = "serie_comprobante"
    __table_args__ = {"schema": "public"}

    id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, default=uuid4
    )
    empresa_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.empresa.id", ondelete="CASCADE"),
        nullable=False,
    )
    sucursal_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("public.sucursal.id", ondelete="CASCADE"),
        nullable=False,
    )
    tipo_comprobante: Mapped[str] = mapped_column(String(24), nullable=False)
    codigo_sunat_tipo: Mapped[str] = mapped_column(String(4), nullable=False)
    tipo_nubefact: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    serie: Mapped[str] = mapped_column(String(8), nullable=False)
    correlativo_actual: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    es_contingencia_sol: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    activa: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class MetodoPago(Base):
    __tablename__ = "metodo_pago"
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
        ForeignKey("public.sucursal.id", ondelete="SET NULL"),
        nullable=True,
    )
    codigo: Mapped[str] = mapped_column(String(30), nullable=False)
    nombre: Mapped[str] = mapped_column(String(80), nullable=False)
    tipo: Mapped[str] = mapped_column(String(20), nullable=False)
    es_efectivo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    requiere_referencia: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    comision_porcentaje: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=Decimal("0.00")
    )
    disponible_en_pos: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    disponible_en_tesoreria: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    modo_enrutamiento: Mapped[str] = mapped_column(String(30), nullable=False)
    cuenta_corporativa_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), nullable=True
    )
    mapeo_sucursales_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    qr_por_sucursal_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    qr_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    detalles_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict
    )
    descripcion: Mapped[str | None] = mapped_column(Text, nullable=True)
    activo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AuditoriaLog(Base):
    __tablename__ = "auditoria_log"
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
    usuario_nombre: Mapped[str] = mapped_column(String(120), nullable=False)
    rol_codigo: Mapped[str | None] = mapped_column(String(50), nullable=True)
    modulo: Mapped[str] = mapped_column(String(50), nullable=False)
    tipo_accion: Mapped[str] = mapped_column(String(40), nullable=False)
    entidad_nombre: Mapped[str | None] = mapped_column(String(60), nullable=True)
    entidad_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), nullable=True
    )
    descripcion_legible: Mapped[str] = mapped_column(Text, nullable=False)
    datos_previos_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSONB, nullable=True
    )
    datos_nuevos_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSONB, nullable=True
    )
    ip_origen: Mapped[str | None] = mapped_column(String(64), nullable=True)
    terminal_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    fecha: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
