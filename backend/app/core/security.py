from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWK, PyJWKSet
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import BACKEND_DIR, settings
from app.core.database import get_db
from app.core.http_client import get_shared_http_client

# =============================================================================
# Catálogo RBAC Oficial de 14 Módulos (Fuente de verdad: docs/rbac_matrix.json)
# =============================================================================
DEFAULT_PERMISSION_CATALOG: dict[str, set[str]] = {
    "alcance": {"GLOBAL", "SUCURSAL", "almacenes_sucursal"},
    "perfil": {"VER", "EDITAR_DATOS", "EDITAR_ACCESO"},
    "ventas_pos": {
        "ACCESO",
        "VENDER_CONTADO",
        "VENDER_CREDITO",
        "APLICAR_DESCUENTO",
        "COTIZAR_A_CRM",
    },
    "caja": {
        "VER",
        "ABRIR_CERRAR_CAJA",
        "REGISTRAR_MOVIMIENTO_CAJA",
        "FILTROS_CAJA_ADMIN",
        "CONSOLIDAR_CIERRE_A_CUENTA",
        "DESBLOQUEAR_TERMINAL",
    },
    "tbf": {"VER", "DESCARGAR_CPE", "CONSULTAR_SUNAT", "ANULAR_COMPROBANTE"},
    "inventario_catalogo": {
        "VER_PRODUCTOS",
        "CREAR_PRODUCTO",
        "EDITAR_PRODUCTO",
        "ELIMINAR_PRODUCTO",
        "VER_COSTOS_COMPRA",
        "GESTIONAR_SERVICIOS",
        "GESTIONAR_FAMILIAS_CATEGORIAS",
        "IMPORTAR_DATASET",
    },
    "logistica": {
        "GESTIONAR_ALMACENES",
        "GESTIONAR_LOTES",
        "VER_KARDEX",
        "AJUSTE_MANUAL_KARDEX",
        "VER_TRASPASOS",
        "CREAR_TRASPASO",
        "APROBAR_TRASPASO",
    },
    "promociones": {"VER", "CREAR", "EDITAR", "ELIMINAR"},
    "tesoreria": {
        "VER_CXC",
        "COBRAR_CXC",
        "VER_CXP",
        "CREAR_CXP",
        "PAGAR_CXP",
        "CREAR_RENDICION",
        "APROBAR_RENDICION",
        "VER_BALANCE_INICIAL",
        "EDITAR_BALANCE_INICIAL",
        "VER_CUENTAS_BANCOS",
        "GESTIONAR_CUENTAS_SEDE",
        "GESTIONAR_CUENTAS_CORPORATIVAS",
        "TRANSFERIR_FONDOS",
        "CONCILIAR_MOVIMIENTOS",
        "VER_PL",
        "EXPORTAR_PL",
    },
    "graficos": {
        "ACCESO",
        "RESUMEN_EJECUTIVO",
        "FINANZAS_PL",
        "TESORERIA_LIQUIDEZ",
        "INVENTARIO_COMERCIAL",
        "CLIENTES_CRM",
    },
    "crm_clientes": {
        "VER_CLIENTES",
        "CREAR_EDITAR_CLIENTE",
        "ELIMINAR_CLIENTE",
        "VER_EMBUDO",
        "CREAR_EDITAR_OPORTUNIDAD",
        "ELIMINAR_OPORTUNIDAD",
        "REASIGNAR_OPORTUNIDAD",
        "ENVIAR_A_POS",
    },
    "calendario": {
        "VER_GLOBAL",
        "GESTIONAR_GLOBAL",
        "VER_SUCURSAL",
        "GESTIONAR_SUCURSAL",
        "REPROGRAMAR_FINANZAS",
        "REPROGRAMAR_CRM",
    },
    "empresa": {
        "ACCESO",
        "EDITAR_DATOS_UBI",
        "CONFIGURAR_NUBEFACT",
        "GESTIONAR_SUCURSALES",
        "GESTIONAR_SERIES",
        "GESTIONAR_METODOS_PAGO",
        "GESTIONAR_ROLES",
        "GESTIONAR_USUARIOS",
    },
    "auditoria": {
        "VER_SUCURSAL",
        "VER_GLOBAL",
        "INSPECCIONAR_JSON",
        "EXPORTAR_BITACORA",
    },
}


