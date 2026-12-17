import apiClient, { ApiError, isApiEnabled } from './apiClient.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FINGERPRINT_STORAGE_KEY = 'ersoft_terminal_fingerprint';

export const isUuid = (value) =>
  UUID_REGEX.test(String(value || '').trim());

export const toNullableUuid = (value) => {
  const clean = String(value || '').trim();
  return UUID_REGEX.test(clean) ? clean : null;
};

const round2 = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(2));
};

const cleanOpt = (value) => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const normalizeDateToIso = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const isoPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoPrefix ? isoPrefix[1] : '';
};

const inferTipoDocumento = (numeroDocumento) => {
  const clean = String(numeroDocumento || '').trim();
  if (!clean) return '';
  if (/^\d{11}$/.test(clean)) return 'RUC';
  if (/^\d{8}$/.test(clean)) return 'DNI';
  if (/^[A-Za-z0-9]{9}$/.test(clean)) return 'CE';
  return 'PASAPORTE';
};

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
      // Ignora errores de storage en entornos aislados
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
   Traductor de Errores HTTP de Tesorería (403, 409, 422)
   ────────────────────────────────────────────────────────────────────────── */

export const formatTesoreriaApiError = (
  err,
  fallbackMessage = 'No se pudo completar la operación de Tesorería.',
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
      if (upper.includes('CORPORATIV') || upper.includes('MASTER')) {
        return detailStr || 'Solo el rol MASTER puede operar cuentas corporativas o el balance inicial.';
      }
      return (
        detailStr
        || 'Permiso denegado: tu rol no está autorizado para esta operación o sucursal.'
      );
    }

    if (status === 409) {
      if (upper.includes('SOBREGIRO') || upper.includes('SALDO INSUFICIENTE')) {
        return detailStr || 'Saldo insuficiente en la cuenta seleccionada (sobregiro no permitido).';
      }
      if (upper.includes('SALDO') && (upper.includes('ELIMINAR') || upper.includes('DESACTIVAR') || upper.includes('CERO'))) {
        return detailStr || 'Solo se puede eliminar o desactivar una cuenta financiera con saldo en 0.00.';
      }
      if (upper.includes('YA EXISTE') || upper.includes('DUPLICAD')) {
        return detailStr || 'Ya existe un registro duplicado con estos datos.';
      }
      if (upper.includes('RESUELTA') || upper.includes('PENDIENTE_APROBACION')) {
        return detailStr || 'Esta rendición ya fue aprobada o rechazada previamente.';
      }
      if (upper.includes('CAJA') || upper.includes('TERMINAL')) {
        return detailStr || 'No existe una sesión de caja abierta válida en esta terminal para desembolso en efectivo.';
      }
      if (upper.includes('PAGAD') || upper.includes('SALDO PENDIENTE') || upper.includes('EXCEDE')) {
        return detailStr || 'El abono excede el saldo pendiente o la cuenta ya está cancelada.';
      }
      return detailStr || 'Conflicto de estado en la operación de tesorería (HTTP 409).';
    }

    if (status === 422) {
      if (upper.includes('RUS')) {
        return 'El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).';
      }
      if (upper.includes('IGV') || upper.includes('SUBTOTAL')) {
        return detailStr || 'Inconsistencia tributaria: subtotal_sin_igv + monto_igv debe coincidir con el monto total (RN-02).';
      }
      if (upper.includes('FECHA_VENCIMIENTO')) {
        return detailStr || 'La fecha de vencimiento debe ser mayor o igual a la fecha de emisión.';
      }
      return detailStr || 'Los datos enviados no cumplen las reglas de validación (HTTP 422).';
    }

    if (detailStr) return detailStr;
  }

  return typeof err === 'string' && err.trim() ? err.trim() : fallbackMessage;
};

/* ──────────────────────────────────────────────────────────────────────────
   1. Adaptadores de Proveedores (/api/v1/proveedores) — RN-04 (Sin RUS)
   ────────────────────────────────────────────────────────────────────────── */

export const normalizeProveedorDocCode = (rawCode) => {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (clean === 'RUS') {
    throw new Error('El tipo de documento RUS está eliminado y prohibido en ERSOFT v1.1.0 (RN-04).');
  }
  if (!clean) return 'RUC';
  return clean;
};

export const resolveTipoDocumentoId = (docCode, tiposDocListOrMap = null) => {
  const code = normalizeProveedorDocCode(docCode);
  if (isUuid(docCode)) return String(docCode);

  const items = tiposDocListOrMap instanceof Map
    ? Array.from(tiposDocListOrMap.values())
    : Array.isArray(tiposDocListOrMap)
      ? tiposDocListOrMap
      : [];

  const found = items.find((item) => {
    const c = String(item?.codigo || item?.code || '').trim().toUpperCase();
    const n = String(item?.nombre || '').trim().toUpperCase();
    return c === code || n === code;
  });
  return found?.id ? String(found.id) : null;
};

