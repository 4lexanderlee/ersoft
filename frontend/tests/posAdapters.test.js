import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/apiClient.js';
import { buildVariantCartKey } from '../src/utils/variantUtils.js';
import {
  adaptClienteFromApi,
  adaptDetalleVentaFromApi,
  adaptVentaFromApi,
  buildClienteApiPayload,
  buildVentaApiPayload,
  formatPosApiError,
  normalizeClienteDocCode,
  resolveSerieComprobanteForSale,
  resolveTipoDocumentoId,
} from '../src/services/posService.js';

const U = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const SUC = U(1);
const SERIE = U(2);
const PROD = U(3);
const ALM = U(4);
const SERV = U(5);
const MP_EFEC = U(6);
const MP_YAPE = U(7);
const CTA = U(8);

const TIPOS = [
  { id: U(9), codigo: 'DNI' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', codigo: 'RUC' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', codigo: 'CE' },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', codigo: 'PASAPORTE' },
];

const apiErr = (status, details) => new ApiError({
  status,
  code: 'X',
  message: typeof details === 'string' ? details : 'err',
  details,
});

/* ── Clientes (RN-04: sin RUS) ── */
test('normaliza códigos de documento y rechaza RUS', () => {
  assert.equal(normalizeClienteDocCode('dni'), 'DNI');
  assert.equal(normalizeClienteDocCode('-'), 'VARIOS');
  assert.equal(normalizeClienteDocCode('pasaporte'), 'PASAPORTE');
  assert.throws(() => normalizeClienteDocCode('RUS'), /RUS/);
  assert.throws(() => buildClienteApiPayload({ docType: 'RUS', docNumber: '12345678', name: 'X' }, { tiposDocumento: TIPOS }), /RUS/);
});

test('resuelve tipo_documento_id UUID real y nunca produce uno para RUS', () => {
  assert.equal(resolveTipoDocumentoId('DNI', TIPOS), U(9));
  assert.equal(resolveTipoDocumentoId('PASAPORTE', TIPOS), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  assert.equal(resolveTipoDocumentoId('CE', []), null);
});

test('adaptClienteFromApi mapea snake_case y blinda RUS', () => {
  const c = adaptClienteFromApi({
    id: U(1),
    tipo_documento_id: U(9),
    tipo_documento_codigo: 'RUS',
    numero_documento: '20123456789',
    nombres_razon_social: 'ACME SAC',
    segmento: 'vip',
    limite_credito: '1500.5',
  });
  assert.equal(c.docType, 'RUC');
  assert.equal(c.docNumber, '20123456789');
  assert.equal(c.name, 'ACME SAC');
  assert.equal(c.segmento, 'VIP');
  assert.equal(c.limite_credito, 1500.5);
  assert.equal(c.id, U(1));
});

/* ── Ventas: payloads ── */
const baseItem = {
  item: { _type: 'Producto', nombre: 'Polo', precio: 59, parentProductId: PROD, id: PROD },
  qty: 2,
  almacen_id: ALM,
};

test('payload de venta CONTADO con pago único', () => {
  const p = buildVentaApiPayload({
    sucursal_id: SUC,
    serie_comprobante_id: SERIE,
    tipo_comprobante: 'Boleta',
    condicion_pago: 'CONTADO',
    items: [baseItem],
    pagos: [{ metodo_pago_id: MP_EFEC, monto: 118 }],
  });
  assert.equal(p.condicion_pago, 'CONTADO');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].tipo_item, 'PRODUCTO');
  assert.equal(p.items[0].almacen_id, ALM);
  assert.equal(p.pagos.length, 1);
  assert.deepEqual(p.cuotas, []);
});

test('payload de venta a CRÉDITO convierte cuotas DD-MM-YYYY a ISO', () => {
  const p = buildVentaApiPayload({
    sucursal_id: SUC,
    serie_comprobante_id: SERIE,
    tipo_comprobante: 'Factura',
    condicion_pago: 'CREDITO',
    items: [baseItem],
    pagos: [{ metodo_pago_id: MP_EFEC, monto: 18 }],
    cuotas: [
      { cuota: 1, fecha_de_pago: '15-02-2027', importe: 50 },
      { cuota: 2, fecha_de_pago: '15-03-2027', importe: 50 },
    ],
  });
  assert.equal(p.condicion_pago, 'CREDITO');
  assert.equal(p.cuotas[0].fecha_de_pago, '2027-02-15');
  assert.equal(p.cuotas[1].fecha_de_pago, '2027-03-15');
  assert.equal(p.pagos[0].monto, 18);
});

test('payload con pagos mixtos conserva ambos métodos y la cuenta digital', () => {
  const p = buildVentaApiPayload({
    sucursal_id: SUC,
    serie_comprobante_id: SERIE,
    tipo_comprobante: 'Ticket',
    condicion_pago: 'CONTADO',
    items: [baseItem],
    pagos: [
      { metodo_pago_id: MP_EFEC, monto: 68 },
      { metodo_pago_id: MP_YAPE, monto: 50, cuenta_financiera_id: CTA, referencia: 'OP-1' },
    ],
  });
  assert.equal(p.pagos.length, 2);
  assert.equal(p.pagos[0].cuenta_financiera_id, null);
  assert.equal(p.pagos[1].cuenta_financiera_id, CTA);
  assert.equal(p.pagos[1].referencia, 'OP-1');
});

