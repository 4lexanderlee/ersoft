import { validateDocNumber } from './clientValidations.js';
import { todayLima } from './businessData.js';

export const POS_DRAFT_STORAGE_KEY = 'ersoft_pos_draft_v1';

export const VENTAS_SUBROUTES = ['productos', 'cliente', 'cotizar', 'pagar'];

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

export const EMPRESA_DOC_LENGTHS = { DNI: 8, CE: 9, RUC: 11 };

export const normalizeBillingMode = (mode) => {
  if (mode === 'SUNAT_BETA') return 'NUBEFACT_DEMO';
  if (mode === 'SUNAT_PRODUCCION') return 'NUBEFACT_PRODUCCION';
  if (['INTERNO_PRE_FORMALIZACION', 'HIBRIDO_MANUAL_SOL', 'NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(mode)) return mode;
  return 'INTERNO_PRE_FORMALIZACION';
};

export const validateEmpresaBillingConfig = ({
  tipoDocumento = '',
  ruc = '',
  modo_facturacion = 'INTERNO_PRE_FORMALIZACION',
  nubefact_ruta_api = '',
  nubefact_token = '',
} = {}) => {
  const mode = normalizeBillingMode(modo_facturacion);
  const docType = String(tipoDocumento || '').trim().toUpperCase();
  const docNum = String(ruc || '').trim();
  const expectedLen = EMPRESA_DOC_LENGTHS[docType];

  if (!expectedLen) return 'Selecciona un tipo de documento válido (DNI, CE o RUC).';
  if (!/^\d+$/.test(docNum) || docNum.length !== expectedLen) {
    return `El ${docType} debe tener exactamente ${expectedLen} dígitos numéricos.`;
  }
  if (mode === 'HIBRIDO_MANUAL_SOL' && docType !== 'RUC') {
    return 'En modo HIBRIDO_MANUAL_SOL la empresa debe contar con RUC (11 dígitos).';
  }
  if (['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(mode)) {
    if (docType !== 'RUC') {
      return 'Para emitir CPE vía Nubefact la empresa debe contar con RUC (11 dígitos).';
    }
    if (!String(nubefact_ruta_api || '').trim()) {
      return 'La Ruta API de Nubefact es obligatoria para el modo seleccionado.';
    }
    if (!String(nubefact_token || '').trim() || String(nubefact_token || '').trim().length < 8) {
      return 'El Token de Autorización de Nubefact es obligatorio (mínimo 8 caracteres).';
    }
  }
  return '';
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

export const isValidPassportNumber = (value) => {
  const clean = String(value || '').trim();
  return clean.length >= 6 && clean.length <= 12 && /^[A-Za-z0-9]+$/.test(clean);
};

export const isClientIdentified = (client) => {
  if (!client || client.docType === '-') return false;
  const nombre = (client?.nombre || client?.name || '').trim();
  const documento = String(client?.documento || client?.docNumber || '').trim();
  if (!nombre || /clientes?\s*varios|consumidor\s*final/i.test(nombre)) return false;
  const docType = String(client?.docType || client?.tipo_documento || '').trim().toUpperCase();
  if (docType === 'PASAPORTE') {
    return isValidPassportNumber(documento);
  }
  return Boolean(
    ['DNI', 'CE', 'RUC'].includes(docType)
    && !validateDocNumber(docType, documento)
  );
};

export const resolveNubefactClientDocType = (client) => {
  if (isVariosClient(client)) return NUBEFACT_CLIENT_DOC_TYPES.VARIOS;
  return NUBEFACT_CLIENT_DOC_TYPES[client?.docType] || NUBEFACT_CLIENT_DOC_TYPES.VARIOS;
};

export const resolveCanalEmision = (saleType, mode) => {
  const normalizedMode = normalizeBillingMode(mode);
  if (
    normalizedMode === 'INTERNO_PRE_FORMALIZACION'
    || saleType === 'Ticket'
    || saleType === 'NV01'
    || !['Factura', 'Boleta'].includes(saleType)
  ) {
    return 'INTERNO_NV';
  }
  if (normalizedMode === 'HIBRIDO_MANUAL_SOL') {
    return 'PORTAL_SOL_MANUAL';
  }
  return 'NUBEFACT_API';
};

export const resolveInitialSunatStatus = (saleType, mode, comprobanteExterno = '') => {
  const normalizedMode = normalizeBillingMode(mode);
  if (
    normalizedMode === 'INTERNO_PRE_FORMALIZACION'
    || saleType === 'Ticket'
    || saleType === 'NV01'
    || !['Factura', 'Boleta'].includes(saleType)
  ) {
    return 'NO_APLICA';
  }
  if (normalizedMode === 'HIBRIDO_MANUAL_SOL') {
    return String(comprobanteExterno || '').trim() ? 'EMITIDO_MANUAL_SOL' : 'PENDIENTE_SOL';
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
    return 'Agrega productos o servicios al carrito antes de generar la cotización.';
  }
  if (!isClientIdentified(client)) {
    return 'Selecciona o registra un cliente válido (DNI, CE, RUC o Pasaporte) antes de generar la cotización.';
  }
  return '';
};

/**
 * Genera una firma determinista para una cotización (cliente + sede + ítems + descuentos + total)
 * con el fin de evitar duplicar oportunidades en CRM si el usuario presiona COTIZAR repetidamente sin cambios.
 */
export const buildQuoteSignature = ({
  client = null,
  cart = [],
  sucursalId = '1',
  total = null,
  discountAmt = 0,
} = {}) => {
  const docType = String(client?.docType || client?.tipo_documento || '').trim().toUpperCase();
  const docNum = String(client?.documento || client?.docNumber || '').trim();
  const fullName = `${client?.nombre || client?.name || ''} ${client?.apellidos || client?.surname || ''}`
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

  const normalizedLines = (Array.isArray(cart) ? cart : [])
    .filter((line) => Number(line?.qty) > 0 && line?.item)
    .map((line) => {
      const item = line.item || {};
      const baseId = String(item.parentProductId ?? item.id ?? '');
      const varId = String(item.varianteId ?? '');
      const tipo = item._type === 'Servicio' || String(item.tipo || '').toUpperCase() === 'SERVICIO' ? 'S' : 'P';
      const qty = Number(Number(line.qty || 0).toFixed(3));
      const price = Number(Number(item.precio || 0).toFixed(2));
      return `${tipo}:${baseId}:${varId}:${qty}@${price}`;
    })
    .sort();

  const disc = Number(Number(discountAmt || 0).toFixed(2));
  const computedTotal = total !== null && total !== undefined
    ? Number(Number(total || 0).toFixed(2))
    : calcCartTotals(cart, disc).total;

  return [
    `suc:${String(sucursalId || '1')}`,
    `cli:${docType}:${docNum}:${fullName}`,
    `items:${normalizedLines.join('|')}`,
    `disc:${disc.toFixed(2)}`,
    `tot:${computedTotal.toFixed(2)}`,
  ].join('||');
};

/* ── Métodos de Pago y Cuentas Disponibles para POS / Adelanto a Crédito ── */
export const getActivePosPaymentMethods = (metodosPago = []) => {
  const filtered = (Array.isArray(metodosPago) ? metodosPago : []).filter(
    (m) => Boolean(m) && m.activo !== false && m.disponible_en_pos !== false,
  );
  if (filtered.length > 0) return filtered;
  return [
    {
      id: 'cash',
      nombre: 'Efectivo',
      codigo: 'EFECTIVO',
      tipo: 'cash',
      es_efectivo: true,
      requiere_referencia: false,
      disponible_en_pos: true,
      activo: true,
      modo_enrutamiento: 'CAJA_TURNO_ACTIVA',
    },
  ];
};

export const getAvailablePosAccounts = (cuentasFinancieras = [], sucursalId = '1') => {
  const branchKey = String(sucursalId || '1');
  return (Array.isArray(cuentasFinancieras) ? cuentasFinancieras : []).filter(
    (c) =>
      Boolean(c)
      && c.activa !== false
      && (c.moneda || 'PEN') === 'PEN'
      && (Boolean(c.es_corporativa) || String(c.sucursal_id) === branchKey),
  );
};

/* ── Resolución de Rutas y Guardias de `/ventas/*` y CRM -> POS ── */
export const hasCartItems = (cart = []) =>
  Array.isArray(cart) && cart.some((line) => Boolean(line?.item) && Number(line?.qty) > 0);

export const hasIncomingPreloadItems = (posPreload = null) => {
  if (!posPreload || typeof posPreload !== 'object') return false;
  if (Array.isArray(posPreload.cart) && posPreload.cart.some((line) => Boolean(line?.item) && Number(line?.qty) > 0)) {
    return true;
  }
  if (
    Array.isArray(posPreload.items_cotizados)
    && posPreload.items_cotizados.some((it) => Number(it?.cantidad ?? it?.qty ?? 0) > 0)
  ) {
    return true;
  }
  return false;
};

export const parseVentasSubroute = (pathname = '') => {
  const clean = String(pathname || '')
    .split('?')[0]
    .split('#')[0]
    .replace(/\/+$/, '') || '/';

  if (clean === '/ventas') {
    return { subroute: 'index', step: 1, redirectTo: '/ventas/productos' };
  }

  const match = clean.match(/^\/ventas\/([^/]+)$/);
  if (!match) {
    return { subroute: 'unknown', step: 1, redirectTo: '/ventas/productos' };
  }

  const segment = match[1].toLowerCase();
  if (segment === 'productos') return { subroute: 'productos', step: 1, redirectTo: null };
  if (segment === 'cliente') return { subroute: 'cliente', step: 2, redirectTo: null };
  if (segment === 'cotizar') return { subroute: 'cotizar', step: 2, redirectTo: null };
  if (segment === 'pagar') return { subroute: 'pagar', step: 3, redirectTo: null };

  return { subroute: 'unknown', step: 1, redirectTo: '/ventas/productos' };
};

export const isValidSaleDataForPayment = (saleData, mode = null) => {
  if (!saleData || typeof saleData !== 'object') return false;
  if (!saleData.saleType || saleData.saleType === 'Cotizar') return false;
  if (!(Number(saleData.total) > 0)) return false;
  if (mode !== null && mode !== undefined) {
    return validateSale(saleData, mode) === '';
  }
  return true;
};

export const resolveVentasRouteGuard = ({
  pathname = '/ventas',
  cart = [],
  saleData = null,
  incomingPreload = null,
  billingMode = null,
  saleCompleted = false,
} = {}) => {
  const parsed = parseVentasSubroute(pathname);
  if (parsed.redirectTo) {
    return {
      allowed: false,
      step: 1,
      subroute: parsed.subroute,
      redirectTo: parsed.redirectTo,
      forceQuote: false,
    };
  }

  const effectiveHasCart = hasCartItems(cart) || hasIncomingPreloadItems(incomingPreload);

  if (parsed.subroute === 'productos') {
    return {
      allowed: true,
      step: 1,
      subroute: 'productos',
      redirectTo: null,
      forceQuote: false,
    };
  }

  if (parsed.subroute === 'cliente' || parsed.subroute === 'cotizar') {
    if (!effectiveHasCart) {
      return {
        allowed: false,
        step: 1,
        subroute: parsed.subroute,
        redirectTo: '/ventas/productos',
        forceQuote: false,
      };
    }
    return {
      allowed: true,
      step: 2,
      subroute: parsed.subroute,
      redirectTo: null,
      forceQuote: parsed.subroute === 'cotizar',
    };
  }

  if (parsed.subroute === 'pagar') {
    if (saleCompleted) {
      return {
        allowed: true,
        step: 3,
        subroute: 'pagar',
        redirectTo: null,
        forceQuote: false,
      };
    }
    if (!effectiveHasCart) {
      return {
        allowed: false,
        step: 1,
        subroute: 'pagar',
        redirectTo: '/ventas/productos',
        forceQuote: false,
      };
    }
    if (saleData?.saleType === 'Cotizar') {
      return {
        allowed: false,
        step: 2,
        subroute: 'pagar',
        redirectTo: '/ventas/cotizar',
        forceQuote: true,
      };
    }
    if (!isValidSaleDataForPayment(saleData, billingMode)) {
      return {
        allowed: false,
        step: 2,
        subroute: 'pagar',
        redirectTo: '/ventas/cliente',
        forceQuote: false,
      };
    }
    return {
      allowed: true,
      step: 3,
      subroute: 'pagar',
      redirectTo: null,
      forceQuote: false,
    };
  }

  return {
    allowed: false,
    step: 1,
    subroute: 'unknown',
    redirectTo: '/ventas/productos',
    forceQuote: false,
  };
};

/**
 * Determina a qué subruta de `/ventas/*` debe enviar `"Enviar a POS"` desde CRM:
 * - `/ventas/cliente` si ya cuenta con cliente identificado válido e ítems completos resueltos para el carrito.
 * - `/ventas/productos` en caso contrario.
 */
export const resolveCrmPosTargetRoute = (preloadOrLead = null, catalog = null) => {
  if (!preloadOrLead || typeof preloadOrLead !== 'object') {
    return '/ventas/productos';
  }

  const candidateClient = preloadOrLead.preloadedClient || {
    nombre: preloadOrLead.cliente_nombre || '',
    documento: preloadOrLead.documento || '',
    docType: preloadOrLead.tipo_documento || '',
  };

  if (!isClientIdentified(candidateClient)) {
    return '/ventas/productos';
  }

  const rawLines = Array.isArray(preloadOrLead.cart)
    ? preloadOrLead.cart.map((line) => ({
        item: line?.item || null,
        qty: Number(line?.qty ?? 0),
      }))
    : Array.isArray(preloadOrLead.items_cotizados)
      ? preloadOrLead.items_cotizados.map((it) => ({
          item: it,
          qty: Number(it?.cantidad ?? it?.qty ?? 0),
        }))
      : [];

  if (rawLines.length === 0) {
    return '/ventas/productos';
  }

  const productos = Array.isArray(catalog?.productos) ? catalog.productos : null;

  const allItemsResolved = rawLines.every(({ item, qty }) => {
    if (!item || !(qty > 0)) return false;
    const nombre = String(item.nombre || '').trim();
    const precio = Number(item.precio);
    if (!nombre || !Number.isFinite(precio) || precio <= 0) return false;
    if (hasProductVariants(item) && !item.varianteId) return false;

    if (productos && item._type !== 'Servicio' && String(item.tipo || '').toUpperCase() !== 'SERVICIO') {
      const lookupId = item.parentProductId ?? item.id;
      const foundProd = productos.find((p) => String(p.id) === String(lookupId) && p.nombre === (item.nombreBase || item.nombre));
      if (foundProd && hasProductVariants(foundProd) && !item.varianteId) {
        return false;
      }
    }
    return true;
  });

  return allItemsResolved ? '/ventas/cliente' : '/ventas/productos';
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
  adelanto_metodo_id,
  adelanto_es_efectivo,
  adelanto_cuenta_id,
  cuenta_destino_id,
  venta_al_credito,
}, mode) => {
  const numericTotal = Number(total);
  if (!(numericTotal > 0)) return 'El total debe ser mayor a cero.';

  const effectiveMode = normalizeBillingMode(mode);
  if (!['Ticket', 'NV01', 'Boleta', 'Factura', 'Cotizar'].includes(saleType)) {
    return 'Tipo de comprobante no soportado.';
  }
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

  // Regla SUNAT / Nubefact: Boleta (tipo_de_comprobante: 2) > S/ 700.00 bloquea Varios ("-") y exige DNI, CE, RUC o Pasaporte
  if (saleType === 'Boleta') {
    if (numericTotal > 700) {
      if (varios || nubefactDocType === '-' || !identified || !['1', '4', '6', '7'].includes(nubefactDocType)) {
        return 'BOLETA B001 mayor a S/ 700.00: SUNAT bloquea Clientes Varios ("-") y exige identificar al cliente con DNI, CE, RUC o Pasaporte válido.';
      }
    } else if (!varios && !identified) {
      return 'Completa un documento válido para el cliente o selecciona Clientes Varios ("-") para boletas hasta S/ 700.00.';
    }
  }

  if (condicion_pago === 'CREDITO') {
    if (!identified || varios) {
      return 'Identifica al cliente con DNI, CE, RUC o Pasaporte válido para registrar una venta al crédito.';
    }

    const rawAdelanto = monto_adelanto !== undefined ? monto_adelanto : adelanto_monto;
    const rawMetodo = metodo_pago_adelanto || adelanto_metodo || adelanto_metodo_id;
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
      if (adv > 0 && (!rawMetodo || !String(rawMetodo).trim())) {
        return 'Selecciona un método de pago válido para el adelanto.';
      }
      if (adv > 0 && adelanto_es_efectivo === false && !(adelanto_cuenta_id || cuenta_destino_id)) {
        return 'Selecciona una cuenta financiera destino para el adelanto.';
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
