// Helpers compartidos del módulo Rendiciones / CxC / CxP / Balance Inicial

export const MODULO_RBAC = 'tesoreria';

const DEFAULT_SUCURSALES = [
  { id: '1', nombre: 'Sede Principal', encargado: 'Alexander Lee' },
  { id: '2', nombre: 'Sede Norte', encargado: 'Juan Perez' },
  { id: '3', nombre: 'Sede Sur', encargado: 'Maria Gomez' },
];

/** Fallback offline: lee las sucursales desde localStorage o datos de ejemplo. */
export const loadSucursales = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('ersoft_sucursales'));
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch (err) {
    console.warn('No se pudo leer ersoft_sucursales:', err);
  }
  return DEFAULT_SUCURSALES;
};

export const formatPEN = (n) =>
  `S/ ${(Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Estado efectivo: una cuenta no pagada con fecha vencida se muestra como VENCIDO. */
export const estadoEfectivo = (cuenta) => {
  if (cuenta.estado === 'PAGADO' || (cuenta.saldo_pendiente ?? 0) <= 0) return 'PAGADO';
  if (cuenta.fecha_vencimiento && cuenta.fecha_vencimiento < todayISO()) return 'VENCIDO';
  return cuenta.estado;
};

export const ESTADO_CUENTA_COLOR = {
  PENDIENTE: 'amber',
  PARCIAL: 'blue',
  PAGADO: 'green',
  VENCIDO: 'red',
};

export const ESTADO_RENDICION_COLOR = {
  PENDIENTE_APROBACION: 'amber',
  APROBADO: 'green',
  RECHAZADO: 'red',
};

export const CATEGORIAS_GASTO = [
  { value: 'ALQUILER', label: 'Alquiler' },
  { value: 'LUZ_AGUA', label: 'Luz / Agua' },
  { value: 'FLETE_TRANSPORTE', label: 'Flete / Transporte' },
  { value: 'INSUMOS_TIENDA', label: 'Insumos de tienda' },
  { value: 'PLANILLA', label: 'Planilla' },
  { value: 'MARKETING', label: 'Marketing' },
  { value: 'IMPUESTOS', label: 'Impuestos' },
  { value: 'OTROS', label: 'Otros' },
];

export const labelCategoria = (value) =>
  CATEGORIAS_GASTO.find((c) => c.value === value)?.label || value;

/** RN-02: subtotal_sin_igv = total / 1.18 ; igv = total - subtotal_sin_igv */
export const desglosarIGV = (total) => {
  const monto = Number(total) || 0;
  const subtotal = Number((monto / 1.18).toFixed(2));
  return { subtotal, igv: Number((monto - subtotal).toFixed(2)) };
};

export const sucursalNombre = (sucursales, id) =>
  sucursales.find((s) => String(s.id) === String(id))?.nombre || `Sucursal ${id}`;

/** Select nativo con el mismo estilo que Input (useDS.inputDarkFilled). */
export const selectCls = (ds) =>
  `w-full border rounded-xl outline-none transition-colors px-4 py-2.5 text-sm ${ds.inputDarkFilled}`;

export const accountStatus = (cuenta, date = todayISO()) => {
  if (cuenta.estado === 'ANULADO') return 'ANULADO';
  if (Number(cuenta.saldo_pendiente) <= 0) return 'PAGADO';
  if (cuenta.fecha_vencimiento && cuenta.fecha_vencimiento < date) return 'VENCIDO';
  return Number(cuenta.monto_pagado) > 0 ? 'PARCIAL' : 'PENDIENTE';
};

export const totalBalance = (accounts) =>
  accounts.reduce((sum, account) => sum + Math.round(Number(account.saldo_pendiente) * 100), 0) / 100;


/* ─── Tesorería: Cuentas Financieras y Kardex de Tesorería ───────────────── */

export const formatMoneda = (n, moneda = 'PEN') =>
  `${moneda === 'USD' ? '$' : 'S/'} ${(Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const TIPO_CUENTA_LABEL = {
  EFECTIVO: 'Efectivo',
  BANCO: 'Banco',
  BILLETERA_DIGITAL: 'Billetera digital',
  PASARELA_POS: 'Pasarela POS',
};

export const TIPO_CUENTA_COLOR = {
  EFECTIVO: 'green',
  BANCO: 'blue',
  BILLETERA_DIGITAL: 'indigo',
  PASARELA_POS: 'teal',
};

export const TIPO_MOVIMIENTO_LABEL = {
  INGRESO: 'Ingreso',
  EGRESO: 'Egreso',
  TRANSFERENCIA_ENTRADA: 'Transf. entrada',
  TRANSFERENCIA_SALIDA: 'Transf. salida',
  APERTURA: 'Apertura',
};

export const TIPO_MOVIMIENTO_COLOR = {
  INGRESO: 'green',
  EGRESO: 'red',
  TRANSFERENCIA_ENTRADA: 'teal',
  TRANSFERENCIA_SALIDA: 'amber',
  APERTURA: 'gray',
};

export const CONCILIACION_COLOR = {
  POR_CONCILIAR: 'amber',
  CONCILIADO: 'green',
};

/** Etiqueta de ámbito de una cuenta o movimiento: nombre de sucursal o "Corporativa". */
export const alcanceLabel = (sucursales, sucursalId, esCorporativa) =>
  esCorporativa ? 'Corporativa' : sucursalNombre(sucursales, sucursalId);

/** Sugiere el tipo de cuenta según el método de pago del cobro/pago. */
export const sugerirCuentaPorMetodo = (metodo, cuentas) => {
  const preferido = {
    'Efectivo': 'EFECTIVO',
    'Transferencia': 'BANCO',
    'Depósito en cuenta': 'BANCO',
    'Yape / Plin': 'BILLETERA_DIGITAL',
    'Tarjeta': 'PASARELA_POS',
  }[metodo];
  return (cuentas.find((c) => c.tipo_cuenta === preferido) || cuentas[0])?.id || '';
};

/** Texto de opción para selectores de cuenta financiera. */
export const cuentaOptionLabel = (cuenta) =>
  `${cuenta.nombre} [${cuenta.es_corporativa ? 'Corporativa' : 'Sucursal'}] · ${TIPO_CUENTA_LABEL[cuenta.tipo_cuenta]} · ${formatMoneda(cuenta.saldo_actual, cuenta.moneda)}`;

export const formatFechaHora = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  return d.toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' });
};
