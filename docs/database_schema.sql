-- =============================================================================
-- ERSOFT v1.1.0 — Esquema Relacional Consolidado (PostgreSQL 17 / Supabase)
-- Archivo: docs/database_schema.sql
-- Sincronizado 1:1 con supabase/migrations/2026120601..2026120604
-- =============================================================================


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
    sexo VARCHAR(20) NOT NULL DEFAULT 'Masculino',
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
    CONSTRAINT ck_usuario_sexo CHECK (sexo IN ('Masculino', 'Femenino')),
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


-- =============================================================================
-- ERSOFT v1.1.0 — Migración 02: Dominio 2 (Catálogo, Variantes, Almacenes y Kardex)
-- Archivo: supabase/migrations/2026120602_catalogo_logistica.sql
-- Entidades (10):
--   10. almacen            (Almacenes físicos por sucursal)
--   11. lote               (Lotes y campañas por almacén)
--   12. categoria_nodo     (Árbol jerárquico 3 niveles: FAMILIA, CATEGORIA, SUBCATEGORIA)
--   13. producto           (Catálogo de bienes tangibles + códigos SUNAT/IGV)
--   14. producto_variante  (Matriz talla/color/SKU hijo)
--   15. servicio           (Ítems intangibles unidad ZZ — nunca tocan Kardex, RN-03)
--   16. inventario         (Existencias físicas y costo promedio por almacén/lote/variante)
--   17. traspaso           (Transferencias de stock entre almacenes/lotes/sedes)
--   18. detalle_traspaso   (Líneas de producto/variante traspasadas)
--   19. kardex_movimiento  (Libro mayor físico y valorizado INSERT-only, RN-01 / RN-08)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 10. almacen
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.almacen (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    codigo VARCHAR(24) NOT NULL,
    nombre VARCHAR(100) NOT NULL,
    direccion VARCHAR(200),
    descripcion TEXT,
    es_principal BOOLEAN NOT NULL DEFAULT false,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_almacen_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT uq_almacen_sucursal_nombre UNIQUE (sucursal_id, nombre)
);

-- -----------------------------------------------------------------------------
-- 11. lote
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lote (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    almacen_id UUID NOT NULL REFERENCES public.almacen(id) ON DELETE RESTRICT,
    codigo VARCHAR(40) NOT NULL,
    nombre VARCHAR(120) NOT NULL,
    fecha_ingreso DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_vencimiento DATE,
    estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVO',
    observaciones TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_lote_almacen_codigo UNIQUE (almacen_id, codigo),
    CONSTRAINT ck_lote_estado CHECK (estado IN ('ACTIVO', 'CERRADO', 'AGOTADO', 'VENCIDO')),
    CONSTRAINT ck_lote_fechas CHECK (fecha_vencimiento IS NULL OR fecha_vencimiento >= fecha_ingreso)
);

-- -----------------------------------------------------------------------------
-- 12. categoria_nodo (Árbol de 3 niveles: FAMILIA -> CATEGORIA -> SUBCATEGORIA)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categoria_nodo (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    parent_id UUID REFERENCES public.categoria_nodo(id) ON DELETE RESTRICT,
    nivel VARCHAR(16) NOT NULL,
    codigo VARCHAR(40),
    nombre VARCHAR(100) NOT NULL,
    descripcion TEXT,
    orden INTEGER NOT NULL DEFAULT 0,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_categoria_nodo_nivel CHECK (nivel IN ('FAMILIA', 'CATEGORIA', 'SUBCATEGORIA')),
    CONSTRAINT ck_categoria_nodo_jerarquia CHECK (
        (nivel = 'FAMILIA' AND parent_id IS NULL)
        OR (nivel IN ('CATEGORIA', 'SUBCATEGORIA') AND parent_id IS NOT NULL AND parent_id <> id)
    ),
    CONSTRAINT uq_categoria_nodo_sibling UNIQUE NULLS NOT DISTINCT (empresa_id, parent_id, nivel, nombre)
);

-- -----------------------------------------------------------------------------
-- 13. producto
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.producto (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    unidad_medida_id UUID NOT NULL REFERENCES public.unidad_medida(id) ON DELETE RESTRICT,
    familia_id UUID REFERENCES public.categoria_nodo(id) ON DELETE SET NULL,
    categoria_id UUID REFERENCES public.categoria_nodo(id) ON DELETE SET NULL,
    subcategoria_id UUID REFERENCES public.categoria_nodo(id) ON DELETE SET NULL,
    sku VARCHAR(60) NOT NULL,
    codigo_barras VARCHAR(60),
    codigo_producto_sunat VARCHAR(20),
    nombre VARCHAR(160) NOT NULL,
    descripcion TEXT,
    tipo_producto VARCHAR(20) NOT NULL DEFAULT 'ESTANDAR',
    codigo_afectacion_igv VARCHAR(4) NOT NULL DEFAULT '10',
    tipo_igv_nubefact SMALLINT NOT NULL DEFAULT 1,
    permite_decimales BOOLEAN NOT NULL DEFAULT false,
    precio_venta NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    costo_compra NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    costo_promedio NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    stock_minimo NUMERIC(12,3) NOT NULL DEFAULT 0.000,
    atributos_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    imagen_url TEXT,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_producto_empresa_sku UNIQUE (empresa_id, sku),
    CONSTRAINT ck_producto_tipo CHECK (tipo_producto IN ('ESTANDAR', 'VARIANTES')),
    CONSTRAINT ck_producto_afectacion_igv CHECK (codigo_afectacion_igv IN ('10', '20', '30')),
    CONSTRAINT ck_producto_tipo_igv_nubefact CHECK (tipo_igv_nubefact IN (1, 8, 9)),
    CONSTRAINT ck_producto_montos_no_negativos CHECK (
        precio_venta >= 0 AND costo_compra >= 0 AND costo_promedio >= 0 AND stock_minimo >= 0
    )
);

-- -----------------------------------------------------------------------------
-- 14. producto_variante
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.producto_variante (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    producto_id UUID NOT NULL REFERENCES public.producto(id) ON DELETE CASCADE,
    sku VARCHAR(60) NOT NULL,
    codigo_barras VARCHAR(60),
    talla VARCHAR(30),
    color VARCHAR(40),
    nombre_variante VARCHAR(120),
    atributos_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    precio_venta NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    costo_compra NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_producto_variante_empresa_sku UNIQUE (empresa_id, sku),
    CONSTRAINT ck_producto_variante_montos CHECK (precio_venta >= 0 AND costo_compra >= 0)
);

-- -----------------------------------------------------------------------------
-- 15. servicio (RN-03: Unidad SUNAT ZZ, no descuenta inventario ni toca Kardex)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.servicio (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    unidad_medida_id UUID NOT NULL REFERENCES public.unidad_medida(id) ON DELETE RESTRICT,
    familia_id UUID REFERENCES public.categoria_nodo(id) ON DELETE SET NULL,
    categoria_id UUID REFERENCES public.categoria_nodo(id) ON DELETE SET NULL,
    codigo VARCHAR(40) NOT NULL,
    codigo_sunat_unidad VARCHAR(4) NOT NULL DEFAULT 'ZZ',
    codigo_afectacion_igv VARCHAR(4) NOT NULL DEFAULT '10',
    tipo_igv_nubefact SMALLINT NOT NULL DEFAULT 1,
    nombre VARCHAR(160) NOT NULL,
    descripcion TEXT,
    precio_venta NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    costo_referencial NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    duracion_estimada_min INTEGER,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_servicio_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT ck_servicio_unidad_zz CHECK (codigo_sunat_unidad = 'ZZ'),
    CONSTRAINT ck_servicio_afectacion_igv CHECK (codigo_afectacion_igv IN ('10', '20', '30')),
    CONSTRAINT ck_servicio_tipo_igv_nubefact CHECK (tipo_igv_nubefact IN (1, 8, 9)),
    CONSTRAINT ck_servicio_montos CHECK (
        precio_venta >= 0
        AND costo_referencial >= 0
        AND (duracion_estimada_min IS NULL OR duracion_estimada_min > 0)
    )
);

-- -----------------------------------------------------------------------------
-- 16. inventario (Saldos actuales por almacén, lote y producto/variante)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventario (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    almacen_id UUID NOT NULL REFERENCES public.almacen(id) ON DELETE RESTRICT,
    lote_id UUID REFERENCES public.lote(id) ON DELETE RESTRICT,
    producto_id UUID NOT NULL REFERENCES public.producto(id) ON DELETE RESTRICT,
    variante_id UUID REFERENCES public.producto_variante(id) ON DELETE RESTRICT,
    stock_actual NUMERIC(14,3) NOT NULL DEFAULT 0.000,
    stock_comprometido NUMERIC(14,3) NOT NULL DEFAULT 0.000,
    costo_promedio NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    ubicacion_fisica VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_inventario_posicion UNIQUE NULLS NOT DISTINCT (almacen_id, lote_id, producto_id, variante_id),
    CONSTRAINT ck_inventario_cantidades CHECK (
        stock_actual >= 0 AND stock_comprometido >= 0 AND costo_promedio >= 0
    )
);

-- -----------------------------------------------------------------------------
-- 17. traspaso (Cabecera de transferencia logística entre almacenes/lotes/sedes)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.traspaso (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    codigo VARCHAR(40) NOT NULL,
    sucursal_origen_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    almacen_origen_id UUID NOT NULL REFERENCES public.almacen(id) ON DELETE RESTRICT,
    lote_origen_id UUID REFERENCES public.lote(id) ON DELETE RESTRICT,
    sucursal_destino_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    almacen_destino_id UUID NOT NULL REFERENCES public.almacen(id) ON DELETE RESTRICT,
    lote_destino_id UUID REFERENCES public.lote(id) ON DELETE RESTRICT,
    usuario_envia_id UUID NOT NULL REFERENCES public.usuario(id) ON DELETE RESTRICT,
    usuario_resuelve_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE',
    observacion TEXT,
    motivo_rechazo TEXT,
    fecha_envio TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fecha_resolucion TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_traspaso_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT ck_traspaso_estado CHECK (estado IN ('PENDIENTE', 'ACEPTADO', 'RECHAZADO', 'ANULADO')),
    CONSTRAINT ck_traspaso_origen_destino_distinto CHECK (
        almacen_origen_id <> almacen_destino_id
        OR COALESCE(lote_origen_id, '00000000-0000-0000-0000-000000000000'::uuid)
           <> COALESCE(lote_destino_id, '00000000-0000-0000-0000-000000000000'::uuid)
    )
);

-- -----------------------------------------------------------------------------
-- 18. detalle_traspaso
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.detalle_traspaso (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    traspaso_id UUID NOT NULL REFERENCES public.traspaso(id) ON DELETE CASCADE,
    producto_id UUID NOT NULL REFERENCES public.producto(id) ON DELETE RESTRICT,
    variante_id UUID REFERENCES public.producto_variante(id) ON DELETE RESTRICT,
    cantidad NUMERIC(14,3) NOT NULL,
    costo_unitario NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    costo_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_detalle_traspaso_item UNIQUE NULLS NOT DISTINCT (traspaso_id, producto_id, variante_id),
    CONSTRAINT ck_detalle_traspaso_montos CHECK (cantidad > 0 AND costo_unitario >= 0 AND costo_total >= 0)
);

-- -----------------------------------------------------------------------------
-- 19. kardex_movimiento (INSERT-only estricto, RN-01 / RN-03 / RN-08)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kardex_movimiento (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    almacen_id UUID NOT NULL REFERENCES public.almacen(id) ON DELETE RESTRICT,
    lote_id UUID REFERENCES public.lote(id) ON DELETE RESTRICT,
    producto_id UUID NOT NULL REFERENCES public.producto(id) ON DELETE RESTRICT,
    variante_id UUID REFERENCES public.producto_variante(id) ON DELETE RESTRICT,
    traspaso_id UUID REFERENCES public.traspaso(id) ON DELETE RESTRICT,
    venta_id UUID,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    tipo_movimiento VARCHAR(32) NOT NULL,
    cantidad NUMERIC(14,3) NOT NULL,
    saldo_fisico NUMERIC(14,3) NOT NULL,
    costo_unitario NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    costo_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    costo_promedio_ponderado NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    saldo_valorizado NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    documento_referencia VARCHAR(80),
    motivo TEXT NOT NULL,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_kardex_tipo_movimiento CHECK (
        tipo_movimiento IN (
            'INVENTARIO_INICIAL',
            'COMPRA_ENTRADA',
            'VENTA_SALIDA',
            'ANULACION_VENTA_ENTRADA',
            'TRASPASO_SALIDA',
            'TRASPASO_ENTRADA',
            'AJUSTE_POSITIVO',
            'AJUSTE_NEGATIVO',
            'MERMA'
        )
    ),
    CONSTRAINT ck_kardex_cantidad_no_cero CHECK (cantidad <> 0),
    CONSTRAINT ck_kardex_saldos_no_negativos CHECK (
        saldo_fisico >= 0 AND costo_unitario >= 0 AND costo_total >= 0
        AND costo_promedio_ponderado >= 0 AND saldo_valorizado >= 0
    )
);


