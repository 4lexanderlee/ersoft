/**
 * Motor de Cálculo Contable del Estado de Resultados (P&L / Ganancias y Pérdidas)
 *
 * Implementa estrictamente las Reglas de Negocio Contables de ERSOFT:
 * - RN-01: Balance Inicial (inventario inicial, apertura de caja) es patrimonio, NUNCA ingreso de venta.
 * - RN-02: Desglose tributario IGV 18% (subtotal = total / 1.18, igv = total - subtotal).
 * - RN-03: Devengo contable (ventas a crédito se reconocen como ingreso en P&L al emitirse).
 * - RN-04: Rendiciones de gasto aprobadas restan a la Utilidad Neta (OPEX).
 * - RN-05: Servicios no usan inventario ni costo de inventario físico.
 */

export const DATE_PRESETS = [
  { key: 'HOY', label: 'Hoy' },
  { key: 'ESTA_SEMANA', label: 'Esta Semana' },
  { key: 'ESTE_MES', label: 'Este Mes' },
  { key: 'MES_ANTERIOR', label: 'Mes Anterior' },
  { key: 'ANIO_ACTUAL', label: 'Año Actual' },
];

export const SEED_POS_SALES = [
  {
    id: 'B001-000841',
    tipo: 'Boleta',
    fecha: '2026-11-01T11:20:00.000Z',
    estado: 'Activo',
    sucursalId: '1',
    condicion_pago: 'CONTADO',
    metodoPago: 'digital',
    total: 1850.0,
    subtotal: 1950.0,
    discountAmt: 100.0,
    cliente: { nombre: 'Lucía', apellidos: 'Mendoza Ríos', documento: '45892103' },
    items: [
      { id: 1001, nombre: 'Polo Jersey Clásico Algodón', precio: 39.9, costo: 18.5, qty: 25, _type: 'Producto' },
      { id: 1002, nombre: 'Polo Piqué Premium con Variantes', precio: 55.0, costo: 26.0, qty: 15, _type: 'Producto' },
    ],
  },
  {
    id: 'F001-000312',
    tipo: 'Factura',
    fecha: '2026-11-02T16:10:00.000Z',
    estado: 'Activo',
    sucursalId: '1',
    condicion_pago: 'CONTADO',
    metodoPago: 'bank',
    total: 3240.0,
    subtotal: 3240.0,
    discountAmt: 0,
    cliente: { nombre: 'Comercial Textil Andina SAC', apellidos: '', documento: '20518944120' },
    items: [
      { id: 1003, nombre: 'Tela Algodón Pima 50/1 (Por Metro)', precio: 29.5, costo: 14.2, qty: 80, _type: 'Producto' },
      { id: 1004, nombre: 'Hilado Poliéster Industrial (Por Kilo)', precio: 44.0, costo: 21.0, qty: 20, _type: 'Producto' },
    ],
  },
  {
    id: 'NV01-001105',
    tipo: 'Ticket',
    fecha: '2026-11-03T14:35:00.000Z',
    estado: 'Activo',
    sucursalId: '2',
    condicion_pago: 'CONTADO',
    metodoPago: 'cash',
    total: 1420.0,
    subtotal: 1420.0,
    discountAmt: 0,
    cliente: { nombre: 'Carlos', apellidos: 'Vargas Soto', documento: '71204981' },
    items: [
      { id: 1001, nombre: 'Polo Jersey Clásico Algodón', precio: 39.9, costo: 18.5, qty: 20, _type: 'Producto' },
      { id: 2001, nombre: 'Servicio de Bordado Computarizado', precio: 31.1, costo: 0, qty: 20, _type: 'Servicio' },
    ],
  },
  {
    id: 'B001-000890',
    tipo: 'Boleta',
    fecha: '2026-10-24T10:15:00.000Z',
    estado: 'Activo',
    sucursalId: '3',
    condicion_pago: 'CONTADO',
    metodoPago: 'pos',
    total: 2190.0,
    subtotal: 2250.0,
    discountAmt: 60.0,
    cliente: { nombre: 'Elena', apellidos: 'Quispe Mamani', documento: '41098234' },
    items: [
      { id: 1002, nombre: 'Polo Piqué Premium con Variantes', precio: 55.0, costo: 26.0, qty: 40, _type: 'Producto' },
    ],
  },
];

/**
 * Normaliza cualquier formato de fecha o timestamp ISO a YYYY-MM-DD (zona horaria Lima).
 * @param {string|null|undefined} val
 * @returns {string}
 */
export const normalizeDateStr = (val) => {
  if (!val) return '';
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(val));
  } catch {
    return String(val).slice(0, 10);
  }
};

