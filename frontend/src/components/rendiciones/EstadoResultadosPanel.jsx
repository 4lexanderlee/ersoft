import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaCheckCircle } from 'react-icons/fa';
import { useAuth } from '../../context/AuthContext';
import { useFinanzas } from '../../context/FinanzasContext';
import { useInventario } from '../../context/InventarioContext';
import { useDS } from '../../hooks/useDS';
import { usePermission } from '../../hooks/usePermission';
import Btn from '../ui/Btn';
import EmptyState from '../ui/EmptyState';
import ProfitLossFilters from './ProfitLossFilters';
import ProfitLossKpiGrid from './ProfitLossKpiGrid';
import ProfitLossTable from './ProfitLossTable';
import { exportProfitLossExcel } from '../../utils/exportProfitLossExcel';
import { calculateProfitLoss, computePresetRange } from '../../utils/profitLossCalculations';
import { todayLima } from '../../utils/businessData';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';

const VIEW_MODES = [
  { key: 'todo', label: 'Completo' },
  { key: 'resumen', label: 'Resumen' },
  { key: 'detallado', label: 'Detalle contable' },
];

/**
 * Panel del Estado de Resultados (P&L) integrado dentro de Tesorería.
 */
export const EstadoResultadosPanel = ({ initialBranchId }) => {
  const ds = useDS();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();

  const {
    ventas = [],
    cuentasCobrarPagar = [],
    rendicionesGastos = [],
    balancesIniciales = [],
  } = useFinanzas();

  const { productos = [] } = useInventario();

  const [viewMode, setViewMode] = useState('todo');
  const [exportToast, setExportToast] = useState(null);
  const [exportError, setExportError] = useState('');

  const hasAccess = can('tesoreria', 'VER_PL');
  const canExportPl = can('tesoreria', 'EXPORTAR_PL');
  const { sucursales: rawBranches } = useRendicionesSucursales();

  const branches = useMemo(() => {
    const raw = Array.isArray(rawBranches) ? rawBranches : [];
    return raw.map((b) => ({
      id: String(b.id),
      nombre: b.nombre || b.nombreComercial || `Sucursal #${b.id}`,
    }));
  }, [rawBranches]);

  const refToday = useMemo(() => todayLima(), []);
  const initialRange = useMemo(() => computePresetRange('ANIO_ACTUAL', refToday), [refToday]);
  const defaultBranchId = initialBranchId || (!isGlobalScope && effectiveSucursalId ? String(effectiveSucursalId) : 'TODAS');

  const [filters, setFilters] = useState(() => ({
    preset: 'ANIO_ACTUAL',
    startDate: initialRange.startDate,
    endDate: initialRange.endDate,
    sucursalId: defaultBranchId,
    excluirIgv: false,
  }));

  const effectiveFilterSucursalId = !isGlobalScope && effectiveSucursalId
    ? String(effectiveSucursalId)
    : filters.sucursalId;

  const profitLossData = useMemo(() => calculateProfitLoss({
    filters: { ...filters, sucursalId: effectiveFilterSucursalId },
    ventas,
    cuentasCobrarPagar,
    rendicionesGastos,
    balancesIniciales,
    productos,
    branches,
    includeSeedSales: true,
  }), [filters, effectiveFilterSucursalId, ventas, cuentasCobrarPagar, rendicionesGastos, balancesIniciales, productos, branches]);

  const handlePresetChange = (preset) => {
    const range = computePresetRange(preset, refToday);
    setFilters((prev) => ({ ...prev, preset, startDate: range.startDate, endDate: range.endDate }));
  };

  const handleDateRangeChange = (startDate, endDate) => {
    setFilters((prev) => ({ ...prev, preset: 'PERSONALIZADO', startDate, endDate }));
  };

  const handleSucursalChange = (sucursalId) => {
    setFilters((prev) => ({ ...prev, sucursalId }));
  };

  const handleToggleExcluirIgv = (excluirIgv) => {
    setFilters((prev) => ({ ...prev, excluirIgv }));
  };

  const handleExportExcel = () => {
    if (!canExportPl) {
      setExportError('Tu rol no tiene permiso para exportar el Estado de Resultados.');
      return;
    }
    setExportError('');
    const fileName = exportProfitLossExcel(profitLossData);
    setExportToast(fileName);
    setTimeout(() => setExportToast(null), 5000);
  };

  if (!hasAccess) {
    return (
      <EmptyState
        title="Acceso Restringido al Estado de Resultados"
        message={`El módulo de Estado de Resultados está reservado para MASTER y ADMINISTRADOR. Tu rol actual (${user?.rol || user?.role || 'SIN_ROL'}) no tiene permisos contables.`}
        action={<Btn onClick={() => navigate('/principal')} size="md">Volver al Panel Principal</Btn>}
      />
    );
  }

  const branchLabel = effectiveFilterSucursalId === 'TODAS'
    ? 'Todas las sucursales'
    : (branches.find((b) => b.id === effectiveFilterSucursalId)?.nombre || `Sucursal #${effectiveFilterSucursalId}`);

  return (
    <div className="flex flex-col gap-5">
      {/* Encabezado limpio y selector de vista */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`text-xl font-extrabold tracking-tight ${ds.text}`}>
            Estado de Resultados
          </h2>
          <p className={`text-xs mt-0.5 ${ds.muted}`}>
            Del {filters.startDate || '—'} al {filters.endDate || '—'} · {branchLabel} · {filters.excluirIgv ? 'Base imponible (sin IGV)' : 'Importes facturados (con IGV)'}
          </p>
        </div>

        <div className={`inline-flex items-center p-1 rounded-xl border ${ds.cardFlat}`}>
          {VIEW_MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setViewMode(m.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === m.key
                  ? 'bg-yellow-500 text-black'
                  : `${ds.muted} hover:${ds.text}`
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2">
          {exportError}
        </p>
      )}

      {exportToast && (
        <div role="status" className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 text-xs font-semibold">
          <FaCheckCircle className="shrink-0" />
          <span>Reporte exportado como <strong className="font-mono">{exportToast}</strong></span>
        </div>
      )}

      <ProfitLossFilters
        filters={profitLossData.filters}
        branches={branches}
        canSelectAllBranches={isGlobalScope}
        onPresetChange={handlePresetChange}
        onDateRangeChange={handleDateRangeChange}
        onSucursalChange={handleSucursalChange}
        onToggleExcluirIgv={handleToggleExcluirIgv}
        onExportExcel={handleExportExcel}
        onPrint={() => window.print()}
      />

      {(viewMode === 'todo' || viewMode === 'resumen') && (
        <ProfitLossKpiGrid data={profitLossData} />
      )}

      {(viewMode === 'todo' || viewMode === 'detallado') && (
        <ProfitLossTable data={profitLossData} />
      )}
    </div>
  );
};

export default EstadoResultadosPanel;
