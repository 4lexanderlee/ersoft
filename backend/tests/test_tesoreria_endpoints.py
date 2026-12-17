from __future__ import annotations

import copy
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.iam_empresa.models import TipoDocumento
from app.modules.pos_ventas.models import (
    CajaSesion,
    CalendarioEvento,
    CuentaCobrarPagar,
    CuentaFinanciera,
    MovimientoTesoreria,
)
from app.modules.rendiciones_tesoreria.models import (
    BalanceInicial,
    MovimientoCuentaRendicion,
    Proveedor,
)
from tests._fakes import make_fake_db
from tests.conftest import (
    CUENTA_CORP_ID,
    CUENTA_SEDE1_ID,
    EMPRESA_ID,
    METODO_EFECTIVO_ID,
    METODO_YAPE_ID,
    ROL_CUSTOM_ID,
    SEDE_1_ID,
    USER_ADMIN_ID,
    USER_CAJERO_ID,
    USER_MASTER_ID,
    make_metodo_pago,
    make_sucursal,
)

NOW = datetime.now(timezone.utc)
TD_RUC_ID = UUID("00000000-0000-4000-8000-000000000103")
TD_RUS_ID = UUID("00000000-0000-4000-8000-000000000199")


def _override_deps(
    user: AuthContext, queue: list[Any]
) -> tuple[Any, list[Any], list[dict[str, Any]]]:
    db, added, audits = make_fake_db(queue)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return db, added, audits


