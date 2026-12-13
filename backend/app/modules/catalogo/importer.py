from __future__ import annotations

import io
import re
import unicodedata
import uuid
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

import pandas as pd
from fastapi import HTTPException, Request, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit
from app.core.security import AuthContext, resolve_branch_scope
from app.modules.catalogo.models import CategoriaNodo, Producto, Servicio
from app.modules.catalogo.schemas import (
    ImportConfirmResponse,
    ImportPreviewResponse,
    ImportPreviewRowOut,
    ImportRowErrorOut,
)
from app.modules.catalogo.service import (
    ZERO_QTY,
    is_whole_quantity,
    q2,
    q3,
    q4,
)
from app.modules.iam_empresa.models import Sucursal, UnidadMedida
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento, Lote

# =============================================================================
# Constantes y alias 1:1 con frontend/src/utils/importDatasetUtils.js
# =============================================================================
CANONICAL_COLUMNS: list[str] = [
    "LOTES",
    "ALMACEN",
    "NOMBRE",
    "TIPO",
    "UNIDAD_MEDIDA",
    "FAMILIA",
    "CATEGORIA",
    "SUBCATEGORIA",
    "PRECIO_VENTA",
    "COSTO_UNI",
    "COD_BARRAS",
    "STOCK",
    "IMAGEN_URL",
    "DESCRIPCION",
]

COLUMN_ALIASES: dict[str, list[str]] = {
    "LOTES": ["lote", "lotes"],
    "ALMACEN": ["almacen", "almacenes", "bodega", "deposito"],
    "NOMBRE": [
        "nombre",
        "item",
        "producto",
        "servicio",
        "nombreproducto",
        "nombredelproducto",
        "descripcioncorta",
    ],
    "TIPO": ["tipo", "tipodeitem", "tipoitem"],
    "UNIDAD_MEDIDA": ["unidadmedida", "um", "unidaddemedida", "unidad", "medida"],
    "FAMILIA": ["familia", "familias"],
    "CATEGORIA": ["categoria", "categorias", "rubro"],
    "SUBCATEGORIA": ["subcategoria", "subcategorias", "subcat"],
    "PRECIO_VENTA": [
        "precio",
        "precioventa",
        "preciounitario",
        "pvp",
        "preciofinal",
    ],
    "COSTO_UNI": [
        "costouni",
        "costo",
        "costocompra",
        "costounitario",
        "costoreferencia",
    ],
    "COD_BARRAS": [
        "codbarras",
        "codigobarras",
        "codigodebarras",
        "barcode",
        "codigo",
        "codigobarra",
        "codbarra",
    ],
    "STOCK": ["stock", "cantidad", "cant", "stockinicial"],
    "DESCRIPCION": [
        "descripcion",
        "notas",
        "nota",
        "detalle",
        "observaciones",
        "desc",
    ],
    "IMAGEN_URL": [
        "imagenurl",
        "imagen",
        "urlimagen",
        "url",
        "fotourl",
        "foto",
        "image",
        "imageurl",
        "linkimagen",
        "img",
        "imgurl",
    ],
}

VALID_SUNAT_UMS: set[str] = {
    "NIU",
    "KGM",
    "MTR",
    "LTR",
    "ZZ",
    "UNIDAD",
    "KILOGRAMO",
    "METRO",
    "LITRO",
    "KG",
    "M",
    "L",
    "UND",
    "PZA",
    "PIEZA",
    "SERV",
    "SERVICIO",
}

DECIMAL_UMS: set[str] = {"KGM", "MTR", "LTR"}


def normalize_header(raw: Any) -> str:
    if raw is None:
        return ""
    s = str(raw).strip().lower()
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[\s_\-/\\.]+", "", s)


def normalize_tipo(raw_tipo: str) -> str:
    t = normalize_header(raw_tipo)
    if t in {"producto", "prod", "productos", "p", "product"}:
        return "Producto"
    if t in {"servicio", "serv", "servicios", "s", "service"}:
        return "Servicio"
    return ""


