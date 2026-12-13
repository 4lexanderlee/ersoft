from __future__ import annotations

import csv
import io
from datetime import date, datetime, time, timezone
from typing import Any
from uuid import UUID

import httpx
from fastapi import HTTPException, Request, status
from sqlalchemy import Select, and_, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit
from app.core.config import settings
from app.core.http_client import get_shared_http_client
from app.core.security import (
    AuthContext,
    invalidate_auth_context_cache,
    invalidate_token_cache,
    resolve_branch_scope,
)
from app.modules.iam_empresa.models import (
    AuditoriaLog,
    Empresa,
    MetodoPago,
    Rol,
    SerieComprobante,
    Sucursal,
    TipoDocumento,
    UnidadMedida,
    Usuario,
)
from app.modules.iam_empresa.schemas import (
    AuditoriaLogOut,
    EmpresaOut,
    EmpresaUpdateRequest,
    LoginRequest,
    MetodoPagoCreateRequest,
    MetodoPagoUpdateRequest,
    PaginatedResponse,
    ProfileUpdateRequest,
    RefreshTokenRequest,
    RolCreateRequest,
    RolUpdateRequest,
    SerieComprobanteCreateRequest,
    SerieComprobanteUpdateRequest,
    SucursalCreateRequest,
    SucursalUpdateRequest,
    TokenResponse,
    UserProfileOut,
    UsuarioCreateRequest,
    UsuarioOut,
    UsuarioUpdateRequest,
    validate_and_sanitize_permisos_json,
)


# =============================================================================
# Adaptador HTTP para Supabase Auth (fácilmente inyectable/mockeable en tests)
# =============================================================================
class SupabaseAuthAdapter:
    async def sign_in_with_password(self, email: str, password: str) -> dict[str, Any]:
        url = f"{settings.SUPABASE_URL}/auth/v1/token?grant_type=password"
        headers = {
            "apikey": settings.SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
        }
        client = get_shared_http_client()
        try:
            resp = await client.post(
                url, headers=headers, json={"email": email, "password": password}
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No se pudo conectar con Supabase Auth.",
            ) from exc

        if resp.status_code != status.HTTP_200_OK:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Credenciales inválidas.",
            )
        return resp.json()

    async def refresh_session(self, refresh_token: str) -> dict[str, Any]:
        url = f"{settings.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token"
        headers = {
            "apikey": settings.SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
        }
        client = get_shared_http_client()
        try:
            resp = await client.post(
                url, headers=headers, json={"refresh_token": refresh_token}
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No se pudo conectar con Supabase Auth.",
            ) from exc

        if resp.status_code != status.HTTP_200_OK:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token inválido o expirado.",
            )
        return resp.json()

    async def sign_out(self, access_token: str | None) -> None:
        if not access_token:
            return
        url = f"{settings.SUPABASE_URL}/auth/v1/logout"
        headers = {
            "apikey": settings.SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {access_token}",
        }
        client = get_shared_http_client()
        try:
            await client.post(url, headers=headers)
        except httpx.HTTPError:
            pass

    async def admin_create_user(
        self, email: str, password: str, metadata: dict[str, Any]
    ) -> UUID:
        url = f"{settings.SUPABASE_URL}/auth/v1/admin/users"
        headers = {
            "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": "application/json",
        }
        client = get_shared_http_client()
        try:
            resp = await client.post(
                url,
                headers=headers,
                json={
                    "email": email,
                    "password": password,
                    "email_confirm": True,
                    "user_metadata": metadata,
                },
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No se pudo contactar a Supabase Auth Admin API.",
            ) from exc

        if resp.status_code not in (status.HTTP_200_OK, status.HTTP_201_CREATED):
            body = resp.json() if resp.content else {}
            msg = body.get("msg") or body.get("message") or "Error al crear cuenta en Auth."
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Supabase Auth: {msg}",
            )
        data = resp.json()
        return UUID(str(data["id"]))

    async def admin_update_password(self, auth_user_id: UUID, password: str) -> None:
        url = f"{settings.SUPABASE_URL}/auth/v1/admin/users/{auth_user_id}"
        headers = {
            "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            "Content-Type": "application/json",
        }
        client = get_shared_http_client()
        resp = await client.put(url, headers=headers, json={"password": password})
        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se pudo actualizar la contraseña en Supabase Auth.",
            )

    async def admin_delete_user(self, auth_user_id: UUID) -> None:
        url = f"{settings.SUPABASE_URL}/auth/v1/admin/users/{auth_user_id}"
        headers = {
            "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
        }
        client = get_shared_http_client()
        try:
            await client.delete(url, headers=headers)
        except httpx.HTTPError:
            pass


supabase_auth_adapter = SupabaseAuthAdapter()


def get_supabase_auth_adapter() -> SupabaseAuthAdapter:
    return supabase_auth_adapter


# =============================================================================
# Helpers de serialización segura para snapshots de auditoría
# =============================================================================
def _model_to_dict(instance: Any, exclude: set[str] | None = None) -> dict[str, Any]:
    excluded = exclude or set()
    data: dict[str, Any] = {}
    for col in instance.__table__.columns:
        if col.name in excluded:
            continue
        data[col.name] = getattr(instance, col.name)
    return data


def _empresa_to_out(empresa: Empresa) -> EmpresaOut:
    tiene_token = bool(empresa.nubefact_token and empresa.nubefact_token.strip())
    return EmpresaOut(
        id=empresa.id,
        tipo_documento_id=empresa.tipo_documento_id,
        tipo_documento_codigo=empresa.tipo_documento_codigo,
        numero_documento=empresa.numero_documento,
        razon_social=empresa.razon_social,
        nombre_comercial=empresa.nombre_comercial,
        direccion=empresa.direccion,
        distrito=empresa.distrito,
        provincia=empresa.provincia,
        departamento=empresa.departamento,
        ciudad=empresa.ciudad,
        ubigeo=empresa.ubigeo.strip() if empresa.ubigeo else "150122",
        codigo_establecimiento=(
            empresa.codigo_establecimiento.strip()
            if empresa.codigo_establecimiento
            else "0000"
        ),
        telefono=empresa.telefono,
        email=empresa.email,
        encargado=empresa.encargado,
        logo_url=empresa.logo_url,
        qr_url=empresa.qr_url,
        moneda_base=empresa.moneda_base.strip() if empresa.moneda_base else "PEN",
        porcentaje_igv=empresa.porcentaje_igv,
        limite_cajas_simultaneas=empresa.limite_cajas_simultaneas,
        modo_facturacion=empresa.modo_facturacion,
        nubefact_ruta_api=empresa.nubefact_ruta_api,
        tiene_nubefact_token=tiene_token,
        formato_de_pdf=empresa.formato_de_pdf,
        enviar_automaticamente_a_la_sunat=empresa.enviar_automaticamente_a_la_sunat,
        enviar_automaticamente_al_cliente=empresa.enviar_automaticamente_al_cliente,
        usuario_sol_secundario=empresa.usuario_sol_secundario,
        pie_factura=empresa.pie_factura,
        cuenta_bancaria_referencia=empresa.cuenta_bancaria_referencia,
        activo=empresa.activo,
        created_at=empresa.created_at,
        updated_at=empresa.updated_at,
    )


