from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.iam_empresa.schemas import MetodoPagoCreateRequest
from app.modules.iam_empresa.service import get_supabase_auth_adapter
from tests.conftest import (
    CUENTA_CORP_ID,
    CUENTA_SEDE1_ID,
    FakeAuthAdapter,
    METODO_EFECTIVO_ID,
    METODO_YAPE_ID,
    ROL_CAJERO_ID,
    ROL_MASTER_ID,
    SEDE_1_ID,
    SEDE_2_ID,
    USER_MASTER_ID,
    make_auditoria_log,
    make_metodo_pago,
    make_rol,
    make_sucursal,
    make_usuario,
)


class _ResultStub:
    def __init__(self, value: Any) -> None:
        self._value = value

    def scalar_one_or_none(self) -> Any:
        return self._value

    def scalar_one(self) -> Any:
        return self._value

    def first(self) -> Any:
        return self._value

    def mappings(self) -> "_ResultStub":
        return self

    def scalars(self) -> "_ResultStub":
        return self

    def all(self) -> list[Any]:
        if isinstance(self._value, list):
            return self._value
        return [] if self._value is None else [self._value]


def _make_seq_db(sequence: list[Any]) -> AsyncMock:
    db = AsyncMock()
    items = list(sequence)

    async def _execute(stmt: Any, _params: Any = None) -> _ResultStub:
        sql = str(stmt)
        if "INSERT INTO public.auditoria_log" in sql:
            return _ResultStub(None)
        if not items:
            return _ResultStub(None)
        return _ResultStub(items.pop(0))

    def _add(obj: Any) -> None:
        now = datetime.now(timezone.utc)
        if getattr(obj, "id", None) is None:
            obj.id = uuid4()
        if getattr(obj, "created_at", None) is None:
            obj.created_at = now
        if getattr(obj, "updated_at", None) is None:
            obj.updated_at = now

    db.execute.side_effect = _execute
    db.add = MagicMock(side_effect=_add)

    async def _refresh(_obj: Any) -> None:
        return None

    db.refresh.side_effect = _refresh
    return db


# =============================================================================
# 1. COHERENCIA DE MÉTODOS DE PAGO (RN-07) Y PROTECCIÓN DE EFECTIVO
# =============================================================================
def test_metodo_pago_coherencia_efectivo_vs_cuentas_financieras() -> None:
    # 1. Efectivo válido -> CAJA_TURNO_ACTIVA sin cuentas
    ok_cash = MetodoPagoCreateRequest(
        codigo="EFECTIVO",
        nombre="Efectivo",
        tipo="cash",
        es_efectivo=True,
        modo_enrutamiento="CAJA_TURNO_ACTIVA",
    )
    assert ok_cash.es_efectivo is True

    # 2. Efectivo con CUENTA_CORPORATIVA -> inválido
    with pytest.raises(ValidationError):
        MetodoPagoCreateRequest(
            codigo="EFECTIVO_MAL",
            nombre="Efectivo Mal",
            tipo="cash",
            es_efectivo=True,
            modo_enrutamiento="CUENTA_CORPORATIVA",
            cuenta_corporativa_id=CUENTA_CORP_ID,
        )

    # 3. Efectivo con cuenta_corporativa_id presente -> inválido
    with pytest.raises(ValidationError):
        MetodoPagoCreateRequest(
            codigo="EFECTIVO_CUENTA",
            nombre="Efectivo con Cuenta",
            tipo="cash",
            es_efectivo=True,
            modo_enrutamiento="CAJA_TURNO_ACTIVA",
            cuenta_corporativa_id=CUENTA_CORP_ID,
        )

    # 4. No-efectivo enrutado a CAJA_TURNO_ACTIVA -> inválido
    with pytest.raises(ValidationError):
        MetodoPagoCreateRequest(
            codigo="YAPE_MAL",
            nombre="Yape en Caja",
            tipo="digital",
            es_efectivo=False,
            modo_enrutamiento="CAJA_TURNO_ACTIVA",
        )

    # 5. CUENTA_CORPORATIVA sin cuenta_corporativa_id -> inválido
    with pytest.raises(ValidationError):
        MetodoPagoCreateRequest(
            codigo="TRANSF_SIN_CUENTA",
            nombre="Transferencia",
            tipo="bank",
            es_efectivo=False,
            modo_enrutamiento="CUENTA_CORPORATIVA",
            cuenta_corporativa_id=None,
        )

    # 6. CUENTA_POR_SUCURSAL sin mapeo_sucursales_json -> inválido
    with pytest.raises(ValidationError):
        MetodoPagoCreateRequest(
            codigo="PLIN_SIN_MAPEO",
            nombre="Plin",
            tipo="digital",
            es_efectivo=False,
            modo_enrutamiento="CUENTA_POR_SUCURSAL",
            mapeo_sucursales_json={},
        )

    # 7. CUENTA_POR_SUCURSAL con UUIDs válidos -> válido
    ok_branch_map = MetodoPagoCreateRequest(
        codigo="PLIN_SEDE",
        nombre="Plin por Sede",
        tipo="digital",
        es_efectivo=False,
        modo_enrutamiento="CUENTA_POR_SUCURSAL",
        mapeo_sucursales_json={str(SEDE_1_ID): str(CUENTA_SEDE1_ID)},
    )
    assert ok_branch_map.mapeo_sucursales_json[str(SEDE_1_ID)] == str(CUENTA_SEDE1_ID)