def normalize_unidad_medida(raw_um: str, tipo: str = "Producto") -> str:
    um = (raw_um or "").strip().upper()
    if not um:
        return "ZZ" if tipo == "Servicio" else "NIU"
    if um in {"KGM", "KILOGRAMO", "KG"}:
        return "KGM"
    if um in {"MTR", "METRO", "M"}:
        return "MTR"
    if um in {"LTR", "LITRO", "L"}:
        return "LTR"
    if um in {"ZZ", "SERV", "SERVICIO"}:
        return "ZZ"
    if um in {"NIU", "UNIDAD", "UND", "PZA", "PIEZA"}:
        return "NIU"
    return um


def _parse_decimal_strict(raw: str) -> Decimal | None:
    cleaned = (raw or "").strip()
    if cleaned == "":
        return None
    if not re.fullmatch(r"[+-]?\d+(\.\d+)?", cleaned):
        return None
    try:
        val = Decimal(cleaned)
    except InvalidOperation:
        return None
    if not val.is_finite():
        return None
    return val


def generate_template_xlsx_bytes() -> bytes:
    sample_rows = [
        {
            "LOTES": "Lote Apertura 2026",
            "ALMACEN": "Almacén Central Principal",
            "NOMBRE": "Polo Jersey Clásico Algodón 30/1",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "NIU",
            "FAMILIA": "Textil y Moda",
            "CATEGORIA": "Polos",
            "SUBCATEGORIA": "Manga Corta",
            "PRECIO_VENTA": "39.90",
            "COSTO_UNI": "18.00",
            "COD_BARRAS": "775900000001",
            "STOCK": "40",
            "IMAGEN_URL": "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=500",
            "DESCRIPCION": "Polo 100% algodón peinado nacional 30/1",
        },
        {
            "LOTES": "",
            "ALMACEN": "",
            "NOMBRE": "Servicio de Estampado Serigráfico Textil",
            "TIPO": "Servicio",
            "UNIDAD_MEDIDA": "ZZ",
            "FAMILIA": "Servicios",
            "CATEGORIA": "Servicios Textiles",
            "SUBCATEGORIA": "Estampados",
            "PRECIO_VENTA": "12.00",
            "COSTO_UNI": "0",
            "COD_BARRAS": "",
            "STOCK": "",
            "IMAGEN_URL": "https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?w=500",
            "DESCRIPCION": "Servicio operativo unidad ZZ sin control de Kardex físico (RN-03)",
        },
    ]

    df = pd.DataFrame(sample_rows, columns=CANONICAL_COLUMNS)
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Plantilla_ERSOFT")
        ws = writer.sheets["Plantilla_ERSOFT"]
        for idx, col_name in enumerate(CANONICAL_COLUMNS, start=1):
            col_letter = ws.cell(row=1, column=idx).column_letter
            ws.column_dimensions[col_letter].width = max(len(col_name) + 6, 18)
    buf.seek(0)
    return buf.getvalue()


def _read_uploaded_dataframe(filename: str, content: bytes) -> pd.DataFrame:
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo adjunto está vacío.",
        )
    lower_name = (filename or "").lower()
    bio = io.BytesIO(content)
    try:
        if lower_name.endswith(".csv"):
            return pd.read_csv(bio, dtype=str, keep_default_na=False)
        if lower_name.endswith((".xlsx", ".xlsm")):
            return pd.read_excel(
                bio, engine="openpyxl", dtype=str, keep_default_na=False
            )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No se pudo leer el archivo ({filename}): formato corrupto o no soportado.",
        ) from exc

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Formato de archivo no soportado. Suba un archivo .xlsx o .csv.",
    )


