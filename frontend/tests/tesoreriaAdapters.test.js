import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/services/apiClient.js';
import {
  adaptBalanceInicialFromApi,
  adaptCuentaCobrarPagarFromApi,
  adaptCuentaFinancieraFromApi,
  adaptLiquidezFromApi,
  adaptMovimientoTesoreriaFromApi,
  adaptProveedorFromApi,
  adaptRendicionFromApi,
  adaptTransferenciaFromApi,
  buildAbonoCuentaPayload,
  buildBalanceInicialPayload,
  buildCuentaFinancieraCreatePayload,
  buildCuentaFinancieraUpdatePayload,
  buildCxPPayload,
  buildProveedorPayload,
  buildRendicionAprobarPayload,
  buildRendicionCreatePayload,
  buildRendicionRechazarPayload,
  buildTransferenciaPayload,
  formatTesoreriaApiError,
} from '../src/services/tesoreriaService.js';

const U = (n) =>
  `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

const SUC = U(1);
const CTA_A = U(2);
const CTA_B = U(3);
const CAJA = U(4);
const MP_EFEC = U(5);
const MP_BCP = U(6);
const PROV = U(7);

const TIPOS_DOC = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', codigo: 'RUC' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', codigo: 'DNI' },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', codigo: 'CE' },
  { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', codigo: 'PASAPORTE' },
];

const apiErr = (status, details) =>
  new ApiError({
    status,
    code: 'ERR',
    message: typeof details === 'string' ? details : 'err',
    details,
  });

/* ── 1. Proveedores (RN-04: sin RUS) ── */
test('proveedores: buildProveedorPayload rechaza RUS y resuelve tipo_documento_id UUID', () => {
  assert.throws(
    () =>
      buildProveedorPayload(
        {
          tipo_documento_codigo: 'RUS',
          numero_documento: '10123456789',
          razon_social: 'Bodega Informal',
        },
        { tiposDoc: TIPOS_DOC },
      ),
    /RUS/i,
  );

  const payload = buildProveedorPayload(
    {
      sucursal_id: SUC,
      tipo_documento_codigo: 'ruc',
      numero_documento: '20600000001',
      razon_social: 'Textil Lima SAC',
      email: 'ventas@textillima.pe',
    },
    { tiposDoc: TIPOS_DOC },
  );

  assert.equal(payload.tipo_documento_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(payload.tipo_documento_codigo, 'RUC');
  assert.equal(payload.sucursal_id, SUC);

  const adapted = adaptProveedorFromApi({
    id: PROV,
    tipo_documento_id: payload.tipo_documento_id,
    tipo_documento_codigo: 'RUS',
    numero_documento: '20600000001',
    razon_social: 'Textil Lima SAC',
    activo: true,
  });
  assert.equal(adapted.tipo_documento_codigo, 'RUC');
  assert.equal(adapted.id, PROV);
});

/* ── 2. Balance Inicial (RN-01) ── */
test('balance inicial: adapta snake_case <-> FinanzasContext y valida monto >= 0', () => {
  const payload = buildBalanceInicialPayload({
    sucursal_id: SUC,
    tipo: 'CAPITAL_CAJA',
    concepto: 'Fondo fijo inicial',
    monto: '1500.556',
    moneda: 'pen',
    fecha: '2026-10-25',
  });
  assert.equal(payload.monto, 1500.56);
  assert.equal(payload.moneda, 'PEN');
  assert.equal(payload.sucursal_id, SUC);

  assert.throws(
    () => buildBalanceInicialPayload({ tipo: 'CAPITAL_CAJA', concepto: 'X', monto: -10 }),
    /mayor o igual a 0/i,
  );

  const adapted = adaptBalanceInicialFromApi({
    id: U(9),
    sucursal_id: SUC,
    tipo: 'INVENTARIO_APERTURA',
    concepto: 'Stock inicial',
    monto: '18838.00',
    moneda: 'PEN',
    fecha: '2026-10-25',
    usuario_nombre: 'Alexander Lee',
  });
  assert.equal(adapted.monto, 18838);
  assert.equal(adapted.usuario_registro, 'Alexander Lee');
  assert.equal(adapted.fecha, '2026-10-25');
});

/* ── 3. Cuentas Financieras y Liquidez ── */
test('cuentas financieras: corporativa fuerza sucursal_id null y liquidez combina saldos', () => {
  const corpPayload = buildCuentaFinancieraCreatePayload({
    nombre: 'BCP Corporativa',
    tipo_cuenta: 'BANCO',
    es_corporativa: true,
    sucursal_id: SUC,
    moneda: 'PEN',
    saldo_inicial: '25000.00',
  });
  assert.equal(corpPayload.es_corporativa, true);
  assert.equal(corpPayload.sucursal_id, null);
  assert.equal(corpPayload.saldo_inicial, 25000);

  const upd = buildCuentaFinancieraUpdatePayload(
    { nombre: 'BCP Corp Editada', activa: false },
    { tipo_cuenta: 'BANCO', permite_sobregiro: false },
  );
  assert.equal(upd.tipo_cuenta, 'BANCO');
  assert.equal(upd.activa, false);

  const c1 = adaptCuentaFinancieraFromApi({
    id: CTA_A,
    es_corporativa: true,
    sucursal_id: null,
    nombre: 'BCP Corp',
    tipo_cuenta: 'BANCO',
    moneda: 'PEN',
    saldo_inicial: '1000',
    saldo_actual: '4500.50',
    activa: true,
  });
  const c2 = adaptCuentaFinancieraFromApi({
    id: CTA_B,
    es_corporativa: false,
    sucursal_id: SUC,
    nombre: 'Yape Sede',
    tipo_cuenta: 'BILLETERA_DIGITAL',
    moneda: 'PEN',
    saldo_inicial: '0',
    saldo_actual: '800.00',
    activa: true,
  });

  const liq = adaptLiquidezFromApi(
    {
      sucursal_id: null,
      incluir_corporativas: true,
      pen: {
        moneda: 'PEN',
        saldo_cuentas_financieras: '5300.50',
        efectivo_cajas_abiertas: '200.00',
        saldo_real: '5500.50',
        cxc_pendiente: '1000.00',
        cxp_pendiente: '500.00',
        liquidez_proyectada: '6000.50',
      },
      usd: {
        moneda: 'USD',
        saldo_cuentas_financieras: '0.00',
        efectivo_cajas_abiertas: '0.00',
        saldo_real: '0.00',
        cxc_pendiente: '0.00',
        cxp_pendiente: '0.00',
        liquidez_proyectada: '0.00',
      },
    },
    [c1, c2],
  );

  assert.equal(liq.total, 5500.5);
  assert.equal(liq.efectivo, 200);
  assert.equal(liq.bancos, 4500.5);
  assert.equal(liq.billeteras, 800);
  assert.equal(liq.proyectada, 6000.5);
});

/* ── 4. Transferencias y Movimientos de Tesorería ── */
test('transferencias: bloquea misma cuenta y adapta movimiento salida/entrada', () => {
  assert.throws(
    () =>
      buildTransferenciaPayload({
        cuenta_origen_id: CTA_A,
        cuenta_destino_id: CTA_A,
        monto: 100,
        concepto: 'Misma cuenta',
      }),
    /distintas/i,
  );

  const payload = buildTransferenciaPayload({
    cuenta_origen_id: CTA_A,
    cuenta_destino_id: CTA_B,
    monto: 500,
    concepto: '',
    referencia: 'OP-991',
  });
  assert.equal(payload.concepto, 'Transferencia interna');
  assert.equal(payload.referencia_documento, 'OP-991');

  const refId = U(8);
  const adapted = adaptTransferenciaFromApi({
    moneda: 'PEN',
    monto: '500.00',
    concepto: 'Depósito banco',
    cuenta_origen_id: CTA_A,
    cuenta_origen_saldo_actual: '4000.50',
    cuenta_destino_id: CTA_B,
    cuenta_destino_saldo_actual: '1300.00',
    movimiento_salida: {
      id: U(9),
      cuenta_id: CTA_A,
      transferencia_ref_id: refId,
      tipo: 'TRANSFERENCIA_SALIDA',
      origen_modulo: 'TRANSFERENCIA',
      moneda: 'PEN',
      monto: '500.00',
      saldo_anterior: '4500.50',
      saldo_posterior: '4000.50',
      concepto: 'Depósito banco',
      estado_conciliacion: 'POR_CONCILIAR',
      fecha: '2026-10-28T10:00:00Z',
    },
    movimiento_entrada: {
      id: U(0),
      cuenta_id: CTA_B,
      transferencia_ref_id: refId,
      tipo: 'TRANSFERENCIA_ENTRADA',
      origen_modulo: 'TRANSFERENCIA',
      moneda: 'PEN',
      monto: '500.00',
      saldo_anterior: '800.00',
      saldo_posterior: '1300.00',
      concepto: 'Depósito banco',
      estado_conciliacion: 'POR_CONCILIAR',
      fecha: '2026-10-28T10:00:00Z',
    },
  });

  assert.equal(adapted.transferencia_ref_id, refId);
  assert.equal(adapted.salida.saldo_posterior, 4000.5);
  assert.equal(adapted.entrada.saldo_posterior, 1300);
  const mov = adaptMovimientoTesoreriaFromApi(adapted.salida);
  assert.equal(mov.tipo, 'TRANSFERENCIA_SALIDA');
});

/* ── 5. CxC / CxP y Abonos (Efectivo vs Banco) ── */
test('abono CxC/CxP: separa correctamente efectivo (CAJA_ACTIVA) vs banco (CUENTA_FINANCIERA)', () => {
  const cxpPayload = buildCxPPayload({
    sucursal_id: SUC,
    proveedor_id: PROV,
    cliente_proveedor_nombre: 'Textil Lima SAC',
    documento_identidad: '20600000001',
    comprobante_referencia: 'F001-00089',
    concepto: 'Compra de insumos',
    tiene_credito_fiscal_igv: true,
    monto_total: 1180,
    fecha_emision: '2026-10-20',
    fecha_vencimiento: '2026-11-20',
  });
  assert.equal(cxpPayload.tipo, 'POR_PAGAR');
  assert.equal(cxpPayload.proveedor_id, PROV);

  const abonoEfectivo = buildAbonoCuentaPayload(
    {
      metodo_pago_id: MP_EFEC,
      monto: 150,
      destino_fondos: 'CAJA_ACTIVA',
      caja_sesion_id: CAJA,
      referencia: 'REC-01',
    },
    { terminalId: 'TERM-ABC12' },
  );
  assert.equal(abonoEfectivo.caja_sesion_id, CAJA);
  assert.equal(abonoEfectivo.cuenta_financiera_id, null);
  assert.equal(abonoEfectivo.terminal_id, 'TERM-ABC12');

  const abonoBanco = buildAbonoCuentaPayload(
    {
      metodo_pago_id: MP_BCP,
      monto: 300,
      destino_fondos: 'CUENTA_FINANCIERA',
      cuenta_financiera_id: CTA_A,
      referencia: 'OP-7741',
    },
    { terminalId: 'TERM-ABC12' },
  );
  assert.equal(abonoBanco.cuenta_financiera_id, CTA_A);
  assert.equal(abonoBanco.caja_sesion_id, null);
  assert.equal(abonoBanco.terminal_id, null);

  const adaptedCuenta = adaptCuentaCobrarPagarFromApi({
    id: U(8),
    sucursal_id: SUC,
    tipo: 'POR_COBRAR',
    tercero_nombre: 'Juan Perez',
    tercero_documento: '10000001',
    comprobante_referencia: 'B001-000120',
    concepto: 'Venta crédito',
    tiene_credito_fiscal_igv: false,
    moneda: 'PEN',
    monto_total: '450.00',
    subtotal_sin_igv: '450.00',
    igv_monto: '0.00',
    monto_pagado: '150.00',
    saldo_pendiente: '300.00',
    estado: 'PARCIAL',
    fecha_emision: '2026-10-20',
    fecha_vencimiento: '2026-11-04',
  });
  assert.equal(adaptedCuenta.cliente_proveedor_nombre, 'Juan Perez');
  assert.equal(adaptedCuenta.tipo_documento, 'DNI');
  assert.equal(adaptedCuenta.saldo_pendiente, 300);
});

/* ── 6. Rendiciones con IGV y sin IGV + Aprobación / Rechazo ── */
test('rendiciones: calcula RN-02 con/sin IGV y exige fuente única al aprobar', () => {
  const conIgv = buildRendicionCreatePayload({
    sucursal_id: SUC,
    categoria: 'ALQUILER',
    concepto: 'Alquiler local',
    monto: 1180,
    tiene_credito_fiscal_igv: true,
    comprobante_referencia: 'F001-123',
  });
  assert.equal(conIgv.subtotal_sin_igv, 1000);
  assert.equal(conIgv.monto_igv, 180);

  const sinIgv = buildRendicionCreatePayload({
    sucursal_id: SUC,
    categoria: 'INSUMOS_TIENDA',
    concepto: 'Bolsas biodegradables',
    monto: 180,
    tiene_credito_fiscal_igv: false,
  });
  assert.equal(sinIgv.subtotal_sin_igv, 180);
  assert.equal(sinIgv.monto_igv, 0);

  const aprobarCaja = buildRendicionAprobarPayload(
    { destino_fondos: 'CAJA_ACTIVA', caja_sesion_id: CAJA, metodo_pago_id: MP_EFEC },
    { terminalId: 'TERM-XYZ99' },
  );
  assert.equal(aprobarCaja.caja_sesion_id, CAJA);
  assert.equal(aprobarCaja.cuenta_financiera_id, null);
  assert.equal(aprobarCaja.terminal_id, 'TERM-XYZ99');

  const aprobarBanco = buildRendicionAprobarPayload({
    destino_fondos: 'CUENTA_FINANCIERA',
    cuenta_financiera_id: CTA_A,
    metodo_pago_id: MP_BCP,
  });
  assert.equal(aprobarBanco.cuenta_financiera_id, CTA_A);
  assert.equal(aprobarBanco.caja_sesion_id, null);

  assert.throws(() => buildRendicionRechazarPayload('mal'), /5 caracteres/i);
  assert.deepEqual(buildRendicionRechazarPayload('Sin RUC válido'), {
    motivo_rechazo: 'Sin RUC válido',
  });

  const adapted = adaptRendicionFromApi({
    id: U(7),
    sucursal_id: SUC,
    categoria_gasto: 'ALQUILER',
    concepto: 'Alquiler local',
    moneda: 'PEN',
    tiene_credito_fiscal_igv: true,
    subtotal_sin_igv: '1000.00',
    monto_igv: '180.00',
    monto: '1180.00',
    estado: 'PENDIENTE_APROBACION',
    usuario_responsable_id: U(6),
    usuario_responsable_nombre: 'Juan Perez',
    fecha_operacion: '2026-10-28T15:00:00Z',
  });
  assert.equal(adapted.categoria, 'ALQUILER');
  assert.equal(adapted.usuario_responsable, 'Juan Perez');
  assert.equal(adapted.fecha_solicitud, '2026-10-28');
});

/* ── 7. Traductor de Errores HTTP (403, 409, 422) ── */
test('formatTesoreriaApiError traduce errores 403, 409 y 422', () => {
  assert.match(
    formatTesoreriaApiError(apiErr(403, 'Solo MASTER puede crear cuentas corporativas.')),
    /MASTER|corporativas/i,
  );
  assert.match(
    formatTesoreriaApiError(apiErr(409, 'Saldo insuficiente en la cuenta (sobregiro no permitido).')),
    /Saldo insuficiente/i,
  );
  assert.match(
    formatTesoreriaApiError(apiErr(409, 'La rendición ya fue resuelta.')),
    /resuelta/i,
  );
  assert.match(
    formatTesoreriaApiError(
      apiErr(422, [{ loc: ['body', 'fecha_vencimiento'], msg: 'Value error, debe ser >= fecha_emision' }]),
    ),
    /fecha_vencimiento: debe ser >= fecha_emision/i,
  );
  assert.match(
    formatTesoreriaApiError(apiErr(422, 'El tipo de documento RUS está prohibido.')),
    /RUS/i,
  );
});
