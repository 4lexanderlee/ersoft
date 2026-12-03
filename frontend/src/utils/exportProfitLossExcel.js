import * as XLSX from 'xlsx';

/**
 * Sanitiza texto para uso seguro en nombres de archivo.
 * @param {string} text
 * @returns {string}
 */
const sanitizeFilenameSegment = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Consolidado';

/**
 * Genera y descarga el archivo Excel (.xlsx) del Estado de Resultados (P&L)
 * con formato contable peruano (S/ #,##0.00) y fórmulas nativas de Excel.
 *
 * @param {Object} data
 * @returns {string} Nombre del archivo generado
 */
export const exportProfitLossExcel = (data) => {
  const {
    filters = {},
    ingresos = {},
    costoVentas = {},
    utilidadBruta = 0,
    margenBrutoPct = 0,
    gastosOperativos = {},
    utilidadNeta = 0,
    margenNetoPct = 0,
    igvInformativoVentas = 0,
    creditoFiscalIgvGastos = 0,
  } = data;

  const sucursalLabel =
    filters.sucursalNombre ||
    (filters.sucursalId === 'TODAS'
      ? 'Todas las sucursales (Consolidado)'
      : `Sucursal_${filters.sucursalId}`);

  const sucursalSlug =
    filters.sucursalId === 'TODAS' ? 'Consolidado' : sanitizeFilenameSegment(sucursalLabel);
  const startSlug = filters.startDate || 'Inicio';
  const endSlug = filters.endDate || 'Fin';
  const fileName = `ERSOFT_Estado_Resultados_${sucursalSlug}_${startSlug}_${endSlug}.xlsx`;

  let emisionStr = new Date().toISOString();
  try {
    emisionStr = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });
  } catch {
    // fallback
  }

  const totalIngresos = Number(ingresos.totalIngresosNetos || 0);
  const pctOfIncome = (amount) => (totalIngresos > 0 ? Number(amount || 0) / totalIngresos : 0);

  // Filas de la hoja principal
  const rows = [
    ['ERSOFT ERP — ESTADO DE RESULTADOS EJECUTIVO (GANANCIAS Y PÉRDIDAS / P&L)'],
    ['Sucursal Evaluada:', sucursalLabel],
    ['Rango de Fechas:', `${filters.startDate || 'Inicio'} al ${filters.endDate || 'Actualidad'}`],
    ['Criterio Contable:', filters.excluirIgv ? 'Devengado sin IGV (Base Imponible RN-02 / RN-03)' : 'Devengado Total Facturado (RN-03)'],
    ['Fecha de Emisión:', emisionStr],
    [],
    ['ESTRUCTURA DEL ESTADO DE RESULTADOS', 'MONTO (PEN)', '% SOBRE VENTAS', 'NOTAS / CRITERIO ERP'],
    // Fila 8 (Excel row 8): Cabecera
    // Fila 9 (Excel row 9): (+) INGRESOS OPERACIONALES
    ['(+) INGRESOS OPERACIONALES', null, null, 'Ingresos devengados en el período'],
    // Fila 10: Ventas de Mostrador
    ['    Ventas de Mostrador / TPV (Contado)', Number((ingresos.ventasMostrador || 0).toFixed(2)), pctOfIncome(ingresos.ventasMostrador), `${(ingresos.detallesMostrador || []).length} comprobantes TPV`],
    // Fila 11: Ventas Corporativas / Crédito
    ['    Ventas Corporativas / Crédito', Number((ingresos.ventasCorporativasCredito || 0).toFixed(2)), pctOfIncome(ingresos.ventasCorporativasCredito), `${(ingresos.detallesCorporativas || []).length} operaciones a crédito (RN-03)`],
    // Fila 12: Descuentos / Notas de Crédito
    ['    (-) Descuentos y Notas de Crédito', -Number((ingresos.descuentosNotasCredito || 0).toFixed(2)), -pctOfIncome(ingresos.descuentosNotasCredito), 'Descuentos comerciales aplicados'],
    // Fila 13: Subtotal Ingresos
    ['Subtotal Ingresos Operacionales', Number(totalIngresos.toFixed(2)), 1, 'Total Ingresos Netos'],
    [],
    // Fila 15: (-) COSTO DE VENTAS (COGS)
    ['(-) COSTO DE VENTAS (COGS)', null, null, 'Valorización al costo unitario (excluye servicios RN-05)'],
    // Fila 16: Costo de mercadería vendida
    ['    Costo de mercadería vendida (Salidas por venta)', Number((costoVentas.costoMercaderiaVendida || 0).toFixed(2)), pctOfIncome(costoVentas.costoMercaderiaVendida), `${(costoVentas.detallesCostoVentas || []).length} salidas valorizadas`],
    // Fila 17: Subtotal Costo de Ventas
    ['Subtotal Costo de Ventas (COGS)', Number((costoVentas.totalCostoVentas || 0).toFixed(2)), pctOfIncome(costoVentas.totalCostoVentas), 'Total Costo Directo de Ventas'],
    [],
    // Fila 19: (=) UTILIDAD BRUTA
    ['(=) UTILIDAD BRUTA', Number(Number(utilidadBruta || 0).toFixed(2)), Number(((margenBrutoPct || 0) / 100).toFixed(4)), `Margen Bruto: ${Number(margenBrutoPct || 0).toFixed(2)}%`],
    [],
    // Fila 21: (-) GASTOS OPERATIVOS (OPEX)
    ['(-) GASTOS OPERATIVOS (OPEX)', null, null, 'Egresos operativos deducibles (RN-04)'],
    // Fila 22: Rendiciones aprobadas
    ['    Rendiciones de gasto aprobadas', Number((gastosOperativos.rendicionesAprobadas || 0).toFixed(2)), pctOfIncome(gastosOperativos.rendicionesAprobadas), `${(gastosOperativos.detallesRendiciones || []).length} rendiciones aprobadas`],
    // Fila 23: Servicios públicos y mantenimiento
    ['    Servicios públicos, alquileres y mantenimiento', Number((gastosOperativos.serviciosPublicosMantenimiento || 0).toFixed(2)), pctOfIncome(gastosOperativos.serviciosPublicosMantenimiento), `${(gastosOperativos.detallesServiciosPublicos || []).length} registros de servicios/alquiler`],
    // Fila 24: Otros egresos registrados
    ['    Otros egresos operativos y fletes', Number((gastosOperativos.otrosEgresosOperativos || 0).toFixed(2)), pctOfIncome(gastosOperativos.otrosEgresosOperativos), `${(gastosOperativos.detallesOtrosEgresos || []).length} egresos operativos`],
    // Fila 25: Subtotal Gastos Operativos
    ['Subtotal Gastos Operativos (OPEX)', Number((gastosOperativos.totalGastosOperativos || 0).toFixed(2)), pctOfIncome(gastosOperativos.totalGastosOperativos), 'Total OPEX del ejercicio'],
    [],
    // Fila 27: (=) UTILIDAD NETA / RESULTADO DEL EJERCICIO
    ['(=) UTILIDAD NETA / RESULTADO DEL EJERCICIO', Number(Number(utilidadNeta || 0).toFixed(2)), Number(((margenNetoPct || 0) / 100).toFixed(4)), utilidadNeta >= 0 ? `GANANCIA NETA (${Number(margenNetoPct || 0).toFixed(2)}%)` : `PÉRDIDA NETA (${Number(margenNetoPct || 0).toFixed(2)}%)`],
    [],
    // Filas 29-31: Información Tributaria Referencial (RN-02)
    ['INFORMACIÓN TRIBUTARIA REFERENCIAL (RN-02 — PASIVO SUNAT)', null, null, null],
    ['    IGV 18% Recaudado en Ventas (Débito Fiscal)', Number(Number(igvInformativoVentas || 0).toFixed(2)), null, 'El IGV es pasivo para SUNAT, no ganancia'],
    ['    IGV 18% Crédito Fiscal en Gastos/Compras', Number(Number(creditoFiscalIgvGastos || 0).toFixed(2)), null, 'Facturas con derecho a crédito fiscal'],
  ];

  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Inyectar fórmulas nativas de Excel conservando el valor precalculado (.v)
  ws['B13'] = { t: 'n', f: 'SUM(B10:B12)', v: Number(totalIngresos.toFixed(2)), z: '"S/" #,##0.00' };
  ws['C13'] = { t: 'n', f: 'IF(B13>0,B13/B13,0)', v: totalIngresos > 0 ? 1 : 0, z: '0.00%' };

  ws['B17'] = { t: 'n', f: 'SUM(B16:B16)', v: Number((costoVentas.totalCostoVentas || 0).toFixed(2)), z: '"S/" #,##0.00' };
  ws['C17'] = { t: 'n', f: 'IF(B13>0,B17/B13,0)', v: pctOfIncome(costoVentas.totalCostoVentas), z: '0.00%' };

  ws['B19'] = { t: 'n', f: 'B13-B17', v: Number(Number(utilidadBruta || 0).toFixed(2)), z: '"S/" #,##0.00' };
  ws['C19'] = { t: 'n', f: 'IF(B13>0,B19/B13,0)', v: Number(((margenBrutoPct || 0) / 100).toFixed(4)), z: '0.00%' };

  ws['B25'] = { t: 'n', f: 'SUM(B22:B24)', v: Number((gastosOperativos.totalGastosOperativos || 0).toFixed(2)), z: '"S/" #,##0.00' };
  ws['C25'] = { t: 'n', f: 'IF(B13>0,B25/B13,0)', v: pctOfIncome(gastosOperativos.totalGastosOperativos), z: '0.00%' };

  ws['B27'] = { t: 'n', f: 'B19-B25', v: Number(Number(utilidadNeta || 0).toFixed(2)), z: '"S/" #,##0.00' };
  ws['C27'] = { t: 'n', f: 'IF(B13>0,B27/B13,0)', v: Number(((margenNetoPct || 0) / 100).toFixed(4)), z: '0.00%' };

  // Formato numérico en soles y porcentajes
  const moneyRowNumbers = [10, 11, 12, 13, 16, 17, 19, 22, 23, 24, 25, 27, 30, 31];
  for (const r of moneyRowNumbers) {
    const cellB = ws[`B${r}`];
    if (cellB && typeof cellB.v === 'number') {
      cellB.z = '"S/" #,##0.00';
    }
    const cellC = ws[`C${r}`];
    if (cellC && typeof cellC.v === 'number') {
      cellC.z = '0.00%';
    }
  }

  // Anchos de columna
  ws['!cols'] = [
    { wch: 54 },
    { wch: 22 },
    { wch: 18 },
    { wch: 48 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Estado de Resultados');

  // Hoja 2: Detalle Analítico de Movimientos
  const allDetails = [
    ...(ingresos.detallesMostrador || []),
    ...(ingresos.detallesCorporativas || []),
    ...(costoVentas.detallesCostoVentas || []),
    ...(gastosOperativos.detallesRendiciones || []),
    ...(gastosOperativos.detallesServiciosPublicos || []),
    ...(gastosOperativos.detallesOtrosEgresos || []),
  ];

  if (allDetails.length > 0) {
    const detailRows = [
      ['FECHA', 'REFERENCIA', 'CATEGORÍA / ORIGEN', 'SUCURSAL', 'CONCEPTO / DETALLE', 'MONTO (PEN)'],
      ...allDetails.map((d) => [
        d.fecha,
        d.referencia,
        d.origen,
        d.sucursalNombre,
        d.concepto,
        Number(Number(d.monto || 0).toFixed(2)),
      ]),
    ];
    const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
    wsDetail['!cols'] = [
      { wch: 14 },
      { wch: 18 },
      { wch: 22 },
      { wch: 22 },
      { wch: 50 },
      { wch: 18 },
    ];
    for (let i = 2; i <= allDetails.length + 1; i++) {
      const c = wsDetail[`F${i}`];
      if (c) c.z = '"S/" #,##0.00';
    }
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Detalle Analítico');
  }

  try {
    XLSX.writeFile(wb, fileName);
  } catch (err) {
    console.warn('XLSX.writeFile no ejecutado en este entorno:', err?.message);
  }

  return fileName;
};
