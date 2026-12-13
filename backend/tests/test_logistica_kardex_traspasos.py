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
from app.modules.catalogo.models import Producto
from app.modules.logistica import service as log_service
from app.modules.logistica.models import (
    Almacen,
    DetalleTraspaso,
    Inventario,
    KardexMovimiento,
    Traspaso,
)
from app.modules.logistica.schemas import (
    KardexAjusteCreateRequest,
    TraspasoCreateRequest,
    TraspasoRechazarRequest,
)
from tests._fakes import make_fake_db
from tests.conftest import EMPRESA_ID, SEDE_1_ID, SEDE_2_ID, USER_MASTER_ID

NOW = datetime.now(timezone.utc)


def _alm(sucursal_id: UUID = SEDE_1_ID, nombre: str = "Central") -> Almacen:
    return Almacen(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        codigo=f"A-{uuid4().hex[:4]}",
        nombre=nombre,
        es_principal=True,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _prod(decimales: bool = False) -> Producto:
    return Producto(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        unidad_medida_id=uuid4(),
        sku="P-1",
        nombre="Polo",
        tipo_producto="ESTANDAR",
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        permite_decimales=decimales,
        precio_venta=Decimal("10"),
        costo_compra=Decimal("5"),
        costo_promedio=Decimal("5"),
        stock_minimo=Decimal("0"),
        atributos_json={},
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _inv(alm: Almacen, prod: Producto, stock: str, cpp: str) -> Inventario:
    return Inventario(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=alm.sucursal_id,
        almacen_id=alm.id,
        producto_id=prod.id,
        stock_actual=Decimal(stock),
        stock_comprometido=Decimal("0"),
        costo_promedio=Decimal(cpp),
    )


# =============================================================================
# 1. CPP y ajustes de Kardex
# =============================================================================
def test_weighted_average_cost_formula() -> None:
    cpp = log_service.compute_weighted_average_cost(
        Decimal("10"), Decimal("5"), Decimal("10"), Decimal("7")
    )
    assert cpp == Decimal("6.0000")
    # Primera entrada con stock previo 0 -> costo de la entrada
    assert log_service.compute_weighted_average_cost(
        Decimal("0"), Decimal("0"), Decimal("4"), Decimal("3.5")
    ) == Decimal("3.5000")


async def test_kardex_entry_recalculates_cpp_and_exit_keeps_it(
    master_ctx: AuthContext,
) -> None:
    alm, prod = _alm(), _prod()
    inv = _inv(alm, prod, "10.000", "5.0000")

    # ENTRADA: 10 unidades a S/ 7 -> CPP = (10*5 + 10*7)/20 = 6
    db, added, audits = make_fake_db([alm, prod, inv])
    out = await log_service.create_kardex_ajuste_service(
        db,
        master_ctx,
        KardexAjusteCreateRequest(
            almacen_id=alm.id,
            producto_id=prod.id,
            tipo_movimiento="COMPRA_ENTRADA",
            cantidad=Decimal("10"),
            costo_unitario=Decimal("7"),
            motivo="Compra proveedor",
        ),
    )
    assert inv.stock_actual == Decimal("20.000")
    assert inv.costo_promedio == Decimal("6.0000")
    assert prod.costo_promedio == Decimal("6.0000")
    km = next(o for o in added if isinstance(o, KardexMovimiento))
    assert km.cantidad == Decimal("10.000")
    assert km.saldo_fisico == Decimal("20.000")
    assert km.saldo_valorizado == Decimal("120.00")
    assert out.tipo_movimiento == "COMPRA_ENTRADA"
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # SALIDA (MERMA): mantiene el CPP vigente y registra cantidad negativa
    db2, added2, _ = make_fake_db([alm, prod, inv])
    await log_service.create_kardex_ajuste_service(
        db2,
        master_ctx,
        KardexAjusteCreateRequest(
            almacen_id=alm.id,
            producto_id=prod.id,
            tipo_movimiento="MERMA",
            cantidad=Decimal("5"),
            motivo="Producto dañado",
        ),
    )
    assert inv.stock_actual == Decimal("15.000")
    assert inv.costo_promedio == Decimal("6.0000")
    km2 = next(o for o in added2 if isinstance(o, KardexMovimiento))
    assert km2.cantidad == Decimal("-5.000")
    assert km2.costo_promedio_ponderado == Decimal("6.0000")


async def test_kardex_exit_never_leaves_negative_stock(
    master_ctx: AuthContext,
) -> None:
    alm, prod = _alm(), _prod()
    inv = _inv(alm, prod, "3.000", "5.0000")
    db, added, _ = make_fake_db([alm, prod, inv])
    with pytest.raises(HTTPException) as exc:
        await log_service.create_kardex_ajuste_service(
            db,
            master_ctx,
            KardexAjusteCreateRequest(
                almacen_id=alm.id,
                producto_id=prod.id,
                tipo_movimiento="AJUSTE_NEGATIVO",
                cantidad=Decimal("4"),
                motivo="Conteo físico",
            ),
        )
    assert exc.value.status_code == 409
    assert inv.stock_actual == Decimal("3.000")
    assert not any(isinstance(o, KardexMovimiento) for o in added)
    db.commit.assert_not_awaited()

    # Salida sin posición de inventario -> 409
    db2, _, _ = make_fake_db([alm, prod, None])
    with pytest.raises(HTTPException) as exc2:
        await log_service.create_kardex_ajuste_service(
            db2,
            master_ctx,
            KardexAjusteCreateRequest(
                almacen_id=alm.id,
                producto_id=prod.id,
                tipo_movimiento="MERMA",
                cantidad=Decimal("1"),
                motivo="Sin stock",
            ),
        )
    assert exc2.value.status_code == 409


async def test_kardex_rejects_fractional_qty_for_non_decimal_product(
    master_ctx: AuthContext,
) -> None:
    alm, prod = _alm(), _prod(decimales=False)
    db, _, _ = make_fake_db([alm, prod])
    with pytest.raises(HTTPException) as exc:
        await log_service.create_kardex_ajuste_service(
            db,
            master_ctx,
            KardexAjusteCreateRequest(
                almacen_id=alm.id,
                producto_id=prod.id,
                tipo_movimiento="AJUSTE_POSITIVO",
                cantidad=Decimal("1.5"),
                motivo="Fracción inválida",
            ),
        )
    assert exc.value.status_code == 422


async def test_kardex_is_insert_only_no_mutation_routes(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    kid = uuid4()
    for method in ("put", "patch", "delete"):
        r1 = await getattr(client, method)("/api/v1/kardex")
        r2 = await getattr(client, method)(f"/api/v1/kardex/{kid}")
        assert r1.status_code in (404, 405)
        assert r2.status_code in (404, 405)

    mutating = [
        (route.path, route.methods)
        for route in app.routes
        if "/kardex" in getattr(route, "path", "")
    ]
    for _path, methods in mutating:
        assert not ({"PUT", "PATCH", "DELETE"} & set(methods or []))


# =============================================================================
# 2. Traspasos: ENVIAR -> ACEPTAR / RECHAZAR
# =============================================================================
async def test_traspaso_send_then_accept_cycle(
    master_ctx: AuthContext, monkeypatch: pytest.MonkeyPatch
) -> None:
    alm_o, alm_d = _alm(SEDE_1_ID, "Origen"), _alm(SEDE_2_ID, "Destino")
    prod = _prod()
    inv_o = _inv(alm_o, prod, "10.000", "5.0000")

    async def _fake_fetch(_db: Any, _user: Any, tid: UUID) -> str:
        return str(tid)

    monkeypatch.setattr(log_service, "_fetch_single_traspaso_out", _fake_fetch)

    # ENVIAR: almacenes, productos, inventario origen
    db, added, audits = make_fake_db([[alm_o, alm_d], [prod], inv_o])
    await log_service.create_traspaso_service(
        db,
        master_ctx,
        TraspasoCreateRequest(
            almacen_origen_id=alm_o.id,
            almacen_destino_id=alm_d.id,
            items=[{"producto_id": prod.id, "cantidad": "4"}],
        ),
    )
    traspaso = next(o for o in added if isinstance(o, Traspaso))
    detalle = next(o for o in added if isinstance(o, DetalleTraspaso))
    salida = next(o for o in added if isinstance(o, KardexMovimiento))
    assert traspaso.estado == "PENDIENTE"
    assert traspaso.codigo.startswith("TR-")
    assert inv_o.stock_actual == Decimal("6.000")
    assert salida.tipo_movimiento == "TRASPASO_SALIDA"
    assert salida.cantidad == Decimal("-4.000")
    assert detalle.cantidad == Decimal("4.000")
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # ACEPTAR: traspaso, detalles, inventario destino inexistente
    traspaso.id = traspaso.id or uuid4()
    db2, added2, audits2 = make_fake_db([traspaso, [detalle], None])
    await log_service.aprobar_traspaso_service(db2, master_ctx, traspaso.id)
    inv_d = next(o for o in added2 if isinstance(o, Inventario))
    entrada = next(o for o in added2 if isinstance(o, KardexMovimiento))
    assert traspaso.estado == "ACEPTADO"
    assert traspaso.usuario_resuelve_id == master_ctx.usuario_id
    assert inv_d.stock_actual == Decimal("4.000")
    assert inv_d.costo_promedio == Decimal("5.0000")
    assert entrada.tipo_movimiento == "TRASPASO_ENTRADA"
    assert entrada.cantidad == Decimal("4.000")
    assert len(audits2) == 1

    # Resolver dos veces -> 409
    db3, _, _ = make_fake_db([traspaso])
    with pytest.raises(HTTPException) as exc:
        await log_service.aprobar_traspaso_service(db3, master_ctx, traspaso.id)
    assert exc.value.status_code == 409


async def test_traspaso_send_insufficient_stock(master_ctx: AuthContext) -> None:
    alm_o, alm_d = _alm(SEDE_1_ID, "Origen"), _alm(SEDE_2_ID, "Destino")
    prod = _prod()
    inv_o = _inv(alm_o, prod, "2.000", "5.0000")
    db, added, _ = make_fake_db([[alm_o, alm_d], [prod], inv_o])
    with pytest.raises(HTTPException) as exc:
        await log_service.create_traspaso_service(
            db,
            master_ctx,
            TraspasoCreateRequest(
                almacen_origen_id=alm_o.id,
                almacen_destino_id=alm_d.id,
                items=[{"producto_id": prod.id, "cantidad": "5"}],
            ),
        )
    assert exc.value.status_code == 409
    assert inv_o.stock_actual == Decimal("2.000")
    db.commit.assert_not_awaited()


def _pending_traspaso(alm_o: Almacen, alm_d: Almacen) -> Traspaso:
    return Traspaso(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=alm_o.sucursal_id,
        codigo="TR-20261210-ABC123",
        sucursal_origen_id=alm_o.sucursal_id,
        almacen_origen_id=alm_o.id,
        sucursal_destino_id=alm_d.sucursal_id,
        almacen_destino_id=alm_d.id,
        usuario_envia_id=USER_MASTER_ID,
        estado="PENDIENTE",
        fecha_envio=NOW,
        created_at=NOW,
        updated_at=NOW,
    )


async def test_traspaso_reject_reverts_origin_stock(
    master_ctx: AuthContext, monkeypatch: pytest.MonkeyPatch
) -> None:
    alm_o, alm_d = _alm(SEDE_1_ID, "Origen"), _alm(SEDE_2_ID, "Destino")
    prod = _prod()
    tr = _pending_traspaso(alm_o, alm_d)
    det = DetalleTraspaso(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        traspaso_id=tr.id,
        producto_id=prod.id,
        cantidad=Decimal("4.000"),
        costo_unitario=Decimal("5.0000"),
        costo_total=Decimal("20.00"),
        created_at=NOW,
    )
    inv_o = _inv(alm_o, prod, "6.000", "5.0000")

    async def _fake_fetch(_db: Any, _user: Any, tid: UUID) -> str:
        return str(tid)

    monkeypatch.setattr(log_service, "_fetch_single_traspaso_out", _fake_fetch)

    db, added, audits = make_fake_db([tr, [det], inv_o])
    await log_service.rechazar_traspaso_service(
        db, master_ctx, tr.id, TraspasoRechazarRequest(motivo_rechazo="Mercadería dañada")
    )
    assert tr.estado == "RECHAZADO"
    assert tr.motivo_rechazo == "Mercadería dañada"
    assert inv_o.stock_actual == Decimal("10.000")
    km = next(o for o in added if isinstance(o, KardexMovimiento))
    assert km.tipo_movimiento == "TRASPASO_ENTRADA"
    assert km.cantidad == Decimal("4.000")
    assert "Reversión" in km.motivo
    assert len(audits) == 1


async def test_traspaso_reject_requires_motivo(
    client: httpx.AsyncClient, master_ctx: AuthContext
) -> None:
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    db, _, _ = make_fake_db([])
    app.dependency_overrides[get_db] = lambda: db
    for body in ({}, {"motivo_rechazo": ""}, {"motivo_rechazo": "  "}):
        r = await client.post(f"/api/v1/traspasos/{uuid4()}/rechazar", json=body)
        assert r.status_code == 422


async def test_traspaso_branch_isolation_403(
    admin_sede1_ctx: AuthContext,
) -> None:
    alm_s1, alm_s2 = _alm(SEDE_1_ID, "S1"), _alm(SEDE_2_ID, "S2")
    admin = admin_sede1_ctx

    # Crear traspaso desde un almacén de SEDE_2 siendo operador de SEDE_1 -> 403
    db, _, _ = make_fake_db([[alm_s2, alm_s1]])
    with pytest.raises(HTTPException) as exc:
        await log_service.create_traspaso_service(
            db,
            admin,
            TraspasoCreateRequest(
                almacen_origen_id=alm_s2.id,
                almacen_destino_id=alm_s1.id,
                items=[{"producto_id": uuid4(), "cantidad": "1"}],
            ),
        )
    assert exc.value.status_code == 403

    # Aprobar / rechazar un traspaso cuyo destino es SEDE_2 -> 403
    tr = _pending_traspaso(alm_s1, alm_s2)
    db2, _, _ = make_fake_db([tr])
    with pytest.raises(HTTPException) as exc2:
        await log_service.aprobar_traspaso_service(db2, admin, tr.id)
    assert exc2.value.status_code == 403

    db3, _, _ = make_fake_db([tr])
    with pytest.raises(HTTPException) as exc3:
        await log_service.rechazar_traspaso_service(
            db3, admin, tr.id, TraspasoRechazarRequest(motivo_rechazo="No aplica")
        )
    assert exc3.value.status_code == 403
    assert tr.estado == "PENDIENTE"


async def test_logistica_endpoints_require_rbac(
    client: httpx.AsyncClient, cajero_sede1_ctx: AuthContext
) -> None:
    deny = cajero_sede1_ctx.model_copy(update={"permisos_json": {}})
    app.dependency_overrides[get_current_user] = lambda: deny
    db, _, _ = make_fake_db([])
    app.dependency_overrides[get_db] = lambda: db
    assert (await client.get("/api/v1/kardex")).status_code == 403
    assert (await client.get("/api/v1/traspasos")).status_code == 403
    assert (
        await client.post(
            "/api/v1/kardex/ajustes",
            json={
                "almacen_id": str(uuid4()),
                "producto_id": str(uuid4()),
                "tipo_movimiento": "MERMA",
                "cantidad": "1",
                "motivo": "x y z",
            },
        )
    ).status_code == 403
    assert (
        await client.post("/api/v1/almacenes", json={"nombre": "Alm"})
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/lotes", json={"almacen_id": str(uuid4()), "nombre": "Lote"}
        )
    ).status_code == 403
