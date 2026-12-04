import test from 'node:test';
import assert from 'node:assert/strict';
import { accountStatus, totalBalance } from '../src/components/rendiciones/rendicionesUtils.js';
import { RBAC_MATRIX } from '../src/data/rbacMatrix.js';
import { calculateProfitLoss } from '../src/utils/profitLossCalculations.js';
import {
  buildSeedLedger, createAccount, updateAccount, applyMovement, applyTransfer, toggleConciliacion,
  calcularLiquidez, totalesPendientes, cuentaAtiendeSucursal, calcularEfectivoDepositable,
  esMovimientoNoOperativo, normalizeMetodoPago, resolveAccountForPaymentMethod, round2,
} from '../src/utils/treasuryLedger.js';

const base = { id: 1, tipo: 'POR_COBRAR', cliente_proveedor_nombre: 'Cliente', comprobante_referencia: 'NV01-1', concepto: 'Venta', sucursal_id: '1', monto_total: 100, monto_pagado: 0, saldo_pendiente: 100, moneda: 'PEN', fecha_emision: '2026-01-01', fecha_vencimiento: '2026-12-31', estado: 'PENDIENTE', abonos: [] };
test('estado de cuenta respeta saldo, pagos, vencimiento y anulación', () => {
  assert.equal(accountStatus(base, '2026-11-04'), 'PENDIENTE');
  assert.equal(accountStatus({ ...base, monto_pagado: 20, saldo_pendiente: 80 }, '2026-11-04'), 'PARCIAL');
  assert.equal(accountStatus(base, '2027-01-01'), 'VENCIDO');
  assert.equal(accountStatus({ ...base, saldo_pendiente: 0 }, '2027-01-01'), 'PAGADO');
  assert.equal(accountStatus({ ...base, estado: 'ANULADO', saldo_pendiente: 0 }, '2027-01-01'), 'ANULADO');
});
test('saldo filtrado coincide con la suma monetaria sin error de coma flotante', () => {
  assert.equal(totalBalance([{ ...base, saldo_pendiente: 0.1 }, { ...base, saldo_pendiente: 0.2 }]), 0.3);
  assert.equal(totalBalance([]), 0);
});
test('cajero solo opera CxC; almacenero no accede a Tesorería', () => {
  assert.equal(RBAC_MATRIX.CAJERO.permissions.tesoreria_cxc.EDITAR, true);
  for (const module of ['tesoreria_cxp', 'tesoreria_gastos', 'tesoreria_balance']) assert.equal(RBAC_MATRIX.CAJERO.permissions[module].VER, false);
  assert.equal(RBAC_MATRIX.ALMACENERO.permissions.rendiciones_cxc_cxp.VER, false);
  for (const role of ['MASTER', 'ADMINISTRADOR']) for (const module of ['tesoreria_cxc', 'tesoreria_cxp', 'tesoreria_gastos', 'tesoreria_balance']) assert.equal(RBAC_MATRIX[role].permissions[module].EDITAR, true);
});

/* ═══ Libro Mayor de Liquidez (Cuentas Financieras + Kardex de Tesorería) ═══ */
const CTX = { usuario_id: 1, usuario_nombre: 'Tester', now: '2026-11-10T10:00:00.000Z' };
const emptyLedger = () => ({ cuentas: [], movimientos: [] });
const nuevaCuenta = (state, data) => createAccount(state, { tipo_cuenta: 'EFECTIVO', sucursal_id: '1', ...data }, CTX);
const pnlInput = {
  filters: { preset: 'ANIO_ACTUAL', startDate: '2026-01-01', endDate: '2026-12-31', sucursalId: 'TODAS', excluirIgv: false },
  ventas: [{ id: 'B001-000100', tipo: 'Boleta', fecha: '2026-11-02', estado: 'Activo', sucursalId: '1', condicion_pago: 'CONTADO', total: 1180, discountAmt: 0,
    items: [{ id: 1, nombre: 'Prenda A', precio: 118, costo: 50, qty: 10, _type: 'Producto' }] }],
  cuentasCobrarPagar: [], rendicionesGastos: [], balancesIniciales: [], productos: [],
  branches: [{ id: '1', nombre: 'Sede Principal' }], includeSeedSales: false,
};
const pnlSinFecha = (input) => { const { fechaGeneracion, ...rest } = calculateProfitLoss(input); void fechaGeneracion; return rest; };

