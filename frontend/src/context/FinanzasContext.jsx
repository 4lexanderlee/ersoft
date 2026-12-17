/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { logAuditAction } from '../data/simulatedAudit';
import { useAuth } from './AuthContext';
import { usePermission } from '../hooks/usePermission';
import {
  useCuentasFinancierasCatalogoQuery,
  useIamApiReady,
} from '../hooks/useIamQueries';
import {
  useCajaActivaQuery,
  useCajaSesionesQuery,
  usePosInvalidation,
  useVentasQuery,
} from '../hooks/usePosQueries';
import {
  useBalanceInicialQuery,
  useCuentasCobrarPagarQuery,
  useCuentasFinancierasQuery,
  useLiquidezQuery,
  useMovimientosTesoreriaQuery,
  useRendicionesQuery,
  useTesoreriaInvalidation,
} from '../hooks/useTesoreriaQueries';
import { isApiEnabled } from '../services/apiClient';
import posService, { isUuid } from '../services/posService';
import tesoreriaService, { adaptLiquidezFromApi } from '../services/tesoreriaService';
import { isOpenCashSession, findCashSession, canUseCashSession } from '../utils/cashSession';
import { todayLima } from '../utils/businessData';
import {
  STORAGE_KEYS, buildSeedLedger, createAccount, updateAccount, deleteAccount, applyMovement, applyTransfer,
  toggleConciliacion, calcularLiquidez, totalesPendientes, cuentaAtiendeSucursal,
  calcularEfectivoDepositable, normalizeMetodosPagoList, round2,
} from '../utils/treasuryLedger';

const FinanzasContext = createContext();

export const useFinanzas = () => {
  const context = useContext(FinanzasContext);
  if (!context) {
    throw new Error('useFinanzas debe ser utilizado dentro de un FinanzasProvider');
  }
  return context;
};

// ── Helpers de persistencia idénticos a InventarioContext ──────────────────────
const load = (key, fallback) => {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : fallback;
  } catch {
    return fallback;
  }
};

const save = (key, val) => {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    console.error(`Error guardando en ${key}:`, e);
  }
};

// ── Seguridad de Terminal y Detección de Dispositivo / IP (R7) ─────────────────
const FINGERPRINT_STORAGE_KEY = 'ersoft_terminal_fingerprint';

export const getTerminalFingerprint = () => {
  try {
    const stored = localStorage.getItem(FINGERPRINT_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.terminal_id) return { ...parsed, ip_detectada: null };
    }
  } catch (e) {
    console.error('Error cargando terminal fingerprint:', e);
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let browser = 'Chrome';
  if (ua.includes('Firefox')) browser = 'Firefox';
  else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Safari';
  else if (ua.includes('Edg')) browser = 'Edge';

  let os = 'Linux';
  if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Macintosh') || ua.includes('Mac OS')) os = 'macOS';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';

  const navegador_so = `${browser} / ${os}`;
  // La dirección se obtiene del servidor; nunca se inventa una IP.
  const ip_detectada = null;
  const randPart = Math.random().toString(36).substring(2, 7).toUpperCase();
  const terminal_id = `TERM-${randPart}`;

  const fp = {
    terminal_id,
    ip_detectada,
    navegador_so,
    fecha_creacion: new Date().toISOString()
  };
  try {
    localStorage.setItem(FINGERPRINT_STORAGE_KEY, JSON.stringify(fp));
  } catch (e) {
    console.error('Error guardando terminal fingerprint:', e);
  }
  return fp;
};

// ── Datos Iniciales Simulados: Balances Iniciales (RN-01) ──────────────────────
// Balance Inicial / Patrimonio NUNCA se registra como venta operativa.
const DEFAULT_BALANCES_INICIALES = [
  {
    id: 1,
    tipo: 'INVENTARIO_APERTURA', // 'CAPITAL_CAJA' | 'CAPITAL_BANCO' | 'INVENTARIO_APERTURA'
    concepto: 'Inventario Inicial de Apertura - Lote CAMPAÑA DE VERANO',
    monto: 18838.00,
    moneda: 'PEN',
    fecha: '2026-10-25',
    sucursal_id: '1',
    referencia: 'Lote CAMPAÑA DE VERANO (120 ítems)',
    usuario_registro: 'Alexander Lee (Master)'
  },
  {
    id: 2,
    tipo: 'CAPITAL_CAJA',
    concepto: 'Fondo Fijo Inicial para Apertura de Caja Chica',
    monto: 1500.00,
    moneda: 'PEN',
    fecha: '2026-10-25',
    sucursal_id: '1',
    referencia: 'Apertura Operativa Sede Principal',
    usuario_registro: 'Alexander Lee (Master)'
  },
  {
    id: 3,
    tipo: 'CAPITAL_BANCO',
    concepto: 'Aporte de Capital Social - Cuenta Corriente BCP',
    monto: 25000.00,
    moneda: 'PEN',
    fecha: '2026-10-25',
    sucursal_id: '1',
    referencia: 'Cta Cte BCP 194-1234567890-1-23',
    usuario_registro: 'Alexander Lee (Master)'
  },
  {
    id: 4,
    tipo: 'CAPITAL_CAJA',
    concepto: 'Fondo Inicial de Caja Chica Sede Norte',
    monto: 800.00,
    moneda: 'PEN',
    fecha: '2026-10-26',
    sucursal_id: '2',
    referencia: 'Apertura Operativa Sede Norte',
    usuario_registro: 'Juan Perez (Administrador)'
  }
];

// ── Datos Iniciales Simulados: Cuentas por Cobrar y Pagar (RN-03, RN-04) ──────
const DEFAULT_CUENTAS_COBRAR_PAGAR = [
  {
    id: 1,
    tipo: 'POR_COBRAR', // 'POR_COBRAR' | 'POR_PAGAR'
    cliente_proveedor_nombre: 'Juan Perez',
    tipo_documento: 'DNI',
    documento_identidad: '10000001',
    comprobante_referencia: 'B001-000120',
    concepto: 'Crédito a 15 días por compra de prendas verano',
    monto_total: 450.00,
    monto_pagado: 150.00,
    saldo_pendiente: 300.00,
    fecha_emision: '2026-10-20',
    fecha_vencimiento: '2026-11-04',
    sucursal_id: '1',
    estado: 'PARCIAL', // 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'VENCIDO'
    abonos: [
      {
        id: 101,
        fecha: '2026-10-27',
        monto: 150.00,
        metodo_pago: 'Efectivo',
        referencia: 'Recibo Caja A-01',
        usuario: 'Carlos Lopez (Cajero)'
      }
    ]
  },
  {
    id: 2,
    tipo: 'POR_COBRAR',
    cliente_proveedor_nombre: 'Constructora B EIRL',
    tipo_documento: 'RUC',
    documento_identidad: '20600000002',
    comprobante_referencia: 'F001-000045',
    concepto: 'Venta corporativa de uniformes y calzado de seguridad',
    monto_total: 2800.00,
    monto_pagado: 0.00,
    saldo_pendiente: 2800.00,
    fecha_emision: '2026-10-22',
    fecha_vencimiento: '2026-11-21',
    sucursal_id: '1',
    estado: 'PENDIENTE',
    abonos: []
  },
  {
    id: 3,
    tipo: 'POR_COBRAR',
    cliente_proveedor_nombre: 'Empresa A SAC',
    tipo_documento: 'RUC',
    documento_identidad: '20600000001',
    comprobante_referencia: 'F001-000030',
    concepto: 'Servicio técnico especializado y consumibles',
    monto_total: 1200.00,
    monto_pagado: 1200.00,
    saldo_pendiente: 0.00,
    fecha_emision: '2026-10-10',
    fecha_vencimiento: '2026-10-25',
    sucursal_id: '1',
    estado: 'PAGADO',
    abonos: [
      {
        id: 102,
        fecha: '2026-10-24',
        monto: 1200.00,
        metodo_pago: 'Transferencia BCP',
        referencia: 'Operación 7845129',
        usuario: 'Alexander Lee (Master)'
      }
    ]
  },
  {
    id: 4,
    tipo: 'POR_PAGAR',
    cliente_proveedor_nombre: 'Distribuidora Textil Lima SAC',
    tipo_documento: 'RUC',
    documento_identidad: '20555666777',
    comprobante_referencia: 'F002-0008921',
    concepto: 'Adquisición de telas e insumos confección lote verano',
    tiene_credito_fiscal_igv: true,
    monto_total: 3500.00,
    monto_pagado: 1000.00,
    saldo_pendiente: 2500.00,
    fecha_emision: '2026-10-15',
    fecha_vencimiento: '2026-11-15',
    sucursal_id: '1',
    estado: 'PARCIAL',
    abonos: [
      {
        id: 103,
        fecha: '2026-10-18',
        monto: 1000.00,
        metodo_pago: 'Transferencia BCP',
        referencia: 'Op. 8831024',
        usuario: 'Alexander Lee (Master)'
      }
    ]
  },
  {
    id: 5,
    tipo: 'POR_PAGAR',
    cliente_proveedor_nombre: 'Logística & Fletes del Perú SAC',
    tipo_documento: 'RUC',
    documento_identidad: '20444333222',
    comprobante_referencia: 'F001-0003310',
    concepto: 'Transporte interprovincial de mercadería Lima - Arequipa',
    tiene_credito_fiscal_igv: true,
    monto_total: 800.00,
    monto_pagado: 0.00,
    saldo_pendiente: 800.00,
    fecha_emision: '2026-10-24',
    fecha_vencimiento: '2026-11-08',
    sucursal_id: '3',
    estado: 'PENDIENTE',
    abonos: []
  }
];

