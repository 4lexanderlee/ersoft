/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  ERSOFT v1.1.0 — Motor Puro de Agregación y Series para /graficos
 *  Sin dependencias de React ni DOM; 100% testeable con `node --test`.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import {
  dayOf,
  financialSummary,
  inBranch,
  inPeriod,
  pendingContacts,
  todayLima,
} from '../../utils/businessData.js';
import {
  TIPOS_CUENTA,
  calcularLiquidez,
  esMovimientoNoOperativo,
  filtrarCuentas,
  round2,
  totalesPendientes,
} from '../../utils/treasuryLedger.js';
import {
  TIPO_CUENTA_LABEL,
  labelCategoria,
} from '../rendiciones/rendicionesUtils.js';

export const MESES_CORTOS = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

export const ETAPAS_CRM = [
  'PROSPECTO',
  'CONTACTADO',
  'COTIZADO',
  'GANADO',
  'PERDIDO',
];

export const ETAPA_CRM_LABEL = {
  PROSPECTO: 'Prospecto',
  CONTACTADO: 'Contactado',
  COTIZADO: 'Cotizado',
  GANADO: 'Ganado',
  PERDIDO: 'Perdido',
};

export const SEGMENTO_LABEL = {
  VIP: 'VIP',
  MAYORISTA: 'Mayorista',
  FRECUENTE: 'Frecuente',
  NUEVO: 'Nuevo',
  CORPORATIVO: 'Corporativo',
  MOROSO_RIESGO: 'Moroso / Riesgo',
  INACTIVO: 'Inactivo',
  ESPECIAL_CAMPANA: 'Especial Campaña',
};

export const CHART_COLORS = {
  teal: '#14b8a6',
  tealAlpha: 'rgba(20, 184, 166, 0.18)',
  blue: '#3b82f6',
  blueAlpha: 'rgba(59, 130, 246, 0.18)',
  indigo: '#6366f1',
  indigoAlpha: 'rgba(99, 102, 241, 0.16)',
  amber: '#f59e0b',
  amberAlpha: 'rgba(245, 158, 11, 0.18)',
  green: '#22c55e',
  greenAlpha: 'rgba(34, 197, 94, 0.16)',
  red: '#ef4444',
  redAlpha: 'rgba(239, 68, 68, 0.18)',
  coral: '#f87171',
  purple: '#a855f7',
  pink: '#ec4899',
  slate: '#64748b',
};

export const PIE_PALETTE = [
  CHART_COLORS.teal,
  CHART_COLORS.blue,
  CHART_COLORS.indigo,
  CHART_COLORS.amber,
  CHART_COLORS.green,
  CHART_COLORS.coral,
  CHART_COLORS.purple,
  CHART_COLORS.pink,
];

/* ─── Utilidades de Formato y Fechas ISO (UTC seguro) ────────────────────── */

export const formatCompactPEN = (val) => {
  const num = Number(val) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  if (abs >= 1000000) return `${sign}S/ ${(abs / 1000000).toFixed(1)}M`;
  if (abs >= 1000) return `${sign}S/ ${(abs / 1000).toFixed(1)}k`;
  return `${sign}S/ ${Math.round(abs)}`;
};

export const formatPEN = (val) =>
  `S/ ${(Number(val) || 0).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const parseISODateUTC = (iso) => {
  if (!iso || typeof iso !== 'string') return null;
  const clean = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(dt.getTime()) ? null : dt;
};

export const addDaysISO = (iso, deltaDays) => {
  const dt = parseISODateUTC(iso);
  if (!dt) return '';
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
};

export const isAnulado = (venta) =>
  ['ANULADO', 'ANULADA'].includes(String(venta?.estado || '').trim().toUpperCase());

/**
 * Resuelve el branchId efectivo respetando RBAC:
 * - Rol GLOBAL con filtro 'TODOS' => null (todas las sedes + corporativas).
 * - Rol GLOBAL con sede específica => String(branchFilter).
 * - Rol SUCURSAL => String(effectiveSucursalId).
 */
export const resolveBranchId = (isGlobalScope, branchFilter, effectiveSucursalId) => {
  if (isGlobalScope) {
    if (!branchFilter || branchFilter === 'TODOS' || branchFilter === 'TODAS') return null;
    return String(branchFilter);
  }
  return effectiveSucursalId !== undefined && effectiveSucursalId !== null
    ? String(effectiveSucursalId)
    : '';
};

/**
 * Determina la granularidad dinámica de las series temporales:
 * - 'day' si `desde` y `hasta` están presentes y el intervalo es <= 45 días.
 * - 'month' si el intervalo supera 45 días o es abierto ('Todo').
 */
export const getTimeGranularity = (desde, hasta) => {
  const d1 = parseISODateUTC(desde);
  const d2 = parseISODateUTC(hasta);
  if (!d1 || !d2 || d2 < d1) return 'month';
  const diffDays = Math.round((d2.getTime() - d1.getTime()) / 86400000);
  return diffDays <= 45 ? 'day' : 'month';
};

const formatDayLabel = (isoDay) => {
  const [, m, d] = isoDay.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MESES_CORTOS[(m || 1) - 1]}`;
};

/**
 * Construye los buckets ordenados (día o mes) para el rango [desde, hasta].
 */
