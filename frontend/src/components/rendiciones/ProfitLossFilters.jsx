import React from 'react';
import { FaFileExcel, FaPrint } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import { DATE_PRESETS } from '../../utils/profitLossCalculations';
import { selectCls } from './rendicionesUtils';

/**
 * Barra de filtros ejecutiva del Estado de Resultados (P&L).
 * Presets rápidos, rango de fechas, sucursal por alcance RBAC, criterio IGV y exportación.
 */
export const ProfitLossFilters = ({
  filters,
  branches = [],
  canSelectAllBranches = true,
  onPresetChange,
  onDateRangeChange,
  onSucursalChange,
  onToggleExcluirIgv,
  onExportExcel,
  onPrint,
}) => {
  const ds = useDS();

  return (
    <Card className="flex flex-col gap-4">
      {/* Fila superior: períodos rápidos + acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {DATE_PRESETS.map((p) => {
            const active = filters.preset === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => onPresetChange(p.key)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-yellow-500 border-yellow-500 text-black'
                    : `${ds.cardFlat} ${ds.muted} hover:border-yellow-500/50`
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {onPrint && (
            <Btn type="button" variant="secondary" size="sm" leftIcon={<FaPrint size={11} />} onClick={onPrint}>
              Imprimir
            </Btn>
          )}
          <Btn type="button" size="sm" leftIcon={<FaFileExcel size={12} />} onClick={onExportExcel}>
            Exportar Excel
          </Btn>
        </div>
      </div>

      {/* Fila de filtros detallados */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t ${ds.divider}`}>
        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-semibold uppercase tracking-wider ${ds.muted}`}>Desde</span>
          <input
            type="date"
            aria-label="Fecha Desde"
            value={filters.startDate}
            onChange={(e) => onDateRangeChange(e.target.value, filters.endDate)}
            className={`${selectCls(ds)} !py-2`}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-semibold uppercase tracking-wider ${ds.muted}`}>Hasta</span>
          <input
            type="date"
            aria-label="Fecha Hasta"
            value={filters.endDate}
            min={filters.startDate || undefined}
            onChange={(e) => onDateRangeChange(filters.startDate, e.target.value)}
            className={`${selectCls(ds)} !py-2`}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal</span>
          <select
            aria-label="Sucursal Evaluada"
            value={filters.sucursalId}
            disabled={!canSelectAllBranches && branches.length <= 1}
            onChange={(e) => onSucursalChange(e.target.value)}
            className={`${selectCls(ds)} !py-2`}
          >
            {canSelectAllBranches && (
              <option value="TODAS">Todas las sucursales</option>
            )}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nombre}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-1">
          <span className={`text-[11px] font-semibold uppercase tracking-wider ${ds.muted}`}>Criterio IGV (18%)</span>
          <div className={`grid grid-cols-2 p-1 rounded-xl border ${ds.cardFlat}`}>
            <button
              type="button"
              onClick={() => onToggleExcluirIgv(false)}
              className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                !filters.excluirIgv
                  ? 'bg-yellow-500 text-black'
                  : `${ds.muted} hover:${ds.text}`
              }`}
            >
              Total facturado
            </button>
            <button
              type="button"
              onClick={() => onToggleExcluirIgv(true)}
              className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                filters.excluirIgv
                  ? 'bg-yellow-500 text-black'
                  : `${ds.muted} hover:${ds.text}`
              }`}
            >
              Base sin IGV
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
};

export default ProfitLossFilters;
