import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { FaDownload, FaEye, FaHistory, FaLock, FaSearch, FaTimes } from 'react-icons/fa';
import { useAuth } from '../../context/AuthContext';
import { useDS } from '../../hooks/useDS';
import { useAuditoriaQuery, useSucursalesQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { simulatedAudit } from '../../data/simulatedAudit';
import { isApiEnabled } from '../../services/apiClient';
import iamService, { formatApiError } from '../../services/iamService';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import Badge from '../../components/ui/Badge';
import Input from '../../components/ui/Input';
import PageHeader from '../../components/ui/PageHeader';
import EmptyState from '../../components/ui/EmptyState';
import PaginationBar from '../../components/ui/PaginationBar';
import RefreshButton from '../../components/ui/RefreshButton';

const PAGE_SIZE = 25;

const LOCAL_MODULES = [
  'VENTAS', 'CAJA', 'INVENTARIO', 'KARDEX', 'TBF',
  'RENDICIONES', 'FINANZAS', 'TESORERIA', 'CRM', 'EMPRESA',
];

const API_MODULES = [
  { value: 'empresa', label: 'EMPRESA / GOBIERNO' },
  { value: 'perfil', label: 'PERFIL / AUTH' },
  { value: 'ventas_pos', label: 'VENTAS / POS' },
  { value: 'caja', label: 'CAJA' },
  { value: 'tbf', label: 'TBF / CPE' },
  { value: 'inventario_catalogo', label: 'CATÁLOGO / INVENTARIO' },
  { value: 'logistica', label: 'LOGÍSTICA / KARDEX' },
  { value: 'promociones', label: 'PROMOCIONES' },
  { value: 'tesoreria', label: 'TESORERÍA' },
  { value: 'crm_clientes', label: 'CRM / CLIENTES' },
  { value: 'calendario', label: 'CALENDARIO' },
];

const resolveActionColor = (tipoAccion) => {
  const act = String(tipoAccion || '').toUpperCase();
  if (act.includes('ANULAR') || act.includes('ELIMINAR') || act.includes('RECHAZAR')) return 'red';
  if (act.includes('EDITAR') || act.includes('ACTUALIZAR') || act.includes('CAMBIAR_ESTADO')) return 'amber';
  if (act.includes('CREAR') || act.includes('APROBAR') || act.includes('BOOTSTRAP')) return 'green';
  if (act.includes('LOGIN') || act.includes('LOGOUT') || act.includes('TRANSPASAR')) return 'blue';
  return 'gray';
};

const DEFAULT_BRANCHES = [
  { id: '1', nombre: 'Sede Principal' },
  { id: '2', nombre: 'Sede Norte' },
  { id: '3', nombre: 'Sede Sur' },
];

const dateFormat = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : dateFormat.format(date);
};

const normalizeSearch = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const readArray = (key, fallback) => {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return fallback;
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === 'object') : [];
  } catch {
    return [];
  }
};