-- =============================================================================
-- ERSOFT v1.1.0 — Migración 03: Dominios 3, 4 y 5 (POS/Ventas, Tesorería y CRM)
-- Archivo: supabase/migrations/2026120603_pos_tesoreria_crm.sql
-- Entidades (14):
--   20. promocion                    (Reglas comerciales y campañas)
--   21. cliente                      (Padrón comercial DNI/CE/RUC/Pasaporte/Varios)
--   22. proveedor                    (Acreedores comerciales)
--   23. caja_sesion                  (Turnos de caja y custodia de efectivo RN-07)
--   24. venta                        (Comprobantes NV / SOL / Nubefact CPE RN-02, RN-05, RN-06)
--   25. detalle_venta                (Ítems vendidos con desglose IGV y snapshot de costo)
--   26. balance_inicial              (Patrimonio de apertura RN-01, nunca ingreso)
--   27. cuentas_financieras          (Cuentas corporativas y por sucursal)
--   28. movimientos_tesoreria        (Libro mayor financiero INSERT-only salvo conciliación)
--   29. cuenta_cobrar_pagar          (Cartera CxC y obligaciones CxP)
--   30. movimiento_cuenta_rendicion  (Amortizaciones CxC/CxP y Rendiciones de Gastos)
--   31. crm_oportunidad              (Embudo comercial B2B/B2C)
--   32. crm_seguimiento              (Bitácora de interacciones CRM)
--   33. calendario_evento            (Agenda operativa global y por sucursal)
-- + Enlace de FKs diferidos:
--   - metodo_pago.cuenta_corporativa_id -> cuentas_financieras(id)
--   - kardex_movimiento.venta_id        -> venta(id)
--   - venta.oportunidad_origen_id       -> crm_oportunidad(id)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 20. promocion
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.promocion (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE CASCADE,
    producto_id UUID REFERENCES public.producto(id) ON DELETE CASCADE,
    servicio_id UUID REFERENCES public.servicio(id) ON DELETE CASCADE,
    categoria_nodo_id UUID REFERENCES public.categoria_nodo(id) ON DELETE CASCADE,
    codigo VARCHAR(40),
    nombre VARCHAR(120) NOT NULL,
    descripcion TEXT,
    tipo VARCHAR(24) NOT NULL DEFAULT 'PORCENTAJE',
    valor_tipo VARCHAR(10) NOT NULL DEFAULT '%',
    valor NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    aplica_a VARCHAR(24) NOT NULL DEFAULT 'CATALOGO',
    compra_minima NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    reglas_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    prioridad INTEGER NOT NULL DEFAULT 0,
    vigencia_desde DATE NOT NULL DEFAULT CURRENT_DATE,
    vigencia_hasta DATE,
    activa BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_promocion_tipo CHECK (
        tipo IN ('PORCENTAJE', 'MONTO_FIJO', 'CANTIDAD_XY', 'COMBO', 'CUPON', 'PRODUCTO', 'CARRITO')
    ),
    CONSTRAINT ck_promocion_valor_tipo CHECK (valor_tipo IN ('%', 'MONTO', 'NXM')),
    CONSTRAINT ck_promocion_aplica_a CHECK (
        aplica_a IN ('CATALOGO', 'FAMILIA', 'CATEGORIA', 'PRODUCTO', 'SERVICIO')
    ),
    CONSTRAINT ck_promocion_valores CHECK (
        valor >= 0
        AND compra_minima >= 0
        AND (vigencia_hasta IS NULL OR vigencia_hasta >= vigencia_desde)
    )
);

-- -----------------------------------------------------------------------------
-- 21. cliente (RN-04: sin RUS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cliente (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    tipo_documento_id UUID NOT NULL REFERENCES public.tipo_documento(id) ON DELETE RESTRICT,
    numero_documento VARCHAR(20) NOT NULL,
    nombres_razon_social VARCHAR(180) NOT NULL,
    apellidos_nombre_comercial VARCHAR(180),
    direccion VARCHAR(220),
    ubigeo CHAR(6),
    email VARCHAR(120),
    telefono VARCHAR(25),
    segmento VARCHAR(30) NOT NULL DEFAULT 'NUEVO',
    limite_credito NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cliente_empresa_doc UNIQUE (empresa_id, tipo_documento_id, numero_documento),
    CONSTRAINT ck_cliente_segmento CHECK (
        segmento IN (
            'VIP',
            'MAYORISTA',
            'FRECUENTE',
            'NUEVO',
            'CORPORATIVO',
            'MOROSO_RIESGO',
            'INACTIVO',
            'ESPECIAL_CAMPANA'
        )
    ),
    CONSTRAINT ck_cliente_limite_credito CHECK (limite_credito >= 0)
);

-- -----------------------------------------------------------------------------
-- 22. proveedor
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.proveedor (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE SET NULL,
    tipo_documento_id UUID NOT NULL REFERENCES public.tipo_documento(id) ON DELETE RESTRICT,
    numero_documento VARCHAR(20) NOT NULL,
    razon_social VARCHAR(180) NOT NULL,
    nombre_comercial VARCHAR(180),
    contacto_nombre VARCHAR(120),
    direccion VARCHAR(220),
    telefono VARCHAR(25),
    email VARCHAR(120),
    cuenta_bancaria VARCHAR(100),
    cci VARCHAR(40),
    activo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_proveedor_empresa_doc UNIQUE (empresa_id, tipo_documento_id, numero_documento)
);

-- -----------------------------------------------------------------------------
-- 23. caja_sesion (RN-01, RN-07: único contenedor operativo de efectivo de turno)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.caja_sesion (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    usuario_id UUID NOT NULL REFERENCES public.usuario(id) ON DELETE RESTRICT,
    usuario_cierre_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    codigo_turno VARCHAR(40),
    estado VARCHAR(20) NOT NULL DEFAULT 'ABIERTA',
    terminal_id VARCHAR(80) NOT NULL,
    ip_apertura VARCHAR(64),
    navegador_so VARCHAR(120),
    terminal_cierre_id VARCHAR(80),
    ip_cierre VARCHAR(64),
    monto_apertura NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_ventas_efectivo NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_ingresos_manuales NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_egresos_manuales NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    monto_esperado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    monto_cierre_fisico NUMERIC(12,2),
    diferencia_arqueo NUMERIC(12,2),
    movimientos_caja_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    observaciones TEXT,
    fecha_apertura TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fecha_cierre TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_caja_sesion_estado CHECK (estado IN ('ABIERTA', 'CERRADA', 'BLOQUEADA')),
    CONSTRAINT ck_caja_sesion_montos CHECK (
        monto_apertura >= 0
        AND total_ventas_efectivo >= 0
        AND total_ingresos_manuales >= 0
        AND total_egresos_manuales >= 0
        AND (monto_cierre_fisico IS NULL OR monto_cierre_fisico >= 0)
    )
);

-- -----------------------------------------------------------------------------
-- 24. venta (RN-02 IGV 18%, RN-05 Reglas SUNAT, RN-06 Facturación Híbrida Progresiva)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.venta (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    caja_sesion_id UUID REFERENCES public.caja_sesion(id) ON DELETE RESTRICT,
    usuario_id UUID NOT NULL REFERENCES public.usuario(id) ON DELETE RESTRICT,
    cliente_id UUID REFERENCES public.cliente(id) ON DELETE RESTRICT,
    serie_comprobante_id UUID NOT NULL REFERENCES public.serie_comprobante(id) ON DELETE RESTRICT,
    metodo_pago_id UUID REFERENCES public.metodo_pago(id) ON DELETE RESTRICT,
    oportunidad_origen_id UUID,
    anulado_por_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    tipo_comprobante VARCHAR(24) NOT NULL,
    serie VARCHAR(8) NOT NULL,
    correlativo INTEGER NOT NULL,
    numero_comprobante VARCHAR(24) NOT NULL,
    condicion_pago VARCHAR(16) NOT NULL DEFAULT 'CONTADO',
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    tipo_cambio NUMERIC(10,4) NOT NULL DEFAULT 1.0000,
    importe_bruto NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    descuento_total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    subtotal_sin_igv NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    porcentaje_igv NUMERIC(5,2) NOT NULL DEFAULT 18.00,
    igv_total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    adelanto_pagado NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    referencia_pago VARCHAR(100),
    pagos_detalle_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    venta_al_credito_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    canal_emision VARCHAR(24) NOT NULL DEFAULT 'INTERNO_NV',
    comprobante_externo_sunat VARCHAR(40),
    estado_venta VARCHAR(20) NOT NULL DEFAULT 'EMITIDA',
    estado_sunat VARCHAR(24) NOT NULL DEFAULT 'NO_APLICA',
    aceptada_por_sunat BOOLEAN,
    sunat_responsecode VARCHAR(16),
    sunat_description TEXT,
    codigo_error_nubefact SMALLINT,
    hash_cpe TEXT,
    cadena_qr TEXT,
    enlace_nubefact TEXT,
    enlace_pdf TEXT,
    enlace_xml TEXT,
    enlace_cdr TEXT,
    motivo_anulacion TEXT,
    fecha_anulacion TIMESTAMPTZ,
    observaciones TEXT,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_venta_empresa_serie_correlativo UNIQUE (empresa_id, serie, correlativo),
    CONSTRAINT ck_venta_correlativo CHECK (correlativo > 0),
    CONSTRAINT ck_venta_tipo_comprobante CHECK (
        tipo_comprobante IN ('NOTA_VENTA', 'BOLETA', 'FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO')
    ),
    CONSTRAINT ck_venta_condicion_pago CHECK (condicion_pago IN ('CONTADO', 'CREDITO')),
    CONSTRAINT ck_venta_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_venta_tipo_cambio CHECK (tipo_cambio > 0),
    CONSTRAINT ck_venta_canal_emision CHECK (
        canal_emision IN ('INTERNO_NV', 'PORTAL_SOL_MANUAL', 'NUBEFACT_API')
    ),
    CONSTRAINT ck_venta_estado_venta CHECK (estado_venta IN ('EMITIDA', 'ANULADA')),
    CONSTRAINT ck_venta_estado_sunat CHECK (
        estado_sunat IN (
            'NO_APLICA',
            'PENDIENTE_SOL',
            'EMITIDO_MANUAL_SOL',
            'MANUAL_SOL',
            'PENDIENTE',
            'ACEPTADO',
            'OBSERVADO',
            'RECHAZADO',
            'BAJA_COMUNICADA'
        )
    ),
    CONSTRAINT ck_venta_montos_no_negativos CHECK (
        importe_bruto >= 0
        AND descuento_total >= 0
        AND subtotal_sin_igv >= 0
        AND igv_total >= 0
        AND total >= 0
        AND adelanto_pagado >= 0
    ),
    CONSTRAINT ck_venta_cuadre_igv CHECK (ROUND(subtotal_sin_igv + igv_total, 2) = ROUND(total, 2))
);

-- -----------------------------------------------------------------------------
-- 25. detalle_venta
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.detalle_venta (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    venta_id UUID NOT NULL REFERENCES public.venta(id) ON DELETE CASCADE,
    tipo_item VARCHAR(16) NOT NULL,
    producto_id UUID REFERENCES public.producto(id) ON DELETE RESTRICT,
    variante_id UUID REFERENCES public.producto_variante(id) ON DELETE RESTRICT,
    servicio_id UUID REFERENCES public.servicio(id) ON DELETE RESTRICT,
    almacen_id UUID REFERENCES public.almacen(id) ON DELETE RESTRICT,
    lote_id UUID REFERENCES public.lote(id) ON DELETE RESTRICT,
    promocion_id UUID REFERENCES public.promocion(id) ON DELETE SET NULL,
    unidad_medida_sunat VARCHAR(10) NOT NULL DEFAULT 'NIU',
    codigo_item VARCHAR(60),
    descripcion VARCHAR(250) NOT NULL,
    codigo_afectacion_igv VARCHAR(4) NOT NULL DEFAULT '10',
    tipo_igv_nubefact SMALLINT NOT NULL DEFAULT 1,
    cantidad NUMERIC(14,3) NOT NULL,
    valor_unitario_sin_igv NUMERIC(12,4) NOT NULL,
    precio_unitario_con_igv NUMERIC(12,4) NOT NULL,
    descuento_linea NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    subtotal_sin_igv NUMERIC(12,2) NOT NULL,
    igv_linea NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_linea NUMERIC(12,2) NOT NULL,
    costo_unitario_snapshot NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_detalle_venta_tipo_item CHECK (
        (tipo_item = 'PRODUCTO' AND producto_id IS NOT NULL AND servicio_id IS NULL AND unidad_medida_sunat <> 'ZZ')
        OR (tipo_item = 'SERVICIO' AND servicio_id IS NOT NULL AND producto_id IS NULL AND variante_id IS NULL AND unidad_medida_sunat = 'ZZ')
    ),
    CONSTRAINT ck_detalle_venta_montos CHECK (
        cantidad > 0
        AND valor_unitario_sin_igv >= 0
        AND precio_unitario_con_igv >= 0
        AND descuento_linea >= 0
        AND subtotal_sin_igv >= 0
        AND igv_linea >= 0
        AND total_linea >= 0
        AND costo_unitario_snapshot >= 0
        AND ROUND(subtotal_sin_igv + igv_linea, 2) = ROUND(total_linea, 2)
    )
);

-- -----------------------------------------------------------------------------
-- 26. balance_inicial (RN-01: Patrimonio inicial, jamás se computa como venta)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.balance_inicial (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    lote_referencia_id UUID REFERENCES public.lote(id) ON DELETE SET NULL,
    tipo VARCHAR(30) NOT NULL,
    concepto VARCHAR(220) NOT NULL,
    referencia VARCHAR(120),
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    monto NUMERIC(14,2) NOT NULL,
    fecha DATE NOT NULL DEFAULT CURRENT_DATE,
    observaciones TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_balance_inicial_tipo CHECK (
        tipo IN ('CAPITAL_CAJA', 'CAPITAL_BANCO', 'INVENTARIO_APERTURA', 'INVENTARIO_INICIAL', 'PATRIMONIO_OTRO')
    ),
    CONSTRAINT ck_balance_inicial_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_balance_inicial_monto CHECK (monto >= 0)
);

-- -----------------------------------------------------------------------------
-- 27. cuentas_financieras (Tesorería Multisucursal: Corporativas y por Sede)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cuentas_financieras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    es_corporativa BOOLEAN NOT NULL DEFAULT false,
    codigo VARCHAR(30),
    nombre VARCHAR(120) NOT NULL,
    tipo_cuenta VARCHAR(24) NOT NULL,
    entidad VARCHAR(80),
    numero_referencia VARCHAR(80),
    cci VARCHAR(40),
    titular VARCHAR(120),
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    saldo_inicial NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    saldo_actual NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    permite_sobregiro BOOLEAN NOT NULL DEFAULT false,
    activa BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cuentas_financieras_alcance_nombre UNIQUE NULLS NOT DISTINCT (empresa_id, sucursal_id, nombre),
    CONSTRAINT ck_cuentas_financieras_tipo CHECK (
        tipo_cuenta IN ('EFECTIVO', 'BANCO', 'BILLETERA_DIGITAL', 'PASARELA_POS')
    ),
    CONSTRAINT ck_cuentas_financieras_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_cuentas_financieras_corporativa_sucursal CHECK (
        (es_corporativa = true AND sucursal_id IS NULL)
        OR (es_corporativa = false AND sucursal_id IS NOT NULL)
    ),
    CONSTRAINT ck_cuentas_financieras_saldos CHECK (
        saldo_inicial >= 0 AND (permite_sobregiro = true OR saldo_actual >= 0)
    )
);