// ── Datos Iniciales Simulados: Rendiciones de Gastos (RN-02, RN-03) ────────────
const DEFAULT_RENDICIONES_GASTOS = [
  {
    id: 1,
    categoria: 'ALQUILER', // 'ALQUILER' | 'LUZ_AGUA' | 'FLETE_TRANSPORTE' | 'INSUMOS_TIENDA' | 'OTROS'
    concepto: 'Pago mensual de alquiler de local comercial Sede Norte',
    monto: 2400.00,
    tiene_credito_fiscal_igv: true,
    subtotal_sin_igv: 2033.90, // RN-02: total / 1.18
    monto_igv: 366.10,         // RN-02: pasivo fiscal
    comprobante_referencia: 'F001-0004589 (Inmobiliaria Norte SAC)',
    usuario_responsable: 'Juan Perez',
    sucursal_id: '2',
    fecha_solicitud: '2026-10-28',
    fecha_resolucion: null,
    estado: 'PENDIENTE_APROBACION', // 'PENDIENTE_APROBACION' | 'APROBADO' | 'RECHAZADO'
    motivo_rechazo: '',
    observaciones: 'Pago correspondiente al mes de Noviembre 2026.'
  },
  {
    id: 2,
    categoria: 'FLETE_TRANSPORTE',
    concepto: 'Flete por traslado de mercadería Almacén Central a Sede Norte',
    monto: 350.00,
    tiene_credito_fiscal_igv: true,
    subtotal_sin_igv: 296.61,
    monto_igv: 53.39,
    comprobante_referencia: 'F005-0012 (Transportes Rápidos SAC)',
    usuario_responsable: 'Carlos Lopez',
    sucursal_id: '1',
    fecha_solicitud: '2026-10-27',
    fecha_resolucion: '2026-10-28',
    estado: 'APROBADO',
    usuario_aprobador: 'Alexander Lee (Master)',
    motivo_rechazo: '',
    observaciones: 'Aprobado de urgencia por abastecimiento de fin de semana.'
  },
  {
    id: 3,
    categoria: 'LUZ_AGUA',
    concepto: 'Servicio de energía eléctrica y agua Sede Principal',
    monto: 620.00,
    tiene_credito_fiscal_igv: true,
    subtotal_sin_igv: 525.42,
    monto_igv: 94.58,
    comprobante_referencia: 'Recibo Enel 8892110',
    usuario_responsable: 'Alexander Lee',
    sucursal_id: '1',
    fecha_solicitud: '2026-10-24',
    fecha_resolucion: '2026-10-25',
    estado: 'APROBADO',
    usuario_aprobador: 'Alexander Lee (Master)',
    motivo_rechazo: '',
    observaciones: 'Facturación regular de servicios básicos.'
  },
  {
    id: 4,
    categoria: 'INSUMOS_TIENDA',
    concepto: 'Compra de bolsas biodegradables y cinta de embalaje',
    monto: 180.00,
    tiene_credito_fiscal_igv: false,
    subtotal_sin_igv: 180.00,
    monto_igv: 0.00,
    comprobante_referencia: 'Ticket 44020 (Comercializadora El Sol)',
    usuario_responsable: 'Maria Gomez',
    sucursal_id: '3',
    fecha_solicitud: '2026-10-26',
    fecha_resolucion: '2026-10-26',
    estado: 'RECHAZADO',
    usuario_aprobador: 'Alexander Lee (Master)',
    motivo_rechazo: 'Ticket simple sin RUC, no permite deducción tributaria.',
    observaciones: 'Por favor solicitar factura con RUC de la empresa.'
  }
];

// ── Libro Mayor de Liquidez (cuentas financieras + Kardex de Tesorería) ─────────
const loadLedger = () => {
  const cuentas = load(STORAGE_KEYS.cuentas, null);
  const movimientos = load(STORAGE_KEYS.movimientos, null);
  if (Array.isArray(cuentas) && Array.isArray(movimientos)) return { cuentas, movimientos };
  const seed = buildSeedLedger(load('ersoft_balances_iniciales', DEFAULT_BALANCES_INICIALES));
  save(STORAGE_KEYS.cuentas, seed.cuentas);
  save(STORAGE_KEYS.movimientos, seed.movimientos);
  return seed;
};

