import apiClient, { ApiError, getAuthToken, isApiEnabled } from './apiClient.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FINGERPRINT_STORAGE_KEY = 'ersoft_terminal_fingerprint';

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

const round2 = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(2));
};

const round3 = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(3));
};

/**
 * Resuelve el `terminal_id` activo de la sesión del navegador para enviarlo en `X-Terminal-Id`.
 */
export const resolveActiveTerminalId = (explicitTerminalId = null) => {
  const direct = String(explicitTerminalId || '').trim();
  if (direct.length >= 2) return direct.slice(0, 80);

  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(FINGERPRINT_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        const tid = String(parsed?.terminal_id || '').trim();
        if (tid.length >= 2) return tid.slice(0, 80);
      }
    } catch {
      // Ignora errores de lectura de storage en entornos aislados
    }
  }
  return null;
};

const withTerminalHeader = (options = {}, explicitTerminalId = null) => {
  const { terminalId, headers = {}, ...rest } = options || {};
  const resolved = resolveActiveTerminalId(explicitTerminalId || terminalId);
  if (!resolved) return { ...rest, headers };
  return {
    ...rest,
    headers: {
      'X-Terminal-Id': resolved,
      ...headers,
    },
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   Fechas ISO <-> Nubefact (DD-MM-YYYY)
   ────────────────────────────────────────────────────────────────────────── */

export const normalizeDateToIso = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const isoPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoPrefix ? isoPrefix[1] : '';
};

export const isoToNubefactDate = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (!raw) return '';
  if (/^\d{2}-\d{2}-\d{4}$/.test(raw)) return raw;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!iso) return raw;
  return `${iso[3]}-${iso[2]}-${iso[1]}`;
};

/* ──────────────────────────────────────────────────────────────────────────
   Traductor de Errores HTTP de POS, Caja, Clientes, Promociones y TBF
   ────────────────────────────────────────────────────────────────────────── */

