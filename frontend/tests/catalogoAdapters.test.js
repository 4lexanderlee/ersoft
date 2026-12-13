import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/apiClient.js';
import {
  adaptAlmacenFromApi,
  adaptCategoriasFromApi,
  adaptKardexFromApi,
  adaptLoteFromApi,
  adaptProductoFromApi,
  adaptServicioFromApi,
  adaptTraspasoFromApi,
  buildApiTransferStockOptions,
  buildProductoApiPayload,
  formatCatalogoApiError,
  formatNullableMoney,
  isLoteActivo,
  normalizeKardexTipoMovimiento,
  normalizeLoteEstado,
  toNullableNumber,
} from '../src/services/catalogoService.js';

const SAMPLE_UUID_1 = '11111111-1111-4111-8111-111111111111';
const SAMPLE_UUID_2 = '22222222-2222-4222-8222-222222222222';
const SAMPLE_UUID_3 = '33333333-3333-4333-8333-333333333333';

test('strict null-cost tolerance preserves null instead of 0 or NaN across adapters', () => {
  assert.equal(toNullableNumber(null), null);
  assert.equal(toNullableNumber(undefined), null);
  assert.equal(toNullableNumber(''), null);
  assert.equal(toNullableNumber('18.50'), 18.5);
  assert.equal(formatNullableMoney(null), 'Restringido');
  assert.equal(formatNullableMoney(25.4), 'S/. 25.40');

  const prod = adaptProductoFromApi({
    id: SAMPLE_UUID_1,
    unidad_medida_id: SAMPLE_UUID_2,
    unidad_medida_codigo: 'NIU',
    sku: 'PROD-001',
    nombre: 'Polo Pima',
    tipo_producto: 'VARIANTES',
    precio_venta: '49.90',
    costo_compra: null,
    costo_promedio: null,
    stock_total: '15.000',
    permite_decimales: false,
    activo: true,
    variantes: [
      {
        id: SAMPLE_UUID_3,
        producto_id: SAMPLE_UUID_1,
        sku: 'PROD-001-M',
        precio_venta: '49.90',
        costo_compra: null,
        stock_actual: '15.000',
        atributos_json: { Talla: 'M' },
        activo: true,
      },
    ],
    existencias: [
      {
        id: SAMPLE_UUID_2,
        sucursal_id: SAMPLE_UUID_1,
        almacen_id: SAMPLE_UUID_2,
        lote_id: SAMPLE_UUID_3,
        producto_id: SAMPLE_UUID_1,
        variante_id: SAMPLE_UUID_3,
        stock_actual: '15.000',
        stock_comprometido: '0.000',
        costo_promedio: null,
      },
    ],
  });

  assert.equal(prod.costo, null);
  assert.equal(prod.costoPromedio, null);
  assert.equal(prod.variantes[0].costo, null);
  assert.equal(prod.existencias[0].costo_promedio, null);
  assert.equal(prod.precio, 49.9);
  assert.equal(prod.stock, 15);

  const almacen = adaptAlmacenFromApi({
    id: SAMPLE_UUID_1,
    sucursal_id: SAMPLE_UUID_2,
    codigo: 'ALM-01',
    nombre: 'Almacén Principal',
    es_principal: true,
    activo: true,
    total_lotes: 2,
    stock_fisico_total: '45.000',
    stock_valorizado_total: null,
  });
  assert.equal(almacen.stock_valorizado_total, null);
  assert.equal(almacen.stock_fisico_total, 45);

  const kardex = adaptKardexFromApi({
    id: SAMPLE_UUID_1,
    sucursal_id: SAMPLE_UUID_2,
    almacen_id: SAMPLE_UUID_3,
    producto_id: SAMPLE_UUID_1,
    producto_nombre: 'Polo Pima',
    tipo_movimiento: 'INVENTARIO_INICIAL',
    cantidad: '10.000',
    saldo_fisico: '10.000',
    costo_unitario: null,
    costo_total: null,
    costo_promedio_ponderado: null,
    saldo_valorizado: null,
    motivo: 'Carga inicial',
    fecha: '2026-12-11T12:00:00Z',
  });
  assert.equal(kardex.costoUnitario, null);
  assert.equal(kardex.costoTotal, null);
  assert.equal(kardex.costoPromedioPonderado, null);
  assert.equal(kardex.saldoValorizado, null);

  const serv = adaptServicioFromApi({
    id: SAMPLE_UUID_1,
    unidad_medida_id: SAMPLE_UUID_2,
    codigo: 'SRV-001',
    codigo_sunat_unidad: 'ZZ',
    codigo_afectacion_igv: '10',
    tipo_igv_nubefact: 1,
    nombre: 'Bordado Industrial',
    precio_venta: '35.00',
    costo_referencial: null,
    activo: true,
  });
  assert.equal(serv.unidadMedida, 'ZZ');
  assert.equal(serv.costo, null);
});

