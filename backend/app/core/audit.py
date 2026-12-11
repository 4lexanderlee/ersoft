from __future__ import annotations

import json
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import AuthContext

REDACTED_VALUE = "***REDACTED***"

SENSITIVE_EXACT_KEYS = {
    "nubefact_token",
    "password",
    "password_hash",
    "new_password",
    "current_password",
    "access_token",
    "refresh_token",
    "service_role_key",
    "supabase_service_role_key",
    "anon_key",
    "secret",
    "client_secret",
    "api_key",
    "token",
}

SENSITIVE_SUFFIXES = (
    "_token",
    "_secret",
    "_password",
    "password_hash",
    "_api_key",
)


def _is_sensitive_key(key: str) -> bool:
    lowered = key.strip().lower()
    if lowered.startswith(("tiene_", "has_", "is_")):
        return False
    if lowered in SENSITIVE_EXACT_KEYS:
        return True
    return lowered.endswith(SENSITIVE_SUFFIXES)


def sanitize_audit_payload(value: Any) -> Any:
    """
    Enmascara recursivamente secretos (p. ej. nubefact_token, password_hash)
    y normaliza UUID / datetime / Decimal a tipos serializables en JSONB.
    """
    if value is None:
        return None
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            if _is_sensitive_key(key_str):
                sanitized[key_str] = REDACTED_VALUE if v not in (None, "") else None
            else:
                sanitized[key_str] = sanitize_audit_payload(v)
        return sanitized
    if isinstance(value, (list, tuple, set)):
        return [sanitize_audit_payload(item) for item in value]
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def _extract_request_metadata(
    request: Request | None,
) -> tuple[str | None, str | None, str | None]:
    if request is None:
        return None, None, None

    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        ip_origen = forwarded_for.split(",")[0].strip()[:64]
    elif request.client and request.client.host:
        ip_origen = request.client.host[:64]
    else:
        ip_origen = None

    terminal_raw = request.headers.get("x-terminal-id")
    terminal_id = terminal_raw.strip()[:64] if terminal_raw else None
    user_agent = request.headers.get("user-agent")
    return ip_origen, terminal_id, user_agent


async def log_audit(
    db: AsyncSession,
    user: AuthContext | dict[str, Any] | None,
    modulo: str,
    tipo_accion: str,
    entidad_nombre: str | None,
    entidad_id: UUID | str | None,
    descripcion_legible: str,
    datos_previos: dict[str, Any] | None = None,
    datos_nuevos: dict[str, Any] | None = None,
    sucursal_id: UUID | None = None,
    request: Request | None = None,
    empresa_id: UUID | None = None,
) -> UUID:
    """
    Inserta un evento en public.auditoria_log dentro de la MISMA transacción atómica activa.
    No ejecuta commit independiente para garantizar atomicidad ACID (RN-08 / RN-09).
    """
    resolved_empresa_id: UUID | None = empresa_id
    resolved_sucursal_id: UUID | None = sucursal_id
    usuario_id: UUID | None = None
    usuario_nombre = "SISTEMA"
    rol_codigo: str | None = None

    if isinstance(user, AuthContext):
        resolved_empresa_id = resolved_empresa_id or user.empresa_id
        if resolved_sucursal_id is None:
            resolved_sucursal_id = user.sucursal_id
        usuario_id = user.usuario_id
        usuario_nombre = user.nombre_completo[:120]
        rol_codigo = user.rol_codigo[:50] if user.rol_codigo else None
    elif isinstance(user, dict):
        if resolved_empresa_id is None and user.get("empresa_id"):
            resolved_empresa_id = UUID(str(user["empresa_id"]))
        if resolved_sucursal_id is None and user.get("sucursal_id"):
            resolved_sucursal_id = UUID(str(user["sucursal_id"]))
        if user.get("usuario_id"):
            usuario_id = UUID(str(user["usuario_id"]))
        usuario_nombre = str(user.get("usuario_nombre") or "SISTEMA")[:120]
        if user.get("rol_codigo"):
            rol_codigo = str(user["rol_codigo"])[:50]

    if resolved_empresa_id is None:
        raise ValueError("empresa_id es obligatorio para registrar en auditoria_log.")

    resolved_entidad_id: UUID | None = None
    if entidad_id is not None:
        resolved_entidad_id = (
            entidad_id if isinstance(entidad_id, UUID) else UUID(str(entidad_id))
        )

    prev_sanitized = (
        json.dumps(sanitize_audit_payload(datos_previos))
        if datos_previos is not None
        else None
    )
    new_sanitized = (
        json.dumps(sanitize_audit_payload(datos_nuevos))
        if datos_nuevos is not None
        else None
    )

    ip_origen, terminal_id, user_agent = _extract_request_metadata(request)
    audit_id = uuid4()

    stmt = text(
        """
        INSERT INTO public.auditoria_log (
            id,
            empresa_id,
            sucursal_id,
            usuario_id,
            usuario_nombre,
            rol_codigo,
            modulo,
            tipo_accion,
            entidad_nombre,
            entidad_id,
            descripcion_legible,
            datos_previos_json,
            datos_nuevos_json,
            ip_origen,
            terminal_id,
            user_agent
        )
        VALUES (
            :id,
            :empresa_id,
            :sucursal_id,
            :usuario_id,
            :usuario_nombre,
            :rol_codigo,
            :modulo,
            :tipo_accion,
            :entidad_nombre,
            :entidad_id,
            :descripcion_legible,
            CAST(:datos_previos_json AS jsonb),
            CAST(:datos_nuevos_json AS jsonb),
            :ip_origen,
            :terminal_id,
            :user_agent
        )
        """
    )

    await db.execute(
        stmt,
        {
            "id": audit_id,
            "empresa_id": resolved_empresa_id,
            "sucursal_id": resolved_sucursal_id,
            "usuario_id": usuario_id,
            "usuario_nombre": usuario_nombre,
            "rol_codigo": rol_codigo,
            "modulo": modulo[:50],
            "tipo_accion": tipo_accion[:40],
            "entidad_nombre": entidad_nombre[:60] if entidad_nombre else None,
            "entidad_id": resolved_entidad_id,
            "descripcion_legible": descripcion_legible,
            "datos_previos_json": prev_sanitized,
            "datos_nuevos_json": new_sanitized,
            "ip_origen": ip_origen,
            "terminal_id": terminal_id,
            "user_agent": user_agent,
        },
    )
    return audit_id
