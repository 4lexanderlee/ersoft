import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useInventario } from '../context/InventarioContext';
import { useDS } from '../hooks/useDS';
import { useLotesQuery } from '../hooks/useCatalogoQueries';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import { isApiEnabled } from '../services/apiClient';
import {
  LOTE_ESTADOS,
  LOTE_ESTADO_LABELS,
  formatCatalogoApiError,
  isLoteActivo,
  normalizeLoteEstado,
} from '../services/catalogoService';
import {
  FaPlus,
  FaBoxOpen,
  FaTrash,
  FaSearch,
  FaCheckCircle,
  FaExclamationTriangle,
} from 'react-icons/fa';
import PageHeader from '../components/ui/PageHeader';
import Btn from '../components/ui/Btn';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import RefreshButton from '../components/ui/RefreshButton';
import PaginationBar from '../components/ui/PaginationBar';

const PAGE_SIZE = 25;

const DEFAULT_SUCURSALES = [
  { id: '1', nombre: 'Sede Principal' },
  { id: '2', nombre: 'Sede Norte' },
  { id: '3', nombre: 'Sede Sur' },
];

const loadFallbackSucursales = () => {
  try {
    const saved = localStorage.getItem('ersoft_sucursales');
    return saved ? JSON.parse(saved) : DEFAULT_SUCURSALES;
  } catch {
    return DEFAULT_SUCURSALES;
  }
};

const LOTE_BADGE_COLORS = {
  ACTIVO: 'green',
  CERRADO: 'gray',
  AGOTADO: 'amber',
  VENCIDO: 'red',
};