test('3-level category tree and logistics enum normalizers map API shapes cleanly', () => {
  const adaptedCats = adaptCategoriasFromApi({
    tree: [
      {
        id: SAMPLE_UUID_1,
        nivel: 'FAMILIA',
        nombre: 'Textil',
        activo: true,
        children: [
          {
            id: SAMPLE_UUID_2,
            parent_id: SAMPLE_UUID_1,
            nivel: 'CATEGORIA',
            nombre: 'Polos',
            activo: true,
            children: [
              {
                id: SAMPLE_UUID_3,
                parent_id: SAMPLE_UUID_2,
                nivel: 'SUBCATEGORIA',
                nombre: 'Manga Corta',
                activo: true,
                children: [],
              },
            ],
          },
        ],
      },
    ],
    items: [],
    total: 3,
  });

  assert.equal(adaptedCats.tree.length, 1);
  assert.equal(adaptedCats.tree[0].categorias[0].nombre, 'Polos');
  assert.equal(
    adaptedCats.tree[0].categorias[0].subcategorias[0].nombre,
    'Manga Corta',
  );
  assert.ok(adaptedCats.flatCategorias.productos.includes('Polos'));

  assert.equal(normalizeLoteEstado('Activo'), 'ACTIVO');
  assert.equal(normalizeLoteEstado('cerrado'), 'CERRADO');
  assert.equal(isLoteActivo({ estado: 'ACTIVO' }), true);
  assert.equal(isLoteActivo({ estado: 'Activo' }), true);
  assert.equal(isLoteActivo({ estado: 'CERRADO' }), false);

  const lote = adaptLoteFromApi({
    id: SAMPLE_UUID_1,
    sucursal_id: SAMPLE_UUID_2,
    almacen_id: SAMPLE_UUID_3,
    codigo: 'LOT-001',
    nombre: 'Lote Apertura',
    estado: 'ACTIVO',
    total_items: 4,
    unidades_stock: '120.000',
  });
  assert.equal(lote.estado, 'ACTIVO');
  assert.equal(lote.totalProductos, 4);

  assert.equal(normalizeKardexTipoMovimiento('COMPRA'), 'COMPRA_ENTRADA');
  assert.equal(normalizeKardexTipoMovimiento('VENTA'), 'VENTA_SALIDA');
  assert.equal(
    normalizeKardexTipoMovimiento('ANULACION_VENTA'),
    'ANULACION_VENTA_ENTRADA',
  );
  assert.equal(normalizeKardexTipoMovimiento('MERMA'), 'MERMA');
});

test('transfer stock options and payloads preserve multi-location positions and error messages', () => {
  const prod = adaptProductoFromApi({
    id: SAMPLE_UUID_1,
    unidad_medida_id: SAMPLE_UUID_2,
    unidad_medida_codigo: 'MTR',
    permite_decimales: true,
    nombre: 'Tela Jersey',
    tipo_producto: 'ESTANDAR',
    precio_venta: '28.00',
    costo_compra: '14.00',
    stock_total: '30.500',
    existencias: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        sucursal_id: SAMPLE_UUID_1,
        almacen_id: SAMPLE_UUID_2,
        lote_id: SAMPLE_UUID_3,
        producto_id: SAMPLE_UUID_1,
        variante_id: null,
        stock_actual: '12.500',
        stock_comprometido: '0',
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        sucursal_id: SAMPLE_UUID_1,
        almacen_id: SAMPLE_UUID_2,
        lote_id: SAMPLE_UUID_1,
        producto_id: SAMPLE_UUID_1,
        variante_id: null,
        stock_actual: '18.000',
        stock_comprometido: '0',
      },
    ],
  });

  const opts = buildApiTransferStockOptions([prod]);
  assert.equal(opts.length, 2);
  assert.equal(opts[0].decimal, true);
  assert.equal(opts[0].stock, 12.5);
  assert.equal(opts[1].stock, 18);

  const updatePayload = buildProductoApiPayload(
    {
      unidad_medida_id: SAMPLE_UUID_2,
      nombre: 'Tela Jersey Editada',
      tipoProducto: 'ESTANDAR',
      precio: 30,
      costo: 15,
      stock: 999,
    },
    { isCreate: false },
  );
  assert.equal(updatePayload.stock_inicial, undefined);
  assert.equal(updatePayload.precio_venta, 30);

  const adaptedTransfer = adaptTraspasoFromApi({
    id: SAMPLE_UUID_1,
    codigo: 'TR-20261211-0001',
    estado: 'PENDIENTE',
    sucursal_origen_id: SAMPLE_UUID_1,
    sucursal_origen_nombre: 'Sede Principal',
    almacen_origen_id: SAMPLE_UUID_2,
    almacen_origen_nombre: 'Almacén Central',
    sucursal_destino_id: SAMPLE_UUID_3,
    sucursal_destino_nombre: 'Sede Norte',
    almacen_destino_id: SAMPLE_UUID_1,
    almacen_destino_nombre: 'Almacén Norte',
    usuario_envia_id: SAMPLE_UUID_2,
    usuario_envia_nombre: 'Operador Logístico',
    fecha_envio: '2026-12-11T15:00:00Z',
    detalles: [
      {
        id: SAMPLE_UUID_3,
        producto_id: SAMPLE_UUID_1,
        producto_nombre: 'Tela Jersey',
        cantidad: '5.500',
      },
    ],
  });
  assert.equal(adaptedTransfer.codigo, 'TR-20261211-0001');
  assert.equal(adaptedTransfer.items[0].cantidad, 5.5);

  const conflictErr = new ApiError({
    status: 409,
    code: 'CONFLICT',
    message: 'No se puede eliminar físicamente porque posee movimientos en Kardex.',
    details: 'No se puede eliminar físicamente porque posee movimientos en Kardex.',
  });
  assert.match(formatCatalogoApiError(conflictErr), /Kardex/);
});
