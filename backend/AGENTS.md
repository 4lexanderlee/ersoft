# ERSOFT v1.1.0 — Convenciones del Backend (`backend/`)

API REST modular asíncrona construida en **Python 3.11+ / FastAPI + SQLAlchemy 2.0 (Async) + asyncpg** conectada a **Supabase PostgreSQL 17** y **Supabase Auth**.

---

## 1. Estructura Modular por Dominios

```text
backend/
├── app/
│   ├── main.py                  # Lifespan async, CORS, /api/v1/health y montaje /api/v1
│   ├── core/
│   │   ├── config.py            # BaseSettings (pydantic-settings) y normalización DATABASE_URL
│   │   ├── database.py          # AsyncEngine optimizado para Supavisor + dependencia get_db()
│   │   ├── security.py          # Verificación JWT Supabase Auth, AuthContext, RBAC 14 módulos
│   │   └── audit.py             # Helper transaccional log_audit() con sanitización de secretos
│   └── modules/
│       └── iam_empresa/         # Dominio 1: Auth, Catálogos SUNAT, Empresa, Sedes, Series, Pagos, RBAC, Usuarios, Auditoría
│           ├── models.py        # Modelos ORM SQLAlchemy 2.0 alineados 1:1 con docs/database_schema.sql
│           ├── schemas.py       # Esquemas Pydantic v2 (entrada, salida, paginación y validaciones RN)
│           ├── service.py       # Lógica de negocio transaccional ACID + llamadas a log_audit()
│           └── router.py        # Endpoints FastAPI bajo /api/v1 con guardas require_permission()
├── scripts/
│   └── bootstrap_master.py      # Script idempotente de provisión del primer usuario MASTER
├── tests/                       # Suite pytest unitaria e integración sin contaminar datos reales
├── requirements.txt
└── .env.example
```

Cada nuevo dominio (`catalogo`, `logistica`, `pos_ventas`, `rendiciones_tesoreria`, `rendimiento`, `crm`, `agenda_calendario`, `facturacion_sunat`) debe seguir estrictamente la separación `models.py` / `schemas.py` / `service.py` / `router.py`.

---

## 2. Conexión PostgreSQL y Pool Supavisor (`core/database.py`)

- Supabase utiliza **Supavisor en modo Transaction Pooler (puerto 6543)**, el cual no soporta prepared statements persistentes por sesión.
- Es obligatorio mantener en `create_async_engine`:
  - `connect_args={"statement_cache_size": 0, "prepared_statement_cache_size": 0}`
  - `pool_pre_ping=True`
  - Pool acotado: `pool_size=5`, `max_overflow=10`
- Toda URL `postgres://` o `postgresql://` en `DATABASE_URL` se normaliza automáticamente a `postgresql+asyncpg://` en `Settings.async_database_url`.

---

## 3. Transacciones Atómicas ACID y Auditoría Inmutable (`RN-08`, `RN-09`)

- **Unicidad Transaccional:** Toda operación de escritura (creación, actualización, cambio de estado, eliminación permitida o transacción compuesta) debe ejecutarse en la misma sesión `AsyncSession` junto con `await log_audit(...)` antes de invocar un único `await db.commit()`.
- **`log_audit` nunca hace `commit` propio:** Inserta en `public.auditoria_log` y hace `flush()`, garantizando que si cualquier paso posterior falla, tanto el cambio de negocio como la traza de auditoría hagan `ROLLBACK` juntos.
- **Sanitización:** `log_audit` redacta recursivamente cualquier clave sensible (`nubefact_token`, `password`, `password_hash`, `access_token`, `refresh_token`, `secret`) como `"***REDACTED***"`.
- **Tablas `INSERT-only`:** Prohibido emitir `UPDATE` o `DELETE` sobre `auditoria_log` y `kardex_movimiento` (ni `DELETE` sobre `movimientos_tesoreria`). En `/api/v1/auditoria` solo existen endpoints `GET`.

---

## 4. Seguridad, Autenticación y Guardas RBAC (`core/security.py`)

1. **Supabase Auth JWT:** `get_current_user` extrae `Authorization: Bearer <token>`, valida el JWT contra Supabase Auth (`/auth/v1/user` / JWKS con caché en memoria) y carga el registro activo de `public.usuario` + `public.rol` (`usuario.activo = true` y `rol.activo = true`).
2. **Catálogo de 14 Módulos:** `require_permission(modulo, accion)` verifica `permisos_json[modulo][accion] is True` según `docs/rbac_matrix.json`. Si no cumple, responde `403 Forbidden`.
3. **Gobernanza de `MASTER`:**
   - `MASTER` es el único rol con `alcance = 'GLOBAL'` y acceso transversal a todas las sedes.
   - Está estrictamente prohibido editar, degradar, desactivar o eliminar el rol `MASTER` (`403 Forbidden`).
   - Ningún usuario no-`MASTER` puede asignar el rol `MASTER` ni modificar a un usuario `MASTER` (`403 Forbidden`).
4. **Aislamiento Multisucursal:** Todo endpoint que opere o filtre por sede debe invocar `resolve_branch_scope(user, requested_sucursal_id)`:
   - Para `MASTER`: respeta `requested_sucursal_id` (o `None` para vista consolidada global).
   - Para cualquier otro rol: fuerza `user.sucursal_id` y lanza `403 Forbidden` si solicita un `sucursal_id` ajeno.

---

## 5. Paginación Estándar (`RN-10`) y Reglas Tributarias (`RN-04`, `RN-06`, `RN-07`)

- **Paginación:** Todos los listados usan `limit: int = Query(25, ge=1, le=100)` y `offset: int = Query(0, ge=0)`.
- **Sin `RUS` (`RN-04`):** Prohibido aceptar `RUS` como tipo de documento en cualquier esquema o endpoint.
- **Facturación Híbrida (`RN-06`):** `PUT /api/v1/empresa` valida documento y credenciales PSE según los 4 niveles (`INTERNO_PRE_FORMALIZACION`, `HIBRIDO_MANUAL_SOL`, `NUBEFACT_DEMO`, `NUBEFACT_PRODUCCION`) y `GET /api/v1/empresa` jamás expone `nubefact_token` en claro (retorna `tiene_nubefact_token: bool`).
- **Métodos de Pago (`RN-07`):** `EFECTIVO` no puede eliminarse y es el único con `es_efectivo = true` y `modo_enrutamiento = 'CAJA_TURNO_ACTIVA'`.

---

## 6. Ejecución Local y Pruebas (`pytest`)

```bash
cd backend
python3 -m venv venv
./venv/bin/pip install -r requirements.txt

# Provisión idempotente del primer usuario MASTER
./venv/bin/python scripts/bootstrap_master.py

# Suite de pruebas automatizadas (no ensucia datos reales)
./venv/bin/pytest -v

# Levantar servidor de desarrollo
./venv/bin/uvicorn app.main:app --reload --port 8000
```
## 7. REGLA OBLIGATORIA
-Mantener pool_recycle=300 (prohibido pool_pre_ping=True), reutilizar http_client compartido del lifespan, proteger endpoints con get_current_user / require_permission (beneficiándose del JWKS local y caché de AuthContext), evitar queries N+1 usando JOIN/agregaciones SQL y respetar paginación limit=25 (máx. 100).