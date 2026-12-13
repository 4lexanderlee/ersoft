from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

NivelCategoriaType = Literal["FAMILIA", "CATEGORIA", "SUBCATEGORIA"]
TipoProductoType = Literal["ESTANDAR", "VARIANTES"]
AfectacionIgvType = Literal["10", "20", "30"]
TipoIgvNubefactType = Literal[1, 8, 9]

AFECTACION_TO_NUBEFACT_IGV: dict[str, int] = {
    "10": 1,
    "20": 8,
    "30": 9,
}


def resolve_igv_pair(
    codigo_afectacion_igv: str,
    tipo_igv_nubefact: int | None,
) -> tuple[str, int]:
    code = str(codigo_afectacion_igv or "10").strip()
    if code not in AFECTACION_TO_NUBEFACT_IGV:
        raise ValueError("codigo_afectacion_igv debe ser '10', '20' o '30'.")
    expected_nubefact = AFECTACION_TO_NUBEFACT_IGV[code]
    if tipo_igv_nubefact is None:
        return code, expected_nubefact
    if int(tipo_igv_nubefact) not in {1, 8, 9}:
        raise ValueError("tipo_igv_nubefact debe ser 1, 8 o 9.")
    if int(tipo_igv_nubefact) != expected_nubefact:
        raise ValueError(
            f"Incoherencia tributaria: codigo_afectacion_igv='{code}' exige tipo_igv_nubefact={expected_nubefact}."
        )
    return code, expected_nubefact


