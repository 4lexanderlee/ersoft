import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCartesianCombinations,
  getVariantAttributesMap,
  getVariantLabel,
  getVariantShortLabel,
  getProductAttributeDefs,
  findMatchingVariant,
  buildVariantCartKey,
  resolveVariantInventory,
  resolveProductStockForContext,
  generateUniqueBarcode,
} from '../src/utils/variantUtils.js';

test('generateCartesianCombinations generates combinations for mechanics store attributes', () => {
  const attributes = [
    { nombre: 'Medida', opciones: ['1/2"', '3/4"'] },
    { nombre: 'Rosca', opciones: ['NPT', 'BSP'] },
  ];

  const combinations = generateCartesianCombinations(attributes);
  assert.equal(combinations.length, 4);
  assert.deepEqual(combinations[0], { Medida: '1/2"', Rosca: 'NPT' });
  assert.deepEqual(combinations[1], { Medida: '1/2"', Rosca: 'BSP' });
  assert.deepEqual(combinations[2], { Medida: '3/4"', Rosca: 'NPT' });
  assert.deepEqual(combinations[3], { Medida: '3/4"', Rosca: 'BSP' });
});

test('generateCartesianCombinations works for 1 single attribute', () => {
  const attributes = [
    { nombre: 'Capacidad', opciones: ['10L', '20L', '50L'] },
  ];

  const combinations = generateCartesianCombinations(attributes);
  assert.equal(combinations.length, 3);
  assert.deepEqual(combinations[0], { Capacidad: '10L' });
  assert.deepEqual(combinations[1], { Capacidad: '20L' });
  assert.deepEqual(combinations[2], { Capacidad: '50L' });
});

test('getVariantAttributesMap extracts atributos, atributos_json, and legacy talla/color without overwriting', () => {
  assert.deepEqual(
    getVariantAttributesMap({ atributos: { Medida: ' 1/2" ', Rosca: 'NPT' } }),
    { Medida: '1/2"', Rosca: 'NPT' },
  );

  assert.deepEqual(
    getVariantAttributesMap({ atributos: {}, atributos_json: { Voltaje: '220V', Fase: 'Monofásico' } }),
    { Voltaje: '220V', Fase: 'Monofásico' },
  );

  // API adapter sets atributos: {} and atributos_json: {} for legacy talla/color variants
  assert.deepEqual(
    getVariantAttributesMap({ atributos: {}, atributos_json: {}, talla: 'M', color: 'Azul' }),
    { Talla: 'M', Color: 'Azul' },
  );

  // Does not overwrite keys already present in atributos (case-insensitive)
  assert.deepEqual(
    getVariantAttributesMap({
      atributos: { talla: 'XL' },
      atributos_json: { Talla: 'S', Material: 'Algodón' },
      talla: 'M',
      color: 'Negro',
    }),
    { talla: 'XL', Material: 'Algodón', Color: 'Negro' },
  );
});

test('getVariantLabel formats dynamic attributes correctly', () => {
  const variant = {
    atributos: { Medida: '1/2"', Material: 'Acero Inox' },
    sku: 'VALV-12-ACE',
  };
  const label = getVariantLabel(variant);
  assert.equal(label, 'Medida: 1/2" / Material: Acero Inox');
});

test('getVariantLabel falls back to legacy talla and color if no atributos map', () => {
  const legacyVariant = {
    atributos: {},
    talla: 'M',
    color: 'Azul',
  };
  const label = getVariantLabel(legacyVariant);
  assert.equal(label, 'Talla: M / Color: Azul');
});

test('getVariantShortLabel returns concise label for tags', () => {
  const variant = {
    atributos: { Medida: '1/2"', Rosca: 'NPT' },
  };
  assert.equal(getVariantShortLabel(variant), '1/2" · NPT');
});

test('getProductAttributeDefs extracts existing product attribute definitions', () => {
  const productWithDefs = {
    atributosDef: [
      { id: '1', nombre: 'Voltaje', opciones: ['110V', '220V'] },
    ],
  };
  const defs = getProductAttributeDefs(productWithDefs);
  assert.equal(defs.length, 1);
  assert.equal(defs[0].nombre, 'Voltaje');
  assert.deepEqual(defs[0].opciones, ['110V', '220V']);
});

