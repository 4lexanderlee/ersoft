from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import ValidationError

from app.core.audit import REDACTED_VALUE, sanitize_audit_payload
from app.core.database import get_db
from app.core.security import AuthContext, get_current_user
from app.main import app
from app.modules.iam_empresa.schemas import EmpresaUpdateRequest
from tests.conftest import make_empresa


class _ScalarWrap:
    def __init__(self, val: Any) -> None:
        self._val = val

    def scalar_one_or_none(self) -> Any:
        return self._val


def _build_empresa_db(empresa_obj: Any) -> tuple[AsyncMock, list[dict[str, Any]]]:
    db = AsyncMock()
    audit_inserts: list[dict[str, Any]] = []

    async def _execute(stmt: Any, params: Any = None) -> _ScalarWrap:
        sql = str(stmt)
        if "INSERT INTO public.auditoria_log" in sql:
            audit_inserts.append(params or {})
            return _ScalarWrap(None)
        if "FROM public.tipo_documento" in sql:
            return _ScalarWrap(None)
        return _ScalarWrap(empresa_obj)

    db.execute.side_effect = _execute

    async def _refresh(_obj: Any) -> None:
        return None

    db.refresh.side_effect = _refresh
    return db, audit_inserts


def test_rus_is_strictly_rejected_rn04() -> None:
    with pytest.raises(ValidationError) as exc_info:
        EmpresaUpdateRequest(
            tipo_documento_codigo="RUS",
            numero_documento="10123456789",
            razon_social="Negocio RUS",
            direccion="Calle Lima 123",
            modo_facturacion="INTERNO_PRE_FORMALIZACION",
        )
    assert "RUS" in str(exc_info.value)


@pytest.mark.parametrize(
    ("doc_type", "doc_num"),
    [
        ("DNI", "45678912"),
        ("CE", "A12345678"),
        ("RUC", "20123456789"),
    ],
)
def test_modo_interno_pre_formalizacion_accepts_dni_ce_ruc_without_nubefact(
    doc_type: str,
    doc_num: str,
) -> None:
    req = EmpresaUpdateRequest(
        tipo_documento_codigo=doc_type,
        numero_documento=doc_num,
        razon_social="Emprendimiento Pre-Formal",
        direccion="Jr. Comercio 450",
        modo_facturacion="INTERNO_PRE_FORMALIZACION",
        nubefact_ruta_api=None,
        nubefact_token=None,
    )
    assert req.tipo_documento_codigo == doc_type
    assert req.modo_facturacion == "INTERNO_PRE_FORMALIZACION"


def test_modo_hibrido_manual_sol_requires_ruc_11_digits_without_nubefact() -> None:
    # Falla con DNI
    with pytest.raises(ValidationError) as exc_dni:
        EmpresaUpdateRequest(
            tipo_documento_codigo="DNI",
            numero_documento="45678912",
            razon_social="Negocio Portal SOL",
            direccion="Av. Arequipa 1200",
            modo_facturacion="HIBRIDO_MANUAL_SOL",
        )
    assert "HIBRIDO_MANUAL_SOL" in str(exc_dni.value)

    # Éxito con RUC 11 dígitos sin Ruta ni Token PSE
    ok = EmpresaUpdateRequest(
        tipo_documento_codigo="RUC",
        numero_documento="20601234567",
        razon_social="Empresa Portal SOL S.A.C.",
        direccion="Av. Arequipa 1200",
        modo_facturacion="HIBRIDO_MANUAL_SOL",
        nubefact_ruta_api=None,
        nubefact_token=None,
    )
    assert ok.numero_documento == "20601234567"


