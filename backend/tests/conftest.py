from __future__ import annotations

import json
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from app.core.config import BACKEND_DIR
from app.core.security import AuthContext
from app.main import app
from app.modules.iam_empresa.models import (
    AuditoriaLog,
    Empresa,
    MetodoPago,
    Rol,
    Sucursal,
    Usuario,
)
from app.modules.iam_empresa.service import SupabaseAuthAdapter

EMPRESA_ID = UUID("00000000-0000-4000-8000-000000000301")
SEDE_1_ID = UUID("00000000-0000-4000-8000-000000000401")
SEDE_2_ID = UUID("00000000-0000-4000-8000-000000000402")

ROL_MASTER_ID = UUID("00000000-0000-4000-8000-000000000901")
ROL_ADMIN_ID = UUID("00000000-0000-4000-8000-000000000902")
ROL_CAJERO_ID = UUID("00000000-0000-4000-8000-000000000903")
ROL_ALMACENERO_ID = UUID("00000000-0000-4000-8000-000000000904")
ROL_CUSTOM_ID = UUID("00000000-0000-4000-8000-000000000999")

CUENTA_CORP_ID = UUID("00000000-0000-4000-8000-000000000702")
CUENTA_SEDE1_ID = UUID("00000000-0000-4000-8000-000000000703")

METODO_EFECTIVO_ID = UUID("00000000-0000-4000-8000-000000000801")
METODO_YAPE_ID = UUID("00000000-0000-4000-8000-000000000802")

USER_MASTER_ID = UUID("00000000-0000-4000-8000-000000001001")
USER_ADMIN_ID = UUID("00000000-0000-4000-8000-000000001002")
USER_CAJERO_ID = UUID("00000000-0000-4000-8000-000000001003")
USER_SEDE2_ID = UUID("00000000-0000-4000-8000-000000001004")


def _load_matrix_roles() -> dict[str, dict[str, dict[str, bool]]]:
    matrix_file: Path = BACKEND_DIR.parent / "docs" / "rbac_matrix.json"
    raw = json.loads(matrix_file.read_text(encoding="utf-8"))
    return {
        code: role_info["permissions"]
        for code, role_info in raw["roles"].items()
    }


ROLE_PERMISSIONS = _load_matrix_roles()


@pytest.fixture
def master_ctx() -> AuthContext:
    return AuthContext(
        usuario_id=USER_MASTER_ID,
        auth_user_id=UUID("11111111-1111-4111-8111-111111111111"),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_master=True,
        rol_id=ROL_MASTER_ID,
        rol_codigo="MASTER",
        rol_nombre="Master",
        alcance="GLOBAL",
        permisos_json=ROLE_PERMISSIONS["MASTER"],
        nombres="Alexander",
        apellidos="Lee",
        username="master",
        email="master@ersoft.com",
        access_token="mock-master-jwt",
    )


@pytest.fixture
def admin_sede1_ctx() -> AuthContext:
    return AuthContext(
        usuario_id=USER_ADMIN_ID,
        auth_user_id=UUID("22222222-2222-4222-8222-222222222222"),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_master=False,
        rol_id=ROL_ADMIN_ID,
        rol_codigo="ADMINISTRADOR",
        rol_nombre="Administrador",
        alcance="SUCURSAL",
        permisos_json=ROLE_PERMISSIONS["ADMINISTRADOR"],
        nombres="Admin",
        apellidos="Sede Uno",
        username="admin.sede1",
        email="admin.sede1@ersoft.com",
        access_token="mock-admin-jwt",
    )


@pytest.fixture
def cajero_sede1_ctx() -> AuthContext:
    return AuthContext(
        usuario_id=USER_CAJERO_ID,
        auth_user_id=UUID("33333333-3333-4333-8333-333333333333"),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_master=False,
        rol_id=ROL_CAJERO_ID,
        rol_codigo="CAJERO",
        rol_nombre="Cajero",
        alcance="SUCURSAL",
        permisos_json=ROLE_PERMISSIONS["CAJERO"],
        nombres="Cajero",
        apellidos="Turno",
        username="cajero1",
        email="cajero1@ersoft.com",
        access_token="mock-cajero-jwt",
    )


