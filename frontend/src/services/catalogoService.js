import apiClient, { ApiError, getApiBaseUrl, getAuthToken } from './apiClient.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value) =>
  UUID_REGEX.test(String(value || '').trim());

export const toNullableUuid = (value) => {
  const clean = String(value || '').trim();
  return UUID_REGEX.test(clean) ? clean : null;
};

/**
 * Preserva estrictamente `null` cuando el backend enmascara costos por RBAC
 * (`inventario_catalogo.VER_COSTOS_COMPRA` ausente), evitando convertir `null` en `0` o `NaN`.
 */
export const toNullableNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const formatNullableMoney = (
  value,
  { prefix = 'S/. ', placeholder = 'Restringido', decimals = 2 } = {},
) => {
  const num = toNullableNumber(value);
  if (num === null) return placeholder;
  return `${prefix}${num.toFixed(decimals)}`;
};

export const LOTE_ESTADOS = Object.freeze([
  'ACTIVO',
  'CERRADO',
  'AGOTADO',
  'VENCIDO',
]);

export const LOTE_ESTADO_LABELS = Object.freeze({
  ACTIVO: 'Activo',
  CERRADO: 'Cerrado',
  AGOTADO: 'Agotado',
  VENCIDO: 'Vencido',
});

export const normalizeLoteEstado = (raw) => {
  const upper = String(raw || '').trim().toUpperCase();
  if (LOTE_ESTADOS.includes(upper)) return upper;
  if (upper === 'ABIERTO') return 'ACTIVO';
  return 'ACTIVO';
};

export const isLoteActivo = (lote) =>
  normalizeLoteEstado(lote?.estado) === 'ACTIVO';

export const KARDEX_TIPOS_MOVIMIENTO = Object.freeze([
  'INVENTARIO_INICIAL',
  'COMPRA_ENTRADA',
  'VENTA_SALIDA',
  'ANULACION_VENTA_ENTRADA',
  'TRASPASO_SALIDA',
  'TRASPASO_ENTRADA',
  'AJUSTE_POSITIVO',
  'AJUSTE_NEGATIVO',
  'MERMA',
]);

export const KARDEX_AJUSTE_TIPOS = Object.freeze([
  'INVENTARIO_INICIAL',
  'COMPRA_ENTRADA',
  'AJUSTE_POSITIVO',
  'AJUSTE_NEGATIVO',
  'MERMA',
]);

export const normalizeKardexTipoMovimiento = (raw) => {
  const upper = String(raw || '').trim().toUpperCase();
  if (KARDEX_TIPOS_MOVIMIENTO.includes(upper)) return upper;
  if (upper === 'COMPRA') return 'COMPRA_ENTRADA';
  if (upper === 'VENTA') return 'VENTA_SALIDA';
  if (upper === 'ANULACION_VENTA') return 'ANULACION_VENTA_ENTRADA';
  return upper || 'AJUSTE_POSITIVO';
};

const formatDateLima = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('es-PE', { timeZone: 'America/Lima' });
};

const formatDateTimeLima = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const formatCatalogoApiError = (
  err,
  fallbackMessage = 'No se pudo completar la operación en el servidor.',
) => {
  if (!err) return fallbackMessage;

  if (err instanceof ApiError || typeof err === 'object') {
    const status = err.status ?? 0;
    const rawDetail =
      err.details ?? err.raw?.detail ?? err.data?.detail ?? err.message;

    if (Array.isArray(rawDetail) && rawDetail.length > 0) {
      const joined = rawDetail
        .map((item) => {
          const field = Array.isArray(item?.loc)
            ? item.loc.filter((part) => part !== 'body' && part !== 'query').join('.')
            : '';
          const msg = item?.msg || 'Valor inválido';
          return field ? `${field}: ${msg}` : msg;
        })
        .join(' | ');
      return `Error de validación: ${joined}`;
    }

    const detailStr =
      typeof rawDetail === 'string' && rawDetail.trim()
        ? rawDetail.trim()
        : '';

    if (status === 403) {
      return (
        detailStr
        || 'No cuentas con permisos suficientes o el recurso pertenece a otra sucursal.'
      );
    }
    if (status === 409) {
      return (
        detailStr
        || 'Conflicto de integridad: verifica el stock disponible, relaciones activas o el historial contable.'
      );
    }
    if (status === 422) {
      return detailStr || 'Los datos enviados no cumplen las reglas de validación.';
    }
    if (status === 404) {
      return detailStr || 'El registro solicitado ya no existe o no está disponible.';
    }
    if (status === 401) {
      return detailStr || 'Tu sesión ha expirado. Inicia sesión nuevamente.';
    }
    if (detailStr) return detailStr;
  }

  if (typeof err?.message === 'string' && err.message.trim()) {
    return err.message.trim();
  }
  return fallbackMessage;
};

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. ADAPTADORES BIDIRECCIONALES (FASTAPI SNAKE_CASE <-> FRONTEND SHAPE)
 * ═══════════════════════════════════════════════════════════════════════════ */

