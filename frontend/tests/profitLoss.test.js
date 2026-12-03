import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  calculateProfitLoss,
  computePresetRange,
  normalizeDateStr,
} from '../src/utils/profitLossCalculations.js';
import { exportProfitLossExcel } from '../src/utils/exportProfitLossExcel.js';

test('RN-01: Balance Inicial se registra como patrimonio y NUNCA como ingreso de venta', () => {
  const balancesIniciales = [
    { id: 1, tipo: 'INVENTARIO_APERTURA', monto: 18838.0, fecha: '2026-10-25', sucursal_id: '1' },
    { id: 2, tipo: 'CAPITAL_CAJA', monto: 1500.0, fecha: '2026-10-25', sucursal_id: '1' },
    { id: 3, tipo: 'CAPITAL_BANCO', monto: 25000.0, fecha: '2026-10-25', sucursal_id: '1' },
  ];

  const pnl = calculateProfitLoss({
    filters: {
      preset: 'ANIO_ACTUAL',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      sucursalId: 'TODAS',
      excluirIgv: false,
    },
    ventas: [],
    cuentasCobrarPagar: [],
    rendicionesGastos: [],
    balancesIniciales,
    productos: [],
    branches: [{ id: '1', nombre: 'Sede Principal' }],
    includeSeedSales: false,
  });

  // El patrimonio inicial refleja la suma exacta de los asientos iniciales
  assert.equal(pnl.totalPatrimonioInicial, 45338.0);
  // Los ingresos de ventas permanecen estrictamente en 0 (RN-01 inquebrantable)
  assert.equal(pnl.ingresos.totalIngresosNetos, 0);
  assert.equal(pnl.ingresos.ventasMostrador, 0);
  assert.equal(pnl.ingresos.ventasCorporativasCredito, 0);
  assert.equal(pnl.utilidadBruta, 0);
  assert.equal(pnl.utilidadNeta, 0);
});

test('RN-02: Desglose tributario IGV 18% (excluirIgv base imponible vs total facturado)', () => {
  const ventas = [
    {
      id: 'B001-000100',
      tipo: 'Boleta',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      total: 1180.0,
      discountAmt: 0,
      items: [{ id: 1, nombre: 'Prenda A', precio: 118.0, costo: 50.0, qty: 10, _type: 'Producto' }],
    },
  ];

  // Caso A: Criterio Base Imponible (sin IGV)
  const pnlSinIgv = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: true },
    ventas,
    includeSeedSales: false,
  });

  assert.equal(pnlSinIgv.ingresos.totalIngresosNetos, 1000.0);
  assert.equal(pnlSinIgv.igvInformativoVentas, 180.0); // 1180 - 1000 = 180 pasivo SUNAT

  // Caso B: Criterio Total Facturado
  const pnlConIgv = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: false },
    ventas,
    includeSeedSales: false,
  });

  assert.equal(pnlConIgv.ingresos.totalIngresosNetos, 1180.0);
  assert.equal(pnlConIgv.igvInformativoVentas, 180.0); // Sigue reportando el pasivo fiscal referencial
});

test('RN-03: Devengo contable (ventas a crédito devengan en el Estado de Resultados al emitirse)', () => {
  const ventas = [
    {
      id: 'F001-000080',
      tipo: 'Factura',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CREDITO',
      metodoPago: 'credit',
      total: 2360.0,
      items: [{ id: 2, nombre: 'Tela Roll', costo: 500.0, qty: 2, _type: 'Producto' }],
    },
    {
      id: 'B001-000081',
      tipo: 'Boleta',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      metodoPago: 'cash',
      total: 1180.0,
      items: [],
    },
  ];

  const pnl = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: true },
    ventas,
    includeSeedSales: false,
  });

  // Venta a crédito: 2360 / 1.18 = 2000
  assert.equal(pnl.ingresos.ventasCorporativasCredito, 2000.0);
  // Venta contado: 1180 / 1.18 = 1000
  assert.equal(pnl.ingresos.ventasMostrador, 1000.0);
  // Total Ingresos Netos devengados = 3000
  assert.equal(pnl.ingresos.totalIngresosNetos, 3000.0);
});

test('RN-04: Solo rendiciones de gasto APROBADAS restan a la Utilidad Neta (OPEX)', () => {
  const ventas = [
    {
      id: 'B001-000001',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      total: 1000.0,
      items: [],
    },
  ];

  const rendicionesGastos = [
    {
      id: 1,
      categoria: 'ALQUILER',
      concepto: 'Alquiler local comercial',
      monto: 300.0,
      estado: 'APROBADO',
      fecha_resolucion: '2026-11-03',
      sucursal_id: '1',
      tiene_credito_fiscal_igv: false,
    },
    {
      id: 2,
      categoria: 'VIATICOS',
      concepto: 'Viáticos no autorizados',
      monto: 250.0,
      estado: 'PENDIENTE_APROBACION',
      fecha_solicitud: '2026-11-03',
      sucursal_id: '1',
    },
    {
      id: 3,
      categoria: 'OTROS',
      concepto: 'Gasto rechazado sin sustento',
      monto: 150.0,
      estado: 'RECHAZADO',
      fecha_solicitud: '2026-11-03',
      sucursal_id: '1',
    },
  ];

  const pnl = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: false },
    ventas,
    rendicionesGastos,
    includeSeedSales: false,
  });

  // Solo se computan los S/ 300 aprobados; los pendientes y rechazados quedan fuera
  assert.equal(pnl.gastosOperativos.totalGastosOperativos, 300.0);
  assert.equal(pnl.gastosOperativos.serviciosPublicosMantenimiento, 300.0);
  assert.equal(pnl.utilidadNeta, 700.0); // 1000 - 300 = 700
});