export const formatPosApiError = (
  err,
  fallbackMessage = 'No se pudo completar la operación en el servidor.',
) => {
  if (!err) return fallbackMessage;

  if (err instanceof ApiError || typeof err === 'object') {
    const status = Number(err.status ?? 0);
    const rawDetail =
      err.details ?? err.raw?.detail ?? err.data?.detail ?? err.message;

    if (Array.isArray(rawDetail) && rawDetail.length > 0) {
      const joined = rawDetail
        .map((item) => {
          const field = Array.isArray(item?.loc)
            ? item.loc
                .filter((part) => part !== 'body' && part !== 'query')
                .join('.')
            : '';
          const msg = String(item?.msg || item?.message || 'Valor inválido').replace(
            /^Value error,\s*/i,
            '',
          );
          return field ? `${field}: ${msg}` : msg;
        })
        .join(' | ');
      return joined || 'Los datos enviados no cumplen las reglas de validación.';
    }

    const detailStr =
      typeof rawDetail === 'string' && rawDetail.trim()
        ? rawDetail.trim()
        : '';
    const upper = detailStr.toUpperCase();

    if (status === 403) {
      return (
        detailStr
        || 'Permiso denegado: tu rol no está autorizado o el registro pertenece a otra sucursal.'
      );
    }

    if (status === 409) {
      if (upper.includes('USER_ALREADY_OPEN')) {
        return 'Ya tienes un turno de caja abierto. Cierra tu sesión actual antes de abrir una nueva.';
      }
      if (upper.includes('BRANCH_LIMIT_REACHED')) {
        const cleaned = detailStr.replace(/^BRANCH_LIMIT_REACHED:\s*/i, '').trim();
        return (
          cleaned
          || 'Esta sucursal alcanzó el límite máximo de cajas abiertas simultáneas.'
        );
      }
      if (upper.includes('STOCK INSUFICIENTE') || upper.includes('INSUFFICIENT_STOCK')) {
        return detailStr || 'Stock insuficiente en almacén para completar la venta.';
      }
      if (upper.includes('YA SE ENCUENTRA ANULAD')) {
        return detailStr || 'Este comprobante ya fue anulado previamente.';
      }
      if (
        upper.includes('HISTORIAL')
        || upper.includes('COMPROBANTES')
        || upper.includes('MOVIMIENTOS')
      ) {
        return (
          detailStr
          || 'No se puede eliminar el registro porque posee historial contable asociado.'
        );
      }
      return (
        detailStr
        || 'Conflicto de estado en el servidor: verifica turnos abiertos, stock o unicidad.'
      );
    }

    if (status === 422) {
      if (upper.includes('RUS')) {
        return 'El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).';
      }
      if (upper.includes('700')) {
        return (
          detailStr
          || 'Regla SUNAT (RN-05): toda Boleta mayor a S/ 700.00 exige identificar al cliente con DNI, CE, RUC o Pasaporte.'
        );
      }
      if (upper.includes('FACTURA') && upper.includes('RUC')) {
        return (
          detailStr
          || 'Regla SUNAT (RN-05): toda Factura exige un cliente identificado con RUC de 11 dígitos.'
        );
      }
      if (upper.includes('CUOTA')) {
        return (
          detailStr
          || 'El cronograma de cuotas al crédito no cuadra con el saldo pendiente o contiene fechas inválidas.'
        );
      }
      return (
        detailStr
        || 'Los datos enviados no cumplen las reglas tributarias o de validación (HTTP 422).'
      );
    }

    if (status === 404) {
      return detailStr || 'El registro solicitado no existe o ya no está disponible.';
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

/* ──────────────────────────────────────────────────────────────────────────
   1. Adaptadores de Clientes (/api/v1/clientes) — RN-04 (Sin RUS)
   ────────────────────────────────────────────────────────────────────────── */

export const normalizeClienteDocCode = (rawCode) => {
  const code = String(rawCode || '').trim().toUpperCase();
  if (code === 'RUS') {
    throw new Error(
      'El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).',
    );
  }
  if (['-', 'VARIOS', 'SIN_DOC', '0'].includes(code)) return 'VARIOS';
  if (['PASAPORTE', 'PAS', '07', '7'].includes(code)) return 'PASAPORTE';
  if (['RUC', '06', '6'].includes(code)) return 'RUC';
  if (['CE', '04', '4'].includes(code)) return 'CE';
  if (['DNI', '01', '1'].includes(code)) return 'DNI';
  return 'DNI';
};

export const resolveTipoDocumentoId = (
  docCode,
  tiposDocumento = [],
  explicitId = null,
) => {
  const canonical = normalizeClienteDocCode(docCode);
  if (isUuid(explicitId)) return String(explicitId).trim();

  const list = Array.isArray(tiposDocumento) ? tiposDocumento : [];
  const aliasesByCanonical = {
    DNI: ['DNI', '1', '01'],
    RUC: ['RUC', '6', '06'],
    CE: ['CE', '4', '04'],
    PASAPORTE: ['PASAPORTE', 'PAS', '7', '07'],
    VARIOS: ['VARIOS', '-', '0', '00', 'SIN_DOC'],
  };
  const candidates = aliasesByCanonical[canonical] || [canonical];

  const found = list.find((td) => {
    const tdCode = String(td?.codigo || '').trim().toUpperCase();
    const tdSunat = String(td?.codigo_sunat || '').trim().toUpperCase();
    return candidates.includes(tdCode) || (tdSunat && candidates.includes(tdSunat));
  });

  return found?.id && isUuid(found.id) ? String(found.id) : null;
};

export const adaptClienteFromApi = (c, { tiposDocMap = null } = {}) => {
  if (!c) return null;

  const tdFromMap =
    tiposDocMap && c.tipo_documento_id
      ? tiposDocMap.get(String(c.tipo_documento_id))
      : null;
  const rawCode = String(
    c.tipo_documento_codigo || tdFromMap?.codigo || 'DNI',
  )
    .trim()
    .toUpperCase();

  // Defensa RN-04: jamás propagar 'RUS' hacia la UI
  const safeCode = rawCode === 'RUS' ? 'RUC' : rawCode;
  const canonicalCode = normalizeClienteDocCode(safeCode);
  const uiDocType = canonicalCode === 'VARIOS' ? '-' : canonicalCode;
  const numeroDoc =
    String(c.numero_documento ?? '').trim()
    || (canonicalCode === 'VARIOS' ? '-' : '');
  const nombres = String(c.nombres_razon_social ?? '').trim();
  const apellidos = c.apellidos_nombre_comercial
    ? String(c.apellidos_nombre_comercial).trim()
    : '';

  return {
    id: String(c.id),
    backendId: String(c.id),
    empresa_id: c.empresa_id ? String(c.empresa_id) : null,
    sucursal_id: c.sucursal_id ? String(c.sucursal_id) : null,
    sucursalId: c.sucursal_id ? String(c.sucursal_id) : null,
    sucursal_nombre: c.sucursal_nombre || null,
    tipo_documento_id: c.tipo_documento_id ? String(c.tipo_documento_id) : null,
    tipo_documento_codigo: canonicalCode,
    tipo_documento_nombre:
      c.tipo_documento_nombre || tdFromMap?.nombre || canonicalCode,
    docType: uiDocType,
    numero_documento: numeroDoc,
    docNumber: numeroDoc,
    documento: numeroDoc,
    nombres_razon_social: nombres,
    apellidos_nombre_comercial: apellidos || null,
    name: nombres,
    nombre: nombres,
    surname: apellidos,
    apellidos,
    direccion: c.direccion || '',
    direccionFiscal: c.direccion || '',
    ubigeo: c.ubigeo ? String(c.ubigeo).trim() : null,
    email: c.email || null,
    correo: c.email || '',
    telefono: c.telefono || '',
    segmento: String(c.segmento || 'NUEVO').trim().toUpperCase(),
    limite_credito: round2(c.limite_credito ?? 0),
    activo: c.activo !== false,
    total_compras_count: Number(c.total_compras_count ?? 0),
    total_compras_monto: round2(c.total_compras_monto ?? 0),
    saldo_cxc_pendiente: round2(c.saldo_cxc_pendiente ?? 0),
    created_at: c.created_at || null,
    updated_at: c.updated_at || null,
  };
};

export const buildClienteApiPayload = (
  input = {},
  { tiposDocumento = [], isUpdate = false } = {},
) => {
  const rawCode =
    input.tipo_documento_codigo ?? input.docType ?? input.tipo_documento ?? 'DNI';
  const rawNumero = String(
    input.numero_documento ?? input.docNumber ?? input.documento ?? '',
  ).trim();

  if (
    String(rawCode).trim().toUpperCase() === 'RUS'
    || rawNumero.toUpperCase() === 'RUS'
  ) {
    throw new Error(
      'El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).',
    );
  }

  const canonicalCode = normalizeClienteDocCode(rawCode);
  const tipoDocumentoId = resolveTipoDocumentoId(
    canonicalCode,
    tiposDocumento,
    input.tipo_documento_id,
  );
  if (!tipoDocumentoId) {
    throw new Error(
      `No se pudo resolver el identificador SUNAT (UUID) para el tipo de documento '${canonicalCode}'.`,
    );
  }

  const nombres = String(
    input.nombres_razon_social ?? input.name ?? input.nombre ?? '',
  ).trim();
  if (nombres.length < 2) {
    throw new Error(
      'El nombre o razón social del cliente debe contener al menos 2 caracteres.',
    );
  }

  const apellidosRaw = String(
    input.apellidos_nombre_comercial ?? input.surname ?? input.apellidos ?? '',
  ).trim();
  const direccionRaw = String(
    input.direccion ?? input.direccionFiscal ?? '',
  ).trim();
  const ubigeoRaw = String(input.ubigeo ?? '').trim();
  const emailRaw = String(input.email ?? input.correo ?? '')
    .trim()
    .toLowerCase();
  const telefonoRaw = String(input.telefono ?? '').trim();

  const payload = {
    sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
    tipo_documento_id: tipoDocumentoId,
    tipo_documento_codigo: canonicalCode,
    numero_documento:
      canonicalCode === 'VARIOS'
        ? '-'
        : ['CE', 'PASAPORTE'].includes(canonicalCode)
          ? rawNumero.toUpperCase()
          : rawNumero,
    nombres_razon_social: nombres,
    apellidos_nombre_comercial: apellidosRaw || null,
    direccion: direccionRaw || null,
    ubigeo: /^\d{6}$/.test(ubigeoRaw) ? ubigeoRaw : null,
    email: emailRaw || null,
    telefono: telefonoRaw || null,
    segmento: String(input.segmento || 'NUEVO').trim().toUpperCase(),
    limite_credito: Math.max(0, round2(input.limite_credito ?? 0)),
  };

  if (isUpdate) {
    if (input.activo !== undefined) {
      payload.activo = Boolean(input.activo);
    }
  } else {
    payload.activo = input.activo !== false;
  }

  return payload;
};

/* ──────────────────────────────────────────────────────────────────────────
   2. Adaptadores de Promociones (/api/v1/promociones)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptPromocionFromApi = (p) => {
  if (!p) return null;

  const reglas =
    p.reglas_json && typeof p.reglas_json === 'object' ? p.reglas_json : {};
  const apiTipo = String(p.tipo || 'PORCENTAJE').trim().toUpperCase();
  const apiValorTipo = String(p.valor_tipo || '%').trim().toUpperCase();
  const apiAplicaA = String(p.aplica_a || 'CATALOGO').trim().toUpperCase();

  let uiTipo = 'product';
  if (apiTipo === 'CUPON' || reglas.ui_tipo === 'coupon') {
    uiTipo = 'coupon';
  } else if (
    apiTipo === 'CANTIDAD_XY'
    || apiValorTipo === 'NXM'
    || reglas.ui_tipo === 'qty'
  ) {
    uiTipo = 'qty';
  } else if (apiTipo === 'CARRITO' || reglas.ui_tipo === 'order') {
    uiTipo = 'order';
  }

  const uiValorTipo = apiValorTipo === '%' ? '%' : 'PEN';

  let uiAplicaA = 'catalogo';
  if (uiTipo === 'order' || reglas.ui_aplica_a === 'pedido') {
    uiAplicaA = 'pedido';
  } else if (apiAplicaA === 'PRODUCTO') {
    uiAplicaA = 'producto';
  } else if (apiAplicaA === 'SERVICIO') {
    uiAplicaA = 'servicio';
  } else if (apiAplicaA === 'FAMILIA') {
    uiAplicaA = 'familia';
  } else if (apiAplicaA === 'CATEGORIA') {
    uiAplicaA = 'categoria';
  }

  const aplicaId = p.producto_id
    ? String(p.producto_id)
    : p.servicio_id
      ? String(p.servicio_id)
      : p.categoria_nodo_id
        ? String(p.categoria_nodo_id)
        : '';

  const aplicaNombre =
    p.producto_nombre
    || p.servicio_nombre
    || p.categoria_nodo_nombre
    || reglas.aplica_nombre
    || '';

  const sucId = p.sucursal_id ? String(p.sucursal_id) : null;
  const activa = p.activa !== false;

  return {
    id: String(p.id),
    promocion_id: String(p.id),
    empresa_id: p.empresa_id ? String(p.empresa_id) : null,
    sucursal_id: sucId,
    sucursal_nombre: p.sucursal_nombre || null,
    sucursales: sucId ? [sucId] : 'global',
    producto_id: p.producto_id ? String(p.producto_id) : null,
    producto_nombre: p.producto_nombre || null,
    servicio_id: p.servicio_id ? String(p.servicio_id) : null,
    servicio_nombre: p.servicio_nombre || null,
    categoria_nodo_id: p.categoria_nodo_id ? String(p.categoria_nodo_id) : null,
    categoria_nodo_nombre: p.categoria_nodo_nombre || null,
    codigo: p.codigo || '',
    nombre: p.nombre || '',
    descripcion: p.descripcion || '',
    tipo_api: apiTipo,
    valor_tipo_api: apiValorTipo,
    aplica_a_api: apiAplicaA,
    tipo: uiTipo,
    valorTipo: uiValorTipo,
    valor: round2(p.valor ?? 0),
    aplicaA: uiAplicaA,
    aplicaId,
    aplicaNombre,
    compra_minima: round2(p.compra_minima ?? 0),
    minCompra: round2(p.compra_minima ?? 0),
    reglas_json: reglas,
    qtyX: reglas.qtyX ?? '',
    qtyY: reglas.qtyY ?? '',
    qtyTipo: reglas.qtyTipo || 'gratis',
    qtyDescuento: reglas.qtyDescuento ?? '',
    prioridad: Number(p.prioridad ?? 0),
    vigencia_desde: p.vigencia_desde ? String(p.vigencia_desde).slice(0, 10) : '',
    vigenciaDesde: p.vigencia_desde ? String(p.vigencia_desde).slice(0, 10) : '',
    vigencia_hasta: p.vigencia_hasta ? String(p.vigencia_hasta).slice(0, 10) : null,
    vigenciaHasta: p.vigencia_hasta ? String(p.vigencia_hasta).slice(0, 10) : '',
    activa,
    estado: activa ? 'Activo' : 'Inactivo',
    created_at: p.created_at || null,
    updated_at: p.updated_at || null,
  };
};

export const buildPromocionApiPayload = (input = {}) => {
  const rawTipo = String(input.tipo || 'product').trim();
  const rawTipoUpper = rawTipo.toUpperCase();
  const rawValorTipo = String(
    input.valor_tipo ?? input.valorTipo ?? '%',
  )
    .trim()
    .toUpperCase();

  let uiTipo = 'product';
  let apiTipo = 'PORCENTAJE';
  let apiValorTipo = rawValorTipo === '%' ? '%' : 'MONTO';

  if (rawTipo === 'qty' || rawTipoUpper === 'CANTIDAD_XY') {
    uiTipo = 'qty';
    apiTipo = 'CANTIDAD_XY';
    apiValorTipo = 'NXM';
  } else if (rawTipo === 'coupon' || rawTipoUpper === 'CUPON') {
    uiTipo = 'coupon';
    apiTipo = 'CUPON';
    apiValorTipo = rawValorTipo === '%' ? '%' : 'MONTO';
  } else if (rawTipo === 'order' || rawTipoUpper === 'CARRITO') {
    uiTipo = 'order';
    apiTipo = 'CARRITO';
    apiValorTipo = rawValorTipo === '%' ? '%' : 'MONTO';
  } else if (
    ['PORCENTAJE', 'MONTO_FIJO', 'COMBO', 'PRODUCTO'].includes(rawTipoUpper)
  ) {
    uiTipo = 'product';
    apiTipo = rawTipoUpper;
    apiValorTipo =
      rawValorTipo === 'NXM'
        ? 'NXM'
        : rawValorTipo === '%'
          ? '%'
          : 'MONTO';
  } else {
    uiTipo = 'product';
    apiValorTipo = rawValorTipo === '%' ? '%' : 'MONTO';
    apiTipo = apiValorTipo === '%' ? 'PORCENTAJE' : 'MONTO_FIJO';
  }

  const rawAplica = String(
    input.aplica_a ?? input.aplicaA ?? (uiTipo === 'order' ? 'pedido' : 'catalogo'),
  )
    .trim()
    .toUpperCase();

  let apiAplicaA = 'CATALOGO';
  let productoId = null;
  let servicioId = null;
  let categoriaNodoId = null;

  if (uiTipo === 'order' || rawAplica === 'PEDIDO' || rawAplica === 'CATALOGO') {
    apiAplicaA = 'CATALOGO';
  } else if (rawAplica === 'PRODUCTO') {
    apiAplicaA = 'PRODUCTO';
    productoId = toNullableUuid(input.producto_id ?? input.aplicaId);
    if (!productoId) {
      throw new Error('Selecciona un producto válido (UUID) para la promoción.');
    }
  } else if (rawAplica === 'SERVICIO') {
    apiAplicaA = 'SERVICIO';
    servicioId = toNullableUuid(input.servicio_id ?? input.aplicaId);
    if (!servicioId) {
      throw new Error('Selecciona un servicio válido (UUID) para la promoción.');
    }
  } else if (rawAplica === 'FAMILIA' || rawAplica === 'CATEGORIA') {
    apiAplicaA = rawAplica;
    categoriaNodoId = toNullableUuid(input.categoria_nodo_id ?? input.aplicaId);
    if (!categoriaNodoId) {
      throw new Error(
        `Selecciona una ${rawAplica.toLowerCase()} válida (UUID) para la promoción.`,
      );
    }
  }

  let sucursalId = null;
  if (input.sucursal_id !== undefined && input.sucursal_id !== null) {
    sucursalId = toNullableUuid(input.sucursal_id);
  } else if (Array.isArray(input.sucursales) && input.sucursales.length > 0) {
    sucursalId = toNullableUuid(input.sucursales[0]);
  }

  const activa =
    input.activa !== undefined
      ? Boolean(input.activa)
      : String(input.estado || 'Activo') === 'Activo';

  const valor =
    uiTipo === 'qty'
      ? Math.max(0, round2(input.qtyDescuento || input.valor || 0))
      : Math.max(0, round2(input.valor ?? 0));

  const compraMinima = Math.max(
    0,
    round2(input.compra_minima ?? input.minCompra ?? 0),
  );

  const vigenciaDesde =
    normalizeDateToIso(input.vigencia_desde || input.vigenciaDesde)
    || new Date().toISOString().slice(0, 10);
  const vigenciaHastaRaw = normalizeDateToIso(
    input.vigencia_hasta || input.vigenciaHasta,
  );

  const reglasJson = {
    ...(input.reglas_json && typeof input.reglas_json === 'object'
      ? input.reglas_json
      : {}),
    ui_tipo: uiTipo,
    ...(uiTipo === 'order' ? { ui_aplica_a: 'pedido' } : {}),
    ...(input.aplicaNombre ? { aplica_nombre: String(input.aplicaNombre) } : {}),
    ...(uiTipo === 'qty'
      ? {
          qtyX: Number(input.qtyX) || 0,
          qtyY: Number(input.qtyY) || 0,
          qtyTipo: input.qtyTipo || 'gratis',
          qtyDescuento: Number(input.qtyDescuento) || 0,
        }
      : {}),
  };

  const codigoClean = String(input.codigo || '').trim().toUpperCase();

  return {
    sucursal_id: sucursalId,
    producto_id: productoId,
    servicio_id: servicioId,
    categoria_nodo_id: categoriaNodoId,
    codigo: codigoClean || null,
    nombre: String(input.nombre || '').trim(),
    descripcion: String(input.descripcion || '').trim() || null,
    tipo: apiTipo,
    valor_tipo: apiValorTipo,
    valor,
    aplica_a: apiAplicaA,
    compra_minima: compraMinima,
    reglas_json: reglasJson,
    prioridad: Number.parseInt(input.prioridad ?? 0, 10) || 0,
    vigencia_desde: vigenciaDesde,
    vigencia_hasta: vigenciaHastaRaw || null,
    activa,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   3. Adaptadores de Sesiones de Caja (/api/v1/caja/sesiones) — RN-01, RN-07
   ────────────────────────────────────────────────────────────────────────── */

export const normalizeCajaEstado = (raw) => {
  const upper = String(raw || '').trim().toUpperCase();
  if (['ABIERTA', 'ABIERTO'].includes(upper)) return 'ABIERTA';
  if (['BLOQUEADA', 'BLOQUEADO'].includes(upper)) return 'BLOQUEADA';
  if (['CERRADA', 'CERRADO'].includes(upper)) return 'CERRADA';
  return 'ABIERTA';
};

export const adaptCajaSesionFromApi = (s) => {
  if (!s) return null;

  const estado = normalizeCajaEstado(s.estado);
  const montoApertura = round2(s.monto_apertura ?? s.montoApertura ?? 0);
  const totalVentasEfectivo = round2(
    s.total_ventas_efectivo ?? s.efectivoVentas ?? 0,
  );
  const totalIngresosManuales = round2(s.total_ingresos_manuales ?? 0);
  const totalEgresosManuales = round2(s.total_egresos_manuales ?? 0);
  const montoEsperado =
    s.monto_esperado !== undefined && s.monto_esperado !== null
      ? round2(s.monto_esperado)
      : round2(
          montoApertura
            + totalVentasEfectivo
            + totalIngresosManuales
            - totalEgresosManuales,
        );
  const montoCierreFisico = toNullableNumber(
    s.monto_cierre_fisico ?? s.montoCierre,
  );
  const diferenciaArqueo = toNullableNumber(
    s.diferencia_arqueo ?? s.diferencia,
  );
  const movimientos = Array.isArray(s.movimientos_caja_json)
    ? s.movimientos_caja_json
    : Array.isArray(s.movimientosCaja)
      ? s.movimientosCaja
      : [];
  const sucursalId = String(s.sucursal_id ?? s.sucursalId ?? '');
  const usuarioId = String(s.usuario_id ?? s.usuarioId ?? '');
  const usuarioNombre = s.usuario_nombre || s.usuarioNombre || '';
  const ipApertura = s.ip_apertura ?? s.ip_detectada ?? null;
  const fechaApertura = s.fecha_apertura ?? s.fechaApertura ?? null;
  const fechaCierre = s.fecha_cierre ?? s.fechaCierre ?? null;

  return {
    id: String(s.id),
    empresa_id: s.empresa_id ? String(s.empresa_id) : null,
    sucursal_id: sucursalId,
    sucursalId,
    sucursal_nombre: s.sucursal_nombre || null,
    usuario_id: usuarioId,
    usuarioId,
    usuario_nombre: usuarioNombre,
    usuarioNombre,
    usuario_cierre_id: s.usuario_cierre_id ? String(s.usuario_cierre_id) : null,
    usuario_cierre_nombre: s.usuario_cierre_nombre || null,
    codigo_turno: s.codigo_turno || null,
    estado,
    estado_ui:
      estado === 'ABIERTA'
        ? 'Abierto'
        : estado === 'BLOQUEADA'
          ? 'Bloqueado'
          : 'Cerrado',
    terminal_id: s.terminal_id || '',
    ip_apertura: ipApertura,
    ip_detectada: ipApertura,
    navegador_so: s.navegador_so || null,
    terminal_cierre_id: s.terminal_cierre_id || null,
    ip_cierre: s.ip_cierre || null,
    monto_apertura: montoApertura,
    montoApertura,
    total_ventas_efectivo: totalVentasEfectivo,
    efectivoVentas: totalVentasEfectivo,
    total_ingresos_manuales: totalIngresosManuales,
    total_egresos_manuales: totalEgresosManuales,
    monto_esperado: montoEsperado,
    montoEsperado,
    monto_cierre_fisico: montoCierreFisico,
    montoCierre: montoCierreFisico,
    diferencia_arqueo: diferenciaArqueo,
    diferencia: diferenciaArqueo,
    movimientos_caja_json: movimientos,
    movimientosCaja: movimientos,
    observaciones: s.observaciones || null,
    fecha_apertura: fechaApertura,
    fechaApertura,
    fecha_cierre: fechaCierre,
    fechaCierre,
    created_at: s.created_at || fechaApertura,
    updated_at: s.updated_at || fechaCierre || fechaApertura,
  };
};

export const adaptCajaEstadoSedeFromApi = (res) => {
  if (!res) return null;
  return {
    sucursal_id: String(res.sucursal_id),
    sucursal_nombre: res.sucursal_nombre || '',
    limite_cajas: Math.max(1, Number(res.limite_cajas ?? 1)),
    cajas_abiertas_count: Math.max(0, Number(res.cajas_abiertas_count ?? 0)),
    sesion_activa: res.sesion_activa
      ? adaptCajaSesionFromApi(res.sesion_activa)
      : null,
    sesiones_abiertas_sede: Array.isArray(res.sesiones_abiertas_sede)
      ? res.sesiones_abiertas_sede.map(adaptCajaSesionFromApi)
      : [],
  };
};

export const buildAbrirCajaPayload = (input = {}) => {
  const terminalId = resolveActiveTerminalId(
    input.terminal_id || input.terminalId,
  );
  if (!terminalId || terminalId.length < 2) {
    throw new Error('Se requiere un terminal_id válido para aperturar caja.');
  }
  const monto = Number(input.monto_apertura ?? input.montoApertura ?? 0);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El monto de apertura debe ser mayor o igual a S/ 0.00.');
  }
  return {
    sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
    terminal_id: terminalId,
    monto_apertura: round2(monto),
    observaciones: String(input.observaciones || '').trim() || null,
  };
};

export const buildMovimientoCajaPayload = (input = {}) => {
  const tipo = String(input.tipo || 'INGRESO').trim().toUpperCase();
  if (!['INGRESO', 'EGRESO'].includes(tipo)) {
    throw new Error("El tipo de movimiento manual debe ser 'INGRESO' o 'EGRESO'.");
  }
  const monto = round2(input.monto);
  if (!(monto > 0)) {
    throw new Error('El monto del movimiento de caja debe ser mayor a S/ 0.00.');
  }
  const motivo = String(input.motivo || '').trim();
  if (motivo.length < 3) {
    throw new Error('El motivo del movimiento es obligatorio (mín. 3 caracteres).');
  }
  const terminalId = resolveActiveTerminalId(
    input.terminal_id || input.terminalId,
  );
  return {
    tipo,
    monto,
    motivo,
    terminal_id: terminalId,
  };
};

export const buildCerrarCajaPayload = (input = {}) => {
  const montoFisico = Number(
    input.monto_cierre_fisico ?? input.montoCierre ?? 0,
  );
  if (!Number.isFinite(montoFisico) || montoFisico < 0) {
    throw new Error('Ingresa un monto físico de cierre válido (≥ 0).');
  }

  const cuentaDestinoId = toNullableUuid(
    input.cuenta_destino_id ?? input.cuentaDestinoId,
  );
  const rawDeposito = input.monto_depositar ?? input.montoDepositar;
  const montoDepositar =
    rawDeposito !== undefined && rawDeposito !== null && rawDeposito !== ''
      ? round2(rawDeposito)
      : null;

  const hasConsolidacion =
    Boolean(cuentaDestinoId) && montoDepositar !== null && montoDepositar > 0;

  return {
    monto_cierre_fisico: round2(montoFisico),
    terminal_id: resolveActiveTerminalId(
      input.terminal_id || input.terminalId,
    ),
    observaciones: String(input.observaciones || '').trim() || null,
    cuenta_destino_id: hasConsolidacion ? cuentaDestinoId : null,
    monto_depositar: hasConsolidacion ? montoDepositar : null,
  };
};

export const buildDesbloquearCajaPayload = (input = {}) => {
  const accion = String(input.accion || 'LIBERAR_TERMINAL')
    .trim()
    .toUpperCase();
  if (!['LIBERAR_TERMINAL', 'CERRAR_FORZADO'].includes(accion)) {
    throw new Error(
      "La acción de desbloqueo debe ser 'LIBERAR_TERMINAL' o 'CERRAR_FORZADO'.",
    );
  }
  const motivo = String(
    input.motivo || 'Desbloqueo administrativo autorizado por rol MASTER',
  ).trim();
  if (motivo.length < 5) {
    throw new Error(
      'El motivo de desbloqueo es obligatorio (mín. 5 caracteres).',
    );
  }
  const nuevoTerminal = resolveActiveTerminalId(
    input.nuevo_terminal_id || input.terminal_id || input.terminalId,
  );
  if (accion === 'LIBERAR_TERMINAL' && !nuevoTerminal) {
    throw new Error(
      'Se requiere indicar el nuevo terminal_id para liberar la sesión de caja.',
    );
  }
  return {
    accion,
    motivo,
    terminal_id: nuevoTerminal,
    nuevo_terminal_id: accion === 'LIBERAR_TERMINAL' ? nuevoTerminal : null,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   4. Adaptadores de Ventas POS y TBF (/api/v1/ventas) — RN-02, RN-03, RN-05..09
   ────────────────────────────────────────────────────────────────────────── */

const VENTA_TIPO_TO_UI = {
  NOTA_VENTA: 'Ticket',
  BOLETA: 'Boleta',
  FACTURA: 'Factura',
};

const UI_SALE_TYPE_TO_API = {
  TICKET: 'NOTA_VENTA',
  NV01: 'NOTA_VENTA',
  NOTA_VENTA: 'NOTA_VENTA',
  BOLETA: 'BOLETA',
  FACTURA: 'FACTURA',
};

const inferUiMetodoPagoKey = (venta = {}) => {
  if (String(venta.condicion_pago || '').toUpperCase() === 'CREDITO') {
    return 'credit';
  }
  const pagos = Array.isArray(venta.pagos_detalle_json)
    ? venta.pagos_detalle_json
    : [];
  const rawHint = String(
    venta.metodo_pago_nombre
      || pagos[0]?.metodo_pago_nombre
      || pagos[0]?.codigo
      || pagos[0]?.tipo
      || '',
  )
    .trim()
    .toLowerCase();

  if (!rawHint || rawHint.includes('efectivo') || rawHint === 'cash') {
    return 'cash';
  }
  if (
    rawHint.includes('yape')
    || rawHint.includes('plin')
    || rawHint.includes('billetera')
    || rawHint === 'digital'
  ) {
    return 'digital';
  }
  if (
    rawHint.includes('tarjeta')
    || rawHint.includes('pos')
    || rawHint.includes('visa')
    || rawHint.includes('mastercard')
  ) {
    return 'pos';
  }
  if (
    rawHint.includes('transfer')
    || rawHint.includes('banco')
    || rawHint.includes('deposito')
    || rawHint.includes('depósito')
    || rawHint === 'bank'
  ) {
    return 'bank';
  }
  return 'cash';
};

export const adaptDetalleVentaFromApi = (d) => {
  if (!d) return null;

  const tipoItem = String(d.tipo_item || 'PRODUCTO').trim().toUpperCase();
  const isService = tipoItem === 'SERVICIO';
  const cantidad = round3(d.cantidad ?? 0);
  const precioConIgv = round2(d.precio_unitario_con_igv ?? 0);
  const valorSinIgv = round2(d.valor_unitario_sin_igv ?? precioConIgv / 1.18);
  const descuentoLinea = round2(d.descuento_linea ?? 0);
  const subtotalSinIgv = round2(d.subtotal_sin_igv ?? 0);
  const igvLinea = round2(d.igv_linea ?? 0);
  const totalLinea = round2(d.total_linea ?? cantidad * precioConIgv - descuentoLinea);
  // Estricto: null permanece null cuando el usuario no tiene inventario_catalogo.VER_COSTOS_COMPRA
  const costoSnapshot = toNullableNumber(d.costo_unitario_snapshot);

  return {
    id: String(d.id),
    venta_id: d.venta_id ? String(d.venta_id) : null,
    tipo_item: tipoItem,
    tipo: isService ? 'Servicio' : 'Producto',
    _type: isService ? 'Servicio' : 'Producto',
    producto_id: d.producto_id ? String(d.producto_id) : null,
    variante_id: d.variante_id ? String(d.variante_id) : null,
    varianteId: d.variante_id ? String(d.variante_id) : null,
    servicio_id: d.servicio_id ? String(d.servicio_id) : null,
    almacen_id: d.almacen_id ? String(d.almacen_id) : null,
    lote_id: d.lote_id ? String(d.lote_id) : null,
    promocion_id: d.promocion_id ? String(d.promocion_id) : null,
    unidad_medida_sunat: d.unidad_medida_sunat || (isService ? 'ZZ' : 'NIU'),
    unidad_de_medida: d.unidad_medida_sunat || (isService ? 'ZZ' : 'NIU'),
    codigo_item: d.codigo_item || null,
    descripcion: d.descripcion || '',
    nombre: d.descripcion || '',
    codigo_afectacion_igv: d.codigo_afectacion_igv || '10',
    tipo_igv_nubefact: Number(d.tipo_igv_nubefact ?? 1),
    tipo_de_igv: Number(d.tipo_igv_nubefact ?? 1),
    cantidad,
    qty: cantidad,
    valor_unitario_sin_igv: valorSinIgv,
    precio_unitario_con_igv: precioConIgv,
    precio: precioConIgv,
    descuento_linea: descuentoLinea,
    subtotal_sin_igv: subtotalSinIgv,
    igv_linea: igvLinea,
    total_linea: totalLinea,
    subtotal: totalLinea,
    costo_unitario_snapshot: costoSnapshot,
    costo: costoSnapshot,
    created_at: d.created_at || null,
  };
};

export const adaptVentaFromApi = (v) => {
  if (!v) return null;

  const tipoComprobante = String(
    v.tipo_comprobante || 'NOTA_VENTA',
  )
    .trim()
    .toUpperCase();
  const uiTipo = VENTA_TIPO_TO_UI[tipoComprobante] || 'Ticket';
  const estadoVenta = String(v.estado_venta || 'EMITIDA')
    .trim()
    .toUpperCase();
  const isAnulada = estadoVenta === 'ANULADA';
  const condicionPago = String(v.condicion_pago || 'CONTADO')
    .trim()
    .toUpperCase();
  const numeroComprobante =
    v.numero_comprobante
    || `${v.serie || 'NV01'}-${String(v.correlativo ?? 1).padStart(6, '0')}`;

  const rawCuotas = Array.isArray(v.venta_al_credito_json)
    ? v.venta_al_credito_json
    : Array.isArray(v.cuenta_cobrar?.cuotas_json)
      ? v.cuenta_cobrar.cuotas_json
      : [];
  const cuotasUi = rawCuotas.map((c, idx) => ({
    cuota: Number(c.cuota ?? idx + 1),
    fecha_de_pago: isoToNubefactDate(c.fecha_de_pago || c.fecha_vencimiento || ''),
    fecha_iso: normalizeDateToIso(c.fecha_de_pago || c.fecha_vencimiento || ''),
    importe: round2(c.importe ?? c.monto ?? 0),
  }));

  const detalles = Array.isArray(v.detalles)
    ? v.detalles.map(adaptDetalleVentaFromApi)
    : [];

  const pagosDetalle = Array.isArray(v.pagos_detalle_json)
    ? v.pagos_detalle_json
    : [];

  const clienteDocCode = v.cliente_tipo_documento
    ? String(v.cliente_tipo_documento).trim().toUpperCase()
    : '-';
  const clienteObj = {
    id: v.cliente_id ? String(v.cliente_id) : null,
    nombre: v.cliente_nombre || 'Clientes Varios',
    apellidos: '',
    docType:
      clienteDocCode === 'VARIOS' || !v.cliente_numero_documento
        ? '-'
        : clienteDocCode,
    documento: v.cliente_numero_documento || '-',
    docNumber: v.cliente_numero_documento || '-',
    direccion: v.cliente_direccion || '',
    correo: v.cliente_email || '',
  };

  const total = round2(v.total ?? 0);
  const subtotalSinIgv = round2(v.subtotal_sin_igv ?? total / 1.18);
  const igvTotal = round2(v.igv_total ?? total - subtotalSinIgv);
  const importeBruto = round2(v.importe_bruto ?? total);
  const descuentoTotal = round2(v.descuento_total ?? 0);
  const adelantoPagado = round2(v.adelanto_pagado ?? 0);

  return {
    id: String(v.id),
    venta_id: String(v.id),
    empresa_id: v.empresa_id ? String(v.empresa_id) : null,
    sucursal_id: String(v.sucursal_id),
    sucursalId: String(v.sucursal_id),
    sucursal_nombre: v.sucursal_nombre || null,
    caja_sesion_id: v.caja_sesion_id ? String(v.caja_sesion_id) : null,
    usuario_id: v.usuario_id ? String(v.usuario_id) : null,
    usuario_nombre: v.usuario_nombre || null,
    vendedor: v.usuario_nombre || 'Vendedor',
    cliente_id: v.cliente_id ? String(v.cliente_id) : null,
    cliente_nombre: v.cliente_nombre || 'Clientes Varios',
    cliente_tipo_documento: v.cliente_tipo_documento || null,
    cliente_numero_documento: v.cliente_numero_documento || null,
    cliente: clienteObj,
    serie_comprobante_id: v.serie_comprobante_id
      ? String(v.serie_comprobante_id)
      : null,
    metodo_pago_id: v.metodo_pago_id ? String(v.metodo_pago_id) : null,
    metodo_pago_nombre: v.metodo_pago_nombre || null,
    metodoPago: inferUiMetodoPagoKey(v),
    tipo_comprobante: tipoComprobante,
    tipo: uiTipo,
    serie: v.serie || '',
    correlativo: Number(v.correlativo ?? 0),
    numero: Number(v.correlativo ?? 0),
    numero_comprobante: numeroComprobante,
    condicion_pago: condicionPago,
    moneda: v.moneda || 'PEN',
    tipo_cambio: Number(v.tipo_cambio ?? 1),
    importe_bruto: importeBruto,
    subtotal: importeBruto,
    descuento_total: descuentoTotal,
    discountAmt: descuentoTotal,
    subtotal_sin_igv: subtotalSinIgv,
    opGravada: subtotalSinIgv,
    porcentaje_igv: Number(v.porcentaje_igv ?? 18),
    igvRate: Number(v.porcentaje_igv ?? 18),
    igv_total: igvTotal,
    igvMonto: igvTotal,
    total,
    adelanto_pagado: adelantoPagado,
    adelanto_monto: adelantoPagado,
    canal_emision: v.canal_emision || 'INTERNO_NV',
    comprobante_externo_sunat: v.comprobante_externo_sunat || null,
    estado_venta: estadoVenta,
    estado: isAnulada ? 'Anulado' : 'Activo',
    estado_sunat: v.estado_sunat || 'NO_APLICA',
    cantidad_items: Number(v.cantidad_items ?? detalles.length),
    fecha: v.fecha || v.created_at || null,
    fecha_anulacion: v.fecha_anulacion || null,
    motivo_anulacion: v.motivo_anulacion || null,
    anulado_por_id: v.anulado_por_id ? String(v.anulado_por_id) : null,
    anulado_por_nombre: v.anulado_por_nombre || null,
    anulado_por: v.anulado_por_nombre || null,
    referencia_pago: v.referencia_pago || null,
    pagos_detalle_json: pagosDetalle,
    pagos: pagosDetalle,
    venta_al_credito_json: Array.isArray(v.venta_al_credito_json)
      ? v.venta_al_credito_json
      : [],
    venta_al_credito: cuotasUi,
    aceptada_por_sunat:
      v.aceptada_por_sunat !== undefined ? v.aceptada_por_sunat : null,
    sunat_responsecode: v.sunat_responsecode || null,
    sunat_description: v.sunat_description || null,
    codigo_error_nubefact: v.codigo_error_nubefact ?? null,
    hash_cpe: v.hash_cpe || null,
    codigo_hash: v.hash_cpe || null,
    cadena_qr: v.cadena_qr || null,
    cadena_para_codigo_qr: v.cadena_qr || null,
    enlace_nubefact: v.enlace_nubefact || null,
    enlace: v.enlace_nubefact || null,
    enlace_pdf: v.enlace_pdf || null,
    enlace_del_pdf: v.enlace_pdf || null,
    enlace_xml: v.enlace_xml || null,
    enlace_del_xml: v.enlace_xml || null,
    enlace_cdr: v.enlace_cdr || null,
    enlace_del_cdr: v.enlace_cdr || null,
    observaciones: v.observaciones || null,
    detalles,
    items: detalles,
    cuenta_cobrar: v.cuenta_cobrar || null,
    saldo_pendiente: v.cuenta_cobrar
      ? round2(v.cuenta_cobrar.saldo_pendiente)
      : condicionPago === 'CREDITO'
        ? Math.max(0, round2(total - adelantoPagado))
        : 0,
    created_at: v.created_at || null,
    updated_at: v.updated_at || null,
  };
};

export const resolveApiTipoComprobante = (saleType) => {
  const key = String(saleType || 'Ticket').trim().toUpperCase();
  return UI_SALE_TYPE_TO_API[key] || 'NOTA_VENTA';
};

export const resolveSerieComprobanteForSale = (
  seriesList = [],
  sucursalId,
  saleType,
) => {
  const targetTipo = resolveApiTipoComprobante(saleType);
  const list = Array.isArray(seriesList) ? seriesList : [];
  const byBranch = list.filter(
    (s) =>
      s
      && s.activa !== false
      && String(s.tipo_comprobante || '').toUpperCase() === targetTipo
      && (!sucursalId || String(s.sucursal_id) === String(sucursalId)),
  );
  // Prioriza serie principal sobre serie de contingencia SOL
  return (
    byBranch.find((s) => !s.es_contingencia_sol)
    || byBranch[0]
    || list.find(
      (s) =>
        s
        && s.activa !== false
        && String(s.tipo_comprobante || '').toUpperCase() === targetTipo,
    )
    || null
  );
};

export const buildVentaApiPayload = (input = {}) => {
  const serieComprobanteId = toNullableUuid(input.serie_comprobante_id);
  if (!serieComprobanteId) {
    throw new Error(
      'No existe una serie activa configurada en la sucursal para este tipo de comprobante.',
    );
  }

  const tipoComprobante = resolveApiTipoComprobante(
    input.tipo_comprobante || input.saleType || 'NOTA_VENTA',
  );
  const condicionPago =
    String(input.condicion_pago || 'CONTADO').trim().toUpperCase() === 'CREDITO'
      ? 'CREDITO'
      : 'CONTADO';

  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (rawItems.length === 0) {
    throw new Error('La venta debe contener al menos un ítem.');
  }

  const items = rawItems.map((line) => {
    const src = line?.item || line || {};
    const rawTipo = String(
      line?.tipo_item || src._type || src.tipo || 'PRODUCTO',
    )
      .trim()
      .toUpperCase();
    const isService = rawTipo === 'SERVICIO';

    const cantidad = round3(line?.cantidad ?? line?.qty ?? src.qty ?? 0);
    if (!(cantidad > 0)) {
      throw new Error(
        `Cantidad inválida para '${src.nombre || line?.descripcion || 'ítem'}'.`,
      );
    }

    const precioConIgv = round2(
      line?.precio_unitario_con_igv
        ?? line?.precio_unitario
        ?? src.precio
        ?? src.precio_venta
        ?? 0,
    );
    const descuentoLinea = Math.max(
      0,
      round2(line?.descuento_linea ?? src.descuento_linea ?? 0),
    );
    const promocionId = toNullableUuid(line?.promocion_id ?? src.promocion_id);
    const descripcion =
      String(line?.descripcion || src.nombre || '').trim() || null;
    const codigoAfectacion = ['10', '20', '30'].includes(
      String(line?.codigo_afectacion_igv || src.codigo_afectacion_igv || '10'),
    )
      ? String(line?.codigo_afectacion_igv || src.codigo_afectacion_igv || '10')
      : '10';

    if (isService) {
      const servicioId = toNullableUuid(
        line?.servicio_id ?? src.servicio_id ?? src.parentProductId ?? src.id,
      );
      if (!servicioId) {
        throw new Error(
          `El servicio '${descripcion || 'sin nombre'}' no posee un UUID válido.`,
        );
      }
      return {
        tipo_item: 'SERVICIO',
        servicio_id: servicioId,
        promocion_id: promocionId,
        unidad_medida_sunat: 'ZZ',
        descripcion,
        codigo_afectacion_igv: codigoAfectacion,
        cantidad,
        precio_unitario_con_igv: precioConIgv,
        descuento_linea: descuentoLinea,
      };
    }

    const rawProdId =
      line?.producto_id
      ?? src.producto_id
      ?? src.parentProductId
      ?? (typeof src.id === 'string' && src.id.includes('::')
        ? src.id.split('::')[0]
        : src.id);
    const productoId = toNullableUuid(rawProdId);
    if (!productoId) {
      throw new Error(
        `El producto '${descripcion || 'sin nombre'}' no posee un UUID válido.`,
      );
    }

    const varianteId = toNullableUuid(
      line?.variante_id
        ?? src.variante_id
        ?? src.varianteId
        ?? (typeof src.id === 'string' && src.id.includes('::')
          ? src.id.split('::')[1]
          : null),
    );

    const existencias = Array.isArray(src.existencias) ? src.existencias : [];
    const matchedExistencia = varianteId
      ? existencias.find(
          (e) =>
            String(e.variante_id) === varianteId && Number(e.stock_actual) > 0,
        ) || existencias.find((e) => String(e.variante_id) === varianteId)
      : existencias.find((e) => Number(e.stock_actual) > 0) || existencias[0];

    const almacenId = toNullableUuid(
      line?.almacen_id
        ?? src.almacen_id
        ?? src.almacenId
        ?? matchedExistencia?.almacen_id
        ?? input.default_almacen_id,
    );
    if (!almacenId) {
      throw new Error(
        `No se encontró un almacén válido (almacen_id) para despachar '${descripcion || 'producto'}'.`,
      );
    }

    const loteId = toNullableUuid(
      line?.lote_id ?? src.lote_id ?? src.loteId ?? matchedExistencia?.lote_id,
    );

    const rawUnit = String(
      line?.unidad_medida_sunat
        || src.unidad_medida_codigo
        || src.unidadMedida
        || 'NIU',
    )
      .trim()
      .toUpperCase();
    const safeUnit =
      rawUnit === 'ZZ'
        ? 'NIU'
        : ['KGM', 'KILOGRAMO'].includes(rawUnit)
          ? 'KGM'
          : ['MTR', 'METRO'].includes(rawUnit)
            ? 'MTR'
            : ['LTR', 'LITRO'].includes(rawUnit)
              ? 'LTR'
              : rawUnit || 'NIU';

    return {
      tipo_item: 'PRODUCTO',
      producto_id: productoId,
      variante_id: varianteId,
      almacen_id: almacenId,
      lote_id: loteId,
      promocion_id: promocionId,
      unidad_medida_sunat: safeUnit,
      descripcion,
      codigo_afectacion_igv: codigoAfectacion,
      cantidad,
      precio_unitario_con_igv: precioConIgv,
      descuento_linea: descuentoLinea,
    };
  });

  const rawPagos = Array.isArray(input.pagos) ? input.pagos : [];
  const pagos = rawPagos
    .filter((p) => p && Number(p.monto) > 0)
    .map((p) => {
      const metodoPagoId = toNullableUuid(p.metodo_pago_id ?? p.metodoId);
      if (!metodoPagoId) {
        throw new Error(
          'Selecciona un método de pago válido sincronizado con el servidor.',
        );
      }
      return {
        metodo_pago_id: metodoPagoId,
        monto: round2(p.monto),
        cuenta_financiera_id: toNullableUuid(
          p.cuenta_financiera_id ?? p.cuenta_destino_id ?? p.cuenta_id,
        ),
        referencia: String(p.referencia || '').trim() || null,
      };
    });

  const rawCuotas = Array.isArray(input.cuotas) && input.cuotas.length > 0
    ? input.cuotas
    : Array.isArray(input.venta_al_credito)
      ? input.venta_al_credito
      : [];

  const cuotas =
    condicionPago === 'CREDITO'
      ? rawCuotas.map((c, idx) => {
          const isoDate = normalizeDateToIso(c.fecha_de_pago);
          if (!isoDate) {
            throw new Error(
              `Fecha de pago inválida en la cuota #${idx + 1} (${c.fecha_de_pago || ''}).`,
            );
          }
          return {
            cuota: Number(c.cuota ?? idx + 1),
            fecha_de_pago: isoDate,
            importe: round2(c.importe),
          };
        })
      : [];

  const comprobanteExterno = input.comprobante_externo_sunat
    ? String(input.comprobante_externo_sunat).trim().toUpperCase() || null
    : null;

  return {
    sucursal_id: toNullableUuid(input.sucursal_id ?? input.sucursalId),
    serie_comprobante_id: serieComprobanteId,
    tipo_comprobante: tipoComprobante,
    cliente_id: toNullableUuid(input.cliente_id ?? input.client?.id),
    condicion_pago: condicionPago,
    terminal_id: resolveActiveTerminalId(
      input.terminal_id || input.terminalId,
    ),
    caja_sesion_id: toNullableUuid(input.caja_sesion_id),
    moneda: String(input.moneda || 'PEN').trim().toUpperCase() === 'USD' ? 'USD' : 'PEN',
    tipo_cambio: Number(input.tipo_cambio ?? 1) || 1,
    descuento_global: Math.max(
      0,
      round2(input.descuento_global ?? input.discountAmt ?? 0),
    ),
    comprobante_externo_sunat: comprobanteExterno,
    oportunidad_origen_id: toNullableUuid(input.oportunidad_origen_id),
    observaciones: String(input.observaciones || '').trim() || null,
    items,
    pagos,
    cuotas,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   Paginación Estándar RN-10 (limit = 25)
   ────────────────────────────────────────────────────────────────────────── */

const adaptPaginated = (res, itemAdapter, fallbackLimit = 25) => {
  const rawItems = Array.isArray(res?.items)
    ? res.items
    : Array.isArray(res)
      ? res
      : [];
  const items = rawItems.map(itemAdapter).filter(Boolean);
  return {
    items,
    total: Number(res?.total ?? items.length),
    limit: Number(res?.limit ?? fallbackLimit),
    offset: Number(res?.offset ?? 0),
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   Servicio HTTP: 22 Endpoints del Módulo `pos_ventas` (/api/v1)
   ────────────────────────────────────────────────────────────────────────── */

export const posService = {
  isApiEnabled,
  getAuthToken,
  isUuid,
  resolveActiveTerminalId,
  formatPosApiError,

  // ── A. Clientes (6 rutas) ──────────────────────────────────────────────────
  async listClientes(
    {
      q,
      tipo_documento_id,
      segmento,
      activo,
      sucursal_id,
      limit = 25,
      offset = 0,
    } = {},
    { tiposDocMap = null, ...options } = {},
  ) {
    const res = await apiClient.get('/api/v1/clientes', {
      ...options,
      params: {
        q,
        tipo_documento_id,
        segmento,
        activo,
        sucursal_id,
        limit,
        offset,
      },
    });
    return adaptPaginated(
      res,
      (row) => adaptClienteFromApi(row, { tiposDocMap }),
      limit,
    );
  },

  async getCliente(clienteId, { tiposDocMap = null, ...options } = {}) {
    const res = await apiClient.get(`/api/v1/clientes/${clienteId}`, options);
    return adaptClienteFromApi(res, { tiposDocMap });
  },

  async createCliente(
    input,
    { tiposDocumento = [], tiposDocMap = null, ...options } = {},
  ) {
    const payload = buildClienteApiPayload(input, {
      tiposDocumento,
      isUpdate: false,
    });
    const res = await apiClient.post('/api/v1/clientes', payload, options);
    return adaptClienteFromApi(res, { tiposDocMap });
  },

  async updateCliente(
    clienteId,
    input,
    { tiposDocumento = [], tiposDocMap = null, ...options } = {},
  ) {
    const payload = buildClienteApiPayload(input, {
      tiposDocumento,
      isUpdate: true,
    });
    const res = await apiClient.put(
      `/api/v1/clientes/${clienteId}`,
      payload,
      options,
    );
    return adaptClienteFromApi(res, { tiposDocMap });
  },

  async toggleClienteEstado(
    clienteId,
    activo,
    { tiposDocMap = null, ...options } = {},
  ) {
    const res = await apiClient.patch(
      `/api/v1/clientes/${clienteId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
    return adaptClienteFromApi(res, { tiposDocMap });
  },

  async deleteCliente(clienteId, options = {}) {
    return apiClient.delete(`/api/v1/clientes/${clienteId}`, options);
  },

  // ── B. Promociones (5 rutas) ───────────────────────────────────────────────
  async listPromociones(
    {
      q,
      tipo,
      aplica_a,
      sucursal_id,
      solo_vigentes,
      activo,
      activa,
      limit = 25,
      offset = 0,
    } = {},
    options = {},
  ) {
    const res = await apiClient.get('/api/v1/promociones', {
      ...options,
      params: {
        q,
        tipo,
        aplica_a,
        sucursal_id,
        solo_vigentes,
        activo,
        activa,
        limit,
        offset,
      },
    });
    return adaptPaginated(res, adaptPromocionFromApi, limit);
  },

  async createPromocion(input, options = {}) {
    const payload = buildPromocionApiPayload(input);
    const res = await apiClient.post('/api/v1/promociones', payload, options);
    return adaptPromocionFromApi(res);
  },

  async updatePromocion(promocionId, input, options = {}) {
    const payload = buildPromocionApiPayload(input);
    const res = await apiClient.put(
      `/api/v1/promociones/${promocionId}`,
      payload,
      options,
    );
    return adaptPromocionFromApi(res);
  },

  async togglePromocionEstado(promocionId, activa, options = {}) {
    const res = await apiClient.patch(
      `/api/v1/promociones/${promocionId}/estado`,
      { activa: Boolean(activa) },
      options,
    );
    return adaptPromocionFromApi(res);
  },

  async deletePromocion(promocionId, options = {}) {
    return apiClient.delete(`/api/v1/promociones/${promocionId}`, options);
  },

  // ── C. Sesiones de Caja y Arqueo (6 rutas) ─────────────────────────────────
  async listCajaSesiones(
    {
      sucursal_id,
      usuario_id,
      estado,
      desde,
      hasta,
      limit = 25,
      offset = 0,
    } = {},
    options = {},
  ) {
    const res = await apiClient.get('/api/v1/caja/sesiones', {
      ...withTerminalHeader(options),
      params: {
        sucursal_id,
        usuario_id,
        estado,
        desde,
        hasta,
        limit,
        offset,
      },
    });
    return adaptPaginated(res, adaptCajaSesionFromApi, limit);
  },

  async getCajaActiva(sucursalId = null, options = {}) {
    const res = await apiClient.get('/api/v1/caja/sesiones/activa', {
      ...withTerminalHeader(options),
      params: {
        sucursal_id: toNullableUuid(sucursalId) || undefined,
      },
    });
    return adaptCajaEstadoSedeFromApi(res);
  },

  async abrirCajaSesion(input, options = {}) {
    const payload = buildAbrirCajaPayload(input);
    const res = await apiClient.post(
      '/api/v1/caja/sesiones/abrir',
      payload,
      withTerminalHeader(options, payload.terminal_id),
    );
    return adaptCajaSesionFromApi(res);
  },

  async registrarMovimientoCaja(sesionId, input, options = {}) {
    const payload = buildMovimientoCajaPayload(input);
    const res = await apiClient.post(
      `/api/v1/caja/sesiones/${sesionId}/movimientos`,
      payload,
      withTerminalHeader(options, payload.terminal_id),
    );
    return adaptCajaSesionFromApi(res);
  },

  async cerrarCajaSesion(sesionId, input, options = {}) {
    const payload = buildCerrarCajaPayload(input);
    const res = await apiClient.post(
      `/api/v1/caja/sesiones/${sesionId}/cerrar`,
      payload,
      withTerminalHeader(options, payload.terminal_id),
    );
    return adaptCajaSesionFromApi(res);
  },

  async desbloquearCajaSesion(sesionId, input, options = {}) {
    const payload = buildDesbloquearCajaPayload(input);
    const res = await apiClient.post(
      `/api/v1/caja/sesiones/${sesionId}/desbloquear`,
      payload,
      withTerminalHeader(options, payload.terminal_id),
    );
    return adaptCajaSesionFromApi(res);
  },

  // ── D. Ventas POS Atómicas y TBF (5 rutas) ─────────────────────────────────
  async listVentas(
    {
      sucursal_id,
      caja_sesion_id,
      cliente_id,
      usuario_id,
      tipo_comprobante,
      condicion_pago,
      estado_venta,
      estado_sunat,
      canal_emision,
      desde,
      hasta,
      q,
      limit = 25,
      offset = 0,
    } = {},
    options = {},
  ) {
    const res = await apiClient.get('/api/v1/ventas', {
      ...withTerminalHeader(options),
      params: {
        sucursal_id,
        caja_sesion_id,
        cliente_id,
        usuario_id,
        tipo_comprobante,
        condicion_pago,
        estado_venta,
        estado_sunat,
        canal_emision,
        desde,
        hasta,
        q,
        limit,
        offset,
      },
    });
    return adaptPaginated(res, adaptVentaFromApi, limit);
  },

  async getVenta(ventaId, options = {}) {
    const res = await apiClient.get(
      `/api/v1/ventas/${ventaId}`,
      withTerminalHeader(options),
    );
    return adaptVentaFromApi(res);
  },

  async createVenta(input, options = {}) {
    const payload = buildVentaApiPayload(input);
    const res = await apiClient.post(
      '/api/v1/ventas',
      payload,
      withTerminalHeader(options, payload.terminal_id),
    );
    return adaptVentaFromApi(res);
  },

  async vincularComprobanteSol(ventaId, comprobanteExternoSunat, options = {}) {
    const clean = String(comprobanteExternoSunat || '').trim().toUpperCase();
    const res = await apiClient.patch(
      `/api/v1/ventas/${ventaId}/vincular-sol`,
      { comprobante_externo_sunat: clean },
      withTerminalHeader(options),
    );
    return adaptVentaFromApi(res);
  },

  async anularVenta(ventaId, motivoAnulacion, options = {}) {
    const clean = String(motivoAnulacion || '').trim();
    const res = await apiClient.post(
      `/api/v1/ventas/${ventaId}/anular`,
      { motivo_anulacion: clean },
      withTerminalHeader(options),
    );
    return adaptVentaFromApi(res);
  },
};

export default posService;
