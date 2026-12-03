import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimeBuckets,
  calcAgingCxCCxP,
  calcClientesCRM,
  calcEmbudoCRM,
  calcFinanzasPL,
  calcFlujoMovimientosTesoreria,
  calcInventarioComercial,
  calcResumenEjecutivo,
  calcTesoreriaLiquidez,
  getTimeGranularity,
  resolveBranchId,
} from '../src/components/graficos/graficosCalculations.js';

test('granularidad dinámica agrupa por día cuando el rango es <= 45 días y por mes cuando es > 45 días', () => {
  // 7 días => diario (8 días calendario inclusivos: del 01 al 08)
  assert.equal(getTimeGranularity('2026-11-01', '2026-11-08'), 'day');
  const b7 = buildTimeBuckets('2026-11-01', '2026-11-08', [], '2026-11-08');
  assert.equal(b7.granularity, 'day');
  assert.equal(b7.buckets.length, 8);
  assert.equal(b7.buckets[0].key, '2026-11-01');
  assert.equal(b7.buckets[7].key, '2026-11-08');

  // Exactamente 45 días de diferencia => diario
  assert.equal(getTimeGranularity('2026-10-01', '2026-11-15'), 'day');
  const b45 = buildTimeBuckets('2026-10-01', '2026-11-15', [], '2026-11-15');
  assert.equal(b45.granularity, 'day');
  assert.equal(b45.buckets.length, 46);

  // 46 días de diferencia => mensual
  assert.equal(getTimeGranularity('2026-10-01', '2026-11-16'), 'month');
  const b46 = buildTimeBuckets('2026-10-01', '2026-11-16', [], '2026-11-16');
  assert.equal(b46.granularity, 'month');
  assert.deepEqual(
    b46.buckets.map((b) => b.key),
    ['2026-10', '2026-11'],
  );

  // Rango abierto ("Todo") => mensual
  assert.equal(getTimeGranularity('', ''), 'month');
  const bTodo = buildTimeBuckets('', '', ['2026-08-10', '2026-11-02'], '2026-11-05');
  assert.equal(bTodo.granularity, 'month');
  assert.deepEqual(
    bTodo.buckets.map((b) => b.key),
    ['2026-08', '2026-09', '2026-10', '2026-11'],
  );
});

test('Resumen Ejecutivo respeta alcance RBAC por sucursal y separa medios de cobro del crédito', () => {
  assert.equal(resolveBranchId(true, 'TODOS', null), null);
  assert.equal(resolveBranchId(true, '2', null), '2');
  assert.equal(resolveBranchId(false, 'TODOS', '3'), '3');

  const ventas = [
    {
      id: 'F001-1',
      fecha: '2026-11-02T10:00:00.000Z',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      metodoPago: 'cash',
      total: 1180,
      items: [{ id: 1, nombre: 'Polo', precio: 118, costo: 50, qty: 10, _type: 'Producto' }],
    },
    {
      id: 'F001-2',
      fecha: '2026-11-04T15:00:00.000Z',
      estado: 'Activo',
      sucursalId: '2',
      condicion_pago: 'CREDITO',
      metodoPago: 'credit',
      total: 590,
      items: [{ id: 2, nombre: 'Bordado', precio: 590, costo: 0, qty: 1, _type: 'Servicio' }],
    },
  ];
  const branches = [
    { id: '1', nombre: 'Sede Principal' },
    { id: '2', nombre: 'Sede Norte' },
  ];

  // Global (TODOS): compara ingresos netos por sucursal y suma ambas sedes
  const globalRes = calcResumenEjecutivo({
    ventas,
    rendicionesGastos: [],
    cuentasCobrarPagar: [],
    balancesIniciales: [],
    branches,
    branchId: null,
    isGlobalScope: true,
    desde: '2026-11-01',
    hasta: '2026-11-05',
    refToday: '2026-11-05',
  });
  assert.equal(globalRes.granularity, 'day');
  assert.equal(globalRes.kpis.ventasFacturadas, 1770);
  assert.equal(globalRes.kpis.ventasNetas, 1500);
  assert.equal(globalRes.kpis.utilidadNeta, 1000); // 1500 - 500 COGS
  assert.equal(globalRes.comparativa.mode, 'branches');
  assert.deepEqual(globalRes.comparativa.labels, ['Sede Principal', 'Sede Norte']);
  assert.deepEqual(globalRes.comparativa.data, [1000, 500]);
  assert.deepEqual(globalRes.mediosCobro.labels, ['Efectivo', 'Ventas al Crédito']);
  assert.deepEqual(globalRes.mediosCobro.data, [1180, 590]);

  // Sede única ('2'): muestra Productos vs Servicios y filtra solo Sede Norte
  const sede2Res = calcResumenEjecutivo({
    ventas,
    rendicionesGastos: [],
    cuentasCobrarPagar: [],
    balancesIniciales: [],
    branches,
    branchId: '2',
    isGlobalScope: false,
    desde: '2026-11-01',
    hasta: '2026-11-05',
    refToday: '2026-11-05',
  });
  assert.equal(sede2Res.kpis.ventasFacturadas, 590);
  assert.equal(sede2Res.comparativa.mode, 'prod_vs_serv');
  assert.deepEqual(sede2Res.comparativa.data, [0, 590]);
});

