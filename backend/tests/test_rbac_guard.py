from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.core.database import get_db
from app.core.security import (
    AuthContext,
    PERMISSION_CATALOG,
    get_current_user,
    resolve_branch_scope,
)
from app.main import app
from app.modules.iam_empresa.service import get_supabase_auth_adapter
from tests.conftest import (
    FakeAuthAdapter,
    ROL_ADMIN_ID,
    ROL_CAJERO_ID,
    ROL_CUSTOM_ID,
    ROL_MASTER_ID,
    SEDE_1_ID,
    SEDE_2_ID,
    USER_MASTER_ID,
    USER_SEDE2_ID,
    make_rol,
    make_sucursal,
    make_usuario,
)


class _ScalarResult:
    def __init__(self, value: Any) -> None:
        self._value = value

    def scalar_one_or_none(self) -> Any:
        return self._value

    def scalar_one(self) -> Any:
        return self._value

    def first(self) -> Any:
        return self._value

    def scalars(self) -> "_ScalarResult":
        return self

    def all(self) -> list[Any]:
        if isinstance(self._value, list):
            return self._value
        return [] if self._value is None else [self._value]


def _make_mock_db(results: list[Any]) -> AsyncMock:
    db = AsyncMock()
    queue = list(results)

    async def _execute(_stmt: Any, _params: Any = None) -> _ScalarResult:
        sql_str = str(_stmt)
        if "INSERT INTO public.auditoria_log" in sql_str:
            return _ScalarResult(None)
        if not queue:
            return _ScalarResult(None)
        return _ScalarResult(queue.pop(0))

    db.execute.side_effect = _execute
    db.add = MagicMock()
    return db


def test_permission_catalog_has_exact_14_modules() -> None:
    expected_modules = {
        "alcance",
        "perfil",
        "ventas_pos",
        "caja",
        "tbf",
        "inventario_catalogo",
        "logistica",
        "promociones",
        "tesoreria",
        "graficos",
        "crm_clientes",
        "calendario",
        "empresa",
        "auditoria",
    }
    assert set(PERMISSION_CATALOG.keys()) == expected_modules
    assert len(PERMISSION_CATALOG) == 14


def test_resolve_branch_scope_master_vs_operativo(
    master_ctx: AuthContext,
    admin_sede1_ctx: AuthContext,
) -> None:
    # MASTER opera de forma GLOBAL (None) o filtrando cualquier sede
    assert resolve_branch_scope(master_ctx, None) is None
    assert resolve_branch_scope(master_ctx, SEDE_1_ID) == SEDE_1_ID
    assert resolve_branch_scope(master_ctx, SEDE_2_ID) == SEDE_2_ID

    # ADMINISTRADOR es forzado a su propia sede y bloqueado con 403 ante otra sede
    assert resolve_branch_scope(admin_sede1_ctx, None) == SEDE_1_ID
    assert resolve_branch_scope(admin_sede1_ctx, SEDE_1_ID) == SEDE_1_ID
    with pytest.raises(HTTPException) as exc_info:
        resolve_branch_scope(admin_sede1_ctx, SEDE_2_ID)
    assert exc_info.value.status_code == 403