# =============================================================================
# 1. CATEGORÍAS 3 NIVELES (/api/v1/categorias)
# =============================================================================
class CategoriaCreateRequest(BaseModel):
    nivel: NivelCategoriaType
    parent_id: UUID | None = None
    sucursal_id: UUID | None = None
    codigo: str | None = Field(default=None, max_length=40)
    nombre: str = Field(..., min_length=1, max_length=100)
    descripcion: str | None = None
    orden: int = Field(default=0, ge=0)
    activo: bool = True

    @field_validator("nivel", mode="before")
    @classmethod
    def normalize_nivel(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El nombre de la categoría no puede estar vacío.")
        return cleaned

    @model_validator(mode="after")
    def validate_hierarchy_shape(self) -> "CategoriaCreateRequest":
        if self.nivel == "FAMILIA" and self.parent_id is not None:
            raise ValueError("Un nodo de nivel FAMILIA no puede tener parent_id.")
        if self.nivel in {"CATEGORIA", "SUBCATEGORIA"} and self.parent_id is None:
            raise ValueError(
                f"Un nodo de nivel {self.nivel} requiere parent_id obligatorio."
            )
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class CategoriaUpdateRequest(BaseModel):
    parent_id: UUID | None = None
    codigo: str | None = Field(default=None, max_length=40)
    nombre: str = Field(..., min_length=1, max_length=100)
    descripcion: str | None = None
    orden: int = Field(default=0, ge=0)
    activo: bool = True

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El nombre de la categoría no puede estar vacío.")
        return cleaned

    @model_validator(mode="after")
    def clean_codigo(self) -> "CategoriaUpdateRequest":
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class CategoriaNodoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    parent_id: UUID | None = None
    nivel: str
    codigo: str | None = None
    nombre: str
    descripcion: str | None = None
    orden: int
    activo: bool
    created_at: datetime
    updated_at: datetime


class CategoriaTreeNodeOut(CategoriaNodoOut):
    children: list["CategoriaTreeNodeOut"] = Field(default_factory=list)


CategoriaTreeNodeOut.model_rebuild()


class CategoriasCatalogoOut(BaseModel):
    tree: list[CategoriaTreeNodeOut]
    items: list[CategoriaNodoOut]
    total: int


# =============================================================================
# 2. PRODUCTOS Y VARIANTES (/api/v1/productos)
# =============================================================================
class ProductoVarianteInput(BaseModel):
    id: UUID | None = None
    sku: str | None = Field(default=None, max_length=60)
    codigo_barras: str | None = Field(default=None, max_length=60)
    talla: str | None = Field(default=None, max_length=30)
    color: str | None = Field(default=None, max_length=40)
    nombre_variante: str | None = Field(default=None, max_length=120)
    atributos_json: dict[str, Any] = Field(default_factory=dict)
    precio_venta: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    costo_compra: Decimal = Field(default=Decimal("0.0000"), ge=Decimal("0"))
    activo: bool = True
    stock_inicial: Decimal = Field(default=Decimal("0.000"), ge=Decimal("0"))
    almacen_id: UUID | None = None
    lote_id: UUID | None = None
    ubicacion_fisica: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def clean_fields(self) -> "ProductoVarianteInput":
        if self.sku is not None:
            self.sku = self.sku.strip().upper() or None
        if self.codigo_barras is not None:
            self.codigo_barras = self.codigo_barras.strip() or None
        if self.nombre_variante is not None:
            self.nombre_variante = self.nombre_variante.strip() or None
        return self


class ProductoBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    unidad_medida_id: UUID
    familia_id: UUID | None = None
    categoria_id: UUID | None = None
    subcategoria_id: UUID | None = None
    sku: str | None = Field(default=None, max_length=60)
    codigo_barras: str | None = Field(default=None, max_length=60)
    codigo_producto_sunat: str | None = Field(default=None, max_length=20)
    nombre: str = Field(..., min_length=1, max_length=160)
    descripcion: str | None = None
    tipo_producto: TipoProductoType = "ESTANDAR"
    codigo_afectacion_igv: AfectacionIgvType = "10"
    tipo_igv_nubefact: TipoIgvNubefactType | None = None
    permite_decimales: bool = False
    precio_venta: Decimal = Field(..., ge=Decimal("0"))
    costo_compra: Decimal = Field(default=Decimal("0.0000"), ge=Decimal("0"))
    stock_minimo: Decimal = Field(default=Decimal("0.000"), ge=Decimal("0"))
    atributos_json: dict[str, Any] = Field(default_factory=dict)
    imagen_url: str | None = None
    activo: bool = True
    variantes: list[ProductoVarianteInput] = Field(default_factory=list)

    @field_validator("tipo_producto", mode="before")
    @classmethod
    def normalize_tipo_producto(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("nombre")
    @classmethod
    def validate_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El nombre del producto es obligatorio.")
        return cleaned

    @model_validator(mode="after")
    def validate_product_rules(self) -> "ProductoBaseRequest":
        code, nubefact_igv = resolve_igv_pair(
            self.codigo_afectacion_igv, self.tipo_igv_nubefact
        )
        self.codigo_afectacion_igv = code  # type: ignore[assignment]
        self.tipo_igv_nubefact = nubefact_igv  # type: ignore[assignment]

        if self.sku is not None:
            self.sku = self.sku.strip().upper() or None
        if self.codigo_barras is not None:
            self.codigo_barras = self.codigo_barras.strip() or None
        if self.codigo_producto_sunat is not None:
            self.codigo_producto_sunat = self.codigo_producto_sunat.strip() or None

        if self.tipo_producto == "VARIANTES" and len(self.variantes) == 0:
            raise ValueError(
                "Un producto con tipo_producto='VARIANTES' debe incluir al menos una variante."
            )
        if self.tipo_producto == "ESTANDAR" and len(self.variantes) > 0:
            raise ValueError(
                "Un producto con tipo_producto='ESTANDAR' no puede incluir variantes."
            )

        seen_skus: set[str] = set()
        for v in self.variantes:
            if v.sku:
                if v.sku in seen_skus:
                    raise ValueError(
                        f"SKU de variante duplicado en la solicitud: '{v.sku}'."
                    )
                seen_skus.add(v.sku)

        return self


class ProductoCreateRequest(ProductoBaseRequest):
    stock_inicial: Decimal = Field(default=Decimal("0.000"), ge=Decimal("0"))
    almacen_id: UUID | None = None
    lote_id: UUID | None = None
    ubicacion_fisica: str | None = Field(default=None, max_length=80)


class ProductoUpdateRequest(ProductoBaseRequest):
    pass


class InventarioPosicionOut(BaseModel):
    id: UUID
    sucursal_id: UUID
    almacen_id: UUID
    almacen_nombre: str | None = None
    lote_id: UUID | None = None
    lote_codigo: str | None = None
    lote_nombre: str | None = None
    producto_id: UUID
    variante_id: UUID | None = None
    stock_actual: Decimal
    stock_comprometido: Decimal
    costo_promedio: Decimal | None = None
    ubicacion_fisica: str | None = None


class ProductoVarianteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    producto_id: UUID
    sku: str
    codigo_barras: str | None = None
    talla: str | None = None
    color: str | None = None
    nombre_variante: str | None = None
    atributos_json: dict[str, Any]
    precio_venta: Decimal
    costo_compra: Decimal | None = None
    stock_actual: Decimal = Decimal("0.000")
    activo: bool
    created_at: datetime
    updated_at: datetime


class ProductoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    unidad_medida_id: UUID
    unidad_medida_codigo: str | None = None
    unidad_medida_simbolo: str | None = None
    familia_id: UUID | None = None
    familia_nombre: str | None = None
    categoria_id: UUID | None = None
    categoria_nombre: str | None = None
    subcategoria_id: UUID | None = None
    subcategoria_nombre: str | None = None
    sku: str
    codigo_barras: str | None = None
    codigo_producto_sunat: str | None = None
    nombre: str
    descripcion: str | None = None
    tipo_producto: str
    codigo_afectacion_igv: str
    tipo_igv_nubefact: int
    permite_decimales: bool
    precio_venta: Decimal
    costo_compra: Decimal | None = None
    costo_promedio: Decimal | None = None
    stock_minimo: Decimal
    stock_total: Decimal = Decimal("0.000")
    stock_comprometido_total: Decimal = Decimal("0.000")
    atributos_json: dict[str, Any]
    imagen_url: str | None = None
    activo: bool
    variantes: list[ProductoVarianteOut] = Field(default_factory=list)
    existencias: list[InventarioPosicionOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 3. SERVICIOS (/api/v1/servicios — RN-03 Unidad SUNAT ZZ)
# =============================================================================
class ServicioBaseRequest(BaseModel):
    sucursal_id: UUID | None = None
    familia_id: UUID | None = None
    categoria_id: UUID | None = None
    codigo: str | None = Field(default=None, max_length=40)
    codigo_afectacion_igv: AfectacionIgvType = "10"
    tipo_igv_nubefact: TipoIgvNubefactType | None = None
    nombre: str = Field(..., min_length=1, max_length=160)
    descripcion: str | None = None
    precio_venta: Decimal = Field(..., ge=Decimal("0"))
    costo_referencial: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0"))
    duracion_estimada_min: int | None = Field(default=None, gt=0)
    activo: bool = True

    @field_validator("nombre")
    @classmethod
    def clean_nombre(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El nombre del servicio es obligatorio.")
        return cleaned

    @model_validator(mode="after")
    def normalize_fields(self) -> "ServicioBaseRequest":
        code, nubefact_igv = resolve_igv_pair(
            self.codigo_afectacion_igv, self.tipo_igv_nubefact
        )
        self.codigo_afectacion_igv = code  # type: ignore[assignment]
        self.tipo_igv_nubefact = nubefact_igv  # type: ignore[assignment]
        if self.codigo is not None:
            self.codigo = self.codigo.strip().upper() or None
        return self


class ServicioCreateRequest(ServicioBaseRequest):
    pass


class ServicioUpdateRequest(ServicioBaseRequest):
    pass


class ServicioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    empresa_id: UUID
    sucursal_id: UUID | None = None
    unidad_medida_id: UUID
    familia_id: UUID | None = None
    familia_nombre: str | None = None
    categoria_id: UUID | None = None
    categoria_nombre: str | None = None
    codigo: str
    codigo_sunat_unidad: str = "ZZ"
    codigo_afectacion_igv: str
    tipo_igv_nubefact: int
    nombre: str
    descripcion: str | None = None
    precio_venta: Decimal
    costo_referencial: Decimal | None = None
    duracion_estimada_min: int | None = None
    activo: bool
    created_at: datetime
    updated_at: datetime


# =============================================================================
# 4. IMPORTADOR MASIVO EXCEL/CSV (/api/v1/catalogo/importar/*)
# =============================================================================
class ImportRowErrorOut(BaseModel):
    fila: int
    errores: list[str]


class ImportPreviewRowOut(BaseModel):
    fila: int
    lotes: str = ""
    almacen: str = ""
    nombre: str = ""
    tipo: str = ""
    unidad_medida: str = ""
    familia: str = ""
    categoria: str = ""
    subcategoria: str = ""
    precio_venta: Decimal | None = None
    costo_uni: Decimal | None = None
    cod_barras: str | None = None
    stock: Decimal | None = None
    imagen_url: str | None = None
    descripcion: str = ""
    valida: bool = True
    errores: list[str] = Field(default_factory=list)


class ImportPreviewResponse(BaseModel):
    total_filas: int
    validas: int
    con_errores: int
    errores_cabecera: list[str] = Field(default_factory=list)
    errores_por_fila: list[ImportRowErrorOut] = Field(default_factory=list)
    vista_previa: list[ImportPreviewRowOut] = Field(default_factory=list)


class ImportConfirmResponse(BaseModel):
    ok: bool = True
    total_procesadas: int
    productos_creados: int
    servicios_creados: int
    almacenes_creados: int
    lotes_creados: int
    categorias_creadas: int
    movimientos_kardex_creados: int
