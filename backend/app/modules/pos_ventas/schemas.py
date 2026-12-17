from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ClienteSegmentoType = Literal[
    "VIP",
    "MAYORISTA",
    "FRECUENTE",
    "NUEVO",
    "CORPORATIVO",
    "MOROSO_RIESGO",
    "INACTIVO",
    "ESPECIAL_CAMPANA",
]

PromocionTipoType = Literal[
    "PORCENTAJE",
    "MONTO_FIJO",
    "CANTIDAD_XY",
    "COMBO",
    "CUPON",
    "PRODUCTO",
    "CARRITO",
]
PromocionValorTipoType = Literal["%", "MONTO", "NXM"]
PromocionAplicaAType = Literal[
    "CATALOGO",
    "FAMILIA",
    "CATEGORIA",
    "PRODUCTO",
    "SERVICIO",
]

CajaEstadoType = Literal["ABIERTA", "CERRADA", "BLOQUEADA"]
CajaMovimientoTipoType = Literal["INGRESO", "EGRESO"]
CajaDesbloqueoAccionType = Literal["CERRAR_FORZADO", "LIBERAR_TERMINAL"]

VentaTipoComprobantePosType = Literal["NOTA_VENTA", "BOLETA", "FACTURA"]
VentaCondicionPagoType = Literal["CONTADO", "CREDITO"]
VentaMonedaType = Literal["PEN", "USD"]
VentaTipoItemType = Literal["PRODUCTO", "SERVICIO"]
CodigoAfectacionIgvType = Literal["10", "20", "30"]


def validate_cliente_documento_rn04(doc_codigo: str, raw_numero: str) -> str:
    """
    Valida formato de documento de identidad del cliente según RN-04 (Sin RUS):
      - RUS: rechazado explícitamente.
      - DNI: 8 dígitos numéricos.
      - RUC: 11 dígitos numéricos.
      - CE: 9 a 12 caracteres alfanuméricos.
      - PASAPORTE: 6 a 12 caracteres alfanuméricos.
      - VARIOS: '-' o vacío '' (normalizado a '-').
    """
    code = (doc_codigo or "").strip().upper()
    num = (raw_numero or "").strip()

    if code == "RUS" or num.upper() == "RUS":
        raise ValueError(
            "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
        )

    if code == "DNI":
        if not re.fullmatch(r"\d{8}", num):
            raise ValueError("El DNI debe contener exactamente 8 dígitos numéricos.")
        return num

    if code == "RUC":
        if not re.fullmatch(r"\d{11}", num):
            raise ValueError("El RUC debe contener exactamente 11 dígitos numéricos.")
        return num

    if code == "CE":
        if not re.fullmatch(r"[A-Za-z0-9]{9,12}", num):
            raise ValueError(
                "El Carnet de Extranjería (CE) debe tener entre 9 y 12 caracteres alfanuméricos."
            )
        return num.upper()

    if code in {"PASAPORTE", "PAS"}:
        if not re.fullmatch(r"[A-Za-z0-9]{6,12}", num):
            raise ValueError(
                "El Pasaporte debe tener entre 6 y 12 caracteres alfanuméricos."
            )
        return num.upper()

    if code in {"VARIOS", "SIN_DOC", "0"}:
        if num in {"", "-"}:
            return "-"
        raise ValueError(
            "Para clientes VARIOS el numero_documento debe ser '-' o vacío."
        )

    raise ValueError(
        f"Tipo de documento '{code}' no soportado en ERSOFT v1.1.0 (válidos: DNI, RUC, CE, PASAPORTE, VARIOS)."
    )