test('Aging CxC/CxP clasifica Vigente, Por vencer (<= 7d) y Vencido excluyendo PAGADO y ANULADO', () => {
  const cuentas = [
    // CxC vencida (< 2026-11-10)
    { id: 1, tipo: 'POR_COBRAR', sucursal_id: '1', estado: 'PENDIENTE', saldo_pendiente: 300, fecha_vencimiento: '2026-11-05' },
    // CxC por vencer en <= 7 días (entre 2026-11-10 y 2026-11-17)
    { id: 2, tipo: 'POR_COBRAR', sucursal_id: '1', estado: 'PARCIAL', saldo_pendiente: 450, fecha_vencimiento: '2026-11-17' },
    // CxC vigente (> 7 días)
    { id: 3, tipo: 'POR_COBRAR', sucursal_id: '1', estado: 'PENDIENTE', saldo_pendiente: 1200, fecha_vencimiento: '2026-12-01' },
    // CxC pagada => debe ignorarse
    { id: 4, tipo: 'POR_COBRAR', sucursal_id: '1', estado: 'PAGADO', saldo_pendiente: 0, fecha_vencimiento: '2026-11-01' },
    // CxP vencida
    { id: 5, tipo: 'POR_PAGAR', sucursal_id: '1', estado: 'PENDIENTE', saldo_pendiente: 800, fecha_vencimiento: '2026-11-09' },
    // CxP por vencer hoy (día exacto = refToday entra en <= 7d)
    { id: 6, tipo: 'POR_PAGAR', sucursal_id: '1', estado: 'PENDIENTE', saldo_pendiente: 200, fecha_vencimiento: '2026-11-10' },
    // CxP de otra sucursal ('2') => excluida cuando filtramos sede '1'
    { id: 7, tipo: 'POR_PAGAR', sucursal_id: '2', estado: 'PENDIENTE', saldo_pendiente: 999, fecha_vencimiento: '2026-11-01' },
    // CxP anulada => excluida
    { id: 8, tipo: 'POR_PAGAR', sucursal_id: '1', estado: 'ANULADO', saldo_pendiente: 500, fecha_vencimiento: '2026-11-01' },
  ];

  const aging = calcAgingCxCCxP(cuentas, '1', '2026-11-10');
  assert.deepEqual(aging.cxc, [1200, 450, 300]); // [vigente, porVencer, vencido]
  assert.deepEqual(aging.cxp, [0, 200, 800]);
  assert.equal(aging.cxcVencida, 300);
  assert.equal(aging.cxcPendiente, 1950);
  assert.equal(aging.cxpPendiente, 1000);
});