def load_permission_catalog() -> dict[str, set[str]]:
    matrix_path: Path = BACKEND_DIR.parent / "docs" / "rbac_matrix.json"
    if matrix_path.exists():
        try:
            raw = json.loads(matrix_path.read_text(encoding="utf-8"))
            catalog = raw.get("catalog", {})
            if isinstance(catalog, dict) and len(catalog) == 14:
                return {
                    mod: set((mod_data.get("acciones") or {}).keys())
                    for mod, mod_data in catalog.items()
                }
        except Exception:
            pass
    return DEFAULT_PERMISSION_CATALOG


PERMISSION_CATALOG: dict[str, set[str]] = load_permission_catalog()

bearer_scheme = HTTPBearer(auto_error=False)

# =============================================================================
# Cachés en memoria:
#   1. JWKS (llaves públicas asimétricas de Supabase Auth) — TTL 1 hora
#   2. Tokens verificados / revocados — TTL corto (60 s)
#   3. AuthContext (usuario + rol + permisos_json) — TTL 60 s con invalidación explícita
# =============================================================================
_ASYMMETRIC_JWS_ALGS: set[str] = {
    "ES256",
    "ES384",
    "ES512",
    "RS256",
    "RS384",
    "RS512",
    "EdDSA",
}

_JWKS_KEYS_BY_KID: dict[str, PyJWK] = {}
_JWKS_EXPIRES_AT: float = 0.0
_JWKS_FETCHED_AT: float = 0.0
_JWKS_LOCK = asyncio.Lock()
_JWKS_MIN_ROTATION_RETRY_SECONDS = 10.0

_TOKEN_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_TOKEN_CACHE_MAX_SIZE = 512

_REVOKED_TOKENS: dict[str, float] = {}
_REVOKED_TOKEN_TTL_SECONDS = 3600.0

_AUTH_CONTEXT_CACHE: dict[UUID, tuple[float, "AuthContext"]] = {}
_AUTH_CONTEXT_CACHE_MAX_SIZE = 512


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def invalidate_jwks_cache() -> None:
    global _JWKS_EXPIRES_AT, _JWKS_FETCHED_AT
    _JWKS_KEYS_BY_KID.clear()
    _JWKS_EXPIRES_AT = 0.0
    _JWKS_FETCHED_AT = 0.0


def invalidate_token_cache(token: str | None = None) -> None:
    if token is None:
        _TOKEN_CACHE.clear()
        _REVOKED_TOKENS.clear()
        return
    cleaned = token.strip()
    if not cleaned:
        return
    key = _hash_token(cleaned)
    _TOKEN_CACHE.pop(key, None)
    now = time.monotonic()
    if len(_REVOKED_TOKENS) >= _TOKEN_CACHE_MAX_SIZE:
        expired_keys = [k for k, exp in _REVOKED_TOKENS.items() if exp <= now]
        for k in expired_keys:
            _REVOKED_TOKENS.pop(k, None)
        if len(_REVOKED_TOKENS) >= _TOKEN_CACHE_MAX_SIZE:
            _REVOKED_TOKENS.clear()
    _REVOKED_TOKENS[key] = now + _REVOKED_TOKEN_TTL_SECONDS


def invalidate_auth_context_cache(auth_user_id: UUID | None = None) -> None:
    """
    Invalida el caché en memoria de AuthContext:
    - Si se pasa `auth_user_id`, invalida únicamente a ese operador.
    - Si es `None`, limpia toda la tabla (ej. al editar o eliminar un Rol compartido).
    """
    if auth_user_id is None:
        _AUTH_CONTEXT_CACHE.clear()
        return
    _AUTH_CONTEXT_CACHE.pop(auth_user_id, None)


class AuthContext(BaseModel):
    """Contexto autenticado y autorizado del operador activo en ERSOFT v1.1.0."""

    model_config = ConfigDict(frozen=True)

    usuario_id: UUID
    auth_user_id: UUID | None = None
    empresa_id: UUID
    sucursal_id: UUID | None = None
    es_master: bool = False
    rol_id: UUID
    rol_codigo: str
    rol_nombre: str = ""
    alcance: str = "SUCURSAL"
    permisos_json: dict[str, dict[str, bool]] = Field(default_factory=dict)
    nombres: str
    apellidos: str | None = None
    username: str = ""
    email: str
    access_token: str | None = Field(default=None, exclude=True, repr=False)

    @property
    def nombre_completo(self) -> str:
        if self.apellidos:
            return f"{self.nombres} {self.apellidos}".strip()
        return self.nombres

    @property
    def is_master_scope(self) -> bool:
        return bool(self.es_master or self.rol_codigo == "MASTER")

    def has_permission(self, modulo: str, accion: str) -> bool:
        if modulo not in PERMISSION_CATALOG or accion not in PERMISSION_CATALOG[modulo]:
            return False
        if self.is_master_scope:
            return True
        mod_perms = self.permisos_json.get(modulo)
        if not isinstance(mod_perms, dict):
            return False
        return mod_perms.get(accion) is True


