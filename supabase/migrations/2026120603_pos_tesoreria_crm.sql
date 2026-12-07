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
