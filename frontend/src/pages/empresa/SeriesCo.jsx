import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useDS } from '../../hooks/useDS';
import {
  iamKeys,
  useQueryClient,
  useSeriesQuery,
  useSucursalesQuery,
} from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import iamService, { buildSeriesMapFromApi, formatApiError } from '../../services/iamService';
import {
  FaPencilAlt, FaSave, FaTimes, FaFileInvoiceDollar,
} from 'react-icons/fa';
import PageHeader from '../../components/ui/PageHeader';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import RefreshButton from '../../components/ui/RefreshButton';

const DEFAULT_SUCURSALES = [
  { id: '1', nombre: 'Sede Principal' },
  { id: '2', nombre: 'Sede Norte' },
  { id: '3', nombre: 'Sede Sur' },
];

const DEFAULT_SERIES_MAP = {
  '1': {
    boleta: { serie: 'B001', correlativo: 28 },
    factura: { serie: 'F001', correlativo: 0 },
    notaCredito: { serie: 'NC01', correlativo: 0 },
    ticket: { serie: 'NV01', correlativo: 0 },
  },
  '2': {
    boleta: { serie: 'B002', correlativo: 0 },
    factura: { serie: 'F002', correlativo: 0 },
    notaCredito: { serie: 'NC02', correlativo: 0 },
    ticket: { serie: 'NV02', correlativo: 0 },
  },
  '3': {
    boleta: { serie: 'B003', correlativo: 0 },
    factura: { serie: 'F003', correlativo: 0 },
    notaCredito: { serie: 'NC03', correlativo: 0 },
    ticket: { serie: 'NV03', correlativo: 0 },
  },
};

