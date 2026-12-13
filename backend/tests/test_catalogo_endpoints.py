from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.catalogo import service as catalogo_service
from app.modules.catalogo.models import CategoriaNodo, Producto, ProductoVariante, Servicio
from app.modules.catalogo.schemas import ProductoCreateRequest
from app.modules.iam_empresa.models import UnidadMedida
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento
from tests._fakes import make_fake_db
from tests.conftest import EMPRESA_ID, SEDE_1_ID

NOW = datetime.now(timezone.utc)


def _um(codigo: str, *, decimales: bool = False, servicio: bool = False) -> UnidadMedida:
    return UnidadMedida(
        id=uuid4(),
        codigo=codigo,
        codigo_sunat=codigo,
        nombre=codigo,
        simbolo=codigo,
        es_servicio=servicio,
        permite_decimales=decimales,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _nodo(nivel: str, nombre: str, parent_id: UUID | None = None) -> CategoriaNodo:
    return CategoriaNodo(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        parent_id=parent_id,
        nivel=nivel,
        nombre=nombre,
        orden=0,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _alm() -> Almacen:
    return Almacen(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        codigo="ALM-01",
        nombre="Central",
        es_principal=True,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _producto(**over: Any) -> Producto:
    data: dict[str, Any] = {
        "id": uuid4(),
        "empresa_id": EMPRESA_ID,
        "unidad_medida_id": uuid4(),
        "sku": "PRD-1",
        "nombre": "Polo",
        "tipo_producto": "ESTANDAR",
        "codigo_afectacion_igv": "10",
        "tipo_igv_nubefact": 1,
        "permite_decimales": False,
        "precio_venta": Decimal("39.90"),
        "costo_compra": Decimal("18.0000"),
        "costo_promedio": Decimal("18.0000"),
        "stock_minimo": Decimal("0"),
        "atributos_json": {},
        "activo": True,
        "created_at": NOW,
        "updated_at": NOW,
    }
    data.update(over)
    return Producto(**data)


# =============================================================================
# 1. Árbol de categorías 3 niveles
# =============================================================================
def test_category_tree_builds_three_levels() -> None:
    fam = _nodo("FAMILIA", "Textil")
    cat = _nodo("CATEGORIA", "Polos", fam.id)
    sub = _nodo("SUBCATEGORIA", "Manga Corta", cat.id)
    tree = catalogo_service._build_category_tree([fam, cat, sub])
    assert len(tree) == 1
    assert tree[0].nivel == "FAMILIA"
    assert tree[0].children[0].nivel == "CATEGORIA"
    assert tree[0].children[0].children[0].nivel == "SUBCATEGORIA"


async def test_categoria_invalid_hierarchy_is_rejected(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    fam = _nodo("FAMILIA", "Textil")
    db, _, _ = make_fake_db([fam])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db

    # SUBCATEGORIA colgando de una FAMILIA (debe colgar de CATEGORIA) -> 422
    r = await client.post(
        "/api/v1/categorias",
        json={"nivel": "SUBCATEGORIA", "parent_id": str(fam.id), "nombre": "Mal"},
    )
    assert r.status_code == 422

    # FAMILIA con parent_id -> 422 (validación Pydantic)
    r2 = await client.post(
        "/api/v1/categorias",
        json={"nivel": "FAMILIA", "parent_id": str(uuid4()), "nombre": "Mal"},
    )
    assert r2.status_code == 422

    # CATEGORIA sin parent_id -> 422
    r3 = await client.post(
        "/api/v1/categorias", json={"nivel": "CATEGORIA", "nombre": "Huérfana"}
    )
    assert r3.status_code == 422


async def test_categoria_create_valid_and_delete_blocked_with_children(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    fam = _nodo("FAMILIA", "Textil")
    # create: padre FAMILIA existe, sin hermano duplicado
    db, added, audits = make_fake_db([fam, None])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.post(
        "/api/v1/categorias",
        json={"nivel": "CATEGORIA", "parent_id": str(fam.id), "nombre": "Polos"},
    )
    assert r.status_code == 201, r.text
    assert any(isinstance(o, CategoriaNodo) and o.nivel == "CATEGORIA" for o in added)
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # delete: nodo con 2 hijos -> 409
    db2, _, _ = make_fake_db([fam, 2])
    app.dependency_overrides[get_db] = lambda: db2
    r_del = await client.delete(f"/api/v1/categorias/{fam.id}")
    assert r_del.status_code == 409
    db2.commit.assert_not_awaited()

    # delete: sin hijos pero con productos asociados -> 409
    db3, _, _ = make_fake_db([fam, 0, 3, 0])
    app.dependency_overrides[get_db] = lambda: db3
    r_del2 = await client.delete(f"/api/v1/categorias/{fam.id}")
    assert r_del2.status_code == 409


# =============================================================================
# 2. Productos
# =============================================================================
async def test_producto_rejects_zz_unit_and_decimals_on_niu(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    base = {"nombre": "Polo", "precio_venta": "39.90", "costo_compra": "18"}

    zz = _um("ZZ", servicio=True)
    db_zz, _, _ = make_fake_db([zz])
    app.dependency_overrides[get_db] = lambda: db_zz
    r_zz = await client.post(
        "/api/v1/productos", json={**base, "unidad_medida_id": str(zz.id)}
    )
    assert r_zz.status_code == 422
    assert "ZZ" in r_zz.json()["detail"]

    niu = _um("NIU", decimales=False)
    db_niu, _, _ = make_fake_db([niu])
    app.dependency_overrides[get_db] = lambda: db_niu
    r_dec = await client.post(
        "/api/v1/productos",
        json={**base, "unidad_medida_id": str(niu.id), "permite_decimales": True},
    )
    assert r_dec.status_code == 422

    # IGV incoherente (afectación 20 exige tipo_igv_nubefact 8)
    r_igv = await client.post(
        "/api/v1/productos",
        json={
            **base,
            "unidad_medida_id": str(niu.id),
            "codigo_afectacion_igv": "20",
            "tipo_igv_nubefact": 1,
        },
    )
    assert r_igv.status_code == 422


async def test_create_producto_estandar_with_initial_stock_writes_kardex(
    master_ctx: AuthContext, monkeypatch: pytest.MonkeyPatch
) -> None:
    niu = _um("NIU")
    alm = _alm()
    # execute order: unidad_medida, (sin categorías), SKU duplicado -> None, almacén
    db, added, audits = make_fake_db([niu, None, alm])

    async def _fake_get(_db: Any, _user: Any, pid: UUID) -> str:
        return "ok"

    monkeypatch.setattr(catalogo_service, "get_producto_service", _fake_get)

    payload = ProductoCreateRequest(
        unidad_medida_id=niu.id,
        nombre="Polo Jersey",
        sku="POLO-1",
        precio_venta=Decimal("39.90"),
        costo_compra=Decimal("18.00"),
        stock_inicial=Decimal("40"),
        almacen_id=alm.id,
    )
    await catalogo_service.create_producto_service(db, master_ctx, payload)

    kardex = [o for o in added if isinstance(o, KardexMovimiento)]
    inv = [o for o in added if isinstance(o, Inventario)]
    assert len(kardex) == 1 and len(inv) == 1
    # RN-01: apertura de inventario en Kardex, nunca como venta
    assert kardex[0].tipo_movimiento == "INVENTARIO_INICIAL"
    assert kardex[0].cantidad == Decimal("40.000")
    assert kardex[0].saldo_valorizado == Decimal("720.00")
    assert inv[0].stock_actual == Decimal("40.000")
    assert inv[0].costo_promedio == Decimal("18.0000")
    assert len(audits) == 1
    db.commit.assert_awaited_once()


async def test_create_producto_variantes_with_stock_per_variant(
    master_ctx: AuthContext, monkeypatch: pytest.MonkeyPatch
) -> None:
    niu = _um("NIU")
    alm = _alm()
    db, added, _ = make_fake_db([niu, None, alm, alm])

    async def _fake_get(*_a: Any, **_k: Any) -> str:
        return "ok"

    monkeypatch.setattr(catalogo_service, "get_producto_service", _fake_get)

    payload = ProductoCreateRequest(
        unidad_medida_id=niu.id,
        nombre="Polo Variantes",
        sku="POLO-V",
        tipo_producto="VARIANTES",
        precio_venta=Decimal("40"),
        costo_compra=Decimal("20"),
        almacen_id=alm.id,
        variantes=[
            {"sku": "POLO-V-S", "talla": "S", "stock_inicial": "5"},
            {"sku": "POLO-V-M", "talla": "M", "stock_inicial": "7"},
        ],
    )
    await catalogo_service.create_producto_service(db, master_ctx, payload)

    assert len([o for o in added if isinstance(o, ProductoVariante)]) == 2
    kardex = [o for o in added if isinstance(o, KardexMovimiento)]
    assert sorted(k.cantidad for k in kardex) == [Decimal("5.000"), Decimal("7.000")]
    assert all(k.tipo_movimiento == "INVENTARIO_INICIAL" for k in kardex)
    assert all(k.variante_id is not None for k in kardex)


async def test_costs_are_masked_without_ver_costos_compra(
    master_ctx: AuthContext, cajero_sede1_ctx: AuthContext
) -> None:
    prod = _producto()
    row = (prod, "NIU", "NIU", None, None, None, Decimal("10"), Decimal("0"))

    # Rol sin VER_COSTOS_COMPRA
    no_costs = cajero_sede1_ctx.model_copy(
        update={
            "permisos_json": {"inventario_catalogo": {"VER_PRODUCTOS": True}},
        }
    )
    assert not no_costs.has_permission("inventario_catalogo", "VER_COSTOS_COMPRA")

    var = ProductoVariante(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        producto_id=prod.id,
        sku="V1",
        atributos_json={},
        precio_venta=Decimal("1"),
        costo_compra=Decimal("0.5"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )
    inv = Inventario(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        almacen_id=uuid4(),
        producto_id=prod.id,
        stock_actual=Decimal("10"),
        stock_comprometido=Decimal("0"),
        costo_promedio=Decimal("18"),
    )

    for ctx, visible in ((no_costs, False), (master_ctx, True)):
        db, _, _ = make_fake_db([[var], [(inv, "Central", None, None)]])
        out = (
            await catalogo_service._hydrate_productos_batch(
                db, ctx, [row], scoped_sucursal_id=None
            )
        )[0]
        if visible:
            assert out.costo_compra == Decimal("18.0000")
            assert out.costo_promedio == Decimal("18.0000")
            assert out.variantes[0].costo_compra is not None
            assert out.existencias[0].costo_promedio == Decimal("18.0000")
        else:
            assert out.costo_compra is None
            assert out.costo_promedio is None
            assert out.variantes[0].costo_compra is None
            assert out.existencias[0].costo_promedio is None
        assert out.stock_total == Decimal("10.000")


async def test_delete_producto_with_kardex_history_returns_409(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    prod = _producto()
    db, _, _ = make_fake_db([prod, 3])  # producto, kardex_count=3
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.delete(f"/api/v1/productos/{prod.id}")
    assert r.status_code == 409
    assert "estado" in r.json()["detail"]
    db.commit.assert_not_awaited()

    # Sin Kardex pero con ventas -> 409
    db2, _, _ = make_fake_db([prod, 0, True])
    app.dependency_overrides[get_db] = lambda: db2
    r2 = await client.delete(f"/api/v1/productos/{prod.id}")
    assert r2.status_code == 409


# =============================================================================
# 3. Servicios (RN-03)
# =============================================================================
async def test_servicio_forces_zz_and_never_touches_inventory_or_kardex(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    zz = _um("ZZ", servicio=True)
    db, added, audits = make_fake_db([zz, None])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db

    r = await client.post(
        "/api/v1/servicios",
        json={"nombre": "Estampado", "precio_venta": "12.00", "costo_referencial": "3"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["codigo_sunat_unidad"] == "ZZ"
    assert body["unidad_medida_id"] == str(zz.id)

    servicios = [o for o in added if isinstance(o, Servicio)]
    assert len(servicios) == 1 and servicios[0].codigo_sunat_unidad == "ZZ"
    assert not any(isinstance(o, (Inventario, KardexMovimiento)) for o in added)
    assert len(audits) == 1


async def test_delete_servicio_used_in_sales_returns_409(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    srv = Servicio(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        unidad_medida_id=uuid4(),
        codigo="SRV-1",
        codigo_sunat_unidad="ZZ",
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        nombre="Estampado",
        precio_venta=Decimal("12"),
        costo_referencial=Decimal("0"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )
    db, _, _ = make_fake_db([srv, True])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db
    r = await client.delete(f"/api/v1/servicios/{srv.id}")
    assert r.status_code == 409


async def test_catalogo_permissions_enforced(
    client: httpx.AsyncClient, cajero_sede1_ctx: AuthContext
) -> None:
    deny = cajero_sede1_ctx.model_copy(update={"permisos_json": {}})
    app.dependency_overrides[get_current_user] = lambda: deny
    db, _, _ = make_fake_db([])
    app.dependency_overrides[get_db] = lambda: db
    assert (await client.get("/api/v1/productos")).status_code == 403
    assert (
        await client.post("/api/v1/categorias", json={"nivel": "FAMILIA", "nombre": "X"})
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/servicios", json={"nombre": "S", "precio_venta": "1"}
        )
    ).status_code == 403
    with pytest.raises(HTTPException):
        from app.core.security import resolve_branch_scope

        resolve_branch_scope(deny, uuid4())