async def test_delete_and_deactivate_efectivo_is_blocked_while_non_cash_succeeds(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    efectivo = make_metodo_pago(
        metodo_id=METODO_EFECTIVO_ID,
        codigo="EFECTIVO",
        nombre="Efectivo",
        es_efectivo=True,
        tipo="cash",
        modo_enrutamiento="CAJA_TURNO_ACTIVA",
    )
    yape_custom = make_metodo_pago(
        metodo_id=METODO_YAPE_ID,
        codigo="YAPE_TEMP",
        nombre="Yape Temporal",
        es_efectivo=False,
        tipo="digital",
        modo_enrutamiento="CUENTA_CORPORATIVA",
        cuenta_corporativa_id=CUENTA_CORP_ID,
    )

    mock_db = _make_seq_db([efectivo, efectivo, yape_custom])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: mock_db

    # Bloquea DELETE de EFECTIVO -> 400
    del_cash = await client.delete(f"/api/v1/metodos-pago/{METODO_EFECTIVO_ID}")
    assert del_cash.status_code == 400
    assert "EFECTIVO" in del_cash.json()["detail"]

    # Bloquea desactivar EFECTIVO -> 400
    toggle_cash = await client.patch(
        f"/api/v1/metodos-pago/{METODO_EFECTIVO_ID}/estado",
        json={"activo": False},
    )
    assert toggle_cash.status_code == 400

    # Permite eliminar otro método no-efectivo sin bloqueos FK -> 200
    del_yape = await client.delete(f"/api/v1/metodos-pago/{METODO_YAPE_ID}")
    assert del_yape.status_code == 200
    assert del_yape.json()["ok"] is True


async def test_create_metodo_pago_validates_corporate_account_flag(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    # Si la cuenta financiera tiene es_corporativa=False -> 400
    non_corp_row = {"id": CUENTA_SEDE1_ID, "es_corporativa": False, "activa": True}
    corp_row = {"id": CUENTA_CORP_ID, "es_corporativa": True, "activa": True}
    mock_db = _make_seq_db([non_corp_row, corp_row])

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: mock_db

    bad_resp = await client.post(
        "/api/v1/metodos-pago",
        json={
            "codigo": "IZIPAY_BAD",
            "nombre": "Izipay",
            "tipo": "pos",
            "es_efectivo": False,
            "modo_enrutamiento": "CUENTA_CORPORATIVA",
            "cuenta_corporativa_id": str(CUENTA_SEDE1_ID),
        },
    )
    assert bad_resp.status_code == 400

    ok_resp = await client.post(
        "/api/v1/metodos-pago",
        json={
            "codigo": "IZIPAY_CORP",
            "nombre": "Izipay Corporativo",
            "tipo": "pos",
            "es_efectivo": False,
            "comision_porcentaje": "3.45",
            "modo_enrutamiento": "CUENTA_CORPORATIVA",
            "cuenta_corporativa_id": str(CUENTA_CORP_ID),
        },
    )
    assert ok_resp.status_code == 201
    assert ok_resp.json()["codigo"] == "IZIPAY_CORP"


# =============================================================================
# 2. INMUTABILIDAD DE /api/v1/auditoria (RN-08) Y PAGINACIÓN 25 (RN-10)
# =============================================================================
async def test_auditoria_is_strictly_read_only_and_paginates_25(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
    cajero_sede1_ctx: AuthContext,
    almacenero_sede1_ctx: AuthContext,
) -> None:
    # 1. Verificar en el esquema OpenAPI que /api/v1/auditoria y /api/v1/auditoria/export solo aceptan GET
    openapi = app.openapi()
    assert list(openapi["paths"]["/api/v1/auditoria"].keys()) == ["get"]
    assert list(openapi["paths"]["/api/v1/auditoria/export"].keys()) == ["get"]

    app.dependency_overrides[get_current_user] = lambda: master_ctx

    # 2. Cero métodos de escritura (POST, PUT, PATCH, DELETE -> 405 Method Not Allowed)
    for write_method in ("POST", "PUT", "PATCH", "DELETE"):
        resp = await client.request(write_method, "/api/v1/auditoria", json={})
        assert resp.status_code == 405

    # 3. Paginación por defecto limit=25, offset=0 y tope máximo 100 (RN-10)
    logs_sample = [make_auditoria_log(descripcion=f"Evento #{i}") for i in range(2)]
    app.dependency_overrides[get_db] = lambda: _make_seq_db([2, logs_sample])

    list_resp = await client.get("/api/v1/auditoria")
    assert list_resp.status_code == 200
    payload = list_resp.json()
    assert payload["limit"] == 25
    assert payload["offset"] == 0
    assert payload["total"] == 2
    assert len(payload["items"]) == 2

    # limit > 100 es rechazado con 422
    over_limit = await client.get("/api/v1/auditoria?limit=101")
    assert over_limit.status_code == 422

    # 4. ADMINISTRADOR solo puede ver su sucursal; si pide SEDE_2 -> 403
    app.dependency_overrides[get_current_user] = lambda: admin_sede1_ctx
    app.dependency_overrides[get_db] = lambda: _make_seq_db([1, [logs_sample[0]]])

    admin_own = await client.get("/api/v1/auditoria")
    assert admin_own.status_code == 200

    admin_other = await client.get(f"/api/v1/auditoria?sucursal_id={SEDE_2_ID}")
    assert admin_other.status_code == 403

    # 5. Exportación CSV permitida para ADMINISTRADOR en su sede
    app.dependency_overrides[get_db] = lambda: _make_seq_db([[logs_sample[0]]])
    csv_resp = await client.get("/api/v1/auditoria/export")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "descripcion_legible" in csv_resp.text
    assert "Evento #0" in csv_resp.text

    # 6. CAJERO y ALMACENERO reciben 403 tanto en listado como en export
    for restricted_ctx in (cajero_sede1_ctx, almacenero_sede1_ctx):
        app.dependency_overrides[get_current_user] = lambda ctx=restricted_ctx: ctx
        assert (await client.get("/api/v1/auditoria")).status_code == 403
        assert (await client.get("/api/v1/auditoria/export")).status_code == 403


# =============================================================================
# 3. AUTH LOGIN & ROLLBACK COMPENSATORIO EN SUPABASE AUTH AL CREAR USUARIO
# =============================================================================
async def test_auth_login_and_usuario_creation_compensating_rollback_on_db_failure(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    fake_auth_adapter: FakeAuthAdapter,
) -> None:
    app.dependency_overrides[get_supabase_auth_adapter] = lambda: fake_auth_adapter

    # 1. POST /api/v1/auth/login retorna tokens + perfil completo con permisos y sucursal
    master_user_orm = make_usuario(
        usuario_id=USER_MASTER_ID,
        rol_id=ROL_MASTER_ID,
        sucursal_id=SEDE_1_ID,
        username="master",
        email="master@ersoft.com",
        es_master=True,
        auth_user_id=master_ctx.auth_user_id,
    )
    master_rol_orm = make_rol(
        rol_id=ROL_MASTER_ID,
        codigo="MASTER",
        nombre="Master",
        es_sistema=True,
        alcance="GLOBAL",
    )
    sede1_orm = make_sucursal(
        sucursal_id=SEDE_1_ID,
        codigo="SEDE-01",
        nombre="Sede Principal",
        es_principal=True,
    )
    login_db = _make_seq_db([(master_user_orm, master_rol_orm, sede1_orm), None])
    app.dependency_overrides[get_db] = lambda: login_db

    login_resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "master@ersoft.com", "password": "MasterPassword123!"},
    )
    assert login_resp.status_code == 200
    login_data = login_resp.json()
    assert login_data["access_token"] == "fake-access-token"
    assert login_data["user"]["rol_codigo"] == "MASTER"
    assert login_data["user"]["sucursal_codigo"] == "SEDE-01"

    # 2. POST /api/v1/usuarios revierte el usuario en Supabase Auth si falla PostgreSQL
    cajero_rol = make_rol(
        rol_id=ROL_CAJERO_ID, codigo="CAJERO", nombre="Cajero", es_sistema=True
    )
    failing_db = _make_seq_db([cajero_rol, SEDE_1_ID, None])
    failing_db.flush.side_effect = IntegrityError("INSERT", {}, Exception("dup"))

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: failing_db

    fail_user_resp = await client.post(
        "/api/v1/usuarios",
        json={
            "sucursal_id": str(SEDE_1_ID),
            "rol_id": str(ROL_CAJERO_ID),
            "username": "nuevo.cajero",
            "email": "nuevo.cajero@ersoft.com",
            "password": "StrongPassword123!",
            "nombres": "Nuevo Cajero",
        },
    )
    assert fail_user_resp.status_code == 409
    assert len(fake_auth_adapter.created_auth_users) == 1
    assert fake_auth_adapter.deleted_auth_users == fake_auth_adapter.created_auth_users