const Lotes = () => {
  const { user, verifyPassword, verifyPasswordAsync } = useAuth();
  const {
    lotes,
    productos,
    createLote,
    changeLoteEstado,
    cerrarLote,
    deleteLote,
    almacenes,
    refreshData,
  } = useInventario();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const sucursalesQuery = useSucursalesQuery();
  const navigate = useNavigate();
  const ds = useDS();

  const apiMode = isApiEnabled();
  const canManageLotes = can('logistica', 'GESTIONAR_LOTES');

  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return loadFallbackSucursales();
  }, [apiMode, sucursalesQuery.data]);

  const userSucursalId =
    (!isGlobalScope && effectiveSucursalId ? String(effectiveSucursalId) : null)
    || (user?.assigned_sucursal_id ? String(user.assigned_sucursal_id) : null)
    || (user?.sucursalId ? String(user.sucursalId) : '1');

  // Filters & Pagination (25 per page)
  const [filterAlmacenId, setFilterAlmacenId] = useState('');
  const [filterEstado, setFilterEstado] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [nombre, setNombre] = useState('');
  const [selectedAlmacenId, setSelectedAlmacenId] = useState('');
  const [fechaVencimiento, setFechaVencimiento] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [almacenError, setAlmacenError] = useState('');
  const [pwd, setPwd] = useState('');
  const [pwdError, setPwdError] = useState('');

  // Status Change Modal (API supports ACTIVO/CERRADO/AGOTADO/VENCIDO; offline supports Cerrar)
  const [statusModalTarget, setStatusModalTarget] = useState(null); // { lote, nextEstado }
  const [statusPwd, setStatusPwd] = useState('');
  const [statusError, setStatusError] = useState('');

  // Delete closed lot modal (offline mode only)
  const [deletingLoteId, setDeletingLoteId] = useState(null);
  const [deletePwd, setDeletePwd] = useState('');
  const [deleteError, setDeleteError] = useState('');

  const [busy, setBusy] = useState(false);
  const [syncBanner, setSyncBanner] = useState(null);
  const [actionAlert, setActionAlert] = useState(null);

  const lotesQueryParams = useMemo(
    () => ({
      almacen_id: filterAlmacenId || undefined,
      estado: filterEstado || undefined,
      q: searchQ.trim() || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    }),
    [currentPage, filterAlmacenId, filterEstado, searchQ],
  );
  const lotesPageQuery = useLotesQuery(lotesQueryParams);

  const getBranchName = (sucId, fallbackName = '') => {
    if (fallbackName) return fallbackName;
    const s = sucursales.find((x) => String(x.id) === String(sucId));
    return s ? (s.nombre || s.nombreComercial) : `Sucursal ${sucId}`;
  };

  const allowedAlmacenes = useMemo(
    () =>
      almacenes.filter(
        (w) =>
          w.activo !== false
          && (isGlobalScope || String(w.sucursalId) === String(userSucursalId)),
      ),
    [almacenes, isGlobalScope, userSucursalId],
  );

  // Offline filtering + pagination
  const localFilteredLotes = useMemo(() => {
    if (apiMode) return [];
    let list = lotes.filter((l) => {
      if (!isGlobalScope) {
        const alm = almacenes.find((a) => String(a.id) === String(l.almacenId));
        if (!alm || String(alm.sucursalId) !== String(userSucursalId)) return false;
      }
      if (filterAlmacenId && String(l.almacenId) !== String(filterAlmacenId)) {
        return false;
      }
      if (filterEstado && normalizeLoteEstado(l.estado) !== filterEstado) {
        return false;
      }
      if (searchQ.trim()) {
        const q = searchQ.trim().toLowerCase();
        const matchName = String(l.nombre || '').toLowerCase().includes(q);
        const matchCode = String(l.codigo || '').toLowerCase().includes(q);
        if (!matchName && !matchCode) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      const aAct = isLoteActivo(a);
      const bAct = isLoteActivo(b);
      if (aAct && !bAct) return -1;
      if (!aAct && bAct) return 1;
      return Number(b.id || 0) - Number(a.id || 0);
    });
    return list;
  }, [
    almacenes,
    apiMode,
    filterAlmacenId,
    filterEstado,
    isGlobalScope,
    lotes,
    searchQ,
    userSucursalId,
  ]);

  const totalLotesCount = apiMode
    ? Number(lotesPageQuery.data?.total ?? 0)
    : localFilteredLotes.length;
  const totalPages = Math.max(1, Math.ceil(totalLotesCount / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const displayedLotes = useMemo(() => {
    if (apiMode) {
      return lotesPageQuery.data?.items ?? [];
    }
    const start = (safePage - 1) * PAGE_SIZE;
    return localFilteredLotes.slice(start, start + PAGE_SIZE);
  }, [apiMode, localFilteredLotes, lotesPageQuery.data, safePage]);

  const handleManualRefresh = async () => {
    setActionAlert(null);
    try {
      if (apiMode) {
        await Promise.all([refreshData(), lotesPageQuery.refetch()]);
        setSyncBanner('Lotes sincronizados con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } else {
        await refreshData();
      }
    } catch (err) {
      setActionAlert(formatCatalogoApiError(err, 'No se pudo refrescar los lotes.'));
    }
  };

  const handleCreate = async () => {
    if (!canManageLotes || !nombre.trim()) return;
    if (!selectedAlmacenId) {
      setAlmacenError('El almacén es obligatorio');
      return;
    }

    setBusy(true);
    setPwdError('');
    setActionAlert(null);
    try {
      const ok = verifyPasswordAsync
        ? await verifyPasswordAsync(pwd)
        : verifyPassword(pwd);
      if (!ok) {
        setPwdError('Contraseña incorrecta');
        return;
      }

      if (apiMode) {
        await createLote({
          nombre: nombre.trim(),
          almacen_id: selectedAlmacenId,
          fecha_vencimiento: fechaVencimiento || null,
          observaciones: observaciones.trim() || null,
          estado: 'ACTIVO',
        });
      } else {
        await createLote(nombre.trim(), selectedAlmacenId);
      }

      setNombre('');
      setSelectedAlmacenId('');
      setFechaVencimiento('');
      setObservaciones('');
      setPwd('');
      setPwdError('');
      setAlmacenError('');
      setShowCreateForm(false);
    } catch (err) {
      setActionAlert(formatCatalogoApiError(err, 'No se pudo crear el lote.'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusModalTarget || !canManageLotes) return;
    setBusy(true);
    setStatusError('');
    try {
      const ok = verifyPasswordAsync
        ? await verifyPasswordAsync(statusPwd)
        : verifyPassword(statusPwd);
      if (!ok) {
        setStatusError('Contraseña incorrecta');
        return;
      }

      if (apiMode) {
        await changeLoteEstado(statusModalTarget.lote.id, statusModalTarget.nextEstado);
      } else {
        await cerrarLote(statusModalTarget.lote.id);
      }

      setStatusModalTarget(null);
      setStatusPwd('');
      setStatusError('');
    } catch (err) {
      setStatusError(
        formatCatalogoApiError(err, 'No se pudo actualizar el estado del lote.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setDeleteError('');
    try {
      const ok = verifyPasswordAsync
        ? await verifyPasswordAsync(deletePwd)
        : verifyPassword(deletePwd);
      if (!ok) {
        setDeleteError('Contraseña incorrecta');
        return;
      }
      await deleteLote(deletingLoteId);
      setDeletingLoteId(null);
      setDeletePwd('');
      setDeleteError('');
    } catch (err) {
      setDeleteError(formatCatalogoApiError(err, 'No se pudo eliminar el lote.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      {/* ── Header ── */}
      <PageHeader
        onBack={() => navigate('/inventario')}
        backLabel="Inventario"
        right={
          <div className="flex items-center gap-2">
            <RefreshButton onRefresh={handleManualRefresh} />
            {canManageLotes && (
              <Btn
                variant="primary"
                size="sm"
                leftIcon={<FaPlus size={11} />}
                onClick={() => setShowCreateForm(!showCreateForm)}
                className="bg-yellow-500! text-black! hover:bg-yellow-400!"
              >
                Nuevo Lote
              </Btn>
            )}
          </div>
        }
      />

      {syncBanner && (
        <div
          role="status"
          className="mx-6 mt-3 px-4 py-2 rounded-xl border border-green-500/40 bg-green-500/10 text-green-500 text-xs font-semibold flex items-center gap-2"
        >
          <FaCheckCircle />
          <span>{syncBanner}</span>
        </div>
      )}

      {actionAlert && (
        <div
          role="alert"
          className="mx-6 mt-3 px-4 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-400 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <FaExclamationTriangle />
            <span>{actionAlert}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionAlert(null)}
            className="text-red-300 hover:text-white font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── Filter Bar ── */}
      <div className="mx-6 mt-4">
        <Card padding="sm" className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
              Buscar Lote
            </label>
            <div className="relative">
              <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={11} />
              <input
                value={searchQ}
                onChange={(e) => { setSearchQ(e.target.value); setCurrentPage(1); }}
                placeholder="Nombre o código de lote..."
                className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
              />
            </div>
          </div>

          <div className="w-48">
            <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
              Almacén
            </label>
            <select
              value={filterAlmacenId}
              onChange={(e) => { setFilterAlmacenId(e.target.value); setCurrentPage(1); }}
              className={`w-full px-3 py-2 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="">Todos los almacenes</option>
              {allowedAlmacenes.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.nombre}
                </option>
              ))}
            </select>
          </div>

          <div className="w-44">
            <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
              Estado
            </label>
            <select
              value={filterEstado}
              onChange={(e) => { setFilterEstado(e.target.value); setCurrentPage(1); }}
              className={`w-full px-3 py-2 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="">Todos los estados</option>
              {LOTE_ESTADOS.map((est) => (
                <option key={est} value={est}>
                  {est} ({LOTE_ESTADO_LABELS[est]})
                </option>
              ))}
            </select>
          </div>
        </Card>
      </div>

      {/* ── Create Form ── */}
      {canManageLotes && showCreateForm && (
        <div className="mx-6 mt-4">
          <Card>
            <h3 className={`font-bold text-base mb-4 ${ds.text}`}>Crear Nuevo Lote</h3>
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={`text-xs uppercase font-semibold ${ds.muted}`}>
                    Nombre del Lote
                  </label>
                  <input
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="ej. Lote Enero 2026"
                    className={`w-full mt-1 px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                  />
                </div>
                <div>
                  <label className={`text-xs uppercase font-semibold ${ds.muted}`}>
                    Seleccionar Almacén
                  </label>
                  {almacenError && <p className="text-red-400 text-xs mt-1">{almacenError}</p>}
                  <select
                    value={selectedAlmacenId}
                    onChange={(e) => { setSelectedAlmacenId(e.target.value); setAlmacenError(''); }}
                    className={`w-full mt-1 px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                  >
                    <option value="">-- Selecciona un Almacén --</option>
                    {allowedAlmacenes.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.nombre} {isGlobalScope ? `(${getBranchName(w.sucursalId, w.sucursal_nombre)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {apiMode && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={`text-xs uppercase font-semibold ${ds.muted}`}>
                      Fecha de Vencimiento (Opcional)
                    </label>
                    <input
                      type="date"
                      value={fechaVencimiento}
                      onChange={(e) => setFechaVencimiento(e.target.value)}
                      className={`w-full mt-1 px-4 py-2 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`text-xs uppercase font-semibold ${ds.muted}`}>
                      Observaciones (Opcional)
                    </label>
                    <input
                      value={observaciones}
                      onChange={(e) => setObservaciones(e.target.value)}
                      placeholder="Nota interna de recepción..."
                      className={`w-full mt-1 px-4 py-2 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className={`text-xs uppercase font-semibold ${ds.muted}`}>
                  Confirmar con contraseña
                </label>
                {pwdError && <p className="text-red-400 text-xs mt-1">{pwdError}</p>}
                <input
                  type="password"
                  value={pwd}
                  disabled={busy}
                  onChange={(e) => { setPwd(e.target.value); setPwdError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
                  placeholder={isGlobalScope ? 'Contraseña del master' : 'Tu contraseña'}
                  className={`w-full mt-1 px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                />
              </div>
              <div className="flex gap-3">
                <Btn
                  variant="secondary"
                  fullWidth
                  disabled={busy}
                  onClick={() => {
                    setShowCreateForm(false);
                    setNombre('');
                    setSelectedAlmacenId('');
                    setFechaVencimiento('');
                    setObservaciones('');
                    setPwd('');
                    setAlmacenError('');
                    setPwdError('');
                  }}
                >
                  Cancelar
                </Btn>
                <Btn
                  variant="primary"
                  fullWidth
                  disabled={busy || !nombre.trim()}
                  onClick={handleCreate}
                  className="bg-yellow-500! text-black! hover:bg-yellow-400!"
                >
                  {busy ? 'Creando…' : 'Crear Lote'}
                </Btn>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ── Lots grid ── */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {displayedLotes.length === 0 ? (
          <EmptyState
            icon={<FaBoxOpen />}
            title="Sin lotes"
            message="No hay lotes que coincidan con los filtros seleccionados."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayedLotes.map((lote) => {
              const normEstado = normalizeLoteEstado(lote.estado);
              const isActive = normEstado === 'ACTIVO';
              const almacen = almacenes.find((w) => String(w.id) === String(lote.almacenId));
              const almacenNombre =
                lote.almacen_nombre
                || (almacen ? almacen.nombre : `Almacén ${lote.almacenId || 'N/A'}`);
              const itemsCount =
                apiMode && lote.total_items !== undefined
                  ? lote.total_items
                  : productos.filter((p) => String(p.loteId) === String(lote.id)).length;

              return (
                <Card
                  key={lote.id}
                  className={
                    isActive
                      ? ds.isDark
                        ? 'border-yellow-500/50 ring-1 ring-yellow-500/30'
                        : 'border-yellow-400 ring-1 ring-yellow-300'
                      : ''
                  }
                >
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className={`font-bold text-base ${ds.text}`}>{lote.nombre}</h3>
                        {lote.codigo && (
                          <span className="text-[11px] font-mono text-gray-400">{lote.codigo}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge color={LOTE_BADGE_COLORS[normEstado] || 'gray'} dot>
                          {normEstado}
                        </Badge>
                        {!apiMode && !isActive && canManageLotes && (
                          <button
                            type="button"
                            onClick={() => setDeletingLoteId(lote.id)}
                            title="Eliminar lote cerrado"
                            className="p-1.5 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                          >
                            <FaTrash size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-y-2 text-sm">
                      <span className={ds.muted}>Almacén</span>
                      <span className={`font-semibold ${ds.text}`}>{almacenNombre}</span>
                      <span className={ds.muted}>Fecha inicio</span>
                      <span className={`font-semibold ${ds.text}`}>{lote.fechaCreacion}</span>
                      {lote.fecha_vencimiento && (
                        <>
                          <span className={ds.muted}>Vencimiento</span>
                          <span className={`font-semibold ${ds.text}`}>{lote.fecha_vencimiento}</span>
                        </>
                      )}
                      {lote.fechaCierre && (
                        <>
                          <span className={ds.muted}>Fecha cierre</span>
                          <span className={`font-semibold ${ds.text}`}>{lote.fechaCierre}</span>
                        </>
                      )}
                      <span className={ds.muted}>Ítems registrados</span>
                      <span className={`font-semibold ${ds.text}`}>{itemsCount}</span>
                      {apiMode && (
                        <>
                          <span className={ds.muted}>Unidades en stock</span>
                          <span className={`font-semibold text-yellow-500 ${ds.text}`}>
                            {Number(lote.unidades_stock ?? 0)}
                          </span>
                        </>
                      )}
                    </div>

                    {canManageLotes && (
                      apiMode ? (
                        <div className="pt-1 flex items-center gap-2">
                          <label className={`text-xs font-semibold ${ds.muted}`}>Cambiar estado:</label>
                          <select
                            value={normEstado}
                            onChange={(e) => {
                              const targetEst = e.target.value;
                              if (targetEst !== normEstado) {
                                setStatusModalTarget({ lote, nextEstado: targetEst });
                              }
                            }}
                            className={`flex-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none ${ds.inputCls}`}
                          >
                            {LOTE_ESTADOS.map((est) => (
                              <option key={est} value={est}>
                                {est}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        isActive && (
                          <Btn
                            variant="secondary"
                            size="sm"
                            onClick={() => setStatusModalTarget({ lote, nextEstado: 'CERRADO' })}
                            className="border-red-500/40! text-red-400! hover:bg-red-500/10!"
                          >
                            ⚠ Cerrar Lote
                          </Btn>
                        )
                      )
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <PaginationBar
        currentPage={safePage}
        totalItems={totalLotesCount}
        pageSize={PAGE_SIZE}
        onPageChange={setCurrentPage}
        itemLabel="lotes"
      />

      {/* ── Change Status / Close Lote Modal ── */}
      {statusModalTarget && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
            <div>
              <div className="w-12 h-12 rounded-full bg-amber-500/20 flex items-center justify-center mx-auto mb-3">
                <span className="text-2xl">⚠</span>
              </div>
              <h3 className={`font-bold text-lg ${ds.text}`}>
                Cambiar Estado a {statusModalTarget.nextEstado}
              </h3>
              <p className={`text-sm mt-1 ${ds.muted}`}>
                Confirma con tu contraseña para cambiar el lote <strong>{statusModalTarget.lote.nombre}</strong> al estado <strong>{statusModalTarget.nextEstado}</strong>.
              </p>
            </div>
            {statusError && <p className="text-red-400 text-sm">{statusError}</p>}
            <input
              type="password"
              value={statusPwd}
              disabled={busy}
              onChange={(e) => { setStatusPwd(e.target.value); setStatusError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmStatusChange(); }}
              placeholder={isGlobalScope ? 'Contraseña del master' : 'Tu contraseña'}
              autoFocus
              className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputDarkFilled}`}
            />
            <div className="flex gap-3">
              <Btn
                variant="secondary"
                fullWidth
                disabled={busy}
                onClick={() => {
                  setStatusModalTarget(null);
                  setStatusPwd('');
                  setStatusError('');
                }}
              >
                Cancelar
              </Btn>
              <Btn
                variant={statusModalTarget.nextEstado === 'ACTIVO' ? 'primary' : 'danger'}
                fullWidth
                disabled={busy}
                onClick={handleConfirmStatusChange}
              >
                {busy ? 'Actualizando…' : 'Confirmar'}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* ── Delete Lote Modal (Offline Mode) ── */}
      {!apiMode && deletingLoteId && (() => {
        const productsInLote = productos.filter((p) => String(p.loteId) === String(deletingLoteId));
        const stockCount = productsInLote.filter((p) => p.stock > 0).length;
        const hasStock = stockCount > 0;
        return (
          <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
            <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
              <div>
                <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-3">
                  <FaTrash size={20} className="text-red-400" />
                </div>
                <h3 className={`font-bold text-lg ${ds.text}`}>Eliminar Lote</h3>
                {hasStock ? (
                  <p className="text-sm mt-1 font-semibold text-red-500">
                    ⚠ Atención: Este lote contiene {stockCount} producto(s) con stock mayor a 0. Al eliminarlo, los productos se borrarán del inventario.
                  </p>
                ) : (
                  <p className={`text-sm mt-1 ${ds.muted}`}>
                    ¿Estás seguro de eliminar este lote cerrado? Esta acción <strong>no se puede deshacer</strong>.
                  </p>
                )}
              </div>
              {deleteError && <p className="text-red-400 text-sm">{deleteError}</p>}
              <input
                type="password"
                value={deletePwd}
                disabled={busy}
                onChange={(e) => { setDeletePwd(e.target.value); setDeleteError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleDelete(); }}
                placeholder={isGlobalScope ? 'Contraseña del master' : 'Tu contraseña'}
                autoFocus
                className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-red-500 ${ds.inputDarkFilled}`}
              />
              <div className="flex gap-3">
                <Btn
                  variant="secondary"
                  fullWidth
                  disabled={busy}
                  onClick={() => {
                    setDeletingLoteId(null);
                    setDeletePwd('');
                    setDeleteError('');
                  }}
                >
                  Cancelar
                </Btn>
                <Btn variant="danger" fullWidth disabled={busy} onClick={handleDelete}>
                  Eliminar
                </Btn>
              </div>
            </Card>
          </div>
        );
      })()}
    </div>
  );
};

export default Lotes;