test('getProductAttributeDefs derives legacy talla/color from variantes and respects includeDefaultTemplate', () => {
  const legacyApiProduct = {
    variantes: [
      { id: 'v1', atributos: {}, atributos_json: {}, talla: 'S', color: 'Negro', activo: true },
      { id: 'v2', atributos: {}, atributos_json: {}, talla: 'M', color: 'Blanco', activo: true },
      { id: 'v3', atributos: {}, atributos_json: {}, talla: 'XXL', color: 'Rojo', activo: false },
    ],
  };

  // In POS mode (includeDefaultTemplate: false), inactive variant options are excluded
  const posDefs = getProductAttributeDefs(legacyApiProduct, { includeDefaultTemplate: false });
  assert.equal(posDefs.length, 2);
  assert.equal(posDefs[0].nombre, 'Talla');
  assert.deepEqual(posDefs[0].opciones, ['S', 'M']);
  assert.equal(posDefs[1].nombre, 'Color');
  assert.deepEqual(posDefs[1].opciones, ['Negro', 'Blanco']);

  // Empty product in AddProductPanel (default includeDefaultTemplate: true) keeps templates
  const templateDefs = getProductAttributeDefs({});
  assert.equal(templateDefs.length, 2);
  assert.equal(templateDefs[0].nombre, 'Talla / Medida');
  assert.equal(templateDefs[1].nombre, 'Color / Acabado');

  // Empty product in POS mode (includeDefaultTemplate: false) returns [] (no fake attributes)
  const noAttrProduct = {
    variantes: [{ id: 'v1', sku: 'ONLY-SKU', atributos: {}, activo: true }],
  };
  assert.deepEqual(getProductAttributeDefs(noAttrProduct, { includeDefaultTemplate: false }), []);
});

test('findMatchingVariant selects exact 2nd/3rd option, handles case/trim, excludes inactive, never falls back to variantes[0]', () => {
  const variantes = [
    { id: 'v1', atributos: {}, talla: 'S', color: 'Negro', stock: 10, activo: true },
    { id: 'v2', atributos: {}, talla: 'M', color: 'Negro', stock: 5, activo: true },
    { id: 'v3', atributos: {}, talla: 'L', color: 'Blanco', stock: 8, activo: true },
    { id: 'v4', atributos: {}, talla: 'XL', color: 'Rojo', stock: 12, activo: false },
    { id: 'v5', atributos: { Talla: 'XXL' }, stock: 3, activo: true }, // missing Color
  ];
  const defs = [
    { id: 'a1', nombre: 'Talla', opciones: ['S', 'M', 'L', 'XL', 'XXL'] },
    { id: 'a2', nombre: 'Color', opciones: ['Negro', 'Blanco', 'Rojo'] },
  ];

  // Exact selection of 2nd and 3rd options
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'M', Color: 'Negro' })?.id, 'v2');
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'L', Color: 'Blanco' })?.id, 'v3');

  // Case-insensitive and trimmed matching
  assert.equal(findMatchingVariant(variantes, defs, { talla: ' l ', color: ' BLANCO ' })?.id, 'v3');

  // Non-existent combination returns null (NEVER variantes[0])
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'S', Color: 'Blanco' }), null);

  // Inactive variant is excluded even when attributes match
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'XL', Color: 'Rojo' }), null);

  // Variant missing an attribute never matches as wildcard
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'XXL', Color: 'Negro' }), null);

  // Missing selected attribute or empty attributeDefs returns null
  assert.equal(findMatchingVariant(variantes, defs, { Talla: 'M' }), null);
  assert.equal(findMatchingVariant(variantes, [], { Talla: 'M', Color: 'Negro' }), null);
});