# =============================================================================
# 4. SINCRONIZACIÓN BIDIRECCIONAL EMPRESA <-> SUCURSAL PRINCIPAL (es_principal)
# =============================================================================
def _make_sync_db(
    empresa_obj: Any, sede_obj: Any
) -> tuple[AsyncMock, list[dict[str, Any]]]:
    db = AsyncMock()
    audit_inserts: list[dict[str, Any]] = []

    async def _execute(stmt: Any, params: Any = None) -> _ResultStub:
        sql = str(stmt)
        if "INSERT INTO public.auditoria_log" in sql:
            audit_inserts.append(params or {})
            return _ResultStub(None)
        if "FROM public.tipo_documento" in sql:
            return _ResultStub(None)
        if "FROM public.sucursal" in sql:
            return _ResultStub(sede_obj)
        if "FROM public.empresa" in sql:
            return _ResultStub(empresa_obj)
        return _ResultStub(None)

    db.execute.side_effect = _execute

    async def _refresh(_obj: Any) -> None:
        return None

    db.refresh.side_effect = _refresh
    return db, audit_inserts


async def test_put_empresa_syncs_shared_fields_to_sede_principal(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    from tests.conftest import make_empresa

    empresa = make_empresa()
    sede = make_sucursal(
        sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal", es_principal=True
    )
    db, audit_inserts = _make_sync_db(empresa, sede)

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db

    resp = await client.put(
        "/api/v1/empresa",
        json={
            "tipo_documento_codigo": "RUC",
            "numero_documento": "20123456789",
            "razon_social": "ERSOFT Solutions S.A.C.",
            "direccion": "Av. Javier Prado Este 4200",
            "distrito": "Surco",
            "ciudad": "Lima",
            "ubigeo": "150140",
            "codigo_establecimiento": "0007",
            "telefono": "912345678",
            "email": "sede.central@ersoft.com",
            "encargado": "Gerente Central",
            "limite_cajas_simultaneas": 4,
            "modo_facturacion": "INTERNO_PRE_FORMALIZACION",
        },
    )
    assert resp.status_code == 200, resp.text

    # La sede principal refleja exactamente los campos compartidos de la empresa
    assert sede.direccion == "Av. Javier Prado Este 4200"
    assert sede.distrito == "Surco"
    assert sede.ciudad == "Lima"
    assert sede.ubigeo == "150140"
    assert sede.telefono == "912345678"
    assert sede.email == "sede.central@ersoft.com"
    assert sede.encargado == "Gerente Central"
    assert sede.codigo_establecimiento_sunat == "0007"
    assert sede.limite_cajas == 4

    # Una única fila de auditoría con el snapshot de la sede sincronizada (misma transacción)
    assert len(audit_inserts) == 1
    assert "sede_principal_sync" in (audit_inserts[0]["datos_nuevos_json"] or "")
    db.commit.assert_awaited_once()


async def test_put_sucursal_principal_syncs_back_to_empresa(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    from tests.conftest import make_empresa

    empresa = make_empresa()
    sede = make_sucursal(
        sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal", es_principal=True
    )
    db, audit_inserts = _make_sync_db(empresa, sede)

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db

    resp = await client.put(
        f"/api/v1/sucursales/{SEDE_1_ID}",
        json={
            "codigo": "SEDE-01",
            "codigo_establecimiento_sunat": "0003",
            "nombre": "Sede Principal",
            "direccion": "Calle Las Begonias 450",
            "distrito": "San Isidro",
            "ciudad": "Lima",
            "ubigeo": "150131",
            "telefono": "987000111",
            "email": "principal@ersoft.com",
            "encargado": "Ana Torres",
            "es_principal": True,
            "limite_cajas": 3,
        },
    )
    assert resp.status_code == 200, resp.text

    assert empresa.direccion == "Calle Las Begonias 450"
    assert empresa.distrito == "San Isidro"
    assert empresa.ubigeo == "150131"
    assert empresa.telefono == "987000111"
    assert empresa.email == "principal@ersoft.com"
    assert empresa.encargado == "Ana Torres"
    assert empresa.codigo_establecimiento == "0003"
    assert empresa.limite_cajas_simultaneas == 3

    assert len(audit_inserts) == 1
    assert "empresa_sync" in (audit_inserts[0]["datos_nuevos_json"] or "")
    db.commit.assert_awaited_once()


# =============================================================================
# 5. PROPIEDAD GÉNERO (`sexo`) EN USUARIOS Y PERFIL
# =============================================================================
async def test_usuario_and_profile_sexo_validation() -> None:
    from pydantic import ValidationError
    from app.modules.iam_empresa.schemas import (
        ProfileUpdateRequest,
        UsuarioCreateRequest,
        UsuarioUpdateRequest,
    )

    create_req = UsuarioCreateRequest(
        sucursal_id=SEDE_1_ID,
        rol_id=ROL_CAJERO_ID,
        username="maria.cajera",
        email="maria.cajera@ersoft.com",
        password="StrongPassword123!",
        nombres="María",
        apellidos="Gómez",
        sexo="femenino",
    )
    assert create_req.sexo == "Femenino"

    update_req = UsuarioUpdateRequest(
        sucursal_id=SEDE_1_ID,
        rol_id=ROL_CAJERO_ID,
        nombres="María",
        apellidos="Gómez",
        sexo="F",
    )
    assert update_req.sexo == "Femenino"

    profile_req = ProfileUpdateRequest(nombres="María", sexo="Femenino")
    assert profile_req.sexo == "Femenino"

    with pytest.raises(ValidationError):
        UsuarioUpdateRequest(
            sucursal_id=SEDE_1_ID,
            rol_id=ROL_CAJERO_ID,
            nombres="María",
            sexo="OtroValorInvalido",
        )