export const adaptProveedorFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const rawCode = String(row.tipo_documento_codigo || '').trim().toUpperCase();
  const safeCode = rawCode && rawCode !== 'RUS' ? rawCode : inferTipoDocumento(row.numero_documento);

  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: row.sucursal_id ? String(row.sucursal_id) : null,
    sucursal_nombre: row.sucursal_nombre || null,
    tipo_documento_id: row.tipo_documento_id ? String(row.tipo_documento_id) : null,
    tipo_documento_codigo: safeCode,
    tipo_documento: safeCode,
    tipo_documento_nombre: row.tipo_documento_nombre || safeCode,
    numero_documento: String(row.numero_documento || ''),
    razon_social: String(row.razon_social || ''),
    nombre_comercial: row.nombre_comercial || '',
    contacto_nombre: row.contacto_nombre || '',
    direccion: row.direccion || '',
    telefono: row.telefono || '',
    email: row.email || '',
    cuenta_bancaria: row.cuenta_bancaria || '',
    cci: row.cci || '',
    activo: row.activo !== false,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
};

export const buildProveedorPayload = (input = {}, { tiposDoc = null } = {}) => {
  const code = normalizeProveedorDocCode(input.tipo_documento_codigo || input.tipo_documento || 'RUC');
  const tipoDocumentoId =
    toNullableUuid(input.tipo_documento_id)
    || resolveTipoDocumentoId(code, tiposDoc);

  if (!tipoDocumentoId) {
    throw new Error(`No se encontró el catálogo oficial para el tipo de documento ${code}.`);
  }

  return {
    sucursal_id: toNullableUuid(input.sucursal_id),
    tipo_documento_id: tipoDocumentoId,
    tipo_documento_codigo: code,
    numero_documento: String(input.numero_documento || '').trim(),
    razon_social: String(input.razon_social || '').trim(),
    nombre_comercial: cleanOpt(input.nombre_comercial),
    contacto_nombre: cleanOpt(input.contacto_nombre),
    direccion: cleanOpt(input.direccion),
    telefono: cleanOpt(input.telefono),
    email: cleanOpt(input.email),
    cuenta_bancaria: cleanOpt(input.cuenta_bancaria),
    cci: cleanOpt(input.cci),
    activo: input.activo !== false,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   2. Adaptadores de Balance Inicial (/api/v1/tesoreria/balance-inicial) — RN-01
   ────────────────────────────────────────────────────────────────────────── */

export const adaptBalanceInicialFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: row.sucursal_id ? String(row.sucursal_id) : null,
    sucursal_nombre: row.sucursal_nombre || null,
    usuario_id: row.usuario_id ? String(row.usuario_id) : null,
    usuario_registro: row.usuario_nombre || 'Usuario',
    usuario_nombre: row.usuario_nombre || 'Usuario',
    lote_referencia_id: row.lote_referencia_id ? String(row.lote_referencia_id) : null,
    tipo: String(row.tipo || 'CAPITAL_CAJA'),
    concepto: String(row.concepto || ''),
    referencia: row.referencia || '',
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    monto: Number(row.monto ?? 0),
    fecha: normalizeDateToIso(row.fecha),
    observaciones: row.observaciones || '',
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
};

export const buildBalanceInicialPayload = (input = {}, existing = null) => {
  const monto = round2(input.monto ?? existing?.monto ?? 0);
  if (!Number.isFinite(monto) || monto < 0) {
    throw new Error('El monto del balance inicial debe ser mayor o igual a 0.');
  }
  const fecha = normalizeDateToIso(input.fecha ?? existing?.fecha);
  const payload = {
    sucursal_id: toNullableUuid(input.sucursal_id ?? existing?.sucursal_id),
    lote_referencia_id: toNullableUuid(input.lote_referencia_id ?? existing?.lote_referencia_id),
    tipo: String(input.tipo || existing?.tipo || 'CAPITAL_CAJA').trim().toUpperCase(),
    concepto: String(input.concepto ?? existing?.concepto ?? '').trim(),
    referencia: cleanOpt(input.referencia ?? existing?.referencia),
    moneda: String(input.moneda || existing?.moneda || 'PEN').trim().toUpperCase(),
    monto,
    observaciones: cleanOpt(input.observaciones ?? existing?.observaciones),
  };
  if (fecha) payload.fecha = fecha;
  return payload;
};

/* ──────────────────────────────────────────────────────────────────────────
   3. Adaptadores de Cuentas Financieras y Liquidez
   ────────────────────────────────────────────────────────────────────────── */

export const adaptCuentaFinancieraFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const esCorporativa = Boolean(row.es_corporativa);
  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: esCorporativa ? null : (row.sucursal_id ? String(row.sucursal_id) : null),
    sucursal_nombre: row.sucursal_nombre || null,
    es_corporativa: esCorporativa,
    codigo: row.codigo || null,
    nombre: String(row.nombre || ''),
    tipo_cuenta: String(row.tipo_cuenta || 'BANCO').toUpperCase(),
    entidad: row.entidad || '',
    numero_referencia: row.numero_referencia || '',
    cci: row.cci || '',
    titular: row.titular || '',
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    saldo_inicial: Number(row.saldo_inicial ?? 0),
    saldo_actual: Number(row.saldo_actual ?? 0),
    permite_sobregiro: Boolean(row.permite_sobregiro),
    activa: row.activa !== false,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
};