def _make_td(td_id: UUID, codigo: str, nombre: str) -> TipoDocumento:
    return TipoDocumento(
        id=td_id,
        codigo=codigo,
        codigo_sunat="6" if codigo == "RUC" else "9",
        nombre=nombre,
        longitud_exacta=11 if codigo == "RUC" else None,
        longitud_min=1,
        longitud_max=20,
        solo_numerico=codigo == "RUC",
        activo=True,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_cuenta(
    *,
    cuenta_id: UUID,
    nombre: str,
    moneda: str = "PEN",
    saldo: str = "1000.00",
    es_corporativa: bool = False,
    sucursal_id: UUID | None = SEDE_1_ID,
    permite_sobregiro: bool = False,
    activa: bool = True,
) -> CuentaFinanciera:
    return CuentaFinanciera(
        id=cuenta_id,
        empresa_id=EMPRESA_ID,
        sucursal_id=None if es_corporativa else sucursal_id,
        es_corporativa=es_corporativa,
        codigo=f"CF-{str(cuenta_id)[-4:]}",
        nombre=nombre,
        tipo_cuenta="BANCO",
        entidad="BCP",
        moneda=moneda,
        saldo_inicial=Decimal(saldo),
        saldo_actual=Decimal(saldo),
        permite_sobregiro=permite_sobregiro,
        activa=activa,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_caja(
    *,
    usuario_id: UUID = USER_ADMIN_ID,
    sucursal_id: UUID = SEDE_1_ID,
    terminal_id: str = "TERM-CAJA-01",
    estado: str = "ABIERTA",
    monto_esperado: str = "500.00",
) -> CajaSesion:
    return CajaSesion(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        usuario_id=usuario_id,
        codigo_turno="CJ-20261217-001",
        estado=estado,
        terminal_id=terminal_id,
        monto_apertura=Decimal(monto_esperado),
        total_ventas_efectivo=Decimal("0.00"),
        total_ingresos_manuales=Decimal("0.00"),
        total_egresos_manuales=Decimal("0.00"),
        monto_esperado=Decimal(monto_esperado),
        movimientos_caja_json=[],
        fecha_apertura=NOW,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_ccp(
    *,
    tipo: str = "POR_COBRAR",
    moneda: str = "PEN",
    monto_total: str = "200.00",
    monto_pagado: str = "0.00",
    estado: str = "PENDIENTE",
    tiene_igv: bool = True,
) -> CuentaCobrarPagar:
    tot = Decimal(monto_total)
    pag = Decimal(monto_pagado)
    sal = tot - pag
    sub = (tot / Decimal("1.18")).quantize(Decimal("0.01")) if tiene_igv else tot
    igv = (tot - sub) if tiene_igv else Decimal("0.00")
    return CuentaCobrarPagar(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        usuario_id=USER_ADMIN_ID,
        tipo=tipo,
        tercero_nombre="Cliente Demo S.A.C." if tipo == "POR_COBRAR" else "Proveedor Demo S.A.C.",
        tercero_documento="20111222333",
        comprobante_referencia="F001-000123",
        concepto="Factura comercial",
        tiene_credito_fiscal_igv=tiene_igv,
        moneda=moneda,
        monto_total=tot,
        subtotal_sin_igv=sub,
        igv_monto=igv,
        monto_pagado=pag,
        saldo_pendiente=sal,
        cuotas_json=[],
        estado=estado,
        fecha_emision=date.today(),
        fecha_vencimiento=date.today() + timedelta(days=15),
        created_at=NOW,
        updated_at=NOW,
    )


# =============================================================================
# 1. PROVEEDORES (RN-04 SIN RUS Y UNICIDAD 409)
# =============================================================================
async def test_proveedores_rn04_rejects_rus_creates_valid_and_blocks_duplicate(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
) -> None:
    # Rechazo RUS en Pydantic (422)
    _override_deps(admin_sede1_ctx, [])
    resp_rus = await client.post(
        "/api/v1/proveedores",
        json={
            "tipo_documento_id": str(TD_RUS_ID),
            "tipo_documento_codigo": "RUS",
            "numero_documento": "10456789012",
            "razon_social": "Proveedor RUS Prohibido",
        },
    )
    assert resp_rus.status_code == 422

    # Creación exitosa con RUC válido (201) + auditoría
    td_ruc = _make_td(TD_RUC_ID, "RUC", "RUC")
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="S01", nombre="Sede Principal")
    db, added, audits = _override_deps(admin_sede1_ctx, [td_ruc, sede1, None])
    resp_ok = await client.post(
        "/api/v1/proveedores",
        json={
            "tipo_documento_id": str(TD_RUC_ID),
            "numero_documento": "20555666777",
            "razon_social": "Distribuidora Lima S.A.C.",
            "email": "ventas@dislima.pe",
        },
    )
    assert resp_ok.status_code == 201, resp_ok.text
    body = resp_ok.json()
    assert body["numero_documento"] == "20555666777"
    assert body["tipo_documento_codigo"] == "RUC"
    assert any(isinstance(o, Proveedor) for o in added)
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # Conflicto de unicidad (409)
    _override_deps(admin_sede1_ctx, [td_ruc, sede1, uuid4()])
    resp_dup = await client.post(
        "/api/v1/proveedores",
        json={
            "tipo_documento_id": str(TD_RUC_ID),
            "numero_documento": "20555666777",
            "razon_social": "Distribuidora Duplicada",
        },
    )
    assert resp_dup.status_code == 409


# =============================================================================
# 2. BALANCE INICIAL SOLO MASTER (403 A NO-MASTER) Y TOTALES POR MONEDA (RN-01)
# =============================================================================
async def test_balance_inicial_strictly_master_only_and_separates_currencies(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
) -> None:
    payload = {
        "sucursal_id": str(SEDE_1_ID),
        "tipo": "CAPITAL_CAJA",
        "concepto": "Fondo inicial de apertura tienda",
        "moneda": "PEN",
        "monto": "3500.00",
    }

    # 1) ADMINISTRADOR recibe 403
    _override_deps(admin_sede1_ctx, [])
    resp_admin = await client.post("/api/v1/tesoreria/balance-inicial", json=payload)
    assert resp_admin.status_code == 403

    # 2) Incluso un rol custom con tesoreria.EDITAR_BALANCE_INICIAL=True recibe 403 por no ser MASTER
    perms = copy.deepcopy(admin_sede1_ctx.permisos_json)
    perms["tesoreria"]["EDITAR_BALANCE_INICIAL"] = True
    custom_non_master = admin_sede1_ctx.model_copy(
        update={
            "rol_id": ROL_CUSTOM_ID,
            "rol_codigo": "CONTADOR_CUSTOM",
            "es_master": False,
            "permisos_json": perms,
        }
    )
    _override_deps(custom_non_master, [])
    resp_custom = await client.post("/api/v1/tesoreria/balance-inicial", json=payload)
    assert resp_custom.status_code == 403

    # 3) MASTER crea balance inicial exitosamente (RN-01: sin ventas ni movimientos_tesoreria)
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="S01", nombre="Sede Principal")
    db, added, audits = _override_deps(master_ctx, [sede1])
    resp_master = await client.post("/api/v1/tesoreria/balance-inicial", json=payload)
    assert resp_master.status_code == 201, resp_master.text
    assert resp_master.json()["moneda"] == "PEN"
    assert Decimal(resp_master.json()["monto"]) == Decimal("3500.00")
    assert any(isinstance(o, BalanceInicial) for o in added)
    assert not any(isinstance(o, MovimientoTesoreria) for o in added)
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # 4) GET lista y devuelve totales agrupados por PEN y USD sin mezclar
    bal_pen = BalanceInicial(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        usuario_id=USER_MASTER_ID,
        tipo="CAPITAL_CAJA",
        concepto="Caja inicial PEN",
        moneda="PEN",
        monto=Decimal("3500.00"),
        fecha=date.today(),
        created_at=NOW,
        updated_at=NOW,
    )
    bal_usd = BalanceInicial(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        usuario_id=USER_MASTER_ID,
        tipo="CAPITAL_BANCO",
        concepto="Cuenta USD inicial",
        moneda="USD",
        monto=Decimal("1200.00"),
        fecha=date.today(),
        created_at=NOW,
        updated_at=NOW,
    )
    _override_deps(
        master_ctx,
        [
            2,
            [("PEN", Decimal("3500.00")), ("USD", Decimal("1200.00"))],
            [
                (bal_pen, "Sede Principal", "Alexander", "Lee"),
                (bal_usd, "Sede Principal", "Alexander", "Lee"),
            ],
        ],
    )
    resp_list = await client.get("/api/v1/tesoreria/balance-inicial")
    assert resp_list.status_code == 200, resp_list.text
    data = resp_list.json()
    assert data["total"] == 2
    assert Decimal(data["totales_por_moneda"]["PEN"]) == Decimal("3500.00")
    assert Decimal(data["totales_por_moneda"]["USD"]) == Decimal("1200.00")


# =============================================================================
# 3. CUENTAS FINANCIERAS (PERMISOS, APERTURA, DELETE 409) Y LIQUIDEZ PEN/USD
# =============================================================================
async def test_cuentas_financieras_apertura_delete_409_and_liquidez(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
    master_ctx: AuthContext,
) -> None:
    # Admin no puede crear cuenta corporativa (403)
    _override_deps(admin_sede1_ctx, [])
    resp_corp_403 = await client.post(
        "/api/v1/tesoreria/cuentas",
        json={
            "es_corporativa": True,
            "nombre": "BCP Corporativo PEN",
            "tipo_cuenta": "BANCO",
            "moneda": "PEN",
            "saldo_inicial": "1000.00",
        },
    )
    assert resp_corp_403.status_code == 403

    # Admin crea cuenta de sede con saldo_inicial > 0 -> crea asiento APERTURA
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="S01", nombre="Sede Principal")
    db, added, audits = _override_deps(admin_sede1_ctx, [sede1, None])
    resp_create = await client.post(
        "/api/v1/tesoreria/cuentas",
        json={
            "es_corporativa": False,
            "sucursal_id": str(SEDE_1_ID),
            "nombre": "Yape Sede 1",
            "tipo_cuenta": "BILLETERA_DIGITAL",
            "moneda": "PEN",
            "saldo_inicial": "750.00",
        },
    )
    assert resp_create.status_code == 201, resp_create.text
    assert Decimal(resp_create.json()["saldo_actual"]) == Decimal("750.00")
    apertura_movs = [
        o for o in added if isinstance(o, MovimientoTesoreria) and o.tipo == "APERTURA"
    ]
    assert len(apertura_movs) == 1
    assert apertura_movs[0].origen_modulo == "APERTURA"
    assert apertura_movs[0].saldo_anterior == Decimal("0.00")
    assert apertura_movs[0].saldo_posterior == Decimal("750.00")
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # DELETE bloqueado con 409 si tiene movimientos
    cta = _make_cuenta(cuenta_id=CUENTA_SEDE1_ID, nombre="Yape Sede 1")
    _override_deps(admin_sede1_ctx, [cta, 3])
    resp_del = await client.delete(f"/api/v1/tesoreria/cuentas/{CUENTA_SEDE1_ID}")
    assert resp_del.status_code == 409

    # GET /tesoreria/liquidez separado por PEN y USD
    _override_deps(
        master_ctx,
        [
            [("PEN", Decimal("2000.00")), ("USD", Decimal("500.00"))],
            Decimal("300.00"),
            [
                ("POR_COBRAR", "PEN", Decimal("400.00")),
                ("POR_PAGAR", "PEN", Decimal("150.00")),
                ("POR_COBRAR", "USD", Decimal("100.00")),
                ("POR_PAGAR", "USD", Decimal("50.00")),
            ],
        ],
    )
    resp_liq = await client.get("/api/v1/tesoreria/liquidez")
    assert resp_liq.status_code == 200, resp_liq.text
    liq = resp_liq.json()
    assert Decimal(liq["pen"]["saldo_real"]) == Decimal("2300.00")
    assert Decimal(liq["pen"]["liquidez_proyectada"]) == Decimal("2550.00")
    assert Decimal(liq["usd"]["saldo_real"]) == Decimal("500.00")
    assert Decimal(liq["usd"]["liquidez_proyectada"]) == Decimal("550.00")