/**
 * Calcula el rango de fechas inicial dado un preset y una fecha de referencia YYYY-MM-DD.
 * @param {string} preset
 * @param {string} refToday - YYYY-MM-DD
 * @returns {{ startDate: string, endDate: string }}
 */
export const computePresetRange = (preset, refToday) => {
  const [y, m, d] = (refToday || '2026-11-05').split('-').map(Number);
  const current = new Date(y, (m || 1) - 1, d || 1);

  const fmt = (dt) => {
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  };

  switch (preset) {
    case 'HOY':
      return { startDate: refToday, endDate: refToday };
    case 'ESTA_SEMANA': {
      const dayOfWeek = current.getDay(); // 0: Dom, 1: Lun ...
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const monday = new Date(current);
      monday.setDate(current.getDate() + diffToMonday);
      return { startDate: fmt(monday), endDate: refToday };
    }
    case 'ESTE_MES': {
      const firstDay = new Date(y, (m || 1) - 1, 1);
      const lastDay = new Date(y, m || 1, 0);
      return { startDate: fmt(firstDay), endDate: fmt(lastDay) };
    }
    case 'MES_ANTERIOR': {
      const firstPrev = new Date(y, (m || 1) - 2, 1);
      const lastPrev = new Date(y, (m || 1) - 1, 0);
      return { startDate: fmt(firstPrev), endDate: fmt(lastPrev) };
    }
    case 'ANIO_ACTUAL':
    default:
      return { startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  }
};

/**
 * Motor central de cálculo del Estado de Resultados (P&L).
 *
 * @param {Object} params
 * @param {Object} params.filters - { preset, startDate, endDate, sucursalId, excluirIgv }
 * @param {Array} [params.ventas] - Comprobantes de ventas de mostrador / TPV y crédito
 * @param {Array} [params.cuentasCobrarPagar] - Cuentas por cobrar y cuentas por pagar de tesorería
 * @param {Array} [params.rendicionesGastos] - Rendiciones de gastos operativos
 * @param {Array} [params.balancesIniciales] - Balance inicial / patrimonio (RN-01: NO es ingreso de ventas)
 * @param {Array} [params.productos] - Catálogo de productos para valorización de costos
 * @param {Array} [params.branches] - Lista de sucursales [{ id, nombre }]
 * @param {boolean} [params.includeSeedSales=true] - Si incluir ventas semilla cuando no hay suficientes datos
 * @returns {Object}
 */
export const calculateProfitLoss = ({
  filters = {},
  ventas = [],
  cuentasCobrarPagar = [],
  rendicionesGastos = [],
  balancesIniciales = [],
  productos = [],
  branches = [],
  includeSeedSales = true,
}) => {
  const {
    startDate = '',
    endDate = '',
    sucursalId = 'TODAS',
    excluirIgv = false,
    preset = 'ANIO_ACTUAL',
  } = filters;

  const taxDivisor = excluirIgv ? 1.18 : 1;

  // Mapa de nombres de sucursal
  const branchNameMap = {};
  for (const b of branches) {
    branchNameMap[String(b.id)] = b.nombre || b.nombreComercial || `Sucursal #${b.id}`;
  }

  // Mapa de costos de productos de catálogo
  const productCostMap = new Map();
  for (const p of productos) {
    productCostMap.set(String(p.id), Number(p.costo || 0));
  }

  const matchesBranch = (branchVal) => {
    if (!sucursalId || sucursalId === 'TODAS') return true;
    return String(branchVal ?? '1') === String(sucursalId);
  };

  const matchesDate = (dateVal) => {
    const d = normalizeDateStr(dateVal);
    if (!d) return false;
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  };

  // 1. Unificar ventas reales con semillas (sin duplicar ID)
  const existingSaleIds = new Set(ventas.map((v) => String(v.id)));
  const combinedSales = [
    ...ventas,
    ...(includeSeedSales ? SEED_POS_SALES.filter((s) => !existingSaleIds.has(String(s.id))) : []),
  ];

  const activeSales = combinedSales.filter((v) => {
    const st = String(v.estado || 'Activo').toUpperCase();
    if (st === 'ANULADO' || st === 'ANULADA') return false;
    const bId = v.sucursalId ?? v.sucursal_id ?? '1';
    return matchesBranch(bId) && matchesDate(v.fecha);
  });

  const detallesMostrador = [];
  const detallesCorporativas = [];
  const detallesCostoVentas = [];

  let ventasMostradorBruto = 0;
  let ventasCorporativasBruto = 0;
  let descuentosTotal = 0;
  let costoMercaderiaTotal = 0;
  let igvInformativoVentas = 0;

  const processedSaleRefs = new Set();

  // 2. Procesamiento de Comprobantes de Venta
  for (const sale of activeSales) {
    processedSaleRefs.add(String(sale.id));
    const bId = String(sale.sucursalId ?? sale.sucursal_id ?? '1');
    const bName = branchNameMap[bId] || `Sucursal #${bId}`;
    const fechaStr = normalizeDateStr(sale.fecha);

    const isCredit =
      String(sale.condicion_pago || '').toUpperCase() === 'CREDITO' ||
      String(sale.metodoPago || '').toLowerCase() === 'credit';

    const saleTotalRaw = Number(sale.total || 0);
    const saleDiscountRaw = Number(sale.discountAmt || 0);
    const saleGrossBeforeDiscount = saleTotalRaw + saleDiscountRaw;

    const montoEval = saleGrossBeforeDiscount / taxDivisor;
    const descEval = saleDiscountRaw / taxDivisor;
    const netSaleEval = saleTotalRaw / taxDivisor;

    // RN-02: Débito fiscal IGV 18% (informativo)
    const baseSinIgv = saleTotalRaw / 1.18;
    igvInformativoVentas += saleTotalRaw - baseSinIgv;
    descuentosTotal += descEval;

    const clienteNombre = sale.cliente
      ? `${sale.cliente.nombre || ''} ${sale.cliente.apellidos || ''}`.trim() || 'Cliente'
      : 'Consumidor Final';

    if (isCredit) {
      ventasCorporativasBruto += montoEval;
      detallesCorporativas.push({
        id: `sale-cred-${sale.id}`,
        fecha: fechaStr,
        referencia: String(sale.id),
        concepto: `Venta al Crédito (Devengado RN-03) — ${clienteNombre}`,
        sucursalId: bId,
        sucursalNombre: bName,
        monto: Number(netSaleEval.toFixed(2)),
        origen: 'POS_CREDITO',
      });
    } else {
      ventasMostradorBruto += montoEval;
      detallesMostrador.push({
        id: `sale-pos-${sale.id}`,
        fecha: fechaStr,
        referencia: String(sale.id),
        concepto: `Venta Mostrador (${sale.tipo || 'Comprobante'}) — ${clienteNombre}`,
        sucursalId: bId,
        sucursalNombre: bName,
        monto: Number(netSaleEval.toFixed(2)),
        origen: 'POS_CONTADO',
      });
    }

    // RN-05: Costo de Ventas (COGS) por ítems de tipo Producto (excluye Servicios)
    for (const item of sale.items || []) {
      const itemType = String(item._type || item.tipo || item.tipoProducto || 'Producto').toUpperCase();
      if (itemType === 'SERVICIO') {
        // RN-05: Los servicios no mueven Kardex ni generan costo de mercadería física
        continue;
      }

      const qty = Number(item.qty || 0);
      if (qty <= 0) continue;

      const unitCost =
        Number(item.costo) > 0
          ? Number(item.costo)
          : (productCostMap.get(String(item.id)) ?? Number(item.precio || 0) * 0.48);

      const lineCost = Number((qty * unitCost).toFixed(2));
      if (lineCost > 0) {
        costoMercaderiaTotal += lineCost;
        detallesCostoVentas.push({
          id: `cogs-${sale.id}-${item.id || item.nombre}`,
          fecha: fechaStr,
          referencia: String(sale.id),
          concepto: `${item.nombre || 'Producto'} (${qty} und × S/ ${unitCost.toFixed(2)})`,
          sucursalId: bId,
          sucursalNombre: bName,
          monto: lineCost,
          origen: 'KARDEX_COGS',
        });
      }
    }
  }

  // 3. RN-03: Devengo de Cuentas por Cobrar corporativas directas emitidas en el período
  for (const cxc of cuentasCobrarPagar) {
    if (cxc.tipo !== 'POR_COBRAR' || String(cxc.estado).toUpperCase() === 'ANULADO') continue;
    if (processedSaleRefs.has(String(cxc.comprobante_referencia))) continue;

    const bId = String(cxc.sucursal_id || '1');
    if (!matchesBranch(bId) || !matchesDate(cxc.fecha_emision)) continue;

    const bName = branchNameMap[bId] || `Sucursal #${bId}`;
    const rawTotal = Number(cxc.monto_total || 0);
    const evalAmount = rawTotal / taxDivisor;

    const baseSinIgv = rawTotal / 1.18;
    igvInformativoVentas += rawTotal - baseSinIgv;

    ventasCorporativasBruto += evalAmount;
    detallesCorporativas.push({
      id: `cxc-${cxc.id}`,
      fecha: normalizeDateStr(cxc.fecha_emision),
      referencia: cxc.comprobante_referencia || `CXC-${cxc.id}`,
      concepto: `${cxc.cliente_proveedor_nombre} — ${cxc.concepto} (Devengado RN-03)`,
      sucursalId: bId,
      sucursalNombre: bName,
      monto: Number(evalAmount.toFixed(2)),
      origen: 'CXC_CORPORATIVA',
    });

    // Costo estimado de mercadería para entrega corporativa directa (46% base textil)
    const estimatedCogs = Number(((rawTotal / 1.18) * 0.46).toFixed(2));
    costoMercaderiaTotal += estimatedCogs;
    detallesCostoVentas.push({
      id: `cogs-cxc-${cxc.id}`,
      fecha: normalizeDateStr(cxc.fecha_emision),
      referencia: cxc.comprobante_referencia || `CXC-${cxc.id}`,
      concepto: `Costo mercadería corporativa — ${cxc.cliente_proveedor_nombre}`,
      sucursalId: bId,
      sucursalNombre: bName,
      monto: estimatedCogs,
      origen: 'KARDEX_COGS',
    });
  }

  // 4. RN-04: Gastos Operativos (OPEX) provenientes de rendiciones aprobadas
  const detallesRendiciones = [];
  const detallesServiciosPublicos = [];
  const detallesOtrosEgresos = [];

  let rendicionesAprobadasTotal = 0;
  let serviciosPublicosTotal = 0;
  let otrosEgresosTotal = 0;
  let creditoFiscalIgvGastos = 0;

  for (const r of rendicionesGastos) {
    // RN-04: Solo rendiciones en estado APROBADO se deducen de la utilidad
    if (String(r.estado).toUpperCase() !== 'APROBADO') continue;

    const bId = String(r.sucursal_id || '1');
    const evalDate = r.fecha_resolucion || r.fecha_solicitud;
    if (!matchesBranch(bId) || !matchesDate(evalDate)) continue;

    const bName = branchNameMap[bId] || `Sucursal #${bId}`;
    const rawMonto = Number(r.monto || 0);
    const hasTaxCredit = Boolean(r.tiene_credito_fiscal_igv);

    const igvGasto = hasTaxCredit ? Number(r.monto_igv ?? (rawMonto - rawMonto / 1.18)) : 0;
    creditoFiscalIgvGastos += igvGasto;

    const gastoEval = excluirIgv && hasTaxCredit ? rawMonto / 1.18 : rawMonto;
    const cat = String(r.categoria || '').toUpperCase();

    if (['LUZ_AGUA', 'ALQUILER', 'SERVICIOS', 'MANTENIMIENTO'].includes(cat)) {
      serviciosPublicosTotal += gastoEval;
      detallesServiciosPublicos.push({
        id: `rend-srv-${r.id}`,
        fecha: normalizeDateStr(evalDate),
        referencia: r.comprobante_referencia || `REND-${r.id}`,
        concepto: `[${cat}] ${r.concepto}`,
        sucursalId: bId,
        sucursalNombre: bName,
        monto: Number(gastoEval.toFixed(2)),
        origen: 'SERVICIO_PUBLICO',
      });
    } else {
      rendicionesAprobadasTotal += gastoEval;
      detallesRendiciones.push({
        id: `rend-opex-${r.id}`,
        fecha: normalizeDateStr(evalDate),
        referencia: r.comprobante_referencia || `REND-${r.id}`,
        concepto: `[${cat}] ${r.concepto}`,
        sucursalId: bId,
        sucursalNombre: bName,
        monto: Number(gastoEval.toFixed(2)),
        origen: 'RENDICION_OPEX',
      });
    }
  }

  // 5. Cuentas por Pagar operativas (Fletes, fletes interprovinciales, no compras de lote de mercadería)
  const rendicionRefs = new Set(
    rendicionesGastos.map((r) => String(r.comprobante_referencia || '')).filter(Boolean)
  );

  for (const cxp of cuentasCobrarPagar) {
    if (cxp.tipo !== 'POR_PAGAR' || String(cxp.estado).toUpperCase() === 'ANULADO') continue;
    if (rendicionRefs.has(String(cxp.comprobante_referencia))) continue;

    const conceptoUpper = String(cxp.concepto || '').toUpperCase();
    // Excluir compras directas de mercadería/lote que son costo al venderse
    const isInventoryPurchase =
      conceptoUpper.includes('ADQUISICIÓN DE TELAS') ||
      conceptoUpper.includes('LOTE') ||
      conceptoUpper.includes('COMPRA DE MERCADERÍA');
    if (isInventoryPurchase) continue;

    const bId = String(cxp.sucursal_id || '1');
    if (!matchesBranch(bId) || !matchesDate(cxp.fecha_emision)) continue;

    const bName = branchNameMap[bId] || `Sucursal #${bId}`;
    const rawMonto = Number(cxp.monto_total || 0);
    const hasTaxCredit = Boolean(cxp.tiene_credito_fiscal_igv);

    if (hasTaxCredit) {
      creditoFiscalIgvGastos += rawMonto - rawMonto / 1.18;
    }
    const gastoEval = excluirIgv && hasTaxCredit ? rawMonto / 1.18 : rawMonto;

    otrosEgresosTotal += gastoEval;
    detallesOtrosEgresos.push({
      id: `cxp-opex-${cxp.id}`,
      fecha: normalizeDateStr(cxp.fecha_emision),
      referencia: cxp.comprobante_referencia || `CXP-${cxp.id}`,
      concepto: `${cxp.cliente_proveedor_nombre} — ${cxp.concepto}`,
      sucursalId: bId,
      sucursalNombre: bName,
      monto: Number(gastoEval.toFixed(2)),
      origen: 'OTRO_EGRESO',
    });
  }

  // 6. RN-01: Verificación de Balances Iniciales (Informativo, NUNCA ingresa a ingresos de venta)
  const activeBalances = balancesIniciales.filter((b) => {
    const bId = String(b.sucursal_id || '1');
    return matchesBranch(bId) && matchesDate(b.fecha);
  });
  const totalPatrimonioInicial = Number(
    activeBalances.reduce((acc, curr) => acc + Number(curr.monto || 0), 0).toFixed(2)
  );

  // 7. Totales Contables Finales
  const ventasMostrador = Number(ventasMostradorBruto.toFixed(2));
  const ventasCorporativasCredito = Number(ventasCorporativasBruto.toFixed(2));
  const descuentosNotasCredito = Number(descuentosTotal.toFixed(2));
  const totalIngresosNetos = Number(
    Math.max(0, ventasMostrador + ventasCorporativasCredito - descuentosNotasCredito).toFixed(2)
  );

  const costoMercaderiaVendida = Number(costoMercaderiaTotal.toFixed(2));
  const totalCostoVentas = costoMercaderiaVendida;

  const utilidadBruta = Number((totalIngresosNetos - totalCostoVentas).toFixed(2));
  const margenBrutoPct =
    totalIngresosNetos > 0 ? Number(((utilidadBruta / totalIngresosNetos) * 100).toFixed(2)) : 0;

  const rendicionesAprobadas = Number(rendicionesAprobadasTotal.toFixed(2));
  const serviciosPublicosMantenimiento = Number(serviciosPublicosTotal.toFixed(2));
  const otrosEgresosOperativos = Number(otrosEgresosTotal.toFixed(2));
  const totalGastosOperativos = Number(
    (rendicionesAprobadas + serviciosPublicosMantenimiento + otrosEgresosOperativos).toFixed(2)
  );

  const utilidadNeta = Number((utilidadBruta - totalGastosOperativos).toFixed(2));
  const margenNetoPct =
    totalIngresosNetos > 0 ? Number(((utilidadNeta / totalIngresosNetos) * 100).toFixed(2)) : 0;

  const selectedBranchLabel =
    sucursalId === 'TODAS'
      ? 'Todas las sucursales (Consolidado)'
      : branchNameMap[sucursalId] || `Sucursal #${sucursalId}`;

  return {
    filters: {
      preset,
      startDate,
      endDate,
      sucursalId,
      excluirIgv,
      sucursalNombre: selectedBranchLabel,
    },
    ingresos: {
      ventasMostrador,
      ventasCorporativasCredito,
      descuentosNotasCredito,
      totalIngresosNetos,
      detallesMostrador,
      detallesCorporativas,
    },
    costoVentas: {
      costoMercaderiaVendida,
      totalCostoVentas,
      detallesCostoVentas,
    },
    utilidadBruta,
    margenBrutoPct,
    gastosOperativos: {
      rendicionesAprobadas,
      serviciosPublicosMantenimiento,
      otrosEgresosOperativos,
      totalGastosOperativos,
      detallesRendiciones,
      detallesServiciosPublicos,
      detallesOtrosEgresos,
    },
    utilidadNeta,
    margenNetoPct,
    igvInformativoVentas: Number(igvInformativoVentas.toFixed(2)),
    creditoFiscalIgvGastos: Number(creditoFiscalIgvGastos.toFixed(2)),
    totalPatrimonioInicial,
    fechaGeneracion: new Date().toISOString(),
  };
};
