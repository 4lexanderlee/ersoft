from __future__ import annotations

import copy
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.pos_ventas.models import (
    CajaSesion,
    CuentaFinanciera,
    MovimientoTesoreria,
    Venta,
)
from tests._fakes import make_fake_db
from tests.conftest import (
    CUENTA_SEDE1_ID,
    EMPRESA_ID,
    ROL_CUSTOM_ID,
    SEDE_1_ID,
    USER_ADMIN_ID,
    USER_CAJERO_ID,
    make_sucursal,
)

NOW = datetime.now(timezone.utc)


def _override_deps(
    user: AuthContext, queue: list[Any]
) -> tuple[Any, list[Any], list[dict[str, Any]]]:
    db, added, audits = make_fake_db(queue)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return db, added, audits


def _make_caja_sesion(
    *,
    usuario_id: UUID = USER_CAJERO_ID,
    sucursal_id: UUID = SEDE_1_ID,
    terminal_id: str = "TERM-POS-01",
    estado: str = "ABIERTA",
    monto_apertura: str = "200.00",
    ventas_efectivo: str = "0.00",
    ingresos_man: str = "0.00",
    egresos_man: str = "0.00",
) -> CajaSesion:
    ap = Decimal(monto_apertura)
    ve = Decimal(ventas_efectivo)
    im = Decimal(ingresos_man)
    em = Decimal(egresos_man)
    esp = ap + ve + im - em
    return CajaSesion(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        usuario_id=usuario_id,
        codigo_turno="CJ-20261214-AABBCC",
        estado=estado,
        terminal_id=terminal_id,
        ip_apertura="127.0.0.1",
        navegador_so="pytest-agent",
        monto_apertura=ap,
        total_ventas_efectivo=ve,
        total_ingresos_manuales=im,
        total_egresos_manuales=em,
        monto_esperado=esp,
        movimientos_caja_json=[],
        fecha_apertura=NOW,
        created_at=NOW,
        updated_at=NOW,
    )


def _make_cuenta_boveda(saldo: str = "500.00", moneda: str = "PEN") -> CuentaFinanciera:
    return CuentaFinanciera(
        id=CUENTA_SEDE1_ID,
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_corporativa=False,
        codigo="CF-BOVEDA-01",
        nombre="Caja Bóveda Sede Principal",
        tipo_cuenta="EFECTIVO",
        moneda=moneda,
        saldo_inicial=Decimal(saldo),
        saldo_actual=Decimal(saldo),
        permite_sobregiro=False,
        activa=True,
        created_at=NOW,
        updated_at=NOW,
    )