export const adaptCategoriasFromApi = (response = {}) => {
  const rawTree = Array.isArray(response?.tree) ? response.tree : [];
  const rawItems = Array.isArray(response?.items) ? response.items : [];

  const tree = rawTree.map((fam) => ({
    id: String(fam.id),
    parent_id: null,
    sucursal_id: fam.sucursal_id ? String(fam.sucursal_id) : null,
    nivel: 'FAMILIA',
    codigo: fam.codigo || null,
    nombre: fam.nombre || '',
    descripcion: fam.descripcion || '',
    orden: Number(fam.orden ?? 0),
    activo: fam.activo !== false,
    categorias: (fam.children || []).map((cat) => ({
      id: String(cat.id),
      parent_id: String(fam.id),
      familia_id: String(fam.id),
      sucursal_id: cat.sucursal_id ? String(cat.sucursal_id) : null,
      nivel: 'CATEGORIA',
      codigo: cat.codigo || null,
      nombre: cat.nombre || '',
      descripcion: cat.descripcion || '',
      orden: Number(cat.orden ?? 0),
      activo: cat.activo !== false,
      subcategorias: (cat.children || []).map((sub) => ({
        id: String(sub.id),
        parent_id: String(cat.id),
        categoria_id: String(cat.id),
        familia_id: String(fam.id),
        sucursal_id: sub.sucursal_id ? String(sub.sucursal_id) : null,
        nivel: 'SUBCATEGORIA',
        codigo: sub.codigo || null,
        nombre: sub.nombre || '',
        descripcion: sub.descripcion || '',
        orden: Number(sub.orden ?? 0),
        activo: sub.activo !== false,
      })),
    })),
  }));

  const categoryNames = [
    ...new Set(
      tree.flatMap((fam) => [
        fam.nombre,
        ...(fam.categorias || []).map((c) => c.nombre),
      ]).filter(Boolean),
    ),
  ];

  return {
    tree,
    items: rawItems.map((node) => ({
      ...node,
      id: String(node.id),
      parent_id: node.parent_id ? String(node.parent_id) : null,
      sucursal_id: node.sucursal_id ? String(node.sucursal_id) : null,
    })),
    total: Number(response?.total ?? rawItems.length),
    flatCategorias: {
      productos: categoryNames,
      servicios: categoryNames,
    },
  };
};

export const adaptExistenciaFromApi = (pos) => ({
  id: String(pos.id),
  sucursal_id: String(pos.sucursal_id),
  sucursalId: String(pos.sucursal_id),
  almacen_id: String(pos.almacen_id),
  almacenId: String(pos.almacen_id),
  almacen_nombre: pos.almacen_nombre || '',
  lote_id: pos.lote_id ? String(pos.lote_id) : null,
  loteId: pos.lote_id ? String(pos.lote_id) : null,
  lote_codigo: pos.lote_codigo || '',
  lote_nombre: pos.lote_nombre || '',
  producto_id: String(pos.producto_id),
  variante_id: pos.variante_id ? String(pos.variante_id) : null,
  stock_actual: Number(pos.stock_actual ?? 0),
  stock_comprometido: Number(pos.stock_comprometido ?? 0),
  costo_promedio: toNullableNumber(pos.costo_promedio),
  ubicacion_fisica: pos.ubicacion_fisica || '',
});

export const adaptProductoFromApi = (p) => {
  if (!p) return null;

  const existencias = Array.isArray(p.existencias)
    ? p.existencias.map(adaptExistenciaFromApi)
    : [];

  const primaryExistencia =
    existencias.find((e) => e.stock_actual > 0) || existencias[0] || null;

  const tipoProducto = String(
    p.tipo_producto || (p.variantes?.length ? 'VARIANTES' : 'ESTANDAR'),
  ).toUpperCase();

  const variantes = Array.isArray(p.variantes)
    ? p.variantes.map((v) => {
        const varPos =
          existencias.find(
            (e) =>
              e.variante_id
              && String(e.variante_id) === String(v.id)
              && e.stock_actual > 0,
          )
          || existencias.find(
            (e) => e.variante_id && String(e.variante_id) === String(v.id),
          )
          || primaryExistencia;

        return {
          id: String(v.id),
          producto_id: String(v.producto_id || p.id),
          sku: v.sku || '',
          barcode: v.codigo_barras || '',
          codigo_barras: v.codigo_barras || null,
          talla: v.talla || '',
          color: v.color || '',
          nombre_variante: v.nombre_variante || '',
          atributos:
            v.atributos_json && typeof v.atributos_json === 'object'
              ? v.atributos_json
              : {},
          atributos_json:
            v.atributos_json && typeof v.atributos_json === 'object'
              ? v.atributos_json
              : {},
          precio: Number(v.precio_venta ?? 0),
          precio_venta: Number(v.precio_venta ?? 0),
          costo: toNullableNumber(v.costo_compra),
          costo_compra: toNullableNumber(v.costo_compra),
          stock: Number(v.stock_actual ?? 0),
          stock_actual: Number(v.stock_actual ?? 0),
          almacenId: varPos?.almacen_id || null,
          loteId: varPos?.lote_id || null,
          activo: v.activo !== false,
        };
      })
    : [];

  const familiaNombre = p.familia_nombre || '';
  const categoriaNombre = p.categoria_nombre || '';
  const subcategoriaNombre = p.subcategoria_nombre || '';
  const categorias = [
    ...new Set(
      [categoriaNombre, familiaNombre, subcategoriaNombre].filter(Boolean),
    ),
  ];

  const unidadCodigo = String(p.unidad_medida_codigo || 'NIU').toUpperCase();
  const atributosJson =
    p.atributos_json && typeof p.atributos_json === 'object'
      ? p.atributos_json
      : {};

  return {
    id: String(p.id),
    empresa_id: p.empresa_id ? String(p.empresa_id) : null,
    sucursal_id: p.sucursal_id ? String(p.sucursal_id) : null,
    sucursalId:
      p.sucursal_id
        ? String(p.sucursal_id)
        : primaryExistencia?.sucursal_id || null,
    unidad_medida_id: p.unidad_medida_id ? String(p.unidad_medida_id) : null,
    unidadMedida: unidadCodigo,
    unidad_medida_codigo: unidadCodigo,
    unidad_medida_simbolo: p.unidad_medida_simbolo || unidadCodigo,
    familia_id: p.familia_id ? String(p.familia_id) : null,
    familia: familiaNombre,
    categoria_id: p.categoria_id ? String(p.categoria_id) : null,
    categoria: categoriaNombre,
    subcategoria_id: p.subcategoria_id ? String(p.subcategoria_id) : null,
    subcategoria: subcategoriaNombre,
    categorias,
    sku: p.sku || '',
    codigoBarras: p.codigo_barras || '',
    codigo_barras: p.codigo_barras || null,
    codigo_producto_sunat: p.codigo_producto_sunat || null,
    nombre: p.nombre || '',
    descripcion: p.descripcion || '',
    tipo: 'Producto',
    tipoProducto,
    tipo_producto: tipoProducto,
    codigo_afectacion_igv: p.codigo_afectacion_igv || '10',
    tipo_igv_nubefact: Number(p.tipo_igv_nubefact ?? 1),
    permite_decimales: Boolean(p.permite_decimales),
    precio: Number(p.precio_venta ?? 0),
    precio_venta: Number(p.precio_venta ?? 0),
    costo: toNullableNumber(p.costo_compra),
    costo_compra: toNullableNumber(p.costo_compra),
    costoPromedio: toNullableNumber(p.costo_promedio),
    costo_promedio: toNullableNumber(p.costo_promedio),
    stockMinimo: Number(p.stock_minimo ?? 0),
    stock_minimo: Number(p.stock_minimo ?? 0),
    stock: Number(p.stock_total ?? 0),
    stock_total: Number(p.stock_total ?? 0),
    stock_comprometido_total: Number(p.stock_comprometido_total ?? 0),
    almacenId: primaryExistencia?.almacen_id || null,
    loteId: primaryExistencia?.lote_id || null,
    atributos_json: atributosJson,
    atributosDef: Array.isArray(atributosJson.atributosDef)
      ? atributosJson.atributosDef
      : undefined,
    imagen: p.imagen_url || null,
    imagenUrl: p.imagen_url || '',
    imagen_url: p.imagen_url || null,
    activo: p.activo !== false,
    ventas_acumuladas: Number(atributosJson.ventas_acumuladas ?? 0),
    variantes,
    existencias,
  };
};