@pytest.mark.parametrize("modo", ["NUBEFACT_DEMO", "NUBEFACT_PRODUCCION"])
def test_modos_nubefact_require_ruc_and_api_route(modo: str) -> None:
    # Rechaza DNI en Nubefact
    with pytest.raises(ValidationError):
        EmpresaUpdateRequest(
            tipo_documento_codigo="DNI",
            numero_documento="45678912",
            razon_social="Persona Natural",
            direccion="Av. Larco 100",
            modo_facturacion=modo,  # type: ignore[arg-type]
            nubefact_ruta_api="https://api.nubefact.com/api/v1/demo",
            nubefact_token="token-valido",
        )

    # Rechaza falta de Ruta API
    with pytest.raises(ValidationError):
        EmpresaUpdateRequest(
            tipo_documento_codigo="RUC",
            numero_documento="20123456789",
            razon_social="ERSOFT S.A.C.",
            direccion="Av. Larco 100",
            modo_facturacion=modo,  # type: ignore[arg-type]
            nubefact_ruta_api=None,
            nubefact_token="token-valido",
        )

    # Rechaza nubefact_token vacío ""
    with pytest.raises(ValidationError):
        EmpresaUpdateRequest(
            tipo_documento_codigo="RUC",
            numero_documento="20123456789",
            razon_social="ERSOFT S.A.C.",
            direccion="Av. Larco 100",
            modo_facturacion=modo,  # type: ignore[arg-type]
            nubefact_ruta_api="https://api.nubefact.com/api/v1/demo",
            nubefact_token="   ",
        )