export const buildTimeBuckets = (desde, hasta, sampleDates = [], refToday = todayLima()) => {
  const granularity = getTimeGranularity(desde, hasta);

  if (granularity === 'day') {
    const buckets = [];
    let cursor = desde.slice(0, 10);
    const end = hasta.slice(0, 10);
    let guard = 0;
    while (cursor && cursor <= end && guard < 60) {
      buckets.push({ key: cursor, label: formatDayLabel(cursor) });
      cursor = addDaysISO(cursor, 1);
      guard += 1;
    }
    return {
      granularity: 'day',
      buckets,
      keyOf: (dateVal) => dayOf(dateVal),
    };
  }

  // Granularidad mensual ('month')
  const validDays = (sampleDates || [])
    .map((d) => dayOf(d))
    .filter((d) => Boolean(d) && (!desde || d >= desde) && (!hasta || d <= hasta))
    .sort();

  let startYM = desde ? desde.slice(0, 7) : validDays[0]?.slice(0, 7);
  let endYM = hasta ? hasta.slice(0, 7) : validDays[validDays.length - 1]?.slice(0, 7);

  const fallbackYear = (refToday || todayLima() || '2026-01-01').slice(0, 4);
  if (!startYM && !endYM) {
    startYM = `${fallbackYear}-01`;
    endYM = `${fallbackYear}-12`;
  } else if (startYM && !endYM) {
    endYM = validDays[validDays.length - 1]?.slice(0, 7) || `${startYM.slice(0, 4)}-12`;
  } else if (!startYM && endYM) {
    startYM = validDays[0]?.slice(0, 7) || `${endYM.slice(0, 4)}-01`;
  }

  if (endYM < startYM) {
    endYM = startYM;
  }

  const [sy, sm] = startYM.split('-').map(Number);
  const [ey, em] = endYM.split('-').map(Number);
  const multiYear = sy !== ey;

  const buckets = [];
  let y = sy;
  let m = sm;
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 120) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const baseLabel = MESES_CORTOS[m - 1];
    const label = multiYear ? `${baseLabel} ${String(y).slice(2)}` : baseLabel;
    buckets.push({ key, label });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }

  return {
    granularity: 'month',
    buckets,
    keyOf: (dateVal) => {
      const day = dayOf(dateVal);
      return day ? day.slice(0, 7) : '';
    },
  };
};

/* ─── Helpers de Alcance de Catálogo ─────────────────────────────────────── */

export const filterProductosByBranch = (productos = [], lotes = [], almacenes = [], branchId = null) => {
  if (branchId === null) return productos;
  return productos.filter((p) => {
    const directBranch = p.sucursal_id ?? p.sucursalId;
    if (directBranch !== undefined && directBranch !== null && directBranch !== '') {
      return inBranch({ sucursal_id: directBranch }, branchId);
    }
    const lot = lotes.find((l) => String(l.id) === String(p.loteId));
    const warehouse = almacenes.find((a) => String(a.id) === String(lot?.almacenId ?? p.almacenId));
    return inBranch({ sucursal_id: warehouse?.sucursalId ?? warehouse?.sucursal_id }, branchId);
  });
};

export const filterServiciosByBranch = (servicios = [], branchId = null) =>
  branchId === null ? servicios : servicios.filter((s) => inBranch(s, branchId));

/* ─── PESTAÑA 1: Resumen Ejecutivo ───────────────────────────────────────── */

const METODO_COBRO_MAP = {
  cash: 'Efectivo',
  efectivo: 'Efectivo',
  bank: 'Transferencia / Banco',
  transferencia: 'Transferencia / Banco',
  digital: 'Billetera Digital',
  yape: 'Billetera Digital',
  plin: 'Billetera Digital',
  pos: 'Tarjeta / POS',
  tarjeta: 'Tarjeta / POS',
};