-- -----------------------------------------------------------------------------
-- 28. movimientos_tesoreria (INSERT-only salvo estado_conciliacion, RN-07 / RN-08)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.movimientos_tesoreria (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    cuenta_id UUID NOT NULL REFERENCES public.cuentas_financieras(id) ON DELETE RESTRICT,
    metodo_pago_id UUID REFERENCES public.metodo_pago(id) ON DELETE RESTRICT,
    caja_sesion_id UUID REFERENCES public.caja_sesion(id) ON DELETE RESTRICT,
    venta_id UUID REFERENCES public.venta(id) ON DELETE RESTRICT,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    conciliado_por_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    transferencia_ref_id UUID REFERENCES public.movimientos_tesoreria(id) ON DELETE RESTRICT,
    tipo VARCHAR(28) NOT NULL,
    origen_modulo VARCHAR(24) NOT NULL,
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    monto NUMERIC(14,2) NOT NULL,
    saldo_anterior NUMERIC(14,2) NOT NULL,
    saldo_posterior NUMERIC(14,2) NOT NULL,
    referencia_documento VARCHAR(100),
    concepto VARCHAR(240) NOT NULL,
    estado_conciliacion VARCHAR(20) NOT NULL DEFAULT 'POR_CONCILIAR',
    fecha_conciliacion TIMESTAMPTZ,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_movimientos_tesoreria_tipo CHECK (
        tipo IN ('INGRESO', 'EGRESO', 'TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SALIDA', 'APERTURA')
    ),
    CONSTRAINT ck_movimientos_tesoreria_origen CHECK (
        origen_modulo IN ('CXC', 'CXP', 'RENDICION', 'CAJA', 'VENTA', 'TRANSFERENCIA', 'APERTURA')
    ),
    CONSTRAINT ck_movimientos_tesoreria_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_movimientos_tesoreria_monto CHECK (monto > 0),
    CONSTRAINT ck_movimientos_tesoreria_conciliacion CHECK (
        estado_conciliacion IN ('POR_CONCILIAR', 'CONCILIADO')
    )
);

-- -----------------------------------------------------------------------------
-- 29. cuenta_cobrar_pagar (Cartera CxC y obligaciones CxP)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cuenta_cobrar_pagar (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    venta_id UUID REFERENCES public.venta(id) ON DELETE RESTRICT,
    cliente_id UUID REFERENCES public.cliente(id) ON DELETE RESTRICT,
    proveedor_id UUID REFERENCES public.proveedor(id) ON DELETE RESTRICT,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    tipo VARCHAR(16) NOT NULL,
    tercero_nombre VARCHAR(180) NOT NULL,
    tercero_documento VARCHAR(25),
    comprobante_referencia VARCHAR(60),
    concepto VARCHAR(240) NOT NULL,
    tiene_credito_fiscal_igv BOOLEAN NOT NULL DEFAULT false,
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    monto_total NUMERIC(14,2) NOT NULL,
    subtotal_sin_igv NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    igv_monto NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    monto_pagado NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    saldo_pendiente NUMERIC(14,2) NOT NULL,
    cuotas_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE',
    fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_vencimiento DATE NOT NULL,
    observaciones TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_cxc_cxp_tipo CHECK (tipo IN ('POR_COBRAR', 'POR_PAGAR')),
    CONSTRAINT ck_cxc_cxp_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_cxc_cxp_estado CHECK (estado IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'VENCIDO', 'ANULADO')),
    CONSTRAINT ck_cxc_cxp_montos CHECK (
        monto_total > 0
        AND subtotal_sin_igv >= 0
        AND igv_monto >= 0
        AND monto_pagado >= 0
        AND saldo_pendiente >= 0
        AND ROUND(monto_pagado + saldo_pendiente, 2) = ROUND(monto_total, 2)
    ),
    CONSTRAINT ck_cxc_cxp_fechas CHECK (fecha_vencimiento >= fecha_emision)
);

-- -----------------------------------------------------------------------------
-- 30. movimiento_cuenta_rendicion (Abonos CxC, Pagos CxP y Rendiciones de Gastos)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.movimiento_cuenta_rendicion (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    tipo_registro VARCHAR(24) NOT NULL,
    cuenta_cobrar_pagar_id UUID REFERENCES public.cuenta_cobrar_pagar(id) ON DELETE RESTRICT,
    cuenta_financiera_id UUID REFERENCES public.cuentas_financieras(id) ON DELETE RESTRICT,
    movimiento_tesoreria_id UUID REFERENCES public.movimientos_tesoreria(id) ON DELETE RESTRICT,
    caja_sesion_id UUID REFERENCES public.caja_sesion(id) ON DELETE RESTRICT,
    metodo_pago_id UUID REFERENCES public.metodo_pago(id) ON DELETE RESTRICT,
    usuario_responsable_id UUID NOT NULL REFERENCES public.usuario(id) ON DELETE RESTRICT,
    usuario_aprobador_id UUID REFERENCES public.usuario(id) ON DELETE RESTRICT,
    categoria_gasto VARCHAR(40),
    concepto VARCHAR(240) NOT NULL,
    comprobante_referencia VARCHAR(120),
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    tiene_credito_fiscal_igv BOOLEAN NOT NULL DEFAULT false,
    subtotal_sin_igv NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    monto_igv NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    monto NUMERIC(14,2) NOT NULL,
    estado VARCHAR(24) NOT NULL DEFAULT 'PENDIENTE_APROBACION',
    motivo_rechazo TEXT,
    observaciones TEXT,
    fecha_operacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fecha_resolucion TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_mcr_tipo_registro CHECK (tipo_registro IN ('ABONO_CXC', 'PAGO_CXP', 'RENDICION_GASTO')),
    CONSTRAINT ck_mcr_categoria_gasto CHECK (
        categoria_gasto IS NULL
        OR categoria_gasto IN (
            'ALQUILER',
            'LUZ_AGUA',
            'FLETE_TRANSPORTE',
            'INSUMOS_TIENDA',
            'PLANILLA',
            'MARKETING',
            'IMPUESTOS',
            'OTROS'
        )
    ),
    CONSTRAINT ck_mcr_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_mcr_estado CHECK (
        estado IN ('PENDIENTE_APROBACION', 'APROBADO', 'RECHAZADO', 'APLICADO', 'ANULADO')
    ),
    CONSTRAINT ck_mcr_coherencia_origen CHECK (
        (tipo_registro IN ('ABONO_CXC', 'PAGO_CXP') AND cuenta_cobrar_pagar_id IS NOT NULL)
        OR (tipo_registro = 'RENDICION_GASTO' AND categoria_gasto IS NOT NULL)
    ),
    CONSTRAINT ck_mcr_montos CHECK (
        monto > 0
        AND subtotal_sin_igv >= 0
        AND monto_igv >= 0
        AND ROUND(subtotal_sin_igv + monto_igv, 2) = ROUND(monto, 2)
    )
);

-- -----------------------------------------------------------------------------
-- 31. crm_oportunidad
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_oportunidad (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    cliente_id UUID NOT NULL REFERENCES public.cliente(id) ON DELETE RESTRICT,
    vendedor_asignado_id UUID REFERENCES public.usuario(id) ON DELETE SET NULL,
    venta_convertida_id UUID REFERENCES public.venta(id) ON DELETE SET NULL,
    codigo VARCHAR(30) NOT NULL,
    titulo_pedido VARCHAR(200) NOT NULL,
    etapa VARCHAR(20) NOT NULL DEFAULT 'PROSPECTO',
    prioridad VARCHAR(12) NOT NULL DEFAULT 'MEDIA',
    moneda CHAR(3) NOT NULL DEFAULT 'PEN',
    monto_estimado NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    fecha_estimada_cierre DATE,
    items_cotizados_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    motivo_perdida TEXT,
    observaciones TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_crm_oportunidad_empresa_codigo UNIQUE (empresa_id, codigo),
    CONSTRAINT ck_crm_oportunidad_etapa CHECK (
        etapa IN ('PROSPECTO', 'CONTACTADO', 'COTIZADO', 'GANADO', 'PERDIDO')
    ),
    CONSTRAINT ck_crm_oportunidad_prioridad CHECK (prioridad IN ('BAJA', 'MEDIA', 'ALTA')),
    CONSTRAINT ck_crm_oportunidad_moneda CHECK (moneda IN ('PEN', 'USD')),
    CONSTRAINT ck_crm_oportunidad_monto CHECK (monto_estimado >= 0)
);

-- -----------------------------------------------------------------------------
-- 32. crm_seguimiento
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_seguimiento (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursal(id) ON DELETE RESTRICT,
    oportunidad_id UUID NOT NULL REFERENCES public.crm_oportunidad(id) ON DELETE CASCADE,
    cliente_id UUID NOT NULL REFERENCES public.cliente(id) ON DELETE RESTRICT,
    usuario_id UUID REFERENCES public.usuario(id) ON DELETE SET NULL,
    tipo_contacto VARCHAR(24) NOT NULL,
    detalle_conversacion TEXT NOT NULL,
    fecha_contacto TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fecha_proximo_contacto TIMESTAMPTZ,
    realizado BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_crm_seguimiento_tipo_contacto CHECK (
        tipo_contacto IN ('WHATSAPP', 'LLAMADA', 'VISITA_LOCAL', 'CORREO', 'REUNION')
    )
);

-- -----------------------------------------------------------------------------
-- 33. calendario_evento
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.calendario_evento (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empresa_id UUID NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sucursal_id UUID REFERENCES public.sucursal(id) ON DELETE CASCADE,
    creado_por_id UUID REFERENCES public.usuario(id) ON DELETE SET NULL,
    responsable_id UUID REFERENCES public.usuario(id) ON DELETE SET NULL,
    oportunidad_id UUID REFERENCES public.crm_oportunidad(id) ON DELETE CASCADE,
    cuenta_cobrar_pagar_id UUID REFERENCES public.cuenta_cobrar_pagar(id) ON DELETE CASCADE,
    alcance VARCHAR(16) NOT NULL DEFAULT 'SUCURSAL',
    tipo VARCHAR(24) NOT NULL DEFAULT 'EVENTO',
    titulo VARCHAR(180) NOT NULL,
    descripcion TEXT,
    color VARCHAR(20) NOT NULL DEFAULT 'indigo',
    vinculo_operativo VARCHAR(120),
    es_automatico BOOLEAN NOT NULL DEFAULT false,
    todo_el_dia BOOLEAN NOT NULL DEFAULT false,
    completado BOOLEAN NOT NULL DEFAULT false,
    fecha_inicio TIMESTAMPTZ NOT NULL,
    fecha_fin TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_calendario_evento_alcance CHECK (alcance IN ('GLOBAL', 'SUCURSAL')),
    CONSTRAINT ck_calendario_evento_tipo CHECK (
        tipo IN ('EVENTO', 'TAREA', 'RECORDATORIO_CXC', 'RECORDATORIO_CXP', 'SEGUIMIENTO_CRM')
    ),
    CONSTRAINT ck_calendario_evento_fechas CHECK (fecha_fin >= fecha_inicio),
    CONSTRAINT ck_calendario_evento_alcance_sucursal CHECK (
        (alcance = 'GLOBAL' AND sucursal_id IS NULL)
        OR (alcance = 'SUCURSAL' AND sucursal_id IS NOT NULL)
    )
);