export const FinanzasProvider = ({ children }) => {
  const { user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const requireAccess = (module, action, record) => {
    if (!can(module, action) || (!isGlobalScope && String(record?.sucursal_id ?? record?.sucursalId) !== String(effectiveSucursalId))) {
      throw new Error('No tienes permiso para esta operación o sucursal.');
    }
  };
  const [ownsPOSLock, setOwnsPOSLock] = useState(false);
  useEffect(() => {
    if (!user?.id || !navigator.locks) return;
    const controller = new AbortController();
    let release;
    navigator.locks.request(`ersoft-pos-user-${user.id}`, { signal: controller.signal }, async () => {
      setOwnsPOSLock(true);
      await new Promise(resolve => { release = resolve; });
      setOwnsPOSLock(false);
    }).catch(error => { if (error.name !== 'AbortError') console.error('No se pudo reservar la sesión POS', error); });
    return () => { controller.abort(); release?.(); };
  }, [user?.id]);
  const apiMode = isApiEnabled();
  const apiReady = useIamApiReady();
  const { onCajaMutated, onVentaMutated, onVentaSolVinculado } = usePosInvalidation();
  const {
    onBalanceInicialMutated,
    onCuentasFinancierasMutated,
    onTransferenciaOConciliacionMutated,
    onCxcCxpMutated,
    onRendicionMutated,
  } = useTesoreriaInvalidation();

  const canQueryCajaActiva = Boolean(
    can('caja', 'VER') || can('ventas_pos', 'ACCESO'),
  );
  const canQueryCajaSesiones = Boolean(can('caja', 'VER'));
  const canQueryVentas = Boolean(
    can('tbf', 'VER') || can('ventas_pos', 'ACCESO'),
  );
  const canQueryBalance = Boolean(can('tesoreria', 'VER_BALANCE_INICIAL'));
  const canQueryCuentasFin = Boolean(can('tesoreria', 'VER_CUENTAS_BANCOS'));
  const canQueryLiquidez = Boolean(
    can('tesoreria', 'VER_CUENTAS_BANCOS') || can('tesoreria', 'VER_CXC'),
  );
  const canQueryMovimientos = Boolean(can('tesoreria', 'VER_CUENTAS_BANCOS'));
  const canQueryCxcCxp = Boolean(
    can('tesoreria', 'VER_CXC') || can('tesoreria', 'VER_CXP'),
  );
  const canQueryRendiciones = Boolean(
    can('tesoreria', 'CREAR_RENDICION') || can('tesoreria', 'APROBAR_RENDICION'),
  );

  const [localVentas, setLocalVentas] = useState(() => load('ersoft_comprobantes', []));
  useEffect(() => {
    if (apiMode) return undefined;
    const sync = () => setLocalVentas(load('ersoft_comprobantes', []));
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
    };
  }, [apiMode]);

  // ── 0. Seguridad de Terminal y Detección de Dispositivo / IP (RN-07) ──
  const [realTerminal] = useState(() => getTerminalFingerprint());
  const [localCajaSesiones, setLocalCajaSesiones] = useState(() =>
    load('ersoft_caja_sesiones', []),
  );

  useEffect(() => {
    if (apiMode) return undefined;
    const syncCaja = () => setLocalCajaSesiones(load('ersoft_caja_sesiones', []));
    window.addEventListener('focus', syncCaja);
    window.addEventListener('storage', syncCaja);
    return () => {
      window.removeEventListener('focus', syncCaja);
      window.removeEventListener('storage', syncCaja);
    };
  }, [apiMode]);

  // Queries TanStack Query (activas solo cuando useIamApiReady() === true y rol autorizado)
  const cajaActivaQuery = useCajaActivaQuery(effectiveSucursalId, {
    enabled: canQueryCajaActiva,
  });
  const cajaSesionesContextQuery = useCajaSesionesQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryCajaSesiones },
  );
  const ventasContextQuery = useVentasQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryVentas },
  );
  const cuentasCatalogoQuery = useCuentasFinancierasCatalogoQuery();

  const cajaEstadoSede = apiMode ? (cajaActivaQuery.data || null) : null;

  const cajaSesiones = useMemo(() => {
    if (!apiMode) return localCajaSesiones;
    const byId = new Map();
    const openSede = Array.isArray(cajaEstadoSede?.sesiones_abiertas_sede)
      ? cajaEstadoSede.sesiones_abiertas_sede
      : [];
    openSede.forEach((s) => {
      if (s?.id) byId.set(String(s.id), s);
    });
    if (cajaEstadoSede?.sesion_activa?.id) {
      byId.set(String(cajaEstadoSede.sesion_activa.id), cajaEstadoSede.sesion_activa);
    }
    const listItems = Array.isArray(cajaSesionesContextQuery.data?.items)
      ? cajaSesionesContextQuery.data.items
      : [];
    listItems.forEach((s) => {
      if (s?.id && !byId.has(String(s.id))) {
        byId.set(String(s.id), s);
      }
    });
    return Array.from(byId.values());
  }, [apiMode, cajaEstadoSede, cajaSesionesContextQuery.data, localCajaSesiones]);

  const ventas = useMemo(() => {
    if (!apiMode) return localVentas;
    return Array.isArray(ventasContextQuery.data?.items)
      ? ventasContextQuery.data.items
      : [];
  }, [apiMode, localVentas, ventasContextQuery.data]);

  const currentBranchId = String(
    effectiveSucursalId ?? cajaEstadoSede?.sucursal_id ?? user?.sucursal_id ?? user?.sucursalId ?? '1',
  );

  const getActiveCajaByBranch = useCallback(
    (branchId, u = user) => {
      const targetBranch = String(branchId ?? currentBranchId);
      if (apiMode && cajaEstadoSede?.sesion_activa) {
        const active = cajaEstadoSede.sesion_activa;
        const matchesUser =
          !u?.id || String(active.usuario_id ?? active.usuarioId) === String(u.id);
        const matchesBranch =
          !branchId || String(active.sucursal_id ?? active.sucursalId) === targetBranch;
        if (isOpenCashSession(active) && matchesUser && matchesBranch) {
          return active;
        }
      }
      return findCashSession(cajaSesiones, targetBranch, u?.id);
    },
    [apiMode, cajaEstadoSede, cajaSesiones, currentBranchId, user],
  );

  const activeBranchCajaSesion = getActiveCajaByBranch(currentBranchId, user);

  const activeTerminal = useMemo(
    () => ({
      ...realTerminal,
      ip_detectada:
        activeBranchCajaSesion?.ip_apertura
        || activeBranchCajaSesion?.ip_detectada
        || realTerminal.ip_detectada
        || null,
    }),
    [activeBranchCajaSesion, realTerminal],
  );

  const hasPosSalePerm = Boolean(
    can('ventas_pos', 'ACCESO')
      && (can('ventas_pos', 'VENDER_CONTADO') || can('ventas_pos', 'VENDER_CREDITO')),
  );

  const isCajaBlockedForCurrentUser = useCallback(
    (branchId, u = user) => {
      const session = getActiveCajaByBranch(branchId, u);
      if (!session) return { blocked: false, noSession: true };
      const terminalMismatch = Boolean(
        session.terminal_id
          && activeTerminal?.terminal_id
          && session.terminal_id !== activeTerminal.terminal_id,
      );
      const lockBlocked = typeof navigator !== 'undefined' && navigator.locks ? !ownsPOSLock : false;
      const sessionBlockedState =
        String(session.estado || '').toUpperCase() === 'BLOQUEADA';
      return {
        blocked:
          sessionBlockedState
          || lockBlocked
          || terminalMismatch
          || !canUseCashSession(session, u, activeTerminal, branchId),
      };
    },
    [activeTerminal, getActiveCajaByBranch, ownsPOSLock, user],
  );

  const isTerminalBlocked = Boolean(
    activeBranchCajaSesion && isCajaBlockedForCurrentUser(currentBranchId, user).blocked,
  );
  const canOperatePOS = Boolean(
    hasPosSalePerm && activeBranchCajaSesion && !isTerminalBlocked,
  );

  const assertCanOperatePOS = (branchId, u = user) => {
    const sourceSessions = apiMode
      ? cajaSesiones
      : load('ersoft_caja_sesiones', []);
    const session = apiMode
      ? getActiveCajaByBranch(branchId, u) || findCashSession(sourceSessions, branchId, u?.id)
      : findCashSession(sourceSessions, branchId, u?.id);
    if (!session) {
      throw new Error('Abre tu turno de caja antes de realizar una venta.');
    }
    const lockOk = typeof navigator !== 'undefined' && navigator.locks ? ownsPOSLock : true;
    if (
      !hasPosSalePerm
      || !lockOk
      || !canUseCashSession(session, u, activeTerminal, branchId)
    ) {
      throw new Error(
        'Abre tu caja en esta terminal y cierra la otra pestaña operativa antes de vender.',
      );
    }
    return session;
  };

  const syncCajaSessions = useCallback(() => {
    if (apiMode && apiReady) {
      return Promise.all([
        canQueryCajaActiva ? cajaActivaQuery.refetch() : Promise.resolve(),
        canQueryCajaSesiones ? cajaSesionesContextQuery.refetch() : Promise.resolve(),
      ]);
    }
    setLocalCajaSesiones(load('ersoft_caja_sesiones', []));
    return Promise.resolve();
  }, [
    apiMode,
    apiReady,
    cajaActivaQuery,
    cajaSesionesContextQuery,
    canQueryCajaActiva,
    canQueryCajaSesiones,
  ]);

  // ── Wrappers API de Caja y Ventas (Etapa 4B) ──
  const abrirCajaSesionApi = useCallback(
    async (input = {}) => {
      const created = await posService.abrirCajaSesion(
        {
          ...input,
          terminal_id: input.terminal_id || activeTerminal.terminal_id,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onCajaMutated();
      return created;
    },
    [activeTerminal.terminal_id, onCajaMutated],
  );

  const registrarMovimientoCajaApi = useCallback(
    async (sesionId, input = {}) => {
      const updated = await posService.registrarMovimientoCaja(
        sesionId,
        {
          ...input,
          terminal_id: input.terminal_id || activeTerminal.terminal_id,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onCajaMutated();
      return updated;
    },
    [activeTerminal.terminal_id, onCajaMutated],
  );

  const cerrarCajaSesionApi = useCallback(
    async (sesionId, input = {}) => {
      const closed = await posService.cerrarCajaSesion(
        sesionId,
        {
          ...input,
          terminal_id: input.terminal_id || activeTerminal.terminal_id,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onCajaMutated();
      return closed;
    },
    [activeTerminal.terminal_id, onCajaMutated],
  );

  const desbloquearCajaSesionApi = useCallback(
    async (sesionId, input = {}) => {
      const unlocked = await posService.desbloquearCajaSesion(
        sesionId,
        {
          accion: input.accion || 'LIBERAR_TERMINAL',
          motivo:
            input.motivo
            || 'Desbloqueo administrativo de terminal autorizado por rol MASTER',
          terminal_id: activeTerminal.terminal_id,
          nuevo_terminal_id:
            input.nuevo_terminal_id || activeTerminal.terminal_id,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onCajaMutated();
      return unlocked;
    },
    [activeTerminal.terminal_id, onCajaMutated],
  );

  const emitirVentaApi = useCallback(
    async (input = {}) => {
      const created = await posService.createVenta(
        {
          ...input,
          terminal_id: input.terminal_id || activeTerminal.terminal_id,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onVentaMutated();
      return created;
    },
    [activeTerminal.terminal_id, onVentaMutated],
  );

  const vincularSolVentaApi = useCallback(
    async (ventaId, comprobanteExternoSunat) => {
      const updated = await posService.vincularComprobanteSol(
        ventaId,
        comprobanteExternoSunat,
        { terminalId: activeTerminal.terminal_id },
      );
      await onVentaSolVinculado();
      return updated;
    },
    [activeTerminal.terminal_id, onVentaSolVinculado],
  );

  const anularVentaApi = useCallback(
    async (ventaId, motivoAnulacion) => {
      const updated = await posService.anularVenta(ventaId, motivoAnulacion, {
        terminalId: activeTerminal.terminal_id,
      });
      await onVentaMutated();
      return updated;
    },
    [activeTerminal.terminal_id, onVentaMutated],
  );

  // Desbloqueo forzado por MASTER (compatible con modo API y modo localStorage)
  const desbloquearTerminalMaster = async (sessionId, masterUser, options = {}) => {
    if (!can('caja', 'DESBLOQUEAR_TERMINAL')) {
      throw new Error('Solo MASTER puede desbloquear una terminal.');
    }

    if (apiMode && isUuid(sessionId)) {
      return desbloquearCajaSesionApi(sessionId, {
        accion: options.accion || 'LIBERAR_TERMINAL',
        motivo:
          options.motivo
          || `Desbloqueo autorizado por ${masterUser?.name || user?.name || 'MASTER'}`,
        nuevo_terminal_id: activeTerminal.terminal_id,
      });
    }

    const rawSessions = load('ersoft_caja_sesiones', []);
    let prev = null;
    let updated = null;

    const next = rawSessions.map((s) => {
      if (s.id === sessionId && isOpenCashSession(s)) {
        prev = { ...s };
        updated = {
          ...s,
          terminal_id: activeTerminal.terminal_id,
          ip_detectada: activeTerminal.ip_detectada,
          navegador_so: activeTerminal.navegador_so,
          desbloqueado_por_master: true,
          desbloqueado_fecha: new Date().toISOString(),
          desbloqueado_por: masterUser?.name || 'Alexander Lee (Master)',
        };
        return updated;
      }
      return s;
    });

    save('ersoft_caja_sesiones', next);
    setLocalCajaSesiones(next);

    logAuditAction({
      usuario: masterUser?.name || 'Alexander Lee (Master)',
      sucursalId: updated?.sucursalId || currentBranchId,
      modulo: 'CAJA',
      tipoAccion: 'EDITAR',
      descripcion: `Desbloqueo forzado de terminal en sesión de caja ${sessionId || updated?.id} por MASTER. Terminal anterior: ${prev?.terminal_id || 'N/A'} -> Nueva terminal autorizada: ${activeTerminal.terminal_id}`,
      datosPrevios: { terminal_id: prev?.terminal_id, ip_detectada: prev?.ip_detectada },
      datosNuevos: { terminal_id: activeTerminal.terminal_id, ip_detectada: activeTerminal.ip_detectada },
      ip: activeTerminal.ip_detectada,
    });

    return updated;
  };

  // ── 1. Balances Iniciales ──────────────────────────────────────────
  const [localBalancesIniciales, setLocalBalancesIniciales] = useState(() =>
    load('ersoft_balances_iniciales', DEFAULT_BALANCES_INICIALES)
  );

  // ── 2. Cuentas por Cobrar y por Pagar ──────────────────────────────
  const [localCuentasCobrarPagar, setLocalCuentasCobrarPagar] = useState(() =>
    load('ersoft_cuentas_cobrar_pagar', DEFAULT_CUENTAS_COBRAR_PAGAR)
  );

  // ── 3. Rendiciones de Gastos Operativos ────────────────────────────
  const [localRendicionesGastos, setLocalRendicionesGastos] = useState(() =>
    load('ersoft_rendiciones_gastos', DEFAULT_RENDICIONES_GASTOS)
  );

  // ── 4. Tesorería: Cuentas Financieras y Kardex de Tesorería ────────
  const [ledger, setLedger] = useState(() => loadLedger());

  // ── Queries TanStack Query de Tesorería (Etapa 5.2) ────────────────
  const balanceInicialQuery = useBalanceInicialQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryBalance },
  );
  const cuentasFinancierasQuery = useCuentasFinancierasQuery(
    { limit: 100, offset: 0, incluir_corporativas: true },
    { enabled: canQueryCuentasFin },
  );
  const movimientosTesoreriaQuery = useMovimientosTesoreriaQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryMovimientos },
  );
  const cuentasCobrarPagarQuery = useCuentasCobrarPagarQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryCxcCxp },
  );
  const rendicionesQuery = useRendicionesQuery(
    { limit: 100, offset: 0 },
    { enabled: canQueryRendiciones },
  );

  const balancesIniciales = useMemo(() => {
    if (!apiMode) return localBalancesIniciales;
    return Array.isArray(balanceInicialQuery.data?.items)
      ? balanceInicialQuery.data.items
      : [];
  }, [apiMode, balanceInicialQuery.data, localBalancesIniciales]);

  const cuentasFinancieras = useMemo(() => {
    if (!apiMode) return ledger.cuentas;
    return Array.isArray(cuentasFinancierasQuery.data?.items)
      ? cuentasFinancierasQuery.data.items
      : [];
  }, [apiMode, cuentasFinancierasQuery.data, ledger.cuentas]);

  const movimientosTesoreria = useMemo(() => {
    if (!apiMode) return ledger.movimientos;
    return Array.isArray(movimientosTesoreriaQuery.data?.items)
      ? movimientosTesoreriaQuery.data.items
      : [];
  }, [apiMode, movimientosTesoreriaQuery.data, ledger.movimientos]);

  const cuentasCobrarPagar = useMemo(() => {
    if (!apiMode) return localCuentasCobrarPagar;
    return Array.isArray(cuentasCobrarPagarQuery.data?.items)
      ? cuentasCobrarPagarQuery.data.items
      : [];
  }, [apiMode, cuentasCobrarPagarQuery.data, localCuentasCobrarPagar]);

  const rendicionesGastos = useMemo(() => {
    if (!apiMode) return localRendicionesGastos;
    return Array.isArray(rendicionesQuery.data?.items)
      ? rendicionesQuery.data.items
      : [];
  }, [apiMode, rendicionesQuery.data, localRendicionesGastos]);

  const liquidezScopeParams = useMemo(() => {
    if (!isGlobalScope && isUuid(effectiveSucursalId)) {
      return { sucursal_id: String(effectiveSucursalId), incluir_corporativas: true };
    }
    return { incluir_corporativas: true };
  }, [isGlobalScope, effectiveSucursalId]);

  const liquidezQuery = useLiquidezQuery(liquidezScopeParams, {
    enabled: canQueryLiquidez,
    cuentas: cuentasFinancieras,
  });

  const commitLedger = (next) => {
    save(STORAGE_KEYS.cuentas, next.cuentas);
    save(STORAGE_KEYS.movimientos, next.movimientos);
    setLedger(next);
  };

  const ledgerCtx = () => ({
    usuario_id: user?.id ?? null,
    usuario_nombre: user?.name || user?.username || 'Usuario',
    now: new Date().toISOString(),
  });

  const auditTesoreria = ({ tipoAccion, descripcion, sucursalId, datosPrevios = null, datosNuevos = {} }) => logAuditAction({
    usuario: user?.name || user?.username || 'Usuario',
    sucursalId: sucursalId ?? '1',
    modulo: 'TESORERIA',
    tipoAccion,
    descripcion,
    datosPrevios,
    datosNuevos,
  });

  const canGestionarCuentas = () =>
    Boolean(
      can('tesoreria', 'GESTIONAR_CUENTAS_SEDE')
      || can('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS'),
    );

  const requireCuentaAccess = (action, cuenta) => {
    const allowed =
      action === 'TRANSFERIR'
        ? can('tesoreria', 'TRANSFERIR_FONDOS')
        : action === 'CONCILIAR'
          ? can('tesoreria', 'CONCILIAR_MOVIMIENTOS')
          : cuenta?.es_corporativa
            ? can('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS')
            : canGestionarCuentas();
    if (!allowed) throw new Error('No tienes permiso para esta operación de tesorería.');
    if (!isGlobalScope && (cuenta?.es_corporativa || String(cuenta?.sucursal_id) !== String(effectiveSucursalId))) {
      throw new Error('Solo puedes operar cuentas de tu sucursal.');
    }
  };

  const isCuentaVinculadaMetodoTesoreria = (cuentaId, sucursalId) => {
    if (!cuentaId) return false;
    const metodos = normalizeMetodosPagoList(load('ersoft_metodos_pago', null));
    return metodos.some((m) => {
      if (!m.activo || !m.disponible_en_tesoreria || m.es_efectivo) return false;
      if (String(m.cuenta_corporativa_id) === String(cuentaId)) return true;
      const mapped = sucursalId != null ? m.mapeo_sucursales?.[String(sucursalId)] : null;
      return mapped ? String(mapped) === String(cuentaId) : false;
    });
  };

  /**
   * Cuentas financieras con UUID reales desde `/api/v1/catalogos-base/cuentas-financieras`
   * para operaciones de POS y consolidación de cierre de Caja en modo API (con fallback a ledger local).
   */
  const cuentasFinancierasPos = useMemo(() => {
    if (
      apiMode
      && Array.isArray(cuentasCatalogoQuery.data)
      && cuentasCatalogoQuery.data.length > 0
    ) {
      return cuentasCatalogoQuery.data.map((c) => ({
        ...c,
        id: String(c.id),
        sucursal_id: c.sucursal_id ? String(c.sucursal_id) : null,
        moneda: String(c.moneda || 'PEN').trim().toUpperCase(),
        saldo_actual: Number(c.saldo_actual ?? 0),
        es_corporativa: Boolean(c.es_corporativa),
        activa: c.activa !== false,
      }));
    }
    return ledger.cuentas;
  }, [apiMode, cuentasCatalogoQuery.data, ledger.cuentas]);

  /** Cuentas activas que pueden atender un documento de la sucursal (y moneda) indicadas (Tesorería Etapa 5). */
  const getCuentasDisponibles = useCallback((sucursalId, moneda = 'PEN') => {
    const source = apiMode
      ? (cuentasFinancieras.length > 0 ? cuentasFinancieras : cuentasFinancierasPos)
      : ledger.cuentas;
    return source.filter((c) => c.moneda === moneda && Boolean(c.activa) && (
      cuentaAtiendeSucursal(c, sucursalId, isGlobalScope)
      || (c.es_corporativa && (apiMode || isCuentaVinculadaMetodoTesoreria(c.id, sucursalId)))
    ));
  }, [apiMode, cuentasFinancieras, cuentasFinancierasPos, ledger.cuentas, isGlobalScope]);

  const getCuentasDisponiblesPos = useCallback(
    (sucursalId, moneda = 'PEN') => {
      const targetMoneda = String(moneda || 'PEN').trim().toUpperCase();
      return cuentasFinancierasPos.filter(
        (c) =>
          Boolean(c)
          && c.activa !== false
          && String(c.moneda || 'PEN').toUpperCase() === targetMoneda
          && (Boolean(c.es_corporativa)
            || !sucursalId
            || String(c.sucursal_id) === String(sucursalId)),
      );
    },
    [cuentasFinancierasPos],
  );

  const crearCuentaFinanciera = async (data) => {
    if (!canGestionarCuentas()) throw new Error('No tienes permiso para crear cuentas financieras.');
    const payload = { ...data };
    if (payload.es_corporativa && !can('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS')) {
      throw new Error('Solo MASTER puede crear cuentas corporativas.');
    }
    if (!isGlobalScope) {
      if (payload.es_corporativa) throw new Error('Solo MASTER puede crear cuentas corporativas.');
      payload.sucursal_id = effectiveSucursalId;
    }
    if (apiMode) {
      const created = await tesoreriaService.createCuentaFinanciera(payload);
      await onCuentasFinancierasMutated();
      return created;
    }
    const current = loadLedger();
    const result = createAccount(current, payload, ledgerCtx());
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'CREAR',
      sucursalId: result.cuenta.sucursal_id ?? '1',
      descripcion: `Creación de cuenta financiera ${result.cuenta.nombre} (${result.cuenta.tipo_cuenta}) con saldo inicial ${result.cuenta.saldo_inicial.toFixed(2)} ${result.cuenta.moneda}${result.cuenta.es_corporativa ? ' [Corporativa]' : ''}`,
      datosNuevos: result.cuenta,
    });
    return result.cuenta;
  };

  const actualizarCuentaFinanciera = async (id, patch) => {
    if (apiMode) {
      const existing = cuentasFinancieras.find((c) => String(c.id) === String(id)) || null;
      requireCuentaAccess('CREAR', existing);
      const updated = await tesoreriaService.updateCuentaFinanciera(id, patch, { existing });
      await onCuentasFinancierasMutated();
      return updated;
    }
    const current = loadLedger();
    const existing = current.cuentas.find((c) => String(c.id) === String(id));
    requireCuentaAccess('CREAR', existing);
    const result = updateAccount(current, id, patch);
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'EDITAR',
      sucursalId: result.cuenta.sucursal_id ?? '1',
      descripcion: `Actualización de cuenta financiera ${result.cuenta.nombre}${patch.activa === undefined ? '' : ` (${result.cuenta.activa ? 'activada' : 'desactivada'})`}`,
      datosPrevios: result.previa,
      datosNuevos: result.cuenta,
    });
    return result.cuenta;
  };

  const eliminarCuentaFinanciera = async (id) => {
    if (apiMode) {
      const existing = cuentasFinancieras.find((c) => String(c.id) === String(id)) || null;
      requireCuentaAccess('CREAR', existing);
      const res = await tesoreriaService.deleteCuentaFinanciera(id);
      await onCuentasFinancierasMutated();
      return res;
    }
    const current = loadLedger();
    const existing = current.cuentas.find((c) => String(c.id) === String(id));
    requireCuentaAccess('CREAR', existing);
    const result = deleteAccount(current, id);
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'ELIMINAR',
      sucursalId: result.eliminada.sucursal_id ?? '1',
      descripcion: `Eliminación de cuenta financiera ${result.eliminada.nombre} (${result.eliminada.tipo_cuenta}) con saldo 0.00 ${result.eliminada.moneda}`,
      datosPrevios: result.eliminada,
    });
    return result.eliminada;
  };

  /**
   * Registra un movimiento en el Kardex de Tesorería (saldo anterior/posterior, bloqueo de sobregiro y auditoría).
   * Lo invocan CxC, CxP, Rendiciones y Caja; el alcance de sucursal se valida contra la cuenta.
   */
  const registrarMovimientoTesoreria = (input) => {
    const current = loadLedger();
    const cuenta = current.cuentas.find((c) => String(c.id) === String(input.cuenta_id));
    if (!cuenta) throw new Error('La cuenta financiera no existe.');
    if (!isGlobalScope && !cuentaAtiendeSucursal(cuenta, effectiveSucursalId, false)) {
      throw new Error('Solo puedes operar cuentas de tu sucursal.');
    }
    const result = applyMovement(current, input, ledgerCtx());
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'CREAR',
      sucursalId: result.movimiento.sucursal_id ?? '1',
      descripcion: `Movimiento de tesorería ${result.movimiento.tipo} por ${result.movimiento.monto.toFixed(2)} en ${cuenta.nombre} (${result.movimiento.origen_modulo} ${result.movimiento.referencia_documento}). Saldo: ${result.movimiento.saldo_anterior.toFixed(2)} → ${result.movimiento.saldo_posterior.toFixed(2)}`,
      datosNuevos: result.movimiento,
    });
    return result.movimiento;
  };

  /**
   * Registra automáticamente el ingreso de una venta POS (contado o adelanto inicial de crédito)
   * cuando el método de pago enruta a una cuenta corporativa o de sucursal (`origen_modulo: 'VENTA'`).
   * Si es efectivo (`CAJA_TURNO_ACTIVA`), no toca tesorería aquí para evitar duplicar el arqueo de caja.
   */
  const registrarCobroVentaPOS = ({
    cuenta_id,
    monto,
    referencia_documento,
    sucursal_id,
    concepto,
  }) => {
    if (!can('ventas_caja', 'CREAR')) {
      throw new Error('No tienes permiso para registrar cobros de venta.');
    }
    const importe = round2(monto);
    if (!Number.isFinite(importe) || importe <= 0 || !cuenta_id) return null;

    const current = loadLedger();
    const cuenta = current.cuentas.find((c) => String(c.id) === String(cuenta_id));
    if (!cuenta || !cuenta.activa || cuenta.moneda !== 'PEN') return null;
    if (!cuenta.es_corporativa && String(cuenta.sucursal_id) !== String(sucursal_id)) {
      return null;
    }

    if (
      referencia_documento &&
      current.movimientos.some(
        (m) =>
          m.origen_modulo === 'VENTA' &&
          String(m.referencia_documento) === String(referencia_documento) &&
          String(m.cuenta_id) === String(cuenta.id),
      )
    ) {
      return null;
    }

    const result = applyMovement(
      current,
      {
        cuenta_id: cuenta.id,
        tipo: 'INGRESO',
        monto: importe,
        origen_modulo: 'VENTA',
        referencia_documento: String(referencia_documento || ''),
        concepto: concepto || `Cobro POS ${referencia_documento}`,
        sucursal_id: String(sucursal_id || '1'),
      },
      ledgerCtx(),
    );
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'CREAR',
      sucursalId: String(sucursal_id || '1'),
      descripcion: `Ingreso automático POS ${referencia_documento} por ${result.movimiento.monto.toFixed(2)} ${cuenta.moneda} en ${cuenta.nombre}. Saldo: ${result.movimiento.saldo_anterior.toFixed(2)} → ${result.movimiento.saldo_posterior.toFixed(2)}`,
      datosNuevos: result.movimiento,
    });
    return result.movimiento;
  };

  const registrarTransferenciaInterna = async (input) => {
    if (apiMode) {
      const origen = cuentasFinancieras.find((c) => String(c.id) === String(input.cuenta_origen_id));
      const destino = cuentasFinancieras.find((c) => String(c.id) === String(input.cuenta_destino_id));
      if (!origen || !destino) throw new Error('Selecciona las cuentas de origen y destino.');
      requireCuentaAccess('TRANSFERIR', origen);
      requireCuentaAccess('TRANSFERIR', destino);
      const res = await tesoreriaService.createTransferencia(input);
      await onTransferenciaOConciliacionMutated();
      return res;
    }
    const current = loadLedger();
    const origen = current.cuentas.find((c) => String(c.id) === String(input.cuenta_origen_id));
    const destino = current.cuentas.find((c) => String(c.id) === String(input.cuenta_destino_id));
    if (!origen || !destino) throw new Error('Selecciona las cuentas de origen y destino.');
    requireCuentaAccess('TRANSFERIR', origen);
    requireCuentaAccess('TRANSFERIR', destino);
    const result = applyTransfer(current, input, ledgerCtx());
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'CREAR',
      sucursalId: origen.sucursal_id ?? '1',
      descripcion: `Transferencia interna ${result.transferencia_ref_id}: ${result.salida.monto.toFixed(2)} ${origen.moneda} de ${origen.nombre} a ${destino.nombre}`,
      datosPrevios: { origen_saldo: result.salida.saldo_anterior, destino_saldo: result.entrada.saldo_anterior },
      datosNuevos: { transferencia_ref_id: result.transferencia_ref_id, salida: result.salida, entrada: result.entrada },
    });
    return result;
  };

  const toggleConciliacionMovimiento = async (movimientoId) => {
    if (apiMode) {
      const movimiento = movimientosTesoreria.find((m) => String(m.id) === String(movimientoId));
      const cuenta = cuentasFinancieras.find((c) => String(c.id) === String(movimiento?.cuenta_id));
      requireCuentaAccess('CONCILIAR', cuenta);
      const siguienteEstado =
        String(movimiento?.estado_conciliacion || 'POR_CONCILIAR').toUpperCase() === 'CONCILIADO'
          ? 'POR_CONCILIAR'
          : 'CONCILIADO';
      const updated = await tesoreriaService.conciliarMovimientoTesoreria(movimientoId, siguienteEstado);
      await onTransferenciaOConciliacionMutated();
      return updated;
    }
    const current = loadLedger();
    const movimiento = current.movimientos.find((m) => String(m.id) === String(movimientoId));
    const cuenta = current.cuentas.find((c) => String(c.id) === String(movimiento?.cuenta_id));
    requireCuentaAccess('CONCILIAR', cuenta);
    const result = toggleConciliacion(current, movimientoId);
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'EDITAR',
      sucursalId: result.movimiento.sucursal_id ?? '1',
      descripcion: `Conciliación del movimiento ${result.movimiento.id}: ${result.previo.estado_conciliacion} → ${result.movimiento.estado_conciliacion}`,
      datosPrevios: { estado_conciliacion: result.previo.estado_conciliacion },
      datosNuevos: { estado_conciliacion: result.movimiento.estado_conciliacion },
    });
    return result.movimiento;
  };

  /**
   * Cierre de caja: traslada el efectivo arqueado aún no acreditado a una cuenta, sin duplicar
   * cobros/pagos que ya impactaron una cuenta durante el turno.
   */
  const registrarDepositoCierreCaja = ({ cuenta_id, monto, caja_sesion_id, sucursal_id, monto_fisico, monto_apertura = 0 }) => {
    const current = loadLedger();
    if (current.movimientos.some((m) => m.origen_modulo === 'CAJA' && m.caja_sesion_id === caja_sesion_id)) {
      throw new Error('El efectivo de este turno ya fue depositado.');
    }
    const cuenta = current.cuentas.find((c) => String(c.id) === String(cuenta_id));
    if (!cuenta || !cuentaAtiendeSucursal(cuenta, sucursal_id, isGlobalScope)) throw new Error('Selecciona una cuenta válida para depositar.');
    const maximo = calcularEfectivoDepositable({ montoFisico: monto_fisico, montoApertura: monto_apertura, movimientos: current.movimientos, cajaSesionId: caja_sesion_id });
    const importe = round2(monto);
    if (importe > maximo + 0.001) throw new Error(`El depósito excede el efectivo disponible de cierre (${maximo.toFixed(2)}).`);
    const result = applyMovement(current, {
      cuenta_id, tipo: 'INGRESO', monto: importe, origen_modulo: 'CAJA',
      referencia_documento: caja_sesion_id, caja_sesion_id, sucursal_id: String(sucursal_id),
      concepto: `Depósito de efectivo de cierre de caja ${caja_sesion_id}`,
    }, ledgerCtx());
    commitLedger(result.state);
    auditTesoreria({
      tipoAccion: 'CREAR',
      sucursalId: sucursal_id,
      descripcion: `Depósito de cierre de caja ${caja_sesion_id} por ${importe.toFixed(2)} en ${cuenta.nombre}`,
      datosNuevos: result.movimiento,
    });
    return result.movimiento;
  };

  const calcularLiquidezAlcance = (sucursalId = null) => calcularLiquidez(
    cuentasFinancieras, sucursalId, totalesPendientes(cuentasCobrarPagar, sucursalId),
  );

  const scopeSucursalId = isGlobalScope ? null : String(effectiveSucursalId ?? '');
  const liquidez = useMemo(() => {
    if (apiMode && liquidezQuery.data) {
      return adaptLiquidezFromApi(liquidezQuery.data, cuentasFinancieras);
    }
    return calcularLiquidez(
      cuentasFinancieras,
      scopeSucursalId,
      totalesPendientes(cuentasCobrarPagar, scopeSucursalId),
    );
  }, [apiMode, liquidezQuery.data, cuentasFinancieras, cuentasCobrarPagar, scopeSucursalId]);

  // ── Balance Inicial CRUD ────────────────────────────────────────────
  const addBalanceInicial = async (balanceData) => {
    requireAccess('tesoreria', 'EDITAR_BALANCE_INICIAL', balanceData);
    if (!Number.isFinite(Number(balanceData.monto)) || Number(balanceData.monto) < 0) throw new Error('Monto inicial inválido.');
    if (apiMode) {
      const created = await tesoreriaService.createBalanceInicial(balanceData);
      await onBalanceInicialMutated();
      return created;
    }
    if (localBalancesIniciales.some(b => b.tipo === balanceData.tipo && String(b.sucursal_id) === String(balanceData.sucursal_id))) throw new Error('Ya existe un asiento inicial de este tipo en la sucursal.');
    const nuevoBalance = {
      ...balanceData,
      id: Date.now(),
      fecha: balanceData.fecha || new Date().toISOString().split('T')[0],
      moneda: balanceData.moneda || 'PEN',
      monto: parseFloat(balanceData.monto) || 0
    };
    const updated = [nuevoBalance, ...localBalancesIniciales];
    setLocalBalancesIniciales(updated);
    save('ersoft_balances_iniciales', updated);

    logAuditAction({
      usuario: nuevoBalance.usuario_registro || 'Usuario Actual',
      sucursalId: nuevoBalance.sucursal_id || '1',
      modulo: 'FINANZAS',
      tipoAccion: 'CREAR',
      descripcion: `Registro de Balance Inicial tipo ${nuevoBalance.tipo} por S/ ${nuevoBalance.monto.toFixed(2)}: ${nuevoBalance.concepto}`,
      datosNuevos: nuevoBalance
    });

    return nuevoBalance;
  };

  const updateBalanceInicial = async (id, data) => {
    const current = balancesIniciales.find(row => String(row.id) === String(id));
    requireAccess('tesoreria', 'EDITAR_BALANCE_INICIAL', current);
    requireAccess('tesoreria', 'EDITAR_BALANCE_INICIAL', { ...current, ...data });
    if (apiMode) {
      const updated = await tesoreriaService.updateBalanceInicial(id, data, { existing: current });
      await onBalanceInicialMutated();
      return updated;
    }
    let prevItem = null;
    let nextItem = null;
    const updated = localBalancesIniciales.map((b) => {
      if (b.id === id) {
        prevItem = b;
        nextItem = { ...b, ...data, monto: data.monto !== undefined ? parseFloat(data.monto) : b.monto };
        return nextItem;
      }
      return b;
    });
    setLocalBalancesIniciales(updated);
    save('ersoft_balances_iniciales', updated);

    if (prevItem && nextItem) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: nextItem.sucursal_id || '1',
        modulo: 'FINANZAS',
        tipoAccion: 'EDITAR',
        descripcion: `Actualización de Balance Inicial #${id} (${nextItem.tipo})`,
        datosPrevios: prevItem,
        datosNuevos: nextItem
      });
    }
    return nextItem;
  };

  const deleteBalanceInicial = async (id) => {
    const itemToDelete = balancesIniciales.find((b) => String(b.id) === String(id));
    requireAccess('tesoreria', 'EDITAR_BALANCE_INICIAL', itemToDelete);
    if (apiMode) {
      const res = await tesoreriaService.deleteBalanceInicial(id);
      await onBalanceInicialMutated();
      return res;
    }
    const updated = localBalancesIniciales.filter((b) => b.id !== id);
    setLocalBalancesIniciales(updated);
    save('ersoft_balances_iniciales', updated);

    if (itemToDelete) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: itemToDelete.sucursal_id || '1',
        modulo: 'FINANZAS',
        tipoAccion: 'ELIMINAR',
        descripcion: `Eliminación de Balance Inicial #${id} (${itemToDelete.tipo}) por S/ ${itemToDelete.monto}`,
        datosPrevios: itemToDelete
      });
    }
    return itemToDelete;
  };

  // ── Cuentas por Cobrar y Pagar CRUD y Abonos ─────────────────────────
  const addCuenta = async (cuentaData) => {
    requireAccess(
      cuentaData.tipo === 'POR_PAGAR' ? 'tesoreria' : 'ventas_pos',
      cuentaData.tipo === 'POR_PAGAR' ? 'CREAR_CXP' : 'VENDER_CREDITO',
      cuentaData,
    );
    const montoTotal = parseFloat(cuentaData.monto_total) || 0;
    const montoPagado = parseFloat(cuentaData.monto_pagado) || 0;

    if (apiMode && cuentaData.tipo === 'POR_PAGAR') {
      const created = await tesoreriaService.createCxP(cuentaData);
      const primerAbono = Array.isArray(cuentaData.abonos) ? cuentaData.abonos[0] : null;
      if (montoPagado > 0 && primerAbono) {
        const destinoFondos = cuentaData.adelanto_destino_fondos || primerAbono.destino_fondos || 'CUENTA_FINANCIERA';
        const cuentaFinId = cuentaData.adelanto_cuenta_financiera_id || primerAbono.cuenta_financiera_id || null;
        const activeSession = destinoFondos === 'CAJA_ACTIVA'
          ? getActiveCajaByBranch(cuentaData.sucursal_id || currentBranchId, user)
          : null;
        await tesoreriaService.registrarAbonoCuenta(
          created.id,
          {
            metodo_pago_id: cuentaData.adelanto_metodo_pago_id || primerAbono.metodo_pago_id,
            monto: montoPagado,
            destino_fondos: destinoFondos,
            cuenta_financiera_id: destinoFondos === 'CAJA_ACTIVA' ? null : cuentaFinId,
            caja_sesion_id: destinoFondos === 'CAJA_ACTIVA' ? (activeSession?.id || null) : null,
            referencia_documento: primerAbono.referencia || 'Pago adelantado inicial',
            concepto: `Adelanto inicial CxP ${created.cliente_proveedor_nombre}`,
          },
          { terminalId: activeTerminal.terminal_id },
        );
      }
      await onCxcCxpMutated();
      return created;
    }

    const saldoPendiente = Math.max(0, montoTotal - montoPagado);
    let estado = cuentaData.estado || 'PENDIENTE';
    if (saldoPendiente === 0) estado = 'PAGADO';
    else if (montoPagado > 0) estado = 'PARCIAL';

    // Procesamiento atómico del adelanto inicial en CxP (si existe)
    let ledgerResultado = null;
    let cashSessionAdelanto = null;
    let abonosProcesados = cuentaData.abonos || [];

    if (cuentaData.tipo === 'POR_PAGAR' && montoPagado > 0 && abonosProcesados.length > 0) {
      const primerAbono = abonosProcesados[0];
      const destinoFondos = cuentaData.adelanto_destino_fondos
        || primerAbono.destino_fondos
        || (cuentaData.adelanto_cuenta_financiera_id || primerAbono.cuenta_financiera_id ? 'CUENTA_FINANCIERA' : 'CAJA_ACTIVA');
      const cuentaFinId = cuentaData.adelanto_cuenta_financiera_id || primerAbono.cuenta_financiera_id || null;

      if (destinoFondos === 'CAJA_ACTIVA') {
        cashSessionAdelanto = assertCanOperatePOS(cuentaData.sucursal_id || '1');
        if ((cuentaData.moneda || 'PEN') !== 'PEN') {
          throw new Error('La caja opera en PEN. Registra el adelanto en otra moneda desde una cuenta financiera.');
        }
        abonosProcesados = [{
          ...primerAbono,
          caja_id: cashSessionAdelanto.id,
          destino_fondos: 'CAJA_ACTIVA',
          cuenta_financiera_id: null,
          movimiento_tesoreria_id: null,
        }, ...abonosProcesados.slice(1)];
      } else {
        const ledgerActual = loadLedger();
        const cuentaFin = ledgerActual.cuentas.find((c) => String(c.id) === String(cuentaFinId));
        if (!cuentaFin || !cuentaFin.activa) {
          throw new Error('Selecciona una cuenta financiera activa para el adelanto.');
        }
        const habilitadaPorMetodo = Boolean(cuentaFin.activa) && cuentaFin.es_corporativa;
        if (!cuentaAtiendeSucursal(cuentaFin, cuentaData.sucursal_id || '1', isGlobalScope) && !habilitadaPorMetodo) {
          throw new Error('La cuenta financiera no corresponde a la sucursal del documento.');
        }
        if (cuentaFin.moneda !== (cuentaData.moneda || 'PEN')) {
          throw new Error('La cuenta financiera debe tener la misma moneda del documento.');
        }
        ledgerResultado = applyMovement(ledgerActual, {
          cuenta_id: cuentaFin.id,
          tipo: 'EGRESO',
          monto: montoPagado,
          origen_modulo: 'CXP',
          referencia_documento: cuentaData.comprobante_referencia || '',
          concepto: `Adelanto CxP ${cuentaData.cliente_proveedor_nombre || ''} (${primerAbono.metodo_pago || 'Transferencia'})`,
          sucursal_id: String(cuentaData.sucursal_id || '1'),
        }, { ...ledgerCtx(), usuario_nombre: primerAbono.usuario || ledgerCtx().usuario_nombre });

        abonosProcesados = [{
          ...primerAbono,
          destino_fondos: 'CUENTA_FINANCIERA',
          cuenta_financiera_id: cuentaFin.id,
          movimiento_tesoreria_id: ledgerResultado.movimiento.id,
        }, ...abonosProcesados.slice(1)];
      }
    }

    const nuevaCuenta = {
      ...cuentaData,
      moneda: cuentaData.moneda || 'PEN',
      id: Date.now(),
      monto_total: montoTotal,
      monto_pagado: montoPagado,
      saldo_pendiente: saldoPendiente,
      fecha_emision: cuentaData.fecha_emision || new Date().toISOString().split('T')[0],
      estado,
      abonos: abonosProcesados
    };

    const updated = [nuevaCuenta, ...localCuentasCobrarPagar];
    setLocalCuentasCobrarPagar(updated);
    save('ersoft_cuentas_cobrar_pagar', updated);
    if (ledgerResultado) commitLedger(ledgerResultado.state);

    logAuditAction({
      usuario: 'Usuario Actual',
      sucursalId: nuevaCuenta.sucursal_id || '1',
      modulo: 'FINANZAS',
      tipoAccion: 'CREAR',
      descripcion: `Nueva cuenta ${nuevaCuenta.tipo} registrada para ${nuevaCuenta.cliente_proveedor_nombre} por S/ ${nuevaCuenta.monto_total.toFixed(2)}`,
      datosNuevos: nuevaCuenta
    });

    return nuevaCuenta;
  };

  const updateCuenta = (id, data) => {
    const current = cuentasCobrarPagar.find(row => row.id === id);
    const isScheduleChange = Object.keys(data).every(key => ['fecha_vencimiento', 'tarea_calendario_completada', 'responsable_calendario'].includes(key));
    requireAccess(isScheduleChange ? 'reprogramar_calendario' : 'rendiciones_cxc_cxp', 'EDITAR', current);
    if (!isScheduleChange) requireAccess('rendiciones_cxc_cxp', 'EDITAR', { ...current, ...data });
    let prevItem = null;
    let nextItem = null;
    const updated = localCuentasCobrarPagar.map((c) => {
      if (c.id === id) {
        prevItem = c;
        const total = data.monto_total !== undefined ? parseFloat(data.monto_total) : c.monto_total;
        const pagado = data.monto_pagado !== undefined ? parseFloat(data.monto_pagado) : c.monto_pagado;
        const saldo = Math.max(0, total - pagado);
        nextItem = {
          ...c,
          ...data,
          monto_total: total,
          monto_pagado: pagado,
          saldo_pendiente: saldo
        };
        return nextItem;
      }
      return c;
    });
    setLocalCuentasCobrarPagar(updated);
    save('ersoft_cuentas_cobrar_pagar', updated);

    if (prevItem && nextItem) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: nextItem.sucursal_id || '1',
        modulo: 'FINANZAS',
        tipoAccion: 'EDITAR',
        descripcion: `Actualización de cuenta ${nextItem.tipo} #${id} (${nextItem.cliente_proveedor_nombre})`,
        datosPrevios: prevItem,
        datosNuevos: nextItem
      });
    }
  };

  const deleteCuenta = (id) => {
    requireAccess('rendiciones_cxc_cxp', 'ANULAR', cuentasCobrarPagar.find(row => row.id === id));
    const itemToDelete = localCuentasCobrarPagar.find((c) => c.id === id);
    const updated = localCuentasCobrarPagar.filter((c) => c.id !== id);
    setLocalCuentasCobrarPagar(updated);
    save('ersoft_cuentas_cobrar_pagar', updated);

    if (itemToDelete) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: itemToDelete.sucursal_id || '1',
        modulo: 'FINANZAS',
        tipoAccion: 'ELIMINAR',
        descripcion: `Eliminación de cuenta ${itemToDelete.tipo} #${id} (${itemToDelete.cliente_proveedor_nombre})`,
        datosPrevios: itemToDelete
      });
    }
  };

  /**
   * Registrar un abono a una cuenta por cobrar o por pagar.
   * Actualiza montos y estado automáticamente e inserta evento de auditoría.
   */
  const registrarAbonoCuenta = async (
    cuentaId,
    {
      monto,
      metodoPago = 'Efectivo',
      metodoPagoId = null,
      referencia = '',
      usuario = 'Usuario',
      cuentaFinancieraId = null,
      destinoFondos = null,
      cajaSesionId = null,
    },
  ) => {
    if (apiMode) {
      const current = cuentasCobrarPagar.find((c) => String(c.id) === String(cuentaId));
      if (!current) throw new Error('La cuenta ya no existe.');
      requireAccess(
        'tesoreria',
        current.tipo === 'POR_COBRAR' ? 'COBRAR_CXC' : 'PAGAR_CXP',
        current,
      );
      const usaCaja = destinoFondos === 'CAJA_ACTIVA' || (metodoPago === 'Efectivo' && !cuentaFinancieraId);
      const activeSession = usaCaja
        ? (cajaSesionId ? { id: cajaSesionId } : getActiveCajaByBranch(current.sucursal_id, user))
        : null;
      const result = await tesoreriaService.registrarAbonoCuenta(
        cuentaId,
        {
          metodo_pago_id: metodoPagoId,
          monto,
          destino_fondos: usaCaja ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
          cuenta_financiera_id: usaCaja ? null : cuentaFinancieraId,
          caja_sesion_id: usaCaja ? (activeSession?.id || null) : null,
          referencia_documento: referencia,
          concepto: `${current.tipo === 'POR_COBRAR' ? 'Abono' : 'Pago'} ${current.cliente_proveedor_nombre} (${metodoPago})`,
        },
        { terminalId: activeTerminal.terminal_id },
      );
      await onCxcCxpMutated();
      return result.cuenta || result;
    }

    const freshAccounts = load('ersoft_cuentas_cobrar_pagar', localCuentasCobrarPagar);
    const current = freshAccounts.find(c => c.id === cuentaId);
    if (!current) throw new Error('La cuenta ya no existe.');
    requireAccess(
      'tesoreria',
      current.tipo === 'POR_COBRAR' ? 'COBRAR_CXC' : 'PAGAR_CXP',
      current,
    );
    if (current.estado === 'ANULADO' || Number(current.saldo_pendiente) <= 0) throw new Error('La cuenta está pagada o anulada.');
    const abonoMonto = Math.round(Number(monto) * 100) / 100;
    if (abonoMonto > Number(current.saldo_pendiente)) throw new Error('El abono excede el saldo actualizado.');
    if (!Number.isFinite(abonoMonto) || abonoMonto <= 0) {
      throw new Error('El monto del abono debe ser mayor a 0');
    }

    const usaCajaActiva = destinoFondos === 'CAJA_ACTIVA' || (metodoPago === 'Efectivo' && !cuentaFinancieraId);
    let cashSession = null;
    let cuentaFin = null;
    let ledgerResultado = null;

    if (usaCajaActiva) {
      // Caso A: Efectivo de Caja del Turno -> va a caja_id y NO duplica en movimientosTesoreria.
      cashSession = assertCanOperatePOS(current.sucursal_id);
      if (current.moneda && current.moneda !== 'PEN') {
        throw new Error('La caja opera en PEN. Registra el abono en otra moneda por cuenta financiera.');
      }
    } else {
      // Caso B: Cuenta financiera (de sucursal o corporativa, incluyendo bóveda/caja fuerte).
      const ledgerActual = loadLedger();
      cuentaFin = ledgerActual.cuentas.find((c) => String(c.id) === String(cuentaFinancieraId));
      if (!cuentaFin || !cuentaFin.activa) throw new Error('Selecciona la cuenta financiera activa del movimiento.');
      const habilitadaCorporativa = Boolean(cuentaFin.activa) && Boolean(cuentaFin.es_corporativa);
      if (!cuentaAtiendeSucursal(cuentaFin, current.sucursal_id, isGlobalScope) && !habilitadaCorporativa) {
        throw new Error('La cuenta financiera no corresponde a la sucursal del documento.');
      }
      if (cuentaFin.moneda !== (current.moneda || 'PEN')) throw new Error('La cuenta financiera debe tener la misma moneda del documento.');
      // Se valida el saldo ANTES de modificar la cuenta por cobrar/pagar (atomicidad).
      ledgerResultado = applyMovement(ledgerActual, {
        cuenta_id: cuentaFin.id,
        tipo: current.tipo === 'POR_COBRAR' ? 'INGRESO' : 'EGRESO',
        monto: abonoMonto,
        origen_modulo: current.tipo === 'POR_COBRAR' ? 'CXC' : 'CXP',
        referencia_documento: current.comprobante_referencia,
        concepto: `${current.tipo === 'POR_COBRAR' ? 'Abono' : 'Pago'} ${current.cliente_proveedor_nombre} (${metodoPago})`,
        sucursal_id: String(current.sucursal_id),
      }, { ...ledgerCtx(), usuario_nombre: usuario || ledgerCtx().usuario_nombre });
    }

    let prevCuenta = null;
    let nextCuenta = null;

    const updated = freshAccounts.map((c) => {
      if (c.id === cuentaId) {
        prevCuenta = { ...c };
        const nuevoPagado = parseFloat((Number(c.monto_pagado) + abonoMonto).toFixed(2));
        const nuevoSaldo = Math.max(0, parseFloat((c.monto_total - nuevoPagado).toFixed(2)));
        let nuevoEstado = nuevoSaldo === 0 ? 'PAGADO' : 'PARCIAL';

        const nuevoAbono = {
          id: Date.now(),
          fecha: new Date().toISOString().split('T')[0],
          monto: abonoMonto,
          destino_fondos: usaCajaActiva ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
          caja_id: cashSession?.id || null,
          cuenta_financiera_id: cuentaFin?.id || null,
          movimiento_tesoreria_id: ledgerResultado?.movimiento?.id || null,
          moneda: current.moneda || 'PEN',
          metodo_pago: metodoPago,
          referencia,
          usuario
        };

        nextCuenta = {
          ...c,
          monto_pagado: nuevoPagado,
          saldo_pendiente: nuevoSaldo,
          estado: nuevoEstado,
          abonos: [nuevoAbono, ...(c.abonos || [])]
        };
        return nextCuenta;
      }
      return c;
    });

    setLocalCuentasCobrarPagar(updated);
    save('ersoft_cuentas_cobrar_pagar', updated);
    if (ledgerResultado) commitLedger(ledgerResultado.state);

    if (prevCuenta && nextCuenta) {
      logAuditAction({
        usuario,
        sucursalId: nextCuenta.sucursal_id || '1',
        modulo: 'FINANZAS',
        tipoAccion: 'EDITAR',
        descripcion: `Abono de S/ ${abonoMonto.toFixed(2)} registrado para ${nextCuenta.tipo} #${cuentaId} (${nextCuenta.cliente_proveedor_nombre}). Nuevo saldo: S/ ${nextCuenta.saldo_pendiente.toFixed(2)}`,
        datosPrevios: {
          monto_pagado: prevCuenta.monto_pagado,
          saldo_pendiente: prevCuenta.saldo_pendiente,
          estado: prevCuenta.estado
        },
        datosNuevos: {
          monto_pagado: nextCuenta.monto_pagado,
          saldo_pendiente: nextCuenta.saldo_pendiente,
          estado: nextCuenta.estado,
          metodo_pago: metodoPago,
          cuenta_financiera: cuentaFin?.nombre || 'Caja Activa',
          movimiento_tesoreria_id: ledgerResultado?.movimiento?.id || null
        }
      });
    }

    return nextCuenta;
  };

  // ── Rendiciones de Gastos Operativos CRUD ─────────────────────────
  /**
   * Crear nueva rendición con desglose automático de IGV 18% si tiene crédito fiscal (RN-02).
   */
  const crearRendicion = async (rendicionData) => {
    requireAccess('tesoreria', 'CREAR_RENDICION', rendicionData);
    if (apiMode) {
      const created = await tesoreriaService.createRendicion(rendicionData);
      await onRendicionMutated();
      return created;
    }
    const monto = parseFloat(rendicionData.monto) || 0;
    const tieneCreditoFiscal = Boolean(rendicionData.tiene_credito_fiscal_igv);

    let subtotalSinIgv = monto;
    let montoIgv = 0;

    if (tieneCreditoFiscal) {
      // RN-02: subtotal_sin_igv = total / 1.18, igv = total - subtotal_sin_igv
      subtotalSinIgv = parseFloat((monto / 1.18).toFixed(2));
      montoIgv = parseFloat((monto - subtotalSinIgv).toFixed(2));
    }

    const nuevaRendicion = {
      ...rendicionData,
      id: Date.now(),
      monto,
      tiene_credito_fiscal_igv: tieneCreditoFiscal,
      subtotal_sin_igv: subtotalSinIgv,
      monto_igv: montoIgv,
      fecha_solicitud: rendicionData.fecha_solicitud || new Date().toISOString().split('T')[0],
      fecha_resolucion: null,
      estado: 'PENDIENTE_APROBACION',
      motivo_rechazo: '',
      usuario_responsable: rendicionData.usuario_responsable || 'Usuario Responsable',
      usuario_aprobador: null
    };

    const updated = [nuevaRendicion, ...localRendicionesGastos];
    setLocalRendicionesGastos(updated);
    save('ersoft_rendiciones_gastos', updated);

    logAuditAction({
      usuario: nuevaRendicion.usuario_responsable,
      sucursalId: nuevaRendicion.sucursal_id || '1',
      modulo: 'RENDICIONES',
      tipoAccion: 'CREAR',
      descripcion: `Solicitud de rendición de gasto ${nuevaRendicion.categoria} por S/ ${monto.toFixed(2)} (${nuevaRendicion.concepto})`,
      datosNuevos: nuevaRendicion
    });

    return nuevaRendicion;
  };

  const updateRendicion = (id, data) => {
    requireAccess('tesoreria', 'CREAR_RENDICION', rendicionesGastos.find(r => r.id === id));
    let prevItem = null;
    let nextItem = null;

    const updated = localRendicionesGastos.map((r) => {
      if (r.id === id) {
        prevItem = r;
        const monto = data.monto !== undefined ? parseFloat(data.monto) : r.monto;
        const tieneCreditoFiscal = data.tiene_credito_fiscal_igv !== undefined ? Boolean(data.tiene_credito_fiscal_igv) : r.tiene_credito_fiscal_igv;
        let subtotalSinIgv = monto;
        let montoIgv = 0;
        if (tieneCreditoFiscal) {
          subtotalSinIgv = parseFloat((monto / 1.18).toFixed(2));
          montoIgv = parseFloat((monto - subtotalSinIgv).toFixed(2));
        }

        nextItem = {
          ...r,
          ...data,
          monto,
          tiene_credito_fiscal_igv: tieneCreditoFiscal,
          subtotal_sin_igv: subtotalSinIgv,
          monto_igv: montoIgv
        };
        return nextItem;
      }
      return r;
    });

    setLocalRendicionesGastos(updated);
    save('ersoft_rendiciones_gastos', updated);

    if (prevItem && nextItem) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: nextItem.sucursal_id || '1',
        modulo: 'RENDICIONES',
        tipoAccion: 'EDITAR',
        descripcion: `Actualización de rendición #${id} (${nextItem.categoria})`,
        datosPrevios: prevItem,
        datosNuevos: nextItem
      });
    }
  };

  const deleteRendicion = (id) => {
    requireAccess('tesoreria', 'CREAR_RENDICION', rendicionesGastos.find(r => r.id === id));
    const itemToDelete = localRendicionesGastos.find((r) => r.id === id);
    const updated = localRendicionesGastos.filter((r) => r.id !== id);
    setLocalRendicionesGastos(updated);
    save('ersoft_rendiciones_gastos', updated);

    if (itemToDelete) {
      logAuditAction({
        usuario: 'Usuario Actual',
        sucursalId: itemToDelete.sucursal_id || '1',
        modulo: 'RENDICIONES',
        tipoAccion: 'ELIMINAR',
        descripcion: `Eliminación de solicitud de rendición #${id} (${itemToDelete.categoria}) por S/ ${itemToDelete.monto}`,
        datosPrevios: itemToDelete
      });
    }
  };

  /**
   * Aprobar o rechazar rendición de gastos operativos (RN-03, RN-04).
   * Si es aprobada, cuenta como gasto operativo deducible en el P&G.
   */
  const aprobarRechazarRendicion = async (
    rendicionId,
    nuevoEstado,
    motivo = '',
    usuarioAprobador = 'Administrador',
    { cuentaFinancieraId = null, destinoFondos = null, metodoPago = null, metodoPagoId = null, cajaSesionId = null } = {},
  ) => {
    const rendicionActual = rendicionesGastos.find((r) => String(r.id) === String(rendicionId));
    requireAccess('tesoreria', 'APROBAR_RENDICION', rendicionActual);
    if (!['APROBADO', 'RECHAZADO'].includes(nuevoEstado)) {
      throw new Error('El estado debe ser APROBADO o RECHAZADO');
    }

    if (apiMode) {
      let resolved;
      if (nuevoEstado === 'APROBADO') {
        const esCaja = destinoFondos === 'CAJA_ACTIVA';
        const activeSession = esCaja
          ? (cajaSesionId ? { id: cajaSesionId } : getActiveCajaByBranch(rendicionActual?.sucursal_id, user))
          : null;
        resolved = await tesoreriaService.aprobarRendicion(
          rendicionId,
          {
            destino_fondos: esCaja ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
            cuenta_financiera_id: esCaja ? null : cuentaFinancieraId,
            caja_sesion_id: esCaja ? (activeSession?.id || null) : null,
            metodo_pago_id: metodoPagoId,
          },
          { terminalId: activeTerminal.terminal_id },
        );
      } else {
        resolved = await tesoreriaService.rechazarRendicion(rendicionId, motivo);
      }
      await onRendicionMutated();
      return resolved;
    }

    // Desembolso opcional: Caja activa del turno (sin duplicar en movimientosTesoreria) o Cuenta Financiera.
    let ledgerResultado = null;
    let cuentaOrigen = null;
    let cashSessionRendicion = null;
    if (nuevoEstado === 'APROBADO') {
      if (rendicionActual?.estado !== 'PENDIENTE_APROBACION') throw new Error('La rendición ya fue resuelta.');
      if (destinoFondos === 'CAJA_ACTIVA') {
        cashSessionRendicion = assertCanOperatePOS(rendicionActual.sucursal_id);
      } else if (cuentaFinancieraId) {
        const ledgerActual = loadLedger();
        cuentaOrigen = ledgerActual.cuentas.find((c) => String(c.id) === String(cuentaFinancieraId));
        const habilitadaCorporativa = Boolean(cuentaOrigen?.activa) && Boolean(cuentaOrigen?.es_corporativa);
        if (!cuentaOrigen || !cuentaOrigen.activa || (!cuentaAtiendeSucursal(cuentaOrigen, rendicionActual.sucursal_id, isGlobalScope) && !habilitadaCorporativa)) {
          throw new Error('La cuenta de desembolso no corresponde a la sucursal de la rendición.');
        }
        ledgerResultado = applyMovement(ledgerActual, {
          cuenta_id: cuentaOrigen.id, tipo: 'EGRESO', monto: rendicionActual.monto, origen_modulo: 'RENDICION',
          referencia_documento: rendicionActual.comprobante_referencia || `REND-${rendicionActual.id}`,
          concepto: `Desembolso rendición: ${rendicionActual.concepto}`, sucursal_id: String(rendicionActual.sucursal_id),
        }, { ...ledgerCtx(), usuario_nombre: usuarioAprobador });
      }
    }

    let prevItem = null;
    let nextItem = null;

    const updated = localRendicionesGastos.map((r) => {
      if (r.id === rendicionId) {
        prevItem = { ...r };
        nextItem = {
          ...r,
          ...(cashSessionRendicion ? { caja_id: cashSessionRendicion.id, destino_fondos: 'CAJA_ACTIVA' } : {}),
          ...(ledgerResultado ? { cuenta_financiera_id: cuentaOrigen.id, movimiento_tesoreria_id: ledgerResultado.movimiento.id, destino_fondos: 'CUENTA_FINANCIERA' } : {}),
          ...(metodoPago ? { metodo_pago_desembolso: metodoPago } : {}),
          estado: nuevoEstado,
          fecha_resolucion: new Date().toISOString().split('T')[0],
          motivo_rechazo: nuevoEstado === 'RECHAZADO' ? motivo : '',
          usuario_aprobador: usuarioAprobador
        };
        return nextItem;
      }
      return r;
    });

    setLocalRendicionesGastos(updated);
    save('ersoft_rendiciones_gastos', updated);
    if (ledgerResultado) commitLedger(ledgerResultado.state);

    if (prevItem && nextItem) {
      logAuditAction({
        usuario: usuarioAprobador,
        sucursalId: nextItem.sucursal_id || '1',
        modulo: 'RENDICIONES',
        tipoAccion: nuevoEstado === 'APROBADO' ? 'APROBAR' : 'EDITAR',
        descripcion: `${nuevoEstado === 'APROBADO' ? 'Aprobación' : 'Rechazo'} de rendición #${rendicionId} (${nextItem.categoria}) por S/ ${nextItem.monto.toFixed(2)}${motivo ? ' - Motivo: ' + motivo : ''}`,
        datosPrevios: { estado: prevItem.estado },
        datosNuevos: { estado: nextItem.estado, motivo_rechazo: nextItem.motivo_rechazo, usuario_aprobador: usuarioAprobador }
      });
    }

    return nextItem;
  };

  // ── Resumen Financiero Calculado ───────────────────────────────────
  const registrarVenta = (venta) => {
    assertCanOperatePOS(venta.sucursal_id || venta.sucursalId || currentBranchId);
    const saved = load('ersoft_comprobantes', []);
    if (saved.some(v => v.id === venta.id)) return false;
    const credit = venta.condicion_pago === 'CREDITO';
    if (credit && (!venta.fecha_vencimiento || venta.fecha_vencimiento < todayLima())) throw new Error('Fecha de vencimiento inválida.');
    // A credit sale is accrued immediately; only subsequent abonos are cash flow.
    if (credit && !cuentasCobrarPagar.some(c => c.comprobante_referencia === venta.id)) {
      addCuenta({ tipo: 'POR_COBRAR', cliente_proveedor_nombre: `${venta.cliente.nombre} ${venta.cliente.apellidos || ''}`.trim(),
        tipo_documento: venta.cliente.docType, documento_identidad: venta.cliente.documento,
        comprobante_referencia: venta.id, concepto: `Venta a crédito ${venta.id}`, monto_total: venta.total,
        monto_pagado: 0, fecha_emision: todayLima(), fecha_vencimiento: venta.fecha_vencimiento,
        sucursal_id: String(venta.sucursalId), abonos: [] });
    }
    const next = [venta, ...saved];
    localStorage.setItem('ersoft_comprobantes', JSON.stringify(next));
    setLocalVentas(next);
    logAuditAction({ usuario: venta.vendedor, sucursalId: venta.sucursalId, modulo: 'VENTAS', tipoAccion: 'CREAR',
      descripcion: `Emisión de ${venta.id} (${venta.condicion_pago})`, datosNuevos: venta });
    return true;
  };

  const calcularResumenFinanzas = (sucursalId = null) => {
    const filterBySucursal = (arr) => {
      if (!sucursalId || sucursalId === 'TODOS' || sucursalId === 'global') return arr;
      return arr.filter((x) => String(x.sucursal_id) === String(sucursalId));
    };

    const balances = filterBySucursal(balancesIniciales);
    const cuentas = filterBySucursal(cuentasCobrarPagar);
    const rendiciones = filterBySucursal(rendicionesGastos);

    const totalCapitalCaja = balances
      .filter((b) => b.tipo === 'CAPITAL_CAJA')
      .reduce((s, b) => s + b.monto, 0);

    const totalCapitalBanco = balances
      .filter((b) => b.tipo === 'CAPITAL_BANCO')
      .reduce((s, b) => s + b.monto, 0);

    const totalInventarioApertura = balances
      .filter((b) => b.tipo === 'INVENTARIO_APERTURA')
      .reduce((s, b) => s + b.monto, 0);

    const totalPorCobrar = cuentas
      .filter((c) => c.tipo === 'POR_COBRAR' && c.estado !== 'PAGADO')
      .reduce((s, c) => s + c.saldo_pendiente, 0);

    const totalPorPagar = cuentas
      .filter((c) => c.tipo === 'POR_PAGAR' && c.estado !== 'PAGADO')
      .reduce((s, c) => s + c.saldo_pendiente, 0);

    const totalGastosRendicionesAprobadas = rendiciones
      .filter((r) => r.estado === 'APROBADO')
      .reduce((s, r) => s + r.monto, 0);

    const totalCreditoFiscalRendiciones = rendiciones
      .filter((r) => r.estado === 'APROBADO' && r.tiene_credito_fiscal_igv)
      .reduce((s, r) => s + (r.monto_igv || 0), 0);

    return {
      totalCapitalCaja,
      totalCapitalBanco,
      totalInventarioApertura,
      totalPatrimonioInicial: totalCapitalCaja + totalCapitalBanco + totalInventarioApertura,
      totalPorCobrar,
      totalPorPagar,
      totalGastosRendicionesAprobadas,
      totalCreditoFiscalRendiciones
    };
  };

  const refreshFinanzas = async () => {
    if (apiMode && apiReady) {
      await Promise.all([
        canQueryCajaActiva ? cajaActivaQuery.refetch() : Promise.resolve(),
        canQueryCajaSesiones ? cajaSesionesContextQuery.refetch() : Promise.resolve(),
        canQueryVentas ? ventasContextQuery.refetch() : Promise.resolve(),
        cuentasCatalogoQuery.refetch(),
        canQueryBalance ? balanceInicialQuery.refetch() : Promise.resolve(),
        canQueryCuentasFin ? cuentasFinancierasQuery.refetch() : Promise.resolve(),
        canQueryLiquidez ? liquidezQuery.refetch() : Promise.resolve(),
        canQueryMovimientos ? movimientosTesoreriaQuery.refetch() : Promise.resolve(),
        canQueryCxcCxp ? cuentasCobrarPagarQuery.refetch() : Promise.resolve(),
        canQueryRendiciones ? rendicionesQuery.refetch() : Promise.resolve(),
      ]);
      return;
    }

    setLocalBalancesIniciales(load('ersoft_balances_iniciales', DEFAULT_BALANCES_INICIALES));
    setLocalCuentasCobrarPagar(load('ersoft_cuentas_cobrar_pagar', DEFAULT_CUENTAS_COBRAR_PAGAR));
    setLocalRendicionesGastos(load('ersoft_rendiciones_gastos', DEFAULT_RENDICIONES_GASTOS));
    setLedger(loadLedger());
    setLocalVentas(load('ersoft_comprobantes', []));
    setLocalCajaSesiones(load('ersoft_caja_sesiones', []));
  };

  return (
    <FinanzasContext.Provider
      value={{
        ventas,
        registrarVenta,
        emitirVentaApi,
        vincularSolVentaApi,
        anularVentaApi,
        // Seguridad de Terminal y Caja (RN-07)
        terminalInfo: activeTerminal,
        realTerminalInfo: realTerminal,
        canOperatePOS,
        ownsPOSLock,
        syncCajaSessions,
        getActiveCajaByBranch,
        isCajaBlockedForCurrentUser,
        assertCanOperatePOS,
        isTerminalBlocked,
        activeBranchCajaSesion,
        cajaEstadoSede,
        cajaSesiones,
        abrirCajaSesionApi,
        registrarMovimientoCajaApi,
        cerrarCajaSesionApi,
        desbloquearCajaSesionApi,
        desbloquearTerminalMaster,

        // Balances Iniciales
        balancesIniciales,
        addBalanceInicial,
        updateBalanceInicial,
        deleteBalanceInicial,

        // Cuentas por Cobrar y Pagar
        cuentasCobrarPagar,
        addCuenta,
        updateCuenta,
        deleteCuenta,
        registrarAbonoCuenta,

        // Rendiciones de Gastos
        rendicionesGastos,
        crearRendicion,
        updateRendicion,
        deleteRendicion,
        aprobarRechazarRendicion,

        // Tesorería: cuentas financieras y Kardex de Tesorería (Etapa 5 + Catálogo real para POS/Caja)
        cuentasFinancieras,
        cuentasFinancierasPos,
        movimientosTesoreria,
        getCuentasDisponibles,
        getCuentasDisponiblesPos,
        crearCuentaFinanciera,
        actualizarCuentaFinanciera,
        eliminarCuentaFinanciera,
        registrarMovimientoTesoreria,
        registrarCobroVentaPOS,
        registrarTransferenciaInterna,
        toggleConciliacionMovimiento,
        registrarDepositoCierreCaja,
        calcularLiquidez: calcularLiquidezAlcance,
        liquidezTotal: liquidez.total,
        liquidezProyectada: liquidez.proyectada,
        liquidezDetalle: liquidez,

        // Resumen y Utilidades
        calcularResumenFinanzas,
        refreshFinanzas
      }}
    >
      {children}
    </FinanzasContext.Provider>
  );
};
