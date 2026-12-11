from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal
from typing import Any, Generic, Literal, TypeVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.security import PERMISSION_CATALOG

T = TypeVar("T")

ModoFacturacionType = Literal[
    "INTERNO_PRE_FORMALIZACION",
    "HIBRIDO_MANUAL_SOL",
    "NUBEFACT_DEMO",
    "NUBEFACT_PRODUCCION",
]

FormatoPdfType = Literal["TICKET", "A4", "A5"]
MonedaBaseType = Literal["PEN", "USD"]
SexoType = Literal["Masculino", "Femenino"]


def _normalize_sexo_value(value: Any) -> Any:
    if value is None:
        return None
    cleaned = str(value).strip().lower()
    if cleaned in {"m", "masculino"}:
        return "Masculino"
    if cleaned in {"f", "femenino"}:
        return "Femenino"
    return value

TipoComprobanteType = Literal[
    "NOTA_VENTA",
    "BOLETA",
    "FACTURA",
    "NOTA_CREDITO",
    "NOTA_DEBITO",
]
CodigoSunatTipoType = Literal["NV", "00", "01", "03", "07", "08"]

MetodoPagoTipoType = Literal["cash", "digital", "bank", "pos"]
ModoEnrutamientoType = Literal[
    "CAJA_TURNO_ACTIVA",
    "CUENTA_CORPORATIVA",
    "CUENTA_POR_SUCURSAL",
]


class PaginatedResponse(BaseModel, Generic[T]):
    items: list[T]
    total: int
    limit: int
    offset: int


# =============================================================================
# 1. AUTH & PERFIL (/api/v1/auth)
# =============================================================================
class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=256)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned:
            raise ValueError("Formato de correo electrónico inválido.")
        return cleaned


class RefreshTokenRequest(BaseModel):
    refresh_token: str = Field(..., min_length=10)


class UserProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    auth_user_id: UUID | None = None
    empresa_id: UUID
    sucursal_id: UUID | None = None
    sucursal_codigo: str | None = None
    sucursal_nombre: str | None = None
    rol_id: UUID
    rol_codigo: str
    rol_nombre: str
    alcance: str
    es_master: bool
    permisos_json: dict[str, dict[str, bool]] = Field(default_factory=dict)
    tipo_documento_id: UUID | None = None
    numero_documento: str | None = None
    username: str
    email: str
    nombres: str
    apellidos: str | None = None
    sexo: SexoType = "Masculino"
    telefono: str | None = None
    activo: bool
    ultimo_acceso: datetime | None = None


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    expires_in: int
    token_type: str = "bearer"
    user: UserProfileOut


class ProfileUpdateRequest(BaseModel):
    nombres: str | None = Field(default=None, min_length=1, max_length=100)
    apellidos: str | None = Field(default=None, max_length=100)
    sexo: SexoType | None = None
    telefono: str | None = Field(default=None, max_length=20)
    tipo_documento_id: UUID | None = None
    numero_documento: str | None = Field(default=None, max_length=20)

    @field_validator("sexo", mode="before")
    @classmethod
    def normalize_sexo(cls, value: Any) -> Any:
        return _normalize_sexo_value(value)


# =============================================================================
# 2. CATÁLOGOS BASE (/api/v1/catalogos-base)
# =============================================================================
class TipoDocumentoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    codigo: str
    codigo_sunat: str
    nombre: str
    longitud_exacta: int | None = None
    longitud_min: int
    longitud_max: int
    solo_numerico: bool
    activo: bool


class UnidadMedidaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    codigo: str
    codigo_sunat: str
    nombre: str
    simbolo: str
    es_servicio: bool
    permite_decimales: bool
    activo: bool


class CuentaFinancieraCatalogoOut(BaseModel):
    id: UUID
    sucursal_id: UUID | None = None
    es_corporativa: bool
    codigo: str | None = None
    nombre: str
    tipo_cuenta: str
    entidad: str | None = None
    moneda: str
    saldo_actual: Decimal
    activa: bool