async def _load_user_profile(
    db: AsyncSession, *, usuario_id: UUID | None = None, auth_user_id: UUID | None = None
) -> UserProfileOut:
    if usuario_id is None and auth_user_id is None:
        raise ValueError("Se requiere usuario_id o auth_user_id.")

    stmt = (
        select(Usuario, Rol, Sucursal)
        .join(Rol, Rol.id == Usuario.rol_id)
        .outerjoin(Sucursal, Sucursal.id == Usuario.sucursal_id)
    )
    if usuario_id is not None:
        stmt = stmt.where(Usuario.id == usuario_id)
    else:
        stmt = stmt.where(Usuario.auth_user_id == auth_user_id)

    row = (await db.execute(stmt)).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="El usuario autenticado no se encuentra registrado en el ERP.",
        )

    usuario_obj: Usuario = row[0]
    rol_obj: Rol = row[1]
    sucursal_obj: Sucursal | None = row[2]

    if not usuario_obj.activo or not rol_obj.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El usuario o su rol asignado se encuentra inactivo.",
        )

    return UserProfileOut(
        id=usuario_obj.id,
        auth_user_id=usuario_obj.auth_user_id,
        empresa_id=usuario_obj.empresa_id,
        sucursal_id=usuario_obj.sucursal_id,
        sucursal_codigo=sucursal_obj.codigo if sucursal_obj else None,
        sucursal_nombre=sucursal_obj.nombre if sucursal_obj else None,
        rol_id=rol_obj.id,
        rol_codigo=rol_obj.codigo,
        rol_nombre=rol_obj.nombre,
        alcance=rol_obj.alcance,
        es_master=bool(usuario_obj.es_master or rol_obj.codigo == "MASTER"),
        permisos_json=rol_obj.permisos_json or {},
        tipo_documento_id=usuario_obj.tipo_documento_id,
        numero_documento=usuario_obj.numero_documento,
        username=usuario_obj.username,
        email=usuario_obj.email,
        nombres=usuario_obj.nombres,
        apellidos=usuario_obj.apellidos,
        sexo=usuario_obj.sexo or "Masculino",
        telefono=usuario_obj.telefono,
        activo=usuario_obj.activo,
        ultimo_acceso=usuario_obj.ultimo_acceso,
    )


# =============================================================================
# 1. SERVICIOS AUTH & PERFIL
# =============================================================================
async def login_service(
    db: AsyncSession,
    payload: LoginRequest,
    auth_adapter: SupabaseAuthAdapter,
    request: Request | None = None,
) -> TokenResponse:
    auth_data = await auth_adapter.sign_in_with_password(
        email=payload.email, password=payload.password
    )
    auth_user = auth_data.get("user") or {}
    auth_uid_raw = auth_user.get("id")
    if not auth_uid_raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Respuesta de autenticación inválida.",
        )
    auth_uid = UUID(str(auth_uid_raw))

    profile = await _load_user_profile(db, auth_user_id=auth_uid)
    now_utc = datetime.now(timezone.utc)

    await db.execute(
        update(Usuario)
        .where(Usuario.id == profile.id)
        .values(ultimo_acceso=now_utc)
    )
    profile.ultimo_acceso = now_utc

    await log_audit(
        db=db,
        user={
            "empresa_id": profile.empresa_id,
            "sucursal_id": profile.sucursal_id,
            "usuario_id": profile.id,
            "usuario_nombre": (
                f"{profile.nombres} {profile.apellidos}".strip()
                if profile.apellidos
                else profile.nombres
            ),
            "rol_codigo": profile.rol_codigo,
        },
        modulo="perfil",
        tipo_accion="LOGIN",
        entidad_nombre="usuario",
        entidad_id=profile.id,
        descripcion_legible=f"Inicio de sesión exitoso de {profile.email} ({profile.rol_codigo}).",
        datos_nuevos={"ultimo_acceso": now_utc.isoformat(), "email": profile.email},
        request=request,
    )
    await db.commit()

    return TokenResponse(
        access_token=auth_data["access_token"],
        refresh_token=auth_data["refresh_token"],
        expires_in=int(auth_data.get("expires_in", 3600)),
        token_type=str(auth_data.get("token_type", "bearer")),
        user=profile,
    )


async def refresh_token_service(
    db: AsyncSession,
    payload: RefreshTokenRequest,
    auth_adapter: SupabaseAuthAdapter,
) -> TokenResponse:
    auth_data = await auth_adapter.refresh_session(payload.refresh_token)
    auth_user = auth_data.get("user") or {}
    auth_uid = UUID(str(auth_user["id"]))
    profile = await _load_user_profile(db, auth_user_id=auth_uid)

    return TokenResponse(
        access_token=auth_data["access_token"],
        refresh_token=auth_data["refresh_token"],
        expires_in=int(auth_data.get("expires_in", 3600)),
        token_type=str(auth_data.get("token_type", "bearer")),
        user=profile,
    )


async def logout_service(
    db: AsyncSession,
    user: AuthContext,
    auth_adapter: SupabaseAuthAdapter,
    request: Request | None = None,
) -> dict[str, Any]:
    await auth_adapter.sign_out(user.access_token)
    invalidate_token_cache(user.access_token)
    invalidate_auth_context_cache(user.auth_user_id)

    await log_audit(
        db=db,
        user=user,
        modulo="perfil",
        tipo_accion="LOGOUT",
        entidad_nombre="usuario",
        entidad_id=user.usuario_id,
        descripcion_legible=f"Cierre de sesión de {user.email}.",
        request=request,
    )
    await db.commit()
    return {"ok": True, "message": "Sesión cerrada correctamente."}


async def get_me_service(db: AsyncSession, user: AuthContext) -> UserProfileOut:
    return await _load_user_profile(db, usuario_id=user.usuario_id)


async def update_me_service(
    db: AsyncSession,
    user: AuthContext,
    payload: ProfileUpdateRequest,
    request: Request | None = None,
) -> UserProfileOut:
    usuario_obj = (
        await db.execute(select(Usuario).where(Usuario.id == user.usuario_id))
    ).scalar_one_or_none()
    if usuario_obj is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado."
        )

    if payload.tipo_documento_id is not None:
        td = (
            await db.execute(
                select(TipoDocumento).where(
                    TipoDocumento.id == payload.tipo_documento_id,
                    TipoDocumento.activo.is_(True),
                )
            )
        ).scalar_one_or_none()
        if td is None or td.codigo.upper() == "RUS":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tipo de documento inválido o no permitido (RN-04).",
            )

    prev_snapshot = _model_to_dict(usuario_obj, exclude={"password_hash"})
    changes = payload.model_dump(exclude_unset=True)
    for field_name, field_val in changes.items():
        setattr(usuario_obj, field_name, field_val)

    await db.flush()
    new_snapshot = _model_to_dict(usuario_obj, exclude={"password_hash"})

    await log_audit(
        db=db,
        user=user,
        modulo="perfil",
        tipo_accion="ACTUALIZAR_PERFIL",
        entidad_nombre="usuario",
        entidad_id=usuario_obj.id,
        descripcion_legible=f"Actualización de perfil propio por {user.email}.",
        datos_previos=prev_snapshot,
        datos_nuevos=new_snapshot,
        request=request,
    )
    await db.commit()
    invalidate_auth_context_cache(usuario_obj.auth_user_id or user.auth_user_id)
    return await _load_user_profile(db, usuario_id=usuario_obj.id)


# =============================================================================
# 2. CATÁLOGOS BASE
# =============================================================================
async def list_tipos_documento_service(db: AsyncSession) -> list[TipoDocumento]:
    stmt = (
        select(TipoDocumento)
        .where(
            TipoDocumento.activo.is_(True),
            func.upper(func.btrim(TipoDocumento.codigo)) != "RUS",
        )
        .order_by(TipoDocumento.codigo_sunat.asc())
    )
    return list((await db.execute(stmt)).scalars().all())