export const buildCuentaFinancieraCreatePayload = (input = {}) => {
  const esCorporativa = Boolean(input.es_corporativa);
  return {
    sucursal_id: esCorporativa ? null : toNullableUuid(input.sucursal_id),
    es_corporativa: esCorporativa,
    codigo: cleanOpt(input.codigo),
    nombre: String(input.nombre || '').trim(),
    tipo_cuenta: String(input.tipo_cuenta || 'EFECTIVO').trim().toUpperCase(),
    entidad: cleanOpt(input.entidad),
    numero_referencia: cleanOpt(input.numero_referencia),
    cci: cleanOpt(input.cci),
    titular: cleanOpt(input.titular),
    moneda: String(input.moneda || 'PEN').trim().toUpperCase(),
    saldo_inicial: round2(input.saldo_inicial ?? 0),
    permite_sobregiro: Boolean(input.permite_sobregiro),
    activa: input.activa !== false,
  };
};

export const buildCuentaFinancieraUpdatePayload = (input = {}, existing = null) => ({
  codigo: cleanOpt(input.codigo !== undefined ? input.codigo : existing?.codigo),
  nombre: String(input.nombre ?? existing?.nombre ?? '').trim(),
  tipo_cuenta: String(input.tipo_cuenta || existing?.tipo_cuenta || 'EFECTIVO').trim().toUpperCase(),
  entidad: cleanOpt(input.entidad !== undefined ? input.entidad : existing?.entidad),
  numero_referencia: cleanOpt(
    input.numero_referencia !== undefined ? input.numero_referencia : existing?.numero_referencia,
  ),
  cci: cleanOpt(input.cci !== undefined ? input.cci : existing?.cci),
  titular: cleanOpt(input.titular !== undefined ? input.titular : existing?.titular),
  permite_sobregiro: Boolean(
    input.permite_sobregiro !== undefined ? input.permite_sobregiro : existing?.permite_sobregiro,
  ),
  activa: input.activa !== undefined ? Boolean(input.activa) : (existing?.activa !== false),
});

export const adaptLiquidezFromApi = (row, cuentas = []) => {
  const pen = row?.pen || row?.monedas?.PEN || {};
  const usd = row?.usd || row?.monedas?.USD || {};

  const cuentasPen = (Array.isArray(cuentas) ? cuentas : []).filter(
    (c) => c && c.activa !== false && String(c.moneda || 'PEN').toUpperCase() === 'PEN',
  );
  const sumTipo = (tipo) =>
    round2(
      cuentasPen
        .filter((c) => c.tipo_cuenta === tipo)
        .reduce((acc, c) => acc + Number(c.saldo_actual ?? 0), 0),
    );

  const efectivoCajas = round2(pen.efectivo_cajas_abiertas ?? 0);
  const efectivoCuentas = sumTipo('EFECTIVO');
  const bancos = sumTipo('BANCO');
  const billeteras = sumTipo('BILLETERA_DIGITAL');
  const pasarela = sumTipo('PASARELA_POS');

  const total = round2(pen.saldo_real ?? pen.saldo_cuentas_financieras ?? 0);
  const cxcPendiente = round2(pen.cxc_pendiente ?? 0);
  const cxpPendiente = round2(pen.cxp_pendiente ?? 0);
  const proyectada = round2(pen.liquidez_proyectada ?? (total + cxcPendiente - cxpPendiente));

  return {
    sucursal_id: row?.sucursal_id ? String(row.sucursal_id) : null,
    incluir_corporativas: row?.incluir_corporativas !== false,
    total,
    efectivo: round2(efectivoCuentas + efectivoCajas),
    efectivoCajasAbiertas: efectivoCajas,
    saldoCuentasFinancieras: round2(pen.saldo_cuentas_financieras ?? 0),
    bancos,
    billeteras,
    pasarela,
    cxcPendiente,
    cxpPendiente,
    proyectada,
    pen: {
      moneda: 'PEN',
      saldo_cuentas_financieras: round2(pen.saldo_cuentas_financieras ?? 0),
      efectivo_cajas_abiertas: efectivoCajas,
      saldo_real: total,
      cxc_pendiente: cxcPendiente,
      cxp_pendiente: cxpPendiente,
      liquidez_proyectada: proyectada,
    },
    usd: {
      moneda: 'USD',
      saldo_cuentas_financieras: round2(usd.saldo_cuentas_financieras ?? 0),
      efectivo_cajas_abiertas: round2(usd.efectivo_cajas_abiertas ?? 0),
      saldo_real: round2(usd.saldo_real ?? 0),
      cxc_pendiente: round2(usd.cxc_pendiente ?? 0),
      cxp_pendiente: round2(usd.cxp_pendiente ?? 0),
      liquidez_proyectada: round2(usd.liquidez_proyectada ?? 0),
    },
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   4. Adaptadores de Movimientos de Tesorería y Transferencias (RN-08)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptMovimientoTesoreriaFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: row.sucursal_id ? String(row.sucursal_id) : null,
    sucursal_nombre: row.sucursal_nombre || null,
    cuenta_id: String(row.cuenta_id),
    cuenta_nombre: row.cuenta_nombre || '',
    metodo_pago_id: row.metodo_pago_id ? String(row.metodo_pago_id) : null,
    metodo_pago_nombre: row.metodo_pago_nombre || null,
    caja_sesion_id: row.caja_sesion_id ? String(row.caja_sesion_id) : null,
    venta_id: row.venta_id ? String(row.venta_id) : null,
    usuario_id: row.usuario_id ? String(row.usuario_id) : null,
    usuario_nombre: row.usuario_nombre || 'Sistema',
    conciliado_por_id: row.conciliado_por_id ? String(row.conciliado_por_id) : null,
    conciliado_por_nombre: row.conciliado_por_nombre || null,
    transferencia_ref_id: row.transferencia_ref_id ? String(row.transferencia_ref_id) : null,
    tipo: String(row.tipo || 'INGRESO').toUpperCase(),
    origen_modulo: String(row.origen_modulo || 'CAJA').toUpperCase(),
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    monto: Number(row.monto ?? 0),
    saldo_anterior: Number(row.saldo_anterior ?? 0),
    saldo_posterior: Number(row.saldo_posterior ?? 0),
    referencia_documento: row.referencia_documento || '',
    concepto: String(row.concepto || ''),
    estado_conciliacion: String(row.estado_conciliacion || 'POR_CONCILIAR').toUpperCase(),
    fecha_conciliacion: row.fecha_conciliacion || null,
    fecha: row.fecha || row.created_at || '',
    created_at: row.created_at || null,
  };
};

