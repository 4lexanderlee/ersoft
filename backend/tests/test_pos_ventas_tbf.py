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
from app.modules.catalogo.models import Producto, Servicio
from app.modules.iam_empresa.models import MetodoPago, SerieComprobante
from app.modules.logistica.models import Almacen, Inventario, KardexMovimiento
from app.modules.pos_ventas.models import (
    CajaSesion,
    CalendarioEvento,
    Cliente,
    CuentaCobrarPagar,
    CuentaFinanciera,
    DetalleVenta,
    MovimientoTesoreria,
    Venta,
)
from tests._fakes import make_fake_db
from tests.conftest import (
    CUENTA_CORP_ID,
    CUENTA_SEDE1_ID,
    EMPRESA_ID,
    METODO_EFECTIVO_ID,
    METODO_YAPE_ID,
    SEDE_1_ID,
    USER_CAJERO_ID,
    make_empresa,
    make_metodo_pago,
)

NOW = datetime.now(timezone.utc)

SERIE_NV_ID = UUID("00000000-0000-4000-8000-000000000601")
SERIE_BOL_ID = UUID("00000000-0000-4000-8000-000000000602")
SERIE_FAC_ID = UUID("00000000-0000-4000-8000-000000000603")


def _override_deps(
    user: AuthContext, queue: list[Any]
) -> tuple[Any, list[Any], list[dict[str, Any]]]:
    db, added, audits = make_fake_db(queue)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return db, added, audits