async def list_unidades_medida_service(db: AsyncSession) -> list[UnidadMedida]:
    stmt = (
        select(UnidadMedida)
        .where(UnidadMedida.activo.is_(True))
        .order_by(UnidadMedida.es_servicio.asc(), UnidadMedida.codigo.asc())
    )
    return list((await db.execute(stmt)).scalars().all())


async def list_cuentas_financieras_catalogo_service(
    db: AsyncSession,
    user: AuthContext,
) -> list[dict[str, Any]]:
    if user.is_master_scope:
        stmt = text(
            """
            SELECT id, sucursal_id, es_corporativa, codigo, nombre,
                   tipo_cuenta, entidad, TRIM(moneda) AS moneda, saldo_actual, activa
            FROM public.cuentas_financieras
            WHERE empresa_id = :empresa_id
            ORDER BY es_corporativa DESC, nombre ASC
            """
        )
        rows = (await db.execute(stmt, {"empresa_id": user.empresa_id})).mappings().all()
    else:
        scoped_branch = resolve_branch_scope(user, None)
        stmt = text(
            """
            SELECT id, sucursal_id, es_corporativa, codigo, nombre,
                   tipo_cuenta, entidad, TRIM(moneda) AS moneda, saldo_actual, activa
            FROM public.cuentas_financieras
            WHERE empresa_id = :empresa_id
              AND (es_corporativa = true OR sucursal_id = :sucursal_id)
            ORDER BY es_corporativa DESC, nombre ASC
            """
        )
        exec_res = await db.execute(
            stmt, {"empresa_id": user.empresa_id, "sucursal_id": scoped_branch}
        )
        rows = exec_res.mappings().all()
    return [dict(r) for r in rows]


# =============================================================================
# 3. EMPRESA
# =============================================================================
async def get_empresa_service(db: AsyncSession, user: AuthContext) -> EmpresaOut:
    empresa = (
        await db.execute(select(Empresa).where(Empresa.id == user.empresa_id))
    ).scalar_one_or_none()
    if empresa is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Empresa titular no encontrada.",
        )
    return _empresa_to_out(empresa)


async def update_empresa_service(
    db: AsyncSession,
    user: AuthContext,
    payload: EmpresaUpdateRequest,
    request: Request | None = None,
) -> EmpresaOut:
    empresa = (
        await db.execute(select(Empresa).where(Empresa.id == user.empresa_id))
    ).scalar_one_or_none()
    if empresa is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Empresa titular no encontrada.",
        )

    cur_ruta = (empresa.nubefact_ruta_api or "").strip() or None
    new_ruta = (payload.nubefact_ruta_api or "").strip() or None
    cur_sol = (empresa.usuario_sol_secundario or "").strip() or None
    new_sol = (payload.usuario_sol_secundario or "").strip() or None
    cur_token = (empresa.nubefact_token or "").strip() or None
    token_changed = (
        payload.nubefact_token is not None and payload.nubefact_token != cur_token
    )

    touches_sensitive_billing = (
        payload.modo_facturacion != empresa.modo_facturacion
        or new_ruta != cur_ruta
        or token_changed
        or new_sol != cur_sol
        or bool(payload.enviar_automaticamente_a_la_sunat)
        != bool(empresa.enviar_automaticamente_a_la_sunat)
        or bool(payload.enviar_automaticamente_al_cliente)
        != bool(empresa.enviar_automaticamente_al_cliente)
    )
    if touches_sensitive_billing and not user.has_permission(
        "empresa", "CONFIGURAR_NUBEFACT"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Permiso insuficiente: se requiere 'empresa.CONFIGURAR_NUBEFACT' "
                "para modificar modo_facturacion o credenciales PSE / Portal SOL."
            ),
        )

    effective_token = (
        payload.nubefact_token
        if payload.nubefact_token is not None
        else empresa.nubefact_token
    )
    if payload.modo_facturacion in {"NUBEFACT_DEMO", "NUBEFACT_PRODUCCION"}:
        if not effective_token or not effective_token.strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"El modo {payload.modo_facturacion} exige configurar un nubefact_token válido."
                ),
            )

    td = (
        await db.execute(
            select(TipoDocumento).where(
                TipoDocumento.codigo == payload.tipo_documento_codigo
            )
        )
    ).scalar_one_or_none()

    prev_snapshot = _model_to_dict(empresa)

    update_fields = payload.model_dump(exclude={"nubefact_token"})
    for key, val in update_fields.items():
        setattr(empresa, key, val)

    if td is not None:
        empresa.tipo_documento_id = td.id
    if payload.nubefact_token is not None:
        empresa.nubefact_token = payload.nubefact_token

    # Sincronización atómica Empresa -> Sucursal Principal (es_principal = true)
    sede_principal = (
        await db.execute(
            select(Sucursal)
            .where(
                Sucursal.empresa_id == user.empresa_id,
                Sucursal.es_principal.is_(True),
            )
            .limit(1)
        )
    ).scalar_one_or_none()

    prev_sede_snapshot: dict[str, Any] | None = None
    new_sede_snapshot: dict[str, Any] | None = None
    if isinstance(sede_principal, Sucursal):
        prev_sede_snapshot = _model_to_dict(sede_principal)
        sede_principal.direccion = empresa.direccion
        sede_principal.distrito = empresa.distrito
        sede_principal.ciudad = empresa.ciudad
        sede_principal.ubigeo = empresa.ubigeo
        sede_principal.telefono = empresa.telefono
        sede_principal.email = empresa.email
        sede_principal.encargado = empresa.encargado
        sede_principal.codigo_establecimiento_sunat = empresa.codigo_establecimiento
        sede_principal.limite_cajas = empresa.limite_cajas_simultaneas

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de integridad al actualizar los datos de la empresa.",
        ) from exc

    new_snapshot = _model_to_dict(empresa)
    if isinstance(sede_principal, Sucursal):
        new_sede_snapshot = _model_to_dict(sede_principal)

    audit_prev = (
        {**prev_snapshot, "sede_principal_sync": prev_sede_snapshot}
        if prev_sede_snapshot is not None
        else prev_snapshot
    )
    audit_new = (
        {**new_snapshot, "sede_principal_sync": new_sede_snapshot}
        if new_sede_snapshot is not None
        else new_snapshot
    )

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_EMPRESA",
        entidad_nombre="empresa",
        entidad_id=empresa.id,
        descripcion_legible=(
            f"Actualización de empresa titular ({empresa.razon_social}) "
            f"en modo {empresa.modo_facturacion}."
        ),
        datos_previos=audit_prev,
        datos_nuevos=audit_new,
        request=request,
    )
    await db.commit()
    await db.refresh(empresa)
    return _empresa_to_out(empresa)


