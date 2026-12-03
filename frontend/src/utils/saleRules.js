import { validateDocNumber } from './clientValidations.js';
import { todayLima } from './businessData.js';

export const ADELANTO_PAYMENT_METHODS = ['Efectivo', 'Yape/Plin', 'Tarjeta', 'Transferencia'];

export const ADELANTO_METHOD_TO_KEY = {
  Efectivo: 'cash',
  'Yape/Plin': 'digital',
  Tarjeta: 'pos',
  Transferencia: 'bank',
};

export const TOP_DEMAND_LIMIT = 25;

/* ── Catálogo Oficial Nubefact API JSON V1 ── */
export const NUBEFACT_TIPO_COMPROBANTE = {
  Factura: 1,
  Boleta: 2,
  NotaCredito: 3,
  NotaDebito: 4,
};

export const NUBEFACT_CLIENT_DOC_TYPES = {
  RUC: '6',
  DNI: '1',
  CE: '4',
  PASAPORTE: '7',
  VARIOS: '-',
};

export const normalizeBillingMode = (mode) => {
  if (mode === 'SUNAT_BETA') return 'NUBEFACT_DEMO';
  if (mode === 'SUNAT_PRODUCCION') return 'NUBEFACT_PRODUCCION';
  if (['INTERNO_PRE_FORMALIZACION', 'NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(mode)) return mode;
  return 'INTERNO_PRE_FORMALIZACION';
};

export const allowsDecimals = (item) => Boolean(
  item?.permite_decimales
  || ['KGM', 'MTR', 'LTR', 'Kilogramo', 'Metro', 'Litro'].includes(item?.unidadMedida)
);

export const getUnitLabel = (item) => {
  const um = item?.unidadMedida;
  const map = {
    KGM: 'kg',
    Kilogramo: 'kg',
    MTR: 'm',
    Metro: 'm',
    LTR: 'L',
    Litro: 'L',
    NIU: 'und',
    Unidad: 'und',
  };
  return map[um] || um || 'und';
};

export const getNubefactUnitCode = (item) => {
  if (item?._type === 'Servicio' || String(item?.tipo || '').toUpperCase() === 'SERVICIO') return 'ZZ';
  const um = String(item?.unidadMedida || '').toUpperCase();
  if (['KGM', 'KILOGRAMO'].includes(um)) return 'KGM';
  if (['MTR', 'METRO'].includes(um)) return 'MTR';
  if (['LTR', 'LITRO'].includes(um)) return 'LTR';
  return 'NIU';
};

export const hasProductVariants = (item) => Boolean(
  item?._type !== 'Servicio'
  && String(item?.tipo || '').toUpperCase() !== 'SERVICIO'
  && (item?.tipoProducto === 'VARIANTES' || (Array.isArray(item?.variantes) && item.variantes.length > 0))
  && Array.isArray(item?.variantes)
  && item.variantes.length > 0
);

export const normalizeQty = (qty, isDecimal = false) => {
  const num = Number(qty);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return isDecimal ? Math.round(num * 1000) / 1000 : Math.trunc(num);
};

export const calcExactSubtotal = (qty, unitPrice) => {
  const q = Number(qty) || 0;
  const p = Number(unitPrice) || 0;
  return Number((q * p).toFixed(2));
};

/**
 * Calcula en tiempo real los montos contables del carrito con IGV 18% desglosado
 * garantizando Subtotal (sin IGV) + IGV (18%) === Total al céntimo.
 */
export const calcCartTotals = (cart = [], rawDiscountAmt = 0, igvRate = 18) => {
  const safeCart = Array.isArray(cart) ? cart : [];
  const importeBruto = Number(
    safeCart.reduce((sum, line) => sum + calcExactSubtotal(line?.qty, line?.item?.precio), 0).toFixed(2)
  );
  const descuentos = Math.min(
    importeBruto,
    Math.max(0, Number((Number(rawDiscountAmt) || 0).toFixed(2)))
  );
  const total = Number(Math.max(0, importeBruto - descuentos).toFixed(2));
  const rate = Number.isFinite(Number(igvRate)) && Number(igvRate) >= 0 ? Number(igvRate) : 18;
  const subtotalSinIgv = Number((total / (1 + rate / 100)).toFixed(2));
  const igvMonto = Number((total - subtotalSinIgv).toFixed(2));

  return {
    importeBruto,
    descuentos,
    subtotalSinIgv,
    igvMonto,
    igvRate: rate,
    total,
  };
};

export const isVariosClient = (client) => {
  if (!client) return true;
  if (client.docType === '-' || client.cliente_tipo_de_documento === '-') return true;
  const nombre = (client.nombre || client.name || '').trim();
  const documento = (client.documento || client.docNumber || '').trim();
  if (!documento && (!nombre || /clientes?\s*varios|consumidor\s*final/i.test(nombre))) return true;
  return false;
};

export const isClientIdentified = (client) => {
  if (!client || client.docType === '-') return false;
  const nombre = (client?.nombre || client?.name || '').trim();
  const documento = String(client?.documento || client?.docNumber || '').trim();
  return Boolean(
    nombre
    && !/clientes?\s*varios|consumidor\s*final/i.test(nombre)
    && ['DNI', 'CE', 'RUC'].includes(client?.docType)
    && !validateDocNumber(client.docType, documento)
  );
};

export const resolveNubefactClientDocType = (client) => {
  if (isVariosClient(client)) return NUBEFACT_CLIENT_DOC_TYPES.VARIOS;
  return NUBEFACT_CLIENT_DOC_TYPES[client?.docType] || NUBEFACT_CLIENT_DOC_TYPES.VARIOS;
};

export const resolveInitialSunatStatus = (saleType, mode) => {
  const normalizedMode = normalizeBillingMode(mode);
  if (
    normalizedMode === 'INTERNO_PRE_FORMALIZACION'
    || saleType === 'Ticket'
    || saleType === 'NV01'
    || !['Factura', 'Boleta'].includes(saleType)
  ) {
    return 'NO_APLICA';
  }
  return 'PENDIENTE';
};

/* ── Fechas y Cuotas al Crédito (Nubefact DD-MM-YYYY) ── */
export const formatDateToNubefact = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (/^\d{2}-\d{2}-\d{4}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  return `${match[3]}-${match[2]}-${match[1]}`;
};

export const nubefactDateToIso = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return '';
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  const check = parsed.toISOString().slice(0, 10);
  return check === iso ? iso : '';
};

export const addDaysIso = (baseIsoDate, daysToAdd = 0) => {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(baseIsoDate || '')) ? baseIsoDate : todayLima();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(Number(daysToAdd) || 0));
  return dt.toISOString().slice(0, 10);
};