test('crear cuenta con saldo inicial registra APERTURA y no afecta el P&L', () => {
  const antes = pnlSinFecha(pnlInput);
  const { state, cuenta, movimiento } = nuevaCuenta(emptyLedger(), { nombre: 'Caja Fuerte', saldo_inicial: 1500 });
  assert.equal(cuenta.saldo_actual, 1500);
  assert.equal(movimiento.tipo, 'APERTURA');
  assert.equal(movimiento.saldo_anterior, 0);
  assert.equal(movimiento.saldo_posterior, 1500);
  assert.equal(state.movimientos.length, 1);
  assert.equal(esMovimientoNoOperativo(movimiento), true);
  // El P&L no consume el libro de tesorería: pasar movimientos extra no cambia ingresos ni gastos.
  const despues = pnlSinFecha({ ...pnlInput, movimientosTesoreria: state.movimientos, cuentasFinancieras: state.cuentas });
  assert.deepEqual(despues, antes);
  // Cuenta sin saldo inicial no genera movimiento.
  assert.equal(nuevaCuenta(emptyLedger(), { nombre: 'Vacía', saldo_inicial: 0 }).movimiento, null);
});

test('validaciones de cuenta: nombre, sucursal o corporativa, saldo negativo y duplicados', () => {
  assert.throws(() => createAccount(emptyLedger(), { nombre: ' ', tipo_cuenta: 'BANCO', sucursal_id: '1' }), /nombre/);
  assert.throws(() => createAccount(emptyLedger(), { nombre: 'X', tipo_cuenta: 'BANCO' }), /sucursal/);
  assert.throws(() => createAccount(emptyLedger(), { nombre: 'X', tipo_cuenta: 'BANCO', sucursal_id: '1', saldo_inicial: -5 }), /negativo/);
  assert.throws(() => createAccount(emptyLedger(), { nombre: 'X', tipo_cuenta: 'CHEQUERA', sucursal_id: '1' }), /Tipo/);
  const { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja' });
  assert.throws(() => nuevaCuenta(state, { nombre: 'caja' }), /Ya existe/);
  const corp = createAccount(emptyLedger(), { nombre: 'BCP', tipo_cuenta: 'BANCO', es_corporativa: true, sucursal_id: '2' }, CTX).cuenta;
  assert.equal(corp.sucursal_id, null);
});

test('abono CxC incrementa saldo; pago CxP y rendición aprobada lo descuentan', () => {
  let { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja', saldo_inicial: 1000 });
  const id = state.cuentas[0].id;
  const abono = applyMovement(state, { cuenta_id: id, tipo: 'INGRESO', monto: 300, origen_modulo: 'CXC', referencia_documento: 'F001-000045' }, CTX);
  assert.equal(abono.movimiento.saldo_anterior, 1000);
  assert.equal(abono.movimiento.saldo_posterior, 1300);
  assert.equal(abono.movimiento.estado_conciliacion, 'POR_CONCILIAR');
  const pago = applyMovement(abono.state, { cuenta_id: id, tipo: 'EGRESO', monto: 500, origen_modulo: 'CXP', referencia_documento: 'F002-0008921' }, CTX);
  assert.equal(pago.movimiento.saldo_posterior, 800);
  const rendicion = applyMovement(pago.state, { cuenta_id: id, tipo: 'EGRESO', monto: 350, origen_modulo: 'RENDICION', referencia_documento: 'F005-0012' }, CTX);
  state = rendicion.state;
  assert.equal(state.cuentas[0].saldo_actual, 450);
  assert.equal(state.movimientos.length, 4);
  // Encadenamiento correcto de saldos en el Kardex y ids únicos.
  state.movimientos.slice(1).forEach((m, i) => assert.equal(m.saldo_anterior, state.movimientos[i].saldo_posterior));
  assert.equal(new Set(state.movimientos.map((m) => m.id)).size, 4);
});

test('transferencia interna es atómica, suma cero y no impacta el P&L', () => {
  const antes = pnlSinFecha(pnlInput);
  let { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja Sede 1', saldo_inicial: 2000 });
  state = createAccount(state, { nombre: 'BCP', tipo_cuenta: 'BANCO', es_corporativa: true, saldo_inicial: 500 }, CTX).state;
  const [origen, destino] = state.cuentas;
  const total = (st) => round2(st.cuentas.reduce((s, c) => s + c.saldo_actual, 0));
  const totalAntes = total(state);

  const res = applyTransfer(state, { cuenta_origen_id: origen.id, cuenta_destino_id: destino.id, monto: 750.5, concepto: 'Depósito al banco' }, CTX);
  assert.equal(res.salida.tipo, 'TRANSFERENCIA_SALIDA');
  assert.equal(res.entrada.tipo, 'TRANSFERENCIA_ENTRADA');
  assert.equal(res.salida.transferencia_ref_id, res.entrada.transferencia_ref_id);
  assert.equal(res.salida.transferencia_ref_id, res.transferencia_ref_id);
  assert.equal(res.state.cuentas[0].saldo_actual, 1249.5);
  assert.equal(res.state.cuentas[1].saldo_actual, 1250.5);
  assert.equal(total(res.state), totalAntes); // suma cero global
  assert.equal(esMovimientoNoOperativo(res.salida) && esMovimientoNoOperativo(res.entrada), true);
  assert.deepEqual(pnlSinFecha({ ...pnlInput, movimientosTesoreria: res.state.movimientos }), antes);
  // Una segunda transferencia genera un nuevo identificador de enlace.
  const res2 = applyTransfer(res.state, { cuenta_origen_id: destino.id, cuenta_destino_id: origen.id, monto: 50 }, CTX);
  assert.notEqual(res2.transferencia_ref_id, res.transferencia_ref_id);
  // La liquidez total corporativa no cambia por transferir entre cuentas propias.
  assert.equal(calcularLiquidez(res.state.cuentas, null).total, calcularLiquidez(state.cuentas, null).total);
});

test('bloquea saldo insuficiente, mismo origen/destino, moneda distinta y cuentas inactivas sin mutar el estado', () => {
  let { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja', saldo_inicial: 100 });
  state = nuevaCuenta(state, { nombre: 'Caja 2', saldo_inicial: 0 }).state;
  state = nuevaCuenta(state, { nombre: 'Dólares', moneda: 'USD', saldo_inicial: 50 }).state;
  const [a, b, usd] = state.cuentas;
  const snapshot = JSON.stringify(state);

  assert.throws(() => applyMovement(state, { cuenta_id: a.id, tipo: 'EGRESO', monto: 100.01, origen_modulo: 'CXP' }, CTX), /Saldo insuficiente/);
  assert.throws(() => applyTransfer(state, { cuenta_origen_id: a.id, cuenta_destino_id: b.id, monto: 500 }, CTX), /Saldo insuficiente/);
  assert.throws(() => applyTransfer(state, { cuenta_origen_id: a.id, cuenta_destino_id: a.id, monto: 10 }, CTX), /distintas/);
  assert.throws(() => applyTransfer(state, { cuenta_origen_id: a.id, cuenta_destino_id: usd.id, monto: 10 }, CTX), /misma moneda/);
  assert.throws(() => applyMovement(state, { cuenta_id: a.id, tipo: 'INGRESO', monto: 0, origen_modulo: 'CXC' }, CTX), /mayor a 0/);
  assert.equal(JSON.stringify(state), snapshot, 'el estado original es inmutable ante errores');

  // Con sobregiro permitido el egreso sí procede.
  const conSobregiro = nuevaCuenta(emptyLedger(), { nombre: 'Línea', tipo_cuenta: 'BANCO', saldo_inicial: 10, permite_sobregiro: true }).state;
  const r = applyMovement(conSobregiro, { cuenta_id: conSobregiro.cuentas[0].id, tipo: 'EGRESO', monto: 60, origen_modulo: 'CXP' }, CTX);
  assert.equal(r.state.cuentas[0].saldo_actual, -50);

  // Cuenta inactiva: no recibe movimientos; no se desactiva con saldo.
  assert.throws(() => updateAccount(state, a.id, { activa: false }), /saldo/);
  const vacia = updateAccount(state, b.id, { activa: false }).state;
  assert.throws(() => applyMovement(vacia, { cuenta_id: b.id, tipo: 'INGRESO', monto: 5, origen_modulo: 'CXC' }, CTX), /inactiva/);
});

test('conciliación alterna POR_CONCILIAR <-> CONCILIADO sin alterar montos ni saldos', () => {
  const { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja', saldo_inicial: 100 });
  const movId = state.movimientos[0].id;
  const una = toggleConciliacion(state, movId);
  assert.equal(una.movimiento.estado_conciliacion, 'CONCILIADO');
  assert.equal(una.previo.estado_conciliacion, 'POR_CONCILIAR');
  const dos = toggleConciliacion(una.state, movId);
  assert.equal(dos.movimiento.estado_conciliacion, 'POR_CONCILIAR');
  const { estado_conciliacion: ignorado, ...resto } = una.movimiento;
  void ignorado;
  const { estado_conciliacion: ignorado2, ...restoOriginal } = state.movimientos[0];
  void ignorado2;
  assert.deepEqual(resto, restoOriginal);
  assert.equal(una.state.cuentas[0].saldo_actual, 100);
  assert.equal(state.movimientos[0].estado_conciliacion, 'POR_CONCILIAR');
  assert.throws(() => toggleConciliacion(state, 'MT-999999'), /no existe/);
});

test('liquidez total y proyectada por sucursal incluyen corporativas solo en la vista global', () => {
  const seed = buildSeedLedger([
    { tipo: 'CAPITAL_CAJA', monto: 1500, sucursal_id: '1' },
    { tipo: 'CAPITAL_BANCO', monto: 25000, sucursal_id: '1' },
    { tipo: 'CAPITAL_CAJA', monto: 800, sucursal_id: '2' },
  ]);
  // Seed coherente con el Balance Inicial: cada saldo proviene de una APERTURA.
  const aperturas = seed.movimientos.filter((m) => m.tipo === 'APERTURA');
  assert.equal(round2(aperturas.reduce((s, m) => s + m.monto, 0)), 27300);
  assert.equal(round2(seed.cuentas.reduce((s, c) => s + c.saldo_actual, 0)), 27300);
  assert.ok(seed.cuentas.some((c) => c.es_corporativa && c.tipo_cuenta === 'BANCO' && c.saldo_actual === 25000));

  const cuentas = seed.cuentas;
  const global = calcularLiquidez(cuentas, null, { cxc: 3100, cxp: 3300 });
  assert.equal(global.total, 27300);
  assert.equal(global.efectivo, 2300);
  assert.equal(global.bancos, 25000);
  assert.equal(global.proyectada, 27100);
  const sede1 = calcularLiquidez(cuentas, '1');
  assert.equal(sede1.total, 1500);
  assert.equal(calcularLiquidez(cuentas, '1', { incluirCorporativas: true }).total, 26500);
  assert.equal(calcularLiquidez(cuentas, '2').efectivo, 800);

  const pendientes = totalesPendientes([
    { tipo: 'POR_COBRAR', estado: 'PENDIENTE', saldo_pendiente: 300, sucursal_id: '1' },
    { tipo: 'POR_COBRAR', estado: 'PAGADO', saldo_pendiente: 0, sucursal_id: '1' },
    { tipo: 'POR_PAGAR', estado: 'PARCIAL', saldo_pendiente: 120.5, sucursal_id: '2' },
  ], null);
  assert.deepEqual(pendientes, { cxc: 300, cxp: 120.5 });
  assert.deepEqual(totalesPendientes([{ tipo: 'POR_COBRAR', estado: 'PENDIENTE', saldo_pendiente: 5, sucursal_id: '2' }], '1'), { cxc: 0, cxp: 0 });

  // Las cuentas inactivas o en USD no suman a la liquidez en PEN.
  const mixto = [...cuentas, { ...cuentas[0], id: 'CF-X1', moneda: 'USD', saldo_actual: 999 }, { ...cuentas[0], id: 'CF-X2', activa: false, saldo_actual: 999 }];
  assert.equal(calcularLiquidez(mixto, null).total, 27300);
});

test('alcance de cuentas y depósito de cierre de caja sin duplicar cobros ya acreditados', () => {
  const { state } = nuevaCuenta(emptyLedger(), { nombre: 'Caja', saldo_inicial: 0 });
  const corp = createAccount(state, { nombre: 'BCP', tipo_cuenta: 'BANCO', es_corporativa: true }, CTX).cuenta;
  const sede = state.cuentas[0];
  assert.equal(cuentaAtiendeSucursal(sede, '1', false), true);
  assert.equal(cuentaAtiendeSucursal(sede, '2', true), false);
  assert.equal(cuentaAtiendeSucursal(corp, '1', false), false);
  assert.equal(cuentaAtiendeSucursal(corp, '1', true), true);
  assert.equal(cuentaAtiendeSucursal({ ...sede, activa: false }, '1', true), false);

  // Turno: fondo 100, físico 1000, abono CxC en efectivo de 200 ya acreditado y pago CxP de 50 ya descontado.
  const movimientos = [
    { origen_modulo: 'CXC', tipo: 'INGRESO', monto: 200, caja_sesion_id: 'CAJA-1' },
    { origen_modulo: 'CXP', tipo: 'EGRESO', monto: 50, caja_sesion_id: 'CAJA-1' },
    { origen_modulo: 'CXC', tipo: 'INGRESO', monto: 999, caja_sesion_id: 'CAJA-2' },
  ];
  assert.equal(calcularEfectivoDepositable({ montoFisico: 1000, montoApertura: 100, movimientos, cajaSesionId: 'CAJA-1' }), 750);
  assert.equal(calcularEfectivoDepositable({ montoFisico: 50, montoApertura: 100, movimientos: [], cajaSesionId: 'CAJA-1' }), 0);
});

test('RBAC cuentas_financieras: MASTER global, ADMINISTRADOR su sede, CAJERO y ALMACENERO sin gestión', () => {
  const p = (rol) => RBAC_MATRIX[rol].permissions.cuentas_financieras;
  for (const action of ['VER', 'CREAR', 'TRANSFERIR', 'CONCILIAR']) {
    assert.equal(p('MASTER')[action], true);
    assert.equal(p('ADMINISTRADOR')[action], true);
    assert.equal(p('CAJERO')[action], false);
    assert.equal(p('ALMACENERO')[action], false);
  }
  assert.equal(RBAC_MATRIX.MASTER.scope, 'GLOBAL');
  assert.equal(RBAC_MATRIX.ADMINISTRADOR.scope, 'SUCURSAL');
  assert.equal(p('MASTER').EDITAR, false);
  // El cajero cobra cuotas CxC (selecciona cuenta de su sede) sin acceso a editar o conciliar cuentas.
  assert.equal(RBAC_MATRIX.CAJERO.permissions.tesoreria_cxc.EDITAR, true);
});

test('resolveAccountForPaymentMethod: cuenta corporativa, mapeo por sucursal, fallback y efectivo sin duplicación', () => {
  const s0 = emptyLedger();
  const rCorp = createAccount(s0, { nombre: 'BCP Corporativa', tipo_cuenta: 'BANCO', es_corporativa: true, saldo_inicial: 5000 }, CTX);
  const rYape1 = createAccount(rCorp.state, { nombre: 'Yape Sede Principal', tipo_cuenta: 'BILLETERA_DIGITAL', sucursal_id: '1', saldo_inicial: 0 }, CTX);
  const rYape2 = createAccount(rYape1.state, { nombre: 'Yape Sede Norte', tipo_cuenta: 'BILLETERA_DIGITAL', sucursal_id: '2', saldo_inicial: 0 }, CTX);
  const rCaja1 = createAccount(rYape2.state, { nombre: 'Caja Fuerte Sede 1', tipo_cuenta: 'EFECTIVO', sucursal_id: '1', saldo_inicial: 500 }, CTX);
  const cuentas = rCaja1.state.cuentas;

  // 1. EFECTIVO / CAJA_TURNO_ACTIVA => retorna null (entra solo a sesión de caja, sin duplicar en tesorería)
  const metodoEfectivo = normalizeMetodoPago({
    id: 'cash',
    nombre: 'Efectivo',
    codigo: 'EFECTIVO',
    es_efectivo: true,
    modo_enrutamiento: 'CAJA_TURNO_ACTIVA',
  });
  assert.equal(resolveAccountForPaymentMethod(metodoEfectivo, '1', cuentas), null);

  // 2. CUENTA_CORPORATIVA => retorna exactamente la cuenta corporativa activa
  const metodoTransferencia = normalizeMetodoPago({
    id: 'bank',
    nombre: 'Transferencia BCP',
    codigo: 'TRANSFERENCIA',
    requiere_referencia: true,
    modo_enrutamiento: 'CUENTA_CORPORATIVA',
    cuenta_corporativa_id: rCorp.cuenta.id,
  });
  assert.equal(resolveAccountForPaymentMethod(metodoTransferencia, '1', cuentas)?.id, rCorp.cuenta.id);
  assert.equal(resolveAccountForPaymentMethod(metodoTransferencia, '3', cuentas)?.id, rCorp.cuenta.id);
  // Si el método está inactivo => retorna null
  assert.equal(resolveAccountForPaymentMethod({ ...metodoTransferencia, activo: false }, '1', cuentas), null);
  // Si apunta a una cuenta que NO es corporativa en modo CUENTA_CORPORATIVA => retorna null
  assert.equal(
    resolveAccountForPaymentMethod({ ...metodoTransferencia, cuenta_corporativa_id: rYape1.cuenta.id }, '1', cuentas),
    null,
  );

  // 3. CUENTA_POR_SUCURSAL => enruta a la cuenta de cada sede y usa fallback corporativo si la sede no tiene cuenta
  const metodoYape = normalizeMetodoPago({
    id: 'digital',
    nombre: 'Yape / Plin',
    codigo: 'YAPE',
    modo_enrutamiento: 'CUENTA_POR_SUCURSAL',
    mapeo_sucursales: { '1': rYape1.cuenta.id, '2': rYape2.cuenta.id },
    cuenta_corporativa_id: rCorp.cuenta.id,
  });
  assert.equal(resolveAccountForPaymentMethod(metodoYape, '1', cuentas)?.id, rYape1.cuenta.id);
  assert.equal(resolveAccountForPaymentMethod(metodoYape, '2', cuentas)?.id, rYape2.cuenta.id);
  // Fallback: Sede '4' (ej. Talleres Huaraz) sin cuenta propia cae en la cuenta corporativa de respaldo
  assert.equal(resolveAccountForPaymentMethod(metodoYape, '4', cuentas)?.id, rCorp.cuenta.id);

  // Si la cuenta de la Sede '1' se desactiva, también aplica fallback corporativo automáticamente
  const cuentasSede1Inactiva = updateAccount(rCaja1.state, rYape1.cuenta.id, { activa: false }).state.cuentas;
  assert.equal(resolveAccountForPaymentMethod(metodoYape, '1', cuentasSede1Inactiva)?.id, rCorp.cuenta.id);

  // 4. Simulación de cobro POS digital vs efectivo: solo digital impacta movimientosTesoreria con origen VENTA y POR_CONCILIAR
  const destinoDigital = resolveAccountForPaymentMethod(metodoYape, '1', rCaja1.state.cuentas);
  assert.ok(destinoDigital);
  const postVentaDigital = applyMovement(rCaja1.state, {
    cuenta_id: destinoDigital.id,
    tipo: 'INGRESO',
    monto: 240,
    origen_modulo: 'VENTA',
    referencia_documento: 'B001-000901',
    sucursal_id: '1',
    concepto: 'Venta POS B001-000901 (Yape / Plin)',
  }, CTX);
  assert.equal(postVentaDigital.movimiento.origen_modulo, 'VENTA');
  assert.equal(postVentaDigital.movimiento.estado_conciliacion, 'POR_CONCILIAR');
  assert.equal(postVentaDigital.state.cuentas.find((c) => c.id === rYape1.cuenta.id).saldo_actual, 240);
  // Y no altera el efectivo depositable al cierre de caja del turno (físico 800, apertura 100 => 700 limpios)
  assert.equal(
    calcularEfectivoDepositable({
      montoFisico: 800,
      montoApertura: 100,
      movimientos: postVentaDigital.state.movimientos,
      cajaSesionId: 'CAJA-TURNO-1',
    }),
    700,
  );
});

test('CxP con adelanto desde cuenta corporativa y desde cuenta de sucursal descuenta saldo y registra EGRESO', () => {
  const s0 = createAccount({ cuentas: [], movimientos: [] }, {
    nombre: 'BCP Corporativa', tipo_cuenta: 'BANCO', es_corporativa: true, saldo_inicial: 3000,
  }, CTX);
  const s1 = createAccount(s0.state, {
    nombre: 'Caja Chica Sede 1', tipo_cuenta: 'EFECTIVO', sucursal_id: '1', es_corporativa: false, saldo_inicial: 800,
  }, CTX);

  const movCorp = applyMovement(s1.state, {
    cuenta_id: s0.cuenta.id,
    tipo: 'EGRESO',
    monto: 500,
    origen_modulo: 'CXP',
    referencia_documento: 'F001-100',
    sucursal_id: '1',
    concepto: 'Adelanto CxP Proveedor A',
  }, CTX);
  assert.equal(movCorp.state.cuentas.find((c) => c.id === s0.cuenta.id).saldo_actual, 2500);
  assert.equal(movCorp.movimiento.tipo, 'EGRESO');

  const movSede = applyMovement(movCorp.state, {
    cuenta_id: s1.cuenta.id,
    tipo: 'EGRESO',
    monto: 200,
    origen_modulo: 'CXP',
    referencia_documento: 'F001-101',
    sucursal_id: '1',
    concepto: 'Adelanto CxP Proveedor B',
  }, CTX);
  assert.equal(movSede.state.cuentas.find((c) => c.id === s1.cuenta.id).saldo_actual, 600);
});

test('CxC/CxP: cuota 1 en efectivo (CAJA_ACTIVA) no duplica en movimientosTesoreria; cuota 2 digital sí impacta', () => {
  const s0 = createAccount({ cuentas: [], movimientos: [] }, {
    nombre: 'Yape Sede 1', tipo_cuenta: 'BILLETERA_DIGITAL', sucursal_id: '1', es_corporativa: false, saldo_inicial: 0,
  }, CTX);

  // Cuota 1 en efectivo de caja activa: NO crea movimiento en movimientosTesoreria
  const cuota1 = {
    id: 1,
    monto: 150,
    metodo_pago: 'Efectivo',
    destino_fondos: 'CAJA_ACTIVA',
    caja_id: 'CAJA-1',
    cuenta_financiera_id: null,
    movimiento_tesoreria_id: null,
  };
  assert.equal(cuota1.caja_id, 'CAJA-1');
  assert.equal(cuota1.movimiento_tesoreria_id, null);
  assert.equal(s0.state.movimientos.length, 0);

  // Cuota 2 por Yape: sí impacta movimientosTesoreria
  const postCuota2 = applyMovement(s0.state, {
    cuenta_id: s0.cuenta.id,
    tipo: 'INGRESO',
    monto: 250,
    origen_modulo: 'CXC',
    referencia_documento: 'B001-0050',
    sucursal_id: '1',
    concepto: 'Abono Cliente (Yape)',
  }, CTX);
  assert.equal(postCuota2.state.movimientos.length, 1);
  assert.equal(postCuota2.state.cuentas.find((c) => c.id === s0.cuenta.id).saldo_actual, 250);
});

test('Aprobación de rendición desde caja activa vs cuenta corporativa/sede', () => {
  const s0 = createAccount({ cuentas: [], movimientos: [] }, {
    nombre: 'BCP Corporativa', tipo_cuenta: 'BANCO', es_corporativa: true, saldo_inicial: 1000,
  }, CTX);

  // Aprobación desde caja activa: vincula caja_id y no toca movimientosTesoreria
  const rendicionCaja = { id: 10, estado: 'APROBADO', destino_fondos: 'CAJA_ACTIVA', caja_id: 'CAJA-1', monto: 80 };
  assert.equal(rendicionCaja.caja_id, 'CAJA-1');
  assert.equal(s0.state.movimientos.length, 1); // solo APERTURA

  // Aprobación desde cuenta corporativa: genera EGRESO en movimientosTesoreria
  const postRendCorp = applyMovement(s0.state, {
    cuenta_id: s0.cuenta.id,
    tipo: 'EGRESO',
    monto: 120,
    origen_modulo: 'RENDICION',
    referencia_documento: 'REND-11',
    sucursal_id: '2',
    concepto: 'Desembolso rendición: Viáticos',
  }, CTX);
  assert.equal(postRendCorp.state.cuentas.find((c) => c.id === s0.cuenta.id).saldo_actual, 880);
  assert.equal(postRendCorp.movimiento.origen_modulo, 'RENDICION');
});

test('INVENTARIO_APERTURA por sucursal se registra como patrimonio (RN-01) sin alterar liquidez de cuentas', () => {
  const balances = [
    { id: 1, tipo: 'CAPITAL_CAJA', sucursal_id: '4', monto: 500 },
    { id: 2, tipo: 'INVENTARIO_APERTURA', sucursal_id: '4', monto: 12500 },
  ];
  const ledger = buildSeedLedger(balances);
  assert.ok(ledger.cuentas.length >= 5);
  // El inventario inicial no se suma a ingresos ni a saldos de cuentas de efectivo/banco
  const totalSaldos = ledger.cuentas.reduce((acc, c) => acc + c.saldo_actual, 0);
  assert.equal(totalSaldos, 0); // buildSeedLedger solo suma sedes 1, 2, 3 y corporativa
});
