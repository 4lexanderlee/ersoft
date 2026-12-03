import React, { useMemo } from 'react';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import ChartCanvas, { ChartCard } from './ChartCanvas';
import { CHART_COLORS, PIE_PALETTE, formatPEN } from './graficosCalculations';

const FinanzasPLTab = ({ data }) => {
  const ds = useDS();
  const { cards, cascada, gastosPorCategoria, tendencia, granularity } = data;
  const borderSurface = ds.isDark ? '#1f2937' : '#ffffff';
  const granLabel = granularity === 'day' ? 'agrupado por día' : 'agrupado por mes';

  const summaryBlocks = [
    {
      title: 'Estado de Resultados (P&G Devengado)',
      badge: 'RN-03 Devengo',
      badgeColor: 'blue',
      accent: cards.profit >= 0 ? 'text-green-500' : 'text-red-500',
      rows: [
        ['Ventas netas sin IGV (Total / 1.18)', cards.netSales],
        ['(-) Costo de ventas (COGS)', -cards.cost],
        ['(-) Rendiciones aprobadas netas (OPEX)', -cards.expenses],
        ['Utilidad neta devengada', cards.profit],
      ],
    },
    {
      title: 'Liquidación IGV 18% SUNAT',
      badge: 'RN-02 Tributo',
      badgeColor: 'amber',
      accent: cards.taxDue <= 0 ? 'text-green-500' : 'text-amber-500',
      rows: [
        ['IGV Débito Fiscal (Ventas)', cards.salesTax],
        ['(-) Crédito Fiscal gastos y compras', -cards.taxCredit],
        [
          cards.taxDue < 0 ? 'Saldo fiscal a favor' : 'IGV neto por pagar SUNAT',
          Math.abs(cards.taxDue),
        ],
      ],
    },
    {
      title: 'Balance Inicial · Patrimonio',
      badge: 'RN-01 Patrimonio',
      badgeColor: 'indigo',
      accent: 'text-indigo-400',
      rows: [
        ['Capital inicial en Caja', cards.openingCash],
        ['Capital inicial en Bancos', cards.openingBank],
        ['Inventario de apertura', cards.openingInventory],
        ['Patrimonio base separado (no es venta)', cards.patrimonioInicial],
      ],
    },
  ];

  const cascadaChartData = useMemo(
    () => ({
      labels: cascada.labels,
      datasets: [
        {
          label: 'Escalón P&G',
          data: cascada.floatingData,
          signedValues: cascada.signedValues,
          backgroundColor: [
            CHART_COLORS.blue,
            CHART_COLORS.coral,
            CHART_COLORS.amber,
            cards.profit >= 0 ? CHART_COLORS.green : CHART_COLORS.red,
          ],
          borderRadius: 7,
          borderSkipped: false,
        },
      ],
    }),
    [cascada, cards.profit],
  );

  const gastosChartData = useMemo(
    () => ({
      labels: gastosPorCategoria.labels,
      datasets: [
        {
          data: gastosPorCategoria.data,
          backgroundColor: gastosPorCategoria.labels.map(
            (_, idx) => PIE_PALETTE[idx % PIE_PALETTE.length],
          ),
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    }),
    [gastosPorCategoria, borderSurface],
  );

  const tendenciaChartData = useMemo(
    () => ({
      labels: tendencia.labels,
      datasets: [
        {
          label: 'Ingresos Netos (sin IGV)',
          data: tendencia.ingresos,
          borderColor: CHART_COLORS.blue,
          backgroundColor: CHART_COLORS.blueAlpha,
          fill: false,
          tension: 0.3,
          pointRadius: 3,
          borderWidth: 2,
        },
        {
          label: 'Costos + Gastos (COGS + OPEX)',
          data: tendencia.costosGastos,
          borderColor: CHART_COLORS.red,
          backgroundColor: CHART_COLORS.redAlpha,
          borderDash: [5, 4],
          fill: false,
          tension: 0.3,
          pointRadius: 3,
          borderWidth: 2,
        },
        {
          label: 'Utilidad Neta',
          data: tendencia.utilidad,
          borderColor: CHART_COLORS.green,
          backgroundColor: CHART_COLORS.greenAlpha,
          fill: true,
          tension: 0.3,
          pointRadius: 3,
          borderWidth: 2,
        },
      ],
    }),
    [tendencia],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Tarjetas Contables Exclusivas (RN-03, RN-02, RN-01) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {summaryBlocks.map((block) => (
          <Card
            key={block.title}
            padding="md"
            className={`flex flex-col justify-between ${ds.text}`}
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <h2 className="text-xs font-extrabold uppercase tracking-wider leading-snug">
                {block.title}
              </h2>
              <Badge color={block.badgeColor}>{block.badge}</Badge>
            </div>
            <dl className="space-y-2 text-xs">
              {block.rows.map(([label, value], i) => {
                const isTotal = i === block.rows.length - 1;
                return (
                  <div
                    key={label}
                    className={`flex justify-between gap-3 ${
                      isTotal
                        ? `border-t pt-2.5 mt-2 font-extrabold text-sm ${ds.divider}`
                        : ds.muted
                    }`}
                  >
                    <dt>{label}</dt>
                    <dd className={`whitespace-nowrap ${isTotal ? block.accent : ds.text}`}>
                      {formatPEN(value)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </Card>
        ))}
      </div>

      {/* Gráficos P&L */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          className="xl:col-span-2"
          title="Cascada de Rentabilidad (P&G)"
          subtitle="Puente contable desde Ventas Netas sin IGV hasta Utilidad Neta Devengada"
          isEmpty={!cascada.hasData}
          emptyTitle="Sin ingresos ni gastos devengados en el período"
        >
          <ChartCanvas
            type="bar"
            data={cascadaChartData}
            valueType="currency"
            showLegend={false}
            heightClass="h-72"
            ariaLabel="Cascada de rentabilidad de ventas netas a utilidad neta"
          />
        </ChartCard>

        <ChartCard
          title="OPEX Aprobado por Categoría"
          subtitle="Rendiciones de gasto aprobadas (importe neto sin IGV)"
          isEmpty={!gastosPorCategoria.hasData}
          emptyTitle="Sin rendiciones aprobadas en el período"
        >
          <ChartCanvas
            type="doughnut"
            data={gastosChartData}
            valueType="currency"
            options={{ cutout: '62%' }}
            heightClass="h-72"
            ariaLabel="Distribución de gastos operativos aprobados por categoría"
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-3"
          title="Tendencia de Ingresos vs. Costos y Gastos"
          subtitle={`Comparativa temporal devengada (${granLabel})`}
          isEmpty={!tendencia.hasData}
          emptyTitle="Sin serie de resultados en este rango"
        >
          <ChartCanvas
            type="line"
            data={tendenciaChartData}
            valueType="currency"
            heightClass="h-64"
            ariaLabel="Tendencia temporal de ingresos frente a costos y gastos"
          />
        </ChartCard>
      </div>
    </div>
  );
};

export default FinanzasPLTab;