export const calcResumenEjecutivo = ({
  ventas = [],
  rendicionesGastos = [],
  cuentasCobrarPagar = [],
  balancesIniciales = [],
  branches = [],
  branchId = null,
  isGlobalScope = false,
  desde = '',
  hasta = '',
  refToday = todayLima(),
}) => {
  const scopedVentas = ventas.filter((v) => inBranch(v, branchId));
  const scopedRendiciones = rendicionesGastos.filter((r) => inBranch(r, branchId));
  const scopedCuentas = cuentasCobrarPagar.filter((c) => inBranch(c, branchId));
  const scopedBalances = balancesIniciales.filter((b) => inBranch(b, branchId));

  const ventasActivas = scopedVentas.filter(
    (v) => !isAnulado(v) && inPeriod(v.fecha, desde, hasta),
  );
  const rendicionesAprobadas = scopedRendiciones.filter(
    (r) => r.estado === 'APROBADO' && inPeriod(r.fecha_resolucion || r.fecha_solicitud, desde, hasta),
  );

  const financial = financialSummary({
    ventas: scopedVentas,
    cuentas: scopedCuentas,
    rendiciones: scopedRendiciones,
    balances: scopedBalances,
    desde,
    hasta,
  });

  const ventasFacturadas = round2(
    ventasActivas.reduce((acc, v) => acc + Number(v.total || 0), 0),
  );
  const ventasNetas = round2(financial.netSales);
  const utilidadNeta = round2(financial.profit);
  const comprobantesActivos = ventasActivas.length;
  const ticketPromedio = comprobantesActivos > 0 ? round2(ventasFacturadas / comprobantesActivos) : 0;
  const margenNetoPct = ventasNetas > 0 ? round2((utilidadNeta / ventasNetas) * 100) : 0;

  // (a) Evolución Ventas Netas s/IGV vs Utilidad Neta
  const sampleDates = [
    ...ventasActivas.map((v) => v.fecha),
    ...rendicionesAprobadas.map((r) => r.fecha_resolucion || r.fecha_solicitud),
  ];
  const { granularity, buckets, keyOf } = buildTimeBuckets(desde, hasta, sampleDates, refToday);
  const idxByKey = new Map(buckets.map((b, i) => [b.key, i]));

  const netSalesSeries = new Array(buckets.length).fill(0);
  const cogsSeries = new Array(buckets.length).fill(0);
  const opexSeries = new Array(buckets.length).fill(0);

  ventasActivas.forEach((v) => {
    const idx = idxByKey.get(keyOf(v.fecha));
    if (idx === undefined) return;
    netSalesSeries[idx] += Number(v.total || 0) / 1.18;
    (v.items || []).forEach((it) => {
      cogsSeries[idx] += Number(it.costo || 0) * Number(it.qty ?? it.cantidad ?? 1);
    });
  });

  rendicionesAprobadas.forEach((r) => {
    const idx = idxByKey.get(keyOf(r.fecha_resolucion || r.fecha_solicitud));
    if (idx === undefined) return;
    opexSeries[idx] += r.tiene_credito_fiscal_igv
      ? Number(r.monto || 0) / 1.18
      : Number(r.monto || 0);
  });

  const evolucion = {
    granularity,
    labels: buckets.map((b) => b.label),
    ventasNetas: netSalesSeries.map(round2),
    utilidadNeta: netSalesSeries.map((ns, i) => round2(ns - cogsSeries[i] - opexSeries[i])),
    hasData: ventasActivas.length > 0 || rendicionesAprobadas.length > 0,
  };

  // (b) Comparativa: Ingresos por Sucursal (Global TODOS) vs Productos vs Servicios (Sede única)
  const isGlobalAll = Boolean(isGlobalScope && branchId === null);
  let comparativa;
  if (isGlobalAll) {
    const branchMap = new Map();
    branches.forEach((b) => {
      branchMap.set(String(b.id), {
        label: b.nombre || b.nombreComercial || `Sucursal ${b.id}`,
        total: 0,
      });
    });
    ventasActivas.forEach((v) => {
      const sid = String(v.sucursal_id ?? v.sucursalId ?? '1');
      const prev = branchMap.get(sid) || { label: `Sucursal ${sid}`, total: 0 };
      prev.total += Number(v.total || 0) / 1.18;
      branchMap.set(sid, prev);
    });
    const rows = [...branchMap.values()].sort((a, b) => b.total - a.total);
    const data = rows.map((r) => round2(r.total));
    comparativa = {
      mode: 'branches',
      labels: rows.map((r) => r.label),
      data,
      hasData: data.some((val) => val > 0),
    };
  } else {
    let productosMonto = 0;
    let serviciosMonto = 0;
    ventasActivas.forEach((v) => {
      (v.items || []).forEach((it) => {
        const importe = Number(it.qty ?? it.cantidad ?? 1) * Number(it.precio || 0);
        const tipo = it.tipo || it._type || 'Producto';
        if (tipo === 'Servicio') serviciosMonto += importe;
        else productosMonto += importe;
      });
    });
    const data = [round2(productosMonto), round2(serviciosMonto)];
    comparativa = {
      mode: 'prod_vs_serv',
      labels: ['Productos', 'Servicios'],
      data,
      hasData: data.some((val) => val > 0),
    };
  }

  // (c) Medios de Cobro y Ventas al Crédito
  const mediosTotals = new Map([
    ['Efectivo', 0],
    ['Transferencia / Banco', 0],
    ['Billetera Digital', 0],
    ['Tarjeta / POS', 0],
    ['Ventas al Crédito', 0],
  ]);

  ventasActivas.forEach((v) => {
    const monto = Number(v.total || 0);
    if (v.condicion_pago === 'CREDITO' || v.metodoPago === 'credit') {
      mediosTotals.set('Ventas al Crédito', (mediosTotals.get('Ventas al Crédito') || 0) + monto);
    } else {
      const rawKey = String(v.metodoPago || 'cash').trim().toLowerCase();
      const label = METODO_COBRO_MAP[rawKey] || 'Otros';
      mediosTotals.set(label, (mediosTotals.get(label) || 0) + monto);
    }
  });

  const mediosEntries = [...mediosTotals.entries()]
    .map(([label, val]) => [label, round2(val)])
    .filter(([, val]) => val > 0)
    .sort((a, b) => b[1] - a[1]);

  return {
    granularity,
    kpis: {
      ventasFacturadas,
      ventasNetas,
      utilidadNeta,
      ticketPromedio,
      comprobantesActivos,
      margenNetoPct,
    },
    evolucion,
    comparativa,
    mediosCobro: {
      labels: mediosEntries.map(([l]) => l),
      data: mediosEntries.map(([, v]) => v),
      hasData: mediosEntries.length > 0,
    },
  };
};

/* ─── PESTAÑA 2: Finanzas (P&L) ──────────────────────────────────────────── */