test('SERVICIO usa ZZ y no envía almacén ni lote (RN-03)', () => {
  const p = buildVentaApiPayload({
    sucursal_id: SUC,
    serie_comprobante_id: SERIE,
    tipo_comprobante: 'Ticket',
    items: [{ item: { _type: 'Servicio', nombre: 'Corte', precio: 30, id: SERV }, qty: 1 }],
    pagos: [{ metodo_pago_id: MP_EFEC, monto: 30 }],
  });
  const it = p.items[0];
  assert.equal(it.tipo_item, 'SERVICIO');
  assert.equal(it.unidad_medida_sunat, 'ZZ');
  assert.equal(it.servicio_id, SERV);
  assert.equal(it.producto_id, undefined);
  assert.equal(it.almacen_id, undefined);
});

test('payload de venta con 2 variantes distintas del mismo producto conserva producto_id, variante_id, almacen_id y lote_id', () => {
  const VAR_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const VAR_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const LOTE_A = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const p = buildVentaApiPayload({
    sucursal_id: SUC,
    serie_comprobante_id: SERIE,
    tipo_comprobante: 'Ticket',
    condicion_pago: 'CONTADO',
    items: [
      {
        cartKey: buildVariantCartKey(PROD, VAR_A),
        item: {
          _type: 'Producto',
          id: buildVariantCartKey(PROD, VAR_A),
          parentProductId: PROD,
          varianteId: VAR_A,
          nombre: 'Polo (Talla: S / Color: Negro)',
          precio: 50,
          almacenId: ALM,
          almacen_id: ALM,
          loteId: LOTE_A,
          lote_id: LOTE_A,
        },
        qty: 1,
      },
      {
        cartKey: buildVariantCartKey(PROD, VAR_B),
        item: {
          _type: 'Producto',
          id: buildVariantCartKey(PROD, VAR_B),
          parentProductId: PROD,
          varianteId: VAR_B,
          nombre: 'Polo (Talla: M / Color: Blanco)',
          precio: 55,
          almacenId: ALM,
          almacen_id: ALM,
          loteId: null,
          lote_id: null,
        },
        qty: 2,
      },
    ],
    pagos: [{ metodo_pago_id: MP_EFEC, monto: 160 }],
  });

  assert.equal(p.items.length, 2);
  assert.equal(p.items[0].producto_id, PROD);
  assert.equal(p.items[0].variante_id, VAR_A);
  assert.equal(p.items[0].almacen_id, ALM);
  assert.equal(p.items[0].lote_id, LOTE_A);
  assert.equal(p.items[1].producto_id, PROD);
  assert.equal(p.items[1].variante_id, VAR_B);
  assert.equal(p.items[1].almacen_id, ALM);
  assert.equal(p.items[1].lote_id, null);
});

test('venta sin serie activa falla con mensaje claro', () => {
  assert.throws(
    () => buildVentaApiPayload({ items: [baseItem], pagos: [] }),
    /serie activa/,
  );
});

test('resolveSerieComprobanteForSale prioriza serie principal de la sede', () => {
  const series = [
    { id: U(1), sucursal_id: SUC, tipo_comprobante: 'BOLETA', es_contingencia_sol: true, activa: true },
    { id: U(2), sucursal_id: SUC, tipo_comprobante: 'BOLETA', es_contingencia_sol: false, activa: true },
  ];
  assert.equal(resolveSerieComprobanteForSale(series, SUC, 'Boleta').id, U(2));
  assert.equal(resolveSerieComprobanteForSale(series, SUC, 'Factura'), null);
});

/* ── Detalle: null de costos preservado ── */
test('costo_unitario_snapshot null permanece null (nunca 0 ni NaN)', () => {
  const d = adaptDetalleVentaFromApi({
    id: U(1),
    tipo_item: 'PRODUCTO',
    cantidad: 1,
    precio_unitario_con_igv: 118,
    costo_unitario_snapshot: null,
  });
  assert.equal(d.costo_unitario_snapshot, null);
  assert.equal(d.costo, null);

  const v = adaptVentaFromApi({
    id: U(2),
    tipo_comprobante: 'BOLETA',
    numero_comprobante: 'EB01-000001',
    total: 118,
    detalles: [{ id: U(1), tipo_item: 'PRODUCTO', cantidad: 1, costo_unitario_snapshot: null }],
  });
  assert.equal(v.numero_comprobante, 'EB01-000001');
  const det = v.detalles?.[0] ?? v.items?.[0];
  assert.equal(det.costo_unitario_snapshot, null);
});

/* ── Errores ── */
test('formatPosApiError traduce 403, 409 y 422', () => {
  assert.match(formatPosApiError(apiErr(403, '')), /Permiso denegado/);
  assert.match(formatPosApiError(apiErr(409, 'USER_ALREADY_OPEN')), /turno de caja abierto/);
  assert.match(formatPosApiError(apiErr(409, 'BRANCH_LIMIT_REACHED: Límite 2 cajas')), /Límite 2 cajas/);
  assert.match(formatPosApiError(apiErr(409, 'Stock insuficiente para Polo')), /Stock insuficiente/);
  assert.match(formatPosApiError(apiErr(409, 'La venta ya se encuentra anulada')), /anulada/i);
  assert.match(formatPosApiError(apiErr(409, 'Cliente con historial de comprobantes')), /historial/i);
  assert.match(formatPosApiError(apiErr(422, 'Boleta mayor a 700 exige documento')), /700/);
  assert.match(formatPosApiError(apiErr(422, 'Factura exige RUC')), /RUC/);
  assert.match(formatPosApiError(apiErr(422, 'La suma de cuotas no cuadra')), /cuotas/i);
  assert.match(formatPosApiError(apiErr(422, 'Tipo RUS no permitido')), /RUS/);
});
