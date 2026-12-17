from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MonedaType = Literal["PEN", "USD"]

BalanceInicialTipoType = Literal[
    "CAPITAL_CAJA",
    "CAPITAL_BANCO",
    "INVENTARIO_APERTURA",
    "INVENTARIO_INICIAL",
    "PATRIMONIO_OTRO",
]

CuentaFinancieraTipoType = Literal[
    "EFECTIVO",
    "BANCO",
    "BILLETERA_DIGITAL",
    "PASARELA_POS",
]

MovimientoTesoreriaTipoType = Literal[
    "INGRESO",
    "EGRESO",
    "TRANSFERENCIA_ENTRADA",
    "TRANSFERENCIA_SALIDA",
    "APERTURA",
]

MovimientoTesoreriaOrigenType = Literal[
    "CXC",
    "CXP",
    "RENDICION",
    "CAJA",
    "VENTA",
    "TRANSFERENCIA",
    "APERTURA",
]

EstadoConciliacionType = Literal["POR_CONCILIAR", "CONCILIADO"]

CuentaCobrarPagarTipoType = Literal["POR_COBRAR", "POR_PAGAR"]

CuentaCobrarPagarEstadoType = Literal[
    "PENDIENTE",
    "PARCIAL",
    "PAGADO",
    "VENCIDO",
    "ANULADO",
]

TipoRegistroMcrType = Literal["ABONO_CXC", "PAGO_CXP", "RENDICION_GASTO"]

CategoriaGastoType = Literal[
    "ALQUILER",
    "LUZ_AGUA",
    "FLETE_TRANSPORTE",
    "INSUMOS_TIENDA",
    "PLANILLA",
    "MARKETING",
    "IMPUESTOS",
    "OTROS",
]

EstadoMcrType = Literal[
    "PENDIENTE_APROBACION",
    "APROBADO",
    "RECHAZADO",
    "APLICADO",
    "ANULADO",
]


def _q2(value: Decimal) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