/**
 * Genera el arreglo `venta_al_credito` con el formato oficial de Nubefact:
 * [{ cuota: 1, fecha_de_pago: "DD-MM-YYYY", importe: 150.00 }, ...]
 * descontando cualquier adelanto previo (recibe directamente `saldoPendiente`).
 */
export const generateVentaAlCredito = (saldoPendiente, numCuotas = 1, firstDueDateIso = '') => {
  const saldo = Math.max(0, Number((Number(saldoPendiente) || 0).toFixed(2)));
  if (saldo <= 0) return [];
  const count = Math.max(1, Math.min(24, Math.trunc(Number(numCuotas) || 1)));
  const startIso = /^\d{4}-\d{2}-\d{2}$/.test(String(firstDueDateIso || ''))
    ? firstDueDateIso
    : addDaysIso(todayLima(), 30);

  const totalCents = Math.round(saldo * 100);
  const baseCents = Math.floor(totalCents / count);

  return Array.from({ length: count }, (_, idx) => {
    const isLast = idx === count - 1;
    const itemCents = isLast ? totalCents - baseCents * (count - 1) : baseCents;
    const dueIso = idx === 0 ? startIso : addDaysIso(startIso, idx * 30);
    return {
      cuota: idx + 1,
      fecha_de_pago: formatDateToNubefact(dueIso),
      importe: Number((itemCents / 100).toFixed(2)),
    };
  });
};

export const validateVentaAlCredito = (cuotas, saldoPendiente) => {
  const expected = Math.max(0, Number((Number(saldoPendiente) || 0).toFixed(2)));
  if (!(expected > 0)) {
    return 'El saldo pendiente a crédito debe ser mayor a S/ 0.00.';
  }
  if (!Array.isArray(cuotas) || cuotas.length === 0) {
    return 'Debes configurar al menos 1 cuota en venta_al_credito.';
  }

  const today = todayLima();
  let sumCents = 0;
  let prevIso = '';

  for (let i = 0; i < cuotas.length; i += 1) {
    const item = cuotas[i];
    if (!item || Number(item.cuota) !== i + 1) {
      return `Numeración de cuota inválida en la fila #${i + 1}.`;
    }
    if (!/^\d{2}-\d{2}-\d{4}$/.test(String(item.fecha_de_pago || '').trim())) {
      return `La cuota #${i + 1} exige fecha_de_pago en formato DD-MM-YYYY.`;
    }
    const iso = nubefactDateToIso(item.fecha_de_pago);
    if (!iso || iso < today) {
      return `La fecha de pago de la cuota #${i + 1} (${item.fecha_de_pago}) debe ser válida y desde hoy.`;
    }
    if (prevIso && iso < prevIso) {
      return `La fecha de la cuota #${i + 1} no puede ser anterior a la cuota #${i}.`;
    }
    prevIso = iso;

    const imp = Number(item.importe);
    if (!Number.isFinite(imp) || imp <= 0) {
      return `El importe de la cuota #${i + 1} debe ser mayor a S/ 0.00.`;
    }
    sumCents += Math.round(imp * 100);
  }

  const expectedCents = Math.round(expected * 100);
  if (Math.abs(sumCents - expectedCents) > 0) {
    const sumFormatted = (sumCents / 100).toFixed(2);
    return `La suma de cuotas (S/ ${sumFormatted}) debe cuadrar exactamente con el saldo a crédito (S/ ${expected.toFixed(2)}).`;
  }

  return '';
};