# =============================================================================
# 4. SUCURSALES
# =============================================================================
async def list_sucursales_service(
    db: AsyncSession,
    user: AuthContext,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[Sucursal]:
    scoped_branch_id = resolve_branch_scope(user, None)
    filters = [Sucursal.empresa_id == user.empresa_id]
    if scoped_branch_id is not None:
        filters.append(Sucursal.id == scoped_branch_id)

    total = (
        await db.execute(select(func.count()).select_from(Sucursal).where(*filters))
    ).scalar_one()

    stmt = (
        select(Sucursal)
        .where(*filters)
        .order_by(Sucursal.es_principal.desc(), Sucursal.codigo.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list((await db.execute(stmt)).scalars().all())
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_sucursal_service(
    db: AsyncSession,
    user: AuthContext,
    payload: SucursalCreateRequest,
    request: Request | None = None,
) -> Sucursal:
    if not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el rol MASTER con alcance GLOBAL puede crear nuevas sucursales.",
        )

    if payload.es_principal:
        await db.execute(
            update(Sucursal)
            .where(Sucursal.empresa_id == user.empresa_id, Sucursal.es_principal.is_(True))
            .values(es_principal=False)
        )

    sucursal = Sucursal(
        empresa_id=user.empresa_id,
        **payload.model_dump(),
    )
    db.add(sucursal)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una sucursal con ese código o nombre en la empresa.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CREAR_SUCURSAL",
        entidad_nombre="sucursal",
        entidad_id=sucursal.id,
        descripcion_legible=f"Creación de sucursal {sucursal.codigo} - {sucursal.nombre}.",
        datos_nuevos=_model_to_dict(sucursal),
        sucursal_id=sucursal.id,
        request=request,
    )
    await db.commit()
    await db.refresh(sucursal)
    return sucursal


async def update_sucursal_service(
    db: AsyncSession,
    user: AuthContext,
    sucursal_id: UUID,
    payload: SucursalUpdateRequest,
    request: Request | None = None,
) -> Sucursal:
    resolve_branch_scope(user, sucursal_id)

    sucursal = (
        await db.execute(
            select(Sucursal).where(
                Sucursal.id == sucursal_id,
                Sucursal.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Sucursal no encontrada."
        )

    if not user.is_master_scope and payload.es_principal != sucursal.es_principal:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo MASTER puede reasignar la sucursal principal.",
        )

    prev_snapshot = _model_to_dict(sucursal)

    if payload.es_principal and not sucursal.es_principal:
        await db.execute(
            update(Sucursal)
            .where(
                Sucursal.empresa_id == user.empresa_id,
                Sucursal.id != sucursal.id,
                Sucursal.es_principal.is_(True),
            )
            .values(es_principal=False)
        )

    for key, val in payload.model_dump().items():
        setattr(sucursal, key, val)

    # Sincronización inversa atómica Sucursal Principal (es_principal = true) -> Empresa
    prev_empresa_snapshot: dict[str, Any] | None = None
    empresa_titular: Empresa | None = None
    if sucursal.es_principal:
        empresa_obj = (
            await db.execute(select(Empresa).where(Empresa.id == user.empresa_id))
        ).scalar_one_or_none()
        if isinstance(empresa_obj, Empresa):
            empresa_titular = empresa_obj
            prev_empresa_snapshot = _model_to_dict(empresa_titular)
            if sucursal.direccion:
                empresa_titular.direccion = sucursal.direccion
            empresa_titular.distrito = sucursal.distrito
            empresa_titular.ciudad = sucursal.ciudad
            if sucursal.ubigeo:
                empresa_titular.ubigeo = sucursal.ubigeo
            empresa_titular.telefono = sucursal.telefono
            empresa_titular.email = sucursal.email
            empresa_titular.encargado = sucursal.encargado
            if sucursal.codigo_establecimiento_sunat:
                empresa_titular.codigo_establecimiento = (
                    sucursal.codigo_establecimiento_sunat
                )
            empresa_titular.limite_cajas_simultaneas = sucursal.limite_cajas

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de unicidad en código o nombre de sucursal.",
        ) from exc

    new_sucursal_snapshot = _model_to_dict(sucursal)
    audit_prev = (
        {**prev_snapshot, "empresa_sync": prev_empresa_snapshot}
        if prev_empresa_snapshot is not None
        else prev_snapshot
    )
    audit_new = (
        {**new_sucursal_snapshot, "empresa_sync": _model_to_dict(empresa_titular)}
        if empresa_titular is not None
        else new_sucursal_snapshot
    )

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_SUCURSAL",
        entidad_nombre="sucursal",
        entidad_id=sucursal.id,
        descripcion_legible=f"Actualización de sucursal {sucursal.codigo}.",
        datos_previos=audit_prev,
        datos_nuevos=audit_new,
        sucursal_id=sucursal.id,
        request=request,
    )
    await db.commit()
    await db.refresh(sucursal)
    return sucursal


