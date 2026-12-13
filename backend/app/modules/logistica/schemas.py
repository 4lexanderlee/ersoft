from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

LoteEstadoType = Literal["ACTIVO", "CERRADO", "AGOTADO", "VENCIDO"]

KardexTipoMovimientoType = Literal[
    "INVENTARIO_INICIAL",
    "COMPRA_ENTRADA",
    "VENTA_SALIDA",
    "ANULACION_VENTA_ENTRADA",
    "TRASPASO_SALIDA",
    "TRASPASO_ENTRADA",
    "AJUSTE_POSITIVO",
    "AJUSTE_NEGATIVO",
    "MERMA",
]

KardexAjusteTipoType = Literal[
    "INVENTARIO_INICIAL",
    "COMPRA_ENTRADA",
    "AJUSTE_POSITIVO",
    "AJUSTE_NEGATIVO",
    "MERMA",
]

TraspasoEstadoType = Literal["PENDIENTE", "ACEPTADO", "RECHAZADO", "ANULADO"]


# =============================================================================
# 1. ALMACENES (/api/v1/almacenes)
# =============================================================================
class AlmacenCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    codigo: str | None = Field(default=None, max_length=24)
    nombre: str = Field(..., min_length=2, max_length=100)
    direccion: str | None = Field(default=None, max_length=200)
    descripcion: str | None = None
    es_principal: bool = False
    activo: bool = True

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("El nombre del almacén debe tener al menos 2 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def clean_codigo(self) -> "AlmacenCreateRequest":
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class AlmacenUpdateRequest(BaseModel):
    codigo: str | None = Field(default=None, max_length=24)
    nombre: str = Field(..., min_length=2, max_length=100)
    direccion: str | None = Field(default=None, max_length=200)
    descripcion: str | None = None
    es_principal: bool = False

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("El nombre del almacén debe tener al menos 2 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def clean_codigo(self) -> "AlmacenUpdateRequest":
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class AlmacenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    codigo: str
    nombre: str
    direccion: str | None = None
    descripcion: str | None = None
    es_principal: bool
    activo: bool
    total_lotes: int = 0
    lotes_activos: int = 0
    stock_fisico_total: Decimal = Decimal("0.000")
    stock_valorizado_total: Decimal | None = None
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 2. LOTES (/api/v1/lotes)
# =============================================================================
class LoteBaseRequest(BaseModel):
    codigo: str | None = Field(default=None, max_length=40)
    nombre: str = Field(..., min_length=2, max_length=120)
    fecha_ingreso: date = Field(default_factory=date.today)
    fecha_vencimiento: date | None = None
    estado: LoteEstadoType = "ACTIVO"
    observaciones: str | None = None

    @field_validator("estado", mode="before")
    @classmethod
    def normalize_estado(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("El nombre del lote debe tener al menos 2 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def validate_dates_and_code(self) -> "LoteBaseRequest":
        if (
            self.fecha_vencimiento is not None
            and self.fecha_vencimiento < self.fecha_ingreso
        ):
            raise ValueError(
                "fecha_vencimiento debe ser mayor o igual a fecha_ingreso."
            )
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class LoteCreateRequest(LoteBaseRequest):
    almacen_id: UUID


class LoteUpdateRequest(LoteBaseRequest):
    almacen_id: UUID | None = None


class LoteEstadoPatch(BaseModel):
    estado: LoteEstadoType | None = None
    activo: bool | None = None

    @field_validator("estado", mode="before")
    @classmethod
    def normalize_estado(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @model_validator(mode="after")
    def ensure_present(self) -> "LoteEstadoPatch":
        if self.estado is None and self.activo is None:
            raise ValueError("Debe enviar 'estado' ('ACTIVO'|'CERRADO'|'AGOTADO'|'VENCIDO') o 'activo'.")
        return self

    @property
    def resolved_estado(self) -> str:
        if self.estado is not None:
            return self.estado
        return "ACTIVO" if self.activo else "CERRADO"


class LoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    almacen_id: UUID
    almacen_nombre: str | None = None
    codigo: str
    nombre: str
    fecha_ingreso: date
    fecha_vencimiento: date | None = None
    estado: str
    observaciones: str | None = None
    total_items: int = 0
    unidades_stock: Decimal = Decimal("0.000")
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 3. KARDEX INMUTABLE Y AJUSTES MANUALES (/api/v1/kardex)
# =============================================================================
class KardexAjusteCreateRequest(BaseModel):
    almacen_id: UUID
    lote_id: UUID | None = None
    producto_id: UUID
    variante_id: UUID | None = None
    tipo_movimiento: KardexAjusteTipoType
    cantidad: Decimal = Field(..., gt=Decimal("0"))
    costo_unitario: Decimal | None = Field(default=None, ge=Decimal("0"))
    documento_referencia: str | None = Field(default=None, max_length=80)
    motivo: str = Field(..., min_length=3, max_length=500)
    ubicacion_fisica: str | None = Field(default=None, max_length=80)

    @field_validator("tipo_movimiento", mode="before")
    @classmethod
    def normalize_tipo_movimiento(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("motivo")
    @classmethod
    def clean_motivo(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("El motivo del ajuste de Kardex es obligatorio (mín. 3 caracteres).")
        return cleaned


class KardexMovimientoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    almacen_id: UUID
    almacen_nombre: str | None = None
    lote_id: UUID | None = None
    lote_codigo: str | None = None
    lote_nombre: str | None = None
    producto_id: UUID
    producto_sku: str | None = None
    producto_nombre: str | None = None
    variante_id: UUID | None = None
    variante_sku: str | None = None
    variante_nombre: str | None = None
    traspaso_id: UUID | None = None
    venta_id: UUID | None = None
    usuario_id: UUID | None = None
    usuario_nombre: str | None = None
    tipo_movimiento: str
    cantidad: Decimal
    saldo_fisico: Decimal
    costo_unitario: Decimal | None = None
    costo_total: Decimal | None = None
    costo_promedio_ponderado: Decimal | None = None
    saldo_valorizado: Decimal | None = None
    documento_referencia: str | None = None
    motivo: str
    fecha: datetime
    created_at: datetime


# =============================================================================
# 4. TRASPASOS LOGÍSTICOS ATÓMICOS (/api/v1/traspasos)
# =============================================================================
class TraspasoItemInput(BaseModel):
    producto_id: UUID
    variante_id: UUID | None = None
    cantidad: Decimal = Field(..., gt=Decimal("0"))


class TraspasoCreateRequest(BaseModel):
    almacen_origen_id: UUID
    lote_origen_id: UUID | None = None
    almacen_destino_id: UUID
    lote_destino_id: UUID | None = None
    observacion: str | None = Field(default=None, max_length=500)
    items: list[TraspasoItemInput] = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_transfer_integrity(self) -> "TraspasoCreateRequest":
        if (
            self.almacen_origen_id == self.almacen_destino_id
            and self.lote_origen_id == self.lote_destino_id
        ):
            raise ValueError(
                "La ubicación de origen y destino (almacén + lote) no pueden ser idénticas."
            )

        seen_pairs: set[tuple[UUID, UUID | None]] = set()
        for item in self.items:
            key = (item.producto_id, item.variante_id)
            if key in seen_pairs:
                raise ValueError(
                    "No se permiten filas duplicadas del mismo producto/variante en un traspaso."
                )
            seen_pairs.add(key)

        if self.observacion is not None:
            self.observacion = self.observacion.strip() or None
        return self


class TraspasoAprobarRequest(BaseModel):
    observacion: str | None = Field(default=None, max_length=500)


class TraspasoRechazarRequest(BaseModel):
    motivo_rechazo: str = Field(..., min_length=3, max_length=500)

    @field_validator("motivo_rechazo")
    @classmethod
    def validate_motivo_rechazo(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("El motivo_rechazo es obligatorio (mín. 3 caracteres).")
        return cleaned


class DetalleTraspasoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    traspaso_id: UUID
    producto_id: UUID
    producto_sku: str | None = None
    producto_nombre: str | None = None
    variante_id: UUID | None = None
    variante_sku: str | None = None
    variante_nombre: str | None = None
    cantidad: Decimal
    costo_unitario: Decimal | None = None
    costo_total: Decimal | None = None
    created_at: datetime


class TraspasoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    codigo: str
    sucursal_origen_id: UUID
    sucursal_origen_nombre: str | None = None
    almacen_origen_id: UUID
    almacen_origen_nombre: str | None = None
    lote_origen_id: UUID | None = None
    lote_origen_codigo: str | None = None
    lote_origen_nombre: str | None = None
    sucursal_destino_id: UUID
    sucursal_destino_nombre: str | None = None
    almacen_destino_id: UUID
    almacen_destino_nombre: str | None = None
    lote_destino_id: UUID | None = None
    lote_destino_codigo: str | None = None
    lote_destino_nombre: str | None = None
    usuario_envia_id: UUID
    usuario_envia_nombre: str | None = None
    usuario_resuelve_id: UUID | None = None
    usuario_resuelve_nombre: str | None = None
    estado: str
    observacion: str | None = None
    motivo_rechazo: str | None = None
    fecha_envio: datetime
    fecha_resolucion: datetime | None = None
    detalles: list[DetalleTraspasoOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