export const buildTransferenciaPayload = (input = {}) => {
  const cuentaOrigenId = toNullableUuid(input.cuenta_origen_id);
  const cuentaDestinoId = toNullableUuid(input.cuenta_destino_id);
  if (!cuentaOrigenId || !cuentaDestinoId) {
    throw new Error('Selecciona cuentas de origen y destino válidas.');
  }
  if (cuentaOrigenId === cuentaDestinoId) {
    throw new Error('La cuenta origen y destino deben ser distintas.');
  }
  const monto = round2(input.monto);
  if (!(monto > 0)) {
    throw new Error('El monto de la transferencia debe ser mayor a 0.');
  }
  const rawConcepto = String(input.concepto || '').trim();
  return {
    cuenta_origen_id: cuentaOrigenId,
    cuenta_destino_id: cuentaDestinoId,
    monto,
    concepto: rawConcepto.length >= 3 ? rawConcepto : 'Transferencia interna',
    referencia_documento: cleanOpt(input.referencia_documento ?? input.referencia),
    sucursal_id: toNullableUuid(input.sucursal_id),
  };
};

export const adaptTransferenciaFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const salida = adaptMovimientoTesoreriaFromApi(row.movimiento_salida);
  const entrada = adaptMovimientoTesoreriaFromApi(row.movimiento_entrada);
  return {
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    monto: Number(row.monto ?? 0),
    concepto: String(row.concepto || ''),
    cuenta_origen_id: String(row.cuenta_origen_id),
    cuenta_origen_saldo_actual: Number(row.cuenta_origen_saldo_actual ?? 0),
    cuenta_destino_id: String(row.cuenta_destino_id),
    cuenta_destino_saldo_actual: Number(row.cuenta_destino_saldo_actual ?? 0),
    salida,
    entrada,
    movimiento_salida: salida,
    movimiento_entrada: entrada,
    transferencia_ref_id:
      salida?.transferencia_ref_id
      || entrada?.transferencia_ref_id
      || salida?.id
      || '',
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   5. Adaptadores de CxC / CxP y Abonos (/api/v1/tesoreria/cuentas-cobrar-pagar)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptAbonoFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const usaCaja = Boolean(row.caja_sesion_id) && !row.cuenta_financiera_id;
  return {
    id: String(row.id),
    fecha: normalizeDateToIso(row.fecha_operacion || row.created_at),
    fecha_operacion: row.fecha_operacion || null,
    monto: Number(row.monto ?? 0),
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    destino_fondos: usaCaja ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
    caja_id: row.caja_sesion_id ? String(row.caja_sesion_id) : null,
    caja_sesion_id: row.caja_sesion_id ? String(row.caja_sesion_id) : null,
    cuenta_financiera_id: row.cuenta_financiera_id ? String(row.cuenta_financiera_id) : null,
    cuenta_financiera_nombre: row.cuenta_financiera_nombre || null,
    movimiento_tesoreria_id: row.movimiento_tesoreria_id ? String(row.movimiento_tesoreria_id) : null,
    metodo_pago_id: row.metodo_pago_id ? String(row.metodo_pago_id) : null,
    metodo_pago: row.metodo_pago_nombre || (usaCaja ? 'Efectivo' : 'Transferencia'),
    referencia: row.comprobante_referencia || '',
    usuario: row.usuario_responsable_nombre || 'Usuario',
    observaciones: row.observaciones || '',
  };
};

export const adaptCuentaCobrarPagarFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const terceroDoc = String(row.tercero_documento || '');
  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: String(row.sucursal_id),
    sucursal_nombre: row.sucursal_nombre || null,
    venta_id: row.venta_id ? String(row.venta_id) : null,
    cliente_id: row.cliente_id ? String(row.cliente_id) : null,
    cliente_nombre: row.cliente_nombre || null,
    proveedor_id: row.proveedor_id ? String(row.proveedor_id) : null,
    proveedor_nombre: row.proveedor_nombre || null,
    usuario_id: row.usuario_id ? String(row.usuario_id) : null,
    tipo: String(row.tipo || 'POR_COBRAR').toUpperCase(),
    cliente_proveedor_nombre: String(row.tercero_nombre || row.cliente_nombre || row.proveedor_nombre || ''),
    tercero_nombre: String(row.tercero_nombre || ''),
    tipo_documento: inferTipoDocumento(terceroDoc),
    documento_identidad: terceroDoc,
    tercero_documento: terceroDoc,
    comprobante_referencia: row.comprobante_referencia || '',
    concepto: String(row.concepto || ''),
    tiene_credito_fiscal_igv: Boolean(row.tiene_credito_fiscal_igv),
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    monto_total: Number(row.monto_total ?? 0),
    subtotal_sin_igv: Number(row.subtotal_sin_igv ?? 0),
    igv_monto: Number(row.igv_monto ?? 0),
    monto_pagado: Number(row.monto_pagado ?? 0),
    saldo_pendiente: Number(row.saldo_pendiente ?? 0),
    cuotas_json: Array.isArray(row.cuotas_json) ? row.cuotas_json : [],
    estado: String(row.estado || 'PENDIENTE').toUpperCase(),
    fecha_emision: normalizeDateToIso(row.fecha_emision),
    fecha_vencimiento: normalizeDateToIso(row.fecha_vencimiento),
    observaciones: row.observaciones || '',
    abonos: Array.isArray(row.abonos) ? row.abonos.map(adaptAbonoFromApi).filter(Boolean) : [],
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
};