async def toggle_sucursal_estado_service(
    db: AsyncSession,
    user: AuthContext,
    sucursal_id: UUID,
    activa: bool,
    request: Request | None = None,
) -> Sucursal:
    resolve_branch_scope(user, sucursal_id)

    sucursal = (
        await db.execute(
            select(Sucursal).where(
                Sucursal.id == sucursal_id,
                Sucursal.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if sucursal is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Sucursal no encontrada."
        )

    if not activa and sucursal.es_principal:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No se puede desactivar la sucursal principal de la empresa.",
        )

    prev_snapshot = _model_to_dict(sucursal)
    sucursal.activa = activa
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CAMBIAR_ESTADO_SUCURSAL",
        entidad_nombre="sucursal",
        entidad_id=sucursal.id,
        descripcion_legible=(
            f"Sucursal {sucursal.codigo} {'activada' if activa else 'desactivada'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(sucursal),
        sucursal_id=sucursal.id,
        request=request,
    )
    await db.commit()
    await db.refresh(sucursal)
    return sucursal


# =============================================================================
# 5. SERIES DE COMPROBANTE
# =============================================================================
async def list_series_service(
    db: AsyncSession,
    user: AuthContext,
    sucursal_id: UUID | None = None,
    tipo_comprobante: str | None = None,
    activa: bool | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[SerieComprobante]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)
    filters = [SerieComprobante.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(SerieComprobante.sucursal_id == scoped_branch)
    if tipo_comprobante:
        filters.append(SerieComprobante.tipo_comprobante == tipo_comprobante.upper())
    if activa is not None:
        filters.append(SerieComprobante.activa.is_(activa))

    total = (
        await db.execute(
            select(func.count()).select_from(SerieComprobante).where(*filters)
        )
    ).scalar_one()

    stmt = (
        select(SerieComprobante)
        .where(*filters)
        .order_by(SerieComprobante.serie.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list((await db.execute(stmt)).scalars().all())
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_serie_service(
    db: AsyncSession,
    user: AuthContext,
    payload: SerieComprobanteCreateRequest,
    request: Request | None = None,
) -> SerieComprobante:
    resolve_branch_scope(user, payload.sucursal_id)

    branch_exists = (
        await db.execute(
            select(Sucursal.id).where(
                Sucursal.id == payload.sucursal_id,
                Sucursal.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if branch_exists is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La sucursal indicada no existe en la empresa.",
        )

    serie_obj = SerieComprobante(
        empresa_id=user.empresa_id,
        **payload.model_dump(),
    )
    db.add(serie_obj)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"La serie '{payload.serie}' ya existe en la empresa.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CREAR_SERIE",
        entidad_nombre="serie_comprobante",
        entidad_id=serie_obj.id,
        descripcion_legible=f"Creación de serie {serie_obj.serie} ({serie_obj.tipo_comprobante}).",
        datos_nuevos=_model_to_dict(serie_obj),
        sucursal_id=serie_obj.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(serie_obj)
    return serie_obj


async def update_serie_service(
    db: AsyncSession,
    user: AuthContext,
    serie_id: UUID,
    payload: SerieComprobanteUpdateRequest,
    request: Request | None = None,
) -> SerieComprobante:
    serie_obj = (
        await db.execute(
            select(SerieComprobante).where(
                SerieComprobante.id == serie_id,
                SerieComprobante.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if serie_obj is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Serie no encontrada."
        )

    resolve_branch_scope(user, serie_obj.sucursal_id)
    resolve_branch_scope(user, payload.sucursal_id)

    prev_snapshot = _model_to_dict(serie_obj)
    for key, val in payload.model_dump().items():
        setattr(serie_obj, key, val)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Conflicto de unicidad al actualizar la serie '{payload.serie}'.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_SERIE",
        entidad_nombre="serie_comprobante",
        entidad_id=serie_obj.id,
        descripcion_legible=f"Actualización de serie {serie_obj.serie}.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(serie_obj),
        sucursal_id=serie_obj.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(serie_obj)
    return serie_obj


async def toggle_serie_estado_service(
    db: AsyncSession,
    user: AuthContext,
    serie_id: UUID,
    activa: bool,
    request: Request | None = None,
) -> SerieComprobante:
    serie_obj = (
        await db.execute(
            select(SerieComprobante).where(
                SerieComprobante.id == serie_id,
                SerieComprobante.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if serie_obj is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Serie no encontrada."
        )

    resolve_branch_scope(user, serie_obj.sucursal_id)

    prev_snapshot = _model_to_dict(serie_obj)
    serie_obj.activa = activa
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CAMBIAR_ESTADO_SERIE",
        entidad_nombre="serie_comprobante",
        entidad_id=serie_obj.id,
        descripcion_legible=(
            f"Serie {serie_obj.serie} {'activada' if activa else 'desactivada'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(serie_obj),
        sucursal_id=serie_obj.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(serie_obj)
    return serie_obj


# =============================================================================
# 6. MÉTODOS DE PAGO (RN-07)
# =============================================================================
async def _validate_metodo_pago_accounts(
    db: AsyncSession,
    empresa_id: UUID,
    payload: MetodoPagoCreateRequest | MetodoPagoUpdateRequest,
) -> None:
    if payload.cuenta_corporativa_id is not None:
        cf_row = (
            await db.execute(
                text(
                    """
                    SELECT id, es_corporativa, activa
                    FROM public.cuentas_financieras
                    WHERE id = :cuenta_id AND empresa_id = :empresa_id
                    LIMIT 1
                    """
                ),
                {"cuenta_id": payload.cuenta_corporativa_id, "empresa_id": empresa_id},
            )
        ).mappings().first()
        if cf_row is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La cuenta_corporativa_id indicada no existe en cuentas_financieras.",
            )
        if not cf_row["es_corporativa"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La cuenta indicada en cuenta_corporativa_id debe tener es_corporativa=true.",
            )

    if payload.modo_enrutamiento == "CUENTA_POR_SUCURSAL":
        for branch_str, account_str in payload.mapeo_sucursales_json.items():
            branch_uuid = UUID(branch_str)
            account_uuid = UUID(account_str)
            branch_ok = (
                await db.execute(
                    select(Sucursal.id).where(
                        Sucursal.id == branch_uuid,
                        Sucursal.empresa_id == empresa_id,
                    )
                )
            ).scalar_one_or_none()
            if branch_ok is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"La sucursal {branch_str} en mapeo_sucursales_json no pertenece a la empresa.",
                )
            acc_ok = (
                await db.execute(
                    text(
                        """
                        SELECT id FROM public.cuentas_financieras
                        WHERE id = :acc_id AND empresa_id = :empresa_id
                        LIMIT 1
                        """
                    ),
                    {"acc_id": account_uuid, "empresa_id": empresa_id},
                )
            ).mappings().first()
            if acc_ok is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"La cuenta financiera {account_str} en mapeo_sucursales_json no existe.",
                )


async def list_metodos_pago_service(
    db: AsyncSession,
    user: AuthContext,
    activo: bool | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[MetodoPago]:
    filters: list[Any] = [MetodoPago.empresa_id == user.empresa_id]
    if not user.is_master_scope:
        scoped_branch = resolve_branch_scope(user, None)
        filters.append(
            or_(
                MetodoPago.sucursal_id.is_(None),
                MetodoPago.sucursal_id == scoped_branch,
            )
        )
    if activo is not None:
        filters.append(MetodoPago.activo.is_(activo))

    total = (
        await db.execute(select(func.count()).select_from(MetodoPago).where(*filters))
    ).scalar_one()

    stmt = (
        select(MetodoPago)
        .where(*filters)
        .order_by(MetodoPago.es_efectivo.desc(), MetodoPago.nombre.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list((await db.execute(stmt)).scalars().all())
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_metodo_pago_service(
    db: AsyncSession,
    user: AuthContext,
    payload: MetodoPagoCreateRequest,
    request: Request | None = None,
) -> MetodoPago:
    if payload.sucursal_id is not None:
        resolve_branch_scope(user, payload.sucursal_id)
    elif not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo MASTER puede crear métodos de pago globales.",
        )

    await _validate_metodo_pago_accounts(db, user.empresa_id, payload)

    metodo = MetodoPago(
        empresa_id=user.empresa_id,
        **payload.model_dump(),
    )
    db.add(metodo)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un método de pago con código '{payload.codigo}'.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CREAR_METODO_PAGO",
        entidad_nombre="metodo_pago",
        entidad_id=metodo.id,
        descripcion_legible=f"Creación de método de pago {metodo.codigo} ({metodo.modo_enrutamiento}).",
        datos_nuevos=_model_to_dict(metodo),
        sucursal_id=metodo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(metodo)
    return metodo


async def update_metodo_pago_service(
    db: AsyncSession,
    user: AuthContext,
    metodo_id: UUID,
    payload: MetodoPagoUpdateRequest,
    request: Request | None = None,
) -> MetodoPago:
    metodo = (
        await db.execute(
            select(MetodoPago).where(
                MetodoPago.id == metodo_id,
                MetodoPago.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if metodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Método de pago no encontrado.",
        )

    if not user.is_master_scope:
        if metodo.sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo MASTER puede editar métodos de pago globales.",
            )
        resolve_branch_scope(user, metodo.sucursal_id)
        if payload.sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo MASTER puede promover un método de pago a alcance global.",
            )
        resolve_branch_scope(user, payload.sucursal_id)

    if metodo.codigo.upper() == "EFECTIVO":
        if payload.codigo != "EFECTIVO" or not payload.es_efectivo:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El método base EFECTIVO no puede cambiar su código ni dejar de ser es_efectivo=true.",
            )

    await _validate_metodo_pago_accounts(db, user.empresa_id, payload)

    prev_snapshot = _model_to_dict(metodo)
    for key, val in payload.model_dump().items():
        setattr(metodo, key, val)

    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de integridad al actualizar el método de pago.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_METODO_PAGO",
        entidad_nombre="metodo_pago",
        entidad_id=metodo.id,
        descripcion_legible=f"Actualización de método de pago {metodo.codigo}.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(metodo),
        sucursal_id=metodo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(metodo)
    return metodo


async def toggle_metodo_pago_estado_service(
    db: AsyncSession,
    user: AuthContext,
    metodo_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> MetodoPago:
    metodo = (
        await db.execute(
            select(MetodoPago).where(
                MetodoPago.id == metodo_id,
                MetodoPago.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if metodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Método de pago no encontrado.",
        )

    if not user.is_master_scope:
        if metodo.sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo MASTER puede cambiar el estado de métodos globales.",
            )
        resolve_branch_scope(user, metodo.sucursal_id)

    if metodo.codigo.upper() == "EFECTIVO" and not activo:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El método de pago base EFECTIVO no puede desactivarse.",
        )

    prev_snapshot = _model_to_dict(metodo)
    metodo.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CAMBIAR_ESTADO_METODO_PAGO",
        entidad_nombre="metodo_pago",
        entidad_id=metodo.id,
        descripcion_legible=(
            f"Método de pago {metodo.codigo} {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(metodo),
        sucursal_id=metodo.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    await db.refresh(metodo)
    return metodo


async def delete_metodo_pago_service(
    db: AsyncSession,
    user: AuthContext,
    metodo_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    metodo = (
        await db.execute(
            select(MetodoPago).where(
                MetodoPago.id == metodo_id,
                MetodoPago.empresa_id == user.empresa_id,
            )
        )
    ).scalar_one_or_none()
    if metodo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Método de pago no encontrado.",
        )

    if metodo.codigo.upper() == "EFECTIVO" or metodo.es_efectivo:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Operación bloqueada: el método de pago EFECTIVO es obligatorio y no puede eliminarse.",
        )

    if not user.is_master_scope:
        if metodo.sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo MASTER puede eliminar métodos de pago globales.",
            )
        resolve_branch_scope(user, metodo.sucursal_id)

    prev_snapshot = _model_to_dict(metodo)
    deleted_id = metodo.id
    deleted_codigo = metodo.codigo
    branch_ref = metodo.sucursal_id or user.sucursal_id

    await db.delete(metodo)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No se puede eliminar el método de pago porque tiene operaciones contables asociadas.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ELIMINAR_METODO_PAGO",
        entidad_nombre="metodo_pago",
        entidad_id=deleted_id,
        descripcion_legible=f"Eliminación de método de pago {deleted_codigo}.",
        datos_previos=prev_snapshot,
        sucursal_id=branch_ref,
        request=request,
    )
    await db.commit()
    return {"ok": True, "deleted_id": str(deleted_id)}


# =============================================================================
# 7. ROLES Y PERMISOS (Protección inamovible de MASTER)
# =============================================================================
async def list_roles_service(
    db: AsyncSession,
    user: AuthContext,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[Rol]:
    filters = [Rol.empresa_id == user.empresa_id]
    total = (
        await db.execute(select(func.count()).select_from(Rol).where(*filters))
    ).scalar_one()

    stmt = (
        select(Rol)
        .where(*filters)
        .order_by(Rol.es_sistema.desc(), Rol.created_at.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list((await db.execute(stmt)).scalars().all())
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_rol_service(
    db: AsyncSession,
    user: AuthContext,
    payload: RolCreateRequest,
    request: Request | None = None,
) -> Rol:
    if payload.codigo == "MASTER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operación bloqueada: no se puede crear ni duplicar el código de rol MASTER.",
        )
    if payload.alcance.strip().upper() == "GLOBAL":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El alcance GLOBAL es exclusivo del rol MASTER.",
        )

    permisos = dict(payload.permisos_json)
    if payload.clonar_de_rol_id is not None and not permisos:
        base_rol = (
            await db.execute(
                select(Rol).where(
                    Rol.id == payload.clonar_de_rol_id,
                    Rol.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if base_rol is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El rol base a clonar no existe.",
            )
        permisos = validate_and_sanitize_permisos_json(base_rol.permisos_json or {})
    else:
        permisos = validate_and_sanitize_permisos_json(permisos)

    rol = Rol(
        empresa_id=user.empresa_id,
        codigo=payload.codigo,
        nombre=payload.nombre,
        descripcion=payload.descripcion,
        es_sistema=False,
        alcance="SUCURSAL",
        permisos_json=permisos,
        activo=payload.activo,
    )
    db.add(rol)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un rol con código '{payload.codigo}'.",
        ) from exc

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CREAR_ROL",
        entidad_nombre="rol",
        entidad_id=rol.id,
        descripcion_legible=f"Creación de rol personalizado {rol.codigo} ({rol.nombre}).",
        datos_nuevos=_model_to_dict(rol),
        request=request,
    )
    await db.commit()
    await db.refresh(rol)
    return rol


async def update_rol_service(
    db: AsyncSession,
    user: AuthContext,
    rol_id: UUID,
    payload: RolUpdateRequest,
    request: Request | None = None,
) -> Rol:
    rol = (
        await db.execute(
            select(Rol).where(Rol.id == rol_id, Rol.empresa_id == user.empresa_id)
        )
    ).scalar_one_or_none()
    if rol is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Rol no encontrado."
        )

    if rol.codigo == "MASTER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operación bloqueada: el rol MASTER es inamovible y no puede ser editado, degradado ni desactivado.",
        )

    prev_snapshot = _model_to_dict(rol)
    rol.nombre = payload.nombre
    rol.descripcion = payload.descripcion
    rol.permisos_json = payload.permisos_json
    rol.activo = payload.activo

    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_ROL",
        entidad_nombre="rol",
        entidad_id=rol.id,
        descripcion_legible=f"Actualización de permisos/datos del rol {rol.codigo}.",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(rol),
        request=request,
    )
    await db.commit()
    invalidate_auth_context_cache()
    await db.refresh(rol)
    return rol


async def delete_rol_service(
    db: AsyncSession,
    user: AuthContext,
    rol_id: UUID,
    request: Request | None = None,
) -> dict[str, Any]:
    rol = (
        await db.execute(
            select(Rol).where(Rol.id == rol_id, Rol.empresa_id == user.empresa_id)
        )
    ).scalar_one_or_none()
    if rol is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Rol no encontrado."
        )

    if rol.codigo == "MASTER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operación bloqueada: el rol MASTER es inamovible y no puede ser eliminado.",
        )

    if rol.es_sistema:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"El rol de sistema '{rol.codigo}' no puede eliminarse.",
        )

    assigned_count = (
        await db.execute(
            select(func.count())
            .select_from(Usuario)
            .where(Usuario.rol_id == rol.id, Usuario.empresa_id == user.empresa_id)
        )
    ).scalar_one()
    if assigned_count > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"No se puede eliminar el rol '{rol.codigo}' porque tiene {assigned_count} usuario(s) asignado(s).",
        )

    prev_snapshot = _model_to_dict(rol)
    deleted_id = rol.id
    deleted_codigo = rol.codigo

    await db.delete(rol)
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ELIMINAR_ROL",
        entidad_nombre="rol",
        entidad_id=deleted_id,
        descripcion_legible=f"Eliminación de rol personalizado {deleted_codigo}.",
        datos_previos=prev_snapshot,
        request=request,
    )
    await db.commit()
    invalidate_auth_context_cache()
    return {"ok": True, "deleted_id": str(deleted_id)}


# =============================================================================
# 8. USUARIOS (Sincronización controlada con Supabase Auth Admin API + rollback)
# =============================================================================
def _usuario_to_out(usuario: Usuario, rol: Rol) -> UsuarioOut:
    return UsuarioOut(
        id=usuario.id,
        auth_user_id=usuario.auth_user_id,
        empresa_id=usuario.empresa_id,
        sucursal_id=usuario.sucursal_id,
        rol_id=usuario.rol_id,
        rol_codigo=rol.codigo,
        rol_nombre=rol.nombre,
        tipo_documento_id=usuario.tipo_documento_id,
        username=usuario.username,
        email=usuario.email,
        nombres=usuario.nombres,
        apellidos=usuario.apellidos,
        sexo=usuario.sexo or "Masculino",
        numero_documento=usuario.numero_documento,
        telefono=usuario.telefono,
        es_master=usuario.es_master,
        activo=usuario.activo,
        ultimo_acceso=usuario.ultimo_acceso,
        created_at=usuario.created_at,
        updated_at=usuario.updated_at,
    )


async def list_usuarios_service(
    db: AsyncSession,
    user: AuthContext,
    sucursal_id: UUID | None = None,
    rol_id: UUID | None = None,
    activo: bool | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[UsuarioOut]:
    scoped_branch = resolve_branch_scope(user, sucursal_id)

    filters: list[Any] = [Usuario.empresa_id == user.empresa_id]
    if scoped_branch is not None:
        filters.append(Usuario.sucursal_id == scoped_branch)
    if rol_id is not None:
        filters.append(Usuario.rol_id == rol_id)
    if activo is not None:
        filters.append(Usuario.activo.is_(activo))
    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                Usuario.nombres.ilike(term),
                Usuario.apellidos.ilike(term),
                Usuario.email.ilike(term),
                Usuario.username.ilike(term),
            )
        )

    total = (
        await db.execute(select(func.count()).select_from(Usuario).where(*filters))
    ).scalar_one()

    stmt = (
        select(Usuario, Rol)
        .join(Rol, Rol.id == Usuario.rol_id)
        .where(*filters)
        .order_by(Usuario.es_master.desc(), Usuario.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = (await db.execute(stmt)).all()
    items = [_usuario_to_out(u, r) for u, r in rows]
    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def create_usuario_service(
    db: AsyncSession,
    user: AuthContext,
    payload: UsuarioCreateRequest,
    auth_adapter: SupabaseAuthAdapter,
    request: Request | None = None,
) -> UsuarioOut:
    target_rol = (
        await db.execute(
            select(Rol).where(
                Rol.id == payload.rol_id,
                Rol.empresa_id == user.empresa_id,
                Rol.activo.is_(True),
            )
        )
    ).scalar_one_or_none()
    if target_rol is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El rol seleccionado no existe o está inactivo.",
        )

    is_target_master = bool(payload.es_master or target_rol.codigo == "MASTER")
    if is_target_master and not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado: un usuario no-MASTER no puede asignar el rol MASTER.",
        )
    if payload.es_master and target_rol.codigo != "MASTER":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="es_master=true solo es válido cuando el rol asignado es MASTER.",
        )

    effective_sucursal_id: UUID | None
    if is_target_master:
        effective_sucursal_id = payload.sucursal_id
    else:
        effective_sucursal_id = resolve_branch_scope(user, payload.sucursal_id)
        if effective_sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Todo usuario con rol operativo (no-MASTER) requiere una sucursal_id asignada.",
            )

    if effective_sucursal_id is not None:
        branch_ok = (
            await db.execute(
                select(Sucursal.id).where(
                    Sucursal.id == effective_sucursal_id,
                    Sucursal.empresa_id == user.empresa_id,
                )
            )
        ).scalar_one_or_none()
        if branch_ok is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La sucursal indicada no existe.",
            )

    existing_dup = (
        await db.execute(
            select(Usuario.id).where(
                Usuario.empresa_id == user.empresa_id,
                or_(
                    func.lower(Usuario.email) == payload.email,
                    func.lower(Usuario.username) == payload.username,
                ),
            )
        )
    ).scalar_one_or_none()
    if existing_dup is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El email o username ya se encuentra registrado en la empresa.",
        )

    auth_user_id = await auth_adapter.admin_create_user(
        email=payload.email,
        password=payload.password,
        metadata={
            "nombres": payload.nombres,
            "apellidos": payload.apellidos,
            "sexo": payload.sexo,
            "rol": target_rol.codigo,
        },
    )

    try:
        nuevo_usuario = Usuario(
            auth_user_id=auth_user_id,
            empresa_id=user.empresa_id,
            sucursal_id=effective_sucursal_id,
            rol_id=target_rol.id,
            tipo_documento_id=payload.tipo_documento_id,
            username=payload.username,
            email=payload.email,
            nombres=payload.nombres,
            apellidos=payload.apellidos,
            sexo=payload.sexo,
            numero_documento=payload.numero_documento,
            telefono=payload.telefono,
            es_master=is_target_master,
            activo=payload.activo,
        )
        db.add(nuevo_usuario)
        await db.flush()

        await log_audit(
            db=db,
            user=user,
            modulo="empresa",
            tipo_accion="CREAR_USUARIO",
            entidad_nombre="usuario",
            entidad_id=nuevo_usuario.id,
            descripcion_legible=(
                f"Creación de usuario {nuevo_usuario.email} con rol {target_rol.codigo}."
            ),
            datos_nuevos=_model_to_dict(nuevo_usuario, exclude={"password_hash"}),
            sucursal_id=effective_sucursal_id or user.sucursal_id,
            request=request,
        )
        await db.commit()
        await db.refresh(nuevo_usuario)
    except Exception as exc:
        await db.rollback()
        # Rollback compensatorio en Supabase Auth Admin API para evitar usuarios huérfanos
        await auth_adapter.admin_delete_user(auth_user_id)
        if isinstance(exc, HTTPException):
            raise
        if isinstance(exc, IntegrityError):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Conflicto de integridad al registrar el usuario en la base de datos.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al registrar el usuario; la cuenta de Auth fue revertida.",
        ) from exc

    return _usuario_to_out(nuevo_usuario, target_rol)


