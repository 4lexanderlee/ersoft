/**
 * Libro Mayor de Liquidez (Tesorería) — lógica pura e inmutable.
 *
 * Modela cuentas financieras (efectivo, bancos, billeteras, pasarelas) y su Kardex de
 * Tesorería. No toca localStorage ni React: FinanzasContext persiste el estado y aplica RBAC,
 * y estas funciones garantizan la integridad contable (saldos, sobregiros, transferencias
 * atómicas y conciliación).
 *
 * Reglas clave:
 * - `saldo_actual` solo cambia mediante movimientos (apertura, abonos CxC, pagos CxP,
 *   rendiciones aprobadas, cierre de caja o transferencias internas). Nunca se edita a mano.
 * - La APERTURA y las TRANSFERENCIAS internas NO son ingresos ni gastos: jamás deben sumarse
 *   en el Estado de Resultados (P&L). El P&L solo lee ventas, CxC/CxP y rendiciones.
 * - Un movimiento es inmutable salvo su `estado_conciliacion`.
 */

export const STORAGE_KEYS = {
  cuentas: 'ersoft_cuentas_financieras',
  movimientos: 'ersoft_movimientos_tesoreria',
};

export const TIPOS_CUENTA = ['EFECTIVO', 'BANCO', 'BILLETERA_DIGITAL', 'PASARELA_POS'];
export const MONEDAS = ['PEN', 'USD'];
export const TIPOS_MOVIMIENTO = ['INGRESO', 'EGRESO', 'TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SALIDA', 'APERTURA'];
export const ORIGENES_MODULO = ['CXC', 'CXP', 'RENDICION', 'CAJA', 'VENTA', 'TRANSFERENCIA', 'APERTURA'];
export const ESTADOS_CONCILIACION = ['POR_CONCILIAR', 'CONCILIADO'];

const MOVIMIENTOS_ENTRADA = new Set(['INGRESO', 'TRANSFERENCIA_ENTRADA', 'APERTURA']);
const MOVIMIENTOS_SALIDA = new Set(['EGRESO', 'TRANSFERENCIA_SALIDA']);
const MOVIMIENTOS_NO_OPERATIVOS = new Set(['TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SALIDA', 'APERTURA']);

export const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export const esEntrada = (tipo) => MOVIMIENTOS_ENTRADA.has(tipo);
export const esSalida = (tipo) => MOVIMIENTOS_SALIDA.has(tipo);

/**
 * Los movimientos de apertura y las transferencias internas nunca afectan ingresos/gastos del P&L.
 */
export const esMovimientoNoOperativo = (movimiento) => MOVIMIENTOS_NO_OPERATIVOS.has(movimiento?.tipo);