@pytest.fixture
def almacenero_sede1_ctx() -> AuthContext:
    return AuthContext(
        usuario_id=UUID("00000000-0000-4000-8000-000000001005"),
        auth_user_id=UUID("55555555-5555-4555-8555-555555555555"),
        empresa_id=EMPRESA_ID,
        sucursal_id=SEDE_1_ID,
        es_master=False,
        rol_id=ROL_ALMACENERO_ID,
        rol_codigo="ALMACENERO",
        rol_nombre="Almacenero",
        alcance="SUCURSAL",
        permisos_json=ROLE_PERMISSIONS["ALMACENERO"],
        nombres="Almacenero",
        apellidos="Central",
        username="almacenero1",
        email="almacenero1@ersoft.com",
        access_token="mock-almacenero-jwt",
    )


def make_empresa(**overrides: Any) -> Empresa:
    now = datetime.now(timezone.utc)
    defaults: dict[str, Any] = {
        "id": EMPRESA_ID,
        "tipo_documento_id": UUID("00000000-0000-4000-8000-000000000103"),
        "tipo_documento_codigo": "RUC",
        "numero_documento": "20123456789",
        "razon_social": "ERSOFT Solutions S.A.C.",
        "nombre_comercial": "ERSOFT",
        "direccion": "Av. Pardo y Aliaga 640",
        "distrito": "Miraflores",
        "provincia": "Lima",
        "departamento": "Lima",
        "ciudad": "Lima",
        "ubigeo": "150122",
        "codigo_establecimiento": "0000",
        "telefono": "975262030",
        "email": "contacto@ersoft.com",
        "encargado": "Alexander Lee",
        "logo_url": None,
        "qr_url": None,
        "moneda_base": "PEN",
        "porcentaje_igv": Decimal("18.00"),
        "limite_cajas_simultaneas": 2,
        "modo_facturacion": "INTERNO_PRE_FORMALIZACION",
        "nubefact_ruta_api": None,
        "nubefact_token": "secret-nubefact-token-demo-9999",
        "formato_de_pdf": "TICKET",
        "enviar_automaticamente_a_la_sunat": True,
        "enviar_automaticamente_al_cliente": False,
        "usuario_sol_secundario": None,
        "pie_factura": "Gracias por su compra",
        "cuenta_bancaria_referencia": None,
        "activo": True,
        "created_at": now,
        "updated_at": now,
    }
    defaults.update(overrides)
    return Empresa(**defaults)


def make_rol(
    *,
    rol_id: UUID,
    codigo: str,
    nombre: str,
    es_sistema: bool = True,
    alcance: str = "SUCURSAL",
    permisos_json: dict[str, Any] | None = None,
) -> Rol:
    now = datetime.now(timezone.utc)
    return Rol(
        id=rol_id,
        empresa_id=EMPRESA_ID,
        codigo=codigo,
        nombre=nombre,
        descripcion=f"Rol {nombre}",
        es_sistema=es_sistema,
        alcance=alcance,
        permisos_json=permisos_json or ROLE_PERMISSIONS.get(codigo, {}),
        activo=True,
        created_at=now,
        updated_at=now,
    )


def make_metodo_pago(
    *,
    metodo_id: UUID,
    codigo: str,
    nombre: str,
    es_efectivo: bool,
    tipo: str,
    modo_enrutamiento: str,
    cuenta_corporativa_id: UUID | None = None,
    sucursal_id: UUID | None = None,
) -> MetodoPago:
    now = datetime.now(timezone.utc)
    return MetodoPago(
        id=metodo_id,
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        codigo=codigo,
        nombre=nombre,
        tipo=tipo,
        es_efectivo=es_efectivo,
        requiere_referencia=False,
        comision_porcentaje=Decimal("0.00"),
        disponible_en_pos=True,
        disponible_en_tesoreria=True,
        modo_enrutamiento=modo_enrutamiento,
        cuenta_corporativa_id=cuenta_corporativa_id,
        mapeo_sucursales_json={},
        qr_por_sucursal_json={},
        qr_url=None,
        detalles_json={},
        descripcion=None,
        activo=True,
        created_at=now,
        updated_at=now,
    )