async def _refresh_jwks_cache() -> bool:
    """Descarga y cachea el JWKS público de Supabase Auth con TTL de 1 hora."""
    global _JWKS_EXPIRES_AT, _JWKS_FETCHED_AT
    url = f"{settings.SUPABASE_URL}/auth/v1/.well-known/jwks.json"
    headers = {"apikey": settings.SUPABASE_ANON_KEY}
    client = get_shared_http_client()
    try:
        resp = await client.get(url, headers=headers)
    except httpx.HTTPError:
        return False

    now = time.monotonic()
    _JWKS_FETCHED_AT = now
    if resp.status_code != status.HTTP_200_OK:
        return False

    try:
        body = resp.json()
        raw_keys = body.get("keys") if isinstance(body, dict) else None
        if not isinstance(raw_keys, list):
            return False
        parsed_map: dict[str, PyJWK] = {}
        if raw_keys:
            jwk_set = PyJWKSet.from_dict(body)
            for jwk_obj in jwk_set.keys:
                if jwk_obj.key_id:
                    parsed_map[jwk_obj.key_id] = jwk_obj
        _JWKS_KEYS_BY_KID.clear()
        _JWKS_KEYS_BY_KID.update(parsed_map)
        _JWKS_EXPIRES_AT = now + max(60, settings.JWKS_CACHE_TTL_SECONDS)
        return True
    except Exception:
        return False


async def _get_jwks_signing_key(
    kid: str | None,
    alg: str,
    *,
    force_refresh: bool = False,
) -> PyJWK | None:
    if not kid or alg not in _ASYMMETRIC_JWS_ALGS:
        return None

    now = time.monotonic()
    if not force_refresh and _JWKS_EXPIRES_AT > now:
        existing = _JWKS_KEYS_BY_KID.get(kid)
        if existing is not None:
            return existing
        if (now - _JWKS_FETCHED_AT) < _JWKS_MIN_ROTATION_RETRY_SECONDS:
            return None

    async with _JWKS_LOCK:
        now = time.monotonic()
        if not force_refresh and _JWKS_EXPIRES_AT > now:
            existing = _JWKS_KEYS_BY_KID.get(kid)
            if existing is not None:
                return existing
            if (now - _JWKS_FETCHED_AT) < _JWKS_MIN_ROTATION_RETRY_SECONDS:
                return None
        await _refresh_jwks_cache()
        return _JWKS_KEYS_BY_KID.get(kid)


def _decode_jwt_with_jwk(token: str, jwk_obj: PyJWK, alg: str) -> dict[str, Any]:
    claims = jwt.decode(
        token,
        jwk_obj.key,
        algorithms=[alg],
        options={
            "require": ["exp", "sub"],
            "verify_signature": True,
            "verify_exp": True,
            "verify_aud": False,
        },
    )
    iss = claims.get("iss")
    if iss and not str(iss).startswith(settings.SUPABASE_URL):
        raise jwt.InvalidIssuerError("El emisor (iss) del JWT no coincide con SUPABASE_URL.")
    return claims


async def _verify_token_via_remote_userinfo(token: str) -> dict[str, Any]:
    """Fallback seguro contra /auth/v1/user cuando el token usa algoritmo simétrico o kid externo."""
    url = f"{settings.SUPABASE_URL}/auth/v1/user"
    headers = {
        "apikey": settings.SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {token}",
    }
    client = get_shared_http_client()
    try:
        response = await client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No se pudo contactar al servicio de autenticación Supabase Auth.",
        ) from exc

    if response.status_code != status.HTTP_200_OK:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token JWT inválido, expirado o sesión cerrada.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    data = response.json()
    sub = data.get("id") or data.get("sub")
    if not sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Respuesta de Supabase Auth sin identificador de usuario (sub).",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        UUID(str(sub))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Identificador sub del token no es un UUID válido.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    return {"sub": str(sub), "email": data.get("email"), "raw": data}