test('RN-05: Servicios no generan Costo de Ventas (COGS)', () => {
  const ventas = [
    {
      id: 'B001-000002',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      total: 500.0,
      items: [
        { id: 10, nombre: 'Servicio Bordado', precio: 200.0, costo: 0, qty: 1, _type: 'Servicio' },
        { id: 11, nombre: 'Polo Algodón', precio: 300.0, costo: 120.0, qty: 1, _type: 'Producto' },
      ],
    },
  ];

  const pnl = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: false },
    ventas,
    includeSeedSales: false,
  });

  // Solo el polo físico tiene costo de venta S/ 120.00
  assert.equal(pnl.costoVentas.totalCostoVentas, 120.0);
  assert.equal(pnl.utilidadBruta, 380.0); // 500 - 120 = 380
  assert.equal(pnl.margenBrutoPct, 76.0); // (380 / 500) * 100 = 76%
});

test('Cálculo integral: Ingresos, Utilidad Bruta, OPEX, Utilidad Neta y Márgenes %', () => {
  const ventas = [
    {
      id: 'B001-000003',
      fecha: '2026-11-02',
      estado: 'Activo',
      sucursalId: '1',
      condicion_pago: 'CONTADO',
      total: 10000.0,
      discountAmt: 500.0, // Descuento otorgado
      items: [{ id: 20, nombre: 'Mercadería', precio: 10000.0, costo: 4000.0, qty: 1, _type: 'Producto' }],
    },
  ];

  const rendicionesGastos = [
    {
      id: 5,
      categoria: 'FLETE_TRANSPORTE',
      concepto: 'Flete mercadería',
      monto: 1500.0,
      estado: 'APROBADO',
      fecha_resolucion: '2026-11-02',
      sucursal_id: '1',
      tiene_credito_fiscal_igv: false,
    },
  ];

  const pnl = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: false },
    ventas,
    rendicionesGastos,
    includeSeedSales: false,
  });

  // Ingresos Netos = 10,000 (total facturado neto)
  assert.equal(pnl.ingresos.totalIngresosNetos, 10000.0);
  // Costo de Ventas = 4,000
  assert.equal(pnl.costoVentas.totalCostoVentas, 4000.0);
  // Utilidad Bruta = 6,000
  assert.equal(pnl.utilidadBruta, 6000.0);
  assert.equal(pnl.margenBrutoPct, 60.0);
  // OPEX = 1,500
  assert.equal(pnl.gastosOperativos.totalGastosOperativos, 1500.0);
  // Utilidad Neta = 6,000 - 1,500 = 4,500
  assert.equal(pnl.utilidadNeta, 4500.0);
  assert.equal(pnl.margenNetoPct, 45.0);
});

test('Filtrado por sede y rango de fechas excluye comprobantes fuera del criterio', () => {
  const ventas = [
    { id: 'V1', fecha: '2026-10-15', sucursalId: '1', total: 500.0 }, // Fuera de fecha
    { id: 'V2', fecha: '2026-11-02', sucursalId: '2', total: 700.0 }, // Otra sucursal
    { id: 'V3', fecha: '2026-11-03', sucursalId: '1', total: 800.0 }, // Coincide
  ];

  const pnl = calculateProfitLoss({
    filters: { startDate: '2026-11-01', endDate: '2026-11-05', sucursalId: '1', excluirIgv: false },
    ventas,
    includeSeedSales: false,
  });

  assert.equal(pnl.ingresos.totalIngresosNetos, 800.0);
  assert.equal(pnl.ingresos.detallesMostrador.length, 1);
  assert.equal(pnl.ingresos.detallesMostrador[0].referencia, 'V3');
});

test('normalizeDateStr normaliza fechas ISO y formatos estándar a YYYY-MM-DD en Lima', () => {
  assert.equal(normalizeDateStr('2026-11-05T14:30:00.000Z'), '2026-11-05');
  assert.equal(normalizeDateStr('2026-11-05'), '2026-11-05');
  assert.equal(normalizeDateStr(null), '');
  assert.equal(normalizeDateStr(undefined), '');
});

test('computePresetRange calcula los rangos correctos para presets contables', () => {
  const hoy = computePresetRange('HOY', '2026-11-05');
  assert.equal(hoy.startDate, '2026-11-05');
  assert.equal(hoy.endDate, '2026-11-05');

  const anio = computePresetRange('ANIO_ACTUAL', '2026-11-05');
  assert.equal(anio.startDate, '2026-01-01');
  assert.equal(anio.endDate, '2026-12-31');

  const mes = computePresetRange('ESTE_MES', '2026-11-05');
  assert.equal(mes.startDate, '2026-11-01');
  assert.equal(mes.endDate, '2026-11-30');
});

test('exportProfitLossExcel genera el reporte institucional sin excepciones', () => {
  const pnl = calculateProfitLoss({
    filters: {
      preset: 'ANIO_ACTUAL',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      sucursalId: 'TODAS',
      excluirIgv: true,
    },
    ventas: [],
    cuentasCobrarPagar: [],
    rendicionesGastos: [],
    branches: [{ id: '1', nombre: 'Sede Principal' }],
    includeSeedSales: true,
  });

  const fileName = exportProfitLossExcel(pnl);
  assert.ok(fileName.startsWith('ERSOFT_Estado_Resultados_'));
  assert.ok(fileName.endsWith('.xlsx'));
  try {
    if (fs.existsSync(fileName)) fs.unlinkSync(fileName);
  } catch {
    // cleanup
  }
});