# =============================================================================
# 1. APERTURA DE CAJA, LÍMITE DE CAJAS Y RN-01
# =============================================================================
async def test_abrir_caja_respects_rn01_and_blocks_user_already_open_and_branch_limit(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(
        sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal"
    )
    sede1.limite_cajas = 2

    # 1) Apertura exitosa: monto_esperado = monto_apertura, 0 ventas, 0 movimientos_tesoreria (RN-01)
    db, added, audits = _override_deps(cajero_sede1_ctx, [sede1, []])
    resp = await client.post(
        "/api/v1/caja/sesiones/abrir",
        headers={"User-Agent": "Mozilla/5.0 POS-Linux"},
        json={
            "terminal_id": "TERM-POS-01",
            "monto_apertura": "250.00",
            "observaciones": "Fondo fijo turno mañana",
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["estado"] == "ABIERTA"
    assert body["codigo_turno"].startswith("CJ-")
    assert Decimal(body["monto_apertura"]) == Decimal("250.00")
    assert Decimal(body["monto_esperado"]) == Decimal("250.00")
    assert body["navegador_so"] == "Mozilla/5.0 POS-Linux"
    assert not any(isinstance(o, (Venta, MovimientoTesoreria)) for o in added)
    assert len(audits) == 1
    db.commit.assert_awaited_once()

    # 2) El mismo usuario ya tiene una sesión ABIERTA -> 409 USER_ALREADY_OPEN
    own_open = _make_caja_sesion(usuario_id=USER_CAJERO_ID)
    db_dup, _, _ = _override_deps(cajero_sede1_ctx, [sede1, [own_open]])
    resp_dup = await client.post(
        "/api/v1/caja/sesiones/abrir",
        json={"terminal_id": "TERM-POS-02", "monto_apertura": "100.00"},
    )
    assert resp_dup.status_code == 409
    assert "USER_ALREADY_OPEN" in resp_dup.json()["detail"]
    db_dup.commit.assert_not_awaited()

    # 3) Dos sesiones de otros usuarios ya ocupan limite_cajas=2 -> 409 BRANCH_LIMIT_REACHED
    other_1 = _make_caja_sesion(usuario_id=USER_ADMIN_ID, terminal_id="TERM-A")
    other_2 = _make_caja_sesion(usuario_id=uuid4(), terminal_id="TERM-B")
    db_lim, _, _ = _override_deps(cajero_sede1_ctx, [sede1, [other_1, other_2]])
    resp_lim = await client.post(
        "/api/v1/caja/sesiones/abrir",
        json={"terminal_id": "TERM-POS-03", "monto_apertura": "100.00"},
    )
    assert resp_lim.status_code == 409
    assert "BRANCH_LIMIT_REACHED" in resp_lim.json()["detail"]
    db_lim.commit.assert_not_awaited()


async def test_get_caja_activa_returns_active_shift_and_branch_capacity(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(
        sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal"
    )
    sede1.limite_cajas = 3
    own_open = _make_caja_sesion(usuario_id=USER_CAJERO_ID, monto_apertura="180.00")
    admin_open = _make_caja_sesion(usuario_id=USER_ADMIN_ID, terminal_id="TERM-02")

    _override_deps(
        cajero_sede1_ctx,
        [
            sede1,
            [
                (own_open, "Cajero", "Turno"),
                (admin_open, "Admin", "Sede Uno"),
            ],
        ],
    )
    resp = await client.get("/api/v1/caja/sesiones/activa")
    assert resp.status_code == 200
    data = resp.json()
    assert data["limite_cajas"] == 3
    assert data["cajas_abiertas_count"] == 2
    assert data["sesion_activa"]["id"] == str(own_open.id)


# =============================================================================
# 2. MOVIMIENTOS MANUALES DE CAJA (INGRESO / EGRESO Y SALDO NO NEGATIVO)
# =============================================================================
async def test_movimientos_manuales_update_expected_cash_and_reject_negative_balance(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
) -> None:
    sesion = _make_caja_sesion(
        usuario_id=USER_CAJERO_ID,
        terminal_id="TERM-POS-01",
        monto_apertura="200.00",
    )

    # 1) INGRESO manual de S/ 50.00 -> monto_esperado = 250.00
    db_in, _, audits_in = _override_deps(cajero_sede1_ctx, [sesion])
    r_in = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/movimientos",
        json={
            "tipo": "INGRESO",
            "monto": "50.00",
            "motivo": "Sencillo adicional para cambio",
            "terminal_id": "TERM-POS-01",
        },
    )
    assert r_in.status_code == 200, r_in.text
    assert Decimal(r_in.json()["total_ingresos_manuales"]) == Decimal("50.00")
    assert Decimal(r_in.json()["monto_esperado"]) == Decimal("250.00")
    assert len(r_in.json()["movimientos_caja_json"]) == 1
    assert len(audits_in) == 1
    db_in.commit.assert_awaited_once()

    # 2) EGRESO manual de S/ 80.00 -> monto_esperado = 170.00
    db_out, _, _ = _override_deps(cajero_sede1_ctx, [sesion])
    r_out = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/movimientos",
        json={
            "tipo": "EGRESO",
            "monto": "80.00",
            "motivo": "Compra urgente de bolsas",
            "terminal_id": "TERM-POS-01",
        },
    )
    assert r_out.status_code == 200
    assert Decimal(r_out.json()["total_egresos_manuales"]) == Decimal("80.00")
    assert Decimal(r_out.json()["monto_esperado"]) == Decimal("170.00")
    assert len(r_out.json()["movimientos_caja_json"]) == 2
    db_out.commit.assert_awaited_once()

    # 3) EGRESO de S/ 300.00 supera esperado (S/ 170.00) -> 409 Conflict
    db_neg, _, _ = _override_deps(cajero_sede1_ctx, [sesion])
    r_neg = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/movimientos",
        json={
            "tipo": "EGRESO",
            "monto": "300.00",
            "motivo": "Retiro excesivo",
            "terminal_id": "TERM-POS-01",
        },
    )
    assert r_neg.status_code == 409
    assert sesion.monto_esperado == Decimal("170.00")
    db_neg.commit.assert_not_awaited()

    # 4) Terminal distinta -> 409 Conflict
    db_term, _, _ = _override_deps(cajero_sede1_ctx, [sesion])
    r_term = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/movimientos",
        json={
            "tipo": "INGRESO",
            "monto": "10.00",
            "motivo": "Intento desde otra PC",
            "terminal_id": "TERM-OTRA-99",
        },
    )
    assert r_term.status_code == 409
    db_term.commit.assert_not_awaited()