test('resolveVariantInventory and resolveProductStockForContext filter existencias by branch/almacen/lote and support local mode', () => {
  const apiProduct = {
    id: 'prod-1',
    stock: 30, // total across all branches
    variantes: [
      { id: 'v1', talla: 'S', color: 'Negro', stock: 20, activo: true },
      { id: 'v2', talla: 'M', color: 'Negro', stock: 7, activo: true },
      { id: 'v3', talla: 'L', color: 'Negro', stock: 3, activo: false },
    ],
    existencias: [
      { variante_id: 'v1', sucursal_id: 'suc-1', almacen_id: 'alm-1a', lote_id: 'lot-1', stock_actual: 4 },
      { variante_id: 'v1', sucursal_id: 'suc-1', almacen_id: 'alm-1b', lote_id: 'lot-2', stock_actual: 6 },
      { variante_id: 'v1', sucursal_id: 'suc-2', almacen_id: 'alm-2a', lote_id: 'lot-9', stock_actual: 10 },
      { variante_id: 'v2', sucursal_id: 'suc-1', almacen_id: 'alm-1a', lote_id: 'lot-1', stock_actual: 7 },
      { variante_id: 'v3', sucursal_id: 'suc-1', almacen_id: 'alm-1a', lote_id: 'lot-1', stock_actual: 3 },
    ],
  };

  const branch1Ctx = {
    sucursalId: 'suc-1',
    allowedAlmacenIds: new Set(['alm-1a', 'alm-1b']),
  };

  // v1 sums only suc-1 existencias (4 + 6 = 10, ignores suc-2 stock of 10)
  const v1Branch1 = resolveVariantInventory(apiProduct, apiProduct.variantes[0], branch1Ctx);
  assert.equal(v1Branch1.stock, 10);
  assert.equal(v1Branch1.almacenId, 'alm-1a');
  assert.equal(v1Branch1.loteId, 'lot-1');

  // Filtering by specific almacen narrows to that almacen
  const v1Alm1b = resolveVariantInventory(apiProduct, apiProduct.variantes[0], {
    ...branch1Ctx,
    almacenFilter: 'alm-1b',
  });
  assert.equal(v1Alm1b.stock, 6);
  assert.equal(v1Alm1b.almacenId, 'alm-1b');
  assert.equal(v1Alm1b.loteId, 'lot-2');

  // Filtering by lote narrows further
  const v1WrongLote = resolveVariantInventory(apiProduct, apiProduct.variantes[0], {
    ...branch1Ctx,
    loteFilter: 'lot-999',
  });
  assert.equal(v1WrongLote.stock, 0);

  // Branch 2 sees only its own stock for v1 (10) and 0 for v2
  const branch2Ctx = { sucursalId: 'suc-2', allowedAlmacenIds: new Set(['alm-2a']) };
  assert.equal(resolveVariantInventory(apiProduct, apiProduct.variantes[0], branch2Ctx).stock, 10);
  assert.equal(resolveVariantInventory(apiProduct, apiProduct.variantes[1], branch2Ctx).stock, 0);

  // Product card stock in branch 1 sums active variants only (v1: 10 + v2: 7 = 17, excludes inactive v3: 3)
  assert.equal(resolveProductStockForContext(apiProduct, branch1Ctx), 17);

  // Local mode (no existencias) falls back to variant.stock and product/default almacen
  const localProduct = {
    id: 'prod-local',
    almacenId: 'alm-local',
    loteId: 'lot-local',
    variantes: [
      { id: 'lv1', talla: 'S', stock: 5, activo: true },
      { id: 'lv2', talla: 'M', stock: 9, activo: true },
      { id: 'lv3', talla: 'L', stock: 4, activo: false },
    ],
  };
  const lv2 = resolveVariantInventory(localProduct, localProduct.variantes[1], { defaultAlmacenId: 'alm-default' });
  assert.deepEqual(lv2, { stock: 9, almacenId: 'alm-local', loteId: 'lot-local' });
  assert.equal(resolveProductStockForContext(localProduct), 14);
});

test('buildVariantCartKey produces canonical unique keys per parent and variant', () => {
  const keyA = buildVariantCartKey('prod-100', 'var-1');
  const keyB = buildVariantCartKey('prod-100', 'var-2');
  assert.equal(keyA, 'prod-100::var-1');
  assert.equal(keyB, 'prod-100::var-2');
  assert.notEqual(keyA, keyB);
});

test('generateUniqueBarcode generates 12-digit string starting with 775', () => {
  const barcode = generateUniqueBarcode();
  assert.match(barcode, /^775\d{9}$/);
});