# =============================================================================
# 1. PROVEEDORES (/api/v1/proveedores) — RN-04 (Sin RUS)
# =============================================================================
class ProveedorBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    tipo_documento_id: UUID
    tipo_documento_codigo: str | None = Field(default=None, max_length=16)
    numero_documento: str = Field(..., min_length=1, max_length=20)
    razon_social: str = Field(..., min_length=2, max_length=180)
    nombre_comercial: str | None = Field(default=None, max_length=180)
    contacto_nombre: str | None = Field(default=None, max_length=120)
    direccion: str | None = Field(default=None, max_length=220)
    telefono: str | None = Field(default=None, max_length=25)
    email: str | None = Field(default=None, max_length=120)
    cuenta_bancaria: str | None = Field(default=None, max_length=100)
    cci: str | None = Field(default=None, max_length=40)
    activo: bool = True

    @field_validator("tipo_documento_codigo")
    @classmethod
    def forbid_rus_code(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().upper()
        if cleaned == "RUS":
            raise ValueError(
                "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
            )
        return cleaned or None

    @field_validator("numero_documento")
    @classmethod
    def clean_numero_documento(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("numero_documento no puede estar vacío.")
        if cleaned.upper() == "RUS":
            raise ValueError(
                "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
            )
        return cleaned

    @field_validator("razon_social")
    @classmethod
    def clean_razon_social(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("razon_social debe tener al menos 2 caracteres.")
        return cleaned

    @field_validator(
        "nombre_comercial",
        "contacto_nombre",
        "direccion",
        "telefono",
        "cuenta_bancaria",
        "cci",
    )
    @classmethod
    def clean_optional_fields(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str | None) -> str | None:
        cleaned = _strip_optional(v)
        if cleaned is None:
            return None
        if "@" not in cleaned:
            raise ValueError("Formato de correo electrónico inválido.")
        return cleaned.lower()


class ProveedorCreateRequest(ProveedorBaseRequest):
    pass


class ProveedorUpdateRequest(ProveedorBaseRequest):
    pass


class ProveedorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    tipo_documento_id: UUID
    tipo_documento_codigo: str | None = None
    tipo_documento_nombre: str | None = None
    numero_documento: str
    razon_social: str
    nombre_comercial: str | None = None
    contacto_nombre: str | None = None
    direccion: str | None = None
    telefono: str | None = None
    email: str | None = None
    cuenta_bancaria: str | None = None
    cci: str | None = None
    activo: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 2. BALANCE INICIAL (/api/v1/tesoreria/balance-inicial) — RN-01
# =============================================================================
class BalanceInicialBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    lote_referencia_id: UUID | None = None
    tipo: BalanceInicialTipoType
    concepto: str = Field(..., min_length=2, max_length=220)
    referencia: str | None = Field(default=None, max_length=120)
    moneda: MonedaType = "PEN"
    monto: Decimal = Field(..., ge=Decimal("0.00"))
    fecha: date | None = None
    observaciones: str | None = Field(default=None, max_length=2000)

    @field_validator("concepto")
    @classmethod
    def clean_concepto(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("concepto debe tener al menos 2 caracteres.")
        return cleaned

    @field_validator("referencia", "observaciones")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class BalanceInicialCreateRequest(BalanceInicialBaseRequest):
    pass


class BalanceInicialUpdateRequest(BalanceInicialBaseRequest):
    pass


class BalanceInicialOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    usuario_id: UUID | None = None
    usuario_nombre: str | None = None
    lote_referencia_id: UUID | None = None
    tipo: BalanceInicialTipoType
    concepto: str
    referencia: str | None = None
    moneda: MonedaType
    monto: Decimal
    fecha: date
    observaciones: str | None = None
    created_at: datetime
    updated_at: datetime


class BalanceInicialListResponse(BaseModel):
    items: list[BalanceInicialOut]
    total: int
    limit: int
    offset: int
    totales_por_moneda: dict[str, Decimal]


# =============================================================================
# 3. CUENTAS FINANCIERAS Y LIQUIDEZ (/api/v1/tesoreria/cuentas, /liquidez)
# =============================================================================
class CuentaFinancieraCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    es_corporativa: bool = False
    codigo: str | None = Field(default=None, max_length=30)
    nombre: str = Field(..., min_length=2, max_length=120)
    tipo_cuenta: CuentaFinancieraTipoType
    entidad: str | None = Field(default=None, max_length=80)
    numero_referencia: str | None = Field(default=None, max_length=80)
    cci: str | None = Field(default=None, max_length=40)
    titular: str | None = Field(default=None, max_length=120)
    moneda: MonedaType = "PEN"
    saldo_inicial: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0.00"))
    permite_sobregiro: bool = False
    activa: bool = True

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("nombre debe tener al menos 2 caracteres.")
        return cleaned

    @field_validator("codigo", "entidad", "numero_referencia", "cci", "titular")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def validate_scope_coherence(self) -> "CuentaFinancieraCreateRequest":
        if self.es_corporativa and self.sucursal_id is not None:
            raise ValueError(
                "Una cuenta corporativa (es_corporativa=true) debe tener sucursal_id = null."
            )
        return self


class CuentaFinancieraUpdateRequest(BaseModel):
    codigo: str | None = Field(default=None, max_length=30)
    nombre: str = Field(..., min_length=2, max_length=120)
    tipo_cuenta: CuentaFinancieraTipoType
    entidad: str | None = Field(default=None, max_length=80)
    numero_referencia: str | None = Field(default=None, max_length=80)
    cci: str | None = Field(default=None, max_length=40)
    titular: str | None = Field(default=None, max_length=120)
    permite_sobregiro: bool = False
    activa: bool = True

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("nombre debe tener al menos 2 caracteres.")
        return cleaned

    @field_validator("codigo", "entidad", "numero_referencia", "cci", "titular")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class CuentaFinancieraOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    es_corporativa: bool
    codigo: str | None = None
    nombre: str
    tipo_cuenta: str
    entidad: str | None = None
    numero_referencia: str | None = None
    cci: str | None = None
    titular: str | None = None
    moneda: MonedaType
    saldo_inicial: Decimal
    saldo_actual: Decimal
    permite_sobregiro: bool
    activa: bool
    created_at: datetime
    updated_at: datetime


class LiquidezMonedaOut(BaseModel):
    moneda: MonedaType
    saldo_cuentas_financieras: Decimal
    efectivo_cajas_abiertas: Decimal
    saldo_real: Decimal
    cxc_pendiente: Decimal
    cxp_pendiente: Decimal
    liquidez_proyectada: Decimal


class LiquidezResumenOut(BaseModel):
    sucursal_id: UUID | None = None
    incluir_corporativas: bool = True
    monedas: dict[str, LiquidezMonedaOut]
    pen: LiquidezMonedaOut
    usd: LiquidezMonedaOut


# =============================================================================
# 4. KARDEX DE TESORERÍA, TRANSFERENCIAS Y CONCILIACIÓN (RN-08)
# =============================================================================
class MovimientoTesoreriaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    cuenta_id: UUID
    cuenta_nombre: str | None = None
    metodo_pago_id: UUID | None = None
    metodo_pago_nombre: str | None = None
    caja_sesion_id: UUID | None = None
    venta_id: UUID | None = None
    usuario_id: UUID | None = None
    usuario_nombre: str | None = None
    conciliado_por_id: UUID | None = None
    conciliado_por_nombre: str | None = None
    transferencia_ref_id: UUID | None = None
    tipo: str
    origen_modulo: str
    moneda: MonedaType
    monto: Decimal
    saldo_anterior: Decimal
    saldo_posterior: Decimal
    referencia_documento: str | None = None
    concepto: str
    estado_conciliacion: EstadoConciliacionType
    fecha_conciliacion: datetime | None = None
    fecha: datetime
    created_at: datetime


class TransferenciaCreateRequest(BaseModel):
    cuenta_origen_id: UUID
    cuenta_destino_id: UUID
    monto: Decimal = Field(..., gt=Decimal("0.00"))
    concepto: str = Field(..., min_length=3, max_length=240)
    referencia_documento: str | None = Field(default=None, max_length=100)
    sucursal_id: UUID | None = None

    @field_validator("concepto")
    @classmethod
    def clean_concepto(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("concepto debe tener al menos 3 caracteres.")
        return cleaned

    @field_validator("referencia_documento")
    @classmethod
    def clean_ref(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def validate_distinct_accounts(self) -> "TransferenciaCreateRequest":
        if self.cuenta_origen_id == self.cuenta_destino_id:
            raise ValueError(
                "cuenta_origen_id y cuenta_destino_id deben ser cuentas distintas."
            )
        return self


class TransferenciaOut(BaseModel):
    moneda: MonedaType
    monto: Decimal
    concepto: str
    cuenta_origen_id: UUID
    cuenta_origen_saldo_actual: Decimal
    cuenta_destino_id: UUID
    cuenta_destino_saldo_actual: Decimal
    movimiento_salida: MovimientoTesoreriaOut
    movimiento_entrada: MovimientoTesoreriaOut


class ConciliarMovimientoRequest(BaseModel):
    estado_conciliacion: EstadoConciliacionType = "CONCILIADO"


# =============================================================================
# 5. CARTERA CxC Y OBLIGACIONES CxP (/api/v1/tesoreria/cuentas-cobrar-pagar)
# =============================================================================
class MovimientoCuentaRendicionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    tipo_registro: str
    cuenta_cobrar_pagar_id: UUID | None = None
    cuenta_financiera_id: UUID | None = None
    cuenta_financiera_nombre: str | None = None
    movimiento_tesoreria_id: UUID | None = None
    caja_sesion_id: UUID | None = None
    metodo_pago_id: UUID | None = None
    metodo_pago_nombre: str | None = None
    usuario_responsable_id: UUID
    usuario_responsable_nombre: str | None = None
    usuario_aprobador_id: UUID | None = None
    usuario_aprobador_nombre: str | None = None
    categoria_gasto: str | None = None
    concepto: str
    comprobante_referencia: str | None = None
    moneda: MonedaType
    tiene_credito_fiscal_igv: bool
    subtotal_sin_igv: Decimal
    monto_igv: Decimal
    monto: Decimal
    estado: str
    motivo_rechazo: str | None = None
    observaciones: str | None = None
    fecha_operacion: datetime
    fecha_resolucion: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CuentaCobrarPagarCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    tipo: Literal["POR_PAGAR"] = "POR_PAGAR"
    proveedor_id: UUID | None = None
    tercero_nombre: str | None = Field(default=None, max_length=180)
    tercero_documento: str | None = Field(default=None, max_length=25)
    comprobante_referencia: str | None = Field(default=None, max_length=60)
    concepto: str = Field(..., min_length=3, max_length=240)
    tiene_credito_fiscal_igv: bool = False
    moneda: MonedaType = "PEN"
    monto_total: Decimal = Field(..., gt=Decimal("0.00"))
    fecha_emision: date | None = None
    fecha_vencimiento: date
    cuotas_json: list[dict[str, Any]] = Field(default_factory=list)
    observaciones: str | None = Field(default=None, max_length=2000)

    @field_validator("concepto")
    @classmethod
    def clean_concepto(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("concepto debe tener al menos 3 caracteres.")
        return cleaned

    @field_validator(
        "tercero_nombre",
        "tercero_documento",
        "comprobante_referencia",
        "observaciones",
    )
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def validate_dates_and_tercero(self) -> "CuentaCobrarPagarCreateRequest":
        emision = self.fecha_emision or date.today()
        if self.fecha_vencimiento < emision:
            raise ValueError(
                "fecha_vencimiento debe ser mayor o igual a fecha_emision."
            )
        if self.proveedor_id is None and not self.tercero_nombre:
            raise ValueError(
                "Debe indicar proveedor_id o tercero_nombre para la obligación CxP."
            )
        return self


class CuentaCobrarPagarOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    venta_id: UUID | None = None
    cliente_id: UUID | None = None
    cliente_nombre: str | None = None
    proveedor_id: UUID | None = None
    proveedor_nombre: str | None = None
    usuario_id: UUID | None = None
    tipo: CuentaCobrarPagarTipoType
    tercero_nombre: str
    tercero_documento: str | None = None
    comprobante_referencia: str | None = None
    concepto: str
    tiene_credito_fiscal_igv: bool
    moneda: MonedaType
    monto_total: Decimal
    subtotal_sin_igv: Decimal
    igv_monto: Decimal
    monto_pagado: Decimal
    saldo_pendiente: Decimal
    cuotas_json: list[dict[str, Any]] = Field(default_factory=list)
    estado: CuentaCobrarPagarEstadoType
    fecha_emision: date
    fecha_vencimiento: date
    observaciones: str | None = None
    created_at: datetime
    updated_at: datetime


class CuentaCobrarPagarDetailOut(CuentaCobrarPagarOut):
    abonos: list[MovimientoCuentaRendicionOut] = Field(default_factory=list)


class AbonoCuentaCreateRequest(BaseModel):
    metodo_pago_id: UUID
    monto: Decimal = Field(..., gt=Decimal("0.00"))
    cuenta_financiera_id: UUID | None = None
    caja_sesion_id: UUID | None = None
    terminal_id: str | None = Field(default=None, max_length=80)
    concepto: str | None = Field(default=None, max_length=240)
    referencia_documento: str | None = Field(default=None, max_length=120)
    observaciones: str | None = Field(default=None, max_length=2000)

    @field_validator("terminal_id", "concepto", "referencia_documento", "observaciones")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class AbonoCuentaResultOut(BaseModel):
    abono: MovimientoCuentaRendicionOut
    cuenta: CuentaCobrarPagarOut
    movimiento_tesoreria_id: UUID | None = None
    caja_sesion_id: UUID | None = None


# =============================================================================
# 6. RENDICIONES DE GASTOS (/api/v1/tesoreria/rendiciones)
# =============================================================================
class RendicionCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    categoria_gasto: CategoriaGastoType
    concepto: str = Field(..., min_length=3, max_length=240)
    comprobante_referencia: str | None = Field(default=None, max_length=120)
    moneda: MonedaType = "PEN"
    tiene_credito_fiscal_igv: bool = False
    monto: Decimal = Field(..., gt=Decimal("0.00"))
    subtotal_sin_igv: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    monto_igv: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    metodo_pago_id: UUID | None = None
    observaciones: str | None = Field(default=None, max_length=2000)

    @field_validator("concepto")
    @classmethod
    def clean_concepto(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 3:
            raise ValueError("concepto debe tener al menos 3 caracteres.")
        return cleaned

    @field_validator("comprobante_referencia", "observaciones")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def validate_igv_cuadre(self) -> "RendicionCreateRequest":
        total_q = _q2(self.monto)
        if self.tiene_credito_fiscal_igv:
            if self.subtotal_sin_igv is None and self.monto_igv is None:
                sub = _q2(total_q / Decimal("1.18"))
                igv = _q2(total_q - sub)
                self.subtotal_sin_igv = sub
                self.monto_igv = igv
            elif self.subtotal_sin_igv is not None and self.monto_igv is None:
                self.subtotal_sin_igv = _q2(self.subtotal_sin_igv)
                self.monto_igv = _q2(total_q - self.subtotal_sin_igv)
            elif self.subtotal_sin_igv is None and self.monto_igv is not None:
                self.monto_igv = _q2(self.monto_igv)
                self.subtotal_sin_igv = _q2(total_q - self.monto_igv)
            else:
                self.subtotal_sin_igv = _q2(self.subtotal_sin_igv)
                self.monto_igv = _q2(self.monto_igv)

            if self.subtotal_sin_igv < Decimal("0.00") or self.monto_igv < Decimal("0.00"):
                raise ValueError(
                    "subtotal_sin_igv y monto_igv deben ser mayores o iguales a 0."
                )
            if _q2(self.subtotal_sin_igv + self.monto_igv) != total_q:
                raise ValueError(
                    "Inconsistencia tributaria: subtotal_sin_igv + monto_igv debe ser igual a monto."
                )
        else:
            if self.monto_igv is not None and _q2(self.monto_igv) > Decimal("0.00"):
                raise ValueError(
                    "Cuando tiene_credito_fiscal_igv es false, monto_igv debe ser 0.00."
                )
            if (
                self.subtotal_sin_igv is not None
                and _q2(self.subtotal_sin_igv) != total_q
            ):
                raise ValueError(
                    "Cuando tiene_credito_fiscal_igv es false, subtotal_sin_igv debe coincidir con monto."
                )
            self.subtotal_sin_igv = total_q
            self.monto_igv = Decimal("0.00")
        return self


class RendicionAprobarRequest(BaseModel):
    cuenta_financiera_id: UUID | None = None
    caja_sesion_id: UUID | None = None
    metodo_pago_id: UUID | None = None
    terminal_id: str | None = Field(default=None, max_length=80)
    referencia_documento: str | None = Field(default=None, max_length=120)
    observaciones: str | None = Field(default=None, max_length=2000)

    @field_validator("terminal_id", "referencia_documento", "observaciones")
    @classmethod
    def clean_opt(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def validate_single_disbursement_source(self) -> "RendicionAprobarRequest":
        has_cuenta = self.cuenta_financiera_id is not None
        has_caja = self.caja_sesion_id is not None
        if has_cuenta == has_caja:
            raise ValueError(
                "Debe indicar exactamente una fuente de desembolso: cuenta_financiera_id o caja_sesion_id."
            )
        return self


class RendicionRechazarRequest(BaseModel):
    motivo_rechazo: str = Field(..., min_length=5, max_length=1000)

    @field_validator("motivo_rechazo")
    @classmethod
    def clean_motivo(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 5:
            raise ValueError(
                "motivo_rechazo debe tener al menos 5 caracteres significativos."
            )
        return cleaned
