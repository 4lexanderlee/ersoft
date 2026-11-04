import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCartesianCombinations,
  getVariantLabel,
  getVariantShortLabel,
  getProductAttributeDefs,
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

test('generateUniqueBarcode generates 12-digit string starting with 775', () => {
  const barcode = generateUniqueBarcode();
  assert.match(barcode, /^775\d{9}$/);
});
