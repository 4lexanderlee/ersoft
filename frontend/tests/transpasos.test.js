import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTransfer, stockOptions } from '../src/utils/transferRules.js';
const branches = [{ id: '1', nombre: 'Central', encargado: 'Ana' }, { id: '2', nombre: 'Norte', encargado: 'Luis' }];
const master = { id: 1, rol: 'MASTER', name: 'Ana' };
const warehouseUser = id => ({ id: 2, rol: 'ALMACENERO', sucursal_id: id, name: 'Luis' });
const initial = () => ({
  productos: [
    { id: 1, nombre: 'Tela', tipo: 'Producto', stock: 10, costo: 5, loteId: 1, unidadMedida: 'MTR' },
    { id: 2, nombre: 'Polo', tipo: 'Producto', stock: 8, costo: 10, loteId: 1, variantes: [{ id: 'red', stock: 3, atributos: { Color: 'Rojo' } }, { id: 'blue', stock: 5 }] },
    { id: 3, nombre: 'Servicio', tipo: 'SERVICIO', stock: 10, loteId: 1 },
  ],
  lotes: [{ id: 1, almacenId: 1, estado: 'Activo' }, { id: 2, almacenId: 2, estado: 'Activo' }, { id: 3, almacenId: 1, estado: 'Activo' }],
  almacenes: [{ id: 1, sucursalId: '1' }, { id: 2, sucursalId: '2' }],
  transpasos: [], kardexMovimientos: [{ id: 'existing', cantidad: 10 }],
});
const send = (items = [{ productoId: 1, varianteId: null, cantidad: 1.125 }]) => ({ type: 'ENVIAR', origen: { sucursalId: '1', almacenId: 1, loteId: 1 }, destino: { sucursalId: '2', almacenId: 2, loteId: 2 }, items });

test('send removes available stock, accept adds exactly once with traceable immutable history', () => {
  const source = initial();
  const sent = applyTransfer(source, send(), warehouseUser('1'), branches);
  assert.equal(source.productos[0].stock, 10);
  assert.equal(sent.next.productos[0].stock, 8.875);
  assert.equal(sent.transfer.estado, 'PENDIENTE');
  assert.equal(sent.transfer.origen.encargado, 'Ana');
  const accepted = applyTransfer(sent.next, { type: 'ACEPTAR', id: sent.transfer.id }, warehouseUser('2'), branches);
  const dest = accepted.next.productos.find(p => p.transpasoId === sent.transfer.id);
  assert.equal(dest.stock, 1.125);
  assert.equal(dest.loteId, 2);
  assert.equal(accepted.next.kardexMovimientos.length, 3);
  assert.deepEqual(accepted.next.kardexMovimientos.at(-1), source.kardexMovimientos[0]);
  assert.equal(accepted.audit.datos_previos_json.estado, 'PENDIENTE');
  assert.equal(accepted.audit.datos_nuevos_json.estado, 'ACEPTADO');
  assert.throws(() => applyTransfer(accepted.next, { type: 'ACEPTAR', id: sent.transfer.id }, master, branches), /ya fue resuelto/);
});

test('rejection restores only the sent variant and preserves resolution identity', () => {
  const sent = applyTransfer(initial(), send([{ productoId: 2, varianteId: 'red', cantidad: 2 }]), master, branches);
  assert.equal(sent.next.productos[1].stock, 6);
  const command = { type: 'RECHAZAR', id: sent.transfer.id, motivo: 'Pedido incorrecto' };
  const result = applyTransfer(sent.next, command, warehouseUser('2'), branches);
  assert.equal(result.next.productos[1].stock, 8);
  assert.equal(result.next.productos[1].variantes[0].stock, 3);
  assert.equal(result.next.productos[1].variantes[1].stock, 5);
  assert.equal(result.transfer.resueltoPor.nombre, 'Luis');
  assert.equal(result.next.kardexMovimientos[0].cantidad, 2);
});

test('same branch transfers and multiple variants retain location, attributes and totals', () => {
  const command = send([{ productoId: 2, varianteId: 'red', cantidad: 2 }, { productoId: 2, varianteId: 'blue', cantidad: 1 }]);
  command.destino = { sucursalId: '1', almacenId: 1, loteId: 3 };
  const sent = applyTransfer(initial(), command, warehouseUser('1'), branches);
  const accepted = applyTransfer(sent.next, { type: 'ACEPTAR', id: sent.transfer.id }, warehouseUser('1'), branches);
  const p = accepted.next.productos.at(-1);
  assert.equal(p.stock, 3);
  assert.equal(p.variantes[0].atributos.Color, 'Rojo');
  assert.equal(p.variantes[0].loteId, 3);
  assert.equal(accepted.next.lotes[2].totalProductos, 1);
});

test('permissions enforce both origin and receiver scope, including direct operations', () => {
  assert.throws(() => applyTransfer(initial(), send(), { rol: 'CAJERO', sucursal_id: '1' }, branches), /permiso/);
  assert.throws(() => applyTransfer(initial(), send(), warehouseUser('2'), branches), /permiso/);
  const sent = applyTransfer(initial(), send(), master, branches);
  assert.throws(() => applyTransfer(sent.next, { type: 'ACEPTAR', id: sent.transfer.id }, warehouseUser('1'), branches), /permiso/);
});

test('invalid quantities, duplicate rows and services never mutate inventory', () => {
  for (const cantidad of [0, -1, NaN, Infinity, 11, 1.0001]) {
    assert.throws(() => applyTransfer(initial(), send([{ productoId: 1, varianteId: null, cantidad }]), master, branches));
  }
  assert.throws(() => applyTransfer(initial(), send([{ productoId: 2, varianteId: 'red', cantidad: 0.5 }]), master, branches), /enteras/);
  const command = send(); command.items.push(command.items[0]);
  assert.throws(() => applyTransfer(initial(), command, master, branches), /repitas/);
  assert.equal(stockOptions(initial().productos, initial().lotes).some(o => o.productoId === 3), false);
  assert.throws(() => applyTransfer(initial(), send([{ productoId: 3, varianteId: null, cantidad: 1 }]), master, branches));
});

test('invalid destination, closed lots, identical locations and missing rejection reason fail', () => {
  const command = send(); command.destino.sucursalId = '1';
  assert.throws(() => applyTransfer(initial(), command, master, branches), /compatibles/);
  command.destino = command.origen;
  assert.throws(() => applyTransfer(initial(), command, master, branches), /distinto/);
  const state = initial(); state.lotes[1].estado = 'Cerrado';
  assert.throws(() => applyTransfer(state, send(), master, branches), /compatibles/);
  const sent = applyTransfer(initial(), send(), master, branches);
  assert.throws(() => applyTransfer(sent.next, { type: 'RECHAZAR', id: sent.transfer.id }, master, branches), /motivo/);
});
