import { evaluatePermission, resolveRoleDefinition } from '../data/rbacMatrix.js';
import { getVariantLabel } from './variantUtils.js';
import { validateTransferQuantity } from './clientValidations.js';

const same = (a, b) => a != null && b != null && String(a) === String(b);
const round = n => Math.round(n * 1000) / 1000;
export const allowsDecimalTransfer = p => Boolean(p.permite_decimales || ['KGM', 'MTR', 'LTR', 'Kilogramo'].includes(p.unidadMedida));
export function assertTransferAccess(user, branch) {
  const config = resolveRoleDefinition(user?.rol || user?.role);
  if (!evaluatePermission(config, 'inventario', 'TRANSPASAR') ||
      (config?.scope !== 'GLOBAL' && !same(user?.sucursal_id ?? user?.sucursalId, branch))) {
    throw new Error('No tienes permiso para realizar traspasos en esta sucursal.');
  }
}

export function stockOptions(productos, lotes) {
  return productos.filter(p => String(p.tipo).toUpperCase() !== 'SERVICIO').flatMap(p =>
    (p.variantes?.length ? p.variantes : [null]).map(v => {
      const loteId = v?.loteId ?? p.loteId;
      const lote = lotes.find(l => same(l.id, loteId));
      return {
        key: JSON.stringify([p.id, v?.id ?? null]), productoId: p.id, varianteId: v?.id ?? null,
        nombre: p.nombre, variante: v ? getVariantLabel(v) : '-',
        loteId, almacenId: v?.almacenId ?? p.almacenId ?? lote?.almacenId,
        stock: Number(v?.stock ?? p.stock), unidadMedida: p.unidadMedida || 'NIU',
        decimal: allowsDecimalTransfer(p),
      };
    }));
}

function location(state, input, allowClosed = false) {
  const warehouse = state.almacenes.find(a => same(a.id, input.almacenId));
  const batch = state.lotes.find(l => same(l.id, input.loteId));
  if (!warehouse || !batch || !same(batch.almacenId, warehouse.id) || !same(warehouse.sucursalId, input.sucursalId) || (!allowClosed && batch.estado !== 'Activo')) {
    throw new Error('Selecciona una sucursal, almacén y lote activo compatibles.');
  }
  return { ...input, almacenId: warehouse.id, loteId: batch.id, sucursalId: warehouse.sucursalId, almacenNombre: warehouse.nombre, loteNombre: batch.nombre || batch.nombreLote };
}

