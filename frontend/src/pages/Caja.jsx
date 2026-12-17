import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useFinanzas } from '../context/FinanzasContext';
import { usePermission } from '../hooks/usePermission';
import {
  useSucursalesQuery,
  useUsuariosQuery,
} from '../hooks/useIamQueries';
import {
  useCajaActivaQuery,
  useCajaSesionesQuery,
} from '../hooks/usePosQueries';
import { isApiEnabled } from '../services/apiClient';
import {
  formatPosApiError,
  isUuid,
  normalizeCajaEstado,
} from '../services/posService';
import {
  isOpenCashSession,
  canOpenCashSession,
  getBranchCashLimit,
  findOpenBranchCashSessions,
} from '../utils/cashSession';
import { getBranches, readStored } from '../utils/businessData';
import { calcularEfectivoDepositable } from '../utils/treasuryLedger';
import {
  cuentaOptionLabel,
  formatMoneda,
} from '../components/rendiciones/rendicionesUtils';
import { useDS } from '../hooks/useDS';
import {
  FaLockOpen,
  FaLock,
  FaCalendarAlt,
  FaCashRegister,
  FaTimes,
  FaCoins,
  FaFilter,
  FaStore,
  FaUser,
  FaCheckCircle,
  FaTimesCircle,
  FaExclamationTriangle,
  FaShieldAlt,
  FaLaptop,
  FaNetworkWired,
  FaUnlock,
  FaDesktop,
  FaExchangeAlt,
  FaArrowDown,
  FaArrowUp,
} from 'react-icons/fa';
import PageHeader from '../components/ui/PageHeader';
import PaginationBar from '../components/ui/PaginationBar';
import RefreshButton from '../components/ui/RefreshButton';
import DSBadge from '../components/ui/Badge';
import { logAuditAction } from '../data/simulatedAudit';

const PAGE_SIZE = 25;

/* ─── helpers ─────────────────────────────────────────────────────────────── */
const fmtDate = (iso) => {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return {
      date: d.toLocaleDateString('es-PE', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
      time: d.toLocaleTimeString('es-PE', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }),
    };
  } catch {
    return null;
  }
};

const safeNum = (v) => Number.parseFloat(v) || 0;

const parseFilterDate = (s) => {
  if (!s) return null;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

const toMidnight = (d) => {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
};

/* ─── sub-components ──────────────────────────────────────────────────────── */
const DateTimeCell = ({ iso, theme }) => {
  const f = fmtDate(iso);
  if (!f) {
    return (
      <span className="italic text-xs text-green-500 font-semibold flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse inline-block" />
        En curso
      </span>
    );
  }
  return (
    <div className="flex flex-col leading-tight">
      <span
        className={`font-semibold text-xs ${
          theme === 'dark' ? 'text-gray-200' : 'text-gray-800'
        }`}
      >
        {f.date}
      </span>
      <span className="text-[10px] text-gray-400 font-mono mt-0.5">{f.time}</span>
    </div>
  );
};

const SessionStatusBadge = ({ estado }) => {
  const norm = normalizeCajaEstado(estado);
  if (norm === 'ABIERTA') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-emerald-500/10 text-emerald-500 border-emerald-500/30">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
        Abierta
      </span>
    );
  }
  if (norm === 'BLOQUEADA') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-red-500/10 text-red-400 border-red-500/30">
        Bloqueada
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border bg-gray-500/10 text-gray-400 border-gray-500/20">
      Cerrada
    </span>
  );
};

const StatCard = ({ label, value, accent = 'text-yellow-400', sub, isDark }) => (
  <div
    className={`flex flex-col gap-1 p-4 rounded-2xl border ${
      isDark ? 'bg-gray-900/40 border-gray-700' : 'bg-gray-50 border-gray-200'
    }`}
  >
    <span
      className={`text-[10px] font-bold uppercase tracking-widest ${
        isDark ? 'text-gray-400' : 'text-gray-500'
      }`}
    >
      {label}
    </span>
    <span className={`text-2xl font-black ${accent}`}>{value}</span>
    {sub && (
      <span
        className={`text-[10px] mt-0.5 ${
          isDark ? 'text-gray-500' : 'text-gray-400'
        }`}
      >
        {sub}
      </span>
    )}
  </div>
);

