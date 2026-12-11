#!/usr/bin/env python3
"""
ERSOFT v1.1.0 — Bootstrap Idempotente del Primer Usuario MASTER.

Sincroniza o crea el usuario MASTER en Supabase Auth Admin API (/auth/v1/admin/users)
y lo vincula en public.usuario con la empresa titular (RUC 20123456789) y el rol MASTER.
"""

from __future__ import annotations

import asyncio
import re
import sys
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy import text

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.audit import log_audit  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.core.database import AsyncSessionLocal, engine  # noqa: E402


def _derive_username(email: str) -> str:
    local_part = email.split("@")[0].strip().lower()
    cleaned = re.sub(r"[^a-z0-9._-]", "", local_part)
    return (cleaned or "master")[:60]


async def _ensure_supabase_auth_master(
    email: str,
    password: str,
    full_name: str,
) -> UUID:
    """Busca o crea de forma idempotente el usuario MASTER en Supabase Auth Admin API."""
    base_url = f"{settings.SUPABASE_URL}/auth/v1/admin/users"
    headers = {
        "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
        "Content-Type": "application/json",
    }

    existing_user: dict[str, Any] | None = None
    async with httpx.AsyncClient(timeout=20.0) as client:
        page = 1
        while True:
            resp = await client.get(
                base_url,
                headers=headers,
                params={"page": page, "per_page": 200},
            )
            resp.raise_for_status()
            payload = resp.json()
            users_list = (
                payload.get("users", []) if isinstance(payload, dict) else payload
            )
            if not users_list:
                break
            for candidate in users_list:
                if (candidate.get("email") or "").strip().lower() == email.lower():
                    existing_user = candidate
                    break
            if existing_user is not None or len(users_list) < 200:
                break
            page += 1

        metadata = {"nombres": full_name, "rol": "MASTER", "es_master": True}

        if existing_user is not None:
            auth_id = UUID(str(existing_user["id"]))
            update_resp = await client.put(
                f"{base_url}/{auth_id}",
                headers=headers,
                json={
                    "password": password,
                    "email_confirm": True,
                    "user_metadata": metadata,
                },
            )
            update_resp.raise_for_status()
            return auth_id

        create_resp = await client.post(
            base_url,
            headers=headers,
            json={
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": metadata,
            },
        )
        create_resp.raise_for_status()
        created_data = create_resp.json()
        return UUID(str(created_data["id"]))