export const buildProductoApiPayload = (
  input = {},
  { isCreate = true } = {},
) => {
  const tipoProducto = String(
    input.tipo_producto || input.tipoProducto || 'ESTANDAR',
  ).toUpperCase();
  const isVariantes = tipoProducto === 'VARIANTES';

  const unidadMedidaId = toNullableUuid(
    input.unidad_medida_id || input.unidadMedidaId,
  );
  if (!unidadMedidaId) {
    throw new Error(
      'No se pudo resolver el identificador de Unidad de Medida SUNAT.',
    );
  }

  const loteId = toNullableUuid(input.lote_id ?? input.loteId);
  const almacenId = toNullableUuid(input.almacen_id ?? input.almacenId);

  const atributosJson = {
    ...(input.atributos_json && typeof input.atributos_json === 'object'
      ? input.atributos_json
      : {}),
  };
  if (isVariantes && Array.isArray(input.atributosDef)) {
    atributosJson.atributosDef = input.atributosDef;
  }

  const rawImagen = input.imagen_url ?? input.imagenUrl ?? input.imagen ?? null;
  const imagenUrl =
    typeof rawImagen === 'string' && rawImagen.trim() ? rawImagen.trim() : null;

  const variantesPayload = isVariantes
    ? (input.variantes || []).map((v) => {
        const varPayload = {
          id: toNullableUuid(v.id),
          sku: v.sku ? String(v.sku).trim().toUpperCase() : null,
          codigo_barras:
            (v.codigo_barras ?? v.barcode)
              ? String(v.codigo_barras ?? v.barcode).trim()
              : null,
          talla: v.talla ? String(v.talla).trim() : null,
          color: v.color ? String(v.color).trim() : null,
          nombre_variante: v.nombre_variante
            ? String(v.nombre_variante).trim()
            : null,
          atributos_json:
            (v.atributos_json && typeof v.atributos_json === 'object'
              ? v.atributos_json
              : v.atributos && typeof v.atributos === 'object'
                ? v.atributos
                : {}),
          precio_venta: Number(v.precio_venta ?? v.precio ?? 0),
          costo_compra: Number(v.costo_compra ?? v.costo ?? 0),
          activo: v.activo !== false,
        };

        if (isCreate) {
          const varStock = Number(v.stock_inicial ?? v.stock ?? 0);
          varPayload.stock_inicial = varStock > 0 ? varStock : 0;
          varPayload.almacen_id =
            toNullableUuid(v.almacen_id ?? v.almacenId) || almacenId;
          varPayload.lote_id =
            toNullableUuid(v.lote_id ?? v.loteId) || loteId;
        }
        return varPayload;
      })
    : [];

  const basePayload = {
    sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
    unidad_medida_id: unidadMedidaId,
    familia_id: toNullableUuid(input.familia_id ?? input.familiaId),
    categoria_id: toNullableUuid(input.categoria_id ?? input.categoriaId),
    subcategoria_id: toNullableUuid(
      input.subcategoria_id ?? input.subcategoriaId,
    ),
    sku: input.sku ? String(input.sku).trim().toUpperCase() : null,
    codigo_barras:
      (input.codigo_barras ?? input.codigoBarras)
        ? String(input.codigo_barras ?? input.codigoBarras).trim()
        : null,
    codigo_producto_sunat: input.codigo_producto_sunat
      ? String(input.codigo_producto_sunat).trim()
      : null,
    nombre: String(input.nombre || '').trim(),
    descripcion:
      typeof input.descripcion === 'string' && input.descripcion.trim()
        ? input.descripcion.trim()
        : null,
    tipo_producto: tipoProducto,
    codigo_afectacion_igv: String(
      input.codigo_afectacion_igv || '10',
    ).trim(),
    permite_decimales: Boolean(input.permite_decimales),
    precio_venta: Number(input.precio_venta ?? input.precio ?? 0),
    costo_compra: Number(input.costo_compra ?? input.costo ?? 0),
    stock_minimo: Number(input.stock_minimo ?? input.stockMinimo ?? 0),
    atributos_json: atributosJson,
    imagen_url: imagenUrl,
    activo: input.activo !== false,
    variantes: variantesPayload,
  };

  if (isCreate) {
    const stockInicial = isVariantes
      ? 0
      : Number(input.stock_inicial ?? input.stock ?? 0);
    return {
      ...basePayload,
      stock_inicial: stockInicial > 0 ? stockInicial : 0,
      almacen_id: almacenId,
      lote_id: loteId,
      ubicacion_fisica: input.ubicacion_fisica || null,
    };
  }

  return basePayload;
};

