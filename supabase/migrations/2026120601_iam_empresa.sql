-- =============================================================================
-- ERSOFT v1.1.0 — Migración 01: Dominio 1 (IAM, Empresa, Series, Pagos y Auditoría)
-- Archivo: supabase/migrations/2026120601_iam_empresa.sql
-- Entidades (9):
--   1. tipo_documento      (Catálogo SUNAT 06 — sin RUS, RN-04)
--   2. unidad_medida       (Catálogo SUNAT 03 — NIU, KGM, MTR, LTR, ZZ)
--   3. empresa             (Single-Tenant Titular + Facturación Híbrida RN-06)
--   4. sucursal            (Multisede operativa)
--   5. rol                 (RBAC extensible 14 módulos + protección MASTER)
--   6. usuario             (FK nullable a auth.users para bootstrap inicial)
--   7. serie_comprobante   (Series NV01, B001, F001, Portal SOL E001/EB01)
--   8. metodo_pago         (Enrutamiento Caja vs Cuenta Corporativa vs Sede, RN-07)
--   9. auditoria_log       (Bitácora inmutable INSERT-only, RN-08 / RN-09)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. tipo_documento (Catálogo SUNAT 06 — Prohibido RUS según RN-04)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tipo_documento (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo VARCHAR(16) NOT NULL,
    codigo_sunat VARCHAR(4) NOT NULL,
    nombre VARCHAR(80) NOT NULL,
    longitud_exacta SMALLINT,
    longitud_min SMALLINT NOT NULL DEFAULT 0,
    longitud_max SMALLINT NOT NULL DEFAULT 20,
    solo_numerico BOOLEAN NOT NULL DEFAULT false,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tipo_documento_codigo UNIQUE (codigo),
    CONSTRAINT uq_tipo_documento_codigo_sunat UNIQUE (codigo_sunat),
    CONSTRAINT ck_tipo_documento_sin_rus CHECK (UPPER(BTRIM(codigo)) <> 'RUS'),
    CONSTRAINT ck_tipo_documento_codigo_sunat_valido CHECK (codigo_sunat IN ('1', '4', '6', '7', '-')),
    CONSTRAINT ck_tipo_documento_longitudes CHECK (
        longitud_min >= 0
        AND longitud_max >= longitud_min
        AND (longitud_exacta IS NULL OR (longitud_exacta >= longitud_min AND longitud_exacta <= longitud_max))
    )
);

-- -----------------------------------------------------------------------------
-- 2. unidad_medida (Catálogo SUNAT 03 — NIU, KGM, MTR, LTR, ZZ)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.unidad_medida (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo VARCHAR(10) NOT NULL,
    codigo_sunat VARCHAR(10) NOT NULL,
    nombre VARCHAR(80) NOT NULL,
    simbolo VARCHAR(12) NOT NULL,
    es_servicio BOOLEAN NOT NULL DEFAULT false,
    permite_decimales BOOLEAN NOT NULL DEFAULT false,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_unidad_medida_codigo UNIQUE (codigo),
    CONSTRAINT uq_unidad_medida_codigo_sunat UNIQUE (codigo_sunat),
    CONSTRAINT ck_unidad_medida_servicio_zz CHECK (
        (es_servicio = true AND codigo_sunat = 'ZZ' AND permite_decimales = false)
        OR (es_servicio = false AND codigo_sunat <> 'ZZ')
    )
);