def _validate_and_map_headers(
    raw_headers: list[str],
) -> tuple[list[str], dict[str, str]]:
    """
    Valida que las 14 columnas obligatorias existan exactamente una vez (aceptando alias/acentos)
    y retorna `(errores_cabecera, canonical_to_df_col)`.
    """
    header_errors: list[str] = []
    canonical_to_raw: dict[str, str] = {}
    norm_pairs = [(h, normalize_header(h)) for h in raw_headers]

    for canonical in CANONICAL_COLUMNS:
        aliases = set(COLUMN_ALIASES[canonical])
        matches = [orig for orig, norm in norm_pairs if norm in aliases]
        if len(matches) == 0:
            header_errors.append(f"Falta la columna: {canonical}")
        elif len(matches) > 1:
            header_errors.append(f"Columna duplicada: {canonical}")
        else:
            canonical_to_raw[canonical] = matches[0]

    return header_errors, canonical_to_raw


async def _analyze_dataset(
    db: AsyncSession,
    user: AuthContext,
    file: UploadFile,
) -> ImportPreviewResponse:
    content = await file.read()
    df = _read_uploaded_dataframe(file.filename or "dataset.xlsx", content)

    raw_headers = [str(col) for col in df.columns.tolist()]
    header_errors, col_map = _validate_and_map_headers(raw_headers)
    if header_errors:
        return ImportPreviewResponse(
            total_filas=0,
            validas=0,
            con_errores=0,
            errores_cabecera=header_errors,
            errores_por_fila=[],
            vista_previa=[],
        )

    existing_barcodes_rows = (
        await db.execute(
            select(Producto.codigo_barras).where(
                Producto.empresa_id == user.empresa_id,
                Producto.codigo_barras.is_not(None),
            )
        )
    ).scalars().all()
    existing_barcodes: set[str] = {
        str(b).strip() for b in existing_barcodes_rows if b and str(b).strip()
    }
    seen_file_barcodes: set[str] = set()

    # Mapa de lotes existentes no activos para rechazar carga sobre lotes cerrados/vencidos
    existing_lotes = list(
        (
            await db.execute(
                select(Lote, Almacen.nombre.label("almacen_nombre"))
                .join(Almacen, Almacen.id == Lote.almacen_id)
                .where(Lote.empresa_id == user.empresa_id)
            )
        ).all()
    )
    inactive_lotes: set[tuple[str, str]] = {
        (alm_nom.strip().lower(), lt.nombre.strip().lower())
        for lt, alm_nom in existing_lotes
        if lt.estado != "ACTIVO"
    }

    preview_rows: list[ImportPreviewRowOut] = []
    row_errors_list: list[ImportRowErrorOut] = []
    valid_count = 0
    error_count = 0

    for idx, series in df.iterrows():
        canonical_row = {
            col: str(series[col_map[col]]).strip() if series[col_map[col]] is not None else ""
            for col in CANONICAL_COLUMNS
        }
        if not any(canonical_row.values()):
            continue

        excel_row_num = int(idx) + 2
        errs: list[str] = []

        raw_tipo = canonical_row["TIPO"]
        tipo = normalize_tipo(raw_tipo)
        if not tipo:
            errs.append(
                f'Fila {excel_row_num}: Tipo inválido "{raw_tipo}" (debe ser Producto o Servicio).'
            )

        nombre = canonical_row["NOMBRE"]
        if not nombre:
            errs.append(f"Fila {excel_row_num}: NOMBRE es obligatorio.")

        raw_um = canonical_row["UNIDAD_MEDIDA"]
        if raw_um and raw_um.upper() not in VALID_SUNAT_UMS:
            errs.append(
                f'Fila {excel_row_num}: Unidad de Medida "{raw_um}" inválida. Usa NIU, KGM, MTR, LTR o ZZ.'
            )
        norm_um = normalize_unidad_medida(raw_um, tipo or "Producto")

        if tipo == "Producto" and norm_um == "ZZ":
            errs.append(
                f"Fila {excel_row_num}: Un Producto no puede usar la unidad de servicio ZZ."
            )
        if tipo == "Servicio":
            if raw_um and norm_um != "ZZ":
                errs.append(
                    f"Fila {excel_row_num}: Un Servicio debe usar unidad de medida ZZ (RN-03)."
                )
            norm_um = "ZZ"

        precio_dec = _parse_decimal_strict(canonical_row["PRECIO_VENTA"])
        if precio_dec is None or precio_dec < Decimal("0"):
            errs.append(
                f"Fila {excel_row_num}: PRECIO_VENTA inválido (debe ser un número >= 0)."
            )

        costo_dec: Decimal | None = Decimal("0")
        raw_costo = canonical_row["COSTO_UNI"]
        if tipo == "Producto":
            parsed_costo = _parse_decimal_strict(raw_costo)
            if parsed_costo is None or parsed_costo < Decimal("0"):
                errs.append(
                    f"Fila {excel_row_num}: COSTO_UNI inválido para Producto (debe ser número >= 0)."
                )
            costo_dec = parsed_costo
        else:
            if raw_costo != "":
                parsed_costo = _parse_decimal_strict(raw_costo)
                if parsed_costo is None or parsed_costo < Decimal("0"):
                    errs.append(
                        f"Fila {excel_row_num}: COSTO_UNI de servicio inválido (debe ser >= 0 o vacío)."
                    )
                costo_dec = parsed_costo

        stock_dec: Decimal | None = None
        if tipo == "Producto":
            alm_name = canonical_row["ALMACEN"]
            lote_name = canonical_row["LOTES"]
            if not alm_name:
                errs.append(
                    f"Fila {excel_row_num}: ALMACEN es obligatorio para Productos."
                )
            if not lote_name:
                errs.append(
                    f"Fila {excel_row_num}: LOTES es obligatorio para Productos."
                )
            if (
                alm_name
                and lote_name
                and (alm_name.lower(), lote_name.lower()) in inactive_lotes
            ):
                errs.append(
                    f'Fila {excel_row_num}: El lote "{lote_name}" en "{alm_name}" está cerrado, agotado o vencido.'
                )

            raw_stock = canonical_row["STOCK"]
            if raw_stock == "":
                stock_dec = ZERO_QTY
            else:
                parsed_stock = _parse_decimal_strict(raw_stock)
                if parsed_stock is None or parsed_stock < Decimal("0"):
                    errs.append(
                        f"Fila {excel_row_num}: STOCK inválido (debe ser número >= 0)."
                    )
                else:
                    is_dec_um = norm_um in DECIMAL_UMS
                    if not is_dec_um and not is_whole_quantity(parsed_stock):
                        errs.append(
                            f"Fila {excel_row_num}: STOCK en {norm_um} debe ser un número entero."
                        )
                    stock_dec = q3(parsed_stock)

        barcode = canonical_row["COD_BARRAS"]
        if barcode:
            if not re.fullmatch(r"\d{6,60}", barcode):
                errs.append(
                    f'Fila {excel_row_num}: COD_BARRAS "{barcode}" debe contener al menos 6 dígitos numéricos.'
                )
            elif barcode in existing_barcodes or barcode in seen_file_barcodes:
                errs.append(
                    f'Fila {excel_row_num}: COD_BARRAS "{barcode}" está duplicado en el archivo o ya existe en el catálogo.'
                )
            else:
                seen_file_barcodes.add(barcode)

        is_valid = len(errs) == 0
        if is_valid:
            valid_count += 1
        else:
            error_count += 1
            row_errors_list.append(ImportRowErrorOut(fila=excel_row_num, errores=errs))

        preview_rows.append(
            ImportPreviewRowOut(
                fila=excel_row_num,
                lotes=canonical_row["LOTES"],
                almacen=canonical_row["ALMACEN"],
                nombre=nombre,
                tipo=tipo or raw_tipo,
                unidad_medida=norm_um,
                familia=canonical_row["FAMILIA"],
                categoria=canonical_row["CATEGORIA"],
                subcategoria=canonical_row["SUBCATEGORIA"],
                precio_venta=q2(precio_dec) if precio_dec is not None and precio_dec >= 0 else None,
                costo_uni=q4(costo_dec) if costo_dec is not None and costo_dec >= 0 else None,
                cod_barras=barcode or None,
                stock=stock_dec,
                imagen_url=canonical_row["IMAGEN_URL"] or None,
                descripcion=canonical_row["DESCRIPCION"],
                valida=is_valid,
                errores=errs,
            )
        )

    return ImportPreviewResponse(
        total_filas=len(preview_rows),
        validas=valid_count,
        con_errores=error_count,
        errores_cabecera=[],
        errores_por_fila=row_errors_list,
        vista_previa=preview_rows,
    )