export const buildCxPPayload = (input = {}) => {
  const montoTotal = round2(input.monto_total);
  if (!(montoTotal > 0)) {
    throw new Error('El monto total de la obligación CxP debe ser mayor a 0.');
  }
  const fechaEmision = normalizeDateToIso(input.fecha_emision);
  const fechaVencimiento = normalizeDateToIso(input.fecha_vencimiento);
  if (!fechaVencimiento) {
    throw new Error('La fecha de vencimiento es obligatoria.');
  }
  const proveedorId = toNullableUuid(input.proveedor_id);
  const terceroNombre = cleanOpt(input.tercero_nombre ?? input.cliente_proveedor_nombre);
  if (!proveedorId && !terceroNombre) {
    throw new Error('Debe indicar un proveedor o razón social para la obligación CxP.');
  }

  const payload = {
    sucursal_id: toNullableUuid(input.sucursal_id),
    tipo: 'POR_PAGAR',
    proveedor_id: proveedorId,
    tercero_nombre: terceroNombre,
    tercero_documento: cleanOpt(input.tercero_documento ?? input.documento_identidad),
    comprobante_referencia: cleanOpt(input.comprobante_referencia),
    concepto: String(input.concepto || '').trim(),
    tiene_credito_fiscal_igv: Boolean(input.tiene_credito_fiscal_igv),
    moneda: String(input.moneda || 'PEN').trim().toUpperCase(),
    monto_total: montoTotal,
    fecha_vencimiento: fechaVencimiento,
    cuotas_json: Array.isArray(input.cuotas_json) ? input.cuotas_json : [],
    observaciones: cleanOpt(input.observaciones),
  };
  if (fechaEmision) payload.fecha_emision = fechaEmision;
  return payload;
};