export const adaptServicioFromApi = (s) => {
  if (!s) return null;
  const familiaNombre = s.familia_nombre || '';
  const categoriaNombre = s.categoria_nombre || '';
  const categorias = [...new Set([categoriaNombre, familiaNombre].filter(Boolean))];

  return {
    id: String(s.id),
    empresa_id: s.empresa_id ? String(s.empresa_id) : null,
    sucursal_id: s.sucursal_id ? String(s.sucursal_id) : null,
    sucursalId: s.sucursal_id ? String(s.sucursal_id) : '',
    unidad_medida_id: s.unidad_medida_id ? String(s.unidad_medida_id) : null,
    unidadMedida: s.codigo_sunat_unidad || 'ZZ',
    codigo_sunat_unidad: 'ZZ',
    familia_id: s.familia_id ? String(s.familia_id) : null,
    familia: familiaNombre,
    categoria_id: s.categoria_id ? String(s.categoria_id) : null,
    categoria: categoriaNombre,
    categorias,
    codigo: s.codigo || '',
    codigo_afectacion_igv: s.codigo_afectacion_igv || '10',
    tipo_igv_nubefact: Number(s.tipo_igv_nubefact ?? 1),
    nombre: s.nombre || '',
    descripcion: s.descripcion || '',
    tipo: 'Servicio',
    precio: Number(s.precio_venta ?? 0),
    precio_venta: Number(s.precio_venta ?? 0),
    costo: toNullableNumber(s.costo_referencial),
    costo_referencial: toNullableNumber(s.costo_referencial),
    duracion_estimada_min:
      s.duracion_estimada_min !== null && s.duracion_estimada_min !== undefined
        ? Number(s.duracion_estimada_min)
        : null,
    imagen: null,
    imagenUrl: '',
    activo: s.activo !== false,
    ventas_acumuladas: 0,
  };
};

export const buildServicioApiPayload = (input = {}) => ({
  sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
  familia_id: toNullableUuid(input.familia_id ?? input.familiaId),
  categoria_id: toNullableUuid(input.categoria_id ?? input.categoriaId),
  codigo: input.codigo ? String(input.codigo).trim().toUpperCase() : null,
  codigo_afectacion_igv: String(input.codigo_afectacion_igv || '10').trim(),
  nombre: String(input.nombre || '').trim(),
  descripcion:
    typeof input.descripcion === 'string' && input.descripcion.trim()
      ? input.descripcion.trim()
      : null,
  precio_venta: Number(input.precio_venta ?? input.precio ?? 0),
  costo_referencial: Number(input.costo_referencial ?? input.costo ?? 0),
  duracion_estimada_min:
    input.duracion_estimada_min && Number(input.duracion_estimada_min) > 0
      ? Number(input.duracion_estimada_min)
      : null,
  activo: input.activo !== false,
});

export const adaptAlmacenFromApi = (a) => {
  if (!a) return null;
  return {
    id: String(a.id),
    empresa_id: a.empresa_id ? String(a.empresa_id) : null,
    sucursal_id: String(a.sucursal_id),
    sucursalId: String(a.sucursal_id),
    sucursal_nombre: a.sucursal_nombre || '',
    codigo: a.codigo || '',
    nombre: a.nombre || '',
    direccion: a.direccion || '',
    descripcion: a.descripcion || '',
    es_principal: Boolean(a.es_principal),
    activo: a.activo !== false,
    total_lotes: Number(a.total_lotes ?? 0),
    lotes_activos: Number(a.lotes_activos ?? 0),
    stock_fisico_total: Number(a.stock_fisico_total ?? 0),
    stock_valorizado_total: toNullableNumber(a.stock_valorizado_total),
    fechaCreacion: formatDateLima(a.created_at),
    created_at: a.created_at || null,
    updated_at: a.updated_at || null,
  };
};

export const adaptLoteFromApi = (l) => {
  if (!l) return null;
  const estadoApi = normalizeLoteEstado(l.estado);
  return {
    id: String(l.id),
    empresa_id: l.empresa_id ? String(l.empresa_id) : null,
    sucursal_id: String(l.sucursal_id),
    sucursalId: String(l.sucursal_id),
    sucursal_nombre: l.sucursal_nombre || '',
    almacen_id: String(l.almacen_id),
    almacenId: String(l.almacen_id),
    almacen_nombre: l.almacen_nombre || '',
    codigo: l.codigo || '',
    nombre: l.nombre || '',
    nombreLote: l.nombre || '',
    fecha_ingreso: l.fecha_ingreso || null,
    fechaCreacion: l.fecha_ingreso
      ? String(l.fecha_ingreso)
      : formatDateLima(l.created_at),
    fecha_vencimiento: l.fecha_vencimiento || null,
    fechaCierre: estadoApi === 'CERRADO' ? formatDateLima(l.updated_at) : null,
    estado: estadoApi,
    estadoLabel: LOTE_ESTADO_LABELS[estadoApi] || estadoApi,
    observaciones: l.observaciones || '',
    total_items: Number(l.total_items ?? 0),
    totalProductos: Number(l.total_items ?? 0),
    unidades_stock: Number(l.unidades_stock ?? 0),
    created_at: l.created_at || null,
    updated_at: l.updated_at || null,
  };
};

