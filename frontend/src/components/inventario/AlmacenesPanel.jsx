import React, { useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useInventario } from '../../context/InventarioContext';
import { useTheme } from '../../context/ThemeContext';
import { useDS } from '../../hooks/useDS';
import { useSucursalesQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import {
  formatCatalogoApiError,
  formatNullableMoney,
} from '../../services/catalogoService';
import {
  FaTimes,
  FaWarehouse,
  FaTrash,
  FaPlus,
  FaCalendarAlt,
  FaBuilding,
  FaLock,
  FaPencilAlt,
  FaPowerOff,
  FaBoxes,
} from 'react-icons/fa';
import Btn from '../ui/Btn';
import Card from '../ui/Card';
import Badge from '../ui/Badge';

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

const AlmacenesPanel = ({ onClose }) => {
  const { theme } = useTheme();
  const ds = useDS();
  const { user, verifyPassword, verifyPasswordAsync } = useAuth();
  const {
    almacenes,
    addAlmacen,
    updateAlmacen,
    toggleAlmacenEstado,
    deleteAlmacen,
    lotes,
  } = useInventario();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const sucursalesQuery = useSucursalesQuery();

  const apiMode = isApiEnabled();
  const canManageAlmacenes = can('logistica', 'GESTIONAR_ALMACENES');
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');

  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return loadFallbackSucursales();
  }, [apiMode, sucursalesQuery.data]);

  const userSucursalId =
    (!isGlobalScope && effectiveSucursalId ? String(effectiveSucursalId) : null)
    || (user?.assigned_sucursal_id ? String(user.assigned_sucursal_id) : null)
    || (user?.sucursalId ? String(user.sucursalId) : null)
    || (sucursales[0]?.id ? String(sucursales[0].id) : '1');

  const [selectedSucursal, setSelectedSucursal] = useState(
    isGlobalScope ? 'Todos' : userSucursalId,
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingAlmacen, setEditingAlmacen] = useState(null);
  const [nombre, setNombre] = useState('');
  const [direccion, setDireccion] = useState('');
  const [esPrincipal, setEsPrincipal] = useState(false);
  const [createSucursalId, setCreateSucursalId] = useState(userSucursalId);

  const [busy, setBusy] = useState(false);
  const [apiAlert, setApiAlert] = useState('');

  // Deletion / Deactivation Confirmation States
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmPwd, setConfirmPwd] = useState('');
  const [confirmError, setConfirmError] = useState('');

  const filteredAlmacenes = useMemo(
    () =>
      almacenes.filter((w) => {
        if (!isGlobalScope) {
          return String(w.sucursalId) === String(userSucursalId);
        }
        if (selectedSucursal === 'Todos') return true;
        return String(w.sucursalId) === String(selectedSucursal);
      }),
    [almacenes, isGlobalScope, selectedSucursal, userSucursalId],
  );

  const getBranchName = (sucId, fallbackName = '') => {
    if (fallbackName) return fallbackName;
    const s = sucursales.find((x) => String(x.id) === String(sucId));
    return s ? (s.nombre || s.nombreComercial) : `Sucursal ${sucId}`;
  };

  const resetForm = () => {
    setNombre('');
    setDireccion('');
    setEsPrincipal(false);
    setCreateSucursalId(userSucursalId);
    setEditingAlmacen(null);
    setShowAddForm(false);
  };

  const handleOpenCreate = () => {
    setApiAlert('');
    setEditingAlmacen(null);
    setNombre('');
    setDireccion('');
    setEsPrincipal(false);
    setCreateSucursalId(
      selectedSucursal !== 'Todos' ? selectedSucursal : userSucursalId,
    );
    setShowAddForm(true);
  };

  const handleOpenEdit = (almacen) => {
    setApiAlert('');
    setEditingAlmacen(almacen);
    setNombre(almacen.nombre || '');
    setDireccion(almacen.direccion || '');
    setEsPrincipal(Boolean(almacen.es_principal));
    setCreateSucursalId(String(almacen.sucursalId || userSucursalId));
    setShowAddForm(true);
  };

  const handleSaveForm = async (e) => {
    e.preventDefault();
    if (!canManageAlmacenes || !nombre.trim()) return;
    setBusy(true);
    setApiAlert('');
    try {
      if (editingAlmacen) {
        await updateAlmacen(editingAlmacen.id, {
          nombre: nombre.trim(),
          direccion: direccion.trim() || null,
          es_principal: esPrincipal,
        });
      } else {
        await addAlmacen({
          nombre: nombre.trim(),
          sucursal_id: isGlobalScope ? createSucursalId : userSucursalId,
          sucursalId: isGlobalScope ? createSucursalId : userSucursalId,
          direccion: direccion.trim() || null,
          es_principal: esPrincipal,
        });
      }
      resetForm();
    } catch (err) {
      setApiAlert(
        formatCatalogoApiError(err, 'No se pudo guardar el almacén.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAction = async (e) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setBusy(true);
    setConfirmError('');
    try {
      const ok = verifyPasswordAsync
        ? await verifyPasswordAsync(confirmPwd)
        : verifyPassword(confirmPwd);
      if (!ok) {
        setConfirmError('Contraseña incorrecta');
        return;
      }

      if (apiMode) {
        const nextActivo = confirmTarget.activo === false;
        await toggleAlmacenEstado(confirmTarget.id, nextActivo);
      } else {
        await deleteAlmacen(confirmTarget.id);
      }

      setConfirmTarget(null);
      setConfirmPwd('');
      setConfirmError('');
    } catch (err) {
      setConfirmError(
        formatCatalogoApiError(err, 'No se pudo actualizar el estado del almacén.'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`h-full flex flex-col min-h-0 relative ${theme === 'dark' ? 'bg-gray-950 text-white' : 'bg-gray-50 text-gray-900'}`}>
      {/* Header */}
      <div className={`px-6 py-4 border-b flex items-center justify-between shrink-0 ${ds.headerBg}`}>
        <div className="flex items-center gap-2">
          <FaWarehouse className="text-yellow-500" size={18} />
          <h2 className="font-bold text-base uppercase tracking-wider">Gestionar Almacenes</h2>
        </div>
        <button onClick={onClose} className="text-gray-400 hover:text-red-400 transition-colors">
          <FaTimes size={18} />
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {apiAlert && (
          <div role="alert" className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-red-400 text-xs font-semibold">
            {apiAlert}
          </div>
        )}

        {/* Branch Filter */}
        {isGlobalScope ? (
          <div className="flex flex-col gap-1.5">
            <label className={`text-xs uppercase font-bold tracking-wider ${ds.muted}`}>
              Filtrar por Sucursal
            </label>
            <select
              value={selectedSucursal}
              onChange={(e) => setSelectedSucursal(e.target.value)}
              className={`w-full px-4 py-2 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="Todos">Todas las Sucursales</option>
              {sucursales.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.nombre || s.nombreComercial}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className={`px-4 py-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${theme === 'dark' ? 'bg-gray-900/50 border-gray-800 text-yellow-400' : 'bg-yellow-50 border-yellow-200 text-yellow-800'}`}>
            <FaBuilding size={12} />
            <span>Mostrando almacenes para la sucursal: {getBranchName(userSucursalId)}</span>
          </div>
        )}

        {/* Action Buttons */}
        {canManageAlmacenes && !showAddForm && (
          <Btn
            variant="primary"
            fullWidth
            leftIcon={<FaPlus size={11} />}
            onClick={handleOpenCreate}
            className="bg-yellow-500! text-black! hover:bg-yellow-400!"
          >
            Nuevo Almacén
          </Btn>
        )}

        {/* Create / Edit Form */}
        {canManageAlmacenes && showAddForm && (
          <Card className="border-yellow-500/20 ring-1 ring-yellow-500/10">
            <form onSubmit={handleSaveForm} className="space-y-4">
              <div className="flex justify-between items-center">
                <h3 className={`font-bold text-sm uppercase ${ds.text}`}>
                  {editingAlmacen ? 'Editar Almacén' : 'Crear Almacén'}
                </h3>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-gray-400 hover:text-red-400"
                >
                  Cancelar
                </button>
              </div>

              <div>
                <label className={`text-xs uppercase font-semibold block mb-1 ${ds.muted}`}>
                  Nombre del Almacén
                </label>
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="ej. Almacén Central - Sede Principal"
                  required
                  className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                />
              </div>

              {apiMode && (
                <div>
                  <label className={`text-xs uppercase font-semibold block mb-1 ${ds.muted}`}>
                    Ubicación / Dirección (Opcional)
                  </label>
                  <input
                    value={direccion}
                    onChange={(e) => setDireccion(e.target.value)}
                    placeholder="ej. Piso 2 - Zona de Despacho"
                    className={`w-full px-4 py-2 border rounded-xl text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                  />
                </div>
              )}

              {isGlobalScope && !editingAlmacen && (
                <div>
                  <label className={`text-xs uppercase font-semibold block mb-1 ${ds.muted}`}>
                    Asignar a Sucursal
                  </label>
                  <select
                    value={createSucursalId}
                    onChange={(e) => setCreateSucursalId(e.target.value)}
                    className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                  >
                    {sucursales.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.nombre || s.nombreComercial}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {apiMode && (
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={esPrincipal}
                    onChange={(e) => setEsPrincipal(e.target.checked)}
                    className="accent-yellow-500"
                  />
                  <span>Marcar como almacén principal de la sucursal</span>
                </label>
              )}

              <Btn
                type="submit"
                variant="primary"
                fullWidth
                disabled={busy || !nombre.trim()}
                className="bg-yellow-500! text-black! hover:bg-yellow-400!"
              >
                {busy ? 'Guardando…' : editingAlmacen ? 'Guardar Cambios' : 'Crear Almacén'}
              </Btn>
            </form>
          </Card>
        )}

        {/* Warehouse Cards Grid */}
        <div className="space-y-4">
          <h3 className={`font-bold text-xs uppercase tracking-wider ${ds.muted}`}>
            Listado de Almacenes ({filteredAlmacenes.length})
          </h3>

          {filteredAlmacenes.length === 0 ? (
            <div className={`text-center py-8 text-sm ${ds.muted}`}>
              No hay almacenes creados en esta sección.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredAlmacenes.map((w) => {
                const totalLotes =
                  apiMode && w.total_lotes !== undefined
                    ? w.total_lotes
                    : lotes.filter((l) => String(l.almacenId) === String(w.id)).length;
                const isActive = w.activo !== false;
                const showValorizado =
                  apiMode
                  && canVerCostos
                  && w.stock_valorizado_total !== null
                  && w.stock_valorizado_total !== undefined;

                return (
                  <Card
                    key={w.id}
                    padding="sm"
                    className={`relative group transition-all ${
                      !isActive ? 'opacity-65' : 'hover:border-yellow-500/30'
                    }`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="space-y-1.5 pr-12">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className={`font-bold text-sm ${ds.text}`}>{w.nombre}</h4>
                          {w.es_principal && (
                            <Badge color="yellow" size="sm">PRINCIPAL</Badge>
                          )}
                          <Badge color={isActive ? 'green' : 'gray'} size="sm" dot>
                            {isActive ? 'Activo' : 'Inactivo'}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                          {w.fechaCreacion && (
                            <span className={`flex items-center gap-1 ${ds.muted}`}>
                              <FaCalendarAlt size={10} /> Creado: {w.fechaCreacion}
                            </span>
                          )}
                          {isGlobalScope && (
                            <span className={`flex items-center gap-1 ${ds.muted}`}>
                              <FaBuilding size={10} /> {getBranchName(w.sucursalId, w.sucursal_nombre)}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                          <span className={`px-2 py-0.5 rounded font-bold ${
                            totalLotes > 0 ? 'bg-blue-500/10 text-blue-400' : 'bg-gray-500/10 text-gray-400'
                          }`}>
                            Lotes: {totalLotes}
                          </span>
                          {apiMode && (
                            <span className="px-2 py-0.5 rounded font-bold bg-emerald-500/10 text-emerald-400 flex items-center gap-1">
                              <FaBoxes size={10} /> Stock Físico: {Number(w.stock_fisico_total ?? 0)}
                            </span>
                          )}
                          {showValorizado && (
                            <span className="px-2 py-0.5 rounded font-bold bg-indigo-500/10 text-indigo-400">
                              Valorizado: {formatNullableMoney(w.stock_valorizado_total)}
                            </span>
                          )}
                        </div>
                      </div>

                      {canManageAlmacenes && (
                        <div className="flex items-center gap-1 shrink-0">
                          {apiMode && (
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(w)}
                              title="Editar almacén"
                              className="p-1.5 rounded-lg text-blue-400 hover:bg-blue-500/10 transition-colors"
                            >
                              <FaPencilAlt size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmTarget(w)}
                            title={apiMode ? (isActive ? 'Desactivar almacén' : 'Reactivar almacén') : 'Eliminar almacén'}
                            className={`p-1.5 rounded-lg transition-colors ${
                              apiMode
                                ? isActive
                                  ? 'text-amber-400 hover:bg-amber-500/10'
                                  : 'text-green-400 hover:bg-green-500/10'
                                : 'text-red-400 hover:bg-red-500/10'
                            }`}
                          >
                            {apiMode ? <FaPowerOff size={12} /> : <FaTrash size={12} />}
                          </button>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal */}
      {confirmTarget && (() => {
        const lotesCount =
          apiMode && confirmTarget.total_lotes !== undefined
            ? confirmTarget.total_lotes
            : lotes.filter((l) => String(l.almacenId) === String(confirmTarget.id)).length;
        const nextActivo = confirmTarget.activo === false;

        return (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
              <div>
                <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-3">
                  <FaLock className="text-red-400" size={20} />
                </div>
                <h3 className={`font-bold text-base ${ds.text}`}>
                  {apiMode
                    ? nextActivo
                      ? 'Reactivar Almacén'
                      : 'Desactivar Almacén'
                    : 'Eliminar Almacén'}
                </h3>
                <p className={`text-sm mt-1 ${ds.muted}`}>
                  {apiMode
                    ? `¿Confirmas ${nextActivo ? 'reactivar' : 'desactivar'} el almacén "${confirmTarget.nombre}"?`
                    : `¿Estás seguro de eliminar el almacén "${confirmTarget.nombre}"?`}
                </p>
                {!apiMode && lotesCount > 0 && (
                  <p className="text-xs font-semibold text-red-400 mt-2 bg-red-500/10 p-2 rounded-xl">
                    ⚠ Este almacén contiene {lotesCount} lote(s). Al eliminarlo, se borrarán sus lotes y productos.
                  </p>
                )}
              </div>
              {confirmError && <p className="text-red-400 text-xs">{confirmError}</p>}
              <form onSubmit={handleConfirmAction} className="space-y-4">
                <input
                  type="password"
                  value={confirmPwd}
                  disabled={busy}
                  onChange={(e) => { setConfirmPwd(e.target.value); setConfirmError(''); }}
                  placeholder="Tu contraseña"
                  autoFocus
                  required
                  className={`w-full px-4 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-red-500 ${ds.inputDarkFilled}`}
                />
                <div className="flex gap-3">
                  <Btn
                    type="button"
                    variant="secondary"
                    fullWidth
                    disabled={busy}
                    onClick={() => {
                      setConfirmTarget(null);
                      setConfirmPwd('');
                      setConfirmError('');
                    }}
                  >
                    Cancelar
                  </Btn>
                  <Btn
                    variant={apiMode && nextActivo ? 'primary' : 'danger'}
                    fullWidth
                    type="submit"
                    disabled={busy}
                  >
                    {busy ? 'Procesando…' : 'Confirmar'}
                  </Btn>
                </div>
              </form>
            </Card>
          </div>
        );
      })()}
    </div>
  );
};

export default AlmacenesPanel;