export const buildAbonoCuentaPayload = (input = {}, { terminalId = null } = {}) => {
  const metodoPagoId = toNullableUuid(input.metodo_pago_id ?? input.metodoPagoId);
  if (!metodoPagoId) {
    throw new Error('Selecciona un método de pago válido con identificador oficial.');
  }
  const monto = round2(input.monto);
  if (!(monto > 0)) {
    throw new Error('El monto del abono debe ser mayor a 0.');
  }

  const destinoFondos = String(input.destino_fondos ?? input.destinoFondos ?? '').toUpperCase();
  const cuentaFinId = toNullableUuid(input.cuenta_financiera_id ?? input.cuentaFinancieraId);
  const cajaSesionId = toNullableUuid(input.caja_sesion_id ?? input.cajaSesionId);
  const esEfectivo =
    destinoFondos === 'CAJA_ACTIVA'
    || (Boolean(cajaSesionId) && !cuentaFinId);

  if (esEfectivo) {
    return {
      metodo_pago_id: metodoPagoId,
      monto,
      cuenta_financiera_id: null,
      caja_sesion_id: cajaSesionId,
      terminal_id: resolveActiveTerminalId(input.terminal_id ?? terminalId),
      concepto: cleanOpt(input.concepto),
      referencia_documento: cleanOpt(input.referencia_documento ?? input.referencia),
      observaciones: cleanOpt(input.observaciones),
    };
  }

  if (!cuentaFinId) {
    throw new Error('Selecciona la cuenta financiera activa para registrar el movimiento.');
  }

  return {
    metodo_pago_id: metodoPagoId,
    monto,
    cuenta_financiera_id: cuentaFinId,
    caja_sesion_id: null,
    terminal_id: null,
    concepto: cleanOpt(input.concepto),
    referencia_documento: cleanOpt(input.referencia_documento ?? input.referencia),
    observaciones: cleanOpt(input.observaciones),
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   6. Adaptadores de Rendiciones de Gastos (/api/v1/tesoreria/rendiciones)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptRendicionFromApi = (row) => {
  if (!row || typeof row !== 'object') return null;
  const usaCaja = Boolean(row.caja_sesion_id) && !row.cuenta_financiera_id;
  return {
    id: String(row.id),
    empresa_id: row.empresa_id ? String(row.empresa_id) : null,
    sucursal_id: String(row.sucursal_id),
    sucursal_nombre: row.sucursal_nombre || null,
    categoria: String(row.categoria_gasto || 'OTROS').toUpperCase(),
    categoria_gasto: String(row.categoria_gasto || 'OTROS').toUpperCase(),
    concepto: String(row.concepto || ''),
    comprobante_referencia: row.comprobante_referencia || '',
    moneda: String(row.moneda || 'PEN').toUpperCase(),
    tiene_credito_fiscal_igv: Boolean(row.tiene_credito_fiscal_igv),
    subtotal_sin_igv: Number(row.subtotal_sin_igv ?? 0),
    monto_igv: Number(row.monto_igv ?? 0),
    monto: Number(row.monto ?? 0),
    estado: String(row.estado || 'PENDIENTE_APROBACION').toUpperCase(),
    motivo_rechazo: row.motivo_rechazo || '',
    observaciones: row.observaciones || '',
    usuario_responsable: row.usuario_responsable_nombre || 'Usuario',
    usuario_responsable_id: row.usuario_responsable_id ? String(row.usuario_responsable_id) : null,
    usuario_aprobador: row.usuario_aprobador_nombre || null,
    usuario_aprobador_id: row.usuario_aprobador_id ? String(row.usuario_aprobador_id) : null,
    metodo_pago_id: row.metodo_pago_id ? String(row.metodo_pago_id) : null,
    metodo_pago_sugerido_id: row.metodo_pago_id ? String(row.metodo_pago_id) : null,
    metodo_pago_nombre: row.metodo_pago_nombre || null,
    cuenta_financiera_id: row.cuenta_financiera_id ? String(row.cuenta_financiera_id) : null,
    cuenta_financiera_nombre: row.cuenta_financiera_nombre || null,
    caja_sesion_id: row.caja_sesion_id ? String(row.caja_sesion_id) : null,
    movimiento_tesoreria_id: row.movimiento_tesoreria_id ? String(row.movimiento_tesoreria_id) : null,
    destino_fondos: row.caja_sesion_id ? 'CAJA_ACTIVA' : (row.cuenta_financiera_id ? 'CUENTA_FINANCIERA' : null),
    origen_sugerido: usaCaja ? 'CAJA_ACTIVA' : (row.cuenta_financiera_id ? 'CUENTA_FINANCIERA' : null),
    fecha_solicitud: normalizeDateToIso(row.fecha_operacion || row.created_at),
    fecha_operacion: row.fecha_operacion || null,
    fecha_resolucion: row.fecha_resolucion ? normalizeDateToIso(row.fecha_resolucion) : null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
};

export const buildRendicionCreatePayload = (input = {}) => {
  const monto = round2(input.monto);
  if (!(monto > 0)) {
    throw new Error('El monto de la rendición debe ser mayor a 0.');
  }
  const tieneIgv = Boolean(input.tiene_credito_fiscal_igv);
  const subtotalSinIgv = tieneIgv ? round2(monto / 1.18) : monto;
  const montoIgv = tieneIgv ? round2(monto - subtotalSinIgv) : 0;

  return {
    sucursal_id: toNullableUuid(input.sucursal_id),
    categoria_gasto: String(input.categoria_gasto || input.categoria || 'OTROS').trim().toUpperCase(),
    concepto: String(input.concepto || '').trim(),
    comprobante_referencia: cleanOpt(input.comprobante_referencia),
    moneda: String(input.moneda || 'PEN').trim().toUpperCase(),
    tiene_credito_fiscal_igv: tieneIgv,
    monto,
    subtotal_sin_igv: subtotalSinIgv,
    monto_igv: montoIgv,
    metodo_pago_id: toNullableUuid(input.metodo_pago_id ?? input.metodo_pago_sugerido_id),
    observaciones: cleanOpt(input.observaciones),
  };
};

export const buildRendicionAprobarPayload = (input = {}, { terminalId = null } = {}) => {
  const destinoFondos = String(input.destino_fondos ?? input.destinoFondos ?? '').toUpperCase();
  const cuentaFinId = toNullableUuid(input.cuenta_financiera_id ?? input.cuentaFinancieraId);
  const cajaSesionId = toNullableUuid(input.caja_sesion_id ?? input.cajaSesionId);
  const esEfectivo =
    destinoFondos === 'CAJA_ACTIVA'
    || (Boolean(cajaSesionId) && !cuentaFinId);

  if (esEfectivo) {
    if (!cajaSesionId) {
      throw new Error('No hay una sesión de caja abierta válida para desembolsar la rendición en efectivo.');
    }
    return {
      cuenta_financiera_id: null,
      caja_sesion_id: cajaSesionId,
      metodo_pago_id: toNullableUuid(input.metodo_pago_id ?? input.metodoPagoId),
      terminal_id: resolveActiveTerminalId(input.terminal_id ?? terminalId),
      referencia_documento: cleanOpt(input.referencia_documento ?? input.referencia),
      observaciones: cleanOpt(input.observaciones),
    };
  }

  if (!cuentaFinId) {
    throw new Error('Selecciona una fuente de desembolso válida (cuenta financiera o caja activa).');
  }

  return {
    cuenta_financiera_id: cuentaFinId,
    caja_sesion_id: null,
    metodo_pago_id: toNullableUuid(input.metodo_pago_id ?? input.metodoPagoId),
    terminal_id: null,
    referencia_documento: cleanOpt(input.referencia_documento ?? input.referencia),
    observaciones: cleanOpt(input.observaciones),
  };
};

export const buildRendicionRechazarPayload = (motivo) => {
  const clean = String(motivo || '').trim();
  if (clean.length < 5) {
    throw new Error('El motivo del rechazo debe tener al menos 5 caracteres.');
  }
  return { motivo_rechazo: clean };
};

/* ──────────────────────────────────────────────────────────────────────────
   Endpoints HTTP de Etapa 5.1 (25 endpoints)
   ────────────────────────────────────────────────────────────────────────── */

const wrapApiCall = async (fn, fallbackMsg) => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError) {
      throw new ApiError({
        status: err.status,
        code: err.code,
        message: formatTesoreriaApiError(err, fallbackMsg),
        details: err.details,
        raw: err.raw,
        endpoint: err.endpoint,
      });
    }
    throw err;
  }
};

