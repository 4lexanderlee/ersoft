import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useDS } from '../../hooks/useDS';
import { iamKeys, useQueryClient, useSucursalesQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import iamService, { formatApiError } from '../../services/iamService';
import {
  FaPlus, FaPencilAlt, FaTrash, FaBuilding, FaMapMarkerAlt, FaPhoneAlt,
  FaUser, FaTimes, FaSave, FaCalendarAlt, FaDesktop, FaPowerOff,
} from 'react-icons/fa';
import PageHeader from '../../components/ui/PageHeader';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import Badge from '../../components/ui/Badge';
import RefreshButton from '../../components/ui/RefreshButton';

const DEFAULT_SUCURSALES = [
  { id: '1', codigo: 'SEDE-01', nombre: 'Sede Principal', direccion: 'Av. Pardo y Aliaga 640, Piso 3', telefono: '975262030', distrito: 'Miraflores', ciudad: 'Lima', encargado: 'Alexander Lee', codigoEstablecimiento: '0000', ubigeo: '150122', fechaCreacion: '15/01/2025', limiteCajasSimultaneas: 2, es_principal: true, activa: true },
  { id: '2', codigo: 'SEDE-02', nombre: 'Sede Norte', direccion: 'Av. Alfredo Mendiola 3600', telefono: '987654321', distrito: 'Los Olivos', ciudad: 'Lima', encargado: 'Juan Perez', codigoEstablecimiento: '0001', ubigeo: '150117', fechaCreacion: '10/02/2025', limiteCajasSimultaneas: 1, es_principal: false, activa: true },
  { id: '3', codigo: 'SEDE-03', nombre: 'Sede Sur', direccion: 'Av. Ejercito 710', telefono: '954282930', distrito: 'Yanahuara', ciudad: 'Arequipa', encargado: 'Maria Gomez', codigoEstablecimiento: '0002', ubigeo: '040120', fechaCreacion: '20/03/2025', limiteCajasSimultaneas: 1, es_principal: false, activa: true },
];

const PasswordModal = ({ onConfirm, onCancel, ds }) => {
  const [pwd, setPwd] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const { verifyPasswordAsync } = useAuth();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setChecking(true);
    try {
      const ok = await verifyPasswordAsync(pwd);
      if (ok) {
        await onConfirm();
      } else {
        setError('Contraseña incorrecta. Inténtalo nuevamente.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <Card variant="raised" padding="lg" className="w-full max-w-sm flex flex-col gap-5">
        <h3 className={`text-lg font-bold text-center ${ds.text}`}>Confirmar Identidad</h3>
        <p className={`text-sm text-center ${ds.muted}`}>
          Ingresa tu contraseña para realizar esta acción de configuración.
        </p>
        {error && <p className="text-red-400 text-sm text-center bg-red-500/10 py-2 rounded-xl">{error}</p>}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="password"
            value={pwd}
            disabled={checking}
            onChange={(e) => { setPwd(e.target.value); setError(''); }}
            placeholder="Contraseña"
            autoFocus
            className={`w-full px-4 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-500 text-sm ${ds.inputCls}`}
          />
          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth onClick={onCancel} disabled={checking}>
              Cancelar
            </Btn>
            <Btn
              type="submit"
              fullWidth
              disabled={checking}
              className="!bg-green-600 hover:!bg-green-500 !text-white font-bold"
            >
              {checking ? 'Procesando…' : 'Confirmar'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

const Sucursales = () => {
  const ds = useDS();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { empresa, updateEmpresa } = useEmpresa();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();

  const canGestionarSucursales = can('empresa', 'GESTIONAR_SUCURSALES');

  const [localSucursales, setLocalSucursales] = useState(() => {
    try {
      const saved = localStorage.getItem('ersoft_sucursales');
      return saved ? JSON.parse(saved) : DEFAULT_SUCURSALES;
    } catch {
      return DEFAULT_SUCURSALES;
    }
  });
  const sucursalesQuery = useSucursalesQuery();
  const sucursales = isApiEnabled() && sucursalesQuery.data
    ? sucursalesQuery.data
    : localSucursales;
  const loading = isApiEnabled() ? sucursalesQuery.isLoading : false;
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [banner, setBanner] = useState(null);

  const [activeSessions, setActiveSessions] = useState(() => {
    try {
      const all = JSON.parse(localStorage.getItem('ersoft_caja_sesiones')) || [];
      return all.filter((s) => ['ABIERTO', 'ABIERTA'].includes(String(s?.estado || '').toUpperCase()));
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const syncSessions = () => {
      try {
        const all = JSON.parse(localStorage.getItem('ersoft_caja_sesiones')) || [];
        setActiveSessions(all.filter((s) => ['ABIERTO', 'ABIERTA'].includes(String(s?.estado || '').toUpperCase())));
      } catch {
        setActiveSessions([]);
      }
    };
    window.addEventListener('storage', syncSessions);
    window.addEventListener('focus', syncSessions);
    return () => {
      window.removeEventListener('storage', syncSessions);
      window.removeEventListener('focus', syncSessions);
    };
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setManualRefreshing(true);
    setBanner(null);
    try {
      await sucursalesQuery.refetch({ throwOnError: true });
    } catch (err) {
      setBanner({ type: 'error', message: formatApiError(err, 'Error al cargar sucursales.') });
    } finally {
      setManualRefreshing(false);
    }
  }, [sucursalesQuery]);

  useEffect(() => {
    if (!isApiEnabled()) {
      localStorage.setItem('ersoft_sucursales', JSON.stringify(localSucursales));
    }
  }, [localSucursales]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const [form, setForm] = useState({
    codigo: '',
    nombre: '',
    direccion: '',
    telefono: '',
    distrito: '',
    ciudad: '',
    encargado: '',
    codigoEstablecimiento: '',
    ubigeo: '',
    limiteCajasSimultaneas: 1,
  });
  const [errors, setErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);

  const visibleRawBranches = isGlobalScope
    ? sucursales
    : sucursales.filter((b) => String(b.id) === String(effectiveSucursalId));

  const displaySucursales = visibleRawBranches.map((branch) => {
    const isPrincipal = branch.id === '1' || Boolean(branch.es_principal);
    const rawLimit = branch.limiteCajasSimultaneas ?? branch.limite_cajas ?? (isPrincipal ? empresa.limiteCajasSimultaneas : null);
    const limiteCajasSimultaneas = Math.max(1, parseInt(rawLimit, 10) || (isPrincipal ? 2 : 1));
    if (!isApiEnabled() && branch.id === '1') {
      return {
        ...branch,
        nombre: 'Sede Principal',
        direccion: empresa.direccion || branch.direccion,
        distrito: empresa.distrito || branch.distrito,
        ciudad: empresa.ciudad || branch.ciudad,
        telefono: empresa.telefono || branch.telefono,
        encargado: empresa.encargado || branch.encargado,
        codigoEstablecimiento: empresa.codigoEstablecimiento || branch.codigoEstablecimiento || '0000',
        ubigeo: empresa.ubigeo || branch.ubigeo || '150122',
        fechaCreacion: branch.fechaCreacion || '15/01/2025',
        limiteCajasSimultaneas,
      };
    }
    return {
      ...branch,
      activa: branch.activa !== false,
      fechaCreacion: branch.fechaCreacion || '15/01/2025',
      limiteCajasSimultaneas,
    };
  });

  const validate = () => {
    const temp = {};
    if (!form.nombre.trim()) {
      temp.nombre = 'El nombre de la sucursal es obligatorio.';
    } else if (form.nombre.length > 80) {
      temp.nombre = 'El nombre no puede superar los 80 caracteres.';
    }
    if (!form.direccion.trim()) {
      temp.direccion = 'La dirección es obligatoria.';
    } else if (form.direccion.length > 150) {
      temp.direccion = 'La dirección no puede superar los 150 caracteres.';
    }
    if (!form.distrito.trim()) {
      temp.distrito = 'El distrito es obligatorio.';
    } else if (/\d/.test(form.distrito)) {
      temp.distrito = 'El distrito no debe contener números.';
    }
    if (!form.ciudad.trim()) {
      temp.ciudad = 'La ciudad es obligatoria.';
    } else if (/\d/.test(form.ciudad)) {
      temp.ciudad = 'La ciudad no debe contener números.';
    }
    if (!form.telefono.trim()) {
      temp.telefono = 'El teléfono es obligatorio.';
    } else if (!/^\d{9}$/.test(form.telefono.trim())) {
      temp.telefono = 'El teléfono debe tener exactamente 9 dígitos numéricos.';
    }
    if (!form.codigoEstablecimiento.trim()) {
      temp.codigoEstablecimiento = 'El código de establecimiento es obligatorio.';
    } else if (!/^\d{4}$/.test(form.codigoEstablecimiento.trim())) {
      temp.codigoEstablecimiento = 'Debe tener exactamente 4 dígitos numéricos.';
    }
    if (!form.ubigeo.trim()) {
      temp.ubigeo = 'El UBIGEO es obligatorio.';
    } else if (!/^\d{6}$/.test(form.ubigeo.trim())) {
      temp.ubigeo = 'El UBIGEO debe tener exactamente 6 dígitos numéricos.';
    }
    const lim = Number(form.limiteCajasSimultaneas);
    if (!form.limiteCajasSimultaneas || Number.isNaN(lim) || lim < 1) {
      temp.limiteCajasSimultaneas = 'Debe indicar al menos 1 terminal simultánea.';
    } else if (lim > 50) {
      temp.limiteCajasSimultaneas = 'El límite máximo permitido es 50 terminales.';
    }
    setErrors(temp);
    return Object.keys(temp).length === 0;
  };

  const handleOpenAdd = () => {
    if (!canGestionarSucursales || !isGlobalScope) return;
    setEditingBranch(null);
    setForm({
      codigo: '',
      nombre: '',
      direccion: '',
      telefono: '',
      distrito: '',
      ciudad: '',
      encargado: '',
      codigoEstablecimiento: '',
      ubigeo: '',
      limiteCajasSimultaneas: 1,
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleOpenEdit = (branch) => {
    if (!canGestionarSucursales) return;
    const actualBranch = displaySucursales.find((b) => b.id === branch.id) || branch;
    setEditingBranch(actualBranch);
    setForm({
      ...actualBranch,
      codigo: actualBranch.codigo || '',
      limiteCajasSimultaneas: actualBranch.limiteCajasSimultaneas || (actualBranch.es_principal ? 2 : 1),
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleDeleteOrToggleClick = (branch) => {
    if (!canGestionarSucursales) return;
    if (branch.id === '1' || branch.es_principal) return;

    if (isApiEnabled()) {
      setPendingAction({
        type: 'toggle',
        id: branch.id,
        nextActiva: !branch.activa,
        nombre: branch.nombre,
      });
      setShowPassword(true);
      return;
    }

    if (window.confirm('¿Estás seguro de eliminar esta sucursal?')) {
      setPendingAction({ type: 'delete', id: branch.id });
      setShowPassword(true);
    }
  };

  const handleSaveClick = (e) => {
    e.preventDefault();
    if (!canGestionarSucursales || !validate()) return;
    setPendingAction({ type: 'save' });
    setShowPassword(true);
  };

  const handlePasswordConfirmed = async () => {
    setShowPassword(false);
    if (!pendingAction) return;
    setBanner(null);

    try {
      if (pendingAction.type === 'toggle' && isApiEnabled()) {
        const updated = await iamService.toggleSucursalEstado(
          pendingAction.id,
          pendingAction.nextActiva,
        );
        const nextList = sucursales.map((s) => (String(s.id) === String(updated.id) ? updated : s));
        localStorage.setItem('ersoft_sucursales', JSON.stringify(nextList));
        queryClient.setQueryData(iamKeys.sucursales(), nextList);
        queryClient.invalidateQueries({ queryKey: iamKeys.sucursales() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        setBanner({
          type: 'success',
          message: `Sucursal «${updated.nombre}» ${updated.activa ? 'activada' : 'desactivada'}.`,
        });
      } else if (pendingAction.type === 'delete') {
        setLocalSucursales((prev) => prev.filter((item) => item.id !== pendingAction.id));
      } else if (pendingAction.type === 'save') {
        const cleanLimit = Math.max(1, parseInt(form.limiteCajasSimultaneas, 10) || 1);
        const branchData = { ...form, limiteCajasSimultaneas: cleanLimit };

        if (isApiEnabled()) {
          if (editingBranch) {
            const updated = await iamService.updateSucursal(
              editingBranch.id,
              branchData,
              sucursales,
            );
            const nextList = sucursales.map((s) => (String(s.id) === String(updated.id) ? updated : s));
            localStorage.setItem('ersoft_sucursales', JSON.stringify(nextList));
            queryClient.setQueryData(iamKeys.sucursales(), nextList);
            queryClient.invalidateQueries({ queryKey: iamKeys.sucursales() });
            if (updated.es_principal) {
              queryClient.invalidateQueries({ queryKey: iamKeys.empresa() });
            }
            queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
            setBanner({ type: 'success', message: `Sucursal «${updated.nombre}» actualizada.` });
          } else {
            const created = await iamService.createSucursal(branchData, sucursales);
            const nextList = [...sucursales, created];
            localStorage.setItem('ersoft_sucursales', JSON.stringify(nextList));
            queryClient.setQueryData(iamKeys.sucursales(), nextList);
            queryClient.invalidateQueries({ queryKey: iamKeys.sucursales() });
            queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
            setBanner({ type: 'success', message: `Sucursal «${created.nombre}» creada.` });
          }
          setModalOpen(false);
        } else {
          if (editingBranch) {
            if (editingBranch.id === '1') {
              await updateEmpresa({
                direccion: branchData.direccion,
                distrito: branchData.distrito,
                ciudad: branchData.ciudad,
                telefono: branchData.telefono,
                encargado: branchData.encargado,
                codigoEstablecimiento: branchData.codigoEstablecimiento,
                ubigeo: branchData.ubigeo,
                limiteCajasSimultaneas: cleanLimit,
              });
            }
            setLocalSucursales((prev) =>
              prev.map((item) =>
                item.id === editingBranch.id
                  ? { ...branchData, id: item.id, fechaCreacion: item.fechaCreacion }
                  : item,
              ),
            );
          } else {
            const newId = Date.now().toString();
            setLocalSucursales((prev) => [
              ...prev,
              {
                ...branchData,
                id: newId,
                fechaCreacion: new Date().toLocaleDateString('es-PE'),
              },
            ]);
          }
          setModalOpen(false);
        }
      }
    } catch (err) {
      setBanner({ type: 'error', message: formatApiError(err, 'No se pudo guardar la sucursal.') });
    } finally {
      setPendingAction(null);
    }
  };

  const onlyDigitsKey = (e) => {
    if (!/[\d\b]/.test(e.key) && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
    }
  };

  const noDigitsKey = (e) => {
    if (/\d/.test(e.key)) {
      e.preventDefault();
    }
  };

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-2.5">
            {isApiEnabled() && <RefreshButton onRefresh={handleManualRefresh} />}
            {canGestionarSucursales && isGlobalScope && (
              <button
                onClick={handleOpenAdd}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm transition-colors"
              >
                <FaPlus size={12} /> Agregar Sucursal
              </button>
            )}
          </div>
        }
      />

      <div className="flex-1 flex flex-col gap-6 px-10 py-6 max-w-5xl mx-auto w-full pb-10 overflow-y-auto">
        <div className="flex items-center gap-2 pb-2 border-b border-gray-300 dark:border-gray-600 text-gray-800 dark:text-white">
          <FaBuilding className="text-yellow-500" />
          <h2 className="font-bold text-base uppercase tracking-wider">Sucursales de la Empresa</h2>
        </div>

        {manualRefreshing && (
          <div className={`rounded-xl border px-4 py-2.5 text-xs text-center ${ds.cardFlat} ${ds.muted}`}>
            Cargando sucursales desde el servidor…
          </div>
        )}

        {banner && (
          <div
            role="alert"
            className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              banner.type === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-400'
                : 'border-green-500/30 bg-green-500/10 text-green-500'
            }`}
          >
            <span>{banner.message}</span>
            <button type="button" onClick={() => setBanner(null)} className="hover:opacity-75">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {!banner && isApiEnabled() && sucursalesQuery.error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 px-4 py-2.5 text-xs font-semibold"
          >
            {formatApiError(sucursalesQuery.error, 'Error al cargar sucursales.')}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {displaySucursales.map((branch) => {
            const isPrincipal = branch.id === '1' || Boolean(branch.es_principal);
            return (
              <div
                key={branch.id}
                className={`rounded-2xl border p-6 flex flex-col justify-between transition-all hover:scale-[1.01] ${ds.cardRaised} ${branch.activa === false ? 'opacity-65' : ''}`}
              >
                <div>
                  <div className="flex justify-between items-start mb-3 border-b border-gray-100 dark:border-gray-700 pb-2 gap-2">
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-lg text-yellow-500 dark:text-yellow-400 truncate">
                          {branch.nombre}
                        </h3>
                        {isPrincipal && <Badge color="indigo">Principal</Badge>}
                        <Badge color={branch.activa === false ? 'red' : 'green'} dot>
                          {branch.activa === false ? 'Inactiva' : 'Activa'}
                        </Badge>
                      </div>
                      <span className="text-[10px] text-gray-400 font-mono">
                        {branch.codigo ? `[${branch.codigo}] · ` : ''}Cód. SUNAT: {branch.codigoEstablecimiento || '0000'}
                      </span>
                    </div>
                    {branch.ciudad && (
                      <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 shrink-0">
                        {branch.ciudad}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5 text-sm my-4">
                    <div className="flex items-start gap-2.5">
                      <FaMapMarkerAlt className="text-gray-400 mt-1 shrink-0" size={14} />
                      <span className={ds.text}>{branch.direccion}{branch.distrito ? `, ${branch.distrito}` : ''}</span>
                    </div>
                    {branch.ubigeo && (
                      <div className="flex items-center gap-2.5">
                        <span className="text-gray-400 font-bold text-xs shrink-0 select-none">UBI</span>
                        <span className={ds.text}>UBIGEO: {branch.ubigeo}</span>
                      </div>
                    )}
                    {branch.telefono && (
                      <div className="flex items-center gap-2.5">
                        <FaPhoneAlt className="text-gray-400 shrink-0" size={14} />
                        <span className={ds.text}>{branch.telefono}</span>
                      </div>
                    )}
                    {branch.encargado && (
                      <div className="flex items-center gap-2.5">
                        <FaUser className="text-gray-400 shrink-0" size={14} />
                        <span className={ds.text}>Encargado: {branch.encargado}</span>
                      </div>
                    )}
                    {branch.fechaCreacion && (
                      <div className="flex items-center gap-2.5">
                        <FaCalendarAlt className="text-gray-400 shrink-0" size={14} />
                        <span className={`${ds.text} text-xs text-gray-400`}>Creado el: {branch.fechaCreacion}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between mt-2 pt-2.5 border-t border-dashed border-gray-200 dark:border-gray-700/60">
                    <div className="flex items-center gap-2">
                      <FaDesktop className="text-yellow-500 shrink-0" size={13} />
                      <span className={`text-xs font-semibold ${ds.text}`}>Cajas simultáneas:</span>
                      <span className="font-bold text-xs px-2 py-0.5 rounded-md bg-yellow-500/10 text-yellow-600 dark:text-yellow-400">
                        {branch.limiteCajasSimultaneas} {branch.limiteCajasSimultaneas === 1 ? 'terminal' : 'terminales'}
                      </span>
                    </div>
                    {(() => {
                      const activeCount = activeSessions.filter(
                        (s) => String(s.sucursalId ?? s.sucursal_id) === String(branch.id),
                      ).length;
                      const isAtLimit = activeCount >= branch.limiteCajasSimultaneas;
                      return (
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                            isAtLimit
                              ? 'bg-amber-500/15 text-amber-500 font-semibold'
                              : activeCount > 0
                                ? 'bg-emerald-500/15 text-emerald-500 font-semibold'
                                : 'bg-gray-500/15 text-gray-400'
                          }`}
                        >
                          {activeCount} / {branch.limiteCajasSimultaneas} activa{activeCount === 1 ? '' : 's'}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                {canGestionarSucursales && (
                  <div className="flex justify-end gap-2 border-t border-gray-100 dark:border-gray-700 pt-3 mt-2">
                    <button
                      onClick={() => handleOpenEdit(branch)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors
                        ${theme === 'dark' ? 'bg-gray-700 hover:bg-gray-600 text-white' : 'bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-300'}`}
                    >
                      <FaPencilAlt size={11} /> Editar
                    </button>
                    {!isPrincipal && (
                      <button
                        onClick={() => handleDeleteOrToggleClick(branch)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          isApiEnabled()
                            ? branch.activa === false
                              ? 'bg-green-500/10 hover:bg-green-500/20 text-green-500'
                              : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-500'
                            : 'bg-red-500/10 hover:bg-red-500/20 text-red-500'
                        }`}
                      >
                        {isApiEnabled() ? (
                          <>
                            <FaPowerOff size={11} /> {branch.activa === false ? 'Activar' : 'Desactivar'}
                          </>
                        ) : (
                          <>
                            <FaTrash size={11} /> Eliminar
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {!loading && displaySucursales.length === 0 && (
            <div className={`col-span-2 text-center py-10 rounded-2xl border ${ds.cardFlat}`}>
              <FaBuilding size={40} className="mx-auto mb-3 text-gray-400" />
              <p className={ds.text}>No hay sucursales registradas.</p>
              {canGestionarSucursales && isGlobalScope && (
                <button onClick={handleOpenAdd} className="text-yellow-500 hover:text-yellow-400 font-bold mt-2 text-sm">
                  Registra la primera sucursal
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <form onSubmit={handleSaveClick} className={`w-full max-w-lg rounded-2xl shadow-2xl p-6 flex flex-col gap-4 ${ds.cardBg} border max-h-[92vh] overflow-y-auto`}>
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3">
              <h3 className={`text-lg font-bold ${ds.text}`}>
                {editingBranch ? 'Editar Sucursal' : 'Agregar Nueva Sucursal'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className={`${ds.muted} hover:${ds.text}`}>
                <FaTimes size={18} />
              </button>
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                  Nombre Sucursal <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={!isApiEnabled() && editingBranch?.id === '1'}
                  value={form.nombre}
                  onChange={(e) => setForm((prev) => ({ ...prev, nombre: e.target.value }))}
                  className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.nombre ? 'border-red-500' : ''}`}
                  placeholder="Ej. Sucursal Miraflores"
                />
                {errors.nombre && <p className="text-red-400 text-xs mt-1">{errors.nombre}</p>}
              </div>

              <div>
                <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                  Dirección <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={150}
                  value={form.direccion}
                  onChange={(e) => setForm((prev) => ({ ...prev, direccion: e.target.value }))}
                  className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.direccion ? 'border-red-500' : ''}`}
                  placeholder="Av. Principal 123"
                />
                {errors.direccion && <p className="text-red-400 text-xs mt-1">{errors.direccion}</p>}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Distrito <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={form.distrito}
                    onChange={(e) => setForm((prev) => ({ ...prev, distrito: e.target.value }))}
                    onKeyDown={noDigitsKey}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.distrito ? 'border-red-500' : ''}`}
                    placeholder="Miraflores"
                  />
                  {errors.distrito && <p className="text-red-400 text-xs mt-1">{errors.distrito}</p>}
                </div>
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Ciudad <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={form.ciudad}
                    onChange={(e) => setForm((prev) => ({ ...prev, ciudad: e.target.value }))}
                    onKeyDown={noDigitsKey}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.ciudad ? 'border-red-500' : ''}`}
                    placeholder="Lima"
                  />
                  {errors.ciudad && <p className="text-red-400 text-xs mt-1">{errors.ciudad}</p>}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Teléfono (9 dígitos) <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={9}
                    value={form.telefono}
                    onChange={(e) => setForm((prev) => ({ ...prev, telefono: e.target.value.replace(/\D/g, '') }))}
                    onKeyDown={onlyDigitsKey}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.telefono ? 'border-red-500' : ''}`}
                    placeholder="975262030"
                  />
                  {errors.telefono && <p className="text-red-400 text-xs mt-1">{errors.telefono}</p>}
                </div>
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Encargado
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={form.encargado}
                    onChange={(e) => setForm((prev) => ({ ...prev, encargado: e.target.value }))}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                    placeholder="Nombre del Encargado"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Código Establecimiento (SUNAT) <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={form.codigoEstablecimiento}
                    onChange={(e) => setForm((prev) => ({ ...prev, codigoEstablecimiento: e.target.value.replace(/\D/g, '') }))}
                    onKeyDown={onlyDigitsKey}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.codigoEstablecimiento ? 'border-red-500' : ''}`}
                    placeholder="0000"
                  />
                  {errors.codigoEstablecimiento && <p className="text-red-400 text-xs mt-1">{errors.codigoEstablecimiento}</p>}
                </div>
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    UBIGEO <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={form.ubigeo}
                    onChange={(e) => setForm((prev) => ({ ...prev, ubigeo: e.target.value.replace(/\D/g, '') }))}
                    onKeyDown={onlyDigitsKey}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${errors.ubigeo ? 'border-red-500' : ''}`}
                    placeholder="150122"
                  />
                  {errors.ubigeo && <p className="text-red-400 text-xs mt-1">{errors.ubigeo}</p>}
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-yellow-500/25 bg-yellow-500/5 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <label className={`text-xs uppercase tracking-wider font-bold block ${ds.text}`}>
                      Cajas / Terminales en simultáneo <span className="text-red-400">*</span>
                    </label>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                      Número máximo de cajeros que pueden abrir turno al mismo tiempo en esta sucursal.
                    </p>
                  </div>
                  <div className="w-24 shrink-0">
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={form.limiteCajasSimultaneas ?? 1}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '');
                        setForm((prev) => ({ ...prev, limiteCajasSimultaneas: val }));
                      }}
                      onKeyDown={onlyDigitsKey}
                      className={`w-full px-3 py-2 border rounded-lg text-sm font-bold text-center focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.limiteCajasSimultaneas ? 'border-red-500' : ''}`}
                      placeholder="1"
                    />
                  </div>
                </div>
                {errors.limiteCajasSimultaneas && (
                  <p className="text-red-400 text-xs mt-1">{errors.limiteCajasSimultaneas}</p>
                )}
              </div>
            </div>

            <div className="flex gap-3 justify-end border-t border-gray-200 dark:border-gray-700 pt-4 mt-2">
              <Btn type="button" variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
                Cancelar
              </Btn>
              <Btn
                type="submit"
                size="sm"
                leftIcon={<FaSave size={13} />}
                className="!bg-yellow-500 hover:!bg-yellow-400 !text-black font-bold"
              >
                {editingBranch ? 'Guardar Cambios' : 'Crear Sucursal'}
              </Btn>
            </div>
          </form>
        </div>
      )}

      {showPassword && (
        <PasswordModal
          onConfirm={handlePasswordConfirmed}
          onCancel={() => { setShowPassword(false); setPendingAction(null); }}
          ds={ds}
        />
      )}
    </div>
  );
};

export default Sucursales;