export const calcFinanzasPL = ({
  ventas = [],
  cuentasCobrarPagar = [],
  rendicionesGastos = [],
  balancesIniciales = [],
  branchId = null,
  desde = '',
  hasta = '',
  refToday = todayLima(),
}) => {
  const scopedVentas = ventas.filter((v) => inBranch(v, branchId));
  const scopedCuentas = cuentasCobrarPagar.filter((c) => inBranch(c, branchId));
  const scopedRendiciones = rendicionesGastos.filter((r) => inBranch(r, branchId));
  const scopedBalances = balancesIniciales.filter((b) => inBranch(b, branchId));

  const financial = financialSummary({
    ventas: scopedVentas,
    cuentas: scopedCuentas,
    rendiciones: scopedRendiciones,
    balances: scopedBalances,
    desde,
    hasta,
  });

  const netSales = round2(financial.netSales);
  const cost = round2(financial.cost);
  const expenses = round2(financial.expenses);
  const profit = round2(financial.profit);
  const salesTax = round2(financial.salesTax);
  const taxCredit = round2(financial.taxCredit);
  const taxDue = round2(financial.taxDue);
  const openingCash = round2(financial.openingCash);
  const openingBank = round2(financial.openingBank);
  const openingInventory = round2(financial.openingInventory);
  const patrimonioInicial = round2(openingCash + openingBank + openingInventory);

  // (a) Cascada de Rentabilidad (barras flotantes [inicio, fin] + montos firmados)
  const afterCogs = round2(netSales - cost);
  const cascada = {
    labels: ['Ventas Netas (s/IGV)', '(-) Costo Ventas (COGS)', '(-) OPEX Aprobado', '(=) Utilidad Neta'],
    floatingData: [
      [0, netSales],
      [afterCogs, netSales],
      [profit, afterCogs],
      [0, profit],
    ],
    signedValues: [netSales, round2(-cost), round2(-expenses), profit],
    hasData: netSales > 0 || cost > 0 || expenses > 0,
  };

  // (b) Rendiciones de Gasto Aprobadas por Categoría
  const rendicionesAprobadas = scopedRendiciones.filter(
    (r) => r.estado === 'APROBADO' && inPeriod(r.fecha_resolucion || r.fecha_solicitud, desde, hasta),
  );

  const catMap = new Map();
  rendicionesAprobadas.forEach((r) => {
    const catKey = r.categoria || 'OTROS';
    const lbl = labelCategoria(catKey);
    const neto = r.tiene_credito_fiscal_igv ? Number(r.monto || 0) / 1.18 : Number(r.monto || 0);
    catMap.set(lbl, (catMap.get(lbl) || 0) + neto);
  });

  const catEntries = [...catMap.entries()]
    .map(([lbl, val]) => [lbl, round2(val)])
    .filter(([, val]) => val > 0)
    .sort((a, b) => b[1] - a[1]);

  // (c) Tendencia Ingresos vs Costos y Gastos
  const ventasActivas = scopedVentas.filter(
    (v) => !isAnulado(v) && inPeriod(v.fecha, desde, hasta),
  );
  const sampleDates = [
    ...ventasActivas.map((v) => v.fecha),
    ...rendicionesAprobadas.map((r) => r.fecha_resolucion || r.fecha_solicitud),
  ];
  const { granularity, buckets, keyOf } = buildTimeBuckets(desde, hasta, sampleDates, refToday);
  const idxByKey = new Map(buckets.map((b, i) => [b.key, i]));

  const ingresos = new Array(buckets.length).fill(0);
  const costosGastos = new Array(buckets.length).fill(0);

  ventasActivas.forEach((v) => {
    const idx = idxByKey.get(keyOf(v.fecha));
    if (idx === undefined) return;
    ingresos[idx] += Number(v.total || 0) / 1.18;
    (v.items || []).forEach((it) => {
      costosGastos[idx] += Number(it.costo || 0) * Number(it.qty ?? it.cantidad ?? 1);
    });
  });

  rendicionesAprobadas.forEach((r) => {
    const idx = idxByKey.get(keyOf(r.fecha_resolucion || r.fecha_solicitud));
    if (idx === undefined) return;
    costosGastos[idx] += r.tiene_credito_fiscal_igv
      ? Number(r.monto || 0) / 1.18
      : Number(r.monto || 0);
  });

  const ingresosRounded = ingresos.map(round2);
  const costosRounded = costosGastos.map(round2);
  const utilidadRounded = ingresos.map((ing, i) => round2(ing - costosGastos[i]));

  return {
    granularity,
    cards: {
      netSales,
      cost,
      expenses,
      profit,
      salesTax,
      taxCredit,
      taxDue,
      openingCash,
      openingBank,
      openingInventory,
      patrimonioInicial,
    },
    cascada,
    gastosPorCategoria: {
      labels: catEntries.map(([l]) => l),
      data: catEntries.map(([, v]) => v),
      hasData: catEntries.length > 0,
    },
    tendencia: {
      granularity,
      labels: buckets.map((b) => b.label),
      ingresos: ingresosRounded,
      costosGastos: costosRounded,
      utilidad: utilidadRounded,
      hasData: ventasActivas.length > 0 || rendicionesAprobadas.length > 0,
    },
  };
};

/* ─── PESTAÑA 3: Tesorería y Liquidez ────────────────────────────────────── */

/**
 * Calcula Aging Report comparativo CxC vs CxP en 3 tramos respecto a `refToday`:
 *  - Vigente (> 7 días o sin fecha de vencimiento)
 *  - Por vencer (<= 7 días: refToday <= fecha_vencimiento <= refToday + 7d)
 *  - Vencido (fecha_vencimiento < refToday)
 */
export const calcAgingCxCCxP = (cuentasCobrarPagar = [], branchId = null, refToday = todayLima()) => {
  const hoy = refToday || todayLima();
  const limite7d = addDaysISO(hoy, 7);

  const buckets = {
    POR_COBRAR: { vigente: 0, porVencer: 0, vencido: 0 },
    POR_PAGAR: { vigente: 0, porVencer: 0, vencido: 0 },
  };

  cuentasCobrarPagar.forEach((c) => {
    if (!inBranch(c, branchId)) return;
    if (c.estado === 'PAGADO' || c.estado === 'ANULADO') return;
    const saldo = Number(c.saldo_pendiente || 0);
    if (saldo <= 0) return;
    const target = buckets[c.tipo];
    if (!target) return;

    const venc = c.fecha_vencimiento ? dayOf(c.fecha_vencimiento) : '';
    if (venc && venc < hoy) {
      target.vencido += saldo;
    } else if (venc && venc >= hoy && venc <= limite7d) {
      target.porVencer += saldo;
    } else {
      target.vigente += saldo;
    }
  });

  const cxc = [
    round2(buckets.POR_COBRAR.vigente),
    round2(buckets.POR_COBRAR.porVencer),
    round2(buckets.POR_COBRAR.vencido),
  ];
  const cxp = [
    round2(buckets.POR_PAGAR.vigente),
    round2(buckets.POR_PAGAR.porVencer),
    round2(buckets.POR_PAGAR.vencido),
  ];

  return {
    labels: ['Vigente (> 7d)', 'Por vencer (≤ 7d)', 'Vencido'],
    cxc,
    cxp,
    cxcVencida: cxc[2],
    cxcPendiente: round2(cxc[0] + cxc[1] + cxc[2]),
    cxpPendiente: round2(cxp[0] + cxp[1] + cxp[2]),
    hasData: cxc.some((v) => v > 0) || cxp.some((v) => v > 0),
  };
};

