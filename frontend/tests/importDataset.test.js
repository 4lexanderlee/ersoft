import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { COLUMNS, normalizeHeader, findColumnIndex, parseDatasetMatrix, validateDatasetHeaders, validateRow, transformRowToItem, getOfficialSampleDataset } from '../src/utils/importDatasetUtils.js';

const expectedHeaders = ['LOTES', 'ALMACEN', 'NOMBRE', 'TIPO', 'UNIDAD_MEDIDA', 'FAMILIA', 'CATEGORIA', 'SUBCATEGORIA', 'PRECIO_VENTA', 'COSTO_UNI', 'COD_BARRAS', 'STOCK', 'IMAGEN_URL', 'DESCRIPCION'];
const lotes = [{ id: 1, nombre: 'Apertura', almacenId: 10, estado: 'Activo' }, { id: 2, nombre: 'Apertura', almacenId: 20, estado: 'Activo' }];
const almacenes = [{ id: 10, nombre: 'Central', sucursalId: '1' }, { id: 20, nombre: 'Norte', sucursalId: '2' }];
const product = () => ({ LOTES: 'Apertura', ALMACEN: 'Central', NOMBRE: 'Tela', TIPO: 'Producto', UNIDAD_MEDIDA: 'MTR', FAMILIA: 'Textil', CATEGORIA: 'Telas', SUBCATEGORIA: 'Pima', PRECIO_VENTA: '29.50', COSTO_UNI: '14.20', COD_BARRAS: '001234567890', STOCK: '125.75', IMAGEN_URL: 'https://example.com/tela.jpg', DESCRIPCION: 'Tela por metro' });
const errors = row => validateRow(row, 2, lotes, new Set(), almacenes);

test('official v1.1 sample has exactly the requested 14 columns in order', () => {
  const sample = getOfficialSampleDataset('Apertura', 'Central');
  assert.deepEqual(COLUMNS, expectedHeaders);
  assert.deepEqual(sample.headers, expectedHeaders);
  for (const row of sample.sampleRows) {
    assert.deepEqual(Object.keys(row), expectedHeaders);
    assert.deepEqual(errors(row), []);
    assert.ok(row.IMAGEN_URL);
    if (row.TIPO === 'Servicio') {
      assert.equal(row.LOTES, ''); assert.equal(row.ALMACEN, ''); assert.equal(row.STOCK, '');
    }
  }
});

test('Excel round trip preserves canonical fields, barcode zeros, decimals and images', () => {
  const sample = getOfficialSampleDataset('Apertura', 'Central');
  sample.sampleRows[0].COD_BARRAS = '001234567890';
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sample.sampleRows, { header: COLUMNS }), 'Plantilla ERSOFT v1.1');
  const reread = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const [headers, ...rows] = XLSX.utils.sheet_to_json(reread.Sheets[reread.SheetNames[0]], { header: 1 });
  assert.deepEqual(headers, expectedHeaders);
  const parsed = parseDatasetMatrix(headers, rows);
  assert.equal(parsed[0].COD_BARRAS, '001234567890');
  assert.equal(parsed[1].STOCK, '85.5');
  assert.equal(parsed[0].IMAGEN_URL, sample.sampleRows[0].IMAGEN_URL);
  assert.equal(parsed[0].DESCRIPCION, sample.sampleRows[0].DESCRIPCION);
});

test('header aliases accept accents and reordered columns without positional fallback', () => {
  assert.equal(normalizeHeader('Almacén'), 'almacen');
  assert.equal(findColumnIndex(['Costo Uni'], 'COSTO_UNI'), 0);
  assert.equal(findColumnIndex(['Costo Unitario'], 'COSTO_UNI'), 0);
  const [row] = parseDatasetMatrix(['Imagen url', 'Nombre', 'Precio Venta', 'Costo Uni'], [['https://example.com/a.jpg', 'A', 20, 10]]);
  assert.equal(row.NOMBRE, 'A'); assert.equal(row.PRECIO_VENTA, '20'); assert.equal(row.COSTO_UNI, '10');
  assert.equal(row.LOTES, ''); assert.equal(row.TIPO, ''); assert.equal(row.STOCK, '');
  assert.ok(validateDatasetHeaders(['Nombre']).some(e => e.includes('COSTO_UNI')));
  assert.ok(validateDatasetHeaders([...COLUMNS, 'Costo Unitario']).some(e => e.includes('duplicada')));
});

test('products import as standard even if a legacy row supplies variant and discount fields', () => {
  const item = transformRowToItem({ ...product(), TALLA: 'L', COLOR: 'Azul', Dsct: 'PROMO' }, { lotes, almacenes });
  assert.equal(item.tipoProducto, 'ESTANDAR'); assert.deepEqual(item.variantes, []);
  assert.equal(item.talla, undefined); assert.equal(item.color, undefined); assert.equal(item.codigoDsct, undefined);
  assert.equal(item.stock, 125.75); assert.equal(item.precio, 29.5); assert.equal(item.costo, 14.2);
  assert.equal(item.imagen, product().IMAGEN_URL); assert.equal(item.descripcion, product().DESCRIPCION);
});

test('warehouse and lot are resolved together and restricted to permitted warehouses', () => {
  const row = { ...product(), ALMACEN: 'Norte' };
  assert.equal(transformRowToItem(row, { lotes, almacenes }).loteId, 2);
  assert.ok(validateRow(row, 2, [lotes[0]], new Set(), [almacenes[0]]).length);
  assert.ok(errors({ ...row, ALMACEN: '' }).length);
  assert.ok(errors({ ...row, LOTES: 'No existe' }).length);
  assert.throws(() => transformRowToItem(row, { lotes: [lotes[0]], almacenes }), /lote activo/);
});

test('numeric validation rejects truncated text, infinities, negative values and fractional units', () => {
  assert.deepEqual(errors(product()), []);
  for (const field of ['PRECIO_VENTA', 'COSTO_UNI', 'STOCK']) {
    for (const value of ['12abc', 'Infinity', '-1']) assert.ok(errors({ ...product(), [field]: value }).length);
  }
  assert.ok(errors({ ...product(), UNIDAD_MEDIDA: 'NIU', STOCK: '1.5' }).length);
  assert.deepEqual(errors({ ...product(), UNIDAD_MEDIDA: 'NIU', STOCK: '0' }), []);
  assert.ok(validateRow(product(), 2, lotes, new Set([product().COD_BARRAS]), almacenes).some(e => e.includes('ya está en uso')));
});

test('services have no physical inventory or location, and default to ZZ', () => {
  const row = { ...product(), TIPO: 'Servicio', UNIDAD_MEDIDA: '', LOTES: '', ALMACEN: '', STOCK: '', COSTO_UNI: '' };
  assert.deepEqual(errors(row), []);
  const item = transformRowToItem(row, { defaultSucursalId: '2' });
  assert.equal(item.unidadMedida, 'ZZ'); assert.equal(item.sucursalId, '2');
  assert.equal(item.stock, undefined); assert.equal(item.loteId, undefined); assert.equal(item.almacenId, undefined);
  assert.equal(item.imagen, row.IMAGEN_URL);
});