export const adaptKardexFromApi = (k) => {
  if (!k) return null;
  const tipoMovimiento = normalizeKardexTipoMovimiento(k.tipo_movimiento);
  return {
    id: String(k.id),
    empresa_id: k.empresa_id ? String(k.empresa_id) : null,
    sucursal_id: String(k.sucursal_id),
    sucursalId: String(k.sucursal_id),
    sucursalNombre: k.sucursal_nombre || '',
    almacen_id: String(k.almacen_id),
    almacenId: String(k.almacen_id),
    almacenNombre: k.almacen_nombre || '',
    lote_id: k.lote_id ? String(k.lote_id) : null,
    loteId: k.lote_id ? String(k.lote_id) : null,
    loteCodigo: k.lote_codigo || '',
    loteNombre: k.lote_nombre || k.lote_codigo || 'Sin lote',
    producto_id: String(k.producto_id),
    productoId: String(k.producto_id),
    productoNombre: k.producto_nombre || '',
    sku: k.variante_sku || k.producto_sku || '',
    variante_id: k.variante_id ? String(k.variante_id) : null,
    varianteId: k.variante_id ? String(k.variante_id) : null,
    variante: k.variante_nombre || '-',
    unidadMedida: k.unidad_medida || 'NIU',
    traspaso_id: k.traspaso_id ? String(k.traspaso_id) : null,
    venta_id: k.venta_id ? String(k.venta_id) : null,
    usuario_id: k.usuario_id ? String(k.usuario_id) : null,
    usuario: k.usuario_nombre || 'Sistema',
    tipo_movimiento: tipoMovimiento,
    tipoMovimiento,
    cantidad: Number(k.cantidad ?? 0),
    saldoFisico: Number(k.saldo_fisico ?? 0),
    saldo_fisico: Number(k.saldo_fisico ?? 0),
    costoUnitario: toNullableNumber(k.costo_unitario),
    costo_unitario: toNullableNumber(k.costo_unitario),
    costoTotal: toNullableNumber(k.costo_total),
    costo_total: toNullableNumber(k.costo_total),
    costoPromedioPonderado: toNullableNumber(k.costo_promedio_ponderado),
    costo_promedio_ponderado: toNullableNumber(k.costo_promedio_ponderado),
    saldoValorizado: toNullableNumber(k.saldo_valorizado),
    saldo_valorizado: toNullableNumber(k.saldo_valorizado),
    documentoReferencia: k.documento_referencia || '',
    documento_referencia: k.documento_referencia || null,
    motivo: k.motivo || '',
    fechaIso: k.fecha || k.created_at || null,
    fecha: formatDateTimeLima(k.fecha || k.created_at),
  };
};

export const adaptTraspasoFromApi = (t, { sucursalesMap = null } = {}) => {
  if (!t) return null;
  const origenBranch = sucursalesMap?.get?.(String(t.sucursal_origen_id)) || null;
  const destinoBranch = sucursalesMap?.get?.(String(t.sucursal_destino_id)) || null;

  const items = Array.isArray(t.detalles)
    ? t.detalles.map((d) => ({
        key: String(d.id),
        id: String(d.id),
        productoId: String(d.producto_id),
        producto_id: String(d.producto_id),
        varianteId: d.variante_id ? String(d.variante_id) : null,
        variante_id: d.variante_id ? String(d.variante_id) : null,
        nombre: d.producto_nombre || 'Producto',
        variante: d.variante_nombre || '-',
        sku: d.variante_sku || d.producto_sku || '-',
        cantidad: Number(d.cantidad ?? 0),
        unidadMedida: d.unidad_medida || 'unid',
        costoUnitario: toNullableNumber(d.costo_unitario),
        costoTotal: toNullableNumber(d.costo_total),
      }))
    : [];

  return {
    id: String(t.id),
    codigo: t.codigo || String(t.id),
    estado: String(t.estado || 'PENDIENTE').toUpperCase(),
    origen: {
      sucursalId: String(t.sucursal_origen_id),
      sucursalNombre:
        t.sucursal_origen_nombre
        || origenBranch?.nombre
        || 'Sucursal Origen',
      almacenId: String(t.almacen_origen_id),
      almacenNombre: t.almacen_origen_nombre || 'Almacén Origen',
      loteId: t.lote_origen_id ? String(t.lote_origen_id) : '',
      loteNombre:
        t.lote_origen_nombre || t.lote_origen_codigo || 'Sin lote',
      encargado:
        origenBranch?.encargado || 'Sin encargado configurado',
    },
    destino: {
      sucursalId: String(t.sucursal_destino_id),
      sucursalNombre:
        t.sucursal_destino_nombre
        || destinoBranch?.nombre
        || 'Sucursal Destino',
      almacenId: String(t.almacen_destino_id),
      almacenNombre: t.almacen_destino_nombre || 'Almacén Destino',
      loteId: t.lote_destino_id ? String(t.lote_destino_id) : '',
      loteNombre:
        t.lote_destino_nombre || t.lote_destino_codigo || 'Sin lote',
      encargado:
        destinoBranch?.encargado || 'Sin encargado configurado',
    },
    items,
    detalles: items,
    observacion: t.observacion || '',
    motivoRechazo: t.motivo_rechazo || '',
    enviadoPor: {
      id: t.usuario_envia_id ? String(t.usuario_envia_id) : '',
      nombre: t.usuario_envia_nombre || 'Operador',
    },
    fechaEnvio: t.fecha_envio || t.created_at,
    resueltoPor: t.usuario_resuelve_id
      ? {
          id: String(t.usuario_resuelve_id),
          nombre: t.usuario_resuelve_nombre || 'Operador',
        }
      : null,
    fechaResolucion: t.fecha_resolucion || null,
  };
};