def _make_serie(
    serie_id: UUID,
    tipo: str,
    serie: str,
    cod_sunat: str,
    correlativo: int = 0,
) -> SerieComprobante:
    return SerieComprobante(
        id=serie_id,
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        tipo_comprobante=tipo,
        codigo_sunat_tipo=cod_sunat,
        tipo_nubefact=1 if tipo == "FACTURA" else (2 if tipo == "BOLETA" else None),
        serie=serie,
        correlativo_actual=correlativo,
        es_contingencia_sol=False,
        activa=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_almacen() -> Almacen:
    return Almacen(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        codigo="ALM-01",
        nombre="Almacén Principal",
        es_principal=True,
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_producto(precio: str = "59.00") -> Producto:
    return Producto(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        unidad_medida_id=uuid4(),
        sku="PRD-001",
        nombre="Mouse Inalámbrico Pro",
        tipo_producto="ESTANDAR",
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        permite_decimales=False,
        precio_venta=Decimal(precio),
        costo_compra=Decimal("30.0000"),
        costo_promedio=Decimal("30.0000"),
        stock_minimo=Decimal("2.000"),
        atributos_json={},
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_servicio(precio: str = "59.00") -> Servicio:
    return Servicio(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        unidad_medida_id=uuid4(),
        codigo="SRV-001",
        codigo_sunat_unidad="ZZ",
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        nombre="Instalación y Configuración",
        precio_venta=Decimal(precio),
        costo_referencial=Decimal("10.00"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_inventario(
    alm: Almacen, prod: Producto, stock: str = "10.000", cpp: str = "30.0000"
) -> Inventario:
    return Inventario(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        almacen_id=alm.id,
        producto_id=prod.id,
        stock_actual=Decimal(stock),
        stock_comprometido=Decimal("0.000"),
        costo_promedio=Decimal(cpp),
        created_at=NOW,
        updated_at=NOW,
    )


def _make_caja_abierta(usuario_id: UUID, apertura: str = "100.00") -> CajaSesion:
    return CajaSesion(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        usuario_id=usuario_id,
        codigo_turno="CJ-20261214-112233",
        estado="ABIERTA",
        terminal_id="TERM-POS-01",
        monto_apertura=Decimal(apertura),
        total_ventas_efectivo=Decimal("0.00"),
        total_ingresos_manuales=Decimal("0.00"),
        total_egresos_manuales=Decimal("0.00"),
        monto_esperado=Decimal(apertura),
        movimientos_caja_json=[],
        fecha_apertura=NOW,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_cuenta_yape_sede(saldo: str = "200.00") -> CuentaFinanciera:
    return CuentaFinanciera(
        id=CUENTA_SEDE1_ID,
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_corporativa=False,
        codigo="CF-DIG-SEDE01",
        nombre="Billetera Digital Sede Principal",
        tipo_cuenta="BILLETERA_DIGITAL",
        moneda="PEN",
        saldo_inicial=Decimal(saldo),
        saldo_actual=Decimal(saldo),
        permite_sobregiro=False,
        activa=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_metodos_efectivo_y_yape() -> tuple[MetodoPago, MetodoPago]:
    mp_ef = make_metodo_pago(
        metodo_id=METODO_EFECTIVO_ID,
        codigo="EFECTIVO",
        nombre="Efectivo",
        es_efectivo=True,
        tipo="cash",
        modo_enrutamiento="CAJA_TURNO_ACTIVA",
    )
    mp_yape = make_metodo_pago(
        metodo_id=METODO_YAPE_ID,
        codigo="YAPE",
        nombre="Yape",
        es_efectivo=False,
        tipo="digital",
        modo_enrutamiento="CUENTA_POR_SUCURSAL",
        cuenta_corporativa_id=CUENTA_CORP_ID,
    )
    mp_yape.mapeo_sucursales_json = {str(SEDE_1_ID): str(CUENTA_SEDE1_ID)}
    return mp_ef, mp_yape


def _make_cliente_doc(num: str, nombre: str) -> Cliente:
    return Cliente(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        tipo_documento_id=uuid4(),
        numero_documento=num,
        nombres_razon_social=nombre,
        segmento="CORPORATIVO",
        limite_credito=Decimal("5000.00"),
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


# =============================================================================
# 1. VENTA CONTADO MIXTA (PRODUCTO NIU + SERVICIO ZZ, EFECTIVO + YAPE)
# =============================================================================
async def test_venta_contado_mixta_producto_y_servicio_efectivo_y_yape_rn02_rn03_rn07(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
) -> None:
    empresa = make_empresa(modo_facturacion="INTERNO_PRE_FORMALIZACION")
    serie_nv = _make_serie(SERIE_NV_ID, "NOTA_VENTA", "NV01", "NV", correlativo=0)
    alm = _make_almacen()
    prod = _make_producto(precio="59.00")  # 2 und = S/ 118.00 (subtotal 100, igv 18)
    serv = _make_servicio(precio="59.00")  # 1 srv = S/ 59.00  (subtotal 50, igv 9)
    inv = _make_inventario(alm, prod, stock="10.000", cpp="30.0000")
    mp_ef, mp_yape = _make_metodos_efectivo_y_yape()
    caja = _make_caja_abierta(USER_CAJERO_ID, apertura="100.00")
    cuenta_yape = _make_cuenta_yape_sede(saldo="200.00")

    # Total = 118.00 + 59.00 = 177.00 -> Pagos: Efectivo S/ 77.00 + Yape S/ 100.00
    db, added, audits = _override_deps(
        cajero_sede1_ctx,
        [
            empresa,
            serie_nv,
            [(prod, "NIU", False)],
            [alm],
            [serv],
            inv,
            [mp_ef, mp_yape],
            caja,
            cuenta_yape,
        ],
    )

    resp = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_nv.id),
            "condicion_pago": "CONTADO",
            "terminal_id": "TERM-POS-01",
            "items": [
                {
                    "tipo_item": "PRODUCTO",
                    "producto_id": str(prod.id),
                    "almacen_id": str(alm.id),
                    "cantidad": "2",
                },
                {
                    "tipo_item": "SERVICIO",
                    "servicio_id": str(serv.id),
                    "cantidad": "1",
                },
            ],
            "pagos": [
                {"metodo_pago_id": str(mp_ef.id), "monto": "77.00"},
                {
                    "metodo_pago_id": str(mp_yape.id),
                    "monto": "100.00",
                    "referencia": "YAPE-998877",
                },
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()

    # 1) Correlativo y comprobante
    assert serie_nv.correlativo_actual == 1
    assert body["numero_comprobante"] == "NV01-00000001"
    assert body["canal_emision"] == "INTERNO_NV"
    assert body["estado_sunat"] == "NO_APLICA"
    assert body["metodo_pago_nombre"] == "Efectivo + Yape"

    # 2) Cuadre exacto IGV 18% (RN-02): total 177.00 -> subtotal 150.00 + igv 27.00
    assert Decimal(body["total"]) == Decimal("177.00")
    assert Decimal(body["subtotal_sin_igv"]) == Decimal("150.00")
    assert Decimal(body["igv_total"]) == Decimal("27.00")

    # Cajero no posee VER_COSTOS_COMPRA -> costo_unitario_snapshot enmascarado en salida
    assert all(d["costo_unitario_snapshot"] is None for d in body["detalles"])

    # 3) Inventario y Kardex: descuento SOLO del producto; 0 Kardex para servicio ZZ (RN-03)
    assert inv.stock_actual == Decimal("8.000")
    kardex_rows = [o for o in added if isinstance(o, KardexMovimiento)]
    assert len(kardex_rows) == 1
    assert kardex_rows[0].producto_id == prod.id
    assert kardex_rows[0].tipo_movimiento == "VENTA_SALIDA"
    assert kardex_rows[0].cantidad == Decimal("-2.000")
    assert kardex_rows[0].saldo_fisico == Decimal("8.000")
    assert kardex_rows[0].costo_unitario == Decimal("30.0000")

    # 4) Enrutamiento de liquidez sin duplicar efectivo (RN-07)
    assert caja.total_ventas_efectivo == Decimal("77.00")
    assert caja.monto_esperado == Decimal("177.00")  # 100 apertura + 77 efectivo
    assert cuenta_yape.saldo_actual == Decimal("300.00")  # 200 previo + 100 Yape

    tesoreria_rows = [o for o in added if isinstance(o, MovimientoTesoreria)]
    assert len(tesoreria_rows) == 1  # SOLO Yape, 0 para Efectivo
    assert tesoreria_rows[0].tipo == "INGRESO"
    assert tesoreria_rows[0].origen_modulo == "VENTA"
    assert tesoreria_rows[0].cuenta_id == CUENTA_SEDE1_ID
    assert tesoreria_rows[0].monto == Decimal("100.00")

    assert len(audits) == 1
    db.commit.assert_awaited_once()


async def test_cajero_without_aplicar_descuento_gets_403_and_insufficient_stock_gets_409(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
) -> None:
    serie_nv = _make_serie(SERIE_NV_ID, "NOTA_VENTA", "NV01", "NV")
    alm = _make_almacen()
    prod = _make_producto(precio="50.00")
    mp_ef, _ = _make_metodos_efectivo_y_yape()

    # 1) Cajero intenta descuento manual -> 403 Forbidden antes de mutar BD
    db_disc, _, _ = _override_deps(cajero_sede1_ctx, [])
    r_disc = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_nv.id),
            "condicion_pago": "CONTADO",
            "items": [
                {
                    "tipo_item": "PRODUCTO",
                    "producto_id": str(prod.id),
                    "almacen_id": str(alm.id),
                    "cantidad": "1",
                    "descuento_linea": "5.00",
                }
            ],
            "pagos": [{"metodo_pago_id": str(mp_ef.id), "monto": "45.00"}],
        },
    )
    assert r_disc.status_code == 403
    db_disc.commit.assert_not_awaited()

    # 2) Stock insuficiente (stock=1, solicita=5) -> 409 Conflict sin commit
    empresa = make_empresa(modo_facturacion="INTERNO_PRE_FORMALIZACION")
    inv_low = _make_inventario(alm, prod, stock="1.000", cpp="25.0000")
    db_stk, _, _ = _override_deps(
        admin_sede1_ctx,
        [empresa, serie_nv, [(prod, "NIU", False)], [alm], inv_low],
    )
    r_stk = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_nv.id),
            "condicion_pago": "CONTADO",
            "items": [
                {
                    "tipo_item": "PRODUCTO",
                    "producto_id": str(prod.id),
                    "almacen_id": str(alm.id),
                    "cantidad": "5",
                }
            ],
            "pagos": [{"metodo_pago_id": str(mp_ef.id), "monto": "250.00"}],
        },
    )
    assert r_stk.status_code == 409
    assert inv_low.stock_actual == Decimal("1.000")
    db_stk.commit.assert_not_awaited()


# =============================================================================
# 2. VENTA CREDITO CON ADELANTO + CUOTAS -> CXC + CALENDARIO EVENTO AUTOMÁTICO
# =============================================================================
async def test_venta_credito_creates_cxc_and_automatic_calendar_reminder(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    empresa = make_empresa(modo_facturacion="NUBEFACT_DEMO")
    serie_fac = _make_serie(SERIE_FAC_ID, "FACTURA", "F001", "01", correlativo=9)
    cliente_ruc = _make_cliente_doc("20500600700", "Constructora Andina S.A.C.")
    serv = _make_servicio(precio="1180.00")
    _, mp_yape = _make_metodos_efectivo_y_yape()
    cuenta_yape = _make_cuenta_yape_sede(saldo="500.00")

    today = date.today()
    cuota1_date = today + timedelta(days=15)
    cuota2_date = today + timedelta(days=30)

    # Total = 1180.00, Adelanto Yape = 180.00, Saldo crédito = 1000.00 (2 cuotas de S/ 500.00)
    db, added, audits = _override_deps(
        master_ctx,
        [
            empresa,
            serie_fac,
            (cliente_ruc, "RUC"),
            [serv],
            [mp_yape],
            cuenta_yape,
        ],
    )

    resp = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_fac.id),
            "tipo_comprobante": "FACTURA",
            "cliente_id": str(cliente_ruc.id),
            "condicion_pago": "CREDITO",
            "items": [
                {
                    "tipo_item": "SERVICIO",
                    "servicio_id": str(serv.id),
                    "cantidad": "1",
                }
            ],
            "pagos": [
                {
                    "metodo_pago_id": str(mp_yape.id),
                    "monto": "180.00",
                    "referencia": "OP-180",
                }
            ],
            "cuotas": [
                {
                    "cuota": 1,
                    "fecha_de_pago": cuota1_date.isoformat(),
                    "importe": "500.00",
                },
                {
                    "cuota": 2,
                    "fecha_de_pago": cuota2_date.isoformat(),
                    "importe": "500.00",
                },
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["numero_comprobante"] == "F001-00000010"
    assert body["canal_emision"] == "NUBEFACT_API"
    assert body["estado_sunat"] == "PENDIENTE"
    # Master sí visualiza costo_unitario_snapshot
    assert Decimal(body["detalles"][0]["costo_unitario_snapshot"]) == Decimal("10.0000")

    cxc = next(o for o in added if isinstance(o, CuentaCobrarPagar))
    assert cxc.tipo == "POR_COBRAR"
    assert cxc.estado == "PARCIAL"
    assert cxc.monto_total == Decimal("1180.00")
    assert cxc.monto_pagado == Decimal("180.00")
    assert cxc.saldo_pendiente == Decimal("1000.00")
    assert len(cxc.cuotas_json) == 2

    cal = next(o for o in added if isinstance(o, CalendarioEvento))
    assert cal.tipo == "RECORDATORIO_CXC"
    assert cal.alcance == "SUCURSAL"
    assert cal.es_automatico is True
    assert cal.cuenta_cobrar_pagar_id == cxc.id
    assert cal.fecha_inicio.date() == cuota1_date

    assert len(audits) == 1
    db.commit.assert_awaited_once()


# =============================================================================
# 3. REGLAS SUNAT Y MODOS DE FACTURACIÓN HÍBRIDA (RN-05, RN-06) + VINCULAR SOL
# =============================================================================
async def test_sunat_rules_and_billing_modes_and_vincular_sol(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
) -> None:
    serv_800 = _make_servicio(precio="800.00")
    _, mp_yape = _make_metodos_efectivo_y_yape()

    # 1) En INTERNO_PRE_FORMALIZACION se rechaza BOLETA o FACTURA con 422
    emp_interno = make_empresa(modo_facturacion="INTERNO_PRE_FORMALIZACION")
    serie_bol = _make_serie(SERIE_BOL_ID, "BOLETA", "B001", "03")
    db1, _, _ = _override_deps(admin_sede1_ctx, [emp_interno, serie_bol])
    r1 = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_bol.id),
            "tipo_comprobante": "BOLETA",
            "condicion_pago": "CONTADO",
            "items": [
                {"tipo_item": "SERVICIO", "servicio_id": str(serv_800.id), "cantidad": "1"}
            ],
            "pagos": [{"metodo_pago_id": str(mp_yape.id), "monto": "800.00"}],
        },
    )
    assert r1.status_code == 422
    db1.commit.assert_not_awaited()

    # 2) BOLETA >= S/ 700.00 con cliente VARIOS o sin cliente -> 422 (RN-05)
    emp_sol = make_empresa(modo_facturacion="HIBRIDO_MANUAL_SOL")
    cli_varios = _make_cliente_doc("-", "Clientes Varios")
    db2, _, _ = _override_deps(
        admin_sede1_ctx,
        [emp_sol, serie_bol, (cli_varios, "VARIOS"), [serv_800]],
    )
    r2 = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_bol.id),
            "tipo_comprobante": "BOLETA",
            "cliente_id": str(cli_varios.id),
            "condicion_pago": "CONTADO",
            "items": [
                {"tipo_item": "SERVICIO", "servicio_id": str(serv_800.id), "cantidad": "1"}
            ],
            "pagos": [{"metodo_pago_id": str(mp_yape.id), "monto": "800.00"}],
        },
    )
    assert r2.status_code == 422
    db2.commit.assert_not_awaited()

    # 3) FACTURA con cliente DNI (sin RUC 11 dígitos) -> 422 (RN-05)
    serie_fac = _make_serie(SERIE_FAC_ID, "FACTURA", "F001", "01")
    cli_dni = _make_cliente_doc("45678912", "María Gómez")
    db3, _, _ = _override_deps(
        admin_sede1_ctx,
        [emp_sol, serie_fac, (cli_dni, "DNI"), [serv_800]],
    )
    r3 = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_fac.id),
            "tipo_comprobante": "FACTURA",
            "cliente_id": str(cli_dni.id),
            "condicion_pago": "CONTADO",
            "items": [
                {"tipo_item": "SERVICIO", "servicio_id": str(serv_800.id), "cantidad": "1"}
            ],
            "pagos": [{"metodo_pago_id": str(mp_yape.id), "monto": "800.00"}],
        },
    )
    assert r3.status_code == 422
    db3.commit.assert_not_awaited()

    # 4) HIBRIDO_MANUAL_SOL: emite FACTURA con RUC quedando PENDIENTE_SOL y luego PATCH /vincular-sol
    cli_ruc = _make_cliente_doc("20601234567", "Inversiones Pacífico S.A.C.")
    cuenta_yape = _make_cuenta_yape_sede(saldo="0.00")
    db4, added4, _ = _override_deps(
        admin_sede1_ctx,
        [emp_sol, serie_fac, (cli_ruc, "RUC"), [serv_800], [mp_yape], cuenta_yape],
    )
    r4 = await client.post(
        "/api/v1/ventas",
        json={
            "serie_comprobante_id": str(serie_fac.id),
            "tipo_comprobante": "FACTURA",
            "cliente_id": str(cli_ruc.id),
            "condicion_pago": "CONTADO",
            "items": [
                {"tipo_item": "SERVICIO", "servicio_id": str(serv_800.id), "cantidad": "1"}
            ],
            "pagos": [{"metodo_pago_id": str(mp_yape.id), "monto": "800.00"}],
        },
    )
    assert r4.status_code == 201, r4.text
    assert r4.json()["canal_emision"] == "PORTAL_SOL_MANUAL"
    assert r4.json()["estado_sunat"] == "PENDIENTE_SOL"
    db4.commit.assert_awaited_once()

    venta_sol = next(o for o in added4 if isinstance(o, Venta))
    detalles_sol = [o for o in added4 if isinstance(o, DetalleVenta)]

    # PATCH /ventas/{id}/vincular-sol rechaza serie de Boleta ('EB01-12') en una FACTURA -> 422
    db_bad_sol, _, _ = _override_deps(admin_sede1_ctx, [venta_sol])
    r_bad_sol = await client.patch(
        f"/api/v1/ventas/{venta_sol.id}/vincular-sol",
        json={"comprobante_externo_sunat": "EB01-12"},
    )
    assert r_bad_sol.status_code == 422
    db_bad_sol.commit.assert_not_awaited()

    # PATCH /ventas/{id}/vincular-sol válido ('E001-145') -> EMITIDO_MANUAL_SOL
    db_vinc, _, audits_vinc = _override_deps(
        admin_sede1_ctx, [venta_sol, detalles_sol]
    )
    r_vinc = await client.patch(
        f"/api/v1/ventas/{venta_sol.id}/vincular-sol",
        json={"comprobante_externo_sunat": "e001-145"},
    )
    assert r_vinc.status_code == 200, r_vinc.text
    assert r_vinc.json()["comprobante_externo_sunat"] == "E001-145"
    assert r_vinc.json()["estado_sunat"] == "EMITIDO_MANUAL_SOL"
    assert len(audits_vinc) == 1
    db_vinc.commit.assert_awaited_once()