/**
 * Serie temporal de Entradas (INGRESO) vs Salidas (EGRESO) operativas de Tesorería.
 * Excluye obligatoriamente TRANSFERENCIA_ENTRADA, TRANSFERENCIA_SALIDA y APERTURA
 * mediante `esMovimientoNoOperativo`.
 */
export const calcFlujoMovimientosTesoreria = ({
  movimientosTesoreria = [],
  cuentasFinancieras = [],
  branchId = null,
  desde = '',
  hasta = '',
  refToday = todayLima(),
}) => {
  const cuentasAlcance = filtrarCuentas(cuentasFinancieras, branchId, { incluirCorporativas: false });
  const cuentaIds = new Set(cuentasAlcance.map((c) => String(c.id)));

  const perteneceAlcance = (m) => {
    if (branchId === null) return true;
    if (m.cuenta_id !== undefined && m.cuenta_id !== null && cuentaIds.size > 0) {
      return cuentaIds.has(String(m.cuenta_id));
    }
    return inBranch(m, branchId);
  };

  const operativosEnRango = movimientosTesoreria.filter(
    (m) =>
      perteneceAlcance(m) &&
      !esMovimientoNoOperativo(m) &&
      (!desde && !hasta ? true : inPeriod(m.fecha, desde, hasta)),
  );

  const { granularity, buckets, keyOf } = buildTimeBuckets(
    desde,
    hasta,
    operativosEnRango.map((m) => m.fecha),
    refToday,
  );
  const idxByKey = new Map(buckets.map((b, i) => [b.key, i]));

  const entradas = new Array(buckets.length).fill(0);
  const salidas = new Array(buckets.length).fill(0);

  operativosEnRango.forEach((m) => {
    const idx = idxByKey.get(keyOf(m.fecha));
    if (idx === undefined) return;
    const monto = Number(m.monto || 0);
    if (m.tipo === 'INGRESO') entradas[idx] += monto;
    else if (m.tipo === 'EGRESO') salidas[idx] += monto;
  });

  const entradasRounded = entradas.map(round2);
  const salidasRounded = salidas.map(round2);

  return {
    granularity,
    labels: buckets.map((b) => b.label),
    entradas: entradasRounded,
    salidas: salidasRounded,
    totalEntradas: round2(entradas.reduce((a, b) => a + b, 0)),
    totalSalidas: round2(salidas.reduce((a, b) => a + b, 0)),
    hasData: operativosEnRango.length > 0,
  };
};

export const calcTesoreriaLiquidez = ({
  cuentasFinancieras = [],
  movimientosTesoreria = [],
  cuentasCobrarPagar = [],
  branchId = null,
  desde = '',
  hasta = '',
  refToday = todayLima(),
}) => {
  const pendientes = totalesPendientes(cuentasCobrarPagar, branchId);
  const liq = calcularLiquidez(cuentasFinancieras, branchId, pendientes);
  const aging = calcAgingCxCCxP(cuentasCobrarPagar, branchId, refToday);

  const cuentasAlcance = filtrarCuentas(cuentasFinancieras, branchId, { incluirCorporativas: false });
  const cuentasActivasPEN = cuentasAlcance.filter(
    (c) => c.activa !== false && (c.moneda || 'PEN') === 'PEN',
  );
  const cuentaIds = new Set(cuentasAlcance.map((c) => String(c.id)));

  // Movimientos POR_CONCILIAR del alcance
  const movsAlcance = movimientosTesoreria.filter((m) =>
    branchId === null
      ? true
      : (cuentaIds.size > 0 && cuentaIds.has(String(m.cuenta_id))) || inBranch(m, branchId),
  );
  const porConciliarList = movsAlcance.filter((m) => m.estado_conciliacion === 'POR_CONCILIAR');
  const porConciliarMonto = round2(
    porConciliarList.reduce((acc, m) => acc + Number(m.monto || 0), 0),
  );

  // (a) Liquidez por Tipo de Cuenta
  const tipoLabels = TIPOS_CUENTA.map((t) => TIPO_CUENTA_LABEL[t] || t);
  const tipoSaldos = TIPOS_CUENTA.map((t) =>
    round2(
      cuentasActivasPEN
        .filter((c) => c.tipo_cuenta === t)
        .reduce((acc, c) => acc + Number(c.saldo_actual || 0), 0),
    ),
  );

  // (c) Flujo operativo Entradas vs Salidas (excluyendo transferencias y apertura)
  const flujo = calcFlujoMovimientosTesoreria({
    movimientosTesoreria,
    cuentasFinancieras,
    branchId,
    desde,
    hasta,
    refToday,
  });

  return {
    granularity: flujo.granularity,
    kpis: {
      liquidezTotal: liq.total,
      liquidezProyectada: liq.proyectada,
      cxcVencida: aging.cxcVencida,
      cxpPendiente: aging.cxpPendiente,
      porConciliarCount: porConciliarList.length,
      porConciliarMonto,
    },
    porTipoCuenta: {
      tipos: TIPOS_CUENTA,
      labels: tipoLabels,
      data: tipoSaldos,
      hasData: cuentasActivasPEN.length > 0 && tipoSaldos.some((v) => Math.abs(v) > 0),
    },
    aging,
    flujo,
  };
};