async def verify_supabase_token(token: str) -> dict[str, Any]:
    """
    Verifica el JWT de Supabase localmente en < 1 ms vía JWKS asimétrico (caché 1 h),
    con fallback seguro a /auth/v1/user solo si el algoritmo/kid no figura en JWKS.
    """
    cleaned = token.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token de autenticación vacío.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    now = time.monotonic()
    cache_key = _hash_token(cleaned)

    revoked_until = _REVOKED_TOKENS.get(cache_key)
    if revoked_until is not None:
        if revoked_until > now:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token JWT revocado por cierre de sesión.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        _REVOKED_TOKENS.pop(cache_key, None)

    ttl = max(0, settings.AUTH_TOKEN_CACHE_TTL_SECONDS)
    if ttl > 0 and cache_key in _TOKEN_CACHE:
        expires_at, cached_payload = _TOKEN_CACHE[cache_key]
        if expires_at > now:
            return cached_payload
        _TOKEN_CACHE.pop(cache_key, None)

    try:
        unverified_header = jwt.get_unverified_header(cleaned)
    except jwt.DecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Formato de token JWT inválido.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    alg = str(unverified_header.get("alg") or "")
    kid = unverified_header.get("kid")
    signing_jwk = await _get_jwks_signing_key(kid, alg)

    payload: dict[str, Any]
    effective_ttl = float(ttl)

    if signing_jwk is not None:
        claims: dict[str, Any] | None = None
        try:
            claims = _decode_jwt_with_jwk(cleaned, signing_jwk, alg)
        except jwt.ExpiredSignatureError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token JWT expirado.",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc
        except jwt.InvalidSignatureError:
            # Rotación de llaves: refresca JWKS una única vez y reintenta o cae al fallback
            rotated_jwk = await _get_jwks_signing_key(kid, alg, force_refresh=True)
            if rotated_jwk is not None and rotated_jwk.key != signing_jwk.key:
                try:
                    claims = _decode_jwt_with_jwk(cleaned, rotated_jwk, alg)
                except jwt.InvalidTokenError as exc:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Firma de token JWT inválida.",
                        headers={"WWW-Authenticate": "Bearer"},
                    ) from exc
            elif rotated_jwk is not None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Firma de token JWT inválida.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
        except jwt.InvalidTokenError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token JWT inválido.",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

        if claims is not None:
            sub_raw = claims.get("sub")
            try:
                UUID(str(sub_raw))
            except (TypeError, ValueError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Identificador sub del token no es un UUID válido.",
                    headers={"WWW-Authenticate": "Bearer"},
                ) from exc

            exp_epoch = claims.get("exp")
            if isinstance(exp_epoch, (int, float)):
                remaining = max(0.0, float(exp_epoch) - time.time())
                effective_ttl = min(effective_ttl, remaining) if ttl > 0 else 0.0

            payload = {"sub": str(sub_raw), "email": claims.get("email"), "raw": claims}
        else:
            payload = await _verify_token_via_remote_userinfo(cleaned)
    else:
        payload = await _verify_token_via_remote_userinfo(cleaned)

    if effective_ttl > 0:
        if len(_TOKEN_CACHE) >= _TOKEN_CACHE_MAX_SIZE:
            _TOKEN_CACHE.clear()
        _TOKEN_CACHE[cache_key] = (now + effective_ttl, payload)
    return payload


