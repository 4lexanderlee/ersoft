#!/usr/bin/env python3
"""
ERSOFT v1.1.0 — Generador de Dataset Excel (.xlsx) de prueba realista para Catálogo y Logística.

Uso:
    ./backend/venv/bin/python tools/scripts/seed_ejemplo_xlsx.py [ruta_salida.xlsx]

Por defecto genera el archivo en `/tmp/ersoft_dataset_ejemplo_v1_1.xlsx` (o en la ruta indicada
por argumento CLI) para no ensuciar el árbol de Git con binarios `.xlsx` innecesarios.
Las 14 columnas canónicas coinciden 1:1 con `frontend/src/utils/importDatasetUtils.js` y
con `/api/v1/catalogo/importar/*`.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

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


def build_sample_rows(
    almacen_principal: str = "Almacén Central Principal",
    lote_apertura: str = "Lote Apertura 2026",
    lote_campana: str = "Lote Campaña Invierno 2026",
) -> list[dict[str, object]]:
    return [
        {
            "LOTES": lote_apertura,
            "ALMACEN": almacen_principal,
            "NOMBRE": "Polo Jersey Clásico Algodón 30/1",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "NIU",
            "FAMILIA": "Textil y Moda",
            "CATEGORIA": "Polos",
            "SUBCATEGORIA": "Manga Corta",
            "PRECIO_VENTA": 39.90,
            "COSTO_UNI": 18.00,
            "COD_BARRAS": "775900000001",
            "STOCK": 50,
            "IMAGEN_URL": "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=500",
            "DESCRIPCION": "Polo 100% algodón peinado nacional 30/1",
        },
        {
            "LOTES": lote_campana,
            "ALMACEN": almacen_principal,
            "NOMBRE": "Casaca Cortaviento Impermeable Unisex",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "NIU",
            "FAMILIA": "Textil y Moda",
            "CATEGORIA": "Casacas",
            "SUBCATEGORIA": "Impermeables",
            "PRECIO_VENTA": 129.90,
            "COSTO_UNI": 62.50,
            "COD_BARRAS": "775900000002",
            "STOCK": 25,
            "IMAGEN_URL": "https://images.unsplash.com/photo-1551028719-00167b16eac5?w=500",
            "DESCRIPCION": "Casaca técnica repelente al agua con forro térmico",
        },
        {
            "LOTES": lote_apertura,
            "ALMACEN": almacen_principal,
            "NOMBRE": "Hilado de Cono Industrial Poliéster 40/2",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "KGM",
            "FAMILIA": "Insumos y Materiales",
            "CATEGORIA": "Avíos y Fornituras",
            "SUBCATEGORIA": "Hilos 40/2",
            "PRECIO_VENTA": 44.00,
            "COSTO_UNI": 21.00,
            "COD_BARRAS": "775900000003",
            "STOCK": 85.500,
            "IMAGEN_URL": "https://images.unsplash.com/photo-1584992236310-6edddc08acff?w=500",
            "DESCRIPCION": "Cono industrial pesado en báscula digital con decimales",
        },
        {
            "LOTES": lote_apertura,
            "ALMACEN": almacen_principal,
            "NOMBRE": "Tela Algodón Pima Peruano 50/1",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "MTR",
            "FAMILIA": "Insumos y Materiales",
            "CATEGORIA": "Telas",
            "SUBCATEGORIA": "Algodón Pima",
            "PRECIO_VENTA": 29.50,
            "COSTO_UNI": 14.20,
            "COD_BARRAS": "775900000004",
            "STOCK": 125.750,
            "IMAGEN_URL": "https://images.unsplash.com/photo-1604014237800-1c9102c219da?w=500",
            "DESCRIPCION": "Rollo métrico vendido al corte fraccionado",
        },
        {
            "LOTES": lote_apertura,
            "ALMACEN": almacen_principal,
            "NOMBRE": "Tinte Textil Reactivo Azul Marino",
            "TIPO": "Producto",
            "UNIDAD_MEDIDA": "LTR",
            "FAMILIA": "Insumos y Materiales",
            "CATEGORIA": "Químicos Textiles",
            "SUBCATEGORIA": "Tintes Reactivos",
            "PRECIO_VENTA": 68.00,
            "COSTO_UNI": 34.00,
            "COD_BARRAS": "775900000005",
            "STOCK": 18.250,
            "IMAGEN_URL": "",
            "DESCRIPCION": "Envase líquido dosificable por litro",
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
            "PRECIO_VENTA": 12.00,
            "COSTO_UNI": 3.50,
            "COD_BARRAS": "",
            "STOCK": "",
            "IMAGEN_URL": "https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?w=500",
            "DESCRIPCION": "Servicio intangible unidad ZZ (RN-03: no genera Kardex)",
        },
        {
            "LOTES": "",
            "ALMACEN": "",
            "NOMBRE": "Servicio de Bordado Computarizado Institucional",
            "TIPO": "Servicio",
            "UNIDAD_MEDIDA": "ZZ",
            "FAMILIA": "Servicios",
            "CATEGORIA": "Servicios Textiles",
            "SUBCATEGORIA": "Bordados",
            "PRECIO_VENTA": 18.50,
            "COSTO_UNI": 5.00,
            "COD_BARRAS": "",
            "STOCK": "",
            "IMAGEN_URL": "https://images.unsplash.com/photo-1558769132-cb1aea458c5e?w=500",
            "DESCRIPCION": "Bordado frontal de alta densidad en cabezal multicaguja",
        },
    ]


def generate_seed_xlsx(output_path: Path) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df = pd.DataFrame(build_sample_rows(), columns=CANONICAL_COLUMNS)
    with pd.ExcelWriter(output_path, engine="openpyxl") as writer:
        df.to_excel(writer, index=False, sheet_name="Catalogo_ERSOFT")
        ws = writer.sheets["Catalogo_ERSOFT"]
        for idx, col_name in enumerate(CANONICAL_COLUMNS, start=1):
            col_letter = ws.cell(row=1, column=idx).column_letter
            ws.column_dimensions[col_letter].width = max(len(col_name) + 6, 18)
    return output_path


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Genera un archivo Excel (.xlsx) de ejemplo para el importador masivo de ERSOFT v1.1.0."
    )
    parser.add_argument(
        "output",
        nargs="?",
        default="/tmp/ersoft_dataset_ejemplo_v1_1.xlsx",
        help="Ruta destino del archivo .xlsx (default: /tmp/ersoft_dataset_ejemplo_v1_1.xlsx)",
    )
    args = parser.parse_args()
    target = generate_seed_xlsx(Path(args.output).expanduser().resolve())
    print(f"Dataset Excel generado correctamente en: {target}")


if __name__ == "__main__":
    main()