// 1. Proveedores (4 endpoints)
export const listProveedores = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/proveedores', {
      params: { limit: 25, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptProveedorFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 25),
      offset: Number(res?.offset ?? params.offset ?? 0),
    };
  }, 'No se pudo cargar el listado de proveedores.');

export const createProveedor = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildProveedorPayload(input, { tiposDoc: options.tiposDoc });
    const res = await apiClient.post('/api/v1/proveedores', payload, options);
    return adaptProveedorFromApi(res);
  }, 'No se pudo registrar el proveedor.');

export const updateProveedor = async (proveedorId, input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildProveedorPayload(input, { tiposDoc: options.tiposDoc });
    const res = await apiClient.put(`/api/v1/proveedores/${proveedorId}`, payload, options);
    return adaptProveedorFromApi(res);
  }, 'No se pudo actualizar el proveedor.');

export const toggleProveedorEstado = async (proveedorId, activo, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.patch(
      `/api/v1/proveedores/${proveedorId}/estado`,
      { activo: Boolean(activo) },
      options,
    );
    return adaptProveedorFromApi(res);
  }, 'No se pudo cambiar el estado del proveedor.');

// 2. Balance Inicial (4 endpoints)
export const listBalanceInicial = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/balance-inicial', {
      params: { limit: 25, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptBalanceInicialFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 25),
      offset: Number(res?.offset ?? params.offset ?? 0),
      totales_por_moneda: res?.totales_por_moneda || {},
    };
  }, 'No se pudo cargar el balance inicial.');

export const createBalanceInicial = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildBalanceInicialPayload(input);
    const res = await apiClient.post('/api/v1/tesoreria/balance-inicial', payload, options);
    return adaptBalanceInicialFromApi(res);
  }, 'No se pudo registrar el balance inicial.');

export const updateBalanceInicial = async (balanceId, input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildBalanceInicialPayload(input, options.existing || null);
    const res = await apiClient.put(`/api/v1/tesoreria/balance-inicial/${balanceId}`, payload, options);
    return adaptBalanceInicialFromApi(res);
  }, 'No se pudo actualizar el balance inicial.');

export const deleteBalanceInicial = async (balanceId, options = {}) =>
  wrapApiCall(async () => {
    return apiClient.delete(`/api/v1/tesoreria/balance-inicial/${balanceId}`, options);
  }, 'No se pudo eliminar el registro de balance inicial.');

// 3. Cuentas Financieras y Liquidez (6 endpoints)
export const listCuentasFinancieras = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/cuentas', {
      params: { limit: 100, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptCuentaFinancieraFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 100),
      offset: Number(res?.offset ?? params.offset ?? 0),
    };
  }, 'No se pudieron cargar las cuentas financieras.');

export const createCuentaFinanciera = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildCuentaFinancieraCreatePayload(input);
    const res = await apiClient.post('/api/v1/tesoreria/cuentas', payload, options);
    return adaptCuentaFinancieraFromApi(res);
  }, 'No se pudo crear la cuenta financiera.');

export const updateCuentaFinanciera = async (cuentaId, input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildCuentaFinancieraUpdatePayload(input, options.existing || null);
    const res = await apiClient.put(`/api/v1/tesoreria/cuentas/${cuentaId}`, payload, options);
    return adaptCuentaFinancieraFromApi(res);
  }, 'No se pudo actualizar la cuenta financiera.');

export const toggleCuentaFinancieraEstado = async (cuentaId, activa, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.patch(
      `/api/v1/tesoreria/cuentas/${cuentaId}/estado`,
      { activo: Boolean(activa) },
      options,
    );
    return adaptCuentaFinancieraFromApi(res);
  }, 'No se pudo cambiar el estado de la cuenta financiera.');

export const deleteCuentaFinanciera = async (cuentaId, options = {}) =>
  wrapApiCall(async () => {
    return apiClient.delete(`/api/v1/tesoreria/cuentas/${cuentaId}`, options);
  }, 'No se pudo eliminar la cuenta financiera.');

export const getLiquidez = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/liquidez', {
      params,
      ...options,
    });
    return adaptLiquidezFromApi(res, options.cuentas || []);
  }, 'No se pudo consultar la liquidez consolidada.');

// 4. Movimientos de Tesorería, Transferencias y Conciliación (3 endpoints)
export const listMovimientosTesoreria = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/movimientos', {
      params: { limit: 25, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptMovimientoTesoreriaFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 25),
      offset: Number(res?.offset ?? params.offset ?? 0),
    };
  }, 'No se pudo cargar el Kardex de Tesorería.');