// Pure transition: validates the entire request before publishing any inventory changes.
export function applyTransfer(state, command, user, branches, now = new Date().toISOString(), uuid = () => crypto.randomUUID()) {
  const next = structuredClone(state);
  const actor = { id: user?.id, nombre: user?.name || user?.nombre || user?.username || 'Usuario', rol: user?.rol || user?.role };
  let transfer;
  let previous = null;
  const movements = [];
  const branchSnapshot = loc => {
    const branch = branches.find(b => same(b.id, loc.sucursalId));
    if (!branch) throw new Error('La sucursal ya no existe.');
    return { ...loc, sucursalNombre: branch.nombre, encargado: branch.encargado || 'Sin encargado configurado' };
  };
  const changeStock = (product, variantId, delta) => {
    if (variantId != null) {
      const variant = product.variantes.find(v => same(v.id, variantId));
      if (!variant) throw new Error('La variante ya no existe.');
      variant.stock = round(Number(variant.stock) + delta);
      product.stock = round(product.variantes.reduce((sum, v) => sum + Number(v.stock), 0));
      return variant.stock;
    }
    product.stock = round(Number(product.stock) + delta);
    return product.stock;
  };
  const movement = (line, product, loc, quantity, balance, type) => {
    movements.push({
      id: uuid(), fecha: now, productoId: product.id, productoNombre: line.nombre,
      sku: line.sku, variante: line.variante, unidadMedida: line.unidadMedida,
      almacenId: loc.almacenId, almacenNombre: loc.almacenNombre,
      loteId: loc.loteId, loteNombre: loc.loteNombre, sucursalId: loc.sucursalId,
      tipoMovimiento: type, cantidad: quantity, costoUnitario: line.costo,
      costoTotal: Math.abs(quantity) * line.costo, saldoFisico: balance,
      costoPromedioPonderado: line.costo, saldoValorizado: balance * line.costo,
      motivo: `${transfer.id}: ${command.type}`, usuario: actor.nombre, transpasoId: transfer.id,
    });
  };
  if (command.type === 'ENVIAR') {
    assertTransferAccess(user, command.origen?.sucursalId);
    const origen = branchSnapshot(location(next, command.origen));
    const destino = branchSnapshot(location(next, command.destino));
    if (same(origen.loteId, destino.loteId)) throw new Error('El lote de destino debe ser distinto al de origen.');
    if (!command.items?.length) throw new Error('Agrega al menos un producto.');
    transfer = { id: `TR-${uuid()}`, estado: 'PENDIENTE', origen, destino, enviadoPor: actor, fechaEnvio: now, observacion: String(command.observacion || '').trim(), items: [] };
    const keys = new Set();
    for (const item of command.items) {
      const option = stockOptions(next.productos, next.lotes).find(o => same(o.productoId, item.productoId) && o.varianteId === item.varianteId);
      if (!option || !same(option.loteId, origen.loteId) || !same(option.almacenId, origen.almacenId)) throw new Error('El producto o variante no pertenece al origen seleccionado.');
      if (keys.has(option.key)) throw new Error('No repitas el mismo producto o variante.');
      keys.add(option.key);
      const error = validateTransferQuantity(item.cantidad, option.decimal, option.stock);
      if (error) throw new Error(`${option.nombre}: ${error}`);
      const product = next.productos.find(p => same(p.id, item.productoId));
      const variant = product.variantes?.find(v => same(v.id, item.varianteId));
      const line = { ...option, cantidad: Number(item.cantidad), costo: Number(variant?.costo ?? product.costo) || 0, sku: variant?.sku || variant?.barcode || product.codigoBarras || '-', productoSnapshot: structuredClone(product) };
      transfer.items.push(line);
      const balance = changeStock(product, item.varianteId, -line.cantidad);
      movement(line, product, origen, -line.cantidad, balance, 'TRASPASO_SALIDA');
    }
    next.transpasos.unshift(transfer);
  } else {
    transfer = next.transpasos.find(t => t.id === command.id);
    if (!transfer) throw new Error('Traspaso no encontrado.');
    assertTransferAccess(user, transfer.destino.sucursalId);
    if (transfer.estado !== 'PENDIENTE') throw new Error('Este traspaso ya fue resuelto.');
    if (!['ACEPTAR', 'RECHAZAR'].includes(command.type)) throw new Error('Acción inválida.');
    if (command.type === 'RECHAZAR' && !String(command.motivo || '').trim()) throw new Error('Indica el motivo del rechazo.');
    previous = structuredClone(transfer);
    const accepted = command.type === 'ACEPTAR';
    const loc = location(next, accepted ? transfer.destino : transfer.origen, !accepted);
    for (const line of transfer.items) {
      let product;
      if (!accepted) {
        product = next.productos.find(p => same(p.id, line.productoId));
        const current = stockOptions(next.productos, next.lotes).find(o => same(o.productoId, line.productoId) && o.varianteId === line.varianteId);
        if (!current || !same(current.loteId, loc.loteId) || !same(current.almacenId, loc.almacenId)) throw new Error('El producto de origen cambió. Restablece su ubicación antes de rechazar.');
      } else {
        // Each transfer has its own location record, preserving catalog identity and cost.
        product = next.productos.find(p => p.transpasoId === transfer.id && same(p.productoOrigenId, line.productoId));
        if (!product) {
          const productId = next.productos.reduce((max, p) => Math.max(max, Number(p.id) || 0), Date.parse(now)) + 1;
          product = { ...structuredClone(line.productoSnapshot), id: productId, catalogoId: line.productoSnapshot.catalogoId ?? line.productoId, productoOrigenId: line.productoId, transpasoId: transfer.id, stock: 0, ventas_acumuladas: 0, sucursalId: loc.sucursalId, almacenId: loc.almacenId, loteId: loc.loteId };
          product.variantes = (product.variantes || []).map(v => ({ ...v, id: uuid(), varianteOrigenId: v.id, stock: 0, almacenId: loc.almacenId, loteId: loc.loteId }));
          next.productos.push(product);
          const batch = next.lotes.find(l => same(l.id, loc.loteId));
          batch.totalProductos = Number(batch.totalProductos || 0) + 1;
        }
      }
      const variantId = accepted && line.varianteId != null
        ? product.variantes.find(v => same(v.varianteOrigenId, line.varianteId))?.id
        : line.varianteId;
      const balance = changeStock(product, variantId, line.cantidad);
      movement(line, product, loc, line.cantidad, balance, 'TRASPASO_ENTRADA');
    }
    transfer.estado = accepted ? 'ACEPTADO' : 'RECHAZADO';
    transfer.fechaResolucion = now;
    transfer.resueltoPor = actor;
    transfer.motivoRechazo = accepted ? '' : command.motivo.trim();
  }
  next.kardexMovimientos.unshift(...movements);
  const loc = command.type === 'ENVIAR' ? transfer.origen : transfer.destino;
  const audit = { id: uuid(), fecha_hora: now, usuario: actor.nombre, sucursal_id: String(loc.sucursalId), sucursal_nombre: loc.sucursalNombre, modulo: 'INVENTARIO', tipo_accion: 'TRANSPASAR', descripcion_legible: `${command.type}: ${transfer.id}`, datos_previos_json: previous, datos_nuevos_json: structuredClone(transfer) };
  return { next, transfer, audit };
}