async def test_empresa_endpoints_mask_nubefact_token_and_enforce_token_in_db(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    empresa_with_secret = make_empresa(nubefact_token="super-secret-pse-token-xyz")
    db_mock, audit_calls = _build_empresa_db(empresa_with_secret)

    app.dependency_overrides[get_current_user] = lambda: master_ctx
    app.dependency_overrides[get_db] = lambda: db_mock

    # 1. GET /api/v1/empresa oculta nubefact_token y expone tiene_nubefact_token=True
    get_resp = await client.get("/api/v1/empresa")
    assert get_resp.status_code == 200
    body = get_resp.json()
    assert "nubefact_token" not in body
    assert "super-secret-pse-token-xyz" not in get_resp.text
    assert body["tiene_nubefact_token"] is True

    # 2. PUT /api/v1/empresa con RUS -> 422
    rus_resp = await client.put(
        "/api/v1/empresa",
        json={
            "tipo_documento_codigo": "RUS",
            "numero_documento": "10123456789",
            "razon_social": "ERSOFT",
            "direccion": "Av. Pardo 640",
            "modo_facturacion": "INTERNO_PRE_FORMALIZACION",
        },
    )
    assert rus_resp.status_code == 422

    # 3. PUT /api/v1/empresa en NUBEFACT_PRODUCCION cuando ni BD ni payload tienen token -> 422
    empresa_no_token = make_empresa(nubefact_token=None)
    db_no_token, _ = _build_empresa_db(empresa_no_token)
    app.dependency_overrides[get_db] = lambda: db_no_token

    missing_token_resp = await client.put(
        "/api/v1/empresa",
        json={
            "tipo_documento_codigo": "RUC",
            "numero_documento": "20123456789",
            "razon_social": "ERSOFT Solutions S.A.C.",
            "direccion": "Av. Pardo y Aliaga 640",
            "modo_facturacion": "NUBEFACT_PRODUCCION",
            "nubefact_ruta_api": "https://api.nubefact.com/api/v1/prod-uuid",
            "nubefact_token": None,
        },
    )
    assert missing_token_resp.status_code == 422

    # 4. PUT /api/v1/empresa en NUBEFACT_DEMO con token nuevo -> 200, token oculto en respuesta y redactado en auditoría
    app.dependency_overrides[get_db] = lambda: db_mock
    ok_resp = await client.put(
        "/api/v1/empresa",
        json={
            "tipo_documento_codigo": "RUC",
            "numero_documento": "20123456789",
            "razon_social": "ERSOFT Solutions S.A.C.",
            "direccion": "Av. Pardo y Aliaga 640",
            "modo_facturacion": "NUBEFACT_DEMO",
            "nubefact_ruta_api": "https://api.nubefact.com/api/v1/demo-uuid",
            "nubefact_token": "nuevo-token-secreto-2026",
        },
    )
    assert ok_resp.status_code == 200
    ok_json = ok_resp.json()
    assert "nubefact_token" not in ok_json
    assert ok_json["tiene_nubefact_token"] is True
    assert ok_json["modo_facturacion"] == "NUBEFACT_DEMO"

    assert len(audit_calls) == 1
    assert "nuevo-token-secreto-2026" not in (audit_calls[0]["datos_nuevos_json"] or "")
    assert REDACTED_VALUE in (audit_calls[0]["datos_nuevos_json"] or "")


def test_sanitize_audit_payload_masks_secrets_but_preserves_booleans() -> None:
    sanitized = sanitize_audit_payload(
        {
            "razon_social": "ERSOFT",
            "nubefact_token": "secret-123",
            "tiene_nubefact_token": True,
            "nested": {"password_hash": "$2b$12$hash", "activo": True},
        }
    )
    assert sanitized["nubefact_token"] == REDACTED_VALUE
    assert sanitized["tiene_nubefact_token"] is True
    assert sanitized["nested"]["password_hash"] == REDACTED_VALUE
    assert sanitized["nested"]["activo"] is True


# =============================================================================
# Permiso granular empresa.CONFIGURAR_NUBEFACT (Etapa 3A — Bloque 0.3)
# =============================================================================
def _ctx_sin_configurar_nubefact(master_ctx: AuthContext) -> AuthContext:
    return master_ctx.model_copy(
        update={
            "es_master": False,
            "rol_codigo": "ADMINISTRADOR",
            "alcance": "SUCURSAL",
            "permisos_json": {
                "empresa": {"ACCESO": True, "EDITAR_DATOS_UBI": True},
            },
        }
    )


_BASE_EMPRESA_PAYLOAD: dict[str, Any] = {
    "tipo_documento_codigo": "RUC",
    "numero_documento": "20123456789",
    "razon_social": "ERSOFT Solutions S.A.C.",
    "direccion": "Av. Pardo y Aliaga 640",
    "modo_facturacion": "INTERNO_PRE_FORMALIZACION",
}


async def test_put_empresa_requires_configurar_nubefact_for_billing_fields(
    client: httpx.AsyncClient,
    master_ctx: AuthContext,
) -> None:
    limited_ctx = _ctx_sin_configurar_nubefact(master_ctx)
    empresa = make_empresa()
    db_mock, _ = _build_empresa_db(empresa)
    app.dependency_overrides[get_current_user] = lambda: limited_ctx
    app.dependency_overrides[get_db] = lambda: db_mock

    # 1. Cambiar modo_facturacion sin CONFIGURAR_NUBEFACT -> 403
    r_modo = await client.put(
        "/api/v1/empresa",
        json={**_BASE_EMPRESA_PAYLOAD, "modo_facturacion": "HIBRIDO_MANUAL_SOL"},
    )
    assert r_modo.status_code == 403
    assert "CONFIGURAR_NUBEFACT" in r_modo.json()["detail"]

    # 2. Cambiar credenciales Nubefact sin el permiso -> 403
    r_cred = await client.put(
        "/api/v1/empresa",
        json={
            **_BASE_EMPRESA_PAYLOAD,
            "modo_facturacion": "NUBEFACT_DEMO",
            "nubefact_ruta_api": "https://api.nubefact.com/api/v1/demo",
            "nubefact_token": "token-nuevo-123456",
        },
    )
    assert r_cred.status_code == 403

    # 3. Cambiar flags de envío automático sin el permiso -> 403
    r_flag = await client.put(
        "/api/v1/empresa",
        json={**_BASE_EMPRESA_PAYLOAD, "enviar_automaticamente_al_cliente": True},
    )
    assert r_flag.status_code == 403

    # 4. Editar solo datos generales (campos de facturación intactos) -> 200
    r_ok = await client.put(
        "/api/v1/empresa",
        json={**_BASE_EMPRESA_PAYLOAD, "direccion": "Calle Nueva 123, Miraflores"},
    )
    assert r_ok.status_code == 200, r_ok.text

    # 5. Con el permiso explícito sí puede cambiar el modo de facturación -> 200
    privileged_ctx = limited_ctx.model_copy(
        update={
            "permisos_json": {
                "empresa": {
                    "ACCESO": True,
                    "EDITAR_DATOS_UBI": True,
                    "CONFIGURAR_NUBEFACT": True,
                }
            }
        }
    )
    app.dependency_overrides[get_current_user] = lambda: privileged_ctx
    r_priv = await client.put(
        "/api/v1/empresa",
        json={**_BASE_EMPRESA_PAYLOAD, "modo_facturacion": "HIBRIDO_MANUAL_SOL"},
    )
    assert r_priv.status_code == 200, r_priv.text