# =============================================================================
# 3. CIERRE DE CAJA, DIFERENCIA ARQUEO Y CONSOLIDACIÓN A TESORERÍA
# =============================================================================
async def test_cerrar_caja_arqueo_and_optional_consolidation_to_tesoreria(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
) -> None:
    # Cajero intenta cerrar consolidando a cuenta sin permiso CONSOLIDAR_CIERRE_A_CUENTA -> 403
    sesion_cajero = _make_caja_sesion(
        usuario_id=USER_CAJERO_ID,
        monto_apertura="200.00",
        ventas_efectivo="150.00",
    )
    db_forb, _, _ = _override_deps(cajero_sede1_ctx, [])
    r_forb = await client.post(
        f"/api/v1/caja/sesiones/{sesion_cajero.id}/cerrar",
        json={
            "monto_cierre_fisico": "345.00",
            "cuenta_destino_id": str(CUENTA_SEDE1_ID),
            "monto_depositar": "300.00",
        },
    )
    assert r_forb.status_code == 403
    db_forb.commit.assert_not_awaited()

    # Cajero cierra sin consolidar: esperado=350.00, físico=345.00 -> diferencia_arqueo = -5.00
    db_close, added_close, _ = _override_deps(cajero_sede1_ctx, [sesion_cajero])
    r_close = await client.post(
        f"/api/v1/caja/sesiones/{sesion_cajero.id}/cerrar",
        json={
            "monto_cierre_fisico": "345.00",
            "terminal_id": "TERM-POS-01",
            "observaciones": "Faltante de S/ 5.00 en monedas",
        },
    )
    assert r_close.status_code == 200, r_close.text
    assert r_close.json()["estado"] == "CERRADA"
    assert Decimal(r_close.json()["diferencia_arqueo"]) == Decimal("-5.00")
    assert not any(isinstance(o, MovimientoTesoreria) for o in added_close)
    db_close.commit.assert_awaited_once()

    # Administrador cierra su propio turno CON consolidación a Bóveda PEN
    sesion_admin = _make_caja_sesion(
        usuario_id=USER_ADMIN_ID,
        terminal_id="TERM-ADM-01",
        monto_apertura="100.00",
        ventas_efectivo="400.00",
    )
    boveda = _make_cuenta_boveda(saldo="1000.00", moneda="PEN")
    db_cons, added_cons, audits_cons = _override_deps(
        admin_sede1_ctx, [sesion_admin, boveda]
    )
    r_cons = await client.post(
        f"/api/v1/caja/sesiones/{sesion_admin.id}/cerrar",
        json={
            "monto_cierre_fisico": "502.50",
            "terminal_id": "TERM-ADM-01",
            "cuenta_destino_id": str(boveda.id),
            "monto_depositar": "400.00",
        },
    )
    assert r_cons.status_code == 200, r_cons.text
    assert Decimal(r_cons.json()["diferencia_arqueo"]) == Decimal("2.50")
    assert boveda.saldo_actual == Decimal("1400.00")

    mov_tes = next(o for o in added_cons if isinstance(o, MovimientoTesoreria))
    assert mov_tes.tipo == "INGRESO"
    assert mov_tes.origen_modulo == "CAJA"
    assert mov_tes.monto == Decimal("400.00")
    assert mov_tes.saldo_anterior == Decimal("1000.00")
    assert mov_tes.saldo_posterior == Decimal("1400.00")
    assert len(audits_cons) == 1
    db_cons.commit.assert_awaited_once()