async def update_usuario_service(
    db: AsyncSession,
    user: AuthContext,
    usuario_id: UUID,
    payload: UsuarioUpdateRequest,
    auth_adapter: SupabaseAuthAdapter,
    request: Request | None = None,
) -> UsuarioOut:
    row = (
        await db.execute(
            select(Usuario, Rol)
            .join(Rol, Rol.id == Usuario.rol_id)
            .where(Usuario.id == usuario_id, Usuario.empresa_id == user.empresa_id)
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado."
        )

    target_user: Usuario = row[0]
    current_rol: Rol = row[1]

    if (target_user.es_master or current_rol.codigo == "MASTER") and not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Un operador no-MASTER no puede modificar a un usuario MASTER.",
        )

    if not user.is_master_scope:
        resolve_branch_scope(user, target_user.sucursal_id)

    new_rol = (
        await db.execute(
            select(Rol).where(
                Rol.id == payload.rol_id,
                Rol.empresa_id == user.empresa_id,
                Rol.activo.is_(True),
            )
        )
    ).scalar_one_or_none()
    if new_rol is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El rol seleccionado no existe o está inactivo.",
        )

    if new_rol.codigo == "MASTER" and not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado: no puede promover un usuario al rol MASTER.",
        )

    is_new_master = new_rol.codigo == "MASTER"
    if is_new_master:
        effective_sucursal_id = payload.sucursal_id
    else:
        effective_sucursal_id = resolve_branch_scope(
            user, payload.sucursal_id or target_user.sucursal_id
        )
        if effective_sucursal_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Todo usuario con rol operativo requiere una sucursal_id.",
            )

    prev_snapshot = _model_to_dict(target_user, exclude={"password_hash"})

    target_user.sucursal_id = effective_sucursal_id
    target_user.rol_id = new_rol.id
    target_user.es_master = is_new_master
    target_user.tipo_documento_id = payload.tipo_documento_id
    target_user.nombres = payload.nombres
    target_user.apellidos = payload.apellidos
    target_user.sexo = payload.sexo
    target_user.numero_documento = payload.numero_documento
    target_user.telefono = payload.telefono

    if payload.password and target_user.auth_user_id:
        await auth_adapter.admin_update_password(
            target_user.auth_user_id, payload.password
        )

    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="ACTUALIZAR_USUARIO",
        entidad_nombre="usuario",
        entidad_id=target_user.id,
        descripcion_legible=f"Actualización de usuario {target_user.email} (rol {new_rol.codigo}).",
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(target_user, exclude={"password_hash"}),
        sucursal_id=effective_sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    invalidate_auth_context_cache(target_user.auth_user_id)
    await db.refresh(target_user)
    return _usuario_to_out(target_user, new_rol)