test('Flujo de Tesorería excluye TRANSFERENCIA_ENTRADA, TRANSFERENCIA_SALIDA y APERTURA', () => {
  const cuentasFinancieras = [
    { id: 'CF-1', nombre: 'Caja Sede 1', tipo_cuenta: 'EFECTIVO', moneda: 'PEN', activa: true, sucursal_id: '1', saldo_actual: 2200 },
    { id: 'CF-2', nombre: 'BCP Corp', tipo_cuenta: 'BANCO', moneda: 'PEN', activa: true, sucursal_id: null, es_corporativa: true, saldo_actual: 10000 },
  ];
  const movimientosTesoreria = [
    { id: 'MT-1', cuenta_id: 'CF-1', sucursal_id: '1', fecha: '2026-11-01T08:00:00Z', tipo: 'APERTURA', monto: 1500, estado_conciliacion: 'CONCILIADO' },
    { id: 'MT-2', cuenta_id: 'CF-1', sucursal_id: '1', fecha: '2026-11-02T11:00:00Z', tipo: 'INGRESO', monto: 950, estado_conciliacion: 'POR_CONCILIAR' },
    { id: 'MT-3', cuenta_id: 'CF-1', sucursal_id: '1', fecha: '2026-11-02T16:00:00Z', tipo: 'TRANSFERENCIA_SALIDA', monto: 500, estado_conciliacion: 'POR_CONCILIAR' },
    { id: 'MT-4', cuenta_id: 'CF-2', sucursal_id: null, fecha: '2026-11-02T16:00:00Z', tipo: 'TRANSFERENCIA_ENTRADA', monto: 500, estado_conciliacion: 'POR_CONCILIAR' },
    { id: 'MT-5', cuenta_id: 'CF-1', sucursal_id: '1', fecha: '2026-11-03T12:00:00Z', tipo: 'EGRESO', monto: 250, estado_conciliacion: 'CONCILIADO' },
  ];

  const flujoGlobal = calcFlujoMovimientosTesoreria({
    movimientosTesoreria,
    cuentasFinancieras,
    branchId: null,
    desde: '2026-11-01',
    hasta: '2026-11-03',
    refToday: '2026-11-03',
  });

  assert.equal(flujoGlobal.granularity, 'day');
  // Solo MT-2 (INGRESO 950 el 02 Nov) y MT-5 (EGRESO 250 el 03 Nov) deben contarse
  assert.deepEqual(flujoGlobal.entradas, [0, 950, 0]);
  assert.deepEqual(flujoGlobal.salidas, [0, 0, 250]);
  assert.equal(flujoGlobal.totalEntradas, 950);
  assert.equal(flujoGlobal.totalSalidas, 250);

  const tesoreriaSede1 = calcTesoreriaLiquidez({
    cuentasFinancieras,
    movimientosTesoreria,
    cuentasCobrarPagar: [],
    branchId: '1',
    desde: '2026-11-01',
    hasta: '2026-11-03',
    refToday: '2026-11-03',
  });
  assert.equal(tesoreriaSede1.kpis.liquidezTotal, 2200);
  assert.equal(tesoreriaSede1.kpis.porConciliarCount, 2); // MT-2 y MT-3 pertenecen a CF-1
});

test('Finanzas P&L construye cascada devengada, categorías OPEX y mantiene separado el Balance Inicial (RN-01)', () => {
  const res = calcFinanzasPL({
    ventas: [
      {
        id: 'B001-10',
        fecha: '2026-11-02',
        estado: 'Activo',
        sucursalId: '1',
        condicion_pago: 'CREDITO',
        total: 1180,
        items: [{ id: 1, nombre: 'Casaca', precio: 118, costo: 40, qty: 10, _type: 'Producto' }],
      },
    ],
    cuentasCobrarPagar: [],
    rendicionesGastos: [
      {
        id: 1,
        categoria: 'FLETE_TRANSPORTE',
        monto: 118,
        tiene_credito_fiscal_igv: true,
        sucursal_id: '1',
        fecha_resolucion: '2026-11-03',
        estado: 'APROBADO',
      },
      {
        id: 2,
        categoria: 'ALQUILER',
        monto: 2000,
        tiene_credito_fiscal_igv: true,
        sucursal_id: '1',
        fecha_solicitud: '2026-11-03',
        estado: 'PENDIENTE_APROBACION',
      },
    ],
    balancesIniciales: [
      { id: 1, tipo: 'CAPITAL_CAJA', monto: 1500, fecha: '2026-10-25', sucursal_id: '1' },
      { id: 2, tipo: 'CAPITAL_BANCO', monto: 8500, fecha: '2026-10-25', sucursal_id: '1' },
    ],
    branchId: '1',
    desde: '2026-11-01',
    hasta: '2026-11-05',
    refToday: '2026-11-05',
  });

  // Ventas netas = 1000, COGS = 400, OPEX aprobado neto = 100 => Utilidad = 500
  assert.equal(res.cards.netSales, 1000);
  assert.equal(res.cards.cost, 400);
  assert.equal(res.cards.expenses, 100);
  assert.equal(res.cards.profit, 500);
  // Balance inicial de S/ 10,000 separado de los ingresos
  assert.equal(res.cards.patrimonioInicial, 10000);
  assert.deepEqual(res.cascada.signedValues, [1000, -400, -100, 500]);
  assert.deepEqual(res.gastosPorCategoria.labels, ['Flete / Transporte']);
  assert.deepEqual(res.gastosPorCategoria.data, [100]);
});

