from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.catalogo.models import CategoriaNodo, Producto, Servicio
from app.modules.iam_empresa.models import Sucursal, TipoDocumento
from app.modules.pos_ventas.models import Cliente, Promocion
from tests._fakes import make_fake_db
from tests.conftest import EMPRESA_ID, SEDE_1_ID, SEDE_2_ID, make_sucursal

NOW = datetime.now(timezone.utc)

TD_DNI_ID = UUID("00000000-0000-4000-8000-000000000101")
TD_CE_ID = UUID("00000000-0000-4000-8000-000000000102")
TD_RUC_ID = UUID("00000000-0000-4000-8000-000000000103")
TD_PAS_ID = UUID("00000000-0000-4000-8000-000000000104")
TD_VAR_ID = UUID("00000000-0000-4000-8000-000000000105")


def _td(td_id: UUID, codigo: str, codigo_sunat: str, nombre: str) -> TipoDocumento:
    return TipoDocumento(
        id=td_id,
        codigo=codigo,
        codigo_sunat=codigo_sunat,
        nombre=nombre,
        longitud_min=0,
        longitud_max=20,
        solo_numerico=codigo in {"DNI", "RUC"},
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _cliente(
    *,
    td_id: UUID = TD_DNI_ID,
    num: str = "45678912",
    nombre: str = "Juan Pérez",
    sucursal_id: UUID | None = SEDE_1_ID,
) -> Cliente:
    return Cliente(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        tipo_documento_id=td_id,
        numero_documento=num,
        nombres_razon_social=nombre,
        segmento="FRECUENTE",
        limite_credito=Decimal("1500.00"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _override_deps(user: AuthContext, queue: list[Any]) -> tuple[Any, list[Any], list[dict[str, Any]]]:
    db, added, audits = make_fake_db(queue)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return db, added, audits


# =============================================================================
# 1. CLIENTES — RN-04 (DNI, RUC, CE, PASAPORTE, VARIOS y rechazo estricto de RUS)
# =============================================================================
@pytest.mark.parametrize(
    ("td_obj", "raw_doc", "expected_doc"),
    [
        (_td(TD_DNI_ID, "DNI", "1", "DNI"), "45678912", "45678912"),
        (_td(TD_RUC_ID, "RUC", "6", "RUC"), "20555666777", "20555666777"),
        (_td(TD_CE_ID, "CE", "4", "Carnet Extranjería"), "a123456789", "A123456789"),
        (_td(TD_PAS_ID, "PASAPORTE", "7", "Pasaporte"), "ab12345", "AB12345"),
        (_td(TD_VAR_ID, "VARIOS", "-", "Clientes Varios"), "", "-"),
    ],
)
async def test_create_cliente_accepts_all_valid_rn04_documents(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
    td_obj: TipoDocumento,
    raw_doc: str,
    expected_doc: str,
) -> None:
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal")
    db, added, audits = _override_deps(cajero_sede1_ctx, [td_obj, sede1, None])

    resp = await client.post(
        "/api/v1/clientes",
        json={
            "tipo_documento_id": str(td_obj.id),
            "numero_documento": raw_doc,
            "nombres_razon_social": "Cliente Prueba RN04",
            "segmento": "VIP",
            "limite_credito": "2500.00",
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["numero_documento"] == expected_doc
    assert body["tipo_documento_codigo"] == td_obj.codigo
    assert body["segmento"] == "VIP"
    assert any(isinstance(o, Cliente) for o in added)
    assert len(audits) == 1
    db.commit.assert_awaited_once()


@pytest.mark.parametrize(
    ("payload_override", "queue_td"),
    [
        # RUS explícito en código de hint
        (
            {
                "tipo_documento_id": str(TD_RUC_ID),
                "tipo_documento_codigo": "RUS",
                "numero_documento": "10456789121",
            },
            None,
        ),
        # RUS en numero_documento
        (
            {
                "tipo_documento_id": str(TD_RUC_ID),
                "numero_documento": "RUS",
            },
            None,
        ),
        # TipoDocumento con código RUS en BD
        (
            {
                "tipo_documento_id": str(uuid4()),
                "numero_documento": "10456789121",
            },
            _td(uuid4(), "RUS", "0", "Régimen Único Simplificado"),
        ),
        # DNI con longitud inválida
        (
            {
                "tipo_documento_id": str(TD_DNI_ID),
                "numero_documento": "1234567",
            },
            _td(TD_DNI_ID, "DNI", "1", "DNI"),
        ),
        # RUC con letras
        (
            {
                "tipo_documento_id": str(TD_RUC_ID),
                "numero_documento": "2012345678A",
            },
            _td(TD_RUC_ID, "RUC", "6", "RUC"),
        ),
        # CE menor a 9 caracteres
        (
            {
                "tipo_documento_id": str(TD_CE_ID),
                "numero_documento": "CE12345",
            },
            _td(TD_CE_ID, "CE", "4", "CE"),
        ),
        # Pasaporte menor a 6 caracteres
        (
            {
                "tipo_documento_id": str(TD_PAS_ID),
                "numero_documento": "A123",
            },
            _td(TD_PAS_ID, "PASAPORTE", "7", "Pasaporte"),
        ),
    ],
)
async def test_cliente_rejects_rus_and_invalid_document_formats_with_422(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    payload_override: dict[str, Any],
    queue_td: TipoDocumento | None,
) -> None:
    queue = [queue_td] if queue_td is not None else []
    db, _, _ = _override_deps(master_ctx, queue)

    base = {
        "tipo_documento_id": str(TD_DNI_ID),
        "numero_documento": "45678912",
        "nombres_razon_social": "Cliente Inválido",
        "segmento": "NUEVO",
        "limite_credito": "0",
    }
    base.update(payload_override)

    resp = await client.post("/api/v1/clientes", json=base)
    assert resp.status_code == 422
    db.commit.assert_not_awaited()


async def test_cliente_duplicate_document_returns_409_and_detail_aggregates_cxc(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
) -> None:
    td_ruc = _td(TD_RUC_ID, "RUC", "6", "RUC")
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal")
    existing = _cliente(td_id=TD_RUC_ID, num="20100200300", nombre="Corporación Alfa S.A.C.")

    # Intento de creación duplicada -> 409 Conflict
    db, _, _ = _override_deps(admin_sede1_ctx, [td_ruc, sede1, existing.id])
    dup_resp = await client.post(
        "/api/v1/clientes",
        json={
            "tipo_documento_id": str(TD_RUC_ID),
            "numero_documento": "20100200300",
            "nombres_razon_social": "Otra Razón Social",
        },
    )
    assert dup_resp.status_code == 409
    db.commit.assert_not_awaited()

    # Detalle GET /clientes/{id} con resumen de compras y saldo CxC sin N+1
    _override_deps(
        admin_sede1_ctx,
        [(existing, "RUC", "Registro Único de Contribuyentes", "Sede Principal", 4, Decimal("1850.50"), Decimal("420.00"))],
    )
    det_resp = await client.get(f"/api/v1/clientes/{existing.id}")
    assert det_resp.status_code == 200
    det_body = det_resp.json()
    assert det_body["total_compras_count"] == 4
    assert Decimal(det_body["total_compras_monto"]) == Decimal("1850.50")
    assert Decimal(det_body["saldo_cxc_pendiente"]) == Decimal("420.00")


async def test_delete_cliente_blocks_with_409_when_sales_or_cxc_exist_and_enforces_rbac(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    cajero_sede1_ctx: AuthContext,
) -> None:
    cli = _cliente()

    # Cajero no tiene crm_clientes.ELIMINAR_CLIENTE -> 403 Forbidden
    _override_deps(cajero_sede1_ctx, [])
    forbidden = await client.delete(f"/api/v1/clientes/{cli.id}")
    assert forbidden.status_code == 403

    # Master intenta eliminar cliente con 1 venta y 1 CxC -> 409 Conflict
    db_block, _, _ = _override_deps(master_ctx, [cli, (1, 1, 0)])
    conflict = await client.delete(f"/api/v1/clientes/{cli.id}")
    assert conflict.status_code == 409
    db_block.commit.assert_not_awaited()

    # Master elimina cliente sin documentos asociados -> 200 OK + auditoría
    db_ok, _, audits = _override_deps(master_ctx, [cli, (0, 0, 0)])
    ok_resp = await client.delete(f"/api/v1/clientes/{cli.id}")
    assert ok_resp.status_code == 200
    assert ok_resp.json()["deleted"] is True
    assert len(audits) == 1
    db_ok.commit.assert_awaited_once()


# =============================================================================
# 2. PROMOCIONES — CRUD, solo_vigentes, validaciones de %, fechas y coherencia FK
# =============================================================================
async def test_promociones_crud_and_solo_vigentes_and_pos_access(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
    cajero_sede1_ctx: AuthContext,
    almacenero_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal")
    prod = Producto(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        unidad_medida_id=uuid4(),
        sku="PRD-PROMO",
        nombre="Zapatilla Running",
        precio_venta=Decimal("200.00"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )

    # POST /promociones por ADMINISTRADOR
    db, added, audits = _override_deps(admin_sede1_ctx, [sede1, prod])
    today = date.today()
    create_resp = await client.post(
        "/api/v1/promociones",
        json={
            "nombre": "Campaña Verano 15%",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "15.00",
            "aplica_a": "PRODUCTO",
            "producto_id": str(prod.id),
            "compra_minima": "100.00",
            "vigencia_desde": today.isoformat(),
            "vigencia_hasta": (today + timedelta(days=10)).isoformat(),
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    created = create_resp.json()
    assert created["aplica_a"] == "PRODUCTO"
    assert Decimal(created["valor"]) == Decimal("15.00")
    promo_obj = next(o for o in added if isinstance(o, Promocion))
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # GET /promociones?solo_vigentes=true accesible para CAJERO (promociones.VER / ventas_pos.ACCESO)
    _override_deps(
        cajero_sede1_ctx,
        [1, [(promo_obj, "Sede Principal", prod.nombre, None, None)]],
    )
    list_resp = await client.get("/api/v1/promociones?solo_vigentes=true")
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1

    # ALMACENERO no tiene promociones.VER ni ventas_pos.ACCESO -> 403
    _override_deps(almacenero_sede1_ctx, [])
    alm_resp = await client.get("/api/v1/promociones")
    assert alm_resp.status_code == 403

    # PATCH /promociones/{id}/estado y DELETE /promociones/{id}
    db_toggle, _, _ = _override_deps(admin_sede1_ctx, [promo_obj])
    patch_resp = await client.patch(
        f"/api/v1/promociones/{promo_obj.id}/estado",
        json={"activa": False},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["activa"] is False
    db_toggle.commit.assert_awaited_once()

    db_del, _, _ = _override_deps(admin_sede1_ctx, [promo_obj])
    del_resp = await client.delete(f"/api/v1/promociones/{promo_obj.id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    db_del.commit.assert_awaited_once()


@pytest.mark.parametrize(
    "bad_payload",
    [
        # Porcentaje > 100%
        {
            "nombre": "Descuento Inválido",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "120.00",
            "aplica_a": "CATALOGO",
        },
        # vigencia_hasta < vigencia_desde
        {
            "nombre": "Fechas Invertidas",
            "tipo": "MONTO_FIJO",
            "valor_tipo": "MONTO",
            "valor": "10.00",
            "aplica_a": "CATALOGO",
            "vigencia_desde": "2026-12-20",
            "vigencia_hasta": "2026-12-10",
        },
        # aplica_a PRODUCTO sin producto_id
        {
            "nombre": "Falta Producto FK",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "10.00",
            "aplica_a": "PRODUCTO",
        },
        # aplica_a SERVICIO con producto_id incoherente
        {
            "nombre": "FK Cruzada",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "10.00",
            "aplica_a": "SERVICIO",
            "servicio_id": str(uuid4()),
            "producto_id": str(uuid4()),
        },
        # aplica_a CATALOGO con producto_id
        {
            "nombre": "Catálogo con FK sobrante",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "5.00",
            "aplica_a": "CATALOGO",
            "producto_id": str(uuid4()),
        },
    ],
)
async def test_promocion_rejects_invalid_percentages_dates_and_fks(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    bad_payload: dict[str, Any],
) -> None:
    db, _, _ = _override_deps(master_ctx, [])
    resp = await client.post("/api/v1/promociones", json=bad_payload)
    assert resp.status_code == 422
    db.commit.assert_not_awaited()


async def test_promocion_familia_rejects_categoria_level_node_in_db(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    wrong_node = CategoriaNodo(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        nivel="CATEGORIA",
        nombre="Calzado",
        orden=1,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )
    db, _, _ = _override_deps(master_ctx, [wrong_node])
    resp = await client.post(
        "/api/v1/promociones",
        json={
            "nombre": "Promo Familia mal apuntada",
            "tipo": "PORCENTAJE",
            "valor_tipo": "%",
            "valor": "10.00",
            "aplica_a": "FAMILIA",
            "categoria_nodo_id": str(wrong_node.id),
        },
    )
    assert resp.status_code == 422
    db.commit.assert_not_awaited()