async def test_master_role_cannot_be_edited_or_deleted_even_by_master(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    master_rol = make_rol(
        rol_id=ROL_MASTER_ID,
        codigo="MASTER",
        nombre="Master",
        es_sistema=True,
        alcance="GLOBAL",
    )
    mock_db = _make_mock_db([master_rol, master_rol])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: mock_db

    # Intento de editar MASTER -> 403
    put_resp = await client.put(
        f"/api/v1/roles/{ROL_MASTER_ID}",
        json={
            "nombre": "Master Degradado",
            "descripcion": "Intento ilegal",
            "permisos_json": {"perfil": {"VER": True}},
            "activo": False,
        },
    )
    assert put_resp.status_code == 403
    assert "MASTER" in put_resp.json()["detail"]

    # Intento de eliminar MASTER -> 403
    del_resp = await client.delete(f"/api/v1/roles/{ROL_MASTER_ID}")
    assert del_resp.status_code == 403
    assert "MASTER" in del_resp.json()["detail"]


async def test_cannot_create_duplicate_master_or_global_role_and_blocks_deleting_assigned_role(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    system_admin_rol = make_rol(
        rol_id=ROL_ADMIN_ID,
        codigo="ADMINISTRADOR",
        nombre="Administrador",
        es_sistema=True,
    )
    custom_rol_with_users = make_rol(
        rol_id=ROL_CUSTOM_ID,
        codigo="SUPERVISOR_VENTAS",
        nombre="Supervisor Ventas",
        es_sistema=False,
    )
    mock_db = _make_mock_db([system_admin_rol, custom_rol_with_users, 3])
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: mock_db

    # Crear otro rol código MASTER -> 403
    resp_master_code = await client.post(
        "/api/v1/roles",
        json={"codigo": "MASTER", "nombre": "Clon Master"},
    )
    assert resp_master_code.status_code == 403

    # Crear rol con alcance GLOBAL -> 403
    resp_global_scope = await client.post(
        "/api/v1/roles",
        json={"codigo": "GERENTE", "nombre": "Gerente", "alcance": "GLOBAL"},
    )
    assert resp_global_scope.status_code == 403

    # Eliminar rol de sistema -> 403
    resp_sys_del = await client.delete(f"/api/v1/roles/{ROL_ADMIN_ID}")
    assert resp_sys_del.status_code == 403

    # Eliminar rol custom con 3 usuarios asignados -> 409
    resp_assigned_del = await client.delete(f"/api/v1/roles/{ROL_CUSTOM_ID}")
    assert resp_assigned_del.status_code == 409


async def test_admin_branch_isolation_403_across_sucursales_and_usuarios(
    client: httpx.AsyncClient,
    admin_sede1_ctx: AuthContext,
    fake_auth_adapter: FakeAuthAdapter,
) -> None:
    app.dependency_overrides[get_current_user] = lambda: admin_sede1_ctx
    app.dependency_overrides[get_supabase_auth_adapter] = lambda: fake_auth_adapter

    # 1. ADMINISTRADOR sin permiso empresa.GESTIONAR_ROLES -> 403 en POST /roles
    app.dependency_overrides[get_db] = lambda: _make_mock_db([])
    r_roles = await client.post(
        "/api/v1/roles",
        json={"codigo": "VENDEDOR_JR", "nombre": "Vendedor Jr"},
    )
    assert r_roles.status_code == 403

    # 2. ADMINISTRADOR no puede crear una nueva sucursal -> 403
    r_new_branch = await client.post(
        "/api/v1/sucursales",
        json={"codigo": "SEDE-02", "nombre": "Sede Norte"},
    )
    assert r_new_branch.status_code == 403

    # 3. ADMINISTRADOR de SEDE_1 no puede editar SEDE_2 -> 403
    r_other_branch = await client.put(
        f"/api/v1/sucursales/{SEDE_2_ID}",
        json={"codigo": "SEDE-02", "nombre": "Sede Norte Editada"},
    )
    assert r_other_branch.status_code == 403

    # 4. ADMINISTRADOR de SEDE_1 no puede listar usuarios de SEDE_2 -> 403
    r_list_other_users = await client.get(
        f"/api/v1/usuarios?sucursal_id={SEDE_2_ID}"
    )
    assert r_list_other_users.status_code == 403

    # 5. ADMINISTRADOR no puede crear un usuario asignándole rol MASTER -> 403
    master_rol = make_rol(
        rol_id=ROL_MASTER_ID,
        codigo="MASTER",
        nombre="Master",
        es_sistema=True,
        alcance="GLOBAL",
    )
    app.dependency_overrides[get_db] = lambda: _make_mock_db([master_rol])
    r_assign_master = await client.post(
        "/api/v1/usuarios",
        json={
            "sucursal_id": str(SEDE_1_ID),
            "rol_id": str(ROL_MASTER_ID),
            "username": "hacker.master",
            "email": "hacker@ersoft.com",
            "password": "StrongPassword123!",
            "nombres": "Intento Escalada",
        },
    )
    assert r_assign_master.status_code == 403

    # 6. ADMINISTRADOR no puede crear usuario para SEDE_2 -> 403
    cajero_rol = make_rol(
        rol_id=ROL_CAJERO_ID, codigo="CAJERO", nombre="Cajero", es_sistema=True
    )
    app.dependency_overrides[get_db] = lambda: _make_mock_db([cajero_rol])
    r_create_other_branch = await client.post(
        "/api/v1/usuarios",
        json={
            "sucursal_id": str(SEDE_2_ID),
            "rol_id": str(ROL_CAJERO_ID),
            "username": "cajero.sede2",
            "email": "cajero.sede2@ersoft.com",
            "password": "StrongPassword123!",
            "nombres": "Cajero",
        },
    )
    assert r_create_other_branch.status_code == 403

    # 7. ADMINISTRADOR no puede desactivar un usuario de SEDE_2 ni un usuario MASTER -> 403
    user_sede2 = make_usuario(
        usuario_id=USER_SEDE2_ID,
        rol_id=ROL_CAJERO_ID,
        sucursal_id=SEDE_2_ID,
        username="op.sede2",
        email="op.sede2@ersoft.com",
    )
    user_master = make_usuario(
        usuario_id=USER_MASTER_ID,
        rol_id=ROL_MASTER_ID,
        sucursal_id=SEDE_1_ID,
        username="master",
        email="master@ersoft.com",
        es_master=True,
    )
    app.dependency_overrides[get_db] = lambda: _make_mock_db(
        [(user_sede2, cajero_rol), (user_master, master_rol)]
    )
    r_toggle_other = await client.patch(
        f"/api/v1/usuarios/{USER_SEDE2_ID}/estado", json={"activo": False}
    )
    assert r_toggle_other.status_code == 403

    r_toggle_master = await client.patch(
        f"/api/v1/usuarios/{USER_MASTER_ID}/estado", json={"activo": False}
    )
    assert r_toggle_master.status_code == 403


async def test_cajero_forbidden_on_empresa_endpoints(
    client: httpx.AsyncClient,
    cajero_sede1_ctx: AuthContext,
) -> None:
    sede1 = make_sucursal(
        sucursal_id=SEDE_1_ID, codigo="SEDE-01", nombre="Sede Principal", es_principal=True
    )
    app.dependency_overrides[get_current_user] = lambda: cajero_sede1_ctx
    app.dependency_overrides[get_db] = lambda: _make_mock_db([sede1])

    resp = await client.put(
        "/api/v1/empresa",
        json={
            "tipo_documento_codigo": "RUC",
            "numero_documento": "20123456789",
            "razon_social": "ERSOFT Solutions S.A.C.",
            "direccion": "Av. Pardo y Aliaga 640",
            "modo_facturacion": "INTERNO_PRE_FORMALIZACION",
        },
    )
    assert resp.status_code == 403
    assert "empresa.EDITAR_DATOS_UBI" in resp.json()["detail"]

    resp_users = await client.get(f"/api/v1/usuarios? limit={uuid4().int % 20 + 1}")
    assert resp_users.status_code == 403


async def test_process_time_header_only_in_development(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.core.config import settings

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: _make_mock_db([1])

    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    dev_resp = await client.get("/api/v1/health")
    assert dev_resp.status_code == 200
    assert "X-Process-Time-Ms" in dev_resp.headers
    assert float(dev_resp.headers["X-Process-Time-Ms"]) >= 0.0

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    prod_resp = await client.get("/api/v1/health")
    assert prod_resp.status_code == 200
    assert "X-Process-Time-Ms" not in prod_resp.headers


async def test_auth_context_cache_and_invalidation_on_mutations(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
    fake_auth_adapter: FakeAuthAdapter,
) -> None:
    from app.core.security import (
        invalidate_auth_context_cache,
        resolve_auth_context_by_auth_id,
    )
    from tests.conftest import EMPRESA_ID, ROLE_PERMISSIONS, USER_CAJERO_ID

    target_auth_uid = uuid4()
    invalidate_auth_context_cache()

    row_active = {
        "usuario_id": USER_CAJERO_ID,
        "auth_user_id": target_auth_uid,
        "empresa_id": EMPRESA_ID,
        "sucursal_id": SEDE_1_ID,
        "es_master": False,
        "rol_id": ROL_CAJERO_ID,
        "nombres": "Cajero",
        "apellidos": "Cache",
        "username": "cajero.cache",
        "email": "cajero.cache@ersoft.com",
        "usuario_activo": True,
        "rol_codigo": "CAJERO",
        "rol_nombre": "Cajero",
        "rol_alcance": "SUCURSAL",
        "permisos_json": ROLE_PERMISSIONS["CAJERO"],
        "rol_activo": True,
    }
    row_inactive = {**row_active, "usuario_activo": False}

    class _MappingResult:
        def __init__(self, row: dict[str, Any] | None) -> None:
            self._row = row

        def mappings(self) -> "_MappingResult":
            return self

        def first(self) -> dict[str, Any] | None:
            return self._row

    db_calls = 0
    rows_queue = [row_active, row_inactive]

    auth_db = AsyncMock()

    async def _exec_auth(_stmt: Any, _params: Any = None) -> _MappingResult:
        nonlocal db_calls
        db_calls += 1
        return _MappingResult(rows_queue.pop(0))

    auth_db.execute.side_effect = _exec_auth

    # 1ra llamada consulta PostgreSQL y puebla caché; 2da llamada lee de memoria (0 queries extra)
    ctx_1 = await resolve_auth_context_by_auth_id(auth_db, target_auth_uid, "tok-1")
    ctx_2 = await resolve_auth_context_by_auth_id(auth_db, target_auth_uid, "tok-2")
    assert db_calls == 1
    assert ctx_1.usuario_id == USER_CAJERO_ID
    assert ctx_2.access_token == "tok-2"

    # Mutación PATCH /api/v1/usuarios/{id}/estado desactiva al usuario e invalida su AuthContext
    cajero_user = make_usuario(
        usuario_id=USER_CAJERO_ID,
        rol_id=ROL_CAJERO_ID,
        sucursal_id=SEDE_1_ID,
        username="cajero.cache",
        email="cajero.cache@ersoft.com",
        auth_user_id=target_auth_uid,
    )
    cajero_rol = make_rol(
        rol_id=ROL_CAJERO_ID, codigo="CAJERO", nombre="Cajero", es_sistema=True
    )
    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_supabase_auth_adapter] = lambda: fake_auth_adapter
    app.dependency_overrides[get_db] = lambda: _make_mock_db([(cajero_user, cajero_rol)])

    patch_resp = await client.patch(
        f"/api/v1/usuarios/{USER_CAJERO_ID}/estado",
        json={"activo": False},
    )
    assert patch_resp.status_code == 200

    # Tras la invalidación automática, la siguiente resolución consulta BD y bloquea con 403
    with pytest.raises(HTTPException) as exc_info:
        await resolve_auth_context_by_auth_id(auth_db, target_auth_uid, "tok-2")
    assert exc_info.value.status_code == 403
    assert db_calls == 2
    invalidate_auth_context_cache()


async def test_local_jwks_jwt_verification_without_remote_userinfo_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json
    import time
    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import ec
    from jwt.algorithms import ECAlgorithm
    from app.core.config import settings
    from app.core.security import (
        invalidate_jwks_cache,
        invalidate_token_cache,
        verify_supabase_token,
    )

    invalidate_jwks_cache()
    invalidate_token_cache()

    priv_key = ec.generate_private_key(ec.SECP256R1())
    pub_jwk_dict = json.loads(ECAlgorithm.to_jwk(priv_key.public_key()))
    pub_jwk_dict["kid"] = "supabase-key-1"
    pub_jwk_dict["alg"] = "ES256"
    pub_jwk_dict["use"] = "sig"

    jwks_calls = 0
    userinfo_calls = 0

    class _MockResponse:
        def __init__(self, status_code: int, payload: dict[str, Any]) -> None:
            self.status_code = status_code
            self._payload = payload

        def json(self) -> dict[str, Any]:
            return self._payload

    class _MockHttpClient:
        async def get(self, url: str, headers: dict[str, str] | None = None) -> _MockResponse:
            nonlocal jwks_calls, userinfo_calls
            if url.endswith("/.well-known/jwks.json"):
                jwks_calls += 1
                return _MockResponse(200, {"keys": [pub_jwk_dict]})
            userinfo_calls += 1
            return _MockResponse(401, {"msg": "should not be called"})

    monkeypatch.setattr(
        "app.core.security.get_shared_http_client", lambda: _MockHttpClient()
    )

    sub_uid = str(uuid4())
    valid_token = pyjwt.encode(
        {
            "sub": sub_uid,
            "email": "fast@ersoft.com",
            "iss": f"{settings.SUPABASE_URL}/auth/v1",
            "exp": int(time.time()) + 600,
        },
        priv_key,
        algorithm="ES256",
        headers={"kid": "supabase-key-1"},
    )

    verified = await verify_supabase_token(valid_token)
    assert verified["sub"] == sub_uid
    assert verified["email"] == "fast@ersoft.com"
    assert jwks_calls == 1
    assert userinfo_calls == 0

    # Un segundo token distinto firmado con el mismo kid reutiliza el JWKS en caché (0 llamadas HTTP)
    sub_uid_2 = str(uuid4())
    second_token = pyjwt.encode(
        {
            "sub": sub_uid_2,
            "email": "fast2@ersoft.com",
            "iss": f"{settings.SUPABASE_URL}/auth/v1",
            "exp": int(time.time()) + 600,
        },
        priv_key,
        algorithm="ES256",
        headers={"kid": "supabase-key-1"},
    )
    verified_2 = await verify_supabase_token(second_token)
    assert verified_2["sub"] == sub_uid_2
    assert jwks_calls == 1
    assert userinfo_calls == 0

    invalidate_jwks_cache()
    invalidate_token_cache()