async def preview_import_catalogo_service(
    db: AsyncSession,
    user: AuthContext,
    file: UploadFile,
    sucursal_id: UUID | None = None,
) -> ImportPreviewResponse:
    if sucursal_id is not None or not user.is_master_scope:
        resolve_branch_scope(user, sucursal_id)
    return await _analyze_dataset(db, user, file)


async def _resolve_target_sucursal_for_import(
    db: AsyncSession,
    user: AuthContext,
    requested_sucursal_id: UUID | None,
) -> UUID:
    scoped = resolve_branch_scope(user, requested_sucursal_id)
    if scoped is not None:
        branch_ok = (
            await db.execute(
                select(Sucursal.id).where(
                    Sucursal.id == scoped,
                    Sucursal.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if branch_ok is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La sucursal indicada para la importación no existe.",
            )
        return scoped

    if user.sucursal_id is not None:
        return user.sucursal_id

    principal = (
        await db.execute(
            select(Sucursal.id)
            .where(
                Sucursal.empresa_id == user.empresa_id,
                Sucursal.activa.is_(True),
            )
            .order_by(Sucursal.es_principal.desc(), Sucursal.created_at.asc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if principal is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No existe ninguna sucursal activa para alojar los almacenes importados.",
        )
    return principal


async def confirm_import_catalogo_service(
    db: AsyncSession,
    user: AuthContext,
    file: UploadFile,
    *,
    sucursal_id: UUID | None = None,
    request: Request | None = None,
) -> ImportConfirmResponse:
    target_sucursal_id = await _resolve_target_sucursal_for_import(
        db, user, sucursal_id
    )
    analysis = await _analyze_dataset(db, user, file)

    if analysis.errores_cabecera or analysis.con_errores > 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "message": "El archivo contiene errores de validación. Corríjalos antes de confirmar.",
                "errores_cabecera": analysis.errores_cabecera,
                "errores_por_fila": [e.model_dump() for e in analysis.errores_por_fila],
            },
        )

    if analysis.total_filas == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El archivo no contiene filas de datos para importar.",
        )

    # Carga en memoria catálogos de unidades de medida, categorías, almacenes y lotes (0 N+1)
    ums = list(
        (
            await db.execute(
                select(UnidadMedida).where(UnidadMedida.activo.is_(True))
            )
        )
        .scalars()
        .all()
    )
    um_by_sunat: dict[str, UnidadMedida] = {
        u.codigo_sunat.strip().upper(): u for u in ums
    }

    existing_cats = list(
        (
            await db.execute(
                select(CategoriaNodo).where(CategoriaNodo.empresa_id == user.empresa_id)
            )
        )
        .scalars()
        .all()
    )
    cat_cache: dict[tuple[str, UUID | None, str], CategoriaNodo] = {
        (c.nivel, c.parent_id, c.nombre.strip().lower()): c for c in existing_cats
    }

    existing_almacenes = list(
        (
            await db.execute(
                select(Almacen).where(
                    Almacen.empresa_id == user.empresa_id,
                    Almacen.sucursal_id == target_sucursal_id,
                )
            )
        )
        .scalars()
        .all()
    )
    alm_cache: dict[str, Almacen] = {
        a.nombre.strip().lower(): a for a in existing_almacenes
    }

    existing_lotes = list(
        (
            await db.execute(
                select(Lote).where(
                    Lote.empresa_id == user.empresa_id,
                    Lote.sucursal_id == target_sucursal_id,
                )
            )
        )
        .scalars()
        .all()
    )
    lote_cache: dict[tuple[UUID, str], Lote] = {
        (l.almacen_id, l.nombre.strip().lower()): l for l in existing_lotes
    }

    productos_creados = 0
    servicios_creados = 0
    almacenes_creados = 0
    lotes_creados = 0
    categorias_creadas = 0
    kardex_creados = 0

    async def _get_or_create_cat(
        nivel: str, parent_id: UUID | None, raw_name: str
    ) -> UUID | None:
        nonlocal categorias_creadas
        clean_name = raw_name.strip()
        if not clean_name:
            return None
        key = (nivel, parent_id, clean_name.lower())
        if key in cat_cache:
            return cat_cache[key].id
        nodo = CategoriaNodo(
            empresa_id=user.empresa_id,
            sucursal_id=None,
            parent_id=parent_id,
            nivel=nivel,
            nombre=clean_name,
            activo=True,
        )
        db.add(nodo)
        await db.flush()
        cat_cache[key] = nodo
        categorias_creadas += 1
        return nodo.id

    async def _get_or_create_almacen(raw_name: str) -> Almacen:
        nonlocal almacenes_creados
        clean_name = raw_name.strip()
        key = clean_name.lower()
        if key in alm_cache:
            return alm_cache[key]
        alm = Almacen(
            empresa_id=user.empresa_id,
            sucursal_id=target_sucursal_id,
            codigo=f"ALM-{uuid.uuid4().hex[:6].upper()}",
            nombre=clean_name,
            es_principal=(len(alm_cache) == 0),
            activo=True,
        )
        db.add(alm)
        await db.flush()
        alm_cache[key] = alm
        almacenes_creados += 1
        return alm

    async def _get_or_create_lote(alm: Almacen, raw_name: str) -> Lote:
        nonlocal lotes_creados
        clean_name = raw_name.strip()
        key = (alm.id, clean_name.lower())
        if key in lote_cache:
            existing_lt = lote_cache[key]
            if existing_lt.estado != "ACTIVO":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"El lote '{clean_name}' no está ACTIVO.",
                )
            return existing_lt
        lt = Lote(
            empresa_id=user.empresa_id,
            sucursal_id=alm.sucursal_id,
            almacen_id=alm.id,
            codigo=f"LOT-{uuid.uuid4().hex[:6].upper()}",
            nombre=clean_name,
            estado="ACTIVO",
        )
        db.add(lt)
        await db.flush()
        lote_cache[key] = lt
        lotes_creados += 1
        return lt

    for row in analysis.vista_previa:
        fam_id = await _get_or_create_cat("FAMILIA", None, row.familia)
        cat_id = (
            await _get_or_create_cat("CATEGORIA", fam_id, row.categoria)
            if fam_id is not None and row.categoria.strip()
            else None
        )
        sub_id = (
            await _get_or_create_cat("SUBCATEGORIA", cat_id, row.subcategoria)
            if cat_id is not None and row.subcategoria.strip()
            else None
        )

        if row.tipo == "Servicio":
            zz_um = um_by_sunat.get("ZZ")
            if zz_um is None:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="No se encontró la unidad SUNAT 'ZZ' en unidad_medida.",
                )
            srv = Servicio(
                empresa_id=user.empresa_id,
                sucursal_id=target_sucursal_id if not user.is_master_scope else None,
                unidad_medida_id=zz_um.id,
                familia_id=fam_id,
                categoria_id=cat_id,
                codigo=f"SRV-{uuid.uuid4().hex[:8].upper()}",
                codigo_sunat_unidad="ZZ",
                codigo_afectacion_igv="10",
                tipo_igv_nubefact=1,
                nombre=row.nombre,
                descripcion=row.descripcion or None,
                precio_venta=q2(row.precio_venta or Decimal("0")),
                costo_referencial=q2(row.costo_uni or Decimal("0")),
                activo=True,
            )
            db.add(srv)
            servicios_creados += 1
            continue

        # Producto tangible (RN-01 / RN-03)
        um_obj = um_by_sunat.get(row.unidad_medida)
        if um_obj is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unidad de medida SUNAT '{row.unidad_medida}' no registrada en catálogo base.",
            )

        alm_obj = await _get_or_create_almacen(row.almacen)
        lote_obj = await _get_or_create_lote(alm_obj, row.lotes)
        costo_u = q4(row.costo_uni or Decimal("0"))
        stock_qty = q3(row.stock or ZERO_QTY)

        prod = Producto(
            empresa_id=user.empresa_id,
            sucursal_id=target_sucursal_id if not user.is_master_scope else None,
            unidad_medida_id=um_obj.id,
            familia_id=fam_id,
            categoria_id=cat_id,
            subcategoria_id=sub_id,
            sku=f"PRD-{uuid.uuid4().hex[:8].upper()}",
            codigo_barras=row.cod_barras,
            nombre=row.nombre,
            descripcion=row.descripcion or None,
            tipo_producto="ESTANDAR",
            codigo_afectacion_igv="10",
            tipo_igv_nubefact=1,
            permite_decimales=(row.unidad_medida in DECIMAL_UMS),
            precio_venta=q2(row.precio_venta or Decimal("0")),
            costo_compra=costo_u,
            costo_promedio=costo_u,
            stock_minimo=ZERO_QTY,
            atributos_json={},
            imagen_url=row.imagen_url,
            activo=True,
        )
        db.add(prod)
        await db.flush()
        productos_creados += 1

        if stock_qty > ZERO_QTY:
            total_cost = q2(stock_qty * costo_u)
            db.add(
                Inventario(
                    empresa_id=user.empresa_id,
                    sucursal_id=alm_obj.sucursal_id,
                    almacen_id=alm_obj.id,
                    lote_id=lote_obj.id,
                    producto_id=prod.id,
                    variante_id=None,
                    stock_actual=stock_qty,
                    stock_comprometido=ZERO_QTY,
                    costo_promedio=costo_u,
                )
            )
            db.add(
                KardexMovimiento(
                    empresa_id=user.empresa_id,
                    sucursal_id=alm_obj.sucursal_id,
                    almacen_id=alm_obj.id,
                    lote_id=lote_obj.id,
                    producto_id=prod.id,
                    variante_id=None,
                    usuario_id=user.usuario_id,
                    tipo_movimiento="INVENTARIO_INICIAL",
                    cantidad=stock_qty,
                    saldo_fisico=stock_qty,
                    costo_unitario=costo_u,
                    costo_total=total_cost,
                    costo_promedio_ponderado=costo_u,
                    saldo_valorizado=total_cost,
                    documento_referencia=prod.sku,
                    motivo=f"Importación masiva de dataset ({file.filename or 'Excel/CSV'})",
                )
            )
            kardex_creados += 1

    await db.flush()

    summary_payload = {
        "archivo": file.filename or "dataset",
        "sucursal_id": str(target_sucursal_id),
        "total_procesadas": analysis.total_filas,
        "productos_creados": productos_creados,
        "servicios_creados": servicios_creados,
        "almacenes_creados": almacenes_creados,
        "lotes_creados": lotes_creados,
        "categorias_creadas": categorias_creadas,
        "movimientos_kardex_creados": kardex_creados,
    }

    await log_audit(
        db=db,
        user=user,
        modulo="inventario_catalogo",
        tipo_accion="IMPORTAR_DATASET",
        entidad_nombre="catalogo",
        entidad_id=None,
        descripcion_legible=(
            f"Importación masiva completada ({productos_creados} productos, "
            f"{servicios_creados} servicios, {kardex_creados} aperturas de Kardex)."
        ),
        datos_nuevos=summary_payload,
        sucursal_id=target_sucursal_id,
        request=request,
    )
    await db.commit()

    return ImportConfirmResponse(
        ok=True,
        total_procesadas=analysis.total_filas,
        productos_creados=productos_creados,
        servicios_creados=servicios_creados,
        almacenes_creados=almacenes_creados,
        lotes_creados=lotes_creados,
        categorias_creadas=categorias_creadas,
        movimientos_kardex_creados=kardex_creados,
    )