/**
 * Construye opciones de stock por ubicación real (`existencias`) cuando el backend está activo,
 * permitiendo traspasar cualquier posición `(almacen_id, lote_id, producto_id, variante_id)` con stock > 0
 * sin modificar `transferRules.js`.
 */
export const buildApiTransferStockOptions = (productos = []) =>
  productos
    .filter((p) => String(p?.tipo || '').toUpperCase() !== 'SERVICIO')
    .flatMap((p) => {
      const decimal = Boolean(
        p.permite_decimales
          || ['KGM', 'MTR', 'LTR', 'Kilogramo'].includes(p.unidadMedida),
      );
      const variantesMap = new Map(
        (p.variantes || []).map((v) => [String(v.id), v]),
      );

      if (Array.isArray(p.existencias) && p.existencias.length > 0) {
        return p.existencias
          .filter((pos) => Number(pos.stock_actual ?? 0) > 0)
          .map((pos) => {
            const v = pos.variante_id
              ? variantesMap.get(String(pos.variante_id))
              : null;
            const varianteLabel = v
              ? v.nombre_variante
                || Object.values(v.atributos || {}).filter(Boolean).join(' / ')
                || [v.talla, v.color].filter(Boolean).join(' / ')
                || v.sku
                || '-'
              : '-';

            return {
              key: JSON.stringify([
                String(p.id),
                pos.variante_id ? String(pos.variante_id) : null,
                String(pos.almacen_id),
                pos.lote_id ? String(pos.lote_id) : null,
              ]),
              productoId: String(p.id),
              varianteId: pos.variante_id ? String(pos.variante_id) : null,
              nombre: p.nombre,
              variante: varianteLabel,
              sku: v?.sku || p.sku || p.codigoBarras || '-',
              almacenId: String(pos.almacen_id),
              loteId: pos.lote_id ? String(pos.lote_id) : '',
              stock: Number(pos.stock_actual ?? 0),
              unidadMedida: p.unidadMedida || 'NIU',
              decimal,
            };
          });
      }

      return [];
    });

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. CLIENTE HTTP DOMINIO 2 (CATÁLOGO + LOGÍSTICA)
 * ═══════════════════════════════════════════════════════════════════════════ */

const cleanParams = (params = {}) => {
  const out = {};
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  });
  return out;
};

const adaptPaginated = (response, itemAdapter) => {
  const rawItems = Array.isArray(response?.items)
    ? response.items
    : Array.isArray(response)
      ? response
      : [];
  const items = rawItems.map(itemAdapter).filter(Boolean);
  return {
    items,
    total: Number(response?.total ?? items.length),
    limit: Number(response?.limit ?? (items.length || 25)),
    offset: Number(response?.offset ?? 0),
  };
};

