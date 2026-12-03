import React, { useMemo } from 'react';
import Badge from '../ui/Badge';
import ChartCanvas, { ChartCard, KpiCard } from './ChartCanvas';
import { CHART_COLORS, formatPEN } from './graficosCalculations';

const TesoreriaLiquidezTab = ({ data }) => {
  const { kpis, porTipoCuenta, aging, flujo } = data;
  const granLabel = flujo.granularity === 'day' ? 'agrupado por día' : 'agrupado por mes';

  const tipoCuentaChartData = useMemo(
    () => ({
      labels: porTipoCuenta.labels,
      datasets: [
        {
          label: 'Saldo Actual Disponible',
          data: porTipoCuenta.data,
          backgroundColor: [
            CHART_COLORS.green,
            CHART_COLORS.blue,
            CHART_COLORS.indigo,
            CHART_COLORS.teal,
          ],
          borderRadius: 7,
        },
      ],
    }),
    [porTipoCuenta],
  );

  const agingChartData = useMemo(
    () => ({
      labels: aging.labels,
      datasets: [
        {
          label: 'CxC (Por Cobrar)',
          data: aging.cxc,
          backgroundColor: CHART_COLORS.teal,
          borderRadius: 6,
        },
        {
          label: 'CxP (Por Pagar)',
          data: aging.cxp,
          backgroundColor: CHART_COLORS.coral,
          borderRadius: 6,
        },
      ],
    }),
    [aging],
  );

  const flujoChartData = useMemo(
    () => ({
      labels: flujo.labels,
      datasets: [
        {
          label: 'Entradas Operativas (INGRESO)',
          data: flujo.entradas,
          backgroundColor: CHART_COLORS.green,
          borderRadius: 6,
        },
        {
          label: 'Salidas Operativas (EGRESO)',
          data: flujo.salidas,
          backgroundColor: CHART_COLORS.red,
          borderRadius: 6,
        },
      ],
    }),
    [flujo],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 5 KPIs de Tesorería */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Liquidez Disponible"
          value={formatPEN(kpis.liquidezTotal)}
          hint="Cuentas activas PEN en alcance"
          accent="text-teal-500"
        />
        <KpiCard
          label="Liquidez Proyectada"
          value={formatPEN(kpis.liquidezProyectada)}
          hint="Liquidez + CxC − CxP"
          accent={kpis.liquidezProyectada >= 0 ? 'text-blue-500' : 'text-red-500'}
        />
        <KpiCard
          label="CxC Vencida"
          value={formatPEN(kpis.cxcVencida)}
          hint="Cartera exigible atrasada"
          accent={kpis.cxcVencida > 0 ? 'text-red-500' : 'text-green-500'}
        />
        <KpiCard
          label="CxP Pendiente"
          value={formatPEN(kpis.cxpPendiente)}
          hint="Obligaciones con proveedores"
          accent="text-amber-500"
        />
        <KpiCard
          label="Movs. Por Conciliar"
          value={kpis.porConciliarCount.toLocaleString('es-PE')}
          hint={`Importe: ${formatPEN(kpis.porConciliarMonto)}`}
          accent="text-indigo-500"
          badge={
            <Badge color={kpis.porConciliarCount > 0 ? 'amber' : 'green'}>
              {kpis.porConciliarCount > 0 ? 'Pendiente' : 'Al día'}
            </Badge>
          }
        />
      </div>

      {/* Gráficos de Tesorería y Liquidez */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ChartCard
          title="Liquidez por Tipo de Cuenta Financiera"
          subtitle="Saldos actuales en Efectivo, Banco, Billetera Digital y Pasarela POS"
          isEmpty={!porTipoCuenta.hasData}
          emptyTitle="Sin saldos activos en las cuentas del alcance"
        >
          <ChartCanvas
            type="bar"
            data={tipoCuentaChartData}
            valueType="currency"
            showLegend={false}
            heightClass="h-64"
            ariaLabel="Liquidez disponible agrupada por tipo de cuenta"
          />
        </ChartCard>

        <ChartCard
          title="Aging Report Comparativo: CxC vs. CxP"
          subtitle="Saldos pendientes vigentes (> 7d), próximos a vencer (≤ 7d) y vencidos"
          isEmpty={!aging.hasData}
          emptyTitle="Sin cuentas por cobrar ni por pagar pendientes"
        >
          <ChartCanvas
            type="bar"
            data={agingChartData}
            valueType="currency"
            heightClass="h-64"
            ariaLabel="Reporte de antigüedad comparativo entre cuentas por cobrar y por pagar"
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-2"
          title="Flujo Operativo de Tesorería: Entradas vs. Salidas"
          subtitle={`Movimientos reales de caja/bancos (${granLabel}) · excluye transferencias internas y aperturas`}
          isEmpty={!flujo.hasData}
          emptyTitle="Sin movimientos operativos de tesorería en el período"
        >
          <ChartCanvas
            type="bar"
            data={flujoChartData}
            valueType="currency"
            heightClass="h-72"
            ariaLabel="Flujo operativo de entradas y salidas de tesorería"
          />
        </ChartCard>
      </div>
    </div>
  );
};

export default TesoreriaLiquidezTab;
