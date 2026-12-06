import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPRESA_DOC_LENGTHS,
  normalizeBillingMode,
  validateEmpresaBillingConfig,
  resolveCanalEmision,
  resolveInitialSunatStatus,
  validateSale,
  isClientIdentified,
} from '../src/utils/saleRules.js';
import { validateDocNumber } from '../src/utils/clientValidations.js';

const clientVarios = {
  nombre: 'Clientes Varios',
  docType: '-',
  documento: '-',
};

const clientDni = {
  nombre: 'Lucía',
  apellidos: 'Mendoza',
  docType: 'DNI',
  documento: '45892314',
};

const clientCe = {
  nombre: 'Carlos',
  apellidos: 'Rivas',
  docType: 'CE',
  documento: '001584739',
};

const clientRuc = {
  nombre: 'Inversiones Pacífico SAC',
  apellidos: '',
  docType: 'RUC',
  documento: '20601548792',
};

test('CE (9 dígitos) y reglas fiscales por modo de facturación de empresa', () => {
  assert.deepEqual(EMPRESA_DOC_LENGTHS, { DNI: 8, CE: 9, RUC: 11 });
  assert.equal(validateDocNumber('CE', '001584739'), null);
  assert.match(validateDocNumber('CE', '12345678'), /9 dígitos/);
  assert.equal(isClientIdentified(clientCe), true);

  // INTERNO_PRE_FORMALIZACION permite DNI (8), CE (9) o RUC (11) sin Ruta/Token Nubefact
  assert.equal(
    validateEmpresaBillingConfig({
      tipoDocumento: 'DNI',
      ruc: '45892314',
      modo_facturacion: 'INTERNO_PRE_FORMALIZACION',
    }),
    '',
  );
  assert.equal(
    validateEmpresaBillingConfig({
      tipoDocumento: 'CE',
      ruc: '001584739',
      modo_facturacion: 'INTERNO_PRE_FORMALIZACION',
    }),
    '',
  );
  assert.equal(
    validateEmpresaBillingConfig({
      tipoDocumento: 'RUC',
      ruc: '20601548792',
      modo_facturacion: 'INTERNO_PRE_FORMALIZACION',
    }),
    '',
  );

  // HIBRIDO_MANUAL_SOL exige RUC (11 dígitos) y NO exige Ruta/Token Nubefact
  assert.match(
    validateEmpresaBillingConfig({
      tipoDocumento: 'CE',
      ruc: '001584739',
      modo_facturacion: 'HIBRIDO_MANUAL_SOL',
    }),
    /RUC/i,
  );
  assert.equal(
    validateEmpresaBillingConfig({
      tipoDocumento: 'RUC',
      ruc: '20601548792',
      modo_facturacion: 'HIBRIDO_MANUAL_SOL',
      nubefact_ruta_api: '',
      nubefact_token: '',
    }),
    '',
  );

  // NUBEFACT_DEMO y NUBEFACT_PRODUCCION exigen RUC + Ruta API + Token
  assert.match(
    validateEmpresaBillingConfig({
      tipoDocumento: 'RUC',
      ruc: '20601548792',
      modo_facturacion: 'NUBEFACT_DEMO',
      nubefact_ruta_api: '',
      nubefact_token: '',
    }),
    /Ruta API/i,
  );
  assert.equal(
    validateEmpresaBillingConfig({
      tipoDocumento: 'RUC',
      ruc: '20601548792',
      modo_facturacion: 'NUBEFACT_PRODUCCION',
      nubefact_ruta_api: 'https://api.nubefact.com/api/v1/demo',
      nubefact_token: 'tok_live_12345678',
    }),
    '',
  );
});