# =============================================================================
# 4. ANULACIÓN ATÓMICA EN TBF (STOCK, LIQUIDEZ, CXC, 409 DOBLE ANULACIÓN Y 403 RBAC)
# =============================================================================
async def test_anular_venta_reverts_stock_liquidity_cxc_and_enforces_409_and_403(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
    cajero_sede1_ctx: AuthContext,
) -> None:
    alm = _make_almacen()
    prod = _make_producto(precio="100.00")
    serv = _make_servicio(precio="50.00")
    inv = _make_inventario(alm, prod, stock="7.000", cpp="30.0000")
    caja = _make_caja_abierta(USER_CAJERO_ID, apertura="100.00")
    caja.total_ventas_efectivo = Decimal("50.00")
    caja.monto_esperado = Decimal("150.00")
    cuenta_yape = _make_cuenta_yape_sede(saldo="400.00")

    venta_id = uuid4()
    venta = Venta(
        id=venta_id,
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        caja_sesion_id=caja.id,
        usuario_id=USER_CAJERO_ID,
        serie_comprobante_id=SERIE_FAC_ID,
        tipo_comprobante="FACTURA",
        serie="F001",
        correlativo=5,
        numero_comprobante="F001-00000005",
        condicion_pago="CREDITO",
        moneda="PEN",
        tipo_cambio=Decimal("1.0000"),
        importe_bruto=Decimal("250.00"),
        descuento_total=Decimal("0.00"),
        subtotal_sin_igv=Decimal("211.86"),
        porcentaje_igv=Decimal("18.00"),
        igv_total=Decimal("38.14"),
        total=Decimal("250.00"),
        adelanto_pagado=Decimal("150.00"),
        pagos_detalle_json=[
            {
                "metodo_pago_id": str(METODO_EFECTIVO_ID),
                "metodo_codigo": "EFECTIVO",
                "es_efectivo": True,
                "monto": 50.0,
            },
            {
                "metodo_pago_id": str(METODO_YAPE_ID),
                "metodo_codigo": "YAPE",
                "es_efectivo": False,
                "monto": 100.0,
            },
        ],
        canal_emision="NUBEFACT_API",
        estado_venta="EMITIDA",
        estado_sunat="ACEPTADO",
        fecha=NOW,
        created_at=NOW,
        updated_at=NOW,
    )

    det_prod = DetalleVenta(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        venta_id=venta_id,
        tipo_item="PRODUCTO",
        producto_id=prod.id,
        almacen_id=alm.id,
        unidad_medida_sunat="NIU",
        codigo_item=prod.sku,
        descripcion=prod.nombre,
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        cantidad=Decimal("2.000"),
        valor_unitario_sin_igv=Decimal("84.7458"),
        precio_unitario_con_igv=Decimal("100.0000"),
        descuento_linea=Decimal("0.00"),
        subtotal_sin_igv=Decimal("169.49"),
        igv_linea=Decimal("30.51"),
        total_linea=Decimal("200.00"),
        costo_unitario_snapshot=Decimal("30.0000"),
        created_at=NOW,
    )
    det_serv = DetalleVenta(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        venta_id=venta_id,
        tipo_item="SERVICIO",
        servicio_id=serv.id,
        unidad_medida_sunat="ZZ",
        codigo_item=serv.codigo,
        descripcion=serv.nombre,
        codigo_afectacion_igv="10",
        tipo_igv_nubefact=1,
        cantidad=Decimal("1.000"),
        valor_unitario_sin_igv=Decimal("42.3729"),
        precio_unitario_con_igv=Decimal("50.0000"),
        descuento_linea=Decimal("0.00"),
        subtotal_sin_igv=Decimal("42.37"),
        igv_linea=Decimal("7.63"),
        total_linea=Decimal("50.00"),
        costo_unitario_snapshot=Decimal("10.0000"),
        created_at=NOW,
    )

    cxc = CuentaCobrarPagar(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        venta_id=venta_id,
        cliente_id=uuid4(),
        tipo="POR_COBRAR",
        tercero_nombre="Cliente Crédito S.A.C.",
        concepto="Crédito F001-00000005",
        moneda="PEN",
        monto_total=Decimal("250.00"),
        subtotal_sin_igv=Decimal("211.86"),
        igv_monto=Decimal("38.14"),
        monto_pagado=Decimal("150.00"),
        saldo_pendiente=Decimal("100.00"),
        estado="PARCIAL",
        fecha_emision=NOW.date(),
        fecha_vencimiento=NOW.date() + timedelta(days=15),
        created_at=NOW,
        updated_at=NOW,
    )

    mt_ingreso = MovimientoTesoreria(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        cuenta_id=cuenta_yape.id,
        metodo_pago_id=METODO_YAPE_ID,
        caja_sesion_id=caja.id,
        venta_id=venta_id,
        usuario_id=USER_CAJERO_ID,
        tipo="INGRESO",
        origen_modulo="VENTA",
        moneda="PEN",
        monto=Decimal("100.00"),
        saldo_anterior=Decimal("300.00"),
        saldo_posterior=Decimal("400.00"),
        concepto="Cobro venta F001-00000005",
        estado_conciliacion="POR_CONCILIAR",
        fecha=NOW,
        created_at=NOW,
    )

    # 1) Cajero no posee tbf.ANULAR_COMPROBANTE -> 403 Forbidden
    _override_deps(cajero_sede1_ctx, [])
    r_forb = await client.post(
        f"/api/v1/ventas/{venta_id}/anular",
        json={"motivo_anulacion": "Error de digitación en RUC"},
    )
    assert r_forb.status_code == 403

    # 2) Si la CxC ya tuvo un abono posterior al adelanto (monto_pagado=180 > adelanto=150) -> 409 Conflict
    cxc.monto_pagado = Decimal("180.00")
    cxc.saldo_pendiente = Decimal("70.00")
    db_cxc_block, _, _ = _override_deps(admin_sede1_ctx, [venta, cxc])
    r_cxc_block = await client.post(
        f"/api/v1/ventas/{venta_id}/anular",
        json={"motivo_anulacion": "Solicitud de anulación tardía"},
    )
    assert r_cxc_block.status_code == 409
    assert venta.estado_venta == "EMITIDA"
    db_cxc_block.commit.assert_not_awaited()

    # Restauramos monto_pagado al adelanto original y ejecutamos anulación atómica completa
    cxc.monto_pagado = Decimal("150.00")
    cxc.saldo_pendiente = Decimal("100.00")

    db_ok, added_ok, audits_ok = _override_deps(
        admin_sede1_ctx,
        [
            venta,
            cxc,
            [det_prod, det_serv],
            inv,
            [mt_ingreso],
            cuenta_yape,
            caja,
        ],
    )
    r_ok = await client.post(
        f"/api/v1/ventas/{venta_id}/anular",
        json={"motivo_anulacion": "Devolución total de mercadería"},
    )
    assert r_ok.status_code == 200, r_ok.text
    out = r_ok.json()
    assert out["estado_venta"] == "ANULADA"
    assert out["estado_sunat"] == "BAJA_COMUNICADA"
    assert cxc.estado == "ANULADO"

    # Stock restaurado: 7 + 2 = 9, 1 Kardex ANULACION_VENTA_ENTRADA (+2.000) y 0 Kardex para servicio ZZ
    assert inv.stock_actual == Decimal("9.000")
    km_rev = [o for o in added_ok if isinstance(o, KardexMovimiento)]
    assert len(km_rev) == 1
    assert km_rev[0].tipo_movimiento == "ANULACION_VENTA_ENTRADA"
    assert km_rev[0].cantidad == Decimal("2.000")
    assert km_rev[0].saldo_fisico == Decimal("9.000")

    # Tesorería: asiento EGRESO compensatorio INSERT-only (-100.00) -> saldo 300.00
    assert cuenta_yape.saldo_actual == Decimal("300.00")
    mt_rev = [o for o in added_ok if isinstance(o, MovimientoTesoreria)]
    assert len(mt_rev) == 1
    assert mt_rev[0].tipo == "EGRESO"
    assert mt_rev[0].origen_modulo == "VENTA"
    assert mt_rev[0].monto == Decimal("100.00")

    # Caja abierta: reversión de efectivo (-50.00) -> monto_esperado = 100.00
    assert caja.total_egresos_manuales == Decimal("50.00")
    assert caja.monto_esperado == Decimal("100.00")
    assert len(caja.movimientos_caja_json) == 1
    assert len(audits_ok) == 1
    db_ok.commit.assert_awaited_once()

    # 3) Intento de doble anulación sobre comprobante ya ANULADO -> 409 Conflict
    db_twice, _, _ = _override_deps(admin_sede1_ctx, [venta])
    r_twice = await client.post(
        f"/api/v1/ventas/{venta_id}/anular",
        json={"motivo_anulacion": "Segundo intento sobre venta anulada"},
    )
    assert r_twice.status_code == 409
    db_twice.commit.assert_not_awaited()