/* ─── PESTAÑA 4: Inventario y Comercial ──────────────────────────────────── */

const buildArbolFamilyLookup = (arbolCategorias = []) => {
  const lookup = new Map();
  (arbolCategorias || []).forEach((fam) => {
    if (!fam?.nombre) return;
    const famName = String(fam.nombre).trim();
    lookup.set(famName.toLowerCase(), famName);
    (fam.categorias || []).forEach((cat) => {
      if (cat?.nombre) lookup.set(String(cat.nombre).trim().toLowerCase(), famName);
      (cat?.subcategorias || []).forEach((sub) => {
        if (sub?.nombre) lookup.set(String(sub.nombre).trim().toLowerCase(), famName);
      });
    });
  });
  return lookup;
};

export const calcInventarioComercial = ({
  productos = [],
  servicios = [],
  lotes = [],
  almacenes = [],
  arbolCategorias = [],
  ventas = [],
  branchId = null,
  desde = '',
  hasta = '',
  refToday = todayLima(),
}) => {
  const scopedProductos = filterProductosByBranch(productos, lotes, almacenes, branchId);
  const scopedServicios = filterServiciosByBranch(servicios, branchId);
  const scopedVentas = ventas.filter((v) => inBranch(v, branchId));
  const ventasEnRango = scopedVentas.filter((v) =>
    !desde && !hasta ? true : inPeriod(v.fecha, desde, hasta),
  );
  const ventasActivas = ventasEnRango.filter((v) => !isAnulado(v));
  const ventasAnuladas = ventasEnRango.filter((v) => isAnulado(v));

  // KPIs de stock y salud
  let valorizacionCosto = 0;
  let stockCritico = 0;
  let stockReordenar = 0;
  let stockOk = 0;

  scopedProductos.forEach((p) => {
    const s = Number(p.stock ?? 0);
    const c = Number(p.costo ?? 0);
    if (s > 0) valorizacionCosto += s * c;
    if (s <= 0) stockCritico += 1;
    else if (s <= 5) stockReordenar += 1;
    else stockOk += 1;
  });
  valorizacionCosto = round2(valorizacionCosto);

  // Índices de catálogo para cruzar ventas con familia/categoría
  const prodById = new Map(productos.map((p) => [String(p.id), p]));
  const prodByName = new Map(
    productos.map((p) => [String(p.nombre || '').trim().toLowerCase(), p]),
  );
  const servById = new Map(servicios.map((s) => [String(s.id), s]));
  const familyLookup = buildArbolFamilyLookup(arbolCategorias);

  const resolveFamiliaItem = (it) => {
    const itemType = it.tipo || it._type || 'Producto';
    if (itemType === 'Servicio') {
      const catSrv = it.categoria || servById.get(String(it.id))?.categoria;
      return catSrv ? `Servicios · ${catSrv}` : 'Servicios';
    }
    const catalogProd =
      prodById.get(String(it.id ?? it.productoId)) ||
      prodByName.get(String(it.nombre || '').trim().toLowerCase());

    const candidates = [
      it.familia,
      catalogProd?.familia,
      it.categoria,
      catalogProd?.categoria,
      it.subcategoria,
      catalogProd?.subcategoria,
      ...(Array.isArray(catalogProd?.categorias) ? catalogProd.categorias : []),
    ].filter(Boolean);

    for (const cand of candidates) {
      const matchedFamily = familyLookup.get(String(cand).trim().toLowerCase());
      if (matchedFamily) return matchedFamily;
    }
    return candidates[0] || 'General';
  };

  // Top 10 Productos/Servicios + Ventas por Familia + Set de vendidos
  const soldIds = new Set();
  const soldNames = new Set();
  const itemStats = new Map();
  const familiaStats = new Map();

  ventasActivas.forEach((v) => {
    (v.items || []).forEach((it) => {
      const qty = Number(it.qty ?? it.cantidad ?? 1);
      const precio = Number(it.precio || 0);
      const ingreso = qty * precio;
      const tipo = (it.tipo || it._type) === 'Servicio' ? 'Servicio' : 'Producto';
      const nombre = String(it.nombre || 'Ítem sin nombre').trim();

      if (tipo !== 'Servicio') {
        if (it.id !== undefined && it.id !== null) soldIds.add(String(it.id));
        if (it.productoId !== undefined && it.productoId !== null) soldIds.add(String(it.productoId));
        soldNames.add(nombre.toLowerCase());
      }

      const key = `${tipo}:${it.id ?? nombre.toLowerCase()}`;
      const prev = itemStats.get(key) || { nombre, tipo, unidades: 0, ingresos: 0 };
      prev.unidades = round2(prev.unidades + qty);
      prev.ingresos = round2(prev.ingresos + ingreso);
      itemStats.set(key, prev);

      const fam = resolveFamiliaItem(it);
      familiaStats.set(fam, round2((familiaStats.get(fam) || 0) + ingreso));
    });
  });

  const allItems = [...itemStats.values()];
  const topUnidades = [...allItems].sort((a, b) => b.unidades - a.unidades).slice(0, 10);
  const topIngresos = [...allItems].sort((a, b) => b.ingresos - a.ingresos).slice(0, 10);

  const familiaEntries = [...familiaStats.entries()]
    .filter(([, val]) => val > 0)
    .sort((a, b) => b[1] - a[1]);

  // Stock Muerto con nombres reales de Lote y Almacén (NUNCA IDs crudos)
  const loteById = new Map((lotes || []).map((l) => [String(l.id), l]));
  const almacenById = new Map((almacenes || []).map((a) => [String(a.id), a]));

  const stockMuerto = scopedProductos
    .filter((p) => {
      const s = Number(p.stock || 0);
      if (s <= 0) return false;
      const byId = soldIds.has(String(p.id));
      const byName = soldNames.has(String(p.nombre || '').trim().toLowerCase());
      return !byId && !byName;
    })
    .map((p) => {
      const lote = p.loteId !== undefined && p.loteId !== null ? loteById.get(String(p.loteId)) : null;
      const almId = lote?.almacenId ?? p.almacenId;
      const almacen = almId !== undefined && almId !== null ? almacenById.get(String(almId)) : null;
      const stock = Number(p.stock || 0);
      const costo = Number(p.costo || 0);
      const valorizado = round2(stock * costo);

      return {
        id: p.id,
        nombre: p.nombre,
        familia: p.familia || p.categoria || 'General',
        unidadMedida: p.unidadMedida || 'NIU',
        loteNombre: lote?.nombre || 'Sin lote asignado',
        almacenNombre: almacen?.nombre || 'Almacén general',
        stock,
        costo: round2(costo),
        valorizado,
      };
    })
    .sort((a, b) => b.valorizado - a.valorizado || b.stock - a.stock);

  const stockMuertoMonto = round2(
    stockMuerto.reduce((acc, item) => acc + item.valorizado, 0),
  );

  // Serie temporal de Anulaciones TBF
  const { granularity, buckets, keyOf } = buildTimeBuckets(
    desde,
    hasta,
    ventasEnRango.map((v) => v.fecha),
    refToday,
  );
  const idxByKey = new Map(buckets.map((b, i) => [b.key, i]));
  const anuladosData = new Array(buckets.length).fill(0);

  ventasAnuladas.forEach((v) => {
    const idx = idxByKey.get(keyOf(v.fecha));
    if (idx !== undefined) anuladosData[idx] += 1;
  });

  return {
    granularity,
    catalogoServiciosCount: scopedServicios.length,
    kpis: {
      valorizacionCosto,
      stockCritico,
      stockReordenar,
      stockMuertoMonto,
      stockMuertoItems: stockMuerto.length,
      anuladosTBF: ventasAnuladas.length,
    },
    topItems: {
      unidades: {
        labels: topUnidades.map((i) => i.nombre.slice(0, 28)),
        fullLabels: topUnidades.map((i) => `${i.nombre} (${i.tipo})`),
        data: topUnidades.map((i) => i.unidades),
        hasData: topUnidades.length > 0,
      },
      ingresos: {
        labels: topIngresos.map((i) => i.nombre.slice(0, 28)),
        fullLabels: topIngresos.map((i) => `${i.nombre} (${i.tipo})`),
        data: topIngresos.map((i) => i.ingresos),
        hasData: topIngresos.length > 0,
      },
    },
    ventasPorFamilia: {
      labels: familiaEntries.map(([f]) => f),
      data: familiaEntries.map(([, val]) => val),
      hasData: familiaEntries.length > 0,
    },
    saludStock: {
      labels: ['Stock OK (> 5)', 'A Reordenar (1–5)', 'Sin Stock (0)'],
      data: [stockOk, stockReordenar, stockCritico],
      hasData: scopedProductos.length > 0,
    },
    anulacionesPeriodo: {
      granularity,
      labels: buckets.map((b) => b.label),
      data: anuladosData,
      hasData: ventasAnuladas.length > 0,
    },
    stockMuerto,
  };
};