// eslint-disable-next-line no-unused-vars
const SectionTitle = ({ icon: Icon, title, theme }) => (
  <div className={`flex items-center gap-2 mb-4 pb-2 border-b ${theme === 'dark' ? 'border-gray-600 text-white' : 'border-gray-300 text-gray-800'}`}>
    <Icon className="text-yellow-500" />
    <h2 className="font-bold text-base uppercase tracking-wider">{title}</h2>
  </div>
);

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
          Ingresa tu contraseña para guardar los cambios de series y correlativos.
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
              {checking ? 'Guardando…' : 'Confirmar'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

const buildDefaultBranchSeries = (sucKey) => {
  const short = String(sucKey || '1').slice(-2).replace(/[^A-Z0-9]/gi, '0') || '01';
  return {
    boleta: { serie: `B0${short}`.slice(0, 4), correlativo: 0 },
    factura: { serie: `F0${short}`.slice(0, 4), correlativo: 0 },
    notaCredito: { serie: `BC${short}`.slice(0, 4), correlativo: 0 },
    ticket: { serie: `NV${short}`.slice(0, 4), correlativo: 0 },
  };
};

const SeriesCo = () => {
  const ds = useDS();
  const { theme } = useTheme();
  const { empresa, updateEmpresa } = useEmpresa();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const navigate = useNavigate();

  const queryClient = useQueryClient();
  const canGestionarSeries = can('empresa', 'GESTIONAR_SERIES');

  const [localSucursales] = useState(() => {
    try {
      const saved = localStorage.getItem('ersoft_sucursales');
      return saved ? JSON.parse(saved) : DEFAULT_SUCURSALES;
    } catch {
      return DEFAULT_SUCURSALES;
    }
  });

  const sucursalesQuery = useSucursalesQuery();
  const seriesQuery = useSeriesQuery();

  const sucursales =
    isApiEnabled() && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0
      ? sucursalesQuery.data
      : localSucursales;

  const [selectedSucursalState, setSelectedSucursal] = useState(() =>
    String(effectiveSucursalId || sucursales[0]?.id || '1'),
  );

  const selectedSucursal = useMemo(() => {
    if (sucursales.some((b) => String(b.id) === String(selectedSucursalState))) {
      return String(selectedSucursalState);
    }
    if (!isGlobalScope && effectiveSucursalId) {
      return String(effectiveSucursalId);
    }
    return String(sucursales[0]?.id || '1');
  }, [effectiveSucursalId, isGlobalScope, selectedSucursalState, sucursales]);

  const [localSeriesMap, setLocalSeriesMap] = useState(() => {
    try {
      const saved = localStorage.getItem('ersoft_sucursal_series');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore parse errors
    }
    const initial = { ...DEFAULT_SERIES_MAP };
    if (empresa.serieBoleta) initial['1'].boleta.serie = empresa.serieBoleta;
    if (empresa.serieFactura) initial['1'].factura.serie = empresa.serieFactura;
    return initial;
  });

  const apiSeriesMap = useMemo(() => {
    if (!isApiEnabled() || !seriesQuery.data) return null;
    return buildSeriesMapFromApi(seriesQuery.data, sucursales);
  }, [seriesQuery.data, sucursales]);

  useEffect(() => {
    if (apiSeriesMap) {
      localStorage.setItem('ersoft_sucursal_series', JSON.stringify(apiSeriesMap));
    }
  }, [apiSeriesMap]);

  const seriesMap = isApiEnabled() && apiSeriesMap ? apiSeriesMap : localSeriesMap;

  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftConfig, setDraftConfig] = useState(null);
  const [mutationError, setMutationError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const errorMsg = mutationError || (
    isApiEnabled() && (seriesQuery.error || sucursalesQuery.error)
      ? formatApiError(
          seriesQuery.error || sucursalesQuery.error,
          'No se pudieron cargar las series desde el servidor.',
        )
      : ''
  );

  const handleManualRefresh = useCallback(async () => {
    setManualRefreshing(true);
    setMutationError('');
    try {
      await Promise.all([
        sucursalesQuery.refetch({ throwOnError: true }),
        seriesQuery.refetch({ throwOnError: true }),
      ]);
    } catch (err) {
      setMutationError(formatApiError(err, 'No se pudieron cargar las series desde el servidor.'));
    } finally {
      setManualRefreshing(false);
    }
  }, [seriesQuery, sucursalesQuery]);

  const activeConfig = editing && draftConfig
    ? draftConfig
    : (seriesMap[selectedSucursal] || buildDefaultBranchSeries(selectedSucursal));

  const startEditing = () => {
    if (!canGestionarSeries) return;
    const base = seriesMap[selectedSucursal] || buildDefaultBranchSeries(selectedSucursal);
    setDraftConfig(JSON.parse(JSON.stringify(base)));
    setMutationError('');
    setSuccessMsg('');
    setEditing(true);
  };

  const handleFieldChange = (docType, field, val) => {
    setDraftConfig((prev) => ({
      ...prev,
      [docType]: {
        ...prev[docType],
        [field]: val,
      },
    }));
    setMutationError('');
  };

  const validate = () => {
    if (!draftConfig) return false;
    const docs = ['boleta', 'factura', 'notaCredito', 'ticket'];
    for (const doc of docs) {
      const s = String(draftConfig[doc]?.serie || '').trim();
      const c = Number(draftConfig[doc]?.correlativo);

      if (!s) {
        setMutationError('Todas las series son obligatorias.');
        return false;
      }
      if (s.length < 3 || s.length > 8 || !/^[A-Z0-9]+$/i.test(s)) {
        setMutationError(`La serie "${s}" debe ser alfanumérica de 3 a 8 caracteres.`);
        return false;
      }
      if (c < 0 || Number.isNaN(c)) {
        setMutationError('Los correlativos deben ser números mayores o iguales a 0.');
        return false;
      }
    }

    const currentSeries = docs.map((d) => draftConfig[d].serie.trim().toUpperCase());
    if (new Set(currentSeries).size !== currentSeries.length) {
      setMutationError('No puede haber dos tipos de comprobante con la misma serie.');
      return false;
    }

    for (const [sucId, config] of Object.entries(seriesMap)) {
      if (String(sucId) === String(selectedSucursal)) continue;
      for (const data of Object.values(config)) {
        const otherSerie = data?.serie?.trim().toUpperCase();
        if (otherSerie && currentSeries.includes(otherSerie)) {
          const branchName = sucursales.find((s) => String(s.id) === String(sucId))?.nombre || `Sucursal ${sucId}`;
          setMutationError(`La serie "${otherSerie}" ya está en uso en "${branchName}".`);
          return false;
        }
      }
    }

    return true;
  };

  const handleSaveClick = () => {
    if (!canGestionarSeries || !validate()) return;
    setShowPassword(true);
  };

  const handlePasswordConfirmed = async () => {
    setMutationError('');
    setSuccessMsg('');
    try {
      if (isApiEnabled()) {
        await iamService.syncSucursalSeries(selectedSucursal, draftConfig);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: iamKeys.series() }),
          queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() }),
        ]);
      } else {
        const updated = {
          ...seriesMap,
          [selectedSucursal]: draftConfig,
        };
        setLocalSeriesMap(updated);
        localStorage.setItem('ersoft_sucursal_series', JSON.stringify(updated));
        if (selectedSucursal === '1') {
          await updateEmpresa({
            serieFactura: draftConfig.factura.serie,
            serieBoleta: draftConfig.boleta.serie,
          });
        }
      }
      setShowPassword(false);
      setEditing(false);
      setDraftConfig(null);
      setSuccessMsg('Series y correlativos actualizados correctamente.');
    } catch (err) {
      setShowPassword(false);
      setMutationError(formatApiError(err, 'No se pudieron actualizar las series.'));
    }
  };

  const handleCancelEdit = () => {
    setEditing(false);
    setDraftConfig(null);
    setMutationError('');
  };

  const getDocLabel = (key) => {
    switch (key) {
      case 'boleta': return 'Boleta de Venta';
      case 'factura': return 'Factura';
      case 'notaCredito': return 'Nota de Crédito';
      case 'ticket': return 'Ticket de Venta (Nota de Venta)';
      default: return key;
    }
  };

  const visibleBranches = isGlobalScope
    ? sucursales
    : sucursales.filter((s) => String(s.id) === String(effectiveSucursalId));

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          editing ? (
            <div className="flex items-center gap-2">
              <button
                onClick={handleCancelEdit}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl border font-semibold text-sm transition-colors
                  ${theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}
              >
                <FaTimes /> Cancelar
              </button>
              <button
                onClick={handleSaveClick}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm transition-colors"
              >
                <FaSave /> Guardar Cambios
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              {isApiEnabled() && <RefreshButton onRefresh={handleManualRefresh} />}
              {canGestionarSeries && (
                <button
                  onClick={startEditing}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold text-sm transition-colors
                    ${theme === 'dark' ? 'bg-gray-700 hover:bg-gray-600 text-white' : 'bg-white hover:bg-gray-100 text-gray-800 border border-gray-300'}`}
                >
                  <FaPencilAlt /> Editar Series
                </button>
              )}
            </div>
          )
        }
      />

      <div className="flex-1 flex flex-col gap-5 px-10 py-6 max-w-4xl mx-auto w-full pb-10 overflow-y-auto">
        {manualRefreshing && (
          <div className={`rounded-xl border px-4 py-2.5 text-xs text-center ${ds.cardFlat} ${ds.muted}`}>
            Sincronizando series y correlativos con el servidor…
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl border border-green-500/30 bg-green-500/10 px-4 py-2.5 text-xs font-semibold text-green-500 flex items-center justify-between gap-2">
            <span>{successMsg}</span>
            <button type="button" onClick={() => setSuccessMsg('')} className="hover:opacity-75">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        <div className={`rounded-2xl border p-6 ${ds.cardBg}`}>
          <label className={`text-xs uppercase tracking-wider font-semibold block mb-2 ${ds.muted}`}>
            Seleccione una Sucursal
          </label>
          <select
            value={selectedSucursal}
            onChange={(e) => {
              setSelectedSucursal(e.target.value);
              setEditing(false);
              setDraftConfig(null);
            }}
            disabled={editing || !isGlobalScope}
            className={`w-full max-w-md px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${(editing || !isGlobalScope) ? 'opacity-65 cursor-not-allowed' : ''}`}
          >
            {visibleBranches.map((s) => (
              <option key={s.id} value={s.id}>{s.nombre}</option>
            ))}
          </select>
        </div>

        <div className={`rounded-2xl border p-6 ${ds.cardBg}`}>
          <SectionTitle icon={FaFileInvoiceDollar} title="Ventas y Facturación" theme={theme} />

          {errorMsg && (
            <div role="alert" className="mb-4 text-sm text-red-500 bg-red-500/10 py-2.5 px-4 rounded-xl border border-red-500/20 font-medium">
              {errorMsg}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className={`pb-3 font-semibold ${ds.muted}`}>Documento</th>
                  <th className={`pb-3 font-semibold ${ds.muted} w-40`}>Serie</th>
                  <th className={`pb-3 font-semibold ${ds.muted} w-48`}>Correlativo Actual</th>
                </tr>
              </thead>
              <tbody>
                {['boleta', 'factura', 'notaCredito', 'ticket'].map((docKey) => (
                  <tr key={docKey} className="border-b border-gray-100 dark:border-gray-800/50 hover:bg-gray-50/50 dark:hover:bg-gray-800/10">
                    <td className={`py-4 font-semibold ${ds.text}`}>{getDocLabel(docKey)}</td>
                    <td className="py-4 pr-4">
                      {editing ? (
                        <input
                          type="text"
                          value={activeConfig[docKey]?.serie || ''}
                          onChange={(e) => handleFieldChange(docKey, 'serie', e.target.value.toUpperCase())}
                          maxLength={8}
                          placeholder="Ej. F001"
                          className={`w-32 px-3 py-1.5 border rounded-lg focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        />
                      ) : (
                        <span className="inline-block px-3 py-1 bg-yellow-500/10 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 font-mono font-bold rounded-lg border border-yellow-500/20">
                          {activeConfig[docKey]?.serie || '—'}
                        </span>
                      )}
                    </td>
                    <td className="py-4">
                      {editing ? (
                        <input
                          type="number"
                          min={0}
                          value={activeConfig[docKey]?.correlativo ?? 0}
                          onChange={(e) => handleFieldChange(docKey, 'correlativo', Math.max(0, parseInt(e.target.value, 10) || 0))}
                          className={`w-32 px-3 py-1.5 border rounded-lg focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        />
                      ) : (
                        <span className={`font-mono text-sm font-semibold ${ds.text}`}>
                          {activeConfig[docKey]?.correlativo ?? 0}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {showPassword && (
        <PasswordModal
          onConfirm={handlePasswordConfirmed}
          onCancel={() => setShowPassword(false)}
          ds={ds}
        />
      )}
    </div>
  );
};

export default SeriesCo;