-- -----------------------------------------------------------------------------
-- 3. empresa (Entidad Titular Single-Tenant + Configuración SUNAT / Nubefact)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.empresa (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tipo_documento_id UUID REFERENCES public.tipo_documento(id) ON DELETE RESTRICT,
    tipo_documento_codigo VARCHAR(16) NOT NULL DEFAULT 'RUC',
    numero_documento VARCHAR(15) NOT NULL,
    razon_social VARCHAR(120) NOT NULL,
    nombre_comercial VARCHAR(120),
    direccion VARCHAR(200) NOT NULL,
    distrito VARCHAR(80),
    provincia VARCHAR(80),
    departamento VARCHAR(80),
    ciudad VARCHAR(80),
    ubigeo CHAR(6) NOT NULL DEFAULT '150122',
    codigo_establecimiento CHAR(4) NOT NULL DEFAULT '0000',
    telefono VARCHAR(20),
    email VARCHAR(120),
    encargado VARCHAR(100),
    logo_url TEXT,
    qr_url TEXT,
    moneda_base CHAR(3) NOT NULL DEFAULT 'PEN',
    porcentaje_igv NUMERIC(5,2) NOT NULL DEFAULT 18.00,
    limite_cajas_simultaneas INTEGER NOT NULL DEFAULT 2,
    modo_facturacion VARCHAR(32) NOT NULL DEFAULT 'INTERNO_PRE_FORMALIZACION',
    nubefact_ruta_api TEXT,
    nubefact_token TEXT,
    formato_de_pdf VARCHAR(10) NOT NULL DEFAULT 'TICKET',
    enviar_automaticamente_a_la_sunat BOOLEAN NOT NULL DEFAULT true,
    enviar_automaticamente_al_cliente BOOLEAN NOT NULL DEFAULT false,
    usuario_sol_secundario VARCHAR(80),
    pie_factura TEXT,
    cuenta_bancaria_referencia VARCHAR(120),
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_empresa_numero_documento UNIQUE (numero_documento),
    CONSTRAINT ck_empresa_tipo_doc CHECK (tipo_documento_codigo IN ('DNI', 'CE', 'RUC')),
    CONSTRAINT ck_empresa_moneda CHECK (moneda_base IN ('PEN', 'USD')),
    CONSTRAINT ck_empresa_igv CHECK (porcentaje_igv >= 0 AND porcentaje_igv <= 100),
    CONSTRAINT ck_empresa_limite_cajas CHECK (limite_cajas_simultaneas >= 1),
    CONSTRAINT ck_empresa_modo_facturacion CHECK (
        modo_facturacion IN (
            'INTERNO_PRE_FORMALIZACION',
            'HIBRIDO_MANUAL_SOL',
            'NUBEFACT_DEMO',
            'NUBEFACT_PRODUCCION'
        )
    ),
    CONSTRAINT ck_empresa_formato_pdf CHECK (formato_de_pdf IN ('TICKET', 'A4', 'A5'))
);

-- -----------------------------------------------------------------------------
-- 4. sucursal (Sedes operativas de la empresa titular)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sucursal (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    codigo VARCHAR(20) NOT NULL,
    codigo_establecimiento_sunat CHAR(4) NOT NULL DEFAULT '0000',
    nombre VARCHAR(100) NOT NULL,
    direccion VARCHAR(200),
    distrito VARCHAR(80),
    ciudad VARCHAR(80),
    ubigeo CHAR(6),
    telefono VARCHAR(20),
    email VARCHAR(120),
    encargado VARCHAR(100),
    es_principal BOOLEAN NOT NULL DEFAULT false,
    limite_cajas INTEGER NOT NULL DEFAULT 2,
    activa BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_sucursal_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT uq_sucursal_empresa_nombre UNIQUE (empresa_id, nombre),
    CONSTRAINT ck_sucursal_limite_cajas CHECK (limite_cajas >= 1)
);

-- -----------------------------------------------------------------------------
-- 5. rol (RBAC Extensible de 14 módulos; MASTER único con alcance GLOBAL)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rol (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    codigo VARCHAR(50) NOT NULL,
    nombre VARCHAR(80) NOT NULL,
    descripcion TEXT,
    es_sistema BOOLEAN NOT NULL DEFAULT false,
    alcance VARCHAR(16) NOT NULL DEFAULT 'SUCURSAL',
    permisos_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_rol_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT ck_rol_alcance CHECK (alcance IN ('GLOBAL', 'SUCURSAL')),
    CONSTRAINT ck_rol_master_gobernanza CHECK (
        (codigo = 'MASTER' AND alcance = 'GLOBAL' AND es_sistema = true AND activo = true)
        OR (codigo <> 'MASTER' AND alcance = 'SUCURSAL')
    )
);