# =============================================================================
# 3. EMPRESA (/api/v1/empresa) — Validación RN-04 (sin RUS) y RN-06 (4 modos)
# =============================================================================
class EmpresaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    tipo_documento_id: UUID | None = None
    tipo_documento_codigo: str
    numero_documento: str
    razon_social: str
    nombre_comercial: str | None = None
    direccion: str
    distrito: str | None = None
    provincia: str | None = None
    departamento: str | None = None
    ciudad: str | None = None
    ubigeo: str
    codigo_establecimiento: str
    telefono: str | None = None
    email: str | None = None
    encargado: str | None = None
    logo_url: str | None = None
    qr_url: str | None = None
    moneda_base: str
    porcentaje_igv: Decimal
    limite_cajas_simultaneas: int
    modo_facturacion: str
    nubefact_ruta_api: str | None = None
    tiene_nubefact_token: bool
    formato_de_pdf: str
    enviar_automaticamente_a_la_sunat: bool
    enviar_automaticamente_al_cliente: bool
    usuario_sol_secundario: str | None = None
    pie_factura: str | None = None
    cuenta_bancaria_referencia: str | None = None
    activo: bool
    created_at: datetime
    updated_at: datetime


class EmpresaUpdateRequest(BaseModel):
    tipo_documento_codigo: str = Field(..., min_length=2, max_length=16)
    numero_documento: str = Field(..., min_length=8, max_length=15)
    razon_social: str = Field(..., min_length=2, max_length=120)
    nombre_comercial: str | None = Field(default=None, max_length=120)
    direccion: str = Field(..., min_length=3, max_length=200)
    distrito: str | None = Field(default=None, max_length=80)
    provincia: str | None = Field(default=None, max_length=80)
    departamento: str | None = Field(default=None, max_length=80)
    ciudad: str | None = Field(default=None, max_length=80)
    ubigeo: str = Field(default="150122", min_length=6, max_length=6)
    codigo_establecimiento: str = Field(default="0000", min_length=4, max_length=4)
    telefono: str | None = Field(default=None, max_length=20)
    email: str | None = Field(default=None, max_length=120)
    encargado: str | None = Field(default=None, max_length=100)
    logo_url: str | None = None
    qr_url: str | None = None
    moneda_base: MonedaBaseType = "PEN"
    porcentaje_igv: Decimal = Field(
        default=Decimal("18.00"), ge=Decimal("0"), le=Decimal("100")
    )
    limite_cajas_simultaneas: int = Field(default=2, ge=1, le=50)
    modo_facturacion: ModoFacturacionType = "INTERNO_PRE_FORMALIZACION"
    nubefact_ruta_api: str | None = None
    # None significa "conservar token actual en BD si existe"; string no vacío lo actualiza.
    nubefact_token: str | None = None
    formato_de_pdf: FormatoPdfType = "TICKET"
    enviar_automaticamente_a_la_sunat: bool = True
    enviar_automaticamente_al_cliente: bool = False
    usuario_sol_secundario: str | None = Field(default=None, max_length=80)
    pie_factura: str | None = None
    cuenta_bancaria_referencia: str | None = Field(default=None, max_length=120)

    @field_validator("tipo_documento_codigo")
    @classmethod
    def validate_tipo_documento_sin_rus(cls, value: str) -> str:
        normalized = value.strip().upper()
        if normalized == "RUS":
            raise ValueError(
                "El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04)."
            )
        if normalized not in {"DNI", "CE", "RUC"}:
            raise ValueError(
                "Para la empresa titular, tipo_documento_codigo debe ser DNI, CE o RUC."
            )
        return normalized

    @field_validator("ubigeo")
    @classmethod
    def validate_ubigeo(cls, value: str) -> str:
        cleaned = value.strip()
        if not re.fullmatch(r"\d{6}", cleaned):
            raise ValueError("El ubigeo debe contener exactamente 6 dígitos numéricos.")
        return cleaned

    @field_validator("codigo_establecimiento")
    @classmethod
    def validate_codigo_establecimiento(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) != 4:
            raise ValueError(
                "codigo_establecimiento debe tener exactamente 4 caracteres (ej. '0000')."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_modo_facturacion_rules(self) -> "EmpresaUpdateRequest":
        doc_type = self.tipo_documento_codigo
        doc_num = self.numero_documento.strip()
        self.numero_documento = doc_num

        # Validación de estructura por tipo de documento (RN-04)
        if doc_type == "DNI" and not re.fullmatch(r"\d{8}", doc_num):
            raise ValueError("El DNI debe contener exactamente 8 dígitos numéricos.")
        if doc_type == "CE" and not re.fullmatch(r"[A-Za-z0-9]{9}", doc_num):
            raise ValueError("El Carnet de Extranjería (CE) debe tener 9 caracteres.")
        if doc_type == "RUC" and not re.fullmatch(r"\d{11}", doc_num):
            raise ValueError("El RUC debe contener exactamente 11 dígitos numéricos.")

        if self.nubefact_ruta_api is not None:
            self.nubefact_ruta_api = self.nubefact_ruta_api.strip() or None

        # Reglas RN-06 por modo_facturacion
        if self.modo_facturacion == "HIBRIDO_MANUAL_SOL":
            if doc_type != "RUC":
                raise ValueError(
                    "El modo HIBRIDO_MANUAL_SOL exige RUC de 11 dígitos (RN-06)."
                )

        elif self.modo_facturacion in {"NUBEFACT_DEMO", "NUBEFACT_PRODUCCION"}:
            if doc_type != "RUC":
                raise ValueError(
                    f"El modo {self.modo_facturacion} exige RUC de 11 dígitos (RN-06)."
                )
            if not self.nubefact_ruta_api:
                raise ValueError(
                    f"El modo {self.modo_facturacion} exige nubefact_ruta_api válida."
                )
            if not self.nubefact_ruta_api.startswith(("http://", "https://")):
                raise ValueError("nubefact_ruta_api debe iniciar con http:// o https://.")
            if self.nubefact_token is not None and not self.nubefact_token.strip():
                raise ValueError(
                    f"El modo {self.modo_facturacion} no permite nubefact_token vacío."
                )

        if self.nubefact_token is not None:
            self.nubefact_token = self.nubefact_token.strip() or None

        return self


# =============================================================================
# 4. SUCURSALES (/api/v1/sucursales)
# =============================================================================
class SucursalBase(BaseModel):
    codigo: str = Field(..., min_length=2, max_length=20)
    codigo_establecimiento_sunat: str = Field(
        default="0000", min_length=4, max_length=4
    )
    nombre: str = Field(..., min_length=2, max_length=100)
    direccion: str | None = Field(default=None, max_length=200)
    distrito: str | None = Field(default=None, max_length=80)
    ciudad: str | None = Field(default=None, max_length=80)
    ubigeo: str | None = Field(default=None, min_length=6, max_length=6)
    telefono: str | None = Field(default=None, max_length=20)
    email: str | None = Field(default=None, max_length=120)
    encargado: str | None = Field(default=None, max_length=100)
    es_principal: bool = False
    limite_cajas: int = Field(default=2, ge=1, le=50)

    @field_validator("codigo")
    @classmethod
    def normalize_codigo(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("ubigeo")
    @classmethod
    def validate_optional_ubigeo(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not re.fullmatch(r"\d{6}", cleaned):
            raise ValueError("ubigeo debe tener 6 dígitos numéricos.")
        return cleaned


class SucursalCreateRequest(SucursalBase):
    activa: bool = True


class SucursalUpdateRequest(SucursalBase):
    pass


class EstadoActivoPatch(BaseModel):
    activo: bool | None = None
    activa: bool | None = None

    @model_validator(mode="after")
    def ensure_flag_present(self) -> "EstadoActivoPatch":
        if self.activo is None and self.activa is None:
            raise ValueError("Debe enviar el campo booleano 'activo' o 'activa'.")
        return self

    @property
    def resolved_bool(self) -> bool:
        if self.activa is not None:
            return self.activa
        return bool(self.activo)


class SucursalOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    codigo: str
    codigo_establecimiento_sunat: str
    nombre: str
    direccion: str | None = None
    distrito: str | None = None
    ciudad: str | None = None
    ubigeo: str | None = None
    telefono: str | None = None
    email: str | None = None
    encargado: str | None = None
    es_principal: bool
    limite_cajas: int
    activa: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 5. SERIES DE COMPROBANTE (/api/v1/series)
# =============================================================================
class SerieComprobanteBase(BaseModel):
    sucursal_id: UUID
    tipo_comprobante: TipoComprobanteType
    codigo_sunat_tipo: CodigoSunatTipoType
    tipo_nubefact: Literal[1, 2, 3, 4] | None = None
    serie: str = Field(..., min_length=3, max_length=8)
    correlativo_actual: int = Field(default=0, ge=0)
    es_contingencia_sol: bool = False

    @field_validator("serie")
    @classmethod
    def normalize_serie(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{3,8}", cleaned):
            raise ValueError("La serie debe ser alfanumérica de 3 a 8 caracteres.")
        return cleaned


class SerieComprobanteCreateRequest(SerieComprobanteBase):
    activa: bool = True


class SerieComprobanteUpdateRequest(SerieComprobanteBase):
    pass


class SerieComprobanteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID
    tipo_comprobante: str
    codigo_sunat_tipo: str
    tipo_nubefact: int | None = None
    serie: str
    correlativo_actual: int
    es_contingencia_sol: bool
    activa: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 6. MÉTODOS DE PAGO (/api/v1/metodos-pago) — Coherencia RN-07
# =============================================================================
class MetodoPagoBase(BaseModel):
    sucursal_id: UUID | None = None
    codigo: str = Field(..., min_length=2, max_length=30)
    nombre: str = Field(..., min_length=2, max_length=80)
    tipo: MetodoPagoTipoType
    es_efectivo: bool = False
    requiere_referencia: bool = False
    comision_porcentaje: Decimal = Field(
        default=Decimal("0.00"), ge=Decimal("0"), le=Decimal("100")
    )
    disponible_en_pos: bool = True
    disponible_en_tesoreria: bool = True
    modo_enrutamiento: ModoEnrutamientoType
    cuenta_corporativa_id: UUID | None = None
    mapeo_sucursales_json: dict[str, str] = Field(default_factory=dict)
    qr_por_sucursal_json: dict[str, Any] = Field(default_factory=dict)
    qr_url: str | None = None
    detalles_json: dict[str, Any] = Field(default_factory=dict)
    descripcion: str | None = None

    @field_validator("codigo")
    @classmethod
    def normalize_codigo(cls, value: str) -> str:
        cleaned = re.sub(r"\s+", "_", value.strip().upper())
        if not re.fullmatch(r"[A-Z0-9_-]{2,30}", cleaned):
            raise ValueError("codigo de método de pago inválido.")
        return cleaned

    @model_validator(mode="after")
    def validate_enrutamiento_coherencia(self) -> "MetodoPagoBase":
        if self.es_efectivo:
            if self.modo_enrutamiento != "CAJA_TURNO_ACTIVA":
                raise ValueError(
                    "Un método con es_efectivo=true debe usar modo_enrutamiento='CAJA_TURNO_ACTIVA' (RN-07)."
                )
            if self.tipo != "cash":
                raise ValueError("Un método con es_efectivo=true debe tener tipo='cash'.")
            if self.cuenta_corporativa_id is not None:
                raise ValueError(
                    "Un método en efectivo no puede asociarse a cuenta_corporativa_id (RN-07)."
                )
            if self.mapeo_sucursales_json:
                raise ValueError(
                    "Un método en efectivo no puede tener mapeo_sucursales_json hacia cuentas financieras (RN-07)."
                )
        else:
            if self.modo_enrutamiento == "CAJA_TURNO_ACTIVA":
                raise ValueError(
                    "Los métodos no-efectivo no pueden enrutarse a CAJA_TURNO_ACTIVA; deben usar CUENTA_CORPORATIVA o CUENTA_POR_SUCURSAL (RN-07)."
                )
            if self.modo_enrutamiento == "CUENTA_CORPORATIVA":
                if self.cuenta_corporativa_id is None:
                    raise ValueError(
                        "modo_enrutamiento='CUENTA_CORPORATIVA' exige cuenta_corporativa_id."
                    )
            elif self.modo_enrutamiento == "CUENTA_POR_SUCURSAL":
                if not self.mapeo_sucursales_json:
                    raise ValueError(
                        "modo_enrutamiento='CUENTA_POR_SUCURSAL' exige al menos un mapeo {sucursal_id: cuenta_id} en mapeo_sucursales_json."
                    )
                normalized_map: dict[str, str] = {}
                for branch_key, account_val in self.mapeo_sucursales_json.items():
                    try:
                        b_uuid = str(UUID(str(branch_key)))
                        a_uuid = str(UUID(str(account_val)))
                    except ValueError as exc:
                        raise ValueError(
                            "Las claves y valores de mapeo_sucursales_json deben ser UUIDs válidos."
                        ) from exc
                    normalized_map[b_uuid] = a_uuid
                self.mapeo_sucursales_json = normalized_map

        return self


class MetodoPagoCreateRequest(MetodoPagoBase):
    activo: bool = True


class MetodoPagoUpdateRequest(MetodoPagoBase):
    pass


class MetodoPagoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    codigo: str
    nombre: str
    tipo: str
    es_efectivo: bool
    requiere_referencia: bool
    comision_porcentaje: Decimal
    disponible_en_pos: bool
    disponible_en_tesoreria: bool
    modo_enrutamiento: str
    cuenta_corporativa_id: UUID | None = None
    mapeo_sucursales_json: dict[str, Any]
    qr_por_sucursal_json: dict[str, Any]
    qr_url: str | None = None
    detalles_json: dict[str, Any]
    descripcion: str | None = None
    activo: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 7. ROLES Y PERMISOS (/api/v1/roles) — RBAC 14 Módulos
# =============================================================================
def validate_and_sanitize_permisos_json(
    raw: dict[str, dict[str, bool]],
) -> dict[str, dict[str, bool]]:
    sanitized: dict[str, dict[str, bool]] = {}
    for modulo, acciones in raw.items():
        if modulo not in PERMISSION_CATALOG:
            raise ValueError(
                f"Módulo RBAC desconocido: '{modulo}'. Debe pertenecer a los 14 módulos oficiales."
            )
        if not isinstance(acciones, dict):
            raise ValueError(f"Las acciones del módulo '{modulo}' deben ser un objeto.")
        allowed_actions = PERMISSION_CATALOG[modulo]
        sanitized[modulo] = {}
        for accion, enabled in acciones.items():
            if accion not in allowed_actions:
                raise ValueError(
                    f"Acción desconocida '{modulo}.{accion}' en PERMISSION_CATALOG."
                )
            sanitized[modulo][accion] = bool(enabled)

    # Roles no-MASTER siempre tienen alcance SUCURSAL (nunca GLOBAL)
    alcance_perms = dict(sanitized.get("alcance", {}))
    alcance_perms["GLOBAL"] = False
    alcance_perms.setdefault("SUCURSAL", True)
    sanitized["alcance"] = alcance_perms
    return sanitized


class RolCreateRequest(BaseModel):
    codigo: str = Field(..., min_length=2, max_length=50)
    nombre: str = Field(..., min_length=2, max_length=80)
    descripcion: str | None = None
    alcance: str = "SUCURSAL"
    permisos_json: dict[str, dict[str, bool]] = Field(default_factory=dict)
    clonar_de_rol_id: UUID | None = None
    activo: bool = True

    @field_validator("codigo")
    @classmethod
    def normalize_codigo(cls, value: str) -> str:
        return re.sub(r"\s+", "_", value.strip().upper())

    @field_validator("permisos_json")
    @classmethod
    def check_permisos(
        cls, value: dict[str, dict[str, bool]]
    ) -> dict[str, dict[str, bool]]:
        if not value:
            return {}
        return validate_and_sanitize_permisos_json(value)


class RolUpdateRequest(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=80)
    descripcion: str | None = None
    permisos_json: dict[str, dict[str, bool]] = Field(default_factory=dict)
    activo: bool = True

    @field_validator("permisos_json")
    @classmethod
    def check_permisos(
        cls, value: dict[str, dict[str, bool]]
    ) -> dict[str, dict[str, bool]]:
        return validate_and_sanitize_permisos_json(value)


class RolOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    codigo: str
    nombre: str
    descripcion: str | None = None
    es_sistema: bool
    alcance: str
    permisos_json: dict[str, Any]
    activo: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 8. USUARIOS (/api/v1/usuarios)
# =============================================================================
class UsuarioCreateRequest(BaseModel):
    sucursal_id: UUID | None = None
    rol_id: UUID
    tipo_documento_id: UUID | None = None
    username: str = Field(..., min_length=3, max_length=60)
    email: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=8, max_length=128)
    nombres: str = Field(..., min_length=1, max_length=100)
    apellidos: str | None = Field(default=None, max_length=100)
    sexo: SexoType = "Masculino"
    numero_documento: str | None = Field(default=None, max_length=20)
    telefono: str | None = Field(default=None, max_length=20)
    es_master: bool = False
    activo: bool = True

    @field_validator("sexo", mode="before")
    @classmethod
    def normalize_sexo(cls, value: Any) -> Any:
        if value is None or str(value).strip() == "":
            return "Masculino"
        return _normalize_sexo_value(value)

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9._-]{3,60}", cleaned):
            raise ValueError(
                "username solo permite letras minúsculas, números, puntos, guiones y guiones bajos."
            )
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned:
            raise ValueError("Correo electrónico inválido.")
        return cleaned


class UsuarioUpdateRequest(BaseModel):
    sucursal_id: UUID | None = None
    rol_id: UUID
    tipo_documento_id: UUID | None = None
    nombres: str = Field(..., min_length=1, max_length=100)
    apellidos: str | None = Field(default=None, max_length=100)
    sexo: SexoType = "Masculino"
    numero_documento: str | None = Field(default=None, max_length=20)
    telefono: str | None = Field(default=None, max_length=20)
    password: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("sexo", mode="before")
    @classmethod
    def normalize_sexo(cls, value: Any) -> Any:
        if value is None or str(value).strip() == "":
            return "Masculino"
        return _normalize_sexo_value(value)


class UsuarioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    auth_user_id: UUID | None = None
    empresa_id: UUID
    sucursal_id: UUID | None = None
    rol_id: UUID
    rol_codigo: str | None = None
    rol_nombre: str | None = None
    tipo_documento_id: UUID | None = None
    username: str
    email: str
    nombres: str
    apellidos: str | None = None
    sexo: SexoType = "Masculino"
    numero_documento: str | None = None
    telefono: str | None = None
    es_master: bool
    activo: bool
    ultimo_acceso: datetime | None = None
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 9. AUDITORÍA (/api/v1/auditoria) — Solo lectura estricta (RN-08)
# =============================================================================
class AuditoriaLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    usuario_id: UUID | None = None
    usuario_nombre: str
    rol_codigo: str | None = None
    modulo: str
    tipo_accion: str
    entidad_nombre: str | None = None
    entidad_id: UUID | None = None
    descripcion_legible: str
    datos_previos_json: dict[str, Any] | None = None
    datos_nuevos_json: dict[str, Any] | None = None
    ip_origen: str | None = None
    terminal_id: str | None = None
    user_agent: str | None = None
    fecha: datetime
    created_at: datetime