-- -----------------------------------------------------------------------------
-- Enlace idempotente de Foreign Keys diferidos entre dominios
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_metodo_pago_cuenta_corporativa'
    ) THEN
        ALTER TABLE public.metodo_pago
            ADD CONSTRAINT fk_metodo_pago_cuenta_corporativa
            FOREIGN KEY (cuenta_corporativa_id)
            REFERENCES public.cuentas_financieras(id)
            ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_kardex_movimiento_venta'
    ) THEN
        ALTER TABLE public.kardex_movimiento
            ADD CONSTRAINT fk_kardex_movimiento_venta
            FOREIGN KEY (venta_id)
            REFERENCES public.venta(id)
            ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_venta_oportunidad_origen'
    ) THEN
        ALTER TABLE public.venta
            ADD CONSTRAINT fk_venta_oportunidad_origen
            FOREIGN KEY (oportunidad_origen_id)
            REFERENCES public.crm_oportunidad(id)
            ON DELETE SET NULL;
    END IF;
END
$$;


-- =============================================================================
-- ERSOFT v1.1.0 — Migración 04: Índices, Triggers INSERT-only, RLS y Seeds Base
-- Archivo: supabase/migrations/2026120604_indexes_triggers_rls_seeds.sql
-- Contenido:
--   1. Esquema no expuesto `private` y funciones helper STABLE SECURITY DEFINER
--      (`current_user_empresa_id`, `current_user_sucursal_id`, `is_current_user_master`)
--   2. Índices en TODAS las Foreign Keys + índices compuestos y parciales críticos
--   3. Triggers: updated_at, protección inamovible de MASTER, e inmutabilidad
--      INSERT-only en `kardex_movimiento`, `auditoria_log` y `movimientos_tesoreria`
--   4. Políticas RLS optimizadas (`TO authenticated` + `(SELECT private....)`)
--      sobre las 33 tablas del esquema `public`
--   5. Seeds idempotentes (`ON CONFLICT DO NOTHING`) incluyendo los 4 roles
--      exactos desde `docs/rbac_matrix.json`
-- =============================================================================

-- =============================================================================
-- SECCIÓN 1: ESQUEMA PRIVADO Y FUNCIONES HELPER PARA RLS (SECURITY DEFINER)
-- =============================================================================
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON SCHEMA private FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'GRANT USAGE ON SCHEMA private TO authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT USAGE ON SCHEMA private TO service_role';
    END IF;
END
$$;

CREATE OR REPLACE FUNCTION private.current_user_empresa_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT u.empresa_id
    FROM public.usuario u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.activo = true
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_user_sucursal_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT u.sucursal_id
    FROM public.usuario u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.activo = true
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_current_user_master()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        EXISTS (
            SELECT 1
            FROM public.usuario u
            JOIN public.rol r ON r.id = u.rol_id
            WHERE u.auth_user_id = (SELECT auth.uid())
              AND u.activo = true
              AND r.activo = true
              AND (u.es_master = true OR r.codigo = 'MASTER' OR r.alcance = 'GLOBAL')
        ),
        false
    );
$$;

REVOKE ALL ON FUNCTION private.current_user_empresa_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.current_user_sucursal_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_current_user_master() FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON FUNCTION private.current_user_empresa_id() FROM anon';
        EXECUTE 'REVOKE ALL ON FUNCTION private.current_user_sucursal_id() FROM anon';
        EXECUTE 'REVOKE ALL ON FUNCTION private.is_current_user_master() FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.current_user_empresa_id() TO authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.current_user_sucursal_id() TO authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.is_current_user_master() TO authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.current_user_empresa_id() TO service_role';
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.current_user_sucursal_id() TO service_role';
        EXECUTE 'GRANT EXECUTE ON FUNCTION private.is_current_user_master() TO service_role';
    END IF;
END
$$;

-- =============================================================================
-- SECCIÓN 2: ÍNDICES EN FOREIGN KEYS, COMPUESTOS Y PARCIALES
-- =============================================================================

-- 2.1 Índices compuestos operativos de alta frecuencia (RN-10 / paginación 25)
CREATE INDEX IF NOT EXISTS idx_venta_empresa_sucursal_fecha
    ON public.venta (empresa_id, sucursal_id, fecha DESC);

CREATE INDEX IF NOT EXISTS idx_kardex_empresa_sucursal_fecha
    ON public.kardex_movimiento (empresa_id, sucursal_id, fecha DESC);

CREATE INDEX IF NOT EXISTS idx_movimientos_tesoreria_empresa_sucursal_fecha
    ON public.movimientos_tesoreria (empresa_id, sucursal_id, fecha DESC);

CREATE INDEX IF NOT EXISTS idx_auditoria_log_empresa_sucursal_fecha
    ON public.auditoria_log (empresa_id, sucursal_id, fecha DESC);

CREATE INDEX IF NOT EXISTS idx_cxc_cxp_empresa_estado_vencimiento
    ON public.cuenta_cobrar_pagar (empresa_id, estado, fecha_vencimiento);

-- 2.2 Índice parcial y unicidad para sesiones de caja abiertas (WHERE estado = 'ABIERTA')
CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_sesion_usuario_abierta
    ON public.caja_sesion (empresa_id, sucursal_id, usuario_id)
    WHERE estado = 'ABIERTA';

CREATE INDEX IF NOT EXISTS idx_caja_sesion_sucursal_abierta
    ON public.caja_sesion (sucursal_id, fecha_apertura DESC)
    WHERE estado = 'ABIERTA';

-- 2.3 Cobertura completa de Foreign Keys (schema-foreign-key-indexes)
-- Nota: Se omiten columnas que ya son prefijo izquierdo de UNIQUE o compuestos anteriores.