export const createTransferencia = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildTransferenciaPayload(input);
    const res = await apiClient.post('/api/v1/tesoreria/transferencias', payload, options);
    return adaptTransferenciaFromApi(res);
  }, 'No se pudo registrar la transferencia interna.');

export const conciliarMovimientoTesoreria = async (movimientoId, estadoConciliacion = 'CONCILIADO', options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.patch(
      `/api/v1/tesoreria/movimientos/${movimientoId}/conciliar`,
      { estado_conciliacion: String(estadoConciliacion).toUpperCase() },
      options,
    );
    return adaptMovimientoTesoreriaFromApi(res);
  }, 'No se pudo actualizar el estado de conciliación del movimiento.');

// 5. CxC / CxP y Abonos (4 endpoints)
export const listCuentasCobrarPagar = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/cuentas-cobrar-pagar', {
      params: { limit: 25, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptCuentaCobrarPagarFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 25),
      offset: Number(res?.offset ?? params.offset ?? 0),
    };
  }, 'No se pudieron cargar las cuentas por cobrar/pagar.');

export const getCuentaCobrarPagar = async (cuentaId, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get(`/api/v1/tesoreria/cuentas-cobrar-pagar/${cuentaId}`, options);
    return adaptCuentaCobrarPagarFromApi(res);
  }, 'No se pudo cargar el detalle de la cuenta.');

export const createCxP = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildCxPPayload(input);
    const res = await apiClient.post('/api/v1/tesoreria/cuentas-cobrar-pagar', payload, options);
    return adaptCuentaCobrarPagarFromApi(res);
  }, 'No se pudo registrar la cuenta por pagar.');

export const registrarAbonoCuenta = async (cuentaId, input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildAbonoCuentaPayload(input, { terminalId: options.terminalId });
    const reqOpts = withTerminalHeader(options, payload.terminal_id || options.terminalId);
    const res = await apiClient.post(
      `/api/v1/tesoreria/cuentas-cobrar-pagar/${cuentaId}/abonos`,
      payload,
      reqOpts,
    );
    return {
      abono: adaptAbonoFromApi(res?.abono),
      cuenta: adaptCuentaCobrarPagarFromApi(res?.cuenta),
      movimiento_tesoreria_id: res?.movimiento_tesoreria_id ? String(res.movimiento_tesoreria_id) : null,
      caja_sesion_id: res?.caja_sesion_id ? String(res.caja_sesion_id) : null,
    };
  }, 'No se pudo registrar el abono/pago.');

// 6. Rendiciones de Gastos (4 endpoints)
export const listRendiciones = async (params = {}, options = {}) =>
  wrapApiCall(async () => {
    const res = await apiClient.get('/api/v1/tesoreria/rendiciones', {
      params: { limit: 25, offset: 0, ...params },
      ...options,
    });
    return {
      items: Array.isArray(res?.items) ? res.items.map(adaptRendicionFromApi).filter(Boolean) : [],
      total: Number(res?.total ?? 0),
      limit: Number(res?.limit ?? params.limit ?? 25),
      offset: Number(res?.offset ?? params.offset ?? 0),
    };
  }, 'No se pudieron cargar las rendiciones de gastos.');

export const createRendicion = async (input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildRendicionCreatePayload(input);
    const res = await apiClient.post('/api/v1/tesoreria/rendiciones', payload, options);
    return adaptRendicionFromApi(res);
  }, 'No se pudo registrar la solicitud de rendición.');

export const aprobarRendicion = async (rendicionId, input, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildRendicionAprobarPayload(input, { terminalId: options.terminalId });
    const reqOpts = withTerminalHeader(options, payload.terminal_id || options.terminalId);
    const res = await apiClient.post(
      `/api/v1/tesoreria/rendiciones/${rendicionId}/aprobar`,
      payload,
      reqOpts,
    );
    return adaptRendicionFromApi(res);
  }, 'No se pudo aprobar la rendición de gasto.');

export const rechazarRendicion = async (rendicionId, motivo, options = {}) =>
  wrapApiCall(async () => {
    const payload = buildRendicionRechazarPayload(motivo);
    const res = await apiClient.post(
      `/api/v1/tesoreria/rendiciones/${rendicionId}/rechazar`,
      payload,
      options,
    );
    return adaptRendicionFromApi(res);
  }, 'No se pudo rechazar la rendición de gasto.');

export const tesoreriaService = {
  isApiEnabled,
  isUuid,
  toNullableUuid,
  formatTesoreriaApiError,
  // Proveedores
  listProveedores,
  createProveedor,
  updateProveedor,
  toggleProveedorEstado,
  // Balance Inicial
  listBalanceInicial,
  createBalanceInicial,
  updateBalanceInicial,
  deleteBalanceInicial,
  // Cuentas y Liquidez
  listCuentasFinancieras,
  createCuentaFinanciera,
  updateCuentaFinanciera,
  toggleCuentaFinancieraEstado,
  deleteCuentaFinanciera,
  getLiquidez,
  // Kardex Tesorería y Transferencias
  listMovimientosTesoreria,
  createTransferencia,
  conciliarMovimientoTesoreria,
  // CxC / CxP y Abonos
  listCuentasCobrarPagar,
  getCuentaCobrarPagar,
  createCxP,
  registrarAbonoCuenta,
  // Rendiciones
  listRendiciones,
  createRendicion,
  aprobarRendicion,
  rechazarRendicion,
};

export default tesoreriaService;