-- -----------------------------------------------------------------------------
-- 6. usuario (Operadores ERP vinculados opcionalmente a auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usuario (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    rol_id UUID NOT NULL REFERENCES public.rol(id) ON DELETE RESTRICT,
    tipo_documento_id UUID REFERENCES public.tipo_documento(id) ON DELETE RESTRICT,
    username VARCHAR(60) NOT NULL,
    email VARCHAR(120) NOT NULL,
    password_hash TEXT,
    nombres VARCHAR(100) NOT NULL,
    apellidos VARCHAR(100),
    numero_documento VARCHAR(20),
    telefono VARCHAR(20),
    es_master BOOLEAN NOT NULL DEFAULT false,
    activo BOOLEAN NOT NULL DEFAULT true,
    ultimo_acceso TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_usuario_auth_user_id UNIQUE (auth_user_id),
    CONSTRAINT uq_usuario_empresa_email UNIQUE (empresa_id, email),
    CONSTRAINT uq_usuario_empresa_username UNIQUE (empresa_id, username),
    CONSTRAINT ck_usuario_sucursal_operativa CHECK (es_master = true OR sucursal_id IS NOT NULL)
);

-- -----------------------------------------------------------------------------
-- 7. serie_comprobante (Series internas NV01, electrónicas F001/B001 y SOL E001/EB01)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.serie_comprobante (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE CASCADE,
    tipo_comprobante VARCHAR(24) NOT NULL,
    codigo_sunat_tipo VARCHAR(4) NOT NULL,
    tipo_nubefact SMALLINT,
    serie VARCHAR(8) NOT NULL,
    correlativo_actual INTEGER NOT NULL DEFAULT 0,
    es_contingencia_sol BOOLEAN NOT NULL DEFAULT false,
    activa BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_serie_comprobante_empresa_serie UNIQUE (empresa_id, serie),
    CONSTRAINT ck_serie_tipo_comprobante CHECK (
        tipo_comprobante IN ('NOTA_VENTA', 'BOLETA', 'FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO')
    ),
    CONSTRAINT ck_serie_codigo_sunat_tipo CHECK (
        codigo_sunat_tipo IN ('NV', '00', '01', '03', '07', '08')
    ),
    CONSTRAINT ck_serie_tipo_nubefact CHECK (tipo_nubefact IS NULL OR tipo_nubefact IN (1, 2, 3, 4)),
    CONSTRAINT ck_serie_correlativo_no_negativo CHECK (correlativo_actual >= 0)
);

-- -----------------------------------------------------------------------------
-- 8. metodo_pago (Enrutamiento de liquidez RN-07; FK a cuentas_financieras en Mig. 03)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.metodo_pago (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    codigo VARCHAR(30) NOT NULL,
    nombre VARCHAR(80) NOT NULL,
    tipo VARCHAR(20) NOT NULL,
    es_efectivo BOOLEAN NOT NULL DEFAULT false,
    requiere_referencia BOOLEAN NOT NULL DEFAULT false,
    comision_porcentaje NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    disponible_en_pos BOOLEAN NOT NULL DEFAULT true,
    disponible_en_tesoreria BOOLEAN NOT NULL DEFAULT true,
    modo_enrutamiento VARCHAR(30) NOT NULL,
    cuenta_corporativa_id UUID,
    mapeo_sucursales_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    qr_por_sucursal_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    qr_url TEXT,
    detalles_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    descripcion TEXT,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_metodo_pago_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT ck_metodo_pago_tipo CHECK (tipo IN ('cash', 'digital', 'bank', 'pos')),
    CONSTRAINT ck_metodo_pago_comision CHECK (comision_porcentaje >= 0 AND comision_porcentaje <= 100),
    CONSTRAINT ck_metodo_pago_modo_enrutamiento CHECK (
        modo_enrutamiento IN ('CAJA_TURNO_ACTIVA', 'CUENTA_CORPORATIVA', 'CUENTA_POR_SUCURSAL')
    ),
    CONSTRAINT ck_metodo_pago_coherencia_efectivo CHECK (
        (es_efectivo = true AND modo_enrutamiento = 'CAJA_TURNO_ACTIVA' AND cuenta_corporativa_id IS NULL)
        OR (es_efectivo = false AND modo_enrutamiento IN ('CUENTA_CORPORATIVA', 'CUENTA_POR_SUCURSAL'))
    )
);

-- -----------------------------------------------------------------------------
-- 9. auditoria_log (Bitácora inmutable INSERT-only con snapshot JSON, RN-08 / RN-09)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.auditoria_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    usuario_nombre VARCHAR(120) NOT NULL,
    rol_codigo VARCHAR(50),
    modulo VARCHAR(50) NOT NULL,
    tipo_accion VARCHAR(40) NOT NULL,
    entidad_nombre VARCHAR(60),
    entidad_id UUID,
    descripcion_legible TEXT NOT NULL,
    datos_previos_json JSONB,
    datos_nuevos_json JSONB,
    ip_origen VARCHAR(64),
    terminal_id VARCHAR(64),
    user_agent TEXT,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