export const calculateCreditSummary = (total, rawAdelanto) => {
  const totalComprobante = Math.max(0, Number((Number(total) || 0).toFixed(2)));
  const hasRaw = rawAdelanto !== undefined && rawAdelanto !== null && String(rawAdelanto).trim() !== '';
  const parsed = hasRaw ? Number(rawAdelanto) : 0;
  const validAdelanto = Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : 0;
  const adelantoPagadoHoy = validAdelanto < totalComprobante ? validAdelanto : (validAdelanto > 0 ? validAdelanto : 0);
  const effectiveAdelanto = Math.min(validAdelanto, totalComprobante);
  const saldoPendienteCredito = Math.max(0, Number((totalComprobante - effectiveAdelanto).toFixed(2)));
  const estadoCuenta = effectiveAdelanto > 0 ? 'PARCIAL' : 'PENDIENTE';

  return {
    totalComprobante,
    adelantoPagadoHoy: effectiveAdelanto,
    rawAdelanto: adelantoPagadoHoy,
    isAdelantoInvalid: hasRaw && (!Number.isFinite(parsed) || parsed < 0 || (totalComprobante > 0 && parsed >= totalComprobante)),
    saldoPendienteCredito,
    estadoCuenta,
  };
};

export const resolvePosAccessState = ({
  cajaSesiones = [],
  activeBranchCajaSesion = null,
  canOperatePOS = false,
  isTerminalBlocked = false,
  terminalInfo = null,
  sucursalId = '1',
  user = null,
}) => {
  const isOpen = (s) => ['ABIERTO', 'ABIERTA'].includes(String(s?.estado || '').trim().toUpperCase());
  const targetBranch = String(sucursalId || '1');

  let branchSession = null;
  if (user?.id !== undefined && user?.id !== null) {
    const userMatches = (s) => String(s?.usuarioId) === String(user.id);
    branchSession = Array.isArray(cajaSesiones)
      ? cajaSesiones.find((s) => isOpen(s) && String(s.sucursalId ?? s.sucursal_id ?? '1') === targetBranch && userMatches(s))
      : null;
    if (!branchSession && isOpen(activeBranchCajaSesion)
      && String(activeBranchCajaSesion.sucursalId ?? activeBranchCajaSesion.sucursal_id ?? targetBranch) === targetBranch
      && userMatches(activeBranchCajaSesion)) {
      branchSession = activeBranchCajaSesion;
    }
  } else {
    branchSession = Array.isArray(cajaSesiones) && cajaSesiones.length > 0
      ? cajaSesiones.find((s) => isOpen(s) && String(s.sucursalId ?? s.sucursal_id ?? '1') === targetBranch)
      : (isOpen(activeBranchCajaSesion)
        && String(activeBranchCajaSesion.sucursalId ?? activeBranchCajaSesion.sucursal_id ?? targetBranch) === targetBranch
        ? activeBranchCajaSesion
        : null);
  }

  if (!branchSession) {
    return {
      locked: true,
      reasonType: 'CLOSED',
      reasonTitle: 'Turno de Caja Cerrado',
      branchSession: null,
      remoteIp: null,
      remoteTerminalId: null,
    };
  }

  const mismatchByTerminal = Boolean(
    (branchSession.terminal_id && terminalInfo?.terminal_id && branchSession.terminal_id !== terminalInfo.terminal_id)
  );
  const sameAsContextSession = !activeBranchCajaSesion || !branchSession.id || branchSession.id === activeBranchCajaSesion.id;
  const contextBlocked = sameAsContextSession && (!canOperatePOS || isTerminalBlocked);

  if (contextBlocked || mismatchByTerminal) {
    const remoteIp = branchSession.ip_detectada || activeBranchCajaSesion?.ip_detectada || 'No disponible';
    return {
      locked: true,
      reasonType: 'OTHER_DEVICE',
      reasonTitle: `Caja bloqueada: activa en otra terminal IP: ${remoteIp}`,
      branchSession,
      remoteIp,
      remoteTerminalId: branchSession.terminal_id || activeBranchCajaSesion?.terminal_id || 'TERM-REMOTA',
    };
  }

  return {
    locked: false,
    reasonType: null,
    reasonTitle: '',
    branchSession,
    remoteIp: null,
    remoteTerminalId: null,
  };
};