const nextId = (rows, prefix) => {
  const max = rows.reduce((acc, row) => {
    const match = String(row.id || '').match(new RegExp(`^${prefix}-(\\d+)$`));
    return match ? Math.max(acc, Number(match[1])) : acc;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(6, '0')}`;
};

const sameBranch = (a, b) => String(a ?? '') === String(b ?? '');

const findCuenta = (state, id) => state.cuentas.find((c) => String(c.id) === String(id));

const buildMovimiento = (state, cuenta, input, ctx, saldoAnterior, saldoPosterior) => ({
  id: nextId(state.movimientos, 'MT'),
  empresa_id: cuenta.empresa_id ?? 1,
  sucursal_id: input.sucursal_id ?? cuenta.sucursal_id ?? null,
  cuenta_id: cuenta.id,
  fecha: ctx.now || new Date().toISOString(),
  tipo: input.tipo,
  monto: round2(input.monto),
  saldo_anterior: saldoAnterior,
  saldo_posterior: saldoPosterior,
  referencia_documento: input.referencia_documento || '',
  origen_modulo: input.origen_modulo,
  concepto: input.concepto || '',
  usuario_id: ctx.usuario_id ?? null,
  usuario_nombre: ctx.usuario_nombre || 'Sistema',
  estado_conciliacion: 'POR_CONCILIAR',
  transferencia_ref_id: input.transferencia_ref_id || null,
  ...(input.caja_sesion_id ? { caja_sesion_id: input.caja_sesion_id } : {}),
});

/* ─── Seed inicial coherente con sucursales y Balance Inicial ───────────────── */

const sumBalances = (balances, tipo, sucursalId) => round2(balances
  .filter((b) => b.tipo === tipo && (sucursalId === null || sameBranch(b.sucursal_id, sucursalId)))
  .reduce((acc, b) => acc + (Number(b.monto) || 0), 0));

/**
 * Construye las cuentas y la APERTURA inicial a partir del Balance Inicial (RN-01).
 * El capital de caja se aloja en efectivo por sede y el capital bancario en la cuenta corporativa.
 */
export const buildSeedLedger = (balances = [], now = '2026-10-25T08:00:00.000Z') => {
  const plantillas = [
    { nombre: 'Caja Fuerte Sede Principal', tipo_cuenta: 'EFECTIVO', entidad: 'Efectivo', numero_referencia: 'Bóveda 01', sucursal_id: '1', es_corporativa: false, saldo_inicial: sumBalances(balances, 'CAPITAL_CAJA', '1') },
    { nombre: 'Cta. Cte. BCP Corporativa', tipo_cuenta: 'BANCO', entidad: 'BCP', numero_referencia: '194-1234567890-1-23', sucursal_id: null, es_corporativa: true, saldo_inicial: sumBalances(balances, 'CAPITAL_BANCO', null), permite_sobregiro: false },
    { nombre: 'Yape Empresarial Sede Principal', tipo_cuenta: 'BILLETERA_DIGITAL', entidad: 'Yape', numero_referencia: '***-***-912', sucursal_id: '1', es_corporativa: false, saldo_inicial: 0 },
    { nombre: 'Caja Chica Sede Norte', tipo_cuenta: 'EFECTIVO', entidad: 'Efectivo', numero_referencia: 'Caja chica 02', sucursal_id: '2', es_corporativa: false, saldo_inicial: sumBalances(balances, 'CAPITAL_CAJA', '2') },
    { nombre: 'Caja Chica Sede Sur', tipo_cuenta: 'EFECTIVO', entidad: 'Efectivo', numero_referencia: 'Caja chica 03', sucursal_id: '3', es_corporativa: false, saldo_inicial: sumBalances(balances, 'CAPITAL_CAJA', '3') },
  ];

  let state = { cuentas: [], movimientos: [] };
  const ctx = { now, usuario_nombre: 'Sistema (Balance Inicial)', usuario_id: null };
  plantillas.forEach((plantilla) => {
    state = createAccount(state, plantilla, ctx).state;
  });
  return state;
};

/* ─── Cuentas ──────────────────────────────────────────────────────────────── */

/**
 * Crea una cuenta financiera. Si `saldo_inicial > 0` registra automáticamente un movimiento
 * APERTURA (no operativo: no se suma al P&L).
 */
export const createAccount = (state, data, ctx = {}) => {
  const nombre = String(data.nombre || '').trim();
  if (!nombre) throw new Error('Ingresa el nombre de la cuenta.');
  if (!TIPOS_CUENTA.includes(data.tipo_cuenta)) throw new Error('Tipo de cuenta inválido.');
  const moneda = data.moneda || 'PEN';
  if (!MONEDAS.includes(moneda)) throw new Error('Moneda inválida.');
  const saldoInicial = round2(data.saldo_inicial || 0);
  if (!Number.isFinite(saldoInicial) || saldoInicial < 0) throw new Error('El saldo inicial no puede ser negativo.');
  const esCorporativa = Boolean(data.es_corporativa);
  if (!esCorporativa && (data.sucursal_id === undefined || data.sucursal_id === null || data.sucursal_id === '')) {
    throw new Error('Selecciona la sucursal de la cuenta o márcala como corporativa.');
  }
  if (state.cuentas.some((c) => c.nombre.toLowerCase() === nombre.toLowerCase()
    && sameBranch(c.sucursal_id, esCorporativa ? null : data.sucursal_id))) {
    throw new Error('Ya existe una cuenta con ese nombre en el mismo alcance.');
  }

  const now = ctx.now || new Date().toISOString();
  const cuenta = {
    id: nextId(state.cuentas, 'CF'),
    empresa_id: data.empresa_id ?? 1,
    sucursal_id: esCorporativa ? null : String(data.sucursal_id),
    es_corporativa: esCorporativa,
    nombre,
    tipo_cuenta: data.tipo_cuenta,
    entidad: String(data.entidad || '').trim(),
    numero_referencia: String(data.numero_referencia || '').trim(),
    moneda,
    saldo_inicial: saldoInicial,
    saldo_actual: saldoInicial,
    permite_sobregiro: Boolean(data.permite_sobregiro),
    activa: data.activa !== false,
    created_at: now,
  };

  let next = { ...state, cuentas: [...state.cuentas, cuenta] };
  let movimiento = null;
  if (saldoInicial > 0) {
    movimiento = buildMovimiento(next, cuenta, {
      tipo: 'APERTURA',
      monto: saldoInicial,
      origen_modulo: 'APERTURA',
      referencia_documento: cuenta.id,
      concepto: `Apertura de cuenta ${cuenta.nombre}`,
    }, { ...ctx, now }, 0, saldoInicial);
    next = { ...next, movimientos: [...next.movimientos, movimiento] };
  }
  return { state: next, cuenta, movimiento };
};

/** Actualiza metadatos (nunca saldos). No permite desactivar una cuenta con saldo distinto de cero. */
export const updateAccount = (state, id, patch) => {
  const cuenta = findCuenta(state, id);
  if (!cuenta) throw new Error('La cuenta financiera no existe.');
  const next = { ...cuenta };
  if (patch.nombre !== undefined) {
    const nombre = String(patch.nombre).trim();
    if (!nombre) throw new Error('Ingresa el nombre de la cuenta.');
    next.nombre = nombre;
  }
  if (patch.entidad !== undefined) next.entidad = String(patch.entidad).trim();
  if (patch.numero_referencia !== undefined) next.numero_referencia = String(patch.numero_referencia).trim();
  if (patch.permite_sobregiro !== undefined) next.permite_sobregiro = Boolean(patch.permite_sobregiro);
  if (patch.activa !== undefined) {
    if (!patch.activa && Math.abs(cuenta.saldo_actual) > 0.001) {
      throw new Error('No puedes desactivar una cuenta con saldo. Transfiere el saldo a otra cuenta primero.');
    }
    next.activa = Boolean(patch.activa);
  }
  return {
    state: { ...state, cuentas: state.cuentas.map((c) => (c.id === cuenta.id ? next : c)) },
    cuenta: next,
    previa: cuenta,
  };
};

/**
 * Elimina una cuenta financiera únicamente si su saldo actual es exactamente 0.00
 * (ni positivo ni negativo). Conserva inmutable el historial de movimientos en el Kardex.
 */
export const deleteAccount = (state, id) => {
  const cuenta = findCuenta(state, id);
  if (!cuenta) throw new Error('La cuenta financiera no existe.');
  const saldo = round2(cuenta.saldo_actual);
  if (Math.abs(saldo) > 0.001) {
    throw new Error(
      saldo > 0
        ? `No se puede eliminar "${cuenta.nombre}" porque tiene saldo positivo (${saldo.toFixed(2)} ${cuenta.moneda}). Déjala en 0.00 primero.`
        : `No se puede eliminar "${cuenta.nombre}" porque tiene saldo negativo (${saldo.toFixed(2)} ${cuenta.moneda}). Regularízala a 0.00 primero.`,
    );
  }
  return {
    state: { ...state, cuentas: state.cuentas.filter((c) => c.id !== cuenta.id) },
    eliminada: cuenta,
  };
};

/* ─── Movimientos ──────────────────────────────────────────────────────────── */

/**
 * Registra un movimiento calculando saldo_anterior y saldo_posterior.
 * Bloquea egresos que excedan el saldo cuando la cuenta no permite sobregiro.
 */
export const applyMovement = (state, input, ctx = {}) => {
  const cuenta = findCuenta(state, input.cuenta_id);
  if (!cuenta) throw new Error('La cuenta financiera no existe.');
  if (!cuenta.activa) throw new Error(`La cuenta "${cuenta.nombre}" está inactiva.`);
  if (!TIPOS_MOVIMIENTO.includes(input.tipo)) throw new Error('Tipo de movimiento inválido.');
  if (!ORIGENES_MODULO.includes(input.origen_modulo)) throw new Error('Origen de movimiento inválido.');
  const monto = round2(input.monto);
  if (!Number.isFinite(monto) || monto <= 0) throw new Error('El monto del movimiento debe ser mayor a 0.');

  const saldoAnterior = round2(cuenta.saldo_actual);
  const saldoPosterior = round2(esEntrada(input.tipo) ? saldoAnterior + monto : saldoAnterior - monto);
  if (esSalida(input.tipo) && saldoPosterior < -0.001 && !cuenta.permite_sobregiro) {
    throw new Error(`Saldo insuficiente en "${cuenta.nombre}": disponible ${saldoAnterior.toFixed(2)} ${cuenta.moneda}, requerido ${monto.toFixed(2)}.`);
  }

  const movimiento = buildMovimiento(state, cuenta, { ...input, monto }, ctx, saldoAnterior, saldoPosterior);
  return {
    state: {
      cuentas: state.cuentas.map((c) => (c.id === cuenta.id ? { ...c, saldo_actual: saldoPosterior } : c)),
      movimientos: [...state.movimientos, movimiento],
    },
    movimiento,
  };
};

/**
 * Transferencia interna atómica: TRANSFERENCIA_SALIDA en origen + TRANSFERENCIA_ENTRADA en destino
 * vinculadas por `transferencia_ref_id`. Suma cero a nivel global.
 */
export const applyTransfer = (state, { cuenta_origen_id, cuenta_destino_id, monto, concepto, referencia }, ctx = {}) => {
  const origen = findCuenta(state, cuenta_origen_id);
  const destino = findCuenta(state, cuenta_destino_id);
  if (!origen || !destino) throw new Error('Selecciona las cuentas de origen y destino.');
  if (origen.id === destino.id) throw new Error('La cuenta de origen y destino deben ser distintas.');
  if (origen.moneda !== destino.moneda) throw new Error('Las cuentas deben tener la misma moneda.');
  if (!origen.activa || !destino.activa) throw new Error('Ambas cuentas deben estar activas.');
  const importe = round2(monto);
  if (!Number.isFinite(importe) || importe <= 0) throw new Error('El monto a transferir debe ser mayor a 0.');

  const transferenciaRefId = nextId(
    state.movimientos.map((m) => ({ id: m.transferencia_ref_id })).filter((m) => m.id),
    'TR',
  );
  const texto = concepto || `Transferencia ${origen.nombre} → ${destino.nombre}`;
  const base = { monto: importe, origen_modulo: 'TRANSFERENCIA', referencia_documento: referencia || transferenciaRefId, concepto: texto, transferencia_ref_id: transferenciaRefId };

  const salida = applyMovement(state, { ...base, cuenta_id: origen.id, tipo: 'TRANSFERENCIA_SALIDA' }, ctx);
  const entrada = applyMovement(salida.state, { ...base, cuenta_id: destino.id, tipo: 'TRANSFERENCIA_ENTRADA' }, ctx);
  return {
    state: entrada.state,
    salida: salida.movimiento,
    entrada: entrada.movimiento,
    transferencia_ref_id: transferenciaRefId,
  };
};

/** Alterna POR_CONCILIAR <-> CONCILIADO. Es el único campo mutable de un movimiento. */
export const toggleConciliacion = (state, movimientoId) => {
  const movimiento = state.movimientos.find((m) => String(m.id) === String(movimientoId));
  if (!movimiento) throw new Error('El movimiento no existe.');
  const estado = movimiento.estado_conciliacion === 'CONCILIADO' ? 'POR_CONCILIAR' : 'CONCILIADO';
  const actualizado = { ...movimiento, estado_conciliacion: estado };
  return {
    state: { ...state, movimientos: state.movimientos.map((m) => (m.id === movimiento.id ? actualizado : m)) },
    movimiento: actualizado,
    previo: movimiento,
  };
};

/* ─── Selectores ───────────────────────────────────────────────────────────── */

const isAllBranches = (sucursalId) => !sucursalId || ['TODAS', 'TODOS', 'global'].includes(sucursalId);

/** Cuentas visibles para el filtro. Con "todas las sucursales" se incluyen las corporativas. */
export const filtrarCuentas = (cuentas, sucursalId, { incluirCorporativas = false } = {}) => {
  if (isAllBranches(sucursalId)) return cuentas;
  return cuentas.filter((c) => sameBranch(c.sucursal_id, sucursalId) || (incluirCorporativas && c.es_corporativa));
};

/** ¿Puede una cuenta atender un documento de la sucursal dada? (corporativas solo con alcance global). */
export const cuentaAtiendeSucursal = (cuenta, sucursalId, isGlobalScope) =>
  Boolean(cuenta?.activa) && (sameBranch(cuenta.sucursal_id, sucursalId) || (cuenta.es_corporativa && isGlobalScope));

export const totalesPendientes = (cuentasCobrarPagar = [], sucursalId = null) => {
  const rows = isAllBranches(sucursalId)
    ? cuentasCobrarPagar
    : cuentasCobrarPagar.filter((c) => sameBranch(c.sucursal_id, sucursalId));
  const sum = (tipo) => round2(rows
    .filter((c) => c.tipo === tipo && c.estado !== 'PAGADO' && c.estado !== 'ANULADO')
    .reduce((acc, c) => acc + (Number(c.saldo_pendiente) || 0), 0));
  return { cxc: sum('POR_COBRAR'), cxp: sum('POR_PAGAR') };
};

/**
 * Liquidez en PEN de las cuentas activas del alcance indicado.
 * liquidezProyectada = liquidezTotal + CxC pendiente − CxP pendiente.
 */
export const calcularLiquidez = (cuentas, sucursalId = null, { cxc = 0, cxp = 0, incluirCorporativas = false } = {}) => {
  const activas = filtrarCuentas(cuentas, sucursalId, { incluirCorporativas })
    .filter((c) => c.activa && c.moneda === 'PEN');
  const suma = (tipos) => round2(activas.filter((c) => tipos.includes(c.tipo_cuenta)).reduce((acc, c) => acc + c.saldo_actual, 0));
  const efectivo = suma(['EFECTIVO']);
  const bancos = suma(['BANCO']);
  const billeteras = suma(['BILLETERA_DIGITAL', 'PASARELA_POS']);
  const total = round2(efectivo + bancos + billeteras);
  return { total, efectivo, bancos, billeteras, proyectada: round2(total + cxc - cxp) };
};

/**
 * Efectivo de cierre aún no acreditado en cuentas: físico − fondo de apertura − neto de cobros/pagos
 * en efectivo de ese turno que ya impactaron una cuenta (evita duplicar ingresos).
 */
export const calcularEfectivoDepositable = ({ montoFisico, montoApertura = 0, movimientos = [], cajaSesionId }) => {
  const neto = movimientos
    .filter((m) => cajaSesionId && m.caja_sesion_id === cajaSesionId)
    .reduce((acc, m) => {
      if (m.origen_modulo === 'CXC' && m.tipo === 'INGRESO') return acc + m.monto;
      if (m.origen_modulo === 'CXP' && m.tipo === 'EGRESO') return acc - m.monto;
      return acc;
    }, 0);
  return Math.max(0, round2((Number(montoFisico) || 0) - (Number(montoApertura) || 0) - neto));
};

/* ─── Enrutamiento de Métodos de Pago hacia Cuentas Financieras ──────────── */

export const MODOS_ENRUTAMIENTO_PAGO = [
  'CAJA_TURNO_ACTIVA',
  'CUENTA_CORPORATIVA',
  'CUENTA_POR_SUCURSAL',
];

export const CODIGOS_METODO_PAGO = [
  'EFECTIVO',
  'YAPE',
  'PLIN',
  'TRANSFERENCIA',
  'TARJETA_POS',
  'DEPOSITO',
  'OTRO',
];

export const DEFAULT_METODOS_PAGO = [
  {
    id: 'cash',
    nombre: 'Efectivo',
    codigo: 'EFECTIVO',
    tipo: 'cash',
    es_efectivo: true,
    requiere_referencia: false,
    comision_porcentaje: 0,
    disponible_en_pos: true,
    disponible_en_tesoreria: true,
    activo: true,
    modo_enrutamiento: 'CAJA_TURNO_ACTIVA',
    cuenta_corporativa_id: null,
    mapeo_sucursales: {},
    descripcion: 'Cobros físicos en efectivo que ingresan a la sesión activa de caja y se consolidan al cerrar turno.',
    moneda: 'PEN',
    detalles: {},
  },
  {
    id: 'digital',
    nombre: 'Billetera electrónica',
    codigo: 'YAPE',
    tipo: 'digital',
    es_efectivo: false,
    requiere_referencia: false,
    comision_porcentaje: 0,
    disponible_en_pos: true,
    disponible_en_tesoreria: true,
    activo: true,
    modo_enrutamiento: 'CUENTA_POR_SUCURSAL',
    cuenta_corporativa_id: 'CF-000002',
    mapeo_sucursales: { '1': 'CF-000003' },
    descripcion: 'Pagos inmediatos mediante códigos QR de Yape o Plin enrutados por sucursal.',
    celular: '975 262 030',
    titular: 'Alexander Lee',
    qrPath: null,
    qr_por_sucursal: {},
    detalles: {},
  },
  {
    id: 'bank',
    nombre: 'Transferencia / CCI',
    codigo: 'TRANSFERENCIA',
    tipo: 'bank',
    es_efectivo: false,
    requiere_referencia: true,
    comision_porcentaje: 0,
    disponible_en_pos: true,
    disponible_en_tesoreria: true,
    activo: true,
    modo_enrutamiento: 'CUENTA_CORPORATIVA',
    cuenta_corporativa_id: 'CF-000002',
    mapeo_sucursales: {},
    descripcion: 'Transferencias bancarias directas e interbancarias abonadas a cuenta corporativa.',
    banco: 'BCP',
    cuenta: '194-1234567890-1-23',
    cci: '002-194123456789012396',
    titular: 'ERSOFT S.A.C.',
    detalles: {},
  },
  {
    id: 'pos',
    nombre: 'POS',
    codigo: 'TARJETA_POS',
    tipo: 'pos',
    es_efectivo: false,
    requiere_referencia: false,
    comision_porcentaje: 3.5,
    disponible_en_pos: true,
    disponible_en_tesoreria: true,
    activo: true,
    modo_enrutamiento: 'CUENTA_CORPORATIVA',
    cuenta_corporativa_id: 'CF-000002',
    mapeo_sucursales: {},
    descripcion: 'Terminales de pago para tarjetas de débito o crédito.',
    proveedor: 'Izipay / Niubiz',
    comision: '3.5',
    detalles: {},
  },
];

const inferTipoFromCodigo = (codigo, rawTipo, esEfectivo) => {
  if (esEfectivo || codigo === 'EFECTIVO') return 'cash';
  if (['YAPE', 'PLIN'].includes(codigo)) return 'digital';
  if (['TRANSFERENCIA', 'DEPOSITO'].includes(codigo)) return 'bank';
  if (codigo === 'TARJETA_POS') return 'pos';
  return ['cash', 'digital', 'bank', 'pos'].includes(rawTipo) ? rawTipo : 'bank';
};

const inferCodigoFromLegacy = (raw) => {
  if (raw?.codigo) return String(raw.codigo).trim().toUpperCase();
  if (raw?.id === 'cash' || raw?.tipo === 'cash') return 'EFECTIVO';
  if (raw?.id === 'digital' || raw?.tipo === 'digital') return 'YAPE';
  if (raw?.id === 'bank' || raw?.tipo === 'bank') return 'TRANSFERENCIA';
  if (raw?.id === 'pos' || raw?.tipo === 'pos') return 'TARJETA_POS';
  return 'OTRO';
};

/**
 * Normaliza y migra un método de pago (nuevo o legado en localStorage) al esquema v1.1.0.
 */
export const normalizeMetodoPago = (raw = {}) => {
  const seedMatch = DEFAULT_METODOS_PAGO.find((d) => String(d.id) === String(raw.id));
  const codigo = inferCodigoFromLegacy(raw);
  const esEfectivo =
    raw.modo_enrutamiento === 'CAJA_TURNO_ACTIVA' ||
    Boolean(raw.es_efectivo ?? (codigo === 'EFECTIVO'));

  const modoRaw = esEfectivo
    ? 'CAJA_TURNO_ACTIVA'
    : MODOS_ENRUTAMIENTO_PAGO.includes(raw.modo_enrutamiento)
      ? raw.modo_enrutamiento
      : seedMatch?.modo_enrutamiento || 'CUENTA_CORPORATIVA';

  const comisionNum = Number.isFinite(Number(raw.comision_porcentaje))
    ? round2(Math.max(0, Number(raw.comision_porcentaje)))
    : Number.isFinite(Number(raw.comision))
      ? round2(Math.max(0, Number(raw.comision)))
      : seedMatch?.comision_porcentaje || 0;

  const rawMap = raw.mapeo_sucursales ?? seedMatch?.mapeo_sucursales ?? {};
  const cleanMap = {};
  if (!esEfectivo && rawMap && typeof rawMap === 'object') {
    Object.entries(rawMap).forEach(([sucId, cuentaId]) => {
      if (cuentaId) cleanMap[String(sucId)] = String(cuentaId);
    });
  }

  const rawQrMap = raw.qr_por_sucursal ?? seedMatch?.qr_por_sucursal ?? {};
  const cleanQrMap = {};
  if (!esEfectivo && rawQrMap && typeof rawQrMap === 'object') {
    Object.entries(rawQrMap).forEach(([sucId, qrData]) => {
      if (typeof qrData === 'string' && qrData.trim()) {
        cleanQrMap[String(sucId)] = qrData;
      }
    });
  }

  const corpId = esEfectivo
    ? null
    : raw.cuenta_corporativa_id !== undefined
      ? (raw.cuenta_corporativa_id || null)
      : (seedMatch?.cuenta_corporativa_id ?? null);

  const tipo = inferTipoFromCodigo(codigo, raw.tipo || seedMatch?.tipo, esEfectivo);

  return {
    ...(seedMatch || {}),
    ...raw,
    id: String(raw.id || `mp-${Date.now()}`),
    nombre: String(raw.nombre || seedMatch?.nombre || 'Método de Pago').trim(),
    codigo,
    tipo,
    es_efectivo: esEfectivo,
    requiere_referencia: esEfectivo
      ? false
      : Boolean(raw.requiere_referencia ?? seedMatch?.requiere_referencia ?? false),
    comision_porcentaje: comisionNum,
    comision: String(comisionNum),
    disponible_en_pos: raw.disponible_en_pos !== undefined ? Boolean(raw.disponible_en_pos) : true,
    disponible_en_tesoreria:
      raw.disponible_en_tesoreria !== undefined ? Boolean(raw.disponible_en_tesoreria) : true,
    activo: raw.activo !== undefined ? Boolean(raw.activo) : true,
    modo_enrutamiento: modoRaw,
    cuenta_corporativa_id: corpId ? String(corpId) : null,
    mapeo_sucursales: cleanMap,
    qr_por_sucursal: cleanQrMap,
  };
};

export const normalizeMetodosPagoList = (list) => {
  if (!Array.isArray(list) || list.length === 0) {
    return DEFAULT_METODOS_PAGO.map((m) => normalizeMetodoPago(m));
  }
  return list.map((m) => normalizeMetodoPago(m));
};

/**
 * Resuelve de manera pura la cuenta financiera exacta a impactar para un método de pago y sede:
 * - Retorna `null` si el método está inactivo o es `CAJA_TURNO_ACTIVA` / `es_efectivo`
 *   (el efectivo ingresa primero a la sesión de caja y se consolida al cerrar turno).
 * - Si es `CUENTA_CORPORATIVA`, retorna la cuenta activa corporativa indicada en `cuenta_corporativa_id`.
 * - Si es `CUENTA_POR_SUCURSAL`, retorna la cuenta activa asignada en `mapeo_sucursales[sucursalId]`
 *   (de esa sede o corporativa) y, si la sede no tiene cuenta asignada o está inactiva, aplica
 *   fallback a `cuenta_corporativa_id` si es corporativa y está activa.
 */
export const resolveAccountForPaymentMethod = (
  metodoPago,
  sucursalId,
  cuentasFinancieras = [],
) => {
  if (!metodoPago || metodoPago.activo === false) return null;
  if (metodoPago.es_efectivo || metodoPago.modo_enrutamiento === 'CAJA_TURNO_ACTIVA') {
    return null;
  }

  const activas = (Array.isArray(cuentasFinancieras) ? cuentasFinancieras : []).filter(
    (c) => Boolean(c) && c.activa !== false,
  );
  if (activas.length === 0) return null;

  const findActive = (id) =>
    id ? activas.find((c) => String(c.id) === String(id)) || null : null;

  if (metodoPago.modo_enrutamiento === 'CUENTA_CORPORATIVA') {
    const corp = findActive(metodoPago.cuenta_corporativa_id);
    return corp && corp.es_corporativa ? corp : null;
  }

  if (metodoPago.modo_enrutamiento === 'CUENTA_POR_SUCURSAL') {
    const branchKey =
      sucursalId !== undefined && sucursalId !== null && sucursalId !== ''
        ? String(sucursalId)
        : '';
    const mappedId = branchKey ? metodoPago.mapeo_sucursales?.[branchKey] : null;
    const mappedAccount = findActive(mappedId);
    if (
      mappedAccount &&
      (mappedAccount.es_corporativa || sameBranch(mappedAccount.sucursal_id, branchKey))
    ) {
      return mappedAccount;
    }
    const fallbackCorp = findActive(metodoPago.cuenta_corporativa_id);
    return fallbackCorp && fallbackCorp.es_corporativa ? fallbackCorp : null;
  }

  return null;
};

/**
 * Resuelve la imagen QR correspondiente a un método de billetera electrónica y sucursal.
 * - En `CUENTA_POR_SUCURSAL`, prioriza `qr_por_sucursal[sucursalId]` y usa `qrPath` como respaldo.
 * - En otros modos, retorna `qrPath` o `null`.
 */
export const resolveQrForPaymentMethod = (metodoPago, sucursalId) => {
  if (!metodoPago) return null;
  if (metodoPago.modo_enrutamiento === 'CUENTA_POR_SUCURSAL') {
    const branchKey =
      sucursalId !== undefined && sucursalId !== null && sucursalId !== ''
        ? String(sucursalId)
        : '';
    const branchQr = branchKey ? metodoPago.qr_por_sucursal?.[branchKey] : null;
    if (branchQr) return branchQr;
  }
  return metodoPago.qrPath || null;
};