-- Dominio 1
CREATE INDEX IF NOT EXISTS idx_empresa_tipo_documento_id ON public.empresa (tipo_documento_id);
CREATE INDEX IF NOT EXISTS idx_usuario_sucursal_id ON public.usuario (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_usuario_rol_id ON public.usuario (rol_id);
CREATE INDEX IF NOT EXISTS idx_usuario_tipo_documento_id ON public.usuario (tipo_documento_id);
CREATE INDEX IF NOT EXISTS idx_serie_comprobante_sucursal_id ON public.serie_comprobante (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_metodo_pago_sucursal_id ON public.metodo_pago (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_metodo_pago_cuenta_corporativa_id ON public.metodo_pago (cuenta_corporativa_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_log_sucursal_id ON public.auditoria_log (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_log_usuario_id ON public.auditoria_log (usuario_id);

-- Dominio 2
CREATE INDEX IF NOT EXISTS idx_lote_empresa_id ON public.lote (empresa_id);
CREATE INDEX IF NOT EXISTS idx_lote_sucursal_id ON public.lote (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_categoria_nodo_sucursal_id ON public.categoria_nodo (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_categoria_nodo_parent_id ON public.categoria_nodo (parent_id);
CREATE INDEX IF NOT EXISTS idx_producto_sucursal_id ON public.producto (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_producto_unidad_medida_id ON public.producto (unidad_medida_id);
CREATE INDEX IF NOT EXISTS idx_producto_familia_id ON public.producto (familia_id);
CREATE INDEX IF NOT EXISTS idx_producto_categoria_id ON public.producto (categoria_id);
CREATE INDEX IF NOT EXISTS idx_producto_subcategoria_id ON public.producto (subcategoria_id);
CREATE INDEX IF NOT EXISTS idx_producto_variante_producto_id ON public.producto_variante (producto_id);
CREATE INDEX IF NOT EXISTS idx_servicio_sucursal_id ON public.servicio (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_servicio_unidad_medida_id ON public.servicio (unidad_medida_id);
CREATE INDEX IF NOT EXISTS idx_servicio_familia_id ON public.servicio (familia_id);
CREATE INDEX IF NOT EXISTS idx_servicio_categoria_id ON public.servicio (categoria_id);
CREATE INDEX IF NOT EXISTS idx_inventario_empresa_id ON public.inventario (empresa_id);
CREATE INDEX IF NOT EXISTS idx_inventario_sucursal_id ON public.inventario (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_inventario_lote_id ON public.inventario (lote_id);
CREATE INDEX IF NOT EXISTS idx_inventario_producto_id ON public.inventario (producto_id);
CREATE INDEX IF NOT EXISTS idx_inventario_variante_id ON public.inventario (variante_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_sucursal_id ON public.traspaso (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_sucursal_origen_id ON public.traspaso (sucursal_origen_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_almacen_origen_id ON public.traspaso (almacen_origen_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_lote_origen_id ON public.traspaso (lote_origen_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_sucursal_destino_id ON public.traspaso (sucursal_destino_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_almacen_destino_id ON public.traspaso (almacen_destino_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_lote_destino_id ON public.traspaso (lote_destino_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_usuario_envia_id ON public.traspaso (usuario_envia_id);
CREATE INDEX IF NOT EXISTS idx_traspaso_usuario_resuelve_id ON public.traspaso (usuario_resuelve_id);
CREATE INDEX IF NOT EXISTS idx_detalle_traspaso_empresa_id ON public.detalle_traspaso (empresa_id);
CREATE INDEX IF NOT EXISTS idx_detalle_traspaso_producto_id ON public.detalle_traspaso (producto_id);
CREATE INDEX IF NOT EXISTS idx_detalle_traspaso_variante_id ON public.detalle_traspaso (variante_id);
CREATE INDEX IF NOT EXISTS idx_kardex_sucursal_id ON public.kardex_movimiento (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_kardex_almacen_id ON public.kardex_movimiento (almacen_id);
CREATE INDEX IF NOT EXISTS idx_kardex_lote_id ON public.kardex_movimiento (lote_id);
CREATE INDEX IF NOT EXISTS idx_kardex_producto_id ON public.kardex_movimiento (producto_id);
CREATE INDEX IF NOT EXISTS idx_kardex_variante_id ON public.kardex_movimiento (variante_id);
CREATE INDEX IF NOT EXISTS idx_kardex_traspaso_id ON public.kardex_movimiento (traspaso_id);
CREATE INDEX IF NOT EXISTS idx_kardex_venta_id ON public.kardex_movimiento (venta_id);
CREATE INDEX IF NOT EXISTS idx_kardex_usuario_id ON public.kardex_movimiento (usuario_id);

-- Dominios 3, 4 y 5
CREATE INDEX IF NOT EXISTS idx_promocion_empresa_id ON public.promocion (empresa_id);
CREATE INDEX IF NOT EXISTS idx_promocion_sucursal_id ON public.promocion (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_promocion_producto_id ON public.promocion (producto_id);
CREATE INDEX IF NOT EXISTS idx_promocion_servicio_id ON public.promocion (servicio_id);
CREATE INDEX IF NOT EXISTS idx_promocion_categoria_nodo_id ON public.promocion (categoria_nodo_id);
CREATE INDEX IF NOT EXISTS idx_cliente_sucursal_id ON public.cliente (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_cliente_tipo_documento_id ON public.cliente (tipo_documento_id);
CREATE INDEX IF NOT EXISTS idx_proveedor_sucursal_id ON public.proveedor (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_proveedor_tipo_documento_id ON public.proveedor (tipo_documento_id);
CREATE INDEX IF NOT EXISTS idx_caja_sesion_empresa_id ON public.caja_sesion (empresa_id);
CREATE INDEX IF NOT EXISTS idx_caja_sesion_sucursal_id ON public.caja_sesion (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_caja_sesion_usuario_id ON public.caja_sesion (usuario_id);
CREATE INDEX IF NOT EXISTS idx_caja_sesion_usuario_cierre_id ON public.caja_sesion (usuario_cierre_id);
CREATE INDEX IF NOT EXISTS idx_venta_sucursal_id ON public.venta (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_venta_caja_sesion_id ON public.venta (caja_sesion_id);
CREATE INDEX IF NOT EXISTS idx_venta_usuario_id ON public.venta (usuario_id);
CREATE INDEX IF NOT EXISTS idx_venta_cliente_id ON public.venta (cliente_id);
CREATE INDEX IF NOT EXISTS idx_venta_serie_comprobante_id ON public.venta (serie_comprobante_id);
CREATE INDEX IF NOT EXISTS idx_venta_metodo_pago_id ON public.venta (metodo_pago_id);
CREATE INDEX IF NOT EXISTS idx_venta_oportunidad_origen_id ON public.venta (oportunidad_origen_id);
CREATE INDEX IF NOT EXISTS idx_venta_anulado_por_id ON public.venta (anulado_por_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_empresa_id ON public.detalle_venta (empresa_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_venta_id ON public.detalle_venta (venta_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_producto_id ON public.detalle_venta (producto_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_variante_id ON public.detalle_venta (variante_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_servicio_id ON public.detalle_venta (servicio_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_almacen_id ON public.detalle_venta (almacen_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_lote_id ON public.detalle_venta (lote_id);
CREATE INDEX IF NOT EXISTS idx_detalle_venta_promocion_id ON public.detalle_venta (promocion_id);
CREATE INDEX IF NOT EXISTS idx_balance_inicial_empresa_id ON public.balance_inicial (empresa_id);
CREATE INDEX IF NOT EXISTS idx_balance_inicial_sucursal_id ON public.balance_inicial (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_balance_inicial_usuario_id ON public.balance_inicial (usuario_id);
CREATE INDEX IF NOT EXISTS idx_balance_inicial_lote_ref_id ON public.balance_inicial (lote_referencia_id);
CREATE INDEX IF NOT EXISTS idx_cuentas_financieras_sucursal_id ON public.cuentas_financieras (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_sucursal_id ON public.movimientos_tesoreria (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_cuenta_id ON public.movimientos_tesoreria (cuenta_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_metodo_pago_id ON public.movimientos_tesoreria (metodo_pago_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_caja_sesion_id ON public.movimientos_tesoreria (caja_sesion_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_venta_id ON public.movimientos_tesoreria (venta_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_usuario_id ON public.movimientos_tesoreria (usuario_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_conciliado_por_id ON public.movimientos_tesoreria (conciliado_por_id);
CREATE INDEX IF NOT EXISTS idx_mov_tesoreria_transferencia_ref_id ON public.movimientos_tesoreria (transferencia_ref_id);
CREATE INDEX IF NOT EXISTS idx_cxc_cxp_sucursal_id ON public.cuenta_cobrar_pagar (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_cxc_cxp_venta_id ON public.cuenta_cobrar_pagar (venta_id);
CREATE INDEX IF NOT EXISTS idx_cxc_cxp_cliente_id ON public.cuenta_cobrar_pagar (cliente_id);
CREATE INDEX IF NOT EXISTS idx_cxc_cxp_proveedor_id ON public.cuenta_cobrar_pagar (proveedor_id);
CREATE INDEX IF NOT EXISTS idx_cxc_cxp_usuario_id ON public.cuenta_cobrar_pagar (usuario_id);
CREATE INDEX IF NOT EXISTS idx_mcr_empresa_id ON public.movimiento_cuenta_rendicion (empresa_id);
CREATE INDEX IF NOT EXISTS idx_mcr_sucursal_id ON public.movimiento_cuenta_rendicion (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_mcr_cuenta_cobrar_pagar_id ON public.movimiento_cuenta_rendicion (cuenta_cobrar_pagar_id);
CREATE INDEX IF NOT EXISTS idx_mcr_cuenta_financiera_id ON public.movimiento_cuenta_rendicion (cuenta_financiera_id);
CREATE INDEX IF NOT EXISTS idx_mcr_movimiento_tesoreria_id ON public.movimiento_cuenta_rendicion (movimiento_tesoreria_id);
CREATE INDEX IF NOT EXISTS idx_mcr_caja_sesion_id ON public.movimiento_cuenta_rendicion (caja_sesion_id);
CREATE INDEX IF NOT EXISTS idx_mcr_metodo_pago_id ON public.movimiento_cuenta_rendicion (metodo_pago_id);
CREATE INDEX IF NOT EXISTS idx_mcr_usuario_responsable_id ON public.movimiento_cuenta_rendicion (usuario_responsable_id);
CREATE INDEX IF NOT EXISTS idx_mcr_usuario_aprobador_id ON public.movimiento_cuenta_rendicion (usuario_aprobador_id);
CREATE INDEX IF NOT EXISTS idx_crm_oportunidad_sucursal_id ON public.crm_oportunidad (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_crm_oportunidad_cliente_id ON public.crm_oportunidad (cliente_id);
CREATE INDEX IF NOT EXISTS idx_crm_oportunidad_vendedor_id ON public.crm_oportunidad (vendedor_asignado_id);
CREATE INDEX IF NOT EXISTS idx_crm_oportunidad_venta_conv_id ON public.crm_oportunidad (venta_convertida_id);
CREATE INDEX IF NOT EXISTS idx_crm_seguimiento_empresa_id ON public.crm_seguimiento (empresa_id);
CREATE INDEX IF NOT EXISTS idx_crm_seguimiento_sucursal_id ON public.crm_seguimiento (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_crm_seguimiento_oportunidad_id ON public.crm_seguimiento (oportunidad_id);
CREATE INDEX IF NOT EXISTS idx_crm_seguimiento_cliente_id ON public.crm_seguimiento (cliente_id);
CREATE INDEX IF NOT EXISTS idx_crm_seguimiento_usuario_id ON public.crm_seguimiento (usuario_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_empresa_id ON public.calendario_evento (empresa_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_sucursal_id ON public.calendario_evento (sucursal_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_creado_por_id ON public.calendario_evento (creado_por_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_responsable_id ON public.calendario_evento (responsable_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_oportunidad_id ON public.calendario_evento (oportunidad_id);
CREATE INDEX IF NOT EXISTS idx_calendario_evento_cxc_cxp_id ON public.calendario_evento (cuenta_cobrar_pagar_id);

-- =============================================================================
-- SECCIÓN 3: TRIGGERS (UPDATED_AT, PROTECCIÓN MASTER E INSERT-ONLY RN-08)
-- =============================================================================

-- 3.1 Trigger genérico de marca de tiempo updated_at
CREATE OR REPLACE FUNCTION private.tg_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'tipo_documento', 'unidad_medida', 'empresa', 'sucursal', 'rol', 'usuario',
        'serie_comprobante', 'metodo_pago', 'almacen', 'lote', 'categoria_nodo',
        'producto', 'producto_variante', 'servicio', 'inventario', 'traspaso',
        'promocion', 'cliente', 'proveedor', 'caja_sesion', 'venta',
        'balance_inicial', 'cuentas_financieras', 'cuenta_cobrar_pagar',
        'movimiento_cuenta_rendicion', 'crm_oportunidad', 'crm_seguimiento',
        'calendario_evento'
    ]
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS tr_%I_updated_at ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER tr_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.tg_set_updated_at();',
            tbl, tbl
        );
    END LOOP;
END
$$;

-- 3.2 Protección inamovible del rol MASTER (RBAC: prohibido eliminar, degradar o editar gobernanza)
CREATE OR REPLACE FUNCTION private.tg_protect_master_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.codigo = 'MASTER' THEN
            RAISE EXCEPTION 'Operación bloqueada: el rol MASTER es inamovible y no puede eliminarse.'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.codigo = 'MASTER' THEN
        IF NEW.codigo <> 'MASTER'
           OR NEW.alcance <> 'GLOBAL'
           OR NEW.es_sistema <> true
           OR NEW.activo <> true
           OR NEW.permisos_json IS DISTINCT FROM OLD.permisos_json
        THEN
            RAISE EXCEPTION 'Operación bloqueada: el rol MASTER no puede ser editado, degradado ni desactivado.'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_rol_protect_master ON public.rol;
CREATE TRIGGER tr_rol_protect_master
    BEFORE UPDATE OR DELETE ON public.rol
    FOR EACH ROW
    EXECUTE FUNCTION private.tg_protect_master_role();

-- 3.3 Bloqueo estricto INSERT-only para kardex_movimiento y auditoria_log (RN-08)
CREATE OR REPLACE FUNCTION private.tg_enforce_insert_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Operación % bloqueada en %.%: tabla estrictamente INSERT-only (RN-08).',
        TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS tr_kardex_movimiento_insert_only ON public.kardex_movimiento;
CREATE TRIGGER tr_kardex_movimiento_insert_only
    BEFORE UPDATE OR DELETE ON public.kardex_movimiento
    FOR EACH ROW
    EXECUTE FUNCTION private.tg_enforce_insert_only();

DROP TRIGGER IF EXISTS tr_auditoria_log_insert_only ON public.auditoria_log;
CREATE TRIGGER tr_auditoria_log_insert_only
    BEFORE UPDATE OR DELETE ON public.auditoria_log
    FOR EACH ROW
    EXECUTE FUNCTION private.tg_enforce_insert_only();

-- 3.4 Inmutabilidad controlada en movimientos_tesoreria (solo conciliación permitida, RN-08)
CREATE OR REPLACE FUNCTION private.tg_enforce_tesoreria_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Operación DELETE bloqueada en public.movimientos_tesoreria: libro mayor inmutable (RN-08).'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
           OR NEW.sucursal_id IS DISTINCT FROM OLD.sucursal_id
           OR NEW.cuenta_id IS DISTINCT FROM OLD.cuenta_id
           OR NEW.metodo_pago_id IS DISTINCT FROM OLD.metodo_pago_id
           OR NEW.caja_sesion_id IS DISTINCT FROM OLD.caja_sesion_id
           OR NEW.venta_id IS DISTINCT FROM OLD.venta_id
           OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
           OR NEW.transferencia_ref_id IS DISTINCT FROM OLD.transferencia_ref_id
           OR NEW.tipo IS DISTINCT FROM OLD.tipo
           OR NEW.origen_modulo IS DISTINCT FROM OLD.origen_modulo
           OR NEW.moneda IS DISTINCT FROM OLD.moneda
           OR NEW.monto IS DISTINCT FROM OLD.monto
           OR NEW.saldo_anterior IS DISTINCT FROM OLD.saldo_anterior
           OR NEW.saldo_posterior IS DISTINCT FROM OLD.saldo_posterior
           OR NEW.referencia_documento IS DISTINCT FROM OLD.referencia_documento
           OR NEW.concepto IS DISTINCT FROM OLD.concepto
           OR NEW.fecha IS DISTINCT FROM OLD.fecha
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION 'Operación UPDATE bloqueada en public.movimientos_tesoreria: solo se permite actualizar estado_conciliacion (RN-08).'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_movimientos_tesoreria_immutability ON public.movimientos_tesoreria;
CREATE TRIGGER tr_movimientos_tesoreria_immutability
    BEFORE UPDATE OR DELETE ON public.movimientos_tesoreria
    FOR EACH ROW
    EXECUTE FUNCTION private.tg_enforce_tesoreria_immutability();

-- =============================================================================
-- SECCIÓN 4: ROW LEVEL SECURITY (RLS) EN LAS 33 TABLAS PÚBLICAS
-- =============================================================================

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'tipo_documento', 'unidad_medida', 'empresa', 'sucursal', 'rol', 'usuario',
        'serie_comprobante', 'metodo_pago', 'auditoria_log', 'almacen', 'lote',
        'categoria_nodo', 'producto', 'producto_variante', 'servicio', 'inventario',
        'traspaso', 'detalle_traspaso', 'kardex_movimiento', 'promocion', 'cliente',
        'proveedor', 'caja_sesion', 'venta', 'detalle_venta', 'balance_inicial',
        'cuentas_financieras', 'movimientos_tesoreria', 'cuenta_cobrar_pagar',
        'movimiento_cuenta_rendicion', 'crm_oportunidad', 'crm_seguimiento',
        'calendario_evento'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END LOOP;
END
$$;

-- 4.1 Catálogos SUNAT globales (`tipo_documento`, `unidad_medida`)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['tipo_documento', 'unidad_medida']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_select ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_delete ON public.%I;', tbl, tbl);

        EXECUTE format(
            'CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (true);',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_current_user_master()));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING ((SELECT private.is_current_user_master())) WITH CHECK ((SELECT private.is_current_user_master()));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING ((SELECT private.is_current_user_master()));',
            tbl, tbl
        );
    END LOOP;
END
$$;

-- 4.2 Empresa titular (`empresa`)
DROP POLICY IF EXISTS empresa_select ON public.empresa;
DROP POLICY IF EXISTS empresa_insert ON public.empresa;
DROP POLICY IF EXISTS empresa_update ON public.empresa;
DROP POLICY IF EXISTS empresa_delete ON public.empresa;

CREATE POLICY empresa_select ON public.empresa
    FOR SELECT TO authenticated
    USING (id = (SELECT private.current_user_empresa_id()));

CREATE POLICY empresa_insert ON public.empresa
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT private.is_current_user_master()));

CREATE POLICY empresa_update ON public.empresa
    FOR UPDATE TO authenticated
    USING (id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()))
    WITH CHECK (id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY empresa_delete ON public.empresa
    FOR DELETE TO authenticated
    USING (id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

-- 4.3 Sedes y Roles (`sucursal`, `rol`)
DROP POLICY IF EXISTS sucursal_select ON public.sucursal;
DROP POLICY IF EXISTS sucursal_insert ON public.sucursal;
DROP POLICY IF EXISTS sucursal_update ON public.sucursal;
DROP POLICY IF EXISTS sucursal_delete ON public.sucursal;

CREATE POLICY sucursal_select ON public.sucursal
    FOR SELECT TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()));

CREATE POLICY sucursal_insert ON public.sucursal
    FOR INSERT TO authenticated
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY sucursal_update ON public.sucursal
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND ((SELECT private.is_current_user_master()) OR id = (SELECT private.current_user_sucursal_id()))
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND ((SELECT private.is_current_user_master()) OR id = (SELECT private.current_user_sucursal_id()))
    );

CREATE POLICY sucursal_delete ON public.sucursal
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

DROP POLICY IF EXISTS rol_select ON public.rol;
DROP POLICY IF EXISTS rol_insert ON public.rol;
DROP POLICY IF EXISTS rol_update ON public.rol;
DROP POLICY IF EXISTS rol_delete ON public.rol;

CREATE POLICY rol_select ON public.rol
    FOR SELECT TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()));

CREATE POLICY rol_insert ON public.rol
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (SELECT private.is_current_user_master())
        AND codigo <> 'MASTER'
    );

CREATE POLICY rol_update ON public.rol
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (SELECT private.is_current_user_master())
        AND codigo <> 'MASTER'
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (SELECT private.is_current_user_master())
        AND codigo <> 'MASTER'
    );

CREATE POLICY rol_delete ON public.rol
    FOR DELETE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (SELECT private.is_current_user_master())
        AND es_sistema = false
    );

-- 4.4 Usuarios (`usuario`)
DROP POLICY IF EXISTS usuario_select ON public.usuario;
DROP POLICY IF EXISTS usuario_insert ON public.usuario;
DROP POLICY IF EXISTS usuario_update ON public.usuario;
DROP POLICY IF EXISTS usuario_delete ON public.usuario;

CREATE POLICY usuario_select ON public.usuario
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
            OR auth_user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY usuario_insert ON public.usuario
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_master = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY usuario_update ON public.usuario
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_master = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
            OR auth_user_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_master = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY usuario_delete ON public.usuario
    FOR DELETE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (SELECT private.is_current_user_master())
        AND es_master = false
    );

-- 4.5 Tablas de catálogo y maestros compartibles (`sucursal_id IS NULL` o propia sede)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'metodo_pago', 'categoria_nodo', 'producto', 'servicio',
        'promocion', 'cliente', 'proveedor'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_select ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_delete ON public.%I;', tbl, tbl);

        EXECUTE format(
            'CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id IS NULL OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id IS NULL OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id IS NULL OR sucursal_id = (SELECT private.current_user_sucursal_id()))) WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id IS NULL OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
    END LOOP;
END
$$;

-- 4.6 Variantes de producto (`producto_variante` — acotadas por `empresa_id`)
DROP POLICY IF EXISTS producto_variante_select ON public.producto_variante;
DROP POLICY IF EXISTS producto_variante_insert ON public.producto_variante;
DROP POLICY IF EXISTS producto_variante_update ON public.producto_variante;
DROP POLICY IF EXISTS producto_variante_delete ON public.producto_variante;

CREATE POLICY producto_variante_select ON public.producto_variante
    FOR SELECT TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()));

CREATE POLICY producto_variante_insert ON public.producto_variante
    FOR INSERT TO authenticated
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()));

CREATE POLICY producto_variante_update ON public.producto_variante
    FOR UPDATE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()))
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()));

CREATE POLICY producto_variante_delete ON public.producto_variante
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

-- 4.7 Tablas operativas estrictas por `sucursal_id` (GLOBAL para MASTER vs SUCURSAL)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'serie_comprobante', 'almacen', 'lote', 'inventario',
        'caja_sesion', 'venta', 'cuenta_cobrar_pagar',
        'movimiento_cuenta_rendicion', 'crm_oportunidad', 'crm_seguimiento'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_select ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_delete ON public.%I;', tbl, tbl);

        EXECUTE format(
            'CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id = (SELECT private.current_user_sucursal_id()))) WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND ((SELECT private.is_current_user_master()) OR sucursal_id = (SELECT private.current_user_sucursal_id())));',
            tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));',
            tbl, tbl
        );
    END LOOP;
END
$$;

-- 4.8 Detalle de venta (`detalle_venta`)
DROP POLICY IF EXISTS detalle_venta_select ON public.detalle_venta;
DROP POLICY IF EXISTS detalle_venta_insert ON public.detalle_venta;
DROP POLICY IF EXISTS detalle_venta_update ON public.detalle_venta;
DROP POLICY IF EXISTS detalle_venta_delete ON public.detalle_venta;

CREATE POLICY detalle_venta_select ON public.detalle_venta
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR EXISTS (
                SELECT 1 FROM public.venta v
                WHERE v.id = detalle_venta.venta_id
                  AND v.sucursal_id = (SELECT private.current_user_sucursal_id())
            )
        )
    );

CREATE POLICY detalle_venta_insert ON public.detalle_venta
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR EXISTS (
                SELECT 1 FROM public.venta v
                WHERE v.id = detalle_venta.venta_id
                  AND v.sucursal_id = (SELECT private.current_user_sucursal_id())
            )
        )
    );

CREATE POLICY detalle_venta_update ON public.detalle_venta
    FOR UPDATE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()))
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY detalle_venta_delete ON public.detalle_venta
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

-- 4.9 Traspasos inter-sucursal (`traspaso` y `detalle_traspaso`)
DROP POLICY IF EXISTS traspaso_select ON public.traspaso;
DROP POLICY IF EXISTS traspaso_insert ON public.traspaso;
DROP POLICY IF EXISTS traspaso_update ON public.traspaso;
DROP POLICY IF EXISTS traspaso_delete ON public.traspaso;

CREATE POLICY traspaso_select ON public.traspaso
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_origen_id = (SELECT private.current_user_sucursal_id())
            OR sucursal_destino_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY traspaso_insert ON public.traspaso
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_origen_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY traspaso_update ON public.traspaso
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_origen_id = (SELECT private.current_user_sucursal_id())
            OR sucursal_destino_id = (SELECT private.current_user_sucursal_id())
        )
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_origen_id = (SELECT private.current_user_sucursal_id())
            OR sucursal_destino_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY traspaso_delete ON public.traspaso
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

DROP POLICY IF EXISTS detalle_traspaso_select ON public.detalle_traspaso;
DROP POLICY IF EXISTS detalle_traspaso_insert ON public.detalle_traspaso;
DROP POLICY IF EXISTS detalle_traspaso_update ON public.detalle_traspaso;
DROP POLICY IF EXISTS detalle_traspaso_delete ON public.detalle_traspaso;

CREATE POLICY detalle_traspaso_select ON public.detalle_traspaso
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR EXISTS (
                SELECT 1 FROM public.traspaso t
                WHERE t.id = detalle_traspaso.traspaso_id
                  AND (
                      t.sucursal_origen_id = (SELECT private.current_user_sucursal_id())
                      OR t.sucursal_destino_id = (SELECT private.current_user_sucursal_id())
                  )
            )
        )
    );

CREATE POLICY detalle_traspaso_insert ON public.detalle_traspaso
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR EXISTS (
                SELECT 1 FROM public.traspaso t
                WHERE t.id = detalle_traspaso.traspaso_id
                  AND t.sucursal_origen_id = (SELECT private.current_user_sucursal_id())
            )
        )
    );

CREATE POLICY detalle_traspaso_update ON public.detalle_traspaso
    FOR UPDATE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()))
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY detalle_traspaso_delete ON public.detalle_traspaso
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

-- 4.10 Balance Inicial (`balance_inicial` — lectura por alcance, edición exclusiva MASTER)
DROP POLICY IF EXISTS balance_inicial_select ON public.balance_inicial;
DROP POLICY IF EXISTS balance_inicial_insert ON public.balance_inicial;
DROP POLICY IF EXISTS balance_inicial_update ON public.balance_inicial;
DROP POLICY IF EXISTS balance_inicial_delete ON public.balance_inicial;

CREATE POLICY balance_inicial_select ON public.balance_inicial
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id IS NULL
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY balance_inicial_insert ON public.balance_inicial
    FOR INSERT TO authenticated
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY balance_inicial_update ON public.balance_inicial
    FOR UPDATE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()))
    WITH CHECK (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

CREATE POLICY balance_inicial_delete ON public.balance_inicial
    FOR DELETE TO authenticated
    USING (empresa_id = (SELECT private.current_user_empresa_id()) AND (SELECT private.is_current_user_master()));

-- 4.11 Cuentas Financieras (`cuentas_financieras` — respeta `es_corporativa = true` vs sede)
DROP POLICY IF EXISTS cuentas_financieras_select ON public.cuentas_financieras;
DROP POLICY IF EXISTS cuentas_financieras_insert ON public.cuentas_financieras;
DROP POLICY IF EXISTS cuentas_financieras_update ON public.cuentas_financieras;
DROP POLICY IF EXISTS cuentas_financieras_delete ON public.cuentas_financieras;

CREATE POLICY cuentas_financieras_select ON public.cuentas_financieras
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR es_corporativa = true
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY cuentas_financieras_insert ON public.cuentas_financieras
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_corporativa = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY cuentas_financieras_update ON public.cuentas_financieras
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_corporativa = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_corporativa = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY cuentas_financieras_delete ON public.cuentas_financieras
    FOR DELETE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (es_corporativa = false AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

-- 4.12 Calendario (`calendario_evento` — GLOBAL visible para la empresa, editable por MASTER)
DROP POLICY IF EXISTS calendario_evento_select ON public.calendario_evento;
DROP POLICY IF EXISTS calendario_evento_insert ON public.calendario_evento;
DROP POLICY IF EXISTS calendario_evento_update ON public.calendario_evento;
DROP POLICY IF EXISTS calendario_evento_delete ON public.calendario_evento;

CREATE POLICY calendario_evento_select ON public.calendario_evento
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR alcance = 'GLOBAL'
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY calendario_evento_insert ON public.calendario_evento
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (alcance = 'SUCURSAL' AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY calendario_evento_update ON public.calendario_evento
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (alcance = 'SUCURSAL' AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (alcance = 'SUCURSAL' AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

CREATE POLICY calendario_evento_delete ON public.calendario_evento
    FOR DELETE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR (alcance = 'SUCURSAL' AND sucursal_id = (SELECT private.current_user_sucursal_id()))
        )
    );

-- 4.13 Tablas INSERT-only (`kardex_movimiento`, `auditoria_log`, `movimientos_tesoreria`)
DROP POLICY IF EXISTS kardex_movimiento_select ON public.kardex_movimiento;
DROP POLICY IF EXISTS kardex_movimiento_insert ON public.kardex_movimiento;

CREATE POLICY kardex_movimiento_select ON public.kardex_movimiento
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY kardex_movimiento_insert ON public.kardex_movimiento
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

DROP POLICY IF EXISTS auditoria_log_select ON public.auditoria_log;
DROP POLICY IF EXISTS auditoria_log_insert ON public.auditoria_log;

CREATE POLICY auditoria_log_select ON public.auditoria_log
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

CREATE POLICY auditoria_log_insert ON public.auditoria_log
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id IS NULL
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

DROP POLICY IF EXISTS movimientos_tesoreria_select ON public.movimientos_tesoreria;
DROP POLICY IF EXISTS movimientos_tesoreria_insert ON public.movimientos_tesoreria;
DROP POLICY IF EXISTS movimientos_tesoreria_update ON public.movimientos_tesoreria;

CREATE POLICY movimientos_tesoreria_select ON public.movimientos_tesoreria
    FOR SELECT TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
            OR EXISTS (
                SELECT 1 FROM public.cuentas_financieras cf
                WHERE cf.id = movimientos_tesoreria.cuenta_id
                  AND cf.es_corporativa = true
            )
        )
    );

CREATE POLICY movimientos_tesoreria_insert ON public.movimientos_tesoreria
    FOR INSERT TO authenticated
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
            OR EXISTS (
                SELECT 1 FROM public.cuentas_financieras cf
                WHERE cf.id = movimientos_tesoreria.cuenta_id
                  AND cf.es_corporativa = true
            )
        )
    );

CREATE POLICY movimientos_tesoreria_update ON public.movimientos_tesoreria
    FOR UPDATE TO authenticated
    USING (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    )
    WITH CHECK (
        empresa_id = (SELECT private.current_user_empresa_id())
        AND (
            (SELECT private.is_current_user_master())
            OR sucursal_id = (SELECT private.current_user_sucursal_id())
        )
    );

-- 4.14 Privilegios mínimos explícitos en `public` (defensa en profundidad)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public.kardex_movimiento, public.auditoria_log FROM anon';
        EXECUTE 'REVOKE DELETE, TRUNCATE ON public.movimientos_tesoreria FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'GRANT USAGE ON SCHEMA public TO authenticated';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated';
        EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public.kardex_movimiento, public.auditoria_log FROM authenticated';
        EXECUTE 'REVOKE DELETE, TRUNCATE ON public.movimientos_tesoreria FROM authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT USAGE ON SCHEMA public TO service_role';
        EXECUTE 'GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role';
    END IF;
END
$$;

-- =============================================================================
-- SECCIÓN 5: SEEDS BASE IDEMPOTENTES (`ON CONFLICT DO NOTHING`)
-- =============================================================================

-- 5.1 Catálogo SUNAT 06: `tipo_documento` (sin RUS — RN-04)
INSERT INTO public.tipo_documento (
    id, codigo, codigo_sunat, nombre, longitud_exacta, longitud_min, longitud_max, solo_numerico, activo
)
VALUES
    ('00000000-0000-4000-8000-000000000101', 'DNI',       '1', 'Documento Nacional de Identidad', 8,    8, 8,  true,  true),
    ('00000000-0000-4000-8000-000000000102', 'CE',        '4', 'Carnet de Extranjería',           9,    9, 9,  false, true),
    ('00000000-0000-4000-8000-000000000103', 'RUC',       '6', 'Registro Único de Contribuyentes', 11, 11, 11, true,  true),
    ('00000000-0000-4000-8000-000000000104', 'PASAPORTE', '7', 'Pasaporte',                       NULL, 6, 12, false, true),
    ('00000000-0000-4000-8000-000000000105', 'VARIOS',    '-', 'Clientes Varios (Ventas <= S/ 700)', NULL, 0, 20, false, true)
ON CONFLICT DO NOTHING;

-- 5.2 Catálogo SUNAT 03: `unidad_medida`
INSERT INTO public.unidad_medida (
    id, codigo, codigo_sunat, nombre, simbolo, es_servicio, permite_decimales, activo
)
VALUES
    ('00000000-0000-4000-8000-000000000201', 'NIU', 'NIU', 'Unidad (Bienes)', 'und', false, false, true),
    ('00000000-0000-4000-8000-000000000202', 'KGM', 'KGM', 'Kilogramo',       'kg',  false, true,  true),
    ('00000000-0000-4000-8000-000000000203', 'MTR', 'MTR', 'Metro',           'm',   false, true,  true),
    ('00000000-0000-4000-8000-000000000204', 'LTR', 'LTR', 'Litro',           'L',   false, true,  true),
    ('00000000-0000-4000-8000-000000000205', 'ZZ',  'ZZ',  'Unidad Servicio', 'srv', true,  false, true)
ON CONFLICT DO NOTHING;

-- 5.3 Empresa titular base (`ERSOFT Solutions S.A.C.` en modo `INTERNO_PRE_FORMALIZACION`)
INSERT INTO public.empresa (
    id, tipo_documento_id, tipo_documento_codigo, numero_documento,
    razon_social, nombre_comercial, direccion, distrito, provincia, departamento, ciudad,
    ubigeo, codigo_establecimiento, telefono, email, encargado,
    moneda_base, porcentaje_igv, limite_cajas_simultaneas,
    modo_facturacion, formato_de_pdf,
    enviar_automaticamente_a_la_sunat, enviar_automaticamente_al_cliente,
    pie_factura, cuenta_bancaria_referencia, activo
)
VALUES (
    '00000000-0000-4000-8000-000000000301',
    (SELECT id FROM public.tipo_documento WHERE codigo = 'RUC' LIMIT 1),
    'RUC',
    '20123456789',
    'ERSOFT Solutions S.A.C.',
    'ERSOFT',
    'Av. Pardo y Aliaga 640, Piso 3',
    'Miraflores',
    'Lima',
    'Lima',
    'Lima',
    '150122',
    '0000',
    '975262030',
    'contacto@ersoft.com',
    'Alexander Lee',
    'PEN',
    18.00,
    2,
    'INTERNO_PRE_FORMALIZACION',
    'TICKET',
    true,
    false,
    'Gracias por su preferencia. Para consultas: contacto@ersoft.com',
    '194-1234567890-1-23 (BCP)',
    true
)
ON CONFLICT DO NOTHING;

-- 5.4 Sucursal principal (`Sede Principal`)
INSERT INTO public.sucursal (
    id, empresa_id, codigo, codigo_establecimiento_sunat, nombre,
    direccion, distrito, ciudad, ubigeo, telefono, email, encargado,
    es_principal, limite_cajas, activa
)
VALUES (
    '00000000-0000-4000-8000-000000000401',
    (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
    'SEDE-01',
    '0000',
    'Sede Principal',
    'Av. Pardo y Aliaga 640, Piso 3',
    'Miraflores',
    'Lima',
    '150122',
    '975262030',
    'sede.principal@ersoft.com',
    'Alexander Lee',
    true,
    2,
    true
)
ON CONFLICT DO NOTHING;

-- 5.5 Almacén principal (`Almacén Central Principal`)
INSERT INTO public.almacen (
    id, empresa_id, sucursal_id, codigo, nombre, direccion, descripcion, es_principal, activo
)
VALUES (
    '00000000-0000-4000-8000-000000000501',
    (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
    (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
    'ALM-01',
    'Almacén Central Principal',
    'Av. Pardo y Aliaga 640, Piso 3',
    'Almacén principal de operaciones de Sede Principal.',
    true,
    true
)
ON CONFLICT DO NOTHING;

-- 5.6 Series iniciales (`NV01`, `B001`, `F001`)
INSERT INTO public.serie_comprobante (
    id, empresa_id, sucursal_id, tipo_comprobante, codigo_sunat_tipo, tipo_nubefact, serie, correlativo_actual, es_contingencia_sol, activa
)
VALUES
    (
        '00000000-0000-4000-8000-000000000601',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
        'NOTA_VENTA', 'NV', NULL, 'NV01', 0, false, true
    ),
    (
        '00000000-0000-4000-8000-000000000602',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
        'BOLETA', '03', 2, 'B001', 0, false, true
    ),
    (
        '00000000-0000-4000-8000-000000000603',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
        'FACTURA', '01', 1, 'F001', 0, false, true
    )
ON CONFLICT DO NOTHING;

-- 5.7 Cuentas financieras iniciales (Bóveda inicial Sede Principal + Cuenta Corporativa + Billetera Sede)
INSERT INTO public.cuentas_financieras (
    id, empresa_id, sucursal_id, es_corporativa, codigo, nombre, tipo_cuenta,
    entidad, numero_referencia, cci, titular, moneda, saldo_inicial, saldo_actual, permite_sobregiro, activa
)
VALUES
    (
        '00000000-0000-4000-8000-000000000701',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
        false,
        'CF-BOVEDA-01',
        'Caja Bóveda Sede Principal',
        'EFECTIVO',
        'Efectivo',
        'Bóveda 01',
        NULL,
        'ERSOFT Solutions S.A.C.',
        'PEN',
        0.00,
        0.00,
        false,
        true
    ),
    (
        '00000000-0000-4000-8000-000000000702',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        true,
        'CF-CORP-BCP',
        'Cta. Cte. BCP Corporativa',
        'BANCO',
        'BCP',
        '194-1234567890-1-23',
        '002-194123456789012396',
        'ERSOFT Solutions S.A.C.',
        'PEN',
        0.00,
        0.00,
        false,
        true
    ),
    (
        '00000000-0000-4000-8000-000000000703',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        (SELECT id FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
        false,
        'CF-DIG-SEDE01',
        'Billetera Digital Sede Principal',
        'BILLETERA_DIGITAL',
        'Yape / Plin',
        '975262030',
        NULL,
        'ERSOFT Solutions S.A.C.',
        'PEN',
        0.00,
        0.00,
        false,
        true
    )
ON CONFLICT DO NOTHING;

-- 5.8 Métodos de pago base (`Efectivo`, `Yape`, `Plin`, `Transferencia Bancaria`, `Tarjeta POS`)
INSERT INTO public.metodo_pago (
    id, empresa_id, sucursal_id, codigo, nombre, tipo, es_efectivo, requiere_referencia,
    comision_porcentaje, disponible_en_pos, disponible_en_tesoreria, modo_enrutamiento,
    cuenta_corporativa_id, mapeo_sucursales_json, descripcion, activo
)
VALUES
    (
        '00000000-0000-4000-8000-000000000801',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        'EFECTIVO',
        'Efectivo',
        'cash',
        true,
        false,
        0.00,
        true,
        true,
        'CAJA_TURNO_ACTIVA',
        NULL,
        '{}'::jsonb,
        'Cobros físicos en efectivo custodiados en caja_sesion sin duplicación en tesorería (RN-07).',
        true
    ),
    (
        '00000000-0000-4000-8000-000000000802',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        'YAPE',
        'Yape',
        'digital',
        false,
        false,
        0.00,
        true,
        true,
        'CUENTA_POR_SUCURSAL',
        (SELECT id FROM public.cuentas_financieras WHERE codigo = 'CF-CORP-BCP' LIMIT 1),
        jsonb_build_object(
            (SELECT id::text FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
            (SELECT id::text FROM public.cuentas_financieras WHERE codigo = 'CF-DIG-SEDE01' LIMIT 1)
        ),
        'Cobros inmediatos vía QR Yape enrutados por sucursal con respaldo corporativo.',
        true
    ),
    (
        '00000000-0000-4000-8000-000000000803',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        'PLIN',
        'Plin',
        'digital',
        false,
        false,
        0.00,
        true,
        true,
        'CUENTA_POR_SUCURSAL',
        (SELECT id FROM public.cuentas_financieras WHERE codigo = 'CF-CORP-BCP' LIMIT 1),
        jsonb_build_object(
            (SELECT id::text FROM public.sucursal WHERE codigo = 'SEDE-01' LIMIT 1),
            (SELECT id::text FROM public.cuentas_financieras WHERE codigo = 'CF-DIG-SEDE01' LIMIT 1)
        ),
        'Cobros inmediatos vía QR Plin enrutados por sucursal con respaldo corporativo.',
        true
    ),
    (
        '00000000-0000-4000-8000-000000000804',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        'TRANSFERENCIA_BANCARIA',
        'Transferencia Bancaria',
        'bank',
        false,
        true,
        0.00,
        true,
        true,
        'CUENTA_CORPORATIVA',
        (SELECT id FROM public.cuentas_financieras WHERE codigo = 'CF-CORP-BCP' LIMIT 1),
        '{}'::jsonb,
        'Transferencias directas e interbancarias abonadas a la cuenta corporativa.',
        true
    ),
    (
        '00000000-0000-4000-8000-000000000805',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        NULL,
        'TARJETA_POS',
        'Tarjeta POS',
        'pos',
        false,
        false,
        3.50,
        true,
        true,
        'CUENTA_CORPORATIVA',
        (SELECT id FROM public.cuentas_financieras WHERE codigo = 'CF-CORP-BCP' LIMIT 1),
        '{}'::jsonb,
        'Terminales POS para tarjetas de débito y crédito liquidados en cuenta corporativa.',
        true
    )
ON CONFLICT DO NOTHING;

-- 5.9 Roles de sistema RBAC (14 módulos exactos desde `docs/rbac_matrix.json`)
INSERT INTO public.rol (
    id, empresa_id, codigo, nombre, descripcion, es_sistema, alcance, permisos_json, activo
)
VALUES
    (
        '00000000-0000-4000-8000-000000000901',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        'MASTER',
        'Master',
        'Gobierno corporativo total con alcance global multisede y control absoluto de seguridad.',
        true,
        'GLOBAL',
        '{"alcance":{"GLOBAL":true,"SUCURSAL":false,"almacenes_sucursal":true},"perfil":{"VER":true,"EDITAR_DATOS":true,"EDITAR_ACCESO":true},"ventas_pos":{"ACCESO":true,"VENDER_CONTADO":true,"VENDER_CREDITO":true,"APLICAR_DESCUENTO":true,"COTIZAR_A_CRM":true},"caja":{"VER":true,"ABRIR_CERRAR_CAJA":true,"REGISTRAR_MOVIMIENTO_CAJA":true,"FILTROS_CAJA_ADMIN":true,"CONSOLIDAR_CIERRE_A_CUENTA":true,"DESBLOQUEAR_TERMINAL":true},"tbf":{"VER":true,"DESCARGAR_CPE":true,"CONSULTAR_SUNAT":true,"ANULAR_COMPROBANTE":true},"inventario_catalogo":{"VER_PRODUCTOS":true,"CREAR_PRODUCTO":true,"EDITAR_PRODUCTO":true,"ELIMINAR_PRODUCTO":true,"VER_COSTOS_COMPRA":true,"GESTIONAR_SERVICIOS":true,"GESTIONAR_FAMILIAS_CATEGORIAS":true,"IMPORTAR_DATASET":true},"logistica":{"GESTIONAR_ALMACENES":true,"GESTIONAR_LOTES":true,"VER_KARDEX":true,"AJUSTE_MANUAL_KARDEX":true,"VER_TRASPASOS":true,"CREAR_TRASPASO":true,"APROBAR_TRASPASO":true},"promociones":{"VER":true,"CREAR":true,"EDITAR":true,"ELIMINAR":true},"tesoreria":{"VER_CXC":true,"COBRAR_CXC":true,"VER_CXP":true,"CREAR_CXP":true,"PAGAR_CXP":true,"CREAR_RENDICION":true,"APROBAR_RENDICION":true,"VER_BALANCE_INICIAL":true,"EDITAR_BALANCE_INICIAL":true,"VER_CUENTAS_BANCOS":true,"GESTIONAR_CUENTAS_SEDE":true,"GESTIONAR_CUENTAS_CORPORATIVAS":true,"TRANSFERIR_FONDOS":true,"CONCILIAR_MOVIMIENTOS":true,"VER_PL":true,"EXPORTAR_PL":true},"graficos":{"ACCESO":true,"RESUMEN_EJECUTIVO":true,"FINANZAS_PL":true,"TESORERIA_LIQUIDEZ":true,"INVENTARIO_COMERCIAL":true,"CLIENTES_CRM":true},"crm_clientes":{"VER_CLIENTES":true,"CREAR_EDITAR_CLIENTE":true,"ELIMINAR_CLIENTE":true,"VER_EMBUDO":true,"CREAR_EDITAR_OPORTUNIDAD":true,"ELIMINAR_OPORTUNIDAD":true,"REASIGNAR_OPORTUNIDAD":true,"ENVIAR_A_POS":true},"calendario":{"VER_GLOBAL":true,"GESTIONAR_GLOBAL":true,"VER_SUCURSAL":true,"GESTIONAR_SUCURSAL":true,"REPROGRAMAR_FINANZAS":true,"REPROGRAMAR_CRM":true},"empresa":{"ACCESO":true,"EDITAR_DATOS_UBI":true,"CONFIGURAR_NUBEFACT":true,"GESTIONAR_SUCURSALES":true,"GESTIONAR_SERIES":true,"GESTIONAR_METODOS_PAGO":true,"GESTIONAR_ROLES":true,"GESTIONAR_USUARIOS":true},"auditoria":{"VER_SUCURSAL":true,"VER_GLOBAL":true,"INSPECCIONAR_JSON":true,"EXPORTAR_BITACORA":true}}'::jsonb,
        true
    ),
    (
        '00000000-0000-4000-8000-000000000902',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        'ADMINISTRADOR',
        'Administrador',
        'Dirección operativa, comercial y administrativa restringida a su sucursal asignada.',
        true,
        'SUCURSAL',
        '{"alcance":{"GLOBAL":false,"SUCURSAL":true,"almacenes_sucursal":true},"perfil":{"VER":true,"EDITAR_DATOS":true,"EDITAR_ACCESO":true},"ventas_pos":{"ACCESO":true,"VENDER_CONTADO":true,"VENDER_CREDITO":true,"APLICAR_DESCUENTO":true,"COTIZAR_A_CRM":true},"caja":{"VER":true,"ABRIR_CERRAR_CAJA":true,"REGISTRAR_MOVIMIENTO_CAJA":true,"FILTROS_CAJA_ADMIN":true,"CONSOLIDAR_CIERRE_A_CUENTA":true,"DESBLOQUEAR_TERMINAL":false},"tbf":{"VER":true,"DESCARGAR_CPE":true,"CONSULTAR_SUNAT":true,"ANULAR_COMPROBANTE":true},"inventario_catalogo":{"VER_PRODUCTOS":true,"CREAR_PRODUCTO":true,"EDITAR_PRODUCTO":true,"ELIMINAR_PRODUCTO":false,"VER_COSTOS_COMPRA":true,"GESTIONAR_SERVICIOS":true,"GESTIONAR_FAMILIAS_CATEGORIAS":true,"IMPORTAR_DATASET":true},"logistica":{"GESTIONAR_ALMACENES":true,"GESTIONAR_LOTES":true,"VER_KARDEX":true,"AJUSTE_MANUAL_KARDEX":true,"VER_TRASPASOS":true,"CREAR_TRASPASO":true,"APROBAR_TRASPASO":true},"promociones":{"VER":true,"CREAR":true,"EDITAR":true,"ELIMINAR":true},"tesoreria":{"VER_CXC":true,"COBRAR_CXC":true,"VER_CXP":true,"CREAR_CXP":true,"PAGAR_CXP":true,"CREAR_RENDICION":true,"APROBAR_RENDICION":true,"VER_BALANCE_INICIAL":true,"EDITAR_BALANCE_INICIAL":false,"VER_CUENTAS_BANCOS":true,"GESTIONAR_CUENTAS_SEDE":true,"GESTIONAR_CUENTAS_CORPORATIVAS":false,"TRANSFERIR_FONDOS":true,"CONCILIAR_MOVIMIENTOS":true,"VER_PL":true,"EXPORTAR_PL":true},"graficos":{"ACCESO":true,"RESUMEN_EJECUTIVO":true,"FINANZAS_PL":true,"TESORERIA_LIQUIDEZ":true,"INVENTARIO_COMERCIAL":true,"CLIENTES_CRM":true},"crm_clientes":{"VER_CLIENTES":true,"CREAR_EDITAR_CLIENTE":true,"ELIMINAR_CLIENTE":false,"VER_EMBUDO":true,"CREAR_EDITAR_OPORTUNIDAD":true,"ELIMINAR_OPORTUNIDAD":true,"REASIGNAR_OPORTUNIDAD":true,"ENVIAR_A_POS":true},"calendario":{"VER_GLOBAL":true,"GESTIONAR_GLOBAL":false,"VER_SUCURSAL":true,"GESTIONAR_SUCURSAL":true,"REPROGRAMAR_FINANZAS":true,"REPROGRAMAR_CRM":true},"empresa":{"ACCESO":true,"EDITAR_DATOS_UBI":true,"CONFIGURAR_NUBEFACT":false,"GESTIONAR_SUCURSALES":true,"GESTIONAR_SERIES":true,"GESTIONAR_METODOS_PAGO":true,"GESTIONAR_ROLES":false,"GESTIONAR_USUARIOS":true},"auditoria":{"VER_SUCURSAL":true,"VER_GLOBAL":false,"INSPECCIONAR_JSON":true,"EXPORTAR_BITACORA":true}}'::jsonb,
        true
    ),
    (
        '00000000-0000-4000-8000-000000000903',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        'CAJERO',
        'Cajero',
        'Atención en punto de venta, cobros de turno, emisión de CPE, cobranza CxC y gestión comercial de clientes.',
        true,
        'SUCURSAL',
        '{"alcance":{"GLOBAL":false,"SUCURSAL":true,"almacenes_sucursal":false},"perfil":{"VER":true,"EDITAR_DATOS":true,"EDITAR_ACCESO":true},"ventas_pos":{"ACCESO":true,"VENDER_CONTADO":true,"VENDER_CREDITO":true,"APLICAR_DESCUENTO":false,"COTIZAR_A_CRM":true},"caja":{"VER":true,"ABRIR_CERRAR_CAJA":true,"REGISTRAR_MOVIMIENTO_CAJA":true,"FILTROS_CAJA_ADMIN":false,"CONSOLIDAR_CIERRE_A_CUENTA":false,"DESBLOQUEAR_TERMINAL":false},"tbf":{"VER":true,"DESCARGAR_CPE":true,"CONSULTAR_SUNAT":true,"ANULAR_COMPROBANTE":false},"inventario_catalogo":{"VER_PRODUCTOS":true,"CREAR_PRODUCTO":false,"EDITAR_PRODUCTO":false,"ELIMINAR_PRODUCTO":false,"VER_COSTOS_COMPRA":false,"GESTIONAR_SERVICIOS":false,"GESTIONAR_FAMILIAS_CATEGORIAS":false,"IMPORTAR_DATASET":false},"logistica":{"GESTIONAR_ALMACENES":false,"GESTIONAR_LOTES":false,"VER_KARDEX":false,"AJUSTE_MANUAL_KARDEX":false,"VER_TRASPASOS":false,"CREAR_TRASPASO":false,"APROBAR_TRASPASO":false},"promociones":{"VER":true,"CREAR":false,"EDITAR":false,"ELIMINAR":false},"tesoreria":{"VER_CXC":true,"COBRAR_CXC":true,"VER_CXP":false,"CREAR_CXP":false,"PAGAR_CXP":false,"CREAR_RENDICION":false,"APROBAR_RENDICION":false,"VER_BALANCE_INICIAL":false,"EDITAR_BALANCE_INICIAL":false,"VER_CUENTAS_BANCOS":false,"GESTIONAR_CUENTAS_SEDE":false,"GESTIONAR_CUENTAS_CORPORATIVAS":false,"TRANSFERIR_FONDOS":false,"CONCILIAR_MOVIMIENTOS":false,"VER_PL":false,"EXPORTAR_PL":false},"graficos":{"ACCESO":false,"RESUMEN_EJECUTIVO":false,"FINANZAS_PL":false,"TESORERIA_LIQUIDEZ":false,"INVENTARIO_COMERCIAL":false,"CLIENTES_CRM":false},"crm_clientes":{"VER_CLIENTES":true,"CREAR_EDITAR_CLIENTE":true,"ELIMINAR_CLIENTE":false,"VER_EMBUDO":true,"CREAR_EDITAR_OPORTUNIDAD":true,"ELIMINAR_OPORTUNIDAD":false,"REASIGNAR_OPORTUNIDAD":false,"ENVIAR_A_POS":true},"calendario":{"VER_GLOBAL":true,"GESTIONAR_GLOBAL":false,"VER_SUCURSAL":true,"GESTIONAR_SUCURSAL":true,"REPROGRAMAR_FINANZAS":false,"REPROGRAMAR_CRM":true},"empresa":{"ACCESO":false,"EDITAR_DATOS_UBI":false,"CONFIGURAR_NUBEFACT":false,"GESTIONAR_SUCURSALES":false,"GESTIONAR_SERIES":false,"GESTIONAR_METODOS_PAGO":false,"GESTIONAR_ROLES":false,"GESTIONAR_USUARIOS":false},"auditoria":{"VER_SUCURSAL":false,"VER_GLOBAL":false,"INSPECCIONAR_JSON":false,"EXPORTAR_BITACORA":false}}'::jsonb,
        true
    ),
    (
        '00000000-0000-4000-8000-000000000904',
        (SELECT id FROM public.empresa WHERE numero_documento = '20123456789' LIMIT 1),
        'ALMACENERO',
        'Almacenero',
        'Control físico de almacenes, lotes, Kardex, catálogo, familias e importación/traspasos de stock en sede.',
        true,
        'SUCURSAL',
        '{"alcance":{"GLOBAL":false,"SUCURSAL":true,"almacenes_sucursal":true},"perfil":{"VER":true,"EDITAR_DATOS":true,"EDITAR_ACCESO":true},"ventas_pos":{"ACCESO":false,"VENDER_CONTADO":false,"VENDER_CREDITO":false,"APLICAR_DESCUENTO":false,"COTIZAR_A_CRM":false},"caja":{"VER":false,"ABRIR_CERRAR_CAJA":false,"REGISTRAR_MOVIMIENTO_CAJA":false,"FILTROS_CAJA_ADMIN":false,"CONSOLIDAR_CIERRE_A_CUENTA":false,"DESBLOQUEAR_TERMINAL":false},"tbf":{"VER":false,"DESCARGAR_CPE":false,"CONSULTAR_SUNAT":false,"ANULAR_COMPROBANTE":false},"inventario_catalogo":{"VER_PRODUCTOS":true,"CREAR_PRODUCTO":true,"EDITAR_PRODUCTO":true,"ELIMINAR_PRODUCTO":false,"VER_COSTOS_COMPRA":true,"GESTIONAR_SERVICIOS":false,"GESTIONAR_FAMILIAS_CATEGORIAS":true,"IMPORTAR_DATASET":true},"logistica":{"GESTIONAR_ALMACENES":true,"GESTIONAR_LOTES":true,"VER_KARDEX":true,"AJUSTE_MANUAL_KARDEX":true,"VER_TRASPASOS":true,"CREAR_TRASPASO":true,"APROBAR_TRASPASO":true},"promociones":{"VER":false,"CREAR":false,"EDITAR":false,"ELIMINAR":false},"tesoreria":{"VER_CXC":false,"COBRAR_CXC":false,"VER_CXP":false,"CREAR_CXP":false,"PAGAR_CXP":false,"CREAR_RENDICION":false,"APROBAR_RENDICION":false,"VER_BALANCE_INICIAL":false,"EDITAR_BALANCE_INICIAL":false,"VER_CUENTAS_BANCOS":false,"GESTIONAR_CUENTAS_SEDE":false,"GESTIONAR_CUENTAS_CORPORATIVAS":false,"TRANSFERIR_FONDOS":false,"CONCILIAR_MOVIMIENTOS":false,"VER_PL":false,"EXPORTAR_PL":false},"graficos":{"ACCESO":false,"RESUMEN_EJECUTIVO":false,"FINANZAS_PL":false,"TESORERIA_LIQUIDEZ":false,"INVENTARIO_COMERCIAL":false,"CLIENTES_CRM":false},"crm_clientes":{"VER_CLIENTES":false,"CREAR_EDITAR_CLIENTE":false,"ELIMINAR_CLIENTE":false,"VER_EMBUDO":false,"CREAR_EDITAR_OPORTUNIDAD":false,"ELIMINAR_OPORTUNIDAD":false,"REASIGNAR_OPORTUNIDAD":false,"ENVIAR_A_POS":false},"calendario":{"VER_GLOBAL":true,"GESTIONAR_GLOBAL":false,"VER_SUCURSAL":true,"GESTIONAR_SUCURSAL":true,"REPROGRAMAR_FINANZAS":false,"REPROGRAMAR_CRM":false},"empresa":{"ACCESO":false,"EDITAR_DATOS_UBI":false,"CONFIGURAR_NUBEFACT":false,"GESTIONAR_SUCURSALES":false,"GESTIONAR_SERIES":false,"GESTIONAR_METODOS_PAGO":false,"GESTIONAR_ROLES":false,"GESTIONAR_USUARIOS":false},"auditoria":{"VER_SUCURSAL":false,"VER_GLOBAL":false,"INSPECCIONAR_JSON":false,"EXPORTAR_BITACORA":false}}'::jsonb,
        true
    )
ON CONFLICT DO NOTHING;