export const validateQuoteForCRM = ({ client, cart }) => {
  if (!Array.isArray(cart) || cart.length === 0 || !cart.some((c) => Number(c?.qty) > 0)) {
    return 'Agrega productos o servicios al carrito antes de guardar la cotización en el CRM.';
  }
  if (!isClientIdentified(client)) {
    return 'Selecciona o registra un cliente válido (DNI, CE o RUC) antes de guardar la cotización en el CRM.';
  }
  return '';
};

export const validateSale = ({
  saleType,
  client,
  total,
  condicion_pago,
  fecha_vencimiento,
  monto_adelanto,
  metodo_pago_adelanto,
  adelanto_monto,
  adelanto_metodo,
  venta_al_credito,
}, mode) => {
  const numericTotal = Number(total);
  if (!(numericTotal > 0)) return 'El total debe ser mayor a cero.';

  const effectiveMode = normalizeBillingMode(mode);
  if (effectiveMode === 'INTERNO_PRE_FORMALIZACION' && ['Factura', 'Boleta'].includes(saleType)) {
    return 'El modo interno solo permite Nota de Venta NV01.';
  }

  const identified = isClientIdentified(client);
  const varios = isVariosClient(client);
  const nubefactDocType = resolveNubefactClientDocType(client);
  const rawDoc = String(client?.documento || client?.docNumber || '').trim();

  // Regla SUNAT / Nubefact: Factura (tipo_de_comprobante: 1) exige cliente tipo "6" (RUC 11 dígitos)
  if (saleType === 'Factura') {
    if (nubefactDocType !== '6' || !identified || client?.docType !== 'RUC' || validateDocNumber('RUC', rawDoc)) {
      return 'La FACTURA F001 (tipo_de_comprobante: 1) exige un cliente tipo "6" con RUC válido de 11 dígitos.';
    }
  }

  // Regla SUNAT / Nubefact: Boleta (tipo_de_comprobante: 2) > S/ 700.00 bloquea Varios ("-") y exige DNI, CE o RUC
  if (saleType === 'Boleta') {
    if (numericTotal > 700) {
      if (varios || nubefactDocType === '-' || !identified || !['1', '4', '6'].includes(nubefactDocType)) {
        return 'BOLETA B001 mayor a S/ 700.00: SUNAT bloquea Clientes Varios ("-") y exige identificar al cliente con DNI, CE o RUC válido.';
      }
    } else if (!varios && !identified) {
      return 'Completa un documento válido para el cliente o selecciona Clientes Varios ("-") para boletas hasta S/ 700.00.';
    }
  }

  if (condicion_pago === 'CREDITO') {
    if (!identified || varios) {
      return 'Identifica al cliente con DNI, CE o RUC válido para registrar una venta al crédito.';
    }

    const rawAdelanto = monto_adelanto !== undefined ? monto_adelanto : adelanto_monto;
    const rawMetodo = metodo_pago_adelanto || adelanto_metodo;
    const hasAdelanto = rawAdelanto !== undefined && rawAdelanto !== null && String(rawAdelanto).trim() !== '';
    let validAdv = 0;
    if (hasAdelanto) {
      const adv = Number(rawAdelanto);
      if (!Number.isFinite(adv) || adv < 0) {
        return 'El monto de adelanto no puede ser negativo.';
      }
      if (adv >= numericTotal) {
        return 'El monto de adelanto debe ser menor al total de la venta.';
      }
      if (adv > 0 && !ADELANTO_PAYMENT_METHODS.includes(rawMetodo)) {
        return 'Selecciona un método de pago válido para el adelanto.';
      }
      validAdv = adv;
    }

    const { saldoPendienteCredito } = calculateCreditSummary(numericTotal, validAdv);

    if (venta_al_credito !== undefined) {
      const cuotasErr = validateVentaAlCredito(venta_al_credito, saldoPendienteCredito);
      if (cuotasErr) return cuotasErr;
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha_vencimiento || '') || fecha_vencimiento < todayLima()) {
      return 'Selecciona una fecha de vencimiento válida desde hoy.';
    }
  }
  return '';
};