async def test_list_and_get_ventas_pagination_and_branch_isolation(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
    almacenero_sede1_ctx: AuthContext,
) -> None:
    serie_nv = _make_serie(SERIE_NV_ID, "NOTA_VENTA", "NV01", "NV", correlativo=1)
    cli = _make_cliente_doc("45678912", "Carlos Ruiz")
    venta = Venta(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        usuario_id=USER_CAJERO_ID,
        cliente_id=cli.id,
        serie_comprobante_id=serie_nv.id,
        metodo_pago_id=METODO_EFECTIVO_ID,
        tipo_comprobante="NOTA_VENTA",
        serie="NV01",
        correlativo=1,
        numero_comprobante="NV01-00000001",
        condicion_pago="CONTADO",
        moneda="PEN",
        tipo_cambio=Decimal("1.0000"),
        importe_bruto=Decimal("59.00"),
        descuento_total=Decimal("0.00"),
        subtotal_sin_igv=Decimal("50.00"),
        porcentaje_igv=Decimal("18.00"),
        igv_total=Decimal("9.00"),
        total=Decimal("59.00"),
        adelanto_pagado=Decimal("59.00"),
        pagos_detalle_json=[
            {"metodo_nombre": "Efectivo", "es_efectivo": True, "monto": 59.0}
        ],
        canal_emision="INTERNO_NV",
        estado_venta="EMITIDA",
        estado_sunat="NO_APLICA",
        fecha=NOW,
        created_at=NOW,
        updated_at=NOW,
    )

    # ALMACENERO no tiene tbf.VER ni ventas_pos.ACCESO -> 403
    _override_deps(almacenero_sede1_ctx, [])
    r_alm = await client.get("/api/v1/ventas")
    assert r_alm.status_code == 403

    # CAJERO intenta filtrar otra sucursal -> 403
    _override_deps(cajero_sede1_ctx, [])
    r_other = await client.get(f"/api/v1/ventas?sucursal_id={uuid4()}")
    assert r_other.status_code == 403

    # GET /ventas listado paginado por defecto a 25 registros
    _override_deps(
        cajero_sede1_ctx,
        [
            1,
            [
                (
                    venta,
                    "Sede Principal",
                    "Cajero",
                    "Turno",
                    cli.nombres_razon_social,
                    "DNI",
                    cli.numero_documento,
                    "Efectivo",
                    2,
                )
            ],
        ],
    )
    r_list = await client.get("/api/v1/ventas")
    assert r_list.status_code == 200
    list_body = r_list.json()
    assert list_body["limit"] == 25
    assert list_body["total"] == 1
    assert list_body["items"][0]["cantidad_items"] == 2
    assert list_body["items"][0]["cliente_nombre"] == "Carlos Ruiz"

    # GET /ventas/{id} detalle completo
    _override_deps(
        cajero_sede1_ctx,
        [
            (
                venta,
                "Sede Principal",
                "Cajero",
                "Turno",
                None,
                None,
                cli,
                "DNI",
                serie_nv,
                "Efectivo",
            ),
            [],
            None,
        ],
    )
    r_det = await client.get(f"/api/v1/ventas/{venta.id}")
    assert r_det.status_code == 200
    assert r_det.json()["numero_comprobante"] == "NV01-00000001"

