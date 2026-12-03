import React, { useMemo } from 'react';
import { useDS } from '../../hooks/useDS';
import Badge from '../ui/Badge';
import ChartCanvas, { ChartCard, KpiCard } from './ChartCanvas';
import { CHART_COLORS, PIE_PALETTE, formatPEN } from './graficosCalculations';

const ResumenEjecutivoTab = ({ data }) => {
  const { isDark } = useDS();
  const { kpis, evolucion, comparativa, mediosCobro, granularity } = data;
  const borderSurface = isDark ? '#1f2937' : '#ffffff';
  const granLabel = granularity === 'day' ? 'agrupado por día' : 'agrupado por mes';

  const evolucionChartData = useMemo(
    () => ({
      labels: evolucion.labels,
      datasets: [
        {
          label: 'Ventas Netas (sin IGV)',
          data: evolucion.ventasNetas,
          borderColor: CHART_COLORS.blue,
          backgroundColor: CHART_COLORS.blueAlpha,
          fill: true,
          tension: 0.32,
          pointRadius: 3,
          borderWidth: 2,
        },
        {
          label: 'Utilidad Neta Devengada',
          data: evolucion.utilidadNeta,
          borderColor: CHART_COLORS.teal,
          backgroundColor: CHART_COLORS.tealAlpha,
          fill: true,
          tension: 0.32,
          pointRadius: 3,
          borderWidth: 2,
        },
      ],
    }),
    [evolucion],
  );

  const comparativaChartData = useMemo(() => {
    if (comparativa.mode === 'branches') {
      return {
        labels: comparativa.labels,
        datasets: [
          {
            label: 'Ventas Netas (sin IGV)',
            data: comparativa.data,
            backgroundColor: comparativa.labels.map(
              (_, idx) => PIE_PALETTE[idx % PIE_PALETTE.length],
            ),
            borderRadius: 8,
          },
        ],
      };
    }
    return {
      labels: comparativa.labels,
      datasets: [
        {
          data: comparativa.data,
          backgroundColor: [CHART_COLORS.blue, CHART_COLORS.purple],
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    };
  }, [comparativa, borderSurface]);

  const mediosChartData = useMemo(
    () => ({
      labels: mediosCobro.labels,
      datasets: [
        {
          data: mediosCobro.data,
          backgroundColor: mediosCobro.labels.map((lbl, idx) =>
            lbl === 'Ventas al Crédito'
              ? CHART_COLORS.amber
              : PIE_PALETTE[idx % PIE_PALETTE.length],
          ),
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    }),
    [mediosCobro, borderSurface],
  );

  const margenPositive = kpis.utilidadNeta >= 0;

  return (
    <div className="flex flex-col gap-4">
      {/* 5 KPIs Ejecutivos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Ventas Facturadas"
          value={formatPEN(kpis.ventasFacturadas)}
          hint="Importe total con IGV"
          accent="text-teal-500"
        />
        <KpiCard
          label="Ventas Netas (s/IGV)"
          value={formatPEN(kpis.ventasNetas)}
          hint="Base imponible devengada"
          accent="text-blue-500"
        />
        <KpiCard
          label="Utilidad Neta"
          value={formatPEN(kpis.utilidadNeta)}
          hint="Ventas netas − COGS − OPEX"
          accent={margenPositive ? 'text-green-500' : 'text-red-500'}
          badge={
            <Badge color={margenPositive ? 'green' : 'red'}>
              {kpis.margenNetoPct.toFixed(1)}%
            </Badge>
          }
        />
        <KpiCard
          label="Ticket Promedio"
          value={formatPEN(kpis.ticketPromedio)}
          hint="Promedio por comprobante"
          accent="text-indigo-500"
        />
        <KpiCard
          label="Comprobantes Activos"
          value={kpis.comprobantesActivos.toLocaleString('es-PE')}
          hint="Ventas válidas en el período"
          accent="text-amber-500"
        />
      </div>

      {/* Gráficos Ejecutivos */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          className="xl:col-span-2"
          title="Evolución de Ventas Netas vs. Utilidad Neta"
          subtitle={`Desempeño devengado sin IGV (${granLabel})`}
          isEmpty={!evolucion.hasData}
          emptyTitle="Sin movimientos devengados en este rango"
        >
          <ChartCanvas
            type="line"
            data={evolucionChartData}
            valueType="currency"
            heightClass="h-72"
            ariaLabel="Evolución de ventas netas sin IGV frente a utilidad neta"
          />
        </ChartCard>

        <ChartCard
          title="Medios de Cobro y Crédito"
          subtitle="Distribución de ventas al contado por medio y ventas al crédito"
          isEmpty={!mediosCobro.hasData}
          emptyTitle="Sin ventas registradas en este rango"
        >
          <ChartCanvas
            type="doughnut"
            data={mediosChartData}
            valueType="currency"
            options={{ cutout: '64%' }}
            heightClass="h-72"
            ariaLabel="Distribución de medios de cobro y ventas al crédito"
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-3"
          title={
            comparativa.mode === 'branches'
              ? 'Comparativa de Ingresos Netos por Sucursal'
              : 'Mix Comercial: Productos vs. Servicios'
          }
          subtitle={
            comparativa.mode === 'branches'
              ? 'Ventas netas sin IGV aportadas por cada sede en vista Global'
              : 'Participación de productos físicos frente a servicios en la sede seleccionada'
          }
          isEmpty={!comparativa.hasData}
          emptyTitle="Sin ingresos comparables en el período"
        >
          {comparativa.mode === 'branches' ? (
            <ChartCanvas
              type="bar"
              data={comparativaChartData}
              valueType="currency"
              horizontal
              showLegend={false}
              heightClass="h-60"
              ariaLabel="Comparativa de ingresos por sucursal"
            />
          ) : (
            <ChartCanvas
              type="doughnut"
              data={comparativaChartData}
              valueType="currency"
              options={{ cutout: '64%' }}
              heightClass="h-60"
              ariaLabel="Comparativa entre productos y servicios"
            />
          )}
        </ChartCard>
      </div>
    </div>
  );
};

export default ResumenEjecutivoTab;