# =============================================================================
# 4. DESBLOQUEO DE TERMINAL — EXCLUSIVO DE MASTER
# =============================================================================
async def test_desbloquear_terminal_is_strictly_exclusive_to_master(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
) -> None:
    sesion = _make_caja_sesion(
        usuario_id=USER_CAJERO_ID,
        terminal_id="TERM-TRABADA-01",
        estado="BLOQUEADA",
        monto_apertura="150.00",
    )

    # 1) ADMINISTRADOR estándar -> 403 Forbidden (no tiene caja.DESBLOQUEAR_TERMINAL)
    _override_deps(admin_sede1_ctx, [])
    r_adm = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/desbloquear",
        json={
            "accion": "CERRAR_FORZADO",
            "motivo": "Corte de energía en sede",
        },
    )
    assert r_adm.status_code == 403

    # 2) Rol personalizado con caja.DESBLOQUEAR_TERMINAL=True pero sin rol MASTER -> 403 Forbidden
    spoof_perms = copy.deepcopy(admin_sede1_ctx.permisos_json)
    spoof_perms["caja"]["DESBLOQUEAR_TERMINAL"] = True
    custom_non_master = AuthContext(
        usuario_id=uuid4(),
        auth_user_id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_master=False,
        rol_id=ROL_CUSTOM_ID,
        rol_codigo="SUPERVISOR_CAJA",
        rol_nombre="Supervisor Caja",
        alcance="SUCURSAL",
        permisos_json=spoof_perms,
        nombres="Supervisor",
        email="sup@ersoft.com",
    )
    db_spoof, _, _ = _override_deps(custom_non_master, [])
    r_spoof = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/desbloquear",
        json={
            "accion": "CERRAR_FORZADO",
            "motivo": "Intento de supervisor no-MASTER",
        },
    )
    assert r_spoof.status_code == 403
    db_spoof.commit.assert_not_awaited()

    # 3) MASTER ejecuta LIBERAR_TERMINAL -> reasigna terminal y pasa a ABIERTA
    db_rel, _, audits_rel = _override_deps(master_ctx, [sesion])
    r_rel = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/desbloquear",
        json={
            "accion": "LIBERAR_TERMINAL",
            "nuevo_terminal_id": "TERM-NUEVA-02",
            "motivo": "Falla de hardware en PC principal",
        },
    )
    assert r_rel.status_code == 200, r_rel.text
    assert r_rel.json()["terminal_id"] == "TERM-NUEVA-02"
    assert r_rel.json()["estado"] == "ABIERTA"
    assert len(audits_rel) == 1
    db_rel.commit.assert_awaited_once()

    # 4) MASTER ejecuta CERRAR_FORZADO -> estado CERRADA con auditoría antes/después
    db_force, _, audits_force = _override_deps(master_ctx, [sesion])
    r_force = await client.post(
        f"/api/v1/caja/sesiones/{sesion.id}/desbloquear",
        json={
            "accion": "CERRAR_FORZADO",
            "motivo": "Cierre administrativo de emergencia",
        },
    )
    assert r_force.status_code == 200
    assert r_force.json()["estado"] == "CERRADA"
    assert Decimal(r_force.json()["diferencia_arqueo"]) == Decimal("0.00")
    assert len(audits_force) == 1
    db_force.commit.assert_awaited_once()