test('HIBRIDO_MANUAL_SOL resuelve canal_emision y estado_sunat inicial (NO_APLICA, PENDIENTE_SOL, EMITIDO_MANUAL_SOL)', () => {
  assert.equal(normalizeBillingMode('HIBRIDO_MANUAL_SOL'), 'HIBRIDO_MANUAL_SOL');

  // Ticket / NV01 siempre es interno y NO_APLICA incluso en HIBRIDO_MANUAL_SOL
  assert.equal(resolveCanalEmision('Ticket', 'HIBRIDO_MANUAL_SOL'), 'INTERNO_NV');
  assert.equal(resolveInitialSunatStatus('Ticket', 'HIBRIDO_MANUAL_SOL', 'E001-000015'), 'NO_APLICA');
  assert.equal(resolveInitialSunatStatus('NV01', 'HIBRIDO_MANUAL_SOL'), 'NO_APLICA');

  // Boleta y Factura en HIBRIDO_MANUAL_SOL usan canal PORTAL_SOL_MANUAL
  assert.equal(resolveCanalEmision('Boleta', 'HIBRIDO_MANUAL_SOL'), 'PORTAL_SOL_MANUAL');
  assert.equal(resolveCanalEmision('Factura', 'HIBRIDO_MANUAL_SOL'), 'PORTAL_SOL_MANUAL');

  // Sin comprobante externo -> PENDIENTE_SOL; con comprobante externo -> EMITIDO_MANUAL_SOL
  assert.equal(resolveInitialSunatStatus('Boleta', 'HIBRIDO_MANUAL_SOL', ''), 'PENDIENTE_SOL');
  assert.equal(resolveInitialSunatStatus('Factura', 'HIBRIDO_MANUAL_SOL', '   '), 'PENDIENTE_SOL');
  assert.equal(resolveInitialSunatStatus('Boleta', 'HIBRIDO_MANUAL_SOL', 'EB01-000012'), 'EMITIDO_MANUAL_SOL');
  assert.equal(resolveInitialSunatStatus('Factura', 'HIBRIDO_MANUAL_SOL', 'E001-000015'), 'EMITIDO_MANUAL_SOL');

  // Nubefact mantiene canal NUBEFACT_API y estado PENDIENTE
  assert.equal(resolveCanalEmision('Factura', 'NUBEFACT_DEMO'), 'NUBEFACT_API');
  assert.equal(resolveInitialSunatStatus('Factura', 'NUBEFACT_DEMO'), 'PENDIENTE');
});

test('validateSale en HIBRIDO_MANUAL_SOL habilita Ticket, Boleta, Factura y Cotizar respetando reglas SUNAT', () => {
  // Ticket, Cotizar, Boleta y Factura permitidos cuando cumplen reglas SUNAT
  assert.equal(
    validateSale({ saleType: 'Ticket', client: clientVarios, total: 120, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
  assert.equal(
    validateSale({ saleType: 'Cotizar', client: clientCe, total: 450, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
  assert.equal(
    validateSale({ saleType: 'Boleta', client: clientVarios, total: 700, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
  assert.equal(
    validateSale({ saleType: 'Factura', client: clientRuc, total: 950, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );

  // Factura exige RUC de 11 dígitos (bloquea DNI, CE y Varios)
  assert.match(
    validateSale({ saleType: 'Factura', client: clientDni, total: 200, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    /RUC válido de 11 dígitos/,
  );
  assert.match(
    validateSale({ saleType: 'Factura', client: clientCe, total: 200, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    /RUC válido de 11 dígitos/,
  );

  // Boleta > S/ 700 bloquea Varios (-) y acepta DNI, CE o RUC
  assert.match(
    validateSale({ saleType: 'Boleta', client: clientVarios, total: 700.01, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    /mayor a S\/ 700\.00/,
  );
  assert.equal(
    validateSale({ saleType: 'Boleta', client: clientDni, total: 850, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
  assert.equal(
    validateSale({ saleType: 'Boleta', client: clientCe, total: 850, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
  assert.equal(
    validateSale({ saleType: 'Boleta', client: clientRuc, total: 850, condicion_pago: 'CONTADO' }, 'HIBRIDO_MANUAL_SOL'),
    '',
  );
});