# =============================================================================
# 4. TRANSFERENCIA INTERNA (DOBLE ASIENTO), MONEDA DISTINTA 422, SALDO 409
# =============================================================================
async def test_transferencia_interna_enlazada_y_rechazos_422_409(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    cta_a = _make_cuenta(
        cuenta_id=CUENTA_SEDE1_ID,
        nombre="BCP Sede 1 PEN",
        moneda="PEN",
        saldo="1000.00",
    )
    cta_b = _make_cuenta(
        cuenta_id=CUENTA_CORP_ID,
        nombre="BBVA Corporativo PEN",
        moneda="PEN",
        saldo="200.00",
        es_corporativa=True,
    )

    # 1) Transferencia válida: 2 asientos vinculados vía transferencia_ref_id + auditoría
    db, added, audits = _override_deps(master_ctx, [[cta_b, cta_a]])
    resp_ok = await client.post(
        "/api/v1/tesoreria/transferencias",
        json={
            "cuenta_origen_id": str(CUENTA_SEDE1_ID),
            "cuenta_destino_id": str(CUENTA_CORP_ID),
            "monto": "400.00",
            "concepto": "Remesa diaria a cuenta corporativa",
        },
    )
    assert resp_ok.status_code == 201, resp_ok.text
    data = resp_ok.json()
    assert Decimal(data["cuenta_origen_saldo_actual"]) == Decimal("600.00")
    assert Decimal(data["cuenta_destino_saldo_actual"]) == Decimal("600.00")
    assert data["movimiento_salida"]["tipo"] == "TRANSFERENCIA_SALIDA"
    assert data["movimiento_entrada"]["tipo"] == "TRANSFERENCIA_ENTRADA"
    assert data["movimiento_salida"]["origen_modulo"] == "TRANSFERENCIA"
    assert data["movimiento_entrada"]["origen_modulo"] == "TRANSFERENCIA"
    assert data["movimiento_entrada"]["transferencia_ref_id"] == data["movimiento_salida"]["id"]
    movs_added = [o for o in added if isinstance(o, MovimientoTesoreria)]
    assert len(movs_added) == 2
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # 2) Rechazo por moneda distinta (422)
    cta_usd = _make_cuenta(
        cuenta_id=CUENTA_CORP_ID,
        nombre="BBVA Corporativo USD",
        moneda="USD",
        saldo="200.00",
        es_corporativa=True,
    )
    _override_deps(master_ctx, [[cta_usd, cta_a]])
    resp_422 = await client.post(
        "/api/v1/tesoreria/transferencias",
        json={
            "cuenta_origen_id": str(CUENTA_SEDE1_ID),
            "cuenta_destino_id": str(CUENTA_CORP_ID),
            "monto": "100.00",
            "concepto": "Intento multimoneda inválido",
        },
    )
    assert resp_422.status_code == 422

    # 3) Rechazo por saldo insuficiente sin sobregiro (409)
    cta_pobre = _make_cuenta(
        cuenta_id=CUENTA_SEDE1_ID,
        nombre="BCP Sede 1 PEN",
        moneda="PEN",
        saldo="50.00",
        permite_sobregiro=False,
    )
    _override_deps(master_ctx, [[cta_b, cta_pobre]])
    resp_409 = await client.post(
        "/api/v1/tesoreria/transferencias",
        json={
            "cuenta_origen_id": str(CUENTA_SEDE1_ID),
            "cuenta_destino_id": str(CUENTA_CORP_ID),
            "monto": "500.00",
            "concepto": "Intento sin fondos",
        },
    )
    assert resp_409.status_code == 409


# =============================================================================
# 5. CONCILIACIÓN PATCH Y AUSENCIA DE PUT/DELETE EN MOVIMIENTOS (RN-08)
# =============================================================================
async def test_conciliar_movimiento_and_insert_only_no_put_delete(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
) -> None:
    mov = MovimientoTesoreria(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        cuenta_id=CUENTA_SEDE1_ID,
        usuario_id=USER_ADMIN_ID,
        tipo="INGRESO",
        origen_modulo="VENTA",
        moneda="PEN",
        monto=Decimal("150.00"),
        saldo_anterior=Decimal("100.00"),
        saldo_posterior=Decimal("250.00"),
        concepto="Cobro Yape venta",
        estado_conciliacion="POR_CONCILIAR",
        fecha=NOW,
        created_at=NOW,
    )

    # Conciliar -> CONCILIADO
    db, _, audits = _override_deps(admin_sede1_ctx, [mov])
    resp = await client.patch(
        f"/api/v1/tesoreria/movimientos/{mov.id}/conciliar",
        json={"estado_conciliacion": "CONCILIADO"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["estado_conciliacion"] == "CONCILIADO"
    assert body["conciliado_por_id"] == str(USER_ADMIN_ID)
    assert body["fecha_conciliacion"] is not None
    assert Decimal(body["monto"]) == Decimal("150.00")
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # Revertir -> POR_CONCILIAR
    db2, _, audits2 = _override_deps(admin_sede1_ctx, [mov])
    resp_rev = await client.patch(
        f"/api/v1/tesoreria/movimientos/{mov.id}/conciliar",
        json={"estado_conciliacion": "POR_CONCILIAR"},
    )
    assert resp_rev.status_code == 200
    assert resp_rev.json()["estado_conciliacion"] == "POR_CONCILIAR"
    assert resp_rev.json()["conciliado_por_id"] is None
    assert resp_rev.json()["fecha_conciliacion"] is None
    assert len(audits2) == 1
    db2.commit.assert_awaited_once()

    # RN-08: NO existen endpoints PUT ni DELETE sobre /api/v1/tesoreria/movimientos
    resp_put = await client.put(f"/api/v1/tesoreria/movimientos/{mov.id}", json={})
    resp_del = await client.delete(f"/api/v1/tesoreria/movimientos/{mov.id}")
    assert resp_put.status_code in (404, 405)
    assert resp_del.status_code in (404, 405)


# =============================================================================
# 6. ALTA CxP CON CALENDARIO + ABONOS EFECTIVO (RN-07) VS BANCO + MONTO EXCEDIDO
# =============================================================================
async def test_cxp_calendar_reminder_and_abonos_cash_vs_bank_and_overpay(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="S01", nombre="Sede Principal")
    vence = date.today() + timedelta(days=30)

    # 1) POST CxP con crédito fiscal IGV -> desglose RN-02 + evento RECORDATORIO_CXP en calendario
    db, added, audits = _override_deps(admin_sede1_ctx, [sede1])
    resp_cxp = await client.post(
        "/api/v1/tesoreria/cuentas-cobrar-pagar",
        json={
            "tercero_nombre": "Proveedor Insumos S.A.C.",
            "tercero_documento": "20444555666",
            "comprobante_referencia": "F001-9988",
            "concepto": "Compra de mercadería lote diciembre",
            "tiene_credito_fiscal_igv": True,
            "moneda": "PEN",
            "monto_total": "118.00",
            "fecha_vencimiento": vence.isoformat(),
        },
    )
    assert resp_cxp.status_code == 201, resp_cxp.text
    cxp_data = resp_cxp.json()
    assert Decimal(cxp_data["subtotal_sin_igv"]) == Decimal("100.00")
    assert Decimal(cxp_data["igv_monto"]) == Decimal("18.00")
    assert Decimal(cxp_data["saldo_pendiente"]) == Decimal("118.00")
    cal_events = [o for o in added if isinstance(o, CalendarioEvento)]
    assert len(cal_events) == 1
    assert cal_events[0].tipo == "RECORDATORIO_CXP"
    assert cal_events[0].es_automatico is True
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # 2) Abono CxC en EFECTIVO (RN-07): actualiza solo caja_sesion, 0 en movimientos_tesoreria
    cxc = _make_ccp(tipo="POR_COBRAR", monto_total="200.00", monto_pagado="0.00")
    metodo_ef = make_metodo_pago(
        metodo_id=METODO_EFECTIVO_ID,
        codigo="EFECTIVO",
        nombre="Efectivo",
        es_efectivo=True,
        tipo="cash",
        modo_enrutamiento="CAJA_TURNO_ACTIVA",
    )
    caja = _make_caja(usuario_id=USER_ADMIN_ID, terminal_id="TERM-CAJA-01", monto_esperado="300.00")
    db_ef, added_ef, audits_ef = _override_deps(admin_sede1_ctx, [cxc, metodo_ef, caja])
    resp_abono_ef = await client.post(
        f"/api/v1/tesoreria/cuentas-cobrar-pagar/{cxc.id}/abonos",
        headers={"X-Terminal-Id": "TERM-CAJA-01"},
        json={
            "metodo_pago_id": str(METODO_EFECTIVO_ID),
            "monto": "80.00",
            "concepto": "Abono cuota 1 en efectivo",
        },
    )
    assert resp_abono_ef.status_code == 201, resp_abono_ef.text
    ef_body = resp_abono_ef.json()
    assert ef_body["movimiento_tesoreria_id"] is None
    assert ef_body["caja_sesion_id"] == str(caja.id)
    assert Decimal(ef_body["cuenta"]["saldo_pendiente"]) == Decimal("120.00")
    assert ef_body["cuenta"]["estado"] == "PARCIAL"
    assert caja.monto_esperado == Decimal("380.00")
    assert caja.total_ingresos_manuales == Decimal("80.00")
    assert not any(isinstance(o, MovimientoTesoreria) for o in added_ef)
    assert any(
        isinstance(o, MovimientoCuentaRendicion) and o.tipo_registro == "ABONO_CXC"
        for o in added_ef
    )
    assert len(audits_ef) == 1
    db_ef.commit.assert_awaited_once()

    # 3) Pago CxP por BANCO/YAPE: actualiza cuenta_financiera y escribe EGRESO CXP en movimientos_tesoreria
    cxp_pay = _make_ccp(tipo="POR_PAGAR", monto_total="150.00", monto_pagado="0.00")
    metodo_yape = make_metodo_pago(
        metodo_id=METODO_YAPE_ID,
        codigo="YAPE",
        nombre="Yape",
        es_efectivo=False,
        tipo="digital",
        modo_enrutamiento="CUENTA_CORPORATIVA",
        cuenta_corporativa_id=CUENTA_SEDE1_ID,
    )
    cta_pen = _make_cuenta(cuenta_id=CUENTA_SEDE1_ID, nombre="BCP Sede 1", saldo="600.00")
    db_bk, added_bk, audits_bk = _override_deps(
        admin_sede1_ctx, [cxp_pay, metodo_yape, cta_pen]
    )
    resp_pago_bk = await client.post(
        f"/api/v1/tesoreria/cuentas-cobrar-pagar/{cxp_pay.id}/abonos",
        json={
            "metodo_pago_id": str(METODO_YAPE_ID),
            "monto": "150.00",
            "referencia_documento": "OP-998877",
        },
    )
    assert resp_pago_bk.status_code == 201, resp_pago_bk.text
    bk_body = resp_pago_bk.json()
    assert bk_body["movimiento_tesoreria_id"] is not None
    assert bk_body["caja_sesion_id"] is None
    assert bk_body["cuenta"]["estado"] == "PAGADO"
    assert Decimal(bk_body["cuenta"]["saldo_pendiente"]) == Decimal("0.00")
    assert cta_pen.saldo_actual == Decimal("450.00")
    tes_movs = [o for o in added_bk if isinstance(o, MovimientoTesoreria)]
    assert len(tes_movs) == 1
    assert tes_movs[0].tipo == "EGRESO"
    assert tes_movs[0].origen_modulo == "CXP"
    assert len(audits_bk) == 1
    db_bk.commit.assert_awaited_once()

    # 4) Rechazo por monto excedido (> saldo_pendiente) -> 409
    cxc_rem = _make_ccp(tipo="POR_COBRAR", monto_total="100.00", monto_pagado="40.00")
    _override_deps(admin_sede1_ctx, [cxc_rem])
    resp_over = await client.post(
        f"/api/v1/tesoreria/cuentas-cobrar-pagar/{cxc_rem.id}/abonos",
        json={
            "metodo_pago_id": str(METODO_YAPE_ID),
            "monto": "70.00",
        },
    )
    assert resp_over.status_code == 409


# =============================================================================
# 7. RENDICIÓN DE GASTO: CREAR -> APROBAR (BANCO / CAJA) Y RECHAZAR + RBAC 403
# =============================================================================
async def test_rendiciones_create_approve_reject_and_rbac_403(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
    cajero_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(sucursal_id=SEDE_1_ID, codigo="S01", nombre="Sede Principal")

    # 1) Operador con CREAR_RENDICION=True (y APROBAR_RENDICION=False) crea rendición en PENDIENTE_APROBACION
    rend_perms = copy.deepcopy(cajero_sede1_ctx.permisos_json)
    rend_perms["tesoreria"]["CREAR_RENDICION"] = True
    rend_perms["tesoreria"]["APROBAR_RENDICION"] = False
    operador_rend_ctx = cajero_sede1_ctx.model_copy(
        update={"permisos_json": rend_perms}
    )
    db_c, added_c, audits_c = _override_deps(operador_rend_ctx, [sede1])
    resp_create = await client.post(
        "/api/v1/tesoreria/rendiciones",
        json={
            "categoria_gasto": "FLETE_TRANSPORTE",
            "concepto": "Movilidad reparto zona sur",
            "comprobante_referencia": "B001-4455",
            "moneda": "PEN",
            "tiene_credito_fiscal_igv": True,
            "monto": "118.00",
        },
    )
    assert resp_create.status_code == 201, resp_create.text
    created = resp_create.json()
    assert created["estado"] == "PENDIENTE_APROBACION"
    assert Decimal(created["subtotal_sin_igv"]) == Decimal("100.00")
    assert Decimal(created["monto_igv"]) == Decimal("18.00")
    assert any(isinstance(o, MovimientoCuentaRendicion) for o in added_c)
    assert len(audits_c) == 1
    db_c.commit.assert_awaited_once()

    # 2) Operador SIN APROBAR_RENDICION recibe 403 al intentar aprobar o rechazar
    rend_id = uuid4()
    _override_deps(operador_rend_ctx, [])
    resp_403_ap = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_id}/aprobar",
        json={"cuenta_financiera_id": str(CUENTA_SEDE1_ID)},
    )
    assert resp_403_ap.status_code == 403

    resp_403_rej = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_id}/rechazar",
        json={"motivo_rechazo": "Comprobante ilegible"},
    )
    assert resp_403_rej.status_code == 403

    # 3) Admin aprueba con desembolso desde cuenta financiera -> EGRESO RENDICION en tesorería
    rend_bank = MovimientoCuentaRendicion(
        id=rend_id,
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        tipo_registro="RENDICION_GASTO",
        usuario_responsable_id=USER_CAJERO_ID,
        categoria_gasto="FLETE_TRANSPORTE",
        concepto="Movilidad reparto zona sur",
        moneda="PEN",
        tiene_credito_fiscal_igv=True,
        subtotal_sin_igv=Decimal("100.00"),
        monto_igv=Decimal("18.00"),
        monto=Decimal("118.00"),
        estado="PENDIENTE_APROBACION",
        fecha_operacion=NOW,
        created_at=NOW,
        updated_at=NOW,
    )
    cta = _make_cuenta(cuenta_id=CUENTA_SEDE1_ID, nombre="BCP Sede 1", saldo="500.00")
    db_ap, added_ap, audits_ap = _override_deps(admin_sede1_ctx, [rend_bank, cta])
    resp_ap = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_bank.id}/aprobar",
        json={"cuenta_financiera_id": str(CUENTA_SEDE1_ID)},
    )
    assert resp_ap.status_code == 200, resp_ap.text
    ap_data = resp_ap.json()
    assert ap_data["estado"] == "APROBADO"
    assert ap_data["usuario_aprobador_id"] == str(USER_ADMIN_ID)
    assert ap_data["movimiento_tesoreria_id"] is not None
    assert cta.saldo_actual == Decimal("382.00")
    tes_movs = [o for o in added_ap if isinstance(o, MovimientoTesoreria)]
    assert len(tes_movs) == 1
    assert tes_movs[0].tipo == "EGRESO"
    assert tes_movs[0].origen_modulo == "RENDICION"
    assert len(audits_ap) == 1
    db_ap.commit.assert_awaited_once()

    # 4) Admin aprueba con desembolso desde caja abierta -> solo caja_sesion, 0 en tesorería (RN-07)
    rend_cash = MovimientoCuentaRendicion(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        tipo_registro="RENDICION_GASTO",
        usuario_responsable_id=USER_CAJERO_ID,
        categoria_gasto="INSUMOS_TIENDA",
        concepto="Útiles de limpieza tienda",
        moneda="PEN",
        tiene_credito_fiscal_igv=False,
        subtotal_sin_igv=Decimal("45.00"),
        monto_igv=Decimal("0.00"),
        monto=Decimal("45.00"),
        estado="PENDIENTE_APROBACION",
        fecha_operacion=NOW,
        created_at=NOW,
        updated_at=NOW,
    )
    caja = _make_caja(usuario_id=USER_ADMIN_ID, terminal_id="TERM-01", monto_esperado="200.00")
    db_ca, added_ca, audits_ca = _override_deps(admin_sede1_ctx, [rend_cash, caja])
    resp_ap_cash = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_cash.id}/aprobar",
        json={"caja_sesion_id": str(caja.id), "terminal_id": "TERM-01"},
    )
    assert resp_ap_cash.status_code == 200, resp_ap_cash.text
    assert resp_ap_cash.json()["estado"] == "APROBADO"
    assert resp_ap_cash.json()["caja_sesion_id"] == str(caja.id)
    assert resp_ap_cash.json()["movimiento_tesoreria_id"] is None
    assert caja.monto_esperado == Decimal("155.00")
    assert not any(isinstance(o, MovimientoTesoreria) for o in added_ca)
    assert len(audits_ca) == 1
    db_ca.commit.assert_awaited_once()

    # 5) Admin rechaza rendición: motivo < 5 chars -> 422; motivo válido -> RECHAZADO + audit
    rend_rej = MovimientoCuentaRendicion(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        tipo_registro="RENDICION_GASTO",
        usuario_responsable_id=USER_CAJERO_ID,
        categoria_gasto="OTROS",
        concepto="Gasto sin sustento",
        moneda="PEN",
        tiene_credito_fiscal_igv=False,
        subtotal_sin_igv=Decimal("90.00"),
        monto_igv=Decimal("0.00"),
        monto=Decimal("90.00"),
        estado="PENDIENTE_APROBACION",
        fecha_operacion=NOW,
        created_at=NOW,
        updated_at=NOW,
    )
    _override_deps(admin_sede1_ctx, [])
    resp_short = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_rej.id}/rechazar",
        json={"motivo_rechazo": "no"},
    )
    assert resp_short.status_code == 422

    db_rej, _, audits_rej = _override_deps(admin_sede1_ctx, [rend_rej])
    resp_rej = await client.post(
        f"/api/v1/tesoreria/rendiciones/{rend_rej.id}/rechazar",
        json={"motivo_rechazo": "Falta adjuntar boleta o factura tributaria"},
    )
    assert resp_rej.status_code == 200, resp_rej.text
    rej_data = resp_rej.json()
    assert rej_data["estado"] == "RECHAZADO"
    assert rej_data["motivo_rechazo"] == "Falta adjuntar boleta o factura tributaria"
    assert len(audits_rej) == 1
    db_rej.commit.assert_awaited_once()
