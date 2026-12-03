import React, { useMemo } from 'react';
import { useDS } from '../../hooks/useDS';
import Badge from '../ui/Badge';
import ChartCanvas, { ChartCard, KpiCard } from './ChartCanvas';
import { CHART_COLORS, PIE_PALETTE, formatPEN } from './graficosCalculations';

const STAGE_BADGE_COLOR = {
  PROSPECTO: 'gray',
  CONTACTADO: 'blue',
  COTIZADO: 'indigo',
  GANADO: 'green',
  PERDIDO: 'red',
};

const ClientesCRMTab = ({ data }) => {
  const ds = useDS();
  const { kpis, embudo, segmentacion, topClientes } = data;
  const borderSurface = ds.isDark ? '#1f2937' : '#ffffff';

  const embudoChartData = useMemo(
    () => ({
      labels: embudo.labels,
      datasets: [
        {
          label: 'Monto Estimado (S/)',
          data: embudo.montos,
          backgroundColor: [
            CHART_COLORS.slate,
            CHART_COLORS.blue,
            CHART_COLORS.indigo,
            CHART_COLORS.green,
            CHART_COLORS.red,
          ],
          borderRadius: 7,
        },
      ],
    }),
    [embudo],
  );

  const embudoOptions = useMemo(
    () => ({
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const idx = ctx.dataIndex ?? 0;
              const cant = embudo.cantidades[idx] || 0;
              const monto = embudo.montos[idx] || 0;
              return ` ${cant} oport. · ${formatPEN(monto)}`;
            },
          },
        },
      },
    }),
    [embudo],
  );

  const segmentacionChartData = useMemo(
    () => ({
      labels: segmentacion.labels,
      datasets: [
        {
          data: segmentacion.data,
          backgroundColor: segmentacion.labels.map(
            (_, idx) => PIE_PALETTE[idx % PIE_PALETTE.length],
          ),
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    }),
    [segmentacion, borderSurface],
  );

  const topClientesChartData = useMemo(
    () => ({
      labels: topClientes.labels,
      datasets: [
        {
          label: 'Facturación Acumulada (S/)',
          data: topClientes.data,
          backgroundColor: CHART_COLORS.indigo,
          borderRadius: 6,
        },
      ],
    }),
    [topClientes],
  );

  const topClientesOptions = useMemo(
    () => ({
      plugins: {
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              return topClientes.fullLabels[idx] || items[0]?.label || '';
            },
          },
        },
      },
    }),
    [topClientes],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 4 KPIs de Clientes y CRM */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Valor en Embudo"
          value={formatPEN(kpis.valorEmbudo)}
          hint="Etapas activas (Prospecto a Cotizado)"
          accent="text-teal-500"
        />
        <KpiCard
          label="Tasa de Conversión"
          value={`${kpis.tasaConversion.toFixed(1)}%`}
          hint={`${kpis.ganadas} ganadas de ${kpis.cerradas} cerradas`}
          accent="text-green-500"
        />
        <KpiCard
          label="Seguimientos Pendientes"
          value={kpis.seguimientosPendientes.toLocaleString('es-PE')}
          hint="Oportunidades con contacto programado"
          accent={kpis.seguimientosPendientes > 0 ? 'text-amber-500' : 'text-blue-500'}
        />
        <KpiCard
          label="Clientes Activos"
          value={kpis.clientesActivos.toLocaleString('es-PE')}
          hint="Con compras o gestión comercial activa"
          accent="text-indigo-500"
        />
      </div>

      {/* Gráficos de CRM y Cartera de Clientes */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          className="xl:col-span-2"
          title="Embudo Comercial CRM por Etapa"
          subtitle="Cantidad de oportunidades y valor estimado en cada etapa del pipeline"
          isEmpty={!embudo.hasData}
          emptyTitle="Sin oportunidades comerciales en este rango"
        >
          <div className="flex flex-col gap-3">
            <ChartCanvas
              type="bar"
              data={embudoChartData}
              options={embudoOptions}
              valueType="currency"
              showLegend={false}
              heightClass="h-56"
              ariaLabel="Embudo comercial CRM por etapa"
            />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
              {embudo.etapas.map((etapa, idx) => (
                <div
                  key={etapa}
                  className={`rounded-xl border px-3 py-2 flex flex-col gap-1 ${ds.cardFlat}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <Badge color={STAGE_BADGE_COLOR[etapa] || 'gray'}>
                      {embudo.labels[idx]}
                    </Badge>
                    <span className={`text-xs font-extrabold ${ds.text}`}>
                      {embudo.cantidades[idx]}
                    </span>
                  </div>
                  <span className={`text-xs font-semibold ${ds.muted}`}>
                    {formatPEN(embudo.montos[idx])}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </ChartCard>

        <ChartCard
          title="Segmentación de Clientes"
          subtitle="Distribución de la cartera por etiqueta comercial"
          isEmpty={!segmentacion.hasData}
          emptyTitle="Sin clientes segmentados en el alcance"
        >
          <ChartCanvas
            type="doughnut"
            data={segmentacionChartData}
            valueType="number"
            options={{ cutout: '62%' }}
            heightClass="h-72"
            ariaLabel="Segmentación de clientes por etiqueta"
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-3"
          title="Top 10 Clientes por Facturación"
          subtitle="Clientes con mayor volumen de compras válidas en el período (S/)"
          isEmpty={!topClientes.hasData}
          emptyTitle="Sin facturación de clientes en el período"
        >
          <ChartCanvas
            type="bar"
            data={topClientesChartData}
            options={topClientesOptions}
            valueType="currency"
            horizontal
            showLegend={false}
            heightClass="h-72"
            ariaLabel="Top 10 clientes por facturación"
          />
        </ChartCard>
      </div>
    </div>
  );
};

export default ClientesCRMTab;