def validate_comprobante_sol_format(
    raw_comprobante: str,
    tipo_comprobante: str | None = None,
) -> str:
    """
    Valida formato estándar SUNAT Portal SOL para comprobante_externo_sunat
    (ej. E001-123, F001-45 para FACTURA; EB01-123, B001-45 para BOLETA).
    """
    cleaned = (raw_comprobante or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{4}-\d{1,8}", cleaned):
        raise ValueError(
            "comprobante_externo_sunat debe tener formato SERIE-CORRELATIVO (ej. 'E001-123' o 'EB01-123')."
        )
    serie_part, corr_part = cleaned.split("-", 1)
    if int(corr_part) <= 0:
        raise ValueError("El correlativo de comprobante_externo_sunat debe ser mayor a 0.")

    if tipo_comprobante == "FACTURA":
        if not (
            re.fullmatch(r"E\d{3}", serie_part)
            or re.fullmatch(r"F[A-Z0-9]{3}", serie_part)
        ):
            raise ValueError(
                "Para FACTURA en Portal SOL la serie externa debe iniciar con E0.. o F... (ej. 'E001-123')."
            )
    elif tipo_comprobante == "BOLETA":
        if not (
            re.fullmatch(r"EB\d{2}", serie_part)
            or re.fullmatch(r"B[A-Z0-9]{3}", serie_part)
        ):
            raise ValueError(
                "Para BOLETA en Portal SOL la serie externa debe iniciar con EB.. o B... (ej. 'EB01-123')."
            )
    return cleaned


# =============================================================================
# 1. CLIENTES (/api/v1/clientes) — RN-04 (Sin RUS)
# =============================================================================
class ClienteBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    tipo_documento_id: UUID
    tipo_documento_codigo: str | None = Field(default=None, max_length=16)
    numero_documento: str = Field(default="", max_length=20)
    nombres_razon_social: str = Field(..., min_length=2, max_length=180)
    apellidos_nombre_comercial: str | None = Field(default=None, max_length=180)
    direccion: str | None = Field(default=None, max_length=220)
    ubigeo: str | None = Field(default=None, max_length=6)
    email: str | None = Field(default=None, max_length=120)
    telefono: str | None = Field(default=None, max_length=25)
    segmento: ClienteSegmentoType = "NUEVO"
    limite_credito: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))

    @field_validator("segmento", mode="before")
    @classmethod
    def normalize_segmento(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("tipo_documento_codigo", mode="before")
    @classmethod
    def check_no_rus_in_codigo(cls, value: Any) -> Any:
        if value is None:
            return None
        cleaned = str(value).strip().upper()
        if not cleaned:
            return None
        if cleaned == "RUS":
            raise ValueError(
                "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
            )
        return cleaned

    @field_validator("nombres_razon_social")
    @classmethod
    def clean_nombres(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError(
                "nombres_razon_social debe contener al menos 2 caracteres."
            )
        return cleaned

    @field_validator("ubigeo")
    @classmethod
    def validate_ubigeo(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not re.fullmatch(r"\d{6}", cleaned):
            raise ValueError("El ubigeo debe contener exactamente 6 dígitos numéricos.")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("El formato del correo electrónico no es válido.")
        return cleaned

    @model_validator(mode="after")
    def clean_optional_strings_and_prevalidate_doc(self) -> "ClienteBaseRequest":
        self.numero_documento = (self.numero_documento or "").strip()
        if self.numero_documento.upper() == "RUS":
            raise ValueError(
                "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
            )
        if self.tipo_documento_codigo is not None:
            self.numero_documento = validate_cliente_documento_rn04(
                self.tipo_documento_codigo, self.numero_documento
            )
        if self.apellidos_nombre_comercial is not None:
            self.apellidos_nombre_comercial = (
                self.apellidos_nombre_comercial.strip() or None
            )
        if self.direccion is not None:
            self.direccion = self.direccion.strip() or None
        if self.telefono is not None:
            self.telefono = self.telefono.strip() or None
        return self


class ClienteCreateRequest(ClienteBaseRequest):
    activo: bool = True


class ClienteUpdateRequest(ClienteBaseRequest):
    activo: bool | None = None


class ClienteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    tipo_documento_id: UUID
    tipo_documento_codigo: str | None = None
    tipo_documento_nombre: str | None = None
    numero_documento: str
    nombres_razon_social: str
    apellidos_nombre_comercial: str | None = None
    direccion: str | None = None
    ubigeo: str | None = None
    email: str | None = None
    telefono: str | None = None
    segmento: str
    limite_credito: Decimal
    activo: bool
    created_at: datetime
    updated_at: datetime


class ClienteDetailOut(ClienteOut):
    total_compras_count: int = 0
    total_compras_monto: Decimal = Decimal("0.00")
    saldo_cxc_pendiente: Decimal = Decimal("0.00")


# =============================================================================
# 2. PROMOCIONES (/api/v1/promociones)
# =============================================================================
class PromocionBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    producto_id: UUID | None = None
    servicio_id: UUID | None = None
    categoria_nodo_id: UUID | None = None
    codigo: str | None = Field(default=None, max_length=40)
    nombre: str = Field(..., min_length=2, max_length=120)
    descripcion: str | None = None
    tipo: PromocionTipoType = "PORCENTAJE"
    valor_tipo: PromocionValorTipoType = "%"
    valor: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    aplica_a: PromocionAplicaAType = "CATALOGO"
    compra_minima: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    reglas_json: dict[str, Any] = Field(default_factory=dict)
    prioridad: int = 0
    vigencia_desde: date = Field(default_factory=date.today)
    vigencia_hasta: date | None = None
    activa: bool = True

    @field_validator("tipo", "valor_tipo", "aplica_a", mode="before")
    @classmethod
    def normalize_enums(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("El nombre de la promoción debe tener al menos 2 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def validate_promo_rules(self) -> "PromocionBaseRequest":
        if (self.valor_tipo == "%" or self.tipo == "PORCENTAJE") and self.valor > Decimal(
            "100"
        ):
            raise ValueError(
                "En promociones porcentuales el valor no puede ser mayor a 100%."
            )
        if (
            self.vigencia_hasta is not None
            and self.vigencia_hasta < self.vigencia_desde
        ):
            raise ValueError(
                "vigencia_hasta debe ser mayor o igual a vigencia_desde."
            )
        if self.aplica_a == "PRODUCTO":
            if self.producto_id is None:
                raise ValueError(
                    "Cuando aplica_a es 'PRODUCTO' debe indicar 'producto_id'."
                )
            if self.servicio_id is not None:
                raise ValueError(
                    "Una promoción aplicada a PRODUCTO no puede incluir 'servicio_id'."
                )
        elif self.aplica_a == "SERVICIO":
            if self.servicio_id is None:
                raise ValueError(
                    "Cuando aplica_a es 'SERVICIO' debe indicar 'servicio_id'."
                )
            if self.producto_id is not None:
                raise ValueError(
                    "Una promoción aplicada a SERVICIO no puede incluir 'producto_id'."
                )
        elif self.aplica_a in {"FAMILIA", "CATEGORIA"}:
            if self.categoria_nodo_id is None:
                raise ValueError(
                    f"Cuando aplica_a es '{self.aplica_a}' debe indicar 'categoria_nodo_id'."
                )
            if self.producto_id is not None or self.servicio_id is not None:
                raise ValueError(
                    f"Cuando aplica_a es '{self.aplica_a}' no debe incluir 'producto_id' ni 'servicio_id'."
                )
        elif self.aplica_a == "CATALOGO":
            if (
                self.producto_id is not None
                or self.servicio_id is not None
                or self.categoria_nodo_id is not None
            ):
                raise ValueError(
                    "Cuando aplica_a es 'CATALOGO' no debe indicar 'producto_id', 'servicio_id' ni 'categoria_nodo_id'."
                )

        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        if self.descripcion is not None:
            self.descripcion = self.descripcion.strip() or None
        return self


class PromocionCreateRequest(PromocionBaseRequest):
    pass


class PromocionUpdateRequest(PromocionBaseRequest):
    pass


class PromocionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_nombre: str | None = None
    producto_id: UUID | None = None
    producto_nombre: str | None = None
    servicio_id: UUID | None = None
    servicio_nombre: str | None = None
    categoria_nodo_id: UUID | None = None
    categoria_nodo_nombre: str | None = None
    codigo: str | None = None
    nombre: str
    descripcion: str | None = None
    tipo: str
    valor_tipo: str
    valor: Decimal
    aplica_a: str
    compra_minima: Decimal
    reglas_json: dict[str, Any] = Field(default_factory=dict)
    prioridad: int
    vigencia_desde: date
    vigencia_hasta: date | None = None
    activa: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 3. SESIONES DE CAJA Y ARQUEO (/api/v1/caja/sesiones) — RN-01, RN-07
# =============================================================================
class CajaAbrirRequest(BaseModel):
    sucursal_id: UUID | None = None
    terminal_id: str = Field(..., min_length=2, max_length=80)
    monto_apertura: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    observaciones: str | None = Field(default=None, max_length=500)

    @field_validator("terminal_id")
    @classmethod
    def clean_terminal_id(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("terminal_id debe tener al menos 2 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def clean_obs(self) -> "CajaAbrirRequest":
        if self.observaciones is not None:
            self.observaciones = self.observaciones.strip() or None
        return self


class CajaMovimientoManualRequest(BaseModel):
    tipo: CajaMovimientoTipoType
    monto: Decimal = Field(..., gt=Decimal("0"))
    motivo: str = Field(..., min_length=3, max_length=300)
    terminal_id: str | None = Field(default=None, max_length=80)

    @field_validator("tipo", mode="before")
    @classmethod
    def normalize_tipo(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("motivo")
    @classmethod
    def clean_motivo(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("El motivo del movimiento es obligatorio (mín. 3 caracteres).")
        return cleaned

    @field_validator("terminal_id")
    @classmethod
    def clean_terminal(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) < 2:
            raise ValueError("terminal_id debe tener al menos 2 caracteres.")
        return cleaned


class CajaCerrarRequest(BaseModel):
    monto_cierre_fisico: Decimal = Field(..., ge=Decimal("0"))
    terminal_id: str | None = Field(default=None, max_length=80)
    observaciones: str | None = Field(default=None, max_length=500)
    cuenta_destino_id: UUID | None = None
    monto_depositar: Decimal | None = Field(default=None, ge=Decimal("0"))

    @model_validator(mode="after")
    def validate_consolidacion(self) -> "CajaCerrarRequest":
        if self.terminal_id is not None:
            self.terminal_id = self.terminal_id.strip() or None
        if self.observaciones is not None:
            self.observaciones = self.observaciones.strip() or None
        if (
            self.monto_depositar is not None
            and self.monto_depositar > Decimal("0")
            and self.cuenta_destino_id is None
        ):
            raise ValueError(
                "Debe especificar 'cuenta_destino_id' cuando 'monto_depositar' es mayor a 0."
            )
        if self.cuenta_destino_id is not None and (
            self.monto_depositar is None or self.monto_depositar <= Decimal("0")
        ):
            raise ValueError(
                "Debe especificar un 'monto_depositar' mayor a 0 al indicar 'cuenta_destino_id'."
            )
        return self


class CajaDesbloquearRequest(BaseModel):
    accion: CajaDesbloqueoAccionType
    motivo: str = Field(..., min_length=5, max_length=500)
    terminal_id: str | None = Field(default=None, max_length=80)
    nuevo_terminal_id: str | None = Field(default=None, max_length=80)

    @field_validator("accion", mode="before")
    @classmethod
    def normalize_accion(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("motivo")
    @classmethod
    def clean_motivo(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError(
                "El motivo de desbloqueo es obligatorio (mín. 5 caracteres)."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_terminal_for_release(self) -> "CajaDesbloquearRequest":
        if self.terminal_id is not None:
            self.terminal_id = self.terminal_id.strip() or None
        if self.nuevo_terminal_id is not None:
            self.nuevo_terminal_id = self.nuevo_terminal_id.strip() or None
        if self.accion == "LIBERAR_TERMINAL" and not self.resolved_terminal_id:
            raise ValueError(
                "Para la acción 'LIBERAR_TERMINAL' debe indicar el nuevo 'terminal_id' (o 'nuevo_terminal_id')."
            )
        return self

    @property
    def resolved_terminal_id(self) -> str | None:
        return self.nuevo_terminal_id or self.terminal_id


class CajaSesionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    usuario_id: UUID
    usuario_nombre: str | None = None
    usuario_cierre_id: UUID | None = None
    usuario_cierre_nombre: str | None = None
    codigo_turno: str | None = None
    estado: str
    terminal_id: str
    ip_apertura: str | None = None
    navegador_so: str | None = None
    terminal_cierre_id: str | None = None
    ip_cierre: str | None = None
    monto_apertura: Decimal
    total_ventas_efectivo: Decimal
    total_ingresos_manuales: Decimal
    total_egresos_manuales: Decimal
    monto_esperado: Decimal
    monto_cierre_fisico: Decimal | None = None
    diferencia_arqueo: Decimal | None = None
    movimientos_caja_json: list[dict[str, Any]] = Field(default_factory=list)
    observaciones: str | None = None
    fecha_apertura: datetime
    fecha_cierre: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CajaEstadoSedeOut(BaseModel):
    sucursal_id: UUID
    sucursal_nombre: str
    limite_cajas: int
    cajas_abiertas_count: int
    sesion_activa: CajaSesionOut | None = None
    sesiones_abiertas_sede: list[CajaSesionOut] = Field(default_factory=list)


# =============================================================================
# 4. VENTAS POS ATÓMICAS Y TBF (/api/v1/ventas)
# =============================================================================
class VentaItemInput(BaseModel):
    tipo_item: VentaTipoItemType
    producto_id: UUID | None = None
    variante_id: UUID | None = None
    servicio_id: UUID | None = None
    almacen_id: UUID | None = None
    lote_id: UUID | None = None
    promocion_id: UUID | None = None
    unidad_medida_sunat: str | None = Field(default=None, max_length=10)
    descripcion: str | None = Field(default=None, max_length=250)
    codigo_afectacion_igv: CodigoAfectacionIgvType | None = None
    cantidad: Decimal = Field(..., gt=Decimal("0"))
    precio_unitario_con_igv: Decimal | None = Field(default=None, ge=Decimal("0"))
    precio_unitario: Decimal | None = Field(default=None, ge=Decimal("0"))
    descuento_linea: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))

    @field_validator("tipo_item", mode="before")
    @classmethod
    def normalize_tipo_item(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @model_validator(mode="after")
    def validate_item_coherence(self) -> "VentaItemInput":
        if self.unidad_medida_sunat is not None:
            self.unidad_medida_sunat = self.unidad_medida_sunat.strip().upper() or None
        if self.descripcion is not None:
            self.descripcion = self.descripcion.strip() or None

        if self.tipo_item == "PRODUCTO":
            if self.producto_id is None:
                raise ValueError("Para ítems PRODUCTO es obligatorio indicar 'producto_id'.")
            if self.servicio_id is not None:
                raise ValueError("Un ítem PRODUCTO no puede tener 'servicio_id'.")
            if self.almacen_id is None:
                raise ValueError("Para ítems PRODUCTO es obligatorio indicar 'almacen_id'.")
            if self.unidad_medida_sunat == "ZZ":
                raise ValueError(
                    "Los ítems PRODUCTO no pueden utilizar unidad de medida 'ZZ' (exclusiva de servicios)."
                )
        elif self.tipo_item == "SERVICIO":
            if self.servicio_id is None:
                raise ValueError("Para ítems SERVICIO es obligatorio indicar 'servicio_id'.")
            if self.producto_id is not None or self.variante_id is not None:
                raise ValueError(
                    "Un ítem SERVICIO no puede incluir 'producto_id' ni 'variante_id' (RN-03)."
                )
            if (
                self.unidad_medida_sunat is not None
                and self.unidad_medida_sunat != "ZZ"
            ):
                raise ValueError(
                    "Los ítems SERVICIO deben utilizar obligatoriamente unidad_medida_sunat 'ZZ' (RN-03)."
                )
        return self

    @property
    def resolved_precio_unitario(self) -> Decimal | None:
        if self.precio_unitario_con_igv is not None:
            return self.precio_unitario_con_igv
        return self.precio_unitario


class VentaPagoInput(BaseModel):
    metodo_pago_id: UUID
    monto: Decimal = Field(..., gt=Decimal("0"))
    cuenta_financiera_id: UUID | None = None
    referencia: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def clean_ref(self) -> "VentaPagoInput":
        if self.referencia is not None:
            self.referencia = self.referencia.strip() or None
        return self


class VentaCuotaInput(BaseModel):
    cuota: int = Field(..., ge=1)
    fecha_de_pago: date
    importe: Decimal = Field(..., gt=Decimal("0"))


class VentaCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    serie_comprobante_id: UUID
    tipo_comprobante: VentaTipoComprobantePosType | None = None
    cliente_id: UUID | None = None
    condicion_pago: VentaCondicionPagoType = "CONTADO"
    terminal_id: str | None = Field(default=None, max_length=80)
    caja_sesion_id: UUID | None = None
    moneda: VentaMonedaType = "PEN"
    tipo_cambio: Decimal = Field(default=Decimal("1.0000"), gt=Decimal("0"))
    descuento_global: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    descuento_total: Decimal | None = Field(default=None, ge=Decimal("0"))
    adelanto_pagado: Decimal | None = Field(default=None, ge=Decimal("0"))
    comprobante_externo_sunat: str | None = Field(default=None, max_length=40)
    oportunidad_origen_id: UUID | None = None
    observaciones: str | None = Field(default=None, max_length=500)
    items: list[VentaItemInput] = Field(..., min_length=1)
    pagos: list[VentaPagoInput] = Field(default_factory=list)
    cuotas: list[VentaCuotaInput] = Field(default_factory=list)
    venta_al_credito_json: list[VentaCuotaInput] | None = None

    @field_validator("tipo_comprobante", "condicion_pago", "moneda", mode="before")
    @classmethod
    def normalize_upper(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @model_validator(mode="after")
    def clean_optional_fields(self) -> "VentaCreateRequest":
        if self.terminal_id is not None:
            self.terminal_id = self.terminal_id.strip() or None
        if self.comprobante_externo_sunat is not None:
            self.comprobante_externo_sunat = (
                self.comprobante_externo_sunat.strip().upper() or None
            )
        if self.observaciones is not None:
            self.observaciones = self.observaciones.strip() or None
        return self

    @property
    def resolved_cuotas(self) -> list[VentaCuotaInput]:
        if self.cuotas:
            return self.cuotas
        return self.venta_al_credito_json or []


class VentaVincularSolRequest(BaseModel):
    comprobante_externo_sunat: str = Field(..., min_length=5, max_length=40)

    @field_validator("comprobante_externo_sunat")
    @classmethod
    def prevalidate_sol(cls, value: str) -> str:
        return validate_comprobante_sol_format(value)


class VentaAnularRequest(BaseModel):
    motivo_anulacion: str = Field(..., min_length=5, max_length=500)

    @field_validator("motivo_anulacion")
    @classmethod
    def clean_motivo_anulacion(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError(
                "El motivo_anulacion es obligatorio y debe contener al menos 5 caracteres."
            )
        return cleaned


class DetalleVentaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    venta_id: UUID
    tipo_item: str
    producto_id: UUID | None = None
    variante_id: UUID | None = None
    servicio_id: UUID | None = None
    almacen_id: UUID | None = None
    lote_id: UUID | None = None
    promocion_id: UUID | None = None
    unidad_medida_sunat: str
    codigo_item: str | None = None
    descripcion: str
    codigo_afectacion_igv: str
    tipo_igv_nubefact: int
    cantidad: Decimal
    valor_unitario_sin_igv: Decimal
    precio_unitario_con_igv: Decimal
    descuento_linea: Decimal
    subtotal_sin_igv: Decimal
    igv_linea: Decimal
    total_linea: Decimal
    costo_unitario_snapshot: Decimal | None = None
    created_at: datetime


class CuentaCobrarResumenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    tipo: str
    estado: str
    moneda: str
    monto_total: Decimal
    subtotal_sin_igv: Decimal
    igv_monto: Decimal
    monto_pagado: Decimal
    saldo_pendiente: Decimal
    fecha_emision: date
    fecha_vencimiento: date
    cuotas_json: list[dict[str, Any]] = Field(default_factory=list)


class VentaListItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    sucursal_nombre: str | None = None
    caja_sesion_id: UUID | None = None
    usuario_id: UUID
    usuario_nombre: str | None = None
    cliente_id: UUID | None = None
    cliente_nombre: str | None = None
    cliente_tipo_documento: str | None = None
    cliente_numero_documento: str | None = None
    serie_comprobante_id: UUID
    metodo_pago_id: UUID | None = None
    metodo_pago_nombre: str | None = None
    tipo_comprobante: str
    serie: str
    correlativo: int
    numero_comprobante: str
    condicion_pago: str
    moneda: str
    tipo_cambio: Decimal
    importe_bruto: Decimal
    descuento_total: Decimal
    subtotal_sin_igv: Decimal
    porcentaje_igv: Decimal
    igv_total: Decimal
    total: Decimal
    adelanto_pagado: Decimal
    canal_emision: str
    comprobante_externo_sunat: str | None = None
    estado_venta: str
    estado_sunat: str
    cantidad_items: int = 0
    fecha: datetime
    fecha_anulacion: datetime | None = None
    motivo_anulacion: str | None = None
    created_at: datetime
    updated_at: datetime


class VentaDetailOut(VentaListItemOut):
    cliente_direccion: str | None = None
    cliente_email: str | None = None
    serie_codigo_sunat_tipo: str | None = None
    serie_es_contingencia_sol: bool | None = None
    oportunidad_origen_id: UUID | None = None
    anulado_por_id: UUID | None = None
    anulado_por_nombre: str | None = None
    referencia_pago: str | None = None
    pagos_detalle_json: list[dict[str, Any]] = Field(default_factory=list)
    venta_al_credito_json: list[dict[str, Any]] = Field(default_factory=list)
    aceptada_por_sunat: bool | None = None
    sunat_responsecode: str | None = None
    sunat_description: str | None = None
    codigo_error_nubefact: int | None = None
    hash_cpe: str | None = None
    cadena_qr: str | None = None
    enlace_nubefact: str | None = None
    enlace_pdf: str | None = None
    enlace_xml: str | None = None
    enlace_cdr: str | None = None
    observaciones: str | None = None
    detalles: list[DetalleVentaOut] = Field(default_factory=list)
    cuenta_cobrar: CuentaCobrarResumenOut | None = None
