from __future__ import annotations

import io
from datetime import datetime, timezone
from uuid import uuid4

import httpx
import pandas as pd
from openpyxl import load_workbook

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.catalogo.importer import CANONICAL_COLUMNS
from app.modules.catalogo.models import CategoriaNodo, Producto, Servicio
from app.modules.iam_empresa.models import UnidadMedida
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento, Lote
from tests._fakes import make_fake_db

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
NOW = datetime.now(timezone.utc)


def _um(codigo: str, servicio: bool = False, dec: bool = False) -> UnidadMedida:
    return UnidadMedida(
        id=uuid4(),
        codigo=codigo,
        codigo_sunat=codigo,
        nombre=codigo,
        simbolo=codigo,
        es_servicio=servicio,
        permite_decimales=dec,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _xlsx(rows: list[dict[str, str]], headers: list[str]) -> bytes:
    df = pd.DataFrame(rows, columns=headers)
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        df.to_excel(writer, index=False)
    return buf.getvalue()


# Cabeceras con alias/acentos y columnas reordenadas (14 columnas)
ALIAS_HEADERS = [
    "Producto",  # NOMBRE
    "Tipo",
    "Almacén",
    "Lote",
    "UM",
    "Familia",
    "Rubro",  # CATEGORIA
    "SubCat",
    "Precio",
    "Costo",
    "Código de Barras",
    "Cantidad",  # STOCK
    "Imagen",
    "Notas",  # DESCRIPCION
]


def _row(**o: str) -> dict[str, str]:
    base = {
        "Producto": "Polo Jersey",
        "Tipo": "Producto",
        "Almacén": "Central",
        "Lote": "Lote 2026",
        "UM": "unidad",
        "Familia": "Textil",
        "Rubro": "Polos",
        "SubCat": "Manga Corta",
        "Precio": "39.90",
        "Costo": "18",
        "Código de Barras": "00123456",
        "Cantidad": "40",
        "Imagen": "",
        "Notas": "Algodón",
    }
    base.update(o)
    return base


async def test_template_download_has_14_canonical_columns(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    r = await client.get("/api/v1/catalogo/importar/plantilla")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith(XLSX_MIME)
    ws = load_workbook(io.BytesIO(r.content)).active
    headers = [c.value for c in ws[1]]
    assert headers == CANONICAL_COLUMNS
    assert len(headers) == 14
    tipos = {ws.cell(row=i, column=4).value for i in (2, 3)}
    assert tipos == {"Producto", "Servicio"}


async def test_preview_normalizes_aliases_and_flags_invalid_rows(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    rows = [
        _row(),  # válida: unidad -> NIU, ceros iniciales preservados
        _row(
            Producto="Hilo",
            UM="kg",
            Cantidad="85.5",
            **{"Código de Barras": "00123457"},
        ),  # válida KGM decimal
        _row(
            Producto="Estampado",
            Tipo="servicio",
            Almacén="",
            Lote="",
            UM="",
            Costo="",
            Cantidad="",
            **{"Código de Barras": ""},
        ),  # servicio -> ZZ
        _row(Producto="Mal tipo", Tipo="otro", **{"Código de Barras": ""}),
        _row(Producto="Stock fraccion NIU", Cantidad="2.5", **{"Código de Barras": ""}),
        _row(Producto="Precio neg", Precio="-3", **{"Código de Barras": ""}),
        _row(Producto="Producto ZZ", UM="ZZ", **{"Código de Barras": ""}),
        _row(Producto="UM rara", UM="XYZ", **{"Código de Barras": ""}),
        _row(Producto="Barcode dup", **{"Código de Barras": "00123456"}),
    ]
    content = _xlsx(rows, ALIAS_HEADERS)

    db, added, _ = make_fake_db([[], []])  # barcodes existentes, lotes existentes
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.post(
        "/api/v1/catalogo/importar/preview",
        files={"file": ("dataset.xlsx", content, XLSX_MIME)},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total_filas"] == 9
    assert body["validas"] == 3
    assert body["con_errores"] == 6
    bad_rows = {e["fila"] for e in body["errores_por_fila"]}
    assert bad_rows == {5, 6, 7, 8, 9, 10}

    prev = {p["fila"]: p for p in body["vista_previa"]}
    assert prev[2]["unidad_medida"] == "NIU"
    assert prev[2]["cod_barras"] == "00123456"  # ceros iniciales conservados
    assert prev[3]["unidad_medida"] == "KGM"
    assert prev[3]["stock"] == "85.500"
    assert prev[4]["tipo"] == "Servicio" and prev[4]["unidad_medida"] == "ZZ"

    # Preview jamás escribe en BD
    assert added == []
    db.commit.assert_not_awaited()


async def test_preview_reports_missing_headers(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    content = _xlsx([{"NOMBRE": "x", "TIPO": "Producto"}], ["NOMBRE", "TIPO"])
    db, _, _ = make_fake_db([[], []])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.post(
        "/api/v1/catalogo/importar/preview",
        files={"file": ("d.xlsx", content, XLSX_MIME)},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["validas"] == 0
    assert any("Falta la columna: LOTES" in e for e in body["errores_cabecera"])


async def test_preview_accepts_csv_and_rejects_unknown_format(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    df = pd.DataFrame([_row(Producto="CSV item")], columns=ALIAS_HEADERS)
    csv_bytes = df.to_csv(index=False).encode("utf-8")
    db, _, _ = make_fake_db([[], []])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.post(
        "/api/v1/catalogo/importar/preview",
        files={"file": ("d.csv", csv_bytes, "text/csv")},
    )
    assert r.status_code == 200
    assert r.json()["validas"] == 1

    r_bad = await client.post(
        "/api/v1/catalogo/importar/preview",
        files={"file": ("d.txt", b"hola", "text/plain")},
    )
    assert r_bad.status_code == 400


async def test_confirm_import_is_atomic_and_respects_rn01_rn03(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    rows = [
        _row(),
        _row(
            Producto="Sin stock",
            Cantidad="0",
            **{"Código de Barras": ""},
        ),
        _row(
            Producto="Estampado",
            Tipo="Servicio",
            Almacén="",
            Lote="",
            UM="ZZ",
            Costo="2",
            Cantidad="",
            **{"Código de Barras": ""},
        ),
    ]
    content = _xlsx(rows, ALIAS_HEADERS)
    ums = [_um("NIU"), _um("ZZ", servicio=True)]
    # queries: barcodes, lotes (análisis) + ums, categorías, almacenes, lotes (confirmación)
    db, added, audits = make_fake_db([[], [], ums, [], [], []])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db

    r = await client.post(
        "/api/v1/catalogo/importar/confirmar",
        files={"file": ("dataset.xlsx", content, XLSX_MIME)},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["productos_creados"] == 2
    assert body["servicios_creados"] == 1
    assert body["movimientos_kardex_creados"] == 1  # solo el producto con stock > 0
    assert body["almacenes_creados"] == 1
    assert body["lotes_creados"] == 1

    productos = [o for o in added if isinstance(o, Producto)]
    servicios = [o for o in added if isinstance(o, Servicio)]
    kardex = [o for o in added if isinstance(o, KardexMovimiento)]
    inv = [o for o in added if isinstance(o, Inventario)]
    assert len(productos) == 2 and len(servicios) == 1
    assert len(kardex) == 1 and len(inv) == 1
    assert kardex[0].tipo_movimiento == "INVENTARIO_INICIAL"
    assert kardex[0].producto_id == productos[0].id
    assert servicios[0].codigo_sunat_unidad == "ZZ"
    assert productos[0].codigo_barras == "00123456"
    assert any(isinstance(o, Almacen) for o in added)
    assert any(isinstance(o, Lote) and o.estado == "ACTIVO" for o in added)
    niveles = {o.nivel for o in added if isinstance(o, CategoriaNodo)}
    assert niveles == {"FAMILIA", "CATEGORIA", "SUBCATEGORIA"}

    assert len(audits) == 1  # un único log_audit resumido
    assert audits[0]["tipo_accion"] == "IMPORTAR_DATASET"
    db.commit.assert_awaited_once()


async def test_confirm_import_with_invalid_rows_aborts_without_writing(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    content = _xlsx([_row(), _row(Tipo="otro", Producto="Mal")], ALIAS_HEADERS)
    db, added, _ = make_fake_db([[], []])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.post(
        "/api/v1/catalogo/importar/confirmar",
        files={"file": ("d.xlsx", content, XLSX_MIME)},
    )
    assert r.status_code == 422
    assert added == []
    db.commit.assert_not_awaited()


async def test_import_requires_importar_dataset_permission(
    client: httpx.AsyncClient, cajero_sede1_ctx: AuthContext
) -> None:
    deny = cajero_sede1_ctx.model_copy(update={"permisos_json": {}})
    app.dependency_overrides[get_current_user] = lambda: deny
    r = await client.get("/api/v1/catalogo/importar/plantilla")
    assert r.status_code == 403