export const catalogoService = {
  isUuid,
  toNullableUuid,
  toNullableNumber,
  formatNullableMoney,
  formatCatalogoApiError,
  normalizeLoteEstado,
  isLoteActivo,
  normalizeKardexTipoMovimiento,

  /* ── Categorías 3 Niveles (/api/v1/categorias) ── */
  async listCategorias(params = {}, options = {}) {
    const res = await apiClient.get('/api/v1/categorias', {
      ...options,
      params: cleanParams(params),
    });
    return adaptCategoriasFromApi(res);
  },

  async createCategoria(payload, options = {}) {
    return apiClient.post(
      '/api/v1/categorias',
      {
        nivel: String(payload.nivel || 'FAMILIA').toUpperCase(),
        parent_id: toNullableUuid(payload.parent_id),
        sucursal_id: toNullableUuid(payload.sucursal_id),
        codigo: payload.codigo || null,
        nombre: String(payload.nombre || '').trim(),
        descripcion: payload.descripcion || null,
        orden: Number(payload.orden ?? 0),
        activo: payload.activo !== false,
      },
      options,
    );
  },

  async updateCategoria(categoriaId, payload, options = {}) {
    return apiClient.put(
      `/api/v1/categorias/${categoriaId}`,
      {
        parent_id: toNullableUuid(payload.parent_id),
        codigo: payload.codigo || null,
        nombre: String(payload.nombre || '').trim(),
        descripcion: payload.descripcion || null,
        orden: Number(payload.orden ?? 0),
        activo: payload.activo !== false,
      },
      options,
    );
  },

  async toggleCategoriaEstado(categoriaId, activo, options = {}) {
    return apiClient.patch(
      `/api/v1/categorias/${categoriaId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
  },

  async deleteCategoria(categoriaId, options = {}) {
    return apiClient.delete(`/api/v1/categorias/${categoriaId}`, options);
  },

  /* ── Productos y Variantes (/api/v1/productos) ── */
  async listProductos(params = {}, options = {}) {
    const res = await apiClient.get('/api/v1/productos', {
      ...options,
      params: cleanParams(params),
    });
    return adaptPaginated(res, adaptProductoFromApi);
  },

  async getProducto(productoId, options = {}) {
    const res = await apiClient.get(`/api/v1/productos/${productoId}`, options);
    return adaptProductoFromApi(res);
  },

  async createProducto(input, options = {}) {
    const payload = buildProductoApiPayload(input, { isCreate: true });
    const res = await apiClient.post('/api/v1/productos', payload, options);
    return adaptProductoFromApi(res);
  },

  async updateProducto(productoId, input, options = {}) {
    const payload = buildProductoApiPayload(input, { isCreate: false });
    const res = await apiClient.put(
      `/api/v1/productos/${productoId}`,
      payload,
      options,
    );
    return adaptProductoFromApi(res);
  },

  async toggleProductoEstado(productoId, activo, options = {}) {
    const res = await apiClient.patch(
      `/api/v1/productos/${productoId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
    return adaptProductoFromApi(res);
  },

  async deleteProducto(productoId, options = {}) {
    return apiClient.delete(`/api/v1/productos/${productoId}`, options);
  },

  /* ── Servicios (/api/v1/servicios — RN-03 Unidad ZZ) ── */
  async listServicios(params = {}, options = {}) {
    const res = await apiClient.get('/api/v1/servicios', {
      ...options,
      params: cleanParams(params),
    });
    return adaptPaginated(res, adaptServicioFromApi);
  },

  async createServicio(input, options = {}) {
    const payload = buildServicioApiPayload(input);
    const res = await apiClient.post('/api/v1/servicios', payload, options);
    return adaptServicioFromApi(res);
  },

  async updateServicio(servicioId, input, options = {}) {
    const payload = buildServicioApiPayload(input);
    const res = await apiClient.put(
      `/api/v1/servicios/${servicioId}`,
      payload,
      options,
    );
    return adaptServicioFromApi(res);
  },

  async toggleServicioEstado(servicioId, activo, options = {}) {
    const res = await apiClient.patch(
      `/api/v1/servicios/${servicioId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
    return adaptServicioFromApi(res);
  },

  async deleteServicio(servicioId, options = {}) {
    return apiClient.delete(`/api/v1/servicios/${servicioId}`, options);
  },

  /* ── Importación Masiva Excel/CSV (/api/v1/catalogo/importar/*) ── */
  async downloadImportTemplate(
    defaultFilename = 'Plantilla_Importacion_ERSOFT_v1.1.xlsx',
  ) {
    const baseUrl = getApiBaseUrl();
    const token = getAuthToken();
    const headers = new Headers();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const response = await fetch(
      `${baseUrl}/api/v1/catalogo/importar/plantilla`,
      {
        method: 'GET',
        headers,
      },
    );

    if (!response.ok) {
      let errData = null;
      try {
        errData = await response.json();
      } catch {
        errData = null;
      }
      throw new ApiError({
        status: response.status,
        code: 'DOWNLOAD_ERROR',
        message:
          errData?.detail
          || 'No se pudo descargar la plantilla oficial de importación.',
        details: errData?.detail || null,
        raw: errData,
        endpoint: '/api/v1/catalogo/importar/plantilla',
      });
    }

    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = match?.[1] || defaultFilename;
    const blob = await response.blob();

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.URL.revokeObjectURL(url);
    }

    return { blob, filename };
  },

  async previewImportCatalogo(file, { sucursal_id } = {}, options = {}) {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/api/v1/catalogo/importar/preview', formData, {
      ...options,
      params: cleanParams({ sucursal_id: toNullableUuid(sucursal_id) }),
    });
  },

  async confirmImportCatalogo(file, { sucursal_id } = {}, options = {}) {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/api/v1/catalogo/importar/confirmar', formData, {
      ...options,
      params: cleanParams({ sucursal_id: toNullableUuid(sucursal_id) }),
    });
  },

  /* ── Almacenes (/api/v1/almacenes) ── */
  async listAlmacenes(params = {}, options = {}) {
    const res = await apiClient.get('/api/v1/almacenes', {
      ...options,
      params: cleanParams(params),
    });
    return adaptPaginated(res, adaptAlmacenFromApi);
  },

  async createAlmacen(input, options = {}) {
    const res = await apiClient.post(
      '/api/v1/almacenes',
      {
        sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
        codigo: input.codigo ? String(input.codigo).trim().toUpperCase() : null,
        nombre: String(input.nombre || '').trim(),
        direccion: input.direccion ? String(input.direccion).trim() : null,
        descripcion: input.descripcion ? String(input.descripcion).trim() : null,
        es_principal: Boolean(input.es_principal),
        activo: input.activo !== false,
      },
      options,
    );
    return adaptAlmacenFromApi(res);
  },

  async updateAlmacen(almacenId, input, options = {}) {
    const res = await apiClient.put(
      `/api/v1/almacenes/${almacenId}`,
      {
        codigo: input.codigo ? String(input.codigo).trim().toUpperCase() : null,
        nombre: String(input.nombre || '').trim(),
        direccion: input.direccion ? String(input.direccion).trim() : null,
        descripcion: input.descripcion ? String(input.descripcion).trim() : null,
        es_principal: Boolean(input.es_principal),
      },
      options,
    );
    return adaptAlmacenFromApi(res);
  },

  async toggleAlmacenEstado(almacenId, activo, options = {}) {
    const res = await apiClient.patch(
      `/api/v1/almacenes/${almacenId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
    return adaptAlmacenFromApi(res);
  },

  /* ── Lotes (/api/v1/lotes) ── */
  async listLotes(params = {}, options = {}) {
    const normalizedParams = { ...params };
    if (normalizedParams.estado) {
      normalizedParams.estado = normalizeLoteEstado(normalizedParams.estado);
    }
    const res = await apiClient.get('/api/v1/lotes', {
      ...options,
      params: cleanParams(normalizedParams),
    });
    return adaptPaginated(res, adaptLoteFromApi);
  },

  async createLote(input, options = {}) {
    const payload = {
      almacen_id: toNullableUuid(input.almacen_id ?? input.almacenId),
      codigo: input.codigo ? String(input.codigo).trim().toUpperCase() : null,
      nombre: String(input.nombre || '').trim(),
      estado: normalizeLoteEstado(input.estado || 'ACTIVO'),
      observaciones: input.observaciones
        ? String(input.observaciones).trim()
        : null,
    };
    if (input.fecha_ingreso) payload.fecha_ingreso = input.fecha_ingreso;
    if (input.fecha_vencimiento) payload.fecha_vencimiento = input.fecha_vencimiento;

    const res = await apiClient.post('/api/v1/lotes', payload, options);
    return adaptLoteFromApi(res);
  },

  async updateLote(loteId, input, options = {}) {
    const payload = {
      almacen_id: toNullableUuid(input.almacen_id ?? input.almacenId),
      codigo: input.codigo ? String(input.codigo).trim().toUpperCase() : null,
      nombre: String(input.nombre || '').trim(),
      estado: normalizeLoteEstado(input.estado || 'ACTIVO'),
      observaciones: input.observaciones
        ? String(input.observaciones).trim()
        : null,
    };
    if (input.fecha_ingreso) payload.fecha_ingreso = input.fecha_ingreso;
    if (input.fecha_vencimiento) payload.fecha_vencimiento = input.fecha_vencimiento;

    const res = await apiClient.put(`/api/v1/lotes/${loteId}`, payload, options);
    return adaptLoteFromApi(res);
  },

  async changeLoteEstado(loteId, estado, options = {}) {
    const res = await apiClient.patch(
      `/api/v1/lotes/${loteId}/estado`,
      { estado: normalizeLoteEstado(estado) },
      options,
    );
    return adaptLoteFromApi(res);
  },

  /* ── Kardex Inmutable y Ajustes (/api/v1/kardex — RN-08 INSERT-ONLY) ── */
  async listKardex(params = {}, options = {}) {
    const normalizedParams = { ...params };
    if (normalizedParams.tipo_movimiento) {
      normalizedParams.tipo_movimiento = normalizeKardexTipoMovimiento(
        normalizedParams.tipo_movimiento,
      );
    }
    const res = await apiClient.get('/api/v1/kardex', {
      ...options,
      params: cleanParams(normalizedParams),
    });
    return adaptPaginated(res, adaptKardexFromApi);
  },

  async createKardexAjuste(input, options = {}) {
    const payload = {
      almacen_id: toNullableUuid(input.almacen_id ?? input.almacenId),
      lote_id: toNullableUuid(input.lote_id ?? input.loteId),
      producto_id: toNullableUuid(input.producto_id ?? input.productoId),
      variante_id: toNullableUuid(input.variante_id ?? input.varianteId),
      tipo_movimiento: normalizeKardexTipoMovimiento(
        input.tipo_movimiento ?? input.tipoAjuste,
      ),
      cantidad: Number(input.cantidad),
      motivo: String(input.motivo || '').trim(),
      documento_referencia: input.documento_referencia
        ? String(input.documento_referencia).trim()
        : null,
      ubicacion_fisica: input.ubicacion_fisica
        ? String(input.ubicacion_fisica).trim()
        : null,
    };

    const costoUnit = toNullableNumber(
      input.costo_unitario ?? input.costoUnitario,
    );
    if (costoUnit !== null) {
      payload.costo_unitario = costoUnit;
    }

    const res = await apiClient.post('/api/v1/kardex/ajustes', payload, options);
    return adaptKardexFromApi(res);
  },

  /* ── Traspasos Logísticos Atómicos (/api/v1/traspasos) ── */
  async listTraspasos(params = {}, { sucursalesMap = null, ...options } = {}) {
    const res = await apiClient.get('/api/v1/traspasos', {
      ...options,
      params: cleanParams(params),
    });
    return adaptPaginated(res, (item) =>
      adaptTraspasoFromApi(item, { sucursalesMap }),
    );
  },

  async createTraspaso(input, { sucursalesMap = null, ...options } = {}) {
    const origen = input.origen || {};
    const destino = input.destino || {};
    const payload = {
      almacen_origen_id: toNullableUuid(
        input.almacen_origen_id ?? origen.almacenId,
      ),
      lote_origen_id: toNullableUuid(input.lote_origen_id ?? origen.loteId),
      almacen_destino_id: toNullableUuid(
        input.almacen_destino_id ?? destino.almacenId,
      ),
      lote_destino_id: toNullableUuid(input.lote_destino_id ?? destino.loteId),
      observacion:
        typeof input.observacion === 'string' && input.observacion.trim()
          ? input.observacion.trim()
          : null,
      items: (input.items || []).map((item) => ({
        producto_id: toNullableUuid(item.producto_id ?? item.productoId),
        variante_id: toNullableUuid(item.variante_id ?? item.varianteId),
        cantidad: Number(item.cantidad),
      })),
    };

    const res = await apiClient.post('/api/v1/traspasos', payload, options);
    return adaptTraspasoFromApi(res, { sucursalesMap });
  },

  async aprobarTraspaso(traspasoId, { sucursalesMap = null, ...options } = {}) {
    const res = await apiClient.post(
      `/api/v1/traspasos/${traspasoId}/aprobar`,
      null,
      options,
    );
    return adaptTraspasoFromApi(res, { sucursalesMap });
  },

  async rechazarTraspaso(
    traspasoId,
    motivoRechazo,
    { sucursalesMap = null, ...options } = {},
  ) {
    const res = await apiClient.post(
      `/api/v1/traspasos/${traspasoId}/rechazar`,
      { motivo_rechazo: String(motivoRechazo || '').trim() },
      options,
    );
    return adaptTraspasoFromApi(res, { sucursalesMap });
  },
};

export default catalogoService;