const downloadCsvText = (csvString, filename = 'auditoria_ersoft.csv') => {
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const InspectionModal = ({ record, onClose }) => {
  const ds = useDS();
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="audit-detail-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={`m-auto w-[calc(100%-2rem)] max-w-5xl max-h-[90vh] overflow-y-auto rounded-2xl border p-0 shadow-2xl backdrop:bg-black/60 ${ds.cardBg} ${ds.text}`}
    >
      <div className="flex flex-col gap-5 p-6">
        <div className={`flex items-center justify-between gap-4 border-b pb-3 ${ds.divider}`}>
          <h3 id="audit-detail-title" className="text-lg font-bold">
            Detalle del registro #{record.id}
          </h3>
          <Btn variant="icon" size="sm" aria-label="Cerrar inspección" onClick={onClose}>
            <FaTimes size={16} />
          </Btn>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Badge color={resolveActionColor(record.tipo_accion)} dot>{record.tipo_accion}</Badge>
          <span className={`text-xs font-semibold ${ds.muted}`}>
            {record.modulo} · {record.sucursal_nombre || 'Alcance Global'}
          </span>
        </div>
        <p className="text-sm">{record.descripcion_legible}</p>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <div>
            <dt className={`text-xs font-semibold uppercase tracking-wider mb-1 ${ds.muted}`}>Usuario</dt>
            <dd>{record.usuario}</dd>
          </div>
          <div>
            <dt className={`text-xs font-semibold uppercase tracking-wider mb-1 ${ds.muted}`}>Dirección IP</dt>
            <dd className="font-mono">{record.ip || 'No registrada'}</dd>
          </div>
          <div>
            <dt className={`text-xs font-semibold uppercase tracking-wider mb-1 ${ds.muted}`}>Fecha exacta</dt>
            <dd>
              <time dateTime={record.fecha_hora}>{formatDate(record.fecha_hora)} (UTC−05:00)</time>
              <span className={`block text-xs font-mono mt-1 break-all ${ds.muted}`}>{record.fecha_hora}</span>
            </dd>
          </div>
        </dl>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            ['Datos Previos (JSON)', record.datos_previos_json],
            ['Datos Nuevos (JSON)', record.datos_nuevos_json],
          ].map(([title, data]) => (
            <Card key={title} variant="flat" className="min-w-0">
              <h4 className={`text-xs font-bold uppercase tracking-wider mb-3 ${ds.muted}`}>{title}</h4>
              <pre
                tabIndex={0}
                aria-label={title}
                className="text-xs leading-relaxed font-mono overflow-auto max-h-80 whitespace-pre-wrap break-words"
              >
                {JSON.stringify(data ?? null, null, 2)}
              </pre>
            </Card>
          ))}
        </div>
        <div className="flex justify-end">
          <Btn variant="secondary" onClick={onClose}>Cerrar</Btn>
        </div>
      </div>
    </dialog>
  );
};