/* ─── PESTAÑA 5: Clientes y CRM ──────────────────────────────────────────── */

export const calcEmbudoCRM = (oportunidades = [], branchId = null, desde = '', hasta = '') => {
  const filtradas = oportunidades.filter((o) => {
    if (!inBranch(o, branchId)) return false;
    const fechaRef = o.fecha_creacion || o.fecha;
    if (!fechaRef || (!desde && !hasta)) return true;
    return inPeriod(fechaRef, desde, hasta);
  });

  const porEtapa = {};
  ETAPAS_CRM.forEach((et) => {
    const items = filtradas.filter((o) => o.etapa === et);
    porEtapa[et] = {
      cantidad: items.length,
      monto: round2(items.reduce((acc, o) => acc + Number(o.monto_estimado || 0), 0)),
    };
  });

  const etapasActivas = ['PROSPECTO', 'CONTACTADO', 'COTIZADO'];
  const valorEmbudo = round2(
    etapasActivas.reduce((acc, et) => acc + porEtapa[et].monto, 0),
  );
  const oportunidadesActivas = etapasActivas.reduce(
    (acc, et) => acc + porEtapa[et].cantidad,
    0,
  );
  const ganadas = porEtapa.GANADO.cantidad;
  const perdidas = porEtapa.PERDIDO.cantidad;
  const cerradas = ganadas + perdidas;
  const tasaConversion = cerradas > 0 ? round2((ganadas / cerradas) * 100) : 0;

  return {
    filtradas,
    etapas: ETAPAS_CRM,
    labels: ETAPAS_CRM.map((e) => ETAPA_CRM_LABEL[e] || e),
    cantidades: ETAPAS_CRM.map((e) => porEtapa[e].cantidad),
    montos: ETAPAS_CRM.map((e) => porEtapa[e].monto),
    porEtapa,
    valorEmbudo,
    oportunidadesActivas,
    ganadas,
    cerradas,
    tasaConversion,
    hasData: filtradas.length > 0,
  };
};