def make_sucursal(
    *, sucursal_id: UUID, codigo: str, nombre: str, es_principal: bool = False
) -> Sucursal:
    now = datetime.now(timezone.utc)
    return Sucursal(
        id=sucursal_id,
        empresa_id=EMPRESA_ID,
        codigo=codigo,
        codigo_establecimiento_sunat="0000",
        nombre=nombre,
        direccion="Av. Principal 100",
        distrito="Miraflores",
        ciudad="Lima",
        ubigeo="150122",
        telefono="999888777",
        email="sede@ersoft.com",
        encargado="Encargado",
        es_principal=es_principal,
        limite_cajas=2,
        activa=True,
        created_at=now,
        updated_at=now,
    )


def make_usuario(
    *,
    usuario_id: UUID,
    rol_id: UUID,
    sucursal_id: UUID | None,
    username: str,
    email: str,
    es_master: bool = False,
    auth_user_id: UUID | None = None,
) -> Usuario:
    now = datetime.now(timezone.utc)
    return Usuario(
        id=usuario_id,
        auth_user_id=auth_user_id or uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        rol_id=rol_id,
        tipo_documento_id=None,
        username=username,
        email=email,
        password_hash=None,
        nombres="Operador",
        apellidos=username,
        numero_documento=None,
        telefono="999000111",
        es_master=es_master,
        activo=True,
        ultimo_acceso=now,
        created_at=now,
        updated_at=now,
    )


def make_auditoria_log(
    *,
    sucursal_id: UUID | None = SEDE_1_ID,
    modulo: str = "empresa",
    tipo_accion: str = "ACTUALIZAR_EMPRESA",
    descripcion: str = "Evento de prueba",
) -> AuditoriaLog:
    now = datetime.now(timezone.utc)
    return AuditoriaLog(
        id=uuid4(),
        empresa_id=EMPRESA_ID,
        sucursal_id=sucursal_id,
        usuario_id=USER_MASTER_ID,
        usuario_nombre="Alexander Lee",
        rol_codigo="MASTER",
        modulo=modulo,
        tipo_accion=tipo_accion,
        entidad_nombre="empresa",
        entidad_id=EMPRESA_ID,
        descripcion_legible=descripcion,
        datos_previos_json={"modo_facturacion": "INTERNO_PRE_FORMALIZACION"},
        datos_nuevos_json={"modo_facturacion": "HIBRIDO_MANUAL_SOL"},
        ip_origen="127.0.0.1",
        terminal_id="TERM-01",
        user_agent="pytest",
        fecha=now,
        created_at=now,
    )


class FakeAuthAdapter(SupabaseAuthAdapter):
    def __init__(self) -> None:
        self.created_auth_users: list[UUID] = []
        self.deleted_auth_users: list[UUID] = []
        self.logged_out_tokens: list[str | None] = []

    async def sign_in_with_password(self, email: str, password: str) -> dict[str, Any]:
        return {
            "access_token": "fake-access-token",
            "refresh_token": "fake-refresh-token",
            "expires_in": 3600,
            "token_type": "bearer",
            "user": {"id": "11111111-1111-4111-8111-111111111111", "email": email},
        }

    async def refresh_session(self, refresh_token: str) -> dict[str, Any]:
        return {
            "access_token": "fake-refreshed-access-token",
            "refresh_token": "fake-refreshed-refresh-token",
            "expires_in": 3600,
            "token_type": "bearer",
            "user": {"id": "11111111-1111-4111-8111-111111111111"},
        }

    async def sign_out(self, access_token: str | None) -> None:
        self.logged_out_tokens.append(access_token)

    async def admin_create_user(
        self, email: str, password: str, metadata: dict[str, Any]
    ) -> UUID:
        new_id = uuid4()
        self.created_auth_users.append(new_id)
        return new_id

    async def admin_update_password(self, auth_user_id: UUID, password: str) -> None:
        return None

    async def admin_delete_user(self, auth_user_id: UUID) -> None:
        self.deleted_auth_users.append(auth_user_id)


@pytest.fixture
def fake_auth_adapter() -> FakeAuthAdapter:
    return FakeAuthAdapter()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as ac:
        yield ac
    app.dependency_overrides.clear()