const AuditContent = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();

  const canInspectJson = can('auditoria', 'INSPECCIONAR_JSON') || can('auditoria', 'VER');
  const canExportCsv = can('auditoria', 'EXPORTAR_BITACORA');

  const [localLogs, setLocalLogs] = useState(() => (
    isApiEnabled() ? [] : readArray('ersoft_auditoria_log', simulatedAudit)
  ));
  const [localBranches, setLocalBranches] = useState(() => readArray('ersoft_sucursales', DEFAULT_BRANCHES));
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const [currentPage, setCurrentPage] = useState(1);

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('TODOS');
  const [moduleFilter, setModuleFilter] = useState('TODOS');
  const [actionFilter, setActionFilter] = useState('TODOS');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const hasBranch =
    effectiveSucursalId !== null && effectiveSucursalId !== undefined && effectiveSucursalId !== '';

  const sucursalesQuery = useSucursalesQuery();
  const branches = useMemo(
    () => (isApiEnabled() && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0
      ? sucursalesQuery.data
      : localBranches),
    [localBranches, sucursalesQuery.data],
  );

  const selectedSucParam = useMemo(
    () => (isGlobalScope
      ? (branchFilter !== 'TODOS' && iamService.isUuid(branchFilter) ? branchFilter : undefined)
      : (hasBranch && iamService.isUuid(effectiveSucursalId) ? String(effectiveSucursalId) : undefined)),
    [branchFilter, effectiveSucursalId, hasBranch, isGlobalScope],
  );

  const auditQueryParams = useMemo(
    () => ({
      sucursal_id: selectedSucParam,
      modulo: moduleFilter !== 'TODOS' ? moduleFilter : undefined,
      tipo_accion: actionFilter !== 'TODOS' ? actionFilter : undefined,
      desde: desde || undefined,
      hasta: hasta || undefined,
      q: search.trim() || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    }),
    [actionFilter, currentPage, desde, hasta, moduleFilter, search, selectedSucParam],
  );

  const auditoriaQuery = useAuditoriaQuery(auditQueryParams, { branches });

  const logs = useMemo(
    () => (isApiEnabled() ? (auditoriaQuery.data?.items || []) : localLogs),
    [auditoriaQuery.data, localLogs],
  );
  const totalApiLogs = auditoriaQuery.data?.total ?? 0;
  const loading = isApiEnabled() ? auditoriaQuery.isLoading : false;
  const apiError = exportError || (
    isApiEnabled() && auditoriaQuery.error
      ? formatApiError(auditoriaQuery.error, 'No se pudo consultar la bitácora de auditoría.')
      : ''
  );

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    setExportError('');
    try {
      await Promise.all([
        sucursalesQuery.refetch(),
        auditoriaQuery.refetch({ throwOnError: true }),
      ]);
    } catch (err) {
      setExportError(formatApiError(err, 'No se pudo consultar la bitácora de auditoría.'));
    } finally {
      setManualRefreshing(false);
    }
  };

  useEffect(() => {
    if (isApiEnabled()) {
      return undefined;
    }

    const refresh = () => {
      setLocalLogs(readArray('ersoft_auditoria_log', simulatedAudit));
      setLocalBranches(readArray('ersoft_sucursales', DEFAULT_BRANCHES));
    };
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const allowedLogs = useMemo(
    () =>
      isApiEnabled()
        ? logs
        : logs.filter((log) => isGlobalScope || (hasBranch && String(log.sucursal_id) === String(effectiveSucursalId))),
    [effectiveSucursalId, hasBranch, isGlobalScope, logs],
  );

  const branchOptions = useMemo(() => {
    const branchNames = new Map();
    allowedLogs.forEach((log) => {
      if (log.sucursal_id != null) {
        branchNames.set(String(log.sucursal_id), log.sucursal_nombre || `Sucursal ${log.sucursal_id}`);
      }
    });
    branches.forEach((branch) => {
      if (branch.id != null) {
        branchNames.set(
          String(branch.id),
          branch.nombre || branch.nombreComercial || `Sucursal ${branch.id}`,
        );
      }
    });
    if (hasBranch && !branchNames.has(String(effectiveSucursalId))) {
      branchNames.set(
        String(effectiveSucursalId),
        user?.sucursal_nombre || user?.sucursalName || `Sucursal ${effectiveSucursalId}`,
      );
    }
    return [...branchNames].filter(([id]) => isGlobalScope || id === String(effectiveSucursalId));
  }, [allowedLogs, branches, effectiveSucursalId, hasBranch, isGlobalScope, user]);

  const selectedBranch = isGlobalScope ? branchFilter : (hasBranch ? String(effectiveSucursalId) : '');

  const filteredLocalLogs = useMemo(() => {
    if (isApiEnabled()) return logs;
    const query = normalizeSearch(search.trim());
    return allowedLogs
      .filter((log) => {
        const logDay = log.fecha_hora ? String(log.fecha_hora).slice(0, 10) : '';
        const inFrom = !desde || (logDay && logDay >= desde);
        const inTo = !hasta || (logDay && logDay <= hasta);
        return (
          inFrom
          && inTo
          && (selectedBranch === 'TODOS' || String(log.sucursal_id) === selectedBranch)
          && (moduleFilter === 'TODOS' || String(log.modulo).toUpperCase() === moduleFilter.toUpperCase())
          && (actionFilter === 'TODOS' || String(log.tipo_accion).toUpperCase() === actionFilter.toUpperCase())
          && normalizeSearch(`${log.usuario} ${log.descripcion_legible}`).includes(query)
        );
      })
      .sort((a, b) => new Date(b.fecha_hora).getTime() - new Date(a.fecha_hora).getTime());
  }, [actionFilter, allowedLogs, desde, hasta, logs, moduleFilter, search, selectedBranch]);

  const visibleLogs = isApiEnabled()
    ? logs
    : filteredLocalLogs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const totalLogsCount = isApiEnabled() ? totalApiLogs : filteredLocalLogs.length;

  const actionOptions = useMemo(() => {
    if (isApiEnabled()) {
      const base = [
        'LOGIN',
        'LOGOUT',
        'BOOTSTRAP_MASTER',
        'ACTUALIZAR_PERFIL',
        'ACTUALIZAR_EMPRESA',
        'CREAR_SUCURSAL',
        'ACTUALIZAR_SUCURSAL',
        'CAMBIAR_ESTADO_SUCURSAL',
        'CREAR_SERIE',
        'ACTUALIZAR_SERIE',
        'CREAR_METODO_PAGO',
        'ACTUALIZAR_METODO_PAGO',
        'ELIMINAR_METODO_PAGO',
        'CREAR_ROL',
        'ACTUALIZAR_ROL',
        'ELIMINAR_ROL',
        'CREAR_USUARIO',
        'ACTUALIZAR_USUARIO',
        'CAMBIAR_ESTADO_USUARIO',
      ];
      const dynamic = logs.map((l) => l.tipo_accion).filter(Boolean);
      return [...new Set([...base, ...dynamic])];
    }
    return ['ANULAR', 'ELIMINAR', 'EDITAR', 'CREAR', 'APROBAR', 'TRANSPASAR'];
  }, [logs]);

  const handleExportCsv = async () => {
    if (!canExportCsv) return;
    setExporting(true);
    setExportError('');
    try {
      if (isApiEnabled()) {
        const csvText = await iamService.exportAuditoriaCsv({
          sucursal_id: selectedSucParam,
          modulo: moduleFilter !== 'TODOS' ? moduleFilter : undefined,
          tipo_accion: actionFilter !== 'TODOS' ? actionFilter : undefined,
          desde: desde || undefined,
          hasta: hasta || undefined,
          q: search.trim() || undefined,
        });
        downloadCsvText(csvText || '', 'auditoria_ersoft.csv');
      } else {
        const header = 'id,fecha_hora,usuario,sucursal,modulo,tipo_accion,descripcion,ip';
        const rows = filteredLocalLogs.map((r) =>
          [
            r.id,
            r.fecha_hora,
            `"${String(r.usuario || '').replace(/"/g, '""')}"`,
            `"${String(r.sucursal_nombre || '').replace(/"/g, '""')}"`,
            r.modulo,
            r.tipo_accion,
            `"${String(r.descripcion_legible || '').replace(/"/g, '""')}"`,
            r.ip || '',
          ].join(','),
        );
        downloadCsvText([header, ...rows].join('\n'), 'auditoria_ersoft.csv');
      }
    } catch (err) {
      setExportError(formatApiError(err, 'No se pudo exportar la bitácora CSV.'));
    } finally {
      setExporting(false);
    }
  };

  const selectedRecord = allowedLogs.find((log) => String(log.id) === String(selectedId));
  const labelClass = `text-xs font-semibold uppercase tracking-wider ${ds.muted}`;

  return (
    <div className={`flex flex-col h-full min-h-0 -m-6 ${ds.pageBg} ${ds.text}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-2.5">
            {isApiEnabled() && (
              <RefreshButton onRefresh={handleManualRefresh} />
            )}
            {canExportCsv && (
              <Btn
                variant="secondary"
                size="sm"
                leftIcon={<FaDownload size={11} />}
                disabled={exporting}
                onClick={handleExportCsv}
              >
                {exporting ? 'Exportando…' : 'Exportar CSV'}
              </Btn>
            )}
            <Badge color="gray" dot>Solo lectura</Badge>
          </div>
        }
      />

      <div className="flex-1 flex flex-col gap-6 px-6 md:px-10 py-6 max-w-7xl mx-auto w-full pb-10 overflow-y-auto">
        <div className={`flex items-center gap-2 pb-2 border-b ${ds.divider}`}>
          <FaHistory className="text-yellow-500" />
          <h2 className="font-bold text-base uppercase tracking-wider">Auditoría del Sistema</h2>
        </div>

        {apiError && (
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs font-semibold text-red-400 flex items-center justify-between gap-2">
            <span>{apiError}</span>
            {exportError && (
              <button type="button" onClick={() => setExportError('')} className="hover:opacity-75">
                <FaTimes size={12} />
              </button>
            )}
          </div>
        )}

        <Card padding="none" className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-4 items-end">
          <div className="flex flex-col gap-1 xl:col-span-2">
            <label htmlFor="audit-search" className={labelClass}>Buscar</label>
            <Input
              id="audit-search"
              type="search"
              leftIcon={<FaSearch size={13} />}
              placeholder="Usuario o descripción…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-branch" className={labelClass}>
              Sucursal {!isGlobalScope && <FaLock className="inline" size={10} />}
            </label>
            <Input
              as="select"
              id="audit-branch"
              value={selectedBranch}
              disabled={!isGlobalScope}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {isGlobalScope && (
                <option value="TODOS" className={ds.dropBg}>Todas las Sucursales (Global)</option>
              )}
              {!isGlobalScope && !hasBranch && <option value="">Sin sucursal asignada</option>}
              {branchOptions.map(([id, name]) => (
                <option key={id} value={id} className={ds.dropBg}>{name}</option>
              ))}
            </Input>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-module" className={labelClass}>Módulo</label>
            <Input
              as="select"
              id="audit-module"
              value={moduleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="TODOS" className={ds.dropBg}>TODOS</option>
              {isApiEnabled()
                ? API_MODULES.map((m) => (
                    <option key={m.value} value={m.value} className={ds.dropBg}>{m.label}</option>
                  ))
                : LOCAL_MODULES.map((value) => (
                    <option key={value} value={value} className={ds.dropBg}>{value}</option>
                  ))}
            </Input>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-action" className={labelClass}>Tipo de acción</label>
            <Input
              as="select"
              id="audit-action"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="TODOS" className={ds.dropBg}>Todas las acciones</option>
              {actionOptions.map((value) => (
                <option key={value} value={value} className={ds.dropBg}>{value}</option>
              ))}
            </Input>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="audit-desde" className={labelClass}>Desde</label>
              <Input
                id="audit-desde"
                type="date"
                value={desde}
                onChange={(e) => {
                  setDesde(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="audit-hasta" className={labelClass}>Hasta</label>
              <Input
                id="audit-hasta"
                type="date"
                value={hasta}
                onChange={(e) => {
                  setHasta(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
          </div>
        </Card>

        <p role="status" className={`text-xs ${ds.muted}`}>
          {manualRefreshing
            ? 'Consultando registros de auditoría en el servidor…'
            : `${totalLogsCount} registros · Paginación estándar de 25 · Hora de Lima (UTC−05:00)`}
        </p>

        <Card padding="none" className="overflow-x-auto shrink-0">
          <table className="w-full text-left border-collapse min-w-[1000px]">
            <caption className="sr-only">Registro cronológico de auditoría</caption>
            <thead>
              <tr className={`border-b ${ds.divider} ${ds.isDark ? 'bg-gray-800/50' : 'bg-gray-50'}`}>
                {['Fecha y hora', 'Usuario', 'Sucursal', 'Módulo', 'Acción', 'Descripción', 'Detalle'].map((label) => (
                  <th key={label} scope="col" className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleLogs.map((record) => (
                <tr
                  key={record.id}
                  className={`border-b last:border-0 transition-colors ${ds.divider} ${ds.isDark ? 'hover:bg-gray-700/20' : 'hover:bg-gray-50/50'}`}
                >
                  <td className={`px-6 py-4 text-xs whitespace-nowrap ${ds.muted}`}>
                    <time dateTime={record.fecha_hora}>{formatDate(record.fecha_hora)}</time>
                  </td>
                  <td className="px-6 py-4 text-sm font-semibold">{record.usuario}</td>
                  <td className="px-6 py-4 text-sm">{record.sucursal_nombre || 'Alcance Global'}</td>
                  <td className={`px-6 py-4 text-xs font-medium ${ds.muted}`}>{record.modulo}</td>
                  <td className="px-6 py-4">
                    <Badge color={resolveActionColor(record.tipo_accion)} dot>{record.tipo_accion}</Badge>
                  </td>
                  <td className="px-6 py-4 text-sm min-w-64">{record.descripcion_legible}</td>
                  <td className="px-6 py-4 text-right">
                    {canInspectJson && (
                      <Btn
                        variant="secondary"
                        size="sm"
                        leftIcon={<FaEye size={12} />}
                        aria-label={`Inspeccionar registro ${record.id}`}
                        onClick={() => setSelectedId(record.id)}
                      >
                        Inspeccionar
                      </Btn>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && visibleLogs.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      icon={<FaHistory />}
                      title="No se encontraron registros"
                      message={
                        !isGlobalScope && !hasBranch
                          ? 'No tienes una sucursal asignada para consultar la auditoría.'
                          : 'No hay eventos para tu alcance y los filtros seleccionados.'
                      }
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <PaginationBar
            currentPage={currentPage}
            totalItems={totalLogsCount}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
            itemLabel="registros"
          />
        </Card>
      </div>

      {selectedRecord && (
        <InspectionModal record={selectedRecord} onClose={() => setSelectedId(null)} />
      )}
    </div>
  );
};

const Auditoria = () => {
  const { user, isHydrating, authReady } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  if (isHydrating || !authReady) return null;
  if (!can('auditoria', 'VER')) return <Navigate to="/principal" replace />;
  return <AuditContent key={`${user.id}:${user.rol}:${isGlobalScope}:${effectiveSucursalId}`} />;
};

export default Auditoria;