export const calcClientesCRM = ({
  oportunidades = [],
  seguimientos = [],
  segmentosClientes = {},
  clientesSimulados = [],
  clientesExtra = [],
  ventas = [],
  branchId = null,
  desde = '',
  hasta = '',
}) => {
  const embudo = calcEmbudoCRM(oportunidades, branchId, desde, hasta);

  // Seguimientos pendientes en el alcance de sucursal
  const scopedOpsAllDates = oportunidades.filter((o) => inBranch(o, branchId));
  const recordatorios = pendingContacts(scopedOpsAllDates, seguimientos);
  const opIdsAlcance = new Set(
    scopedOpsAllDates.map((o) => String(o.oportunidad_id ?? o.id)),
  );
  const pendientesNoRealizados = seguimientos.filter(
    (s) => s.realizado === false && opIdsAlcance.has(String(s.oportunidad_id)),
  );
  const pendingSet = new Set([
    ...recordatorios.map((r) => String(r.oportunidad?.oportunidad_id ?? r.oportunidad_id)),
    ...pendientesNoRealizados.map((s) => String(s.oportunidad_id)),
  ]);
  const seguimientosPendientes = pendingSet.size;

  // Ventas activas del rango y sucursal para Top 10 Clientes y Clientes Activos
  const ventasActivas = ventas.filter(
    (v) =>
      inBranch(v, branchId) &&
      !isAnulado(v) &&
      (!desde && !hasta ? true : inPeriod(v.fecha, desde, hasta)),
  );

  // Índice de segmentos conocidos por documento / nombre
  const simSegmentByDoc = new Map();
  const simSegmentByName = new Map();
  [...(clientesSimulados || []), ...(clientesExtra || [])].forEach((c) => {
    const doc = String(c.docNumber ?? c.documento ?? c.numDoc ?? '').trim();
    const fullName = `${c.name ?? c.nombre ?? ''} ${c.surname ?? c.apellidos ?? ''}`.trim();
    const seg = c.segmento || 'FRECUENTE';
    if (doc) simSegmentByDoc.set(doc, seg);
    if (fullName) simSegmentByName.set(fullName.toLowerCase(), seg);
  });

  // Directorio unificado de clientes según el alcance
  const clientDirectory = new Map();
  const registerClient = (doc, name, segmento, isActiveFlag = false) => {
    const cleanDoc = String(doc || '').trim();
    const cleanName = String(name || '').trim();
    if (!cleanDoc && !cleanName) return;
    const key = cleanDoc || cleanName.toLowerCase();
    const prev = clientDirectory.get(key);
    const resolvedSeg =
      segmento ||
      simSegmentByDoc.get(cleanDoc) ||
      simSegmentByName.get(cleanName.toLowerCase()) ||
      prev?.segmento ||
      'FRECUENTE';
    clientDirectory.set(key, {
      key,
      nombre: cleanName || prev?.nombre || 'Cliente',
      segmento: resolvedSeg,
      activo: Boolean(prev?.activo || isActiveFlag),
    });
  };

  if (branchId === null) {
    (clientesSimulados || []).forEach((c) => {
      const fullName = `${c.name || ''} ${c.surname || ''}`.trim();
      registerClient(c.docNumber, fullName, c.segmento, c.segmento !== 'INACTIVO');
    });
    (clientesExtra || []).forEach((c) => {
      const fullName = `${c.nombre ?? c.name ?? ''} ${c.apellidos ?? c.surname ?? ''}`.trim();
      registerClient(c.documento ?? c.docNumber ?? c.numDoc, fullName, c.segmento, true);
    });
  }

  embudo.filtradas.forEach((o) => {
    const isActiva = ['PROSPECTO', 'CONTACTADO', 'COTIZADO', 'GANADO'].includes(o.etapa);
    registerClient(o.documento, o.cliente_nombre, o.segmento, isActiva);
  });

  // Top 10 Clientes por Facturación + registro de compradores activos
  const facturacionMap = new Map();
  ventasActivas.forEach((v) => {
    const cli = v.cliente || {};
    const doc = String(cli.documento ?? cli.docNumber ?? cli.numDoc ?? '').trim();
    const fullName = `${cli.nombre ?? cli.name ?? ''} ${cli.apellidos ?? cli.surname ?? ''}`.trim();
    const displayName = fullName || v.cliente_nombre || 'Consumidor Final';
    if (displayName.toLowerCase() !== 'consumidor final') {
      registerClient(doc, displayName, cli.segmento, true);
    }
    const key = doc || displayName.toLowerCase();
    const prev = facturacionMap.get(key) || { nombre: displayName, documento: doc, total: 0 };
    prev.total = round2(prev.total + Number(v.total || 0));
    facturacionMap.set(key, prev);
  });

  const clientesActivos = [...clientDirectory.values()].filter((c) => c.activo).length;

  // Segmentación por etiqueta
  const segmentKeys = Object.keys(segmentosClientes || {});
  const segCounts = new Map(segmentKeys.map((k) => [k, 0]));
  clientDirectory.forEach((cli) => {
    const seg = cli.segmento || 'FRECUENTE';
    segCounts.set(seg, (segCounts.get(seg) || 0) + 1);
  });

  const segEntries = [...segCounts.entries()].filter(([, cnt]) => cnt > 0).sort((a, b) => b[1] - a[1]);

  const topClientes = [...facturacionMap.values()]
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  return {
    kpis: {
      valorEmbudo: embudo.valorEmbudo,
      tasaConversion: embudo.tasaConversion,
      ganadas: embudo.ganadas,
      cerradas: embudo.cerradas,
      seguimientosPendientes,
      clientesActivos,
    },
    embudo,
    segmentacion: {
      keys: segEntries.map(([k]) => k),
      labels: segEntries.map(([k]) => SEGMENTO_LABEL[k] || k),
      data: segEntries.map(([, cnt]) => cnt),
      hasData: segEntries.length > 0,
    },
    topClientes: {
      labels: topClientes.map((c) => c.nombre.slice(0, 26)),
      fullLabels: topClientes.map((c) => (c.documento ? `${c.nombre} (${c.documento})` : c.nombre)),
      data: topClientes.map((c) => c.total),
      hasData: topClientes.length > 0,
    },
  };
};
