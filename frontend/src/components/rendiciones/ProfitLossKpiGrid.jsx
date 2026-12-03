import React from 'react';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import { formatPEN } from './rendicionesUtils';

const clampPct = (v) => Math.max(0, Math.min(100, Number(v) || 0));

/**
 * Resumen ejecutivo del Estado de Resultados (P&L):
 * 4 indicadores clave + barra proporcional de distribución de ingresos.
 */
export const ProfitLossKpiGrid = ({ data }) => {
  const ds = useDS();

  const {
    ingresos = {},
    costoVentas = {},
    utilidadBruta = 0,
    margenBrutoPct = 0,
    gastosOperativos = {},
    utilidadNeta = 0,
    margenNetoPct = 0,
  } = data;

  const totalIngresos = Number(ingresos.totalIngresosNetos || 0);
  const totalCogs = Number(costoVentas.totalCostoVentas || 0);
  const totalOpex = Number(gastosOperativos.totalGastosOperativos || 0);
  const isGrossPositive = utilidadBruta >= 0;
  const isNetPositive = utilidadNeta >= 0;

  const cogsShare = totalIngresos > 0 ? (totalCogs / totalIngresos) * 100 : 0;
  const opexShare = totalIngresos > 0 ? (totalOpex / totalIngresos) * 100 : 0;
  const netShare = totalIngresos > 0 && utilidadNeta > 0 ? (utilidadNeta / totalIngresos) * 100 : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Ingresos Netos */}
        <Card className="flex flex-col justify-between gap-3">
          <div>
            <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Ingresos Netos</p>
            <p className={`text-2xl font-extrabold tabular-nums mt-1 ${ds.text}`}>
              {formatPEN(totalIngresos)}
            </p>
          </div>
          <div className={`flex items-center justify-between text-xs pt-2.5 border-t ${ds.divider} ${ds.muted}`}>
            <span>Contado <strong className={`${ds.text} tabular-nums`}>{formatPEN(ingresos.ventasMostrador)}</strong></span>
            <span>Crédito <strong className={`${ds.text} tabular-nums`}>{formatPEN(ingresos.ventasCorporativasCredito)}</strong></span>
          </div>
        </Card>

        {/* Utilidad Bruta */}
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Utilidad Bruta</p>
              <p className={`text-2xl font-extrabold tabular-nums mt-1 ${isGrossPositive ? ds.text : 'text-red-400'}`}>
                {formatPEN(utilidadBruta)}
              </p>
            </div>
            <Badge color={isGrossPositive ? 'teal' : 'red'}>
              {Number(margenBrutoPct || 0).toFixed(1)}%
            </Badge>
          </div>
          <div className={`flex items-center justify-between text-xs pt-2.5 border-t ${ds.divider} ${ds.muted}`}>
            <span>Costo de ventas</span>
            <strong className={`${ds.text} tabular-nums`}>{formatPEN(totalCogs)}</strong>
          </div>
        </Card>

        {/* Gastos Operativos */}
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Gastos Operativos</p>
              <p className={`text-2xl font-extrabold tabular-nums mt-1 ${ds.text}`}>
                {formatPEN(totalOpex)}
              </p>
            </div>
            <Badge color="amber">{opexShare.toFixed(1)}%</Badge>
          </div>
          <div className={`flex items-center justify-between text-xs pt-2.5 border-t ${ds.divider} ${ds.muted}`}>
            <span>Rendiciones <strong className={`${ds.text} tabular-nums`}>{formatPEN(gastosOperativos.rendicionesAprobadas)}</strong></span>
            <span>Otros <strong className={`${ds.text} tabular-nums`}>
              {formatPEN(Number(gastosOperativos.serviciosPublicosMantenimiento || 0) + Number(gastosOperativos.otrosEgresosOperativos || 0))}
            </strong></span>
          </div>
        </Card>

        {/* Utilidad Neta */}
        <Card
          variant="raised"
          className={`flex flex-col justify-between gap-3 border-l-4 ${
            isNetPositive ? 'border-l-emerald-500' : 'border-l-red-500'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Utilidad Neta</p>
              <p className={`text-2xl font-extrabold tabular-nums mt-1 ${isNetPositive ? 'text-emerald-500' : 'text-red-400'}`}>
                {formatPEN(utilidadNeta)}
              </p>
            </div>
            <Badge color={isNetPositive ? 'green' : 'red'} dot>
              {Number(margenNetoPct || 0).toFixed(1)}%
            </Badge>
          </div>
          <div className={`flex items-center justify-between text-xs pt-2.5 border-t ${ds.divider}`}>
            <span className={ds.muted}>Margen neto del período</span>
            <strong className={isNetPositive ? 'text-emerald-500' : 'text-red-400'}>
              {isNetPositive ? 'Rentable' : 'Pérdida'}
            </strong>
          </div>
        </Card>
      </div>

      {/* Distribución visual de ingresos */}
      {totalIngresos > 0 && (
        <Card padding="sm" className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className={`font-semibold uppercase tracking-wider ${ds.muted}`}>
              Distribución de cada S/ 100 vendidos
            </span>
            <div className={`flex flex-wrap items-center gap-4 ${ds.muted}`}>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-500" />
                Costo de ventas <strong className={`${ds.text} tabular-nums`}>{cogsShare.toFixed(1)}%</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Gastos operativos <strong className={`${ds.text} tabular-nums`}>{opexShare.toFixed(1)}%</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-full ${isNetPositive ? 'bg-emerald-500' : 'bg-red-500'}`} />
                {isNetPositive ? 'Utilidad neta' : 'Pérdida neta'}{' '}
                <strong className={`${isNetPositive ? 'text-emerald-500' : 'text-red-400'} tabular-nums`}>
                  {Number(margenNetoPct || 0).toFixed(1)}%
                </strong>
              </span>
            </div>
          </div>
          <div className={`w-full h-2.5 rounded-full overflow-hidden flex ${ds.isDark ? 'bg-gray-900' : 'bg-gray-200'}`}>
            <div className="bg-slate-500 h-full transition-all" style={{ width: `${clampPct(cogsShare)}%` }} />
            <div className="bg-amber-500 h-full transition-all" style={{ width: `${clampPct(opexShare)}%` }} />
            {netShare > 0 && (
              <div className="bg-emerald-500 h-full transition-all" style={{ width: `${clampPct(netShare)}%` }} />
            )}
          </div>
        </Card>
      )}
    </div>
  );
};

export default ProfitLossKpiGrid;