/* ─── main component ──────────────────────────────────────────────────────── */
const Caja = () => {
  const { theme } = useTheme();
  const ds = useDS();
  const { user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const {
    terminalInfo,
    abrirCajaSesionApi,
    registrarMovimientoCajaApi,
    cerrarCajaSesionApi,
    desbloquearCajaSesionApi,
    desbloquearTerminalMaster,
    syncCajaSessions,
    ownsPOSLock,
    assertCanOperatePOS,
    cajaSesiones,
    cuentasCobrarPagar,
    rendicionesGastos,
    ventas,
    movimientosTesoreria,
    getCuentasDisponibles,
    getCuentasDisponiblesPos,
    registrarDepositoCierreCaja,
    refreshFinanzas: loadCajaData,
  } = useFinanzas();
  const navigate = useNavigate();
  const isDark = theme === 'dark';
  const apiMode = isApiEnabled();

  // ── Permisos oficiales del catálogo de 14 módulos (módulo `caja`) ──
  const canVerCaja = can('caja', 'VER');
  const canAbrirCerrar = can('caja', 'ABRIR_CERRAR_CAJA');
  const canRegistrarMovimiento = can('caja', 'REGISTRAR_MOVIMIENTO_CAJA');
  const canFiltrosAdmin = can('caja', 'FILTROS_CAJA_ADMIN');
  const canConsolidarCierre = can('caja', 'CONSOLIDAR_CIERRE_A_CUENTA');
  const canDesbloquearTerminal = can('caja', 'DESBLOQUEAR_TERMINAL');

  /* Sucursales y Usuarios desde TanStack Query en modo API */
  const sucursalesQuery = useSucursalesQuery();
  const sucursales = useMemo(() => {
    if (
      apiMode
      && Array.isArray(sucursalesQuery.data)
      && sucursalesQuery.data.length > 0
    ) {
      return sucursalesQuery.data;
    }
    return getBranches();
  }, [apiMode, sucursalesQuery.data]);

  const usuariosQuery = useUsuariosQuery(
    { limit: 100, offset: 0 },
    { enabled: apiMode && canFiltrosAdmin },
  );
  const usuarios = useMemo(() => {
    if (apiMode && Array.isArray(usuariosQuery.data?.items)) {
      return usuariosQuery.data.items.map((u) => ({
        id: String(u.id),
        name: u.name || u.nombre_completo || u.email || 'Usuario',
        role: u.role || u.rol || 'Operador',
      }));
    }
    return [
      { id: 1, name: user?.name || 'Master', role: 'Master' },
      ...readStored('ersoft_usuarios', []).filter((u) => String(u.id) !== '1'),
    ];
  }, [apiMode, user?.name, usuariosQuery.data]);

  const defaultBranchId = String(
    effectiveSucursalId
      ?? user?.sucursal_id
      ?? user?.sucursalId
      ?? sucursales[0]?.id
      ?? '1',
  );
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const userBranchId =
    isGlobalScope && selectedBranchId ? selectedBranchId : defaultBranchId;

  /* Filters & Pagination */
  const [filterSucursal, setFilterSucursal] = useState('Todos');
  const [filterUsuario, setFilterUsuario] = useState('Todos');
  const [filterFechaDesde, setFilterFechaDesde] = useState('');
  const [filterFechaHasta, setFilterFechaHasta] = useState('');
  const [filterEstado, setFilterEstado] = useState('Todos');
  const [currentPage, setCurrentPage] = useState(1);
  const [syncBanner, setSyncBanner] = useState(null);

  /* Query activa de la sede (30 s) y listado paginado de 25 (1 min + keepPreviousData) */
  const cajaActivaQuery = useCajaActivaQuery(userBranchId, {
    enabled: canVerCaja,
  });

  const sesionesQueryParams = useMemo(() => {
    const estadoApi =
      filterEstado === 'Abierto' || filterEstado === 'ABIERTA'
        ? 'ABIERTA'
        : filterEstado === 'Cerrado' || filterEstado === 'CERRADA'
          ? 'CERRADA'
          : filterEstado === 'Bloqueado' || filterEstado === 'BLOQUEADA'
            ? 'BLOQUEADA'
            : undefined;
    return {
      sucursal_id:
        canFiltrosAdmin && filterSucursal !== 'Todos' && isUuid(filterSucursal)
          ? filterSucursal
          : undefined,
      usuario_id:
        canFiltrosAdmin && filterUsuario !== 'Todos' && isUuid(filterUsuario)
          ? filterUsuario
          : undefined,
      estado: estadoApi,
      desde: filterFechaDesde || undefined,
      hasta: filterFechaHasta || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    };
  }, [
    canFiltrosAdmin,
    currentPage,
    filterEstado,
    filterFechaDesde,
    filterFechaHasta,
    filterSucursal,
    filterUsuario,
  ]);

  const cajaSesionesQuery = useCajaSesionesQuery(sesionesQueryParams, {
    enabled: canVerCaja,
  });

  const estadoSede = apiMode ? cajaActivaQuery.data : null;

  const branchLimit = apiMode && estadoSede?.limite_cajas
    ? Number(estadoSede.limite_cajas)
    : getBranchCashLimit(userBranchId, sucursales);

  const openSessionsInBranch = useMemo(
    () => (apiMode && estadoSede
      ? estadoSede.sesiones_abiertas_sede || []
      : findOpenBranchCashSessions(cajaSesiones, userBranchId)),
    [apiMode, estadoSede, cajaSesiones, userBranchId],
  );

  const openCountInBranch = apiMode && estadoSede
    ? Number(estadoSede.cajas_abiertas_count ?? openSessionsInBranch.length)
    : openSessionsInBranch.length;

  const activeSession = useMemo(() => {
    if (apiMode) {
      if (estadoSede?.sesion_activa && isOpenCashSession(estadoSede.sesion_activa)) {
        return estadoSede.sesion_activa;
      }
      return (
        openSessionsInBranch.find(
          (s) =>
            isOpenCashSession(s)
            && String(s.usuario_id ?? s.usuarioId) === String(user?.id),
        ) || null
      );
    }
    return (
      cajaSesiones.find(
        (s) =>
          isOpenCashSession(s)
          && String(s.usuarioId) === String(user?.id)
          && (isGlobalScope
            || String(s.sucursalId ?? s.sucursal_id) === userBranchId),
      ) || null
    );
  }, [
    apiMode,
    cajaSesiones,
    estadoSede,
    isGlobalScope,
    openSessionsInBranch,
    user?.id,
    userBranchId,
  ]);

  const otherActiveSessions = openSessionsInBranch.filter(
    (s) => String(s.usuario_id ?? s.usuarioId) !== String(user?.id),
  );
  const isBranchLimitReached = !activeSession && openCountInBranch >= branchLimit;

  const efectivoVentas = useMemo(() => {
    if (!activeSession) return 0;
    if (apiMode) {
      return safeNum(
        activeSession.total_ventas_efectivo ?? activeSession.efectivoVentas,
      );
    }
    return (
      ventas
        .filter(
          (c) =>
            c.metodoPago === 'cash'
            && c.condicion_pago !== 'CREDITO'
            && c.vendedor === (user?.name || user?.username)
            && new Date(c.fecha) >= new Date(activeSession.fechaApertura)
            && String(c.sucursalId || c.sucursal_id || '1')
              === String(activeSession.sucursalId)
            && !['ANULADO', 'ANULADA'].includes(
              String(c.estado).toUpperCase(),
            ),
        )
        .reduce((sum, c) => sum + safeNum(c.total), 0)
      + cuentasCobrarPagar.reduce(
        (sum, account) =>
          sum
          + (account.abonos || [])
            .filter(
              (a) =>
                a.caja_id === activeSession.id
                && (a.destino_fondos === 'CAJA_ACTIVA'
                  || a.metodo_pago === 'Efectivo'),
            )
            .reduce(
              (n, a) =>
                n
                + (account.tipo === 'POR_COBRAR' ? 1 : -1) * safeNum(a.monto),
              0,
            ),
        0,
      )
      - rendicionesGastos
        .filter((r) => r.estado === 'APROBADO' && r.caja_id === activeSession.id)
        .reduce((sum, r) => sum + safeNum(r.monto), 0)
      + (activeSession.movimientosCaja || [])
        .filter(
          (m) =>
            (m.tipo === 'INGRESO_ADELANTO_CREDITO' && m.metodoPago === 'Efectivo')
            || (m.origen === 'MANUAL' && m.tipo === 'INGRESO'),
        )
        .reduce((sum, m) => sum + safeNum(m.monto), 0)
      - (activeSession.movimientosCaja || [])
        .filter((m) => m.origen === 'MANUAL' && m.tipo === 'EGRESO')
        .reduce((sum, m) => sum + safeNum(m.monto), 0)
    );
  }, [
    activeSession,
    apiMode,
    cuentasCobrarPagar,
    rendicionesGastos,
    user?.name,
    user?.username,
    ventas,
  ]);

  const saldoEsperadoActual = useMemo(() => {
    if (!activeSession) return 0;
    if (
      apiMode
      && activeSession.monto_esperado !== undefined
      && activeSession.monto_esperado !== null
    ) {
      return safeNum(activeSession.monto_esperado);
    }
    return safeNum(activeSession.montoApertura) + efectivoVentas;
  }, [activeSession, apiMode, efectivoVentas]);

  /* Form States */
  const [montoApertura, setMontoApertura] = useState('');
  const [obsApertura, setObsApertura] = useState('');
  const [montoCierre, setMontoCierre] = useState('');
  const [obsCierre, setObsCierre] = useState('');
  const [aperturaError, setAperturaError] = useState('');
  const [cierreError, setCierreError] = useState('');
  const [depositoCuentaId, setDepositoCuentaId] = useState('');
  const [depositoMonto, setDepositoMonto] = useState('');
  const [unlockNotice, setUnlockNotice] = useState('');
  const [unlockMotivo, setUnlockMotivo] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  /* Movimiento Manual de Caja Chica (`caja.REGISTRAR_MOVIMIENTO_CAJA`) */
  const [movTipo, setMovTipo] = useState('INGRESO');
  const [movMonto, setMovMonto] = useState('');
  const [movMotivo, setMovMotivo] = useState('');
  const [movError, setMovError] = useState('');
  const [movSuccess, setMovSuccess] = useState('');

  // Detección de bloqueo de terminal
  const lockUnavailable =
    typeof navigator !== 'undefined' && navigator.locks ? !ownsPOSLock : false;
  const isSessionBlocked = Boolean(
    activeSession
      && (String(activeSession.estado || '').toUpperCase() === 'BLOQUEADA'
        || (activeSession.terminal_id
          && (activeSession.terminal_id !== terminalInfo.terminal_id
            || lockUnavailable))),
  );

  /* Cuentas financieras reales (UUID en modo API desde useCuentasFinancierasCatalogoQuery) */
  const cuentasDeposito = useMemo(() => {
    if (!activeSession || !canConsolidarCierre) return [];
    const targetBranch =
      activeSession.sucursal_id || activeSession.sucursalId || userBranchId;
    const rawList = apiMode
      ? getCuentasDisponiblesPos(targetBranch, 'PEN')
      : getCuentasDisponibles(targetBranch, 'PEN');
    const filteredByType = rawList.filter((c) =>
      ['EFECTIVO', 'CAJA_FUERTE', 'BANCO'].includes(
        String(c.tipo_cuenta || '').toUpperCase(),
      ),
    );
    return filteredByType.length > 0 ? filteredByType : rawList;
  }, [
    activeSession,
    apiMode,
    canConsolidarCierre,
    getCuentasDisponibles,
    getCuentasDisponiblesPos,
    userBranchId,
  ]);

  const efectivoDepositable = useMemo(() => {
    if (!activeSession) return 0;
    const fisico = Number.parseFloat(montoCierre) || 0;
    if (apiMode) {
      return Math.max(0, fisico);
    }
    return calcularEfectivoDepositable({
      montoFisico: fisico,
      montoApertura: activeSession.montoApertura,
      movimientos: movimientosTesoreria,
      cajaSesionId: activeSession.id,
    });
  }, [activeSession, apiMode, montoCierre, movimientosTesoreria]);

  /* ── Manual Refresh ─────────────────────────────────────────── */
  const handleManualRefresh = async () => {
    if (apiMode) {
      try {
        await Promise.all([
          cajaActivaQuery.refetch(),
          cajaSesionesQuery.refetch(),
          loadCajaData(),
        ]);
        setSyncBanner('Turnos y arqueo de caja sincronizados con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } catch (err) {
        setAperturaError(
          formatPosApiError(err, 'No se pudo refrescar el estado de caja.'),
        );
      }
      return;
    }
    await loadCajaData();
  };

  /* ── Actions ─────────────────────────────────────────────────── */
  const handleAbrirCaja = async (e) => {
    e.preventDefault();
    setAperturaError('');
    if (!canAbrirCerrar) {
      setAperturaError(
        'No tienes el permiso caja.ABRIR_CERRAR_CAJA para aperturar turnos.',
      );
      return;
    }
    if (lockUnavailable) {
      setAperturaError(
        'Otra pestaña tiene la sesión operativa reservada. Cierra la otra pestaña antes de abrir caja.',
      );
      return;
    }
    const val = Number.parseFloat(montoApertura === '' ? '0' : montoApertura);
    if (Number.isNaN(val) || val < 0) {
      setAperturaError('Ingrese un monto inicial válido (≥ 0).');
      return;
    }

    if (apiMode) {
      setBusyAction(true);
      try {
        await abrirCajaSesionApi({
          sucursal_id: isUuid(userBranchId) ? userBranchId : null,
          terminal_id: terminalInfo.terminal_id,
          monto_apertura: val,
          observaciones: obsApertura.trim() || null,
        });
        setMontoApertura('');
        setObsApertura('');
        setAperturaError('');
        navigate('/ventas');
      } catch (err) {
        setAperturaError(
          formatPosApiError(err, 'No se pudo aperturar la sesión de caja.'),
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    try {
      const sessions = JSON.parse(
        localStorage.getItem('ersoft_caja_sesiones') || '[]',
      );
      const check = canOpenCashSession({
        sessions,
        branchId: userBranchId,
        userId: user?.id,
        branchesList: sucursales,
      });
      if (!check.allowed) {
        setAperturaError(check.message);
        return;
      }
      const newSession = {
        id: `CAJA-${Date.now()}`,
        estado: 'Abierto',
        fechaApertura: new Date().toISOString(),
        fechaCierre: null,
        usuarioId: String(user.id),
        usuarioNombre: user.name || user.username || 'Usuario',
        sucursalId: userBranchId,
        terminal_id: terminalInfo.terminal_id,
        ip_detectada: terminalInfo.ip_detectada,
        navegador_so: terminalInfo.navegador_so,
        montoApertura: val,
        efectivoVentas: 0,
        montoCierre: null,
        diferencia: null,
        movimientosCaja: [],
      };
      localStorage.setItem(
        'ersoft_caja_sesiones',
        JSON.stringify([newSession, ...sessions]),
      );

      logAuditAction({
        usuario: user.name || user.username || 'Usuario',
        sucursalId: userBranchId,
        modulo: 'CAJA',
        tipoAccion: 'CREAR',
        descripcion: `Apertura de turno de Caja (${newSession.id}) con monto inicial S/ ${val.toFixed(2)} vinculada a terminal ${terminalInfo.terminal_id}`,
        datosNuevos: newSession,
        ip: terminalInfo.ip_detectada,
      });

      setMontoApertura('');
      setObsApertura('');
      setAperturaError('');
      syncCajaSessions();
      loadCajaData();
      navigate('/ventas');
    } catch (err) {
      setAperturaError(err?.message || 'Error al guardar la sesión.');
    }
  };

  const handleRegistrarMovimientoManual = async (e) => {
    e.preventDefault();
    setMovError('');
    setMovSuccess('');
    if (!canRegistrarMovimiento || !activeSession) return;
    if (isSessionBlocked) {
      setMovError('Terminal bloqueada: no se permiten movimientos desde otro dispositivo.');
      return;
    }
    const montoVal = Number.parseFloat(movMonto);
    if (!Number.isFinite(montoVal) || montoVal <= 0) {
      setMovError('Ingresa un monto válido mayor a S/ 0.00.');
      return;
    }
    const cleanMotivo = movMotivo.trim();
    if (cleanMotivo.length < 3) {
      setMovError('El motivo del movimiento es obligatorio (mín. 3 caracteres).');
      return;
    }

    if (apiMode && isUuid(activeSession.id)) {
      setBusyAction(true);
      try {
        await registrarMovimientoCajaApi(activeSession.id, {
          tipo: movTipo,
          monto: montoVal,
          motivo: cleanMotivo,
          terminal_id: terminalInfo.terminal_id,
        });
        setMovMonto('');
        setMovMotivo('');
        setMovSuccess(
          `${movTipo === 'INGRESO' ? 'Ingreso' : 'Egreso'} de S/ ${montoVal.toFixed(2)} registrado en el turno.`,
        );
        setTimeout(() => setMovSuccess(''), 3500);
      } catch (err) {
        setMovError(
          formatPosApiError(err, 'No se pudo registrar el movimiento manual.'),
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    if (movTipo === 'EGRESO' && montoVal > saldoEsperadoActual) {
      setMovError(
        `Efectivo insuficiente en caja (disponible: S/ ${saldoEsperadoActual.toFixed(2)}).`,
      );
      return;
    }
    const rawSessions = JSON.parse(
      localStorage.getItem('ersoft_caja_sesiones') || '[]',
    );
    const movEntry = {
      id: `mov-man-${Date.now()}`,
      tipo: movTipo,
      origen: 'MANUAL',
      monto: Number(montoVal.toFixed(2)),
      motivo: cleanMotivo,
      terminal_id: terminalInfo.terminal_id,
      usuario_id: String(user?.id || ''),
      usuario_nombre: user?.name || 'Operador',
      fecha: new Date().toISOString(),
    };
    const updated = rawSessions.map((s) =>
      s.id === activeSession.id
        ? {
            ...s,
            movimientosCaja: [...(s.movimientosCaja || []), movEntry],
          }
        : s,
    );
    localStorage.setItem('ersoft_caja_sesiones', JSON.stringify(updated));
    setMovMonto('');
    setMovMotivo('');
    setMovSuccess('Movimiento manual registrado correctamente.');
    setTimeout(() => setMovSuccess(''), 3500);
    loadCajaData();
  };

  const handleCerrarCaja = async (e) => {
    e.preventDefault();
    setCierreError('');
    if (!canAbrirCerrar) {
      setCierreError(
        'No tienes el permiso caja.ABRIR_CERRAR_CAJA para cerrar turnos.',
      );
      return;
    }
    if (isSessionBlocked) {
      setCierreError(
        `Terminal Bloqueada: Esta caja pertenece al terminal ${activeSession.terminal_id}. Está prohibido cerrar el turno desde este dispositivo.`,
      );
      return;
    }
    const val = Number.parseFloat(montoCierre);
    if (Number.isNaN(val) || val < 0) {
      setCierreError('Ingrese un monto físico de cierre válido (≥ 0).');
      return;
    }
    if (!activeSession) return;

    const wantsConsolidacion = Boolean(canConsolidarCierre && depositoCuentaId);
    const montoDeposito = wantsConsolidacion
      ? depositoMonto === ''
        ? efectivoDepositable
        : Number.parseFloat(depositoMonto)
      : null;

    if (wantsConsolidacion && (!(montoDeposito > 0) || montoDeposito > val)) {
      setCierreError(
        'Ingresa un monto a depositar mayor a S/ 0.00 y que no supere el conteo físico arqueado.',
      );
      return;
    }

    if (apiMode && isUuid(activeSession.id)) {
      setBusyAction(true);
      try {
        await cerrarCajaSesionApi(activeSession.id, {
          monto_cierre_fisico: val,
          terminal_id: terminalInfo.terminal_id,
          observaciones: obsCierre.trim() || null,
          cuenta_destino_id: wantsConsolidacion ? depositoCuentaId : null,
          monto_depositar: wantsConsolidacion ? montoDeposito : null,
        });
        setMontoCierre('');
        setObsCierre('');
        setDepositoCuentaId('');
        setDepositoMonto('');
        setCierreError('');
      } catch (err) {
        setCierreError(
          formatPosApiError(err, 'No se pudo cerrar el turno de caja.'),
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    try {
      assertCanOperatePOS(activeSession.sucursalId);
      if (wantsConsolidacion) {
        registrarDepositoCierreCaja({
          cuenta_id: depositoCuentaId,
          monto: montoDeposito,
          caja_sesion_id: activeSession.id,
          sucursal_id: activeSession.sucursalId,
          monto_fisico: val,
          monto_apertura: safeNum(activeSession.montoApertura),
        });
      }
      const sessions = JSON.parse(
        localStorage.getItem('ersoft_caja_sesiones') || '[]',
      );
      const esperado = saldoEsperadoActual;
      const updated = sessions.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              estado: 'Cerrado',
              fechaCierre: new Date().toISOString(),
              efectivoVentas,
              montoCierre: val,
              diferencia: val - esperado,
              terminal_cierre_id: terminalInfo.terminal_id,
              ip_cierre: terminalInfo.ip_detectada,
            }
          : s,
      );
      localStorage.setItem('ersoft_caja_sesiones', JSON.stringify(updated));

      logAuditAction({
        usuario: user.name || user.username || 'Usuario',
        sucursalId: activeSession.sucursalId || '1',
        modulo: 'CAJA',
        tipoAccion: 'EDITAR',
        descripcion: `Cierre y arqueo de Caja (${activeSession.id}) con monto físico S/ ${val.toFixed(2)} (esperado: S/ ${esperado.toFixed(2)}) desde terminal ${terminalInfo.terminal_id}`,
        datosPrevios: {
          estado: 'Abierto',
          montoApertura: activeSession.montoApertura,
        },
        datosNuevos: {
          estado: 'Cerrado',
          montoCierre: val,
          diferencia: val - esperado,
        },
        ip: terminalInfo.ip_detectada,
      });

      setMontoCierre('');
      setObsCierre('');
      setDepositoCuentaId('');
      setDepositoMonto('');
      setCierreError('');
      loadCajaData();
    } catch (err) {
      setCierreError(err.message || 'Error al cerrar la caja.');
    }
  };

  const handleMasterForceUnlock = async (targetSession = activeSession, accion = 'LIBERAR_TERMINAL') => {
    if (!targetSession || !canDesbloquearTerminal) return;
    const motivo =
      unlockMotivo.trim().length >= 5
        ? unlockMotivo.trim()
        : `Desbloqueo administrativo (${accion}) autorizado por MASTER`;
    setBusyAction(true);
    setCierreError('');
    try {
      if (apiMode && isUuid(targetSession.id)) {
        await desbloquearCajaSesionApi(targetSession.id, {
          accion,
          motivo,
          nuevo_terminal_id: terminalInfo.terminal_id,
        });
      } else {
        await desbloquearTerminalMaster(targetSession.id, user, {
          accion,
          motivo,
        });
      }
      setUnlockMotivo('');
      setUnlockNotice(
        accion === 'CERRAR_FORZADO'
          ? `Turno cerrado forzosamente por MASTER y registrado en auditoría.`
          : `Terminal liberada por MASTER. Se autorizó la sesión para ${terminalInfo.terminal_id} y se auditó el evento.`,
      );
      loadCajaData();
    } catch (err) {
      setCierreError(
        formatPosApiError(
          err,
          'Error al ejecutar el desbloqueo administrativo de terminal.',
        ),
      );
    } finally {
      setBusyAction(false);
    }
  };

  /* ── History List (Server-side 25 in API mode, Local in Offline mode) ── */
  const localFilteredHistory = useMemo(() => {
    if (apiMode) return [];
    return cajaSesiones.filter((s) => {
      if (!canFiltrosAdmin && String(s.usuarioId) !== String(user?.id)) {
        return false;
      }
      if (
        filterSucursal !== 'Todos'
        && String(s.sucursalId ?? s.sucursal_id) !== String(filterSucursal)
      ) {
        return false;
      }
      if (
        filterUsuario !== 'Todos'
        && String(s.usuarioId ?? s.usuario_id) !== String(filterUsuario)
      ) {
        return false;
      }
      if (filterEstado !== 'Todos') {
        const norm = normalizeCajaEstado(s.estado);
        const wanted = normalizeCajaEstado(filterEstado);
        if (norm !== wanted) return false;
      }
      const rawDate = s.fechaApertura || s.fecha_apertura;
      if ((filterFechaDesde || filterFechaHasta) && rawDate) {
        const sd = toMidnight(new Date(rawDate));
        const desde = filterFechaDesde ? parseFilterDate(filterFechaDesde) : null;
        const hasta = filterFechaHasta ? parseFilterDate(filterFechaHasta) : null;
        if (desde && sd < desde) return false;
        if (hasta && sd > hasta) return false;
      }
      return true;
    });
  }, [
    apiMode,
    cajaSesiones,
    canFiltrosAdmin,
    filterEstado,
    filterFechaDesde,
    filterFechaHasta,
    filterSucursal,
    filterUsuario,
    user?.id,
  ]);

  const totalHistoryCount = apiMode
    ? Number(cajaSesionesQuery.data?.total ?? 0)
    : localFilteredHistory.length;
  const totalPages = Math.max(1, Math.ceil(totalHistoryCount / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const displayedHistory = useMemo(() => {
    if (apiMode) {
      return Array.isArray(cajaSesionesQuery.data?.items)
        ? cajaSesionesQuery.data.items
        : [];
    }
    const start = (safePage - 1) * PAGE_SIZE;
    return localFilteredHistory.slice(start, start + PAGE_SIZE);
  }, [apiMode, cajaSesionesQuery.data, localFilteredHistory, safePage]);

  const handleReset = () => {
    setFilterSucursal('Todos');
    setFilterUsuario('Todos');
    setFilterFechaDesde('');
    setFilterFechaHasta('');
    setFilterEstado('Todos');
    setCurrentPage(1);
  };

  const getBranchName = (id, fallbackName = null) => {
    if (fallbackName) return fallbackName;
    const s = sucursales.find((x) => String(x.id) === String(id));
    return s ? s.nombre || s.nombreComercial || `Sede ${id}` : `Sede ${id}`;
  };

  /* ── KPI totals ───────────────────────────────────────────────── */
  const kpiSource = apiMode ? displayedHistory : cajaSesiones;
  const totalAbiertos = apiMode
    ? openCountInBranch
    : kpiSource.filter((s) => normalizeCajaEstado(s.estado) === 'ABIERTA').length;
  const totalCerrados = kpiSource.filter(
    (s) => normalizeCajaEstado(s.estado) === 'CERRADA',
  ).length;
  const sobrantes = kpiSource.filter((s) => {
    const dif = s.diferencia_arqueo ?? s.diferencia;
    return dif != null && Number(dif) > 0;
  }).length;
  const faltantes = kpiSource.filter((s) => {
    const dif = s.diferencia_arqueo ?? s.diferencia;
    return dif != null && Number(dif) < 0;
  }).length;

  const text = isDark ? 'text-white' : 'text-gray-900';
  const subTx = isDark ? 'text-gray-400' : 'text-gray-500';
  const selectCls = `w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${
    isDark
      ? 'bg-gray-700/60 border-gray-600 text-white'
      : 'bg-white border-gray-300 text-gray-800'
  }`;

  const activeMovements = Array.isArray(
    activeSession?.movimientos_caja_json || activeSession?.movimientosCaja,
  )
    ? activeSession.movimientos_caja_json || activeSession.movimientosCaja
    : [];

  return (
    <div className={`flex flex-col min-h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        backLabel="Volver al menú"
        right={
          <div className="flex items-center gap-2.5">
            {isGlobalScope && sucursales.length > 0 && (
              <select
                aria-label="Sucursal operativa de caja"
                value={userBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold ${ds.inputDarkFilled}`}
              >
                {sucursales.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nombre}
                  </option>
                ))}
              </select>
            )}
            <RefreshButton onRefresh={handleManualRefresh} />
          </div>
        }
      />

      <div className="flex flex-col gap-6 px-6 md:px-10 py-6 max-w-7xl mx-auto w-full pb-12">
        {syncBanner && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-emerald-400">
            <span>✓ {syncBanner}</span>
            <DSBadge color="green" size="sm">TanStack Query</DSBadge>
          </div>
        )}

        {/* ── PANEL DE SEGURIDAD DE TERMINAL (RN-07) ──────────────── */}
        <div className={`rounded-2xl border p-5 ${ds.cardBg} flex flex-col gap-4 shadow-sm`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-3">
              <div
                className={`p-2.5 rounded-xl ${
                  isSessionBlocked
                    ? 'bg-red-500/10 text-red-400'
                    : 'bg-emerald-500/10 text-emerald-400'
                }`}
              >
                <FaShieldAlt size={18} />
              </div>
              <div>
                <h3 className={`font-black text-sm uppercase tracking-wide ${text}`}>
                  Seguridad de Terminal y Detección de Dispositivo / IP (RN-07)
                </h3>
                <p className={`text-xs ${subTx}`}>
                  Identificador del navegador (`X-Terminal-Id`), IP observada por el servidor y sesión operativa
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div
              className={`p-3 rounded-xl border flex flex-col gap-1 ${
                isDark ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${subTx}`}
              >
                <FaLaptop size={11} /> ID Terminal Activo
              </span>
              <span className={`font-mono text-sm font-black ${text}`}>
                {terminalInfo.terminal_id}
              </span>
              <span className="text-[10px] text-gray-400">
                {terminalInfo.navegador_so}
              </span>
            </div>

            <div
              className={`p-3 rounded-xl border flex flex-col gap-1 ${
                isDark ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${subTx}`}
              >
                <FaNetworkWired size={11} /> IP Detectada
              </span>
              <span className="font-mono text-sm font-black text-emerald-400">
                {activeSession?.ip_apertura
                  || terminalInfo.ip_detectada
                  || 'No disponible'}
              </span>
              <span className="text-[10px] text-gray-400">
                Dirección observada por el servidor
              </span>
            </div>

            <div
              className={`p-3 rounded-xl border flex flex-col gap-1 ${
                isDark ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'
              }`}
            >
              <span className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                Terminal en Caja Abierta
              </span>
              <span className={`font-mono text-sm font-black ${text}`}>
                {activeSession
                  ? activeSession.terminal_id || 'Sin vincular'
                  : 'Ninguna caja abierta'}
              </span>
              <span className="text-[10px] text-gray-400">
                {activeSession
                  ? activeSession.codigo_turno
                    || activeSession.ip_detectada
                    || 'Turno activo'
                  : 'Esperando apertura'}
              </span>
            </div>

            <div
              className={`p-3 rounded-xl border flex flex-col justify-between ${
                !activeSession
                  ? isDark
                    ? 'bg-gray-800/40 border-gray-700'
                    : 'bg-gray-50 border-gray-200'
                  : isSessionBlocked
                    ? 'bg-red-500/10 border-red-500/30'
                    : 'bg-emerald-500/10 border-emerald-500/30'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  !activeSession
                    ? subTx
                    : isSessionBlocked
                      ? 'text-red-400'
                      : 'text-emerald-400'
                }`}
              >
                Estado de Terminal
              </span>
              <span
                className={`text-xs font-black uppercase ${
                  !activeSession
                    ? subTx
                    : isSessionBlocked
                      ? 'text-red-400'
                      : 'text-emerald-400'
                }`}
              >
                {!activeSession
                  ? 'Sin turno activo'
                  : isSessionBlocked
                    ? 'Terminal Bloqueada'
                    : 'Terminal Autorizada'}
              </span>
              <span className="text-[10px] text-gray-400">
                {!activeSession
                  ? 'Se vinculará a este terminal al abrir'
                  : isSessionBlocked
                    ? 'Operación/cierre denegado'
                    : 'Acceso exclusivo concedido'}
              </span>
            </div>
          </div>

          {isSessionBlocked && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <FaExclamationTriangle
                    className="text-red-400 shrink-0 mt-0.5"
                    size={18}
                  />
                  <div>
                    <p className="font-bold text-xs text-red-400 uppercase tracking-wide">
                      Acceso Bloqueado: Dispositivo no Autorizado (RN-07)
                    </p>
                    <p className={`text-xs mt-0.5 ${text}`}>
                      Esta caja fue aperturada desde la terminal{' '}
                      <strong>{activeSession.terminal_id}</strong> (IP:{' '}
                      {activeSession.ip_apertura
                        || activeSession.ip_detectada
                        || 'N/D'}
                      ). Por integridad, solo el dispositivo autorizado puede operar o cerrar el turno.
                    </p>
                  </div>
                </div>
              </div>

              {canDesbloquearTerminal && (
                <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-red-500/20">
                  <input
                    type="text"
                    value={unlockMotivo}
                    onChange={(e) => setUnlockMotivo(e.target.value)}
                    placeholder="Motivo de desbloqueo (mín. 5 caracteres)"
                    className={`flex-1 px-3 py-2 rounded-xl border text-xs ${ds.inputCls}`}
                  />
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleMasterForceUnlock(activeSession, 'LIBERAR_TERMINAL')}
                    className="px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs uppercase tracking-wider transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <FaUnlock size={11} /> Transferir a esta Terminal
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleMasterForceUnlock(activeSession, 'CERRAR_FORZADO')}
                    className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs uppercase tracking-wider transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <FaLock size={11} /> Cierre Forzado (Master)
                  </button>
                </div>
              )}
            </div>
          )}

          {unlockNotice && (
            <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2">
              ✓ {unlockNotice}
            </p>
          )}
        </div>

        {/* ── TOP ROW: Status + Manual Movements + Action Form ─── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Status Card + Manual Petty Cash Movements */}
          <div className="lg:col-span-2 flex flex-col gap-5">
            <div className={`rounded-2xl border p-5 flex flex-col gap-4 ${ds.cardBg} relative overflow-hidden`}>
              <div
                className={`absolute -top-8 -right-8 w-32 h-32 rounded-full opacity-10 blur-3xl pointer-events-none ${
                  activeSession ? 'bg-green-400' : 'bg-red-400'
                }`}
              />

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div
                    className={`p-2.5 rounded-xl ${
                      activeSession
                        ? 'bg-green-500/10 text-green-400'
                        : 'bg-gray-500/10 text-gray-400'
                    }`}
                  >
                    <FaCashRegister size={20} />
                  </div>
                  <div>
                    <h2 className={`font-black text-base tracking-tight ${text}`}>
                      Estado de tu Caja
                      {activeSession?.codigo_turno
                        ? ` · ${activeSession.codigo_turno}`
                        : ''}
                    </h2>
                    <p className={`text-xs mt-0.5 ${subTx}`}>
                      {user?.name || 'Usuario'} ·{' '}
                      {getBranchName(userBranchId, estadoSede?.sucursal_nombre)}
                      <span className="mx-2 text-gray-400">•</span>
                      <span className="font-semibold text-yellow-500">
                        Capacidad: {openCountInBranch} / {branchLimit}{' '}
                        {branchLimit === 1 ? 'caja activa' : 'cajas activas'}
                      </span>
                    </p>
                  </div>
                </div>
                <SessionStatusBadge
                  estado={activeSession ? activeSession.estado : 'CERRADA'}
                />
              </div>

              {activeSession ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-1">
                  <StatCard
                    label="Monto Apertura"
                    value={`S/. ${safeNum(
                      activeSession.monto_apertura ?? activeSession.montoApertura,
                    ).toFixed(2)}`}
                    accent="text-yellow-400"
                    sub={
                      fmtDate(
                        activeSession.fecha_apertura || activeSession.fechaApertura,
                      )?.date || '—'
                    }
                    isDark={isDark}
                  />
                  <StatCard
                    label="Ventas Efectivo"
                    value={`S/. ${efectivoVentas.toFixed(2)}`}
                    accent="text-emerald-400"
                    sub={
                      apiMode
                        ? `Ing. man: S/ ${safeNum(activeSession.total_ingresos_manuales).toFixed(2)} · Egr: S/ ${safeNum(activeSession.total_egresos_manuales).toFixed(2)}`
                        : 'Solo transacciones cash'
                    }
                    isDark={isDark}
                  />
                  <StatCard
                    label="Saldo Esperado"
                    value={`S/. ${saldoEsperadoActual.toFixed(2)}`}
                    accent={isDark ? 'text-white' : 'text-gray-900'}
                    sub="Efectivo total en caja"
                    isDark={isDark}
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
                  <span className="text-5xl opacity-25">🏦</span>
                  <p className={`font-bold text-sm ${text}`}>Ningún turno activo</p>
                  <p className={`text-xs max-w-xs ${subTx}`}>
                    Apertura tu turno ingresando el efectivo inicial de caja para comenzar a registrar ventas.
                  </p>
                </div>
              )}
            </div>

            {/* Movimientos Manuales de Caja Chica (`caja.REGISTRAR_MOVIMIENTO_CAJA`) */}
            {activeSession && canRegistrarMovimiento && !isSessionBlocked && (
              <div className={`rounded-2xl border p-5 flex flex-col gap-3 ${ds.cardBg}`}>
                <div className="flex items-center justify-between pb-2 border-b border-gray-200 dark:border-gray-700">
                  <div className="flex items-center gap-2">
                    <FaExchangeAlt className="text-yellow-500" size={13} />
                    <h3 className={`font-bold text-xs uppercase tracking-wider ${text}`}>
                      Ingresos / Egresos Manuales de Caja Chica
                    </h3>
                  </div>
                  <span className={`text-[11px] ${subTx}`}>
                    {activeMovements.length} movimiento(s) en el turno
                  </span>
                </div>

                {movError && (
                  <p className="text-red-400 text-xs py-2 px-3 bg-red-500/10 rounded-xl border border-red-500/20">
                    {movError}
                  </p>
                )}
                {movSuccess && (
                  <p className="text-emerald-400 text-xs py-2 px-3 bg-emerald-500/10 rounded-xl border border-emerald-500/20">
                    ✓ {movSuccess}
                  </p>
                )}

                <form
                  onSubmit={handleRegistrarMovimientoManual}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className={`text-[10px] font-bold uppercase tracking-wider block mb-1 ${subTx}`}>
                      Tipo
                    </label>
                    <select
                      value={movTipo}
                      onChange={(e) => setMovTipo(e.target.value)}
                      className={selectCls}
                    >
                      <option value="INGRESO">INGRESO (+)</option>
                      <option value="EGRESO">EGRESO (-)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className={`text-[10px] font-bold uppercase tracking-wider block mb-1 ${subTx}`}>
                      Monto (S/)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={movMonto}
                      onChange={(e) => setMovMonto(e.target.value)}
                      placeholder="0.00"
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className={`text-[10px] font-bold uppercase tracking-wider block mb-1 ${subTx}`}>
                      Motivo / Sustento
                    </label>
                    <input
                      type="text"
                      value={movMotivo}
                      onChange={(e) => setMovMotivo(e.target.value)}
                      placeholder="Ej. Sencillo o compra urgente"
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="w-full py-2.5 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-60"
                    >
                      Registrar
                    </button>
                  </div>
                </form>

                {activeMovements.length > 0 && (
                  <div className="max-h-36 overflow-y-auto divide-y divide-gray-200 dark:divide-gray-700/60 text-xs mt-1">
                    {activeMovements.slice(-6).reverse().map((m, idx) => {
                      const isIngreso = String(m.tipo || '').includes('INGRESO');
                      return (
                        <div
                          key={m.id || idx}
                          className="py-2 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {isIngreso ? (
                              <FaArrowDown className="text-emerald-400 shrink-0" size={10} />
                            ) : (
                              <FaArrowUp className="text-red-400 shrink-0" size={10} />
                            )}
                            <span className={`truncate ${text}`}>
                              {m.motivo || m.glosa || m.tipo}
                            </span>
                          </div>
                          <span
                            className={`font-bold shrink-0 ${
                              isIngreso ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {isIngreso ? '+' : '-'}S/. {safeNum(m.monto).toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action Form (Apertura / Cierre) */}
          <div className={`rounded-2xl border p-5 ${ds.cardBg}`}>
            {!activeSession ? (
              <form onSubmit={handleAbrirCaja} className="flex flex-col gap-4">
                <div className="flex items-center gap-2 pb-3 border-b border-gray-200 dark:border-gray-700">
                  <FaLockOpen className="text-yellow-400" size={14} />
                  <h3 className={`font-bold text-sm uppercase tracking-wider ${text}`}>
                    Aperturar Turno
                  </h3>
                </div>
                {isBranchLimitReached && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-500 text-xs flex items-start gap-2">
                    <FaExclamationTriangle className="shrink-0 mt-0.5" size={14} />
                    <div>
                      <span className="font-bold">Límite alcanzado:</span> Esta sucursal permite un máximo de {branchLimit}{' '}
                      {branchLimit === 1 ? 'caja activa' : 'cajas activas'} simultáneas y actualmente hay {openCountInBranch} en uso.
                    </div>
                  </div>
                )}
                {aperturaError && (
                  <p className="text-red-400 text-xs py-2 px-3 bg-red-500/10 rounded-xl border border-red-500/20 text-center">
                    {aperturaError}
                  </p>
                )}
                <div className="flex flex-col gap-1">
                  <label className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                    Monto Inicial (Efectivo)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-500">
                      S/.
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={!canAbrirCerrar || busyAction}
                      value={montoApertura}
                      onChange={(e) => setMontoApertura(e.target.value)}
                      placeholder="0.00"
                      className={`w-full pl-10 pr-4 py-3 border rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-50 ${ds.inputCls}`}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                    Observaciones (opcional)
                  </label>
                  <input
                    type="text"
                    disabled={!canAbrirCerrar || busyAction}
                    value={obsApertura}
                    onChange={(e) => setObsApertura(e.target.value)}
                    placeholder="Fondo inicial verificado..."
                    className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-50 ${ds.inputCls}`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={!canAbrirCerrar || busyAction}
                  className="w-full py-3 rounded-xl bg-yellow-500 hover:bg-yellow-400 disabled:opacity-50 text-black font-black text-sm tracking-wide transition-all mt-1 active:scale-95 cursor-pointer"
                >
                  {busyAction ? 'APERTURANDO...' : 'ABRIR CAJA'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleCerrarCaja} className="flex flex-col gap-4">
                <div className="flex items-center gap-2 pb-3 border-b border-gray-200 dark:border-gray-700">
                  <FaLock className="text-yellow-400" size={14} />
                  <h3 className={`font-bold text-sm uppercase tracking-wider ${text}`}>
                    Cierre y Arqueo
                  </h3>
                </div>
                {cierreError && (
                  <p className="text-red-400 text-xs py-2 px-3 bg-red-500/10 rounded-xl border border-red-500/20 text-center">
                    {cierreError}
                  </p>
                )}
                <div className="flex flex-col gap-1">
                  <label className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                    Monto Físico en Caja
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-500">
                      S/.
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={!canAbrirCerrar || isSessionBlocked || busyAction}
                      value={montoCierre}
                      onChange={(e) => setMontoCierre(e.target.value)}
                      placeholder="Conteo físico real"
                      className={`w-full pl-10 pr-4 py-3 border rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-50 ${ds.inputCls}`}
                    />
                  </div>
                </div>

                {montoCierre !== '' &&
                  (() => {
                    const fis = Number.parseFloat(montoCierre) || 0;
                    const esp = saldoEsperadoActual;
                    const dif = fis - esp;
                    return (
                      <div
                        className={`p-3 rounded-xl border text-xs flex flex-col gap-1.5 ${
                          isDark
                            ? 'bg-gray-900/50 border-gray-700'
                            : 'bg-gray-50 border-gray-200'
                        }`}
                      >
                        <div className="flex justify-between">
                          <span className={subTx}>Esperado:</span>
                          <span className={`font-bold ${text}`}>
                            S/. {esp.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className={subTx}>Físico:</span>
                          <span className={`font-bold ${text}`}>
                            S/. {fis.toFixed(2)}
                          </span>
                        </div>
                        <div
                          className={`border-t pt-1.5 mt-0.5 flex justify-between font-black text-sm ${
                            isDark ? 'border-gray-700' : 'border-gray-300'
                          }`}
                        >
                          <span className={text}>Diferencia:</span>
                          {dif > 0.004 ? (
                            <span className="text-emerald-400">
                              +S/. {dif.toFixed(2)}
                            </span>
                          ) : dif < -0.004 ? (
                            <span className="text-red-400">
                              -S/. {Math.abs(dif).toFixed(2)}
                            </span>
                          ) : (
                            <span className="text-gray-400">Cuadrada</span>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                {canConsolidarCierre && cuentasDeposito.length > 0 && (
                  <div
                    className={`p-3 rounded-xl border flex flex-col gap-2 ${
                      isDark
                        ? 'bg-gray-900/50 border-gray-700'
                        : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <label className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                      Consolidar efectivo de cierre a cuenta (opcional)
                    </label>
                    <select
                      value={depositoCuentaId}
                      onChange={(e) => setDepositoCuentaId(e.target.value)}
                      className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputDarkFilled}`}
                    >
                      <option value="">No depositar ahora</option>
                      {cuentasDeposito.map((c) => (
                        <option key={c.id} value={c.id}>
                          {cuentaOptionLabel(c)}
                        </option>
                      ))}
                    </select>
                    {depositoCuentaId && (
                      <>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={depositoMonto}
                          onChange={(e) => setDepositoMonto(e.target.value)}
                          placeholder={`Disponible: ${efectivoDepositable.toFixed(2)}`}
                          className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                        />
                        <p className={`text-[10px] ${subTx}`}>
                          Efectivo disponible para consolidar:{' '}
                          <strong className={text}>
                            {formatMoneda(efectivoDepositable)}
                          </strong>
                        </p>
                      </>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <label className={`text-[10px] font-bold uppercase tracking-wider ${subTx}`}>
                    Observaciones de cierre (opcional)
                  </label>
                  <input
                    type="text"
                    disabled={!canAbrirCerrar || isSessionBlocked || busyAction}
                    value={obsCierre}
                    onChange={(e) => setObsCierre(e.target.value)}
                    placeholder="Detalle de arqueo..."
                    className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-50 ${ds.inputCls}`}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSessionBlocked || !canAbrirCerrar || busyAction}
                  className={`w-full py-3 rounded-xl font-black text-sm tracking-wide transition-all mt-1 ${
                    isSessionBlocked || !canAbrirCerrar || busyAction
                      ? 'bg-gray-600 text-gray-300 cursor-not-allowed opacity-60'
                      : 'bg-red-600 hover:bg-red-500 text-white active:scale-95 cursor-pointer'
                  }`}
                >
                  {isSessionBlocked
                    ? 'BLOQUEADO: TERMINAL NO AUTORIZADA'
                    : busyAction
                      ? 'CERRANDO TURNO...'
                      : 'CERRAR TURNO Y CAJA'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* ── OTRAS CAJAS ACTIVAS EN ESTA SUCURSAL ────────────────── */}
        {otherActiveSessions.length > 0 && (
          <div className={`rounded-2xl border p-4 ${ds.cardBg} flex flex-col gap-3 shadow-sm`}>
            <div className="flex items-center justify-between pb-2 border-b border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-2">
                <FaDesktop className="text-yellow-500" size={14} />
                <h3 className={`font-bold text-xs uppercase tracking-wider ${text}`}>
                  Otras Cajas Activas en esta Sucursal ({otherActiveSessions.length})
                </h3>
              </div>
              <span className="text-[11px] text-gray-400">
                Capacidad de sucursal: {openCountInBranch} / {branchLimit}{' '}
                {branchLimit === 1 ? 'caja activa' : 'cajas activas'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {otherActiveSessions.map((s) => (
                <div
                  key={s.id}
                  className={`p-3 rounded-xl border flex flex-col gap-1.5 ${
                    isDark ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`font-bold text-xs ${text} flex items-center gap-1.5`}>
                      <FaUser size={10} className="text-yellow-500" />
                      {s.usuario_nombre || s.usuarioNombre || 'Cajero'}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-emerald-500/10 text-emerald-400">
                      En Turno
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px] text-gray-400">
                    <span>
                      Terminal:{' '}
                      <strong className="font-mono text-gray-300">
                        {s.terminal_id}
                      </strong>
                    </span>
                    <span>
                      Apertura:{' '}
                      {fmtDate(s.fecha_apertura || s.fechaApertura)?.time || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px] border-t border-gray-200 dark:border-gray-700/60 pt-1">
                    <span className={subTx}>Monto Inicial:</span>
                    <span className={`font-bold ${text}`}>
                      S/. {safeNum(s.monto_apertura ?? s.montoApertura).toFixed(2)}
                    </span>
                  </div>
                  {canDesbloquearTerminal && apiMode && isUuid(s.id) && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleMasterForceUnlock(s, 'CERRAR_FORZADO')}
                      className="mt-1 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-400 font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                    >
                      Cerrar forzado (Master)
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── KPI SUMMARY (`caja.FILTROS_CAJA_ADMIN`) ────────────── */}
        {canFiltrosAdmin && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              {
                label: 'Cajas Abiertas',
                value: totalAbiertos,
                color: 'text-emerald-400',
                icon: <FaCheckCircle size={18} className="text-emerald-400 opacity-60" />,
              },
              {
                label: 'Cajas Cerradas',
                value: totalCerrados,
                color: 'text-gray-400',
                icon: <FaTimesCircle size={18} className="text-gray-400 opacity-60" />,
              },
              {
                label: 'Con Sobrante',
                value: sobrantes,
                color: 'text-blue-400',
                icon: <FaCoins size={18} className="text-blue-400 opacity-60" />,
              },
              {
                label: 'Con Faltante',
                value: faltantes,
                color: 'text-red-400',
                icon: <FaExclamationTriangle size={18} className="text-red-400 opacity-60" />,
              },
            ].map(({ label, value, color, icon }) => (
              <div
                key={label}
                className={`flex items-center gap-3 p-4 rounded-2xl border ${ds.cardBg}`}
              >
                {icon}
                <div>
                  <p className={`text-xs font-medium ${subTx}`}>{label}</p>
                  <p className={`text-2xl font-black ${color}`}>{value}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── AUDIT FILTERS ──────────────────────────────────────── */}
        <div className={`rounded-2xl border ${ds.cardBg}`}>
          <div
            className={`flex items-center justify-between px-5 py-4 border-b ${
              isDark ? 'border-gray-700' : 'border-gray-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <div
                className={`p-2 rounded-lg ${
                  isDark ? 'bg-yellow-500/10' : 'bg-yellow-50'
                }`}
              >
                <FaFilter className="text-yellow-500" size={13} />
              </div>
              <div>
                <h3 className={`font-black text-sm uppercase tracking-wide ${text}`}>
                  {canFiltrosAdmin ? 'Auditoría y Filtros' : 'Mis Turnos'}
                </h3>
                <p className={`text-[10px] mt-0.5 ${subTx}`}>
                  {canFiltrosAdmin
                    ? 'Filtra por sede, cajero, fecha y estado'
                    : 'Historial de tus turnos de caja'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  isDark
                    ? 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20'
                    : 'bg-yellow-50 text-yellow-700 border-yellow-200'
                }`}
              >
                {totalHistoryCount} registros
              </span>
              <button
                type="button"
                onClick={handleReset}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  isDark
                    ? 'border-gray-600 text-gray-400 hover:text-white hover:bg-gray-700'
                    : 'border-gray-300 text-gray-500 hover:bg-gray-100'
                }`}
                title="Limpiar filtros"
              >
                <FaTimes size={10} /> Limpiar
              </button>
            </div>
          </div>

          {canFiltrosAdmin && (
            <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
              {isGlobalScope && (
                <div className="flex flex-col gap-1">
                  <label
                    className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 ${subTx}`}
                  >
                    <FaStore size={9} /> Sucursal
                  </label>
                  <select
                    value={filterSucursal}
                    onChange={(e) => {
                      setFilterSucursal(e.target.value);
                      setCurrentPage(1);
                    }}
                    className={selectCls}
                  >
                    <option value="Todos">Todas las sedes</option>
                    {sucursales.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nombre || s.nombreComercial}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label
                  className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 ${subTx}`}
                >
                  <FaUser size={9} /> Cajero / Usuario
                </label>
                <select
                  value={filterUsuario}
                  onChange={(e) => {
                    setFilterUsuario(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={selectCls}
                >
                  <option value="Todos">Todos los cajeros</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 ${subTx}`}
                >
                  Estado
                </label>
                <select
                  value={filterEstado}
                  onChange={(e) => {
                    setFilterEstado(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={selectCls}
                >
                  <option value="Todos">Todos</option>
                  <option value="ABIERTA">Abierta</option>
                  <option value="CERRADA">Cerrada</option>
                  <option value="BLOQUEADA">Bloqueada</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 ${subTx}`}
                >
                  <FaCalendarAlt size={9} /> Desde
                </label>
                <input
                  type="date"
                  value={filterFechaDesde}
                  onChange={(e) => {
                    setFilterFechaDesde(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={selectCls}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  className={`text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 ${subTx}`}
                >
                  <FaCalendarAlt size={9} /> Hasta
                </label>
                <input
                  type="date"
                  value={filterFechaHasta}
                  onChange={(e) => {
                    setFilterFechaHasta(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={selectCls}
                />
              </div>
            </div>
          )}
        </div>

        {/* ── HISTORY TABLE (25 registros + PaginationBar) ───────── */}
        <div className={`rounded-2xl border overflow-hidden ${ds.cardBg}`}>
          <div
            className={`px-5 py-4 border-b ${
              isDark
                ? 'border-gray-700 bg-gray-800/30'
                : 'border-gray-200 bg-gray-50/60'
            }`}
          >
            <h3 className={`font-black text-sm uppercase tracking-wide ${text}`}>
              Historial de Turnos de Caja
            </h3>
            <p className={`text-xs mt-0.5 ${subTx}`}>
              {canFiltrosAdmin
                ? 'Registro paginado de aperturas y cierres de caja'
                : 'Registro de tus turnos de caja'}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left" style={{ minWidth: 850 }}>
              <thead>
                <tr
                  className={`border-b text-[10px] font-bold uppercase tracking-wider ${subTx} ${
                    isDark
                      ? 'bg-gray-800/50 border-gray-700'
                      : 'bg-gray-50 border-gray-200'
                  }`}
                >
                  <th className="px-5 py-3.5 w-32">Turno / ID</th>
                  <th className="px-5 py-3.5">Sucursal</th>
                  <th className="px-5 py-3.5">Terminal / IP</th>
                  <th className="px-5 py-3.5">Cajero</th>
                  <th className="px-5 py-3.5">Apertura</th>
                  <th className="px-5 py-3.5">Cierre</th>
                  <th className="px-5 py-3.5 text-right">Monto Ini.</th>
                  <th className="px-5 py-3.5 text-right">Ventas Cash</th>
                  <th className="px-5 py-3.5 text-right">Cierre Físico</th>
                  <th className="px-5 py-3.5 text-right">Diferencia</th>
                  <th className="px-5 py-3.5 text-center w-28">Estado</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y ${
                  isDark ? 'divide-gray-700/60' : 'divide-gray-100'
                }`}
              >
                {displayedHistory.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="text-center py-16">
                      <div className="flex flex-col items-center gap-3">
                        <FaCoins size={28} className="opacity-20" />
                        <p className={`text-sm ${subTx} italic`}>
                          No hay registros de caja con los filtros aplicados.
                        </p>
                        {(filterSucursal !== 'Todos'
                          || filterUsuario !== 'Todos'
                          || filterFechaDesde
                          || filterFechaHasta
                          || filterEstado !== 'Todos') && (
                          <button
                            type="button"
                            onClick={handleReset}
                            className="text-xs font-semibold text-yellow-500 hover:underline"
                          >
                            Limpiar todos los filtros
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  displayedHistory.map((s) => {
                    const rawDif = s.diferencia_arqueo ?? s.diferencia;
                    const dif = rawDif != null ? safeNum(rawDif) : null;
                    const normEstado = normalizeCajaEstado(s.estado);
                    const isClosed = normEstado === 'CERRADA';
                    const displayCode =
                      s.codigo_turno
                      || String(s.id).replace('CAJA-', '#');
                    const cierreFis =
                      s.monto_cierre_fisico ?? s.montoCierre;

                    return (
                      <tr
                        key={s.id}
                        className={`transition-colors ${
                          isDark
                            ? 'hover:bg-gray-700/20'
                            : 'hover:bg-yellow-50/40'
                        }`}
                      >
                        <td className="px-5 py-4">
                          <span
                            className={`font-mono text-xs font-bold px-2 py-0.5 rounded-md ${
                              isDark
                                ? 'bg-gray-700 text-gray-300'
                                : 'bg-gray-100 text-gray-600'
                            }`}
                            title={s.id}
                          >
                            {displayCode.length > 16
                              ? `${displayCode.slice(0, 16)}…`
                              : displayCode}
                          </span>
                        </td>

                        <td className="px-5 py-4">
                          <span
                            className={`text-sm font-semibold ${
                              isDark ? 'text-gray-300' : 'text-gray-700'
                            }`}
                          >
                            {getBranchName(
                              s.sucursal_id || s.sucursalId,
                              s.sucursal_nombre,
                            )}
                          </span>
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex flex-col leading-tight">
                            <span
                              className={`font-mono text-xs font-bold ${
                                isDark ? 'text-gray-300' : 'text-gray-700'
                              }`}
                            >
                              {s.terminal_id || 'TERM-LOCAL'}
                            </span>
                            <span className="text-[10px] text-gray-400 font-mono mt-0.5">
                              {s.ip_apertura || s.ip_detectada || 'No disponible'}
                            </span>
                          </div>
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2">
                            <div
                              className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-black ${
                                isDark
                                  ? 'bg-yellow-500/10 text-yellow-400'
                                  : 'bg-yellow-100 text-yellow-700'
                              }`}
                            >
                              {(s.usuario_nombre || s.usuarioNombre || 'U')
                                .charAt(0)
                                .toUpperCase()}
                            </div>
                            <span
                              className={`text-sm font-semibold ${
                                isDark ? 'text-white' : 'text-gray-900'
                              }`}
                            >
                              {s.usuario_nombre || s.usuarioNombre || 'Usuario'}
                            </span>
                          </div>
                        </td>

                        <td className="px-5 py-4">
                          <DateTimeCell
                            iso={s.fecha_apertura || s.fechaApertura}
                            theme={theme}
                          />
                        </td>

                        <td className="px-5 py-4">
                          {isClosed ? (
                            <DateTimeCell
                              iso={s.fecha_cierre || s.fechaCierre}
                              theme={theme}
                            />
                          ) : (
                            <span className={`text-xs italic ${subTx}`}>—</span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-right">
                          <span className={`text-sm font-bold ${subTx}`}>
                            S/.{' '}
                            {safeNum(s.monto_apertura ?? s.montoApertura).toFixed(
                              2,
                            )}
                          </span>
                        </td>

                        <td className="px-5 py-4 text-right">
                          <span className="text-sm font-bold text-emerald-500">
                            S/.{' '}
                            {safeNum(
                              s.total_ventas_efectivo ?? s.efectivoVentas,
                            ).toFixed(2)}
                          </span>
                        </td>

                        <td className="px-5 py-4 text-right">
                          {cierreFis != null ? (
                            <span
                              className={`text-sm font-bold ${
                                isDark ? 'text-white' : 'text-gray-900'
                              }`}
                            >
                              S/. {safeNum(cierreFis).toFixed(2)}
                            </span>
                          ) : (
                            <span className={`text-xs italic ${subTx}`}>
                              En curso
                            </span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-right">
                          {!isClosed || dif == null ? (
                            <span className={`text-xs italic ${subTx}`}>—</span>
                          ) : dif > 0.004 ? (
                            <span className="text-sm font-black text-emerald-400">
                              +S/. {dif.toFixed(2)}
                            </span>
                          ) : dif < -0.004 ? (
                            <span className="text-sm font-black text-red-400">
                              -S/. {Math.abs(dif).toFixed(2)}
                            </span>
                          ) : (
                            <span className={`text-sm font-bold ${subTx}`}>
                              S/. 0.00
                            </span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-center">
                          <SessionStatusBadge estado={s.estado} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <PaginationBar
          currentPage={safePage}
          totalItems={totalHistoryCount}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="sesiones de caja"
          className="rounded-2xl"
        />
      </div>
    </div>
  );
};

export default Caja;