async def bootstrap_master() -> None:
    email = (settings.BOOTSTRAP_MASTER_EMAIL or "").strip().lower()
    password = (settings.BOOTSTRAP_MASTER_PASSWORD or "").strip()
    full_name = (settings.BOOTSTRAP_MASTER_NAME or "Administrador Master").strip()

    if not email or not password:
        raise RuntimeError(
            "Debe configurar BOOTSTRAP_MASTER_EMAIL y BOOTSTRAP_MASTER_PASSWORD en backend/.env"
        )
    if len(password) < 8:
        raise RuntimeError(
            "BOOTSTRAP_MASTER_PASSWORD debe tener al menos 8 caracteres."
        )

    auth_user_id = await _ensure_supabase_auth_master(
        email=email,
        password=password,
        full_name=full_name,
    )

    name_parts = full_name.split(maxsplit=1)
    nombres = name_parts[0][:100]
    apellidos = name_parts[1][:100] if len(name_parts) > 1 else None
    username = _derive_username(email)

    try:
        async with AsyncSessionLocal() as db:
            empresa_row = (
                await db.execute(
                    text(
                        """
                        SELECT id, razon_social
                        FROM public.empresa
                        WHERE numero_documento = '20123456789'
                        ORDER BY created_at ASC
                        LIMIT 1
                        """
                    )
                )
            ).mappings().first()

            if empresa_row is None:
                empresa_row = (
                    await db.execute(
                        text(
                            "SELECT id, razon_social FROM public.empresa ORDER BY created_at ASC LIMIT 1"
                        )
                    )
                ).mappings().first()

            if empresa_row is None:
                raise RuntimeError(
                    "No existe la empresa base en public.empresa. Ejecute primero las migraciones SQL."
                )

            empresa_id: UUID = empresa_row["id"]

            rol_row = (
                await db.execute(
                    text(
                        """
                        SELECT id
                        FROM public.rol
                        WHERE empresa_id = :empresa_id AND codigo = 'MASTER'
                        LIMIT 1
                        """
                    ),
                    {"empresa_id": empresa_id},
                )
            ).mappings().first()

            if rol_row is None:
                raise RuntimeError(
                    "No existe el rol MASTER en public.rol para la empresa titular."
                )
            rol_id: UUID = rol_row["id"]

            sucursal_row = (
                await db.execute(
                    text(
                        """
                        SELECT id
                        FROM public.sucursal
                        WHERE empresa_id = :empresa_id
                        ORDER BY es_principal DESC, created_at ASC
                        LIMIT 1
                        """
                    ),
                    {"empresa_id": empresa_id},
                )
            ).mappings().first()
            sucursal_id: UUID | None = sucursal_row["id"] if sucursal_row else None

            # Si otro registro tenía el mismo username con otro email, ajustamos sufijo limpio
            conflict_username = (
                await db.execute(
                    text(
                        """
                        SELECT id FROM public.usuario
                        WHERE empresa_id = :empresa_id
                          AND username = :username
                          AND LOWER(email) <> LOWER(:email)
                        LIMIT 1
                        """
                    ),
                    {
                        "empresa_id": empresa_id,
                        "username": username,
                        "email": email,
                    },
                )
            ).mappings().first()
            if conflict_username is not None:
                username = f"{username[:52]}_master"

            upsert_row = (
                await db.execute(
                    text(
                        """
                        INSERT INTO public.usuario (
                            auth_user_id,
                            empresa_id,
                            sucursal_id,
                            rol_id,
                            username,
                            email,
                            nombres,
                            apellidos,
                            es_master,
                            activo
                        )
                        VALUES (
                            :auth_user_id,
                            :empresa_id,
                            :sucursal_id,
                            :rol_id,
                            :username,
                            :email,
                            :nombres,
                            :apellidos,
                            true,
                            true
                        )
                        ON CONFLICT (empresa_id, email) DO UPDATE SET
                            auth_user_id = EXCLUDED.auth_user_id,
                            rol_id = EXCLUDED.rol_id,
                            sucursal_id = COALESCE(public.usuario.sucursal_id, EXCLUDED.sucursal_id),
                            nombres = EXCLUDED.nombres,
                            apellidos = EXCLUDED.apellidos,
                            es_master = true,
                            activo = true,
                            updated_at = NOW()
                        RETURNING id, username, email
                        """
                    ),
                    {
                        "auth_user_id": auth_user_id,
                        "empresa_id": empresa_id,
                        "sucursal_id": sucursal_id,
                        "rol_id": rol_id,
                        "username": username,
                        "email": email,
                        "nombres": nombres,
                        "apellidos": apellidos,
                    },
                )
            ).mappings().one()

            usuario_id: UUID = upsert_row["id"]

            await log_audit(
                db=db,
                user={
                    "empresa_id": empresa_id,
                    "sucursal_id": sucursal_id,
                    "usuario_id": usuario_id,
                    "usuario_nombre": full_name,
                    "rol_codigo": "MASTER",
                },
                modulo="empresa",
                tipo_accion="BOOTSTRAP_MASTER",
                entidad_nombre="usuario",
                entidad_id=usuario_id,
                descripcion_legible=f"Bootstrap idempotente de usuario MASTER ({email}).",
                datos_nuevos={
                    "usuario_id": usuario_id,
                    "auth_user_id": auth_user_id,
                    "email": email,
                    "rol_codigo": "MASTER",
                    "es_master": True,
                },
            )
            await db.commit()

        print(
            f"[OK] Usuario MASTER sincronizado exitosamente: "
            f"usuario_id={usuario_id} auth_user_id={auth_user_id} email={email}"
        )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(bootstrap_master())
