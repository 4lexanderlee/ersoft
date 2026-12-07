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