async def resolve_auth_context_by_auth_id(
    db: AsyncSession,
    auth_user_id: UUID,
    access_token: str | None = None,
) -> AuthContext:
    """
    Resuelve el perfil activo en public.usuario + public.rol a partir de auth_user_id,
    utilizando caché en memoria con TTL de 60 s e invalidación inmediata ante mutaciones IAM.
    """
    now = time.monotonic()
    ttl = max(0, settings.AUTH_CONTEXT_CACHE_TTL_SECONDS)
    if ttl > 0 and auth_user_id in _AUTH_CONTEXT_CACHE:
        expires_at, cached_ctx = _AUTH_CONTEXT_CACHE[auth_user_id]
        if expires_at > now:
            return cached_ctx.model_copy(update={"access_token": access_token})
        _AUTH_CONTEXT_CACHE.pop(auth_user_id, None)

    stmt = text(
        """
        SELECT
            u.id AS usuario_id,
            u.auth_user_id,
            u.empresa_id,
            u.sucursal_id,
            u.es_master,
            u.rol_id,
            u.nombres,
            u.apellidos,
            u.username,
            u.email,
            u.activo AS usuario_activo,
            r.codigo AS rol_codigo,
            r.nombre AS rol_nombre,
            r.alcance AS rol_alcance,
            r.permisos_json,
            r.activo AS rol_activo
        FROM public.usuario u
        JOIN public.rol r ON r.id = u.rol_id
        WHERE u.auth_user_id = :auth_user_id
        LIMIT 1
        """
    )
    result = await db.execute(stmt, {"auth_user_id": auth_user_id})
    row = result.mappings().first()

    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="El usuario autenticado no tiene perfil registrado en el ERP.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not row["usuario_activo"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La cuenta de usuario se encuentra desactivada.",
        )

    if not row["rol_activo"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El rol asignado al usuario se encuentra desactivado.",
        )

    raw_perms = row["permisos_json"]
    if isinstance(raw_perms, str):
        raw_perms = json.loads(raw_perms)
    permisos_dict: dict[str, dict[str, bool]] = (
        raw_perms if isinstance(raw_perms, dict) else {}
    )

    ctx = AuthContext(
        usuario_id=row["usuario_id"],
        auth_user_id=row["auth_user_id"],
        empresa_id=row["empresa_id"],
        sucursal_id=row["sucursal_id"],
        es_master=bool(row["es_master"] or row["rol_codigo"] == "MASTER"),
        rol_id=row["rol_id"],
        rol_codigo=row["rol_codigo"],
        rol_nombre=row["rol_nombre"] or row["rol_codigo"],
        alcance=row["rol_alcance"],
        permisos_json=permisos_dict,
        nombres=row["nombres"],
        apellidos=row["apellidos"],
        username=row["username"],
        email=row["email"],
        access_token=access_token,
    )

    if ttl > 0:
        if len(_AUTH_CONTEXT_CACHE) >= _AUTH_CONTEXT_CACHE_MAX_SIZE:
            _AUTH_CONTEXT_CACHE.clear()
        _AUTH_CONTEXT_CACHE[auth_user_id] = (
            now + ttl,
            ctx.model_copy(update={"access_token": None}),
        )

    return ctx


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    """Dependencia principal de autenticación JWT + perfil activo RBAC."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Se requiere cabecera Authorization: Bearer <token>.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_data = await verify_supabase_token(credentials.credentials)
    auth_uid = UUID(str(token_data["sub"]))
    return await resolve_auth_context_by_auth_id(
        db=db,
        auth_user_id=auth_uid,
        access_token=credentials.credentials,
    )


def require_permission(modulo: str, accion: str) -> Callable[..., Any]:
    """Fábrica de dependencias RBAC sobre el catálogo oficial de 14 módulos."""
    if modulo not in PERMISSION_CATALOG or accion not in PERMISSION_CATALOG[modulo]:
        raise ValueError(
            f"Permiso '{modulo}.{accion}' no existe en PERMISSION_CATALOG (14 módulos)."
        )

    async def _permission_dependency(
        user: AuthContext = Depends(get_current_user),
    ) -> AuthContext:
        if not user.has_permission(modulo, accion):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso insuficiente: se requiere '{modulo}.{accion}'.",
            )
        return user

    return _permission_dependency


def require_any_permission(*permissions: tuple[str, str]) -> Callable[..., Any]:
    """Fábrica RBAC OR: autoriza si el operador posee al menos uno de los permisos listados."""
    if not permissions:
        raise ValueError("require_any_permission exige al menos un par (modulo, accion).")

    for modulo, accion in permissions:
        if modulo not in PERMISSION_CATALOG or accion not in PERMISSION_CATALOG[modulo]:
            raise ValueError(
                f"Permiso '{modulo}.{accion}' no existe en PERMISSION_CATALOG (14 módulos)."
            )

    formatted = ", ".join(f"'{m}.{a}'" for m, a in permissions)

    async def _any_permission_dependency(
        user: AuthContext = Depends(get_current_user),
    ) -> AuthContext:
        if not any(user.has_permission(m, a) for m, a in permissions):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso insuficiente: se requiere al menos uno de [{formatted}].",
            )
        return user

    return _any_permission_dependency


def resolve_branch_scope(
    user: AuthContext,
    requested_sucursal_id: UUID | None = None,
) -> UUID | None:
    """
    Aplica el aislamiento multisucursal:
    - MASTER (alcance GLOBAL): respeta requested_sucursal_id (o None para vista global).
    - No-MASTER (alcance SUCURSAL): fuerza user.sucursal_id y lanza 403 si solicita otra sede.
    """
    if user.is_master_scope:
        return requested_sucursal_id

    if user.sucursal_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El usuario operativo no tiene una sucursal asignada.",
        )

    if requested_sucursal_id is not None and requested_sucursal_id != user.sucursal_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado: no está autorizado para operar sobre otra sucursal.",
        )

    return user.sucursal_id