async def toggle_usuario_estado_service(
    db: AsyncSession,
    user: AuthContext,
    usuario_id: UUID,
    activo: bool,
    request: Request | None = None,
) -> UsuarioOut:
    row = (
        await db.execute(
            select(Usuario, Rol)
            .join(Rol, Rol.id == Usuario.rol_id)
            .where(Usuario.id == usuario_id, Usuario.empresa_id == user.empresa_id)
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado."
        )

    target_user: Usuario = row[0]
    target_rol: Rol = row[1]

    if target_user.id == user.usuario_id and not activo:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No puede desactivar su propia cuenta de usuario activa.",
        )

    if (target_user.es_master or target_rol.codigo == "MASTER") and not user.is_master_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Un operador no-MASTER no puede cambiar el estado de un usuario MASTER.",
        )

    if not user.is_master_scope:
        resolve_branch_scope(user, target_user.sucursal_id)

    prev_snapshot = _model_to_dict(target_user, exclude={"password_hash"})
    target_user.activo = activo
    await db.flush()

    await log_audit(
        db=db,
        user=user,
        modulo="empresa",
        tipo_accion="CAMBIAR_ESTADO_USUARIO",
        entidad_nombre="usuario",
        entidad_id=target_user.id,
        descripcion_legible=(
            f"Usuario {target_user.email} {'activado' if activo else 'desactivado'}."
        ),
        datos_previos=prev_snapshot,
        datos_nuevos=_model_to_dict(target_user, exclude={"password_hash"}),
        sucursal_id=target_user.sucursal_id or user.sucursal_id,
        request=request,
    )
    await db.commit()
    invalidate_auth_context_cache(target_user.auth_user_id)
    await db.refresh(target_user)
    return _usuario_to_out(target_user, target_rol)