test('Inventario Comercial resuelve nombres reales de Lote/Almacén en Stock Muerto y agrupa por arbolCategorias', () => {
  const lotes = [{ id: 101, nombre: 'Lote Campaña Verano', almacenId: 501 }];
  const almacenes = [{ id: 501, nombre: 'Almacén Central Lima', sucursalId: '1' }];
  const arbolCategorias = [
    {
      id: 'fam-textil',
      nombre: 'Textil y Moda',
      categorias: [{ id: 'cat-polos', nombre: 'Polos', subcategorias: [] }],
    },
  ];
  const productos = [
    { id: 1001, nombre: 'Polo Pima', categoria: 'Polos', stock: 20, costo: 15, precio: 40, loteId: 101 },
    { id: 1002, nombre: 'Casaca Invierno', categoria: 'Casacas', stock: 10, costo: 60, precio: 120, loteId: 101 },
  ];
  const ventas = [
    {
      id: 'B001-1',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      total: 200,
      items: [{ id: 1001, nombre: 'Polo Pima', precio: 40, qty: 5, _type: 'Producto' }],
    },
    {
      id: 'B001-2',
      fecha: '2026-11-03',
      estado: 'Anulado',
      sucursalId: '1',
      total: 120,
      items: [{ id: 1002, nombre: 'Casaca Invierno', precio: 120, qty: 1, _type: 'Producto' }],
    },
  ];

  const inv = calcInventarioComercial({
    productos,
    servicios: [],
    lotes,
    almacenes,
    arbolCategorias,
    ventas,
    branchId: '1',
    desde: '2026-11-01',
    hasta: '2026-11-05',
    refToday: '2026-11-05',
  });

  // Valorización total = (20*15) + (10*60) = 300 + 600 = 900
  assert.equal(inv.kpis.valorizacionCosto, 900);
  assert.equal(inv.kpis.anuladosTBF, 1);
  // Casaca Invierno solo estuvo en un comprobante Anulado => es Stock Muerto (10 * 60 = S/ 600)
  assert.equal(inv.kpis.stockMuertoMonto, 600);
  assert.equal(inv.stockMuerto.length, 1);
  assert.equal(inv.stockMuerto[0].loteNombre, 'Lote Campaña Verano');
  assert.equal(inv.stockMuerto[0].almacenNombre, 'Almacén Central Lima');
  // Familia resuelta desde arbolCategorias ('Polos' -> 'Textil y Moda')
  assert.deepEqual(inv.ventasPorFamilia.labels, ['Textil y Moda']);
  assert.deepEqual(inv.ventasPorFamilia.data, [200]);
});

test('Embudo CRM calcula etapas, valor activo en pipeline, conversión y ranking de clientes', () => {
  const oportunidades = [
    { id: 1, oportunidad_id: 'OPP-1', sucursal_id: '1', etapa: 'PROSPECTO', monto_estimado: 2000, fecha_creacion: '2026-10-10', documento: '201', cliente_nombre: 'Alpha SAC', segmento: 'CORPORATIVO' },
    { id: 2, oportunidad_id: 'OPP-2', sucursal_id: '1', etapa: 'COTIZADO', monto_estimado: 3500, fecha_creacion: '2026-10-15', documento: '202', cliente_nombre: 'Beta EIRL', segmento: 'VIP' },
    { id: 3, oportunidad_id: 'OPP-3', sucursal_id: '1', etapa: 'GANADO', monto_estimado: 4000, fecha_creacion: '2026-10-20', documento: '201', cliente_nombre: 'Alpha SAC', segmento: 'CORPORATIVO' },
    { id: 4, oportunidad_id: 'OPP-4', sucursal_id: '1', etapa: 'PERDIDO', monto_estimado: 1000, fecha_creacion: '2026-10-22', documento: '203', cliente_nombre: 'Gamma SA', segmento: 'NUEVO' },
  ];
  const seguimientos = [
    { id: 10, oportunidad_id: 'OPP-1', fecha_contacto: '2026-10-11', fecha_proximo_contacto: '2026-11-05', realizado: false },
  ];

  const embudo = calcEmbudoCRM(oportunidades, '1', '2026-10-01', '2026-10-31');
  assert.equal(embudo.valorEmbudo, 5500); // PROSPECTO (2000) + COTIZADO (3500)
  assert.equal(embudo.ganadas, 1);
  assert.equal(embudo.cerradas, 2);
  assert.equal(embudo.tasaConversion, 50);
  assert.deepEqual(embudo.cantidades, [1, 0, 1, 1, 1]);

  const crm = calcClientesCRM({
    oportunidades,
    seguimientos,
    segmentosClientes: { VIP: 'amber', CORPORATIVO: 'indigo', NUEVO: 'green' },
    clientesSimulados: [],
    ventas: [
      {
        id: 'F001-99',
        fecha: '2026-10-25',
        estado: 'Activo',
        sucursalId: '1',
        total: 4720,
        cliente: { nombre: 'Alpha SAC', apellidos: '', documento: '201' },
      },
    ],
    branchId: '1',
    desde: '2026-10-01',
    hasta: '2026-10-31',
  });

  assert.equal(crm.kpis.seguimientosPendientes, 1);
  assert.equal(crm.topClientes.data[0], 4720);
  assert.equal(crm.topClientes.labels[0], 'Alpha SAC');
});