# =============================================================================
# 9. AUDITORÍA (Solo lectura estricta — RN-08)
# =============================================================================
def _resolve_auditoria_read_scope(
    user: AuthContext,
    requested_sucursal_id: UUID | None,
) -> UUID | None:
    if user.is_master_scope or (
        user.has_permission("auditoria", "VER_GLOBAL") and user.alcance == "GLOBAL"
    ):
        return requested_sucursal_id

    if user.has_permission("auditoria", "VER_SUCURSAL"):
        return resolve_branch_scope(user, requested_sucursal_id)

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Permiso insuficiente para consultar la bitácora de auditoría.",
    )


def _normalize_date_bound(
    bound: datetime | date | None, *, end_of_day: bool = False
) -> datetime | None:
    if bound is None:
        return None
    if isinstance(bound, datetime):
        if bound.tzinfo is None:
            return bound.replace(tzinfo=timezone.utc)
        return bound
    bound_time = time.max if end_of_day else time.min
    return datetime.combine(bound, bound_time, tzinfo=timezone.utc)


def _build_auditoria_filters(
    user: AuthContext,
    *,
    effective_sucursal_id: UUID | None,
    modulo: str | None,
    tipo_accion: str | None,
    usuario_id: UUID | None,
    desde: datetime | date | None,
    hasta: datetime | date | None,
    q: str | None,
) -> list[Any]:
    filters: list[Any] = [AuditoriaLog.empresa_id == user.empresa_id]
    if effective_sucursal_id is not None:
        filters.append(AuditoriaLog.sucursal_id == effective_sucursal_id)
    if modulo:
        filters.append(AuditoriaLog.modulo == modulo.strip())
    if tipo_accion:
        filters.append(AuditoriaLog.tipo_accion == tipo_accion.strip().upper())
    if usuario_id is not None:
        filters.append(AuditoriaLog.usuario_id == usuario_id)

    dt_desde = _normalize_date_bound(desde, end_of_day=False)
    dt_hasta = _normalize_date_bound(hasta, end_of_day=True)
    if dt_desde is not None:
        filters.append(AuditoriaLog.fecha >= dt_desde)
    if dt_hasta is not None:
        filters.append(AuditoriaLog.fecha <= dt_hasta)

    if q and q.strip():
        term = f"%{q.strip()}%"
        filters.append(
            or_(
                AuditoriaLog.descripcion_legible.ilike(term),
                AuditoriaLog.usuario_nombre.ilike(term),
                AuditoriaLog.entidad_nombre.ilike(term),
            )
        )
    return filters


async def list_auditoria_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    modulo: str | None = None,
    tipo_accion: str | None = None,
    usuario_id: UUID | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
    limit: int = 25,
    offset: int = 0,
) -> PaginatedResponse[AuditoriaLogOut]:
    effective_sucursal = _resolve_auditoria_read_scope(user, sucursal_id)
    filters = _build_auditoria_filters(
        user,
        effective_sucursal_id=effective_sucursal,
        modulo=modulo,
        tipo_accion=tipo_accion,
        usuario_id=usuario_id,
        desde=desde,
        hasta=hasta,
        q=q,
    )

    total = (
        await db.execute(
            select(func.count()).select_from(AuditoriaLog).where(*filters)
        )
    ).scalar_one()

    stmt: Select[tuple[AuditoriaLog]] = (
        select(AuditoriaLog)
        .where(and_(*filters))
        .order_by(AuditoriaLog.fecha.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = list((await db.execute(stmt)).scalars().all())

    can_inspect_json = user.has_permission("auditoria", "INSPECCIONAR_JSON")
    items: list[AuditoriaLogOut] = []
    for row in rows:
        item = AuditoriaLogOut.model_validate(row)
        if not can_inspect_json:
            item.datos_previos_json = None
            item.datos_nuevos_json = None
        items.append(item)

    return PaginatedResponse(items=items, total=total, limit=limit, offset=offset)


async def export_auditoria_csv_service(
    db: AsyncSession,
    user: AuthContext,
    *,
    sucursal_id: UUID | None = None,
    modulo: str | None = None,
    tipo_accion: str | None = None,
    usuario_id: UUID | None = None,
    desde: datetime | date | None = None,
    hasta: datetime | date | None = None,
    q: str | None = None,
) -> str:
    effective_sucursal = _resolve_auditoria_read_scope(user, sucursal_id)
    filters = _build_auditoria_filters(
        user,
        effective_sucursal_id=effective_sucursal,
        modulo=modulo,
        tipo_accion=tipo_accion,
        usuario_id=usuario_id,
        desde=desde,
        hasta=hasta,
        q=q,
    )

    stmt = (
        select(AuditoriaLog)
        .where(and_(*filters))
        .order_by(AuditoriaLog.fecha.desc())
        .limit(5000)
    )
    rows = list((await db.execute(stmt)).scalars().all())

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "id",
            "fecha",
            "sucursal_id",
            "usuario_id",
            "usuario_nombre",
            "rol_codigo",
            "modulo",
            "tipo_accion",
            "entidad_nombre",
            "entidad_id",
            "descripcion_legible",
            "ip_origen",
            "terminal_id",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                str(r.id),
                r.fecha.isoformat() if r.fecha else "",
                str(r.sucursal_id) if r.sucursal_id else "",
                str(r.usuario_id) if r.usuario_id else "",
                r.usuario_nombre,
                r.rol_codigo or "",
                r.modulo,
                r.tipo_accion,
                r.entidad_nombre or "",
                str(r.entidad_id) if r.entidad_id else "",
                r.descripcion_legible,
                r.ip_origen or "",
                r.terminal_id or "",
            ]
        )
    return buffer.getvalue()
