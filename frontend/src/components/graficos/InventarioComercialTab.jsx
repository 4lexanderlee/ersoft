import React, { useMemo, useState } from 'react';
import { FaBoxes } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import PaginationBar from '../ui/PaginationBar';
import ChartCanvas, { ChartCard, KpiCard } from './ChartCanvas';
import { CHART_COLORS, PIE_PALETTE, formatPEN } from './graficosCalculations';

const DEAD_STOCK_PAGE_SIZE = 8;

const InventarioComercialTab = ({ data }) => {
  const ds = useDS();
  const [topMetric, setTopMetric] = useState('unidades');
  const [deadPage, setDeadPage] = useState(1);

  const {
    kpis,
    topItems,
    ventasPorFamilia,
    saludStock,
    anulacionesPeriodo,
    stockMuerto,
    granularity,
  } = data;

  const borderSurface = ds.isDark ? '#1f2937' : '#ffffff';
  const granLabel = granularity === 'day' ? 'por día' : 'por mes';
  const activeTop = topMetric === 'unidades' ? topItems.unidades : topItems.ingresos;

  const topChartData = useMemo(
    () => ({
      labels: activeTop.labels,
      datasets: [
        {
          label: topMetric === 'unidades' ? 'Unidades Vendidas' : 'Ingresos (S/)',
          data: activeTop.data,
          backgroundColor:
            topMetric === 'unidades' ? CHART_COLORS.teal : CHART_COLORS.blue,
          borderRadius: 6,
        },
      ],
    }),
    [activeTop, topMetric],
  );

  const topChartOptions = useMemo(
    () => ({
      plugins: {
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              return activeTop.fullLabels[idx] || items[0]?.label || '';
            },
          },
        },
      },
    }),
    [activeTop],
  );

  const familiaChartData = useMemo(
    () => ({
      labels: ventasPorFamilia.labels,
      datasets: [
        {
          data: ventasPorFamilia.data,
          backgroundColor: ventasPorFamilia.labels.map(
            (_, idx) => PIE_PALETTE[idx % PIE_PALETTE.length],
          ),
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    }),
    [ventasPorFamilia, borderSurface],
  );

  const saludChartData = useMemo(
    () => ({
      labels: saludStock.labels,
      datasets: [
        {
          data: saludStock.data,
          backgroundColor: [CHART_COLORS.green, CHART_COLORS.amber, CHART_COLORS.red],
          borderColor: borderSurface,
          borderWidth: 2,
        },
      ],
    }),
    [saludStock, borderSurface],
  );

  const anulacionesChartData = useMemo(
    () => ({
      labels: anulacionesPeriodo.labels,
      datasets: [
        {
          label: 'Comprobantes Anulados',
          data: anulacionesPeriodo.data,
          backgroundColor: CHART_COLORS.coral,
          borderRadius: 6,
        },
      ],
    }),
    [anulacionesPeriodo],
  );

  const totalPages = Math.max(1, Math.ceil(stockMuerto.length / DEAD_STOCK_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, deadPage), totalPages);
  const pagedDeadStock = stockMuerto.slice(
    (safePage - 1) * DEAD_STOCK_PAGE_SIZE,
    safePage * DEAD_STOCK_PAGE_SIZE,
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 5 KPIs de Inventario y Comercial */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Valorización a Costo"
          value={formatPEN(kpis.valorizacionCosto)}
          hint="Capital en inventario físico"
          accent="text-teal-500"
        />
        <KpiCard
          label="Stock Crítico"
          value={`${kpis.stockCritico} prod.`}
          hint="Agotados (stock ≤ 0)"
          accent={kpis.stockCritico > 0 ? 'text-red-500' : 'text-green-500'}
        />
        <KpiCard
          label="A Reordenar"
          value={`${kpis.stockReordenar} prod.`}
          hint="Alerta preventiva (1 a 5 uds.)"
          accent="text-amber-500"
        />
        <KpiCard
          label="Stock Muerto (S/)"
          value={formatPEN(kpis.stockMuertoMonto)}
          hint={`${kpis.stockMuertoItems} productos sin rotación`}
          accent="text-indigo-500"
        />
        <KpiCard
          label="Anulados TBF"
          value={`${kpis.anuladosTBF} comp.`}
          hint="Comprobantes dados de baja"
          accent={kpis.anuladosTBF > 0 ? 'text-red-400' : 'text-teal-500'}
        />
      </div>

      {/* Gráficos Comerciales y de Inventario */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          className="xl:col-span-2"
          title="Top 10 Productos y Servicios"
          subtitle={
            topMetric === 'unidades'
              ? 'Ranking por cantidad de unidades comercializadas'
              : 'Ranking por facturación generada en S/'
          }
          right={
            <div className="flex items-center gap-1.5" role="group" aria-label="Métrica Top 10">
              <Btn
                size="sm"
                variant={topMetric === 'unidades' ? 'primary' : 'secondary'}
                onClick={() => setTopMetric('unidades')}
              >
                Unidades
              </Btn>
              <Btn
                size="sm"
                variant={topMetric === 'ingresos' ? 'primary' : 'secondary'}
                onClick={() => setTopMetric('ingresos')}
              >
                Ingresos S/
              </Btn>
            </div>
          }
          isEmpty={!activeTop.hasData}
          emptyTitle="Sin ítems vendidos en el período"
        >
          <ChartCanvas
            type="bar"
            data={topChartData}
            options={topChartOptions}
            valueType={topMetric === 'unidades' ? 'number' : 'currency'}
            horizontal
            showLegend={false}
            heightClass="h-72"
            ariaLabel="Top 10 productos y servicios"
          />
        </ChartCard>

        <ChartCard
          title="Ventas por Familia / Categoría"
          subtitle="Ingresos agrupados según el árbol jerárquico de categorías"
          isEmpty={!ventasPorFamilia.hasData}
          emptyTitle="Sin ventas por familia en el rango"
        >
          <ChartCanvas
            type="doughnut"
            data={familiaChartData}
            valueType="currency"
            options={{ cutout: '62%' }}
            heightClass="h-72"
            ariaLabel="Ventas por familia y categoría"
          />
        </ChartCard>

        <ChartCard
          title="Salud Actual de Stock"
          subtitle="Estado operativo del catálogo físico en el alcance"
          isEmpty={!saludStock.hasData}
          emptyTitle="Sin productos registrados en esta sede"
        >
          <ChartCanvas
            type="doughnut"
            data={saludChartData}
            valueType="number"
            options={{ cutout: '65%' }}
            heightClass="h-60"
            ariaLabel="Salud actual de stock"
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-2"
          title="Anulaciones TBF por Período"
          subtitle={`Evolución de comprobantes anulados (${granLabel})`}
          isEmpty={!anulacionesPeriodo.hasData}
          emptyTitle="Cero comprobantes anulados en el rango"
          emptyMessage="No se registraron bajas ni anulaciones durante el período seleccionado."
        >
          <ChartCanvas
            type="bar"
            data={anulacionesChartData}
            valueType="number"
            showLegend={false}
            heightClass="h-60"
            ariaLabel="Anulaciones de comprobantes por período"
          />
        </ChartCard>
      </div>

      {/* Tabla de Stock Muerto con nombres reales de Lote y Almacén */}
      <Card padding="none" className="overflow-hidden">
        <div className={`px-5 py-4 border-b flex items-center justify-between flex-wrap gap-2 ${ds.divider}`}>
          <div>
            <h3 className={`font-bold text-xs uppercase tracking-wider ${ds.text}`}>
              Detalle de Stock Muerto (Inventario sin Rotación)
            </h3>
            <p className={`text-[11px] mt-0.5 ${ds.muted}`}>
              Productos con saldo físico mayor a cero sin ventas registradas en el período · valorizados a costo unitario
            </p>
          </div>
          <Badge color={stockMuerto.length > 0 ? 'amber' : 'green'}>
            {stockMuerto.length} {stockMuerto.length === 1 ? 'producto' : 'productos'}
          </Badge>
        </div>

        {stockMuerto.length === 0 ? (
          <EmptyState
            icon={<FaBoxes size={32} />}
            title="Sin stock muerto detectado"
            message="Todos los productos con saldo disponible registraron rotación en el rango seleccionado."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead
                  className={
                    ds.isDark
                      ? 'bg-gray-900/60 text-gray-300 border-b border-gray-700'
                      : 'bg-gray-50 text-gray-600 border-b border-gray-200'
                  }
                >
                  <tr>
                    <th className="px-5 py-3 font-bold uppercase tracking-wider">Producto</th>
                    <th className="px-4 py-3 font-bold uppercase tracking-wider">Familia</th>
                    <th className="px-4 py-3 font-bold uppercase tracking-wider">Lote</th>
                    <th className="px-4 py-3 font-bold uppercase tracking-wider">Almacén</th>
                    <th className="px-4 py-3 font-bold uppercase tracking-wider text-right">Stock</th>
                    <th className="px-4 py-3 font-bold uppercase tracking-wider text-right">Costo Unit.</th>
                    <th className="px-5 py-3 font-bold uppercase tracking-wider text-right">Valor Inmovilizado</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedDeadStock.map((item) => (
                    <tr
                      key={item.id}
                      className={`border-b last:border-0 ${ds.divider} ${ds.text}`}
                    >
                      <td className="px-5 py-3 font-semibold">{item.nombre}</td>
                      <td className={`px-4 py-3 ${ds.muted}`}>{item.familia}</td>
                      <td className="px-4 py-3">
                        <Badge color="indigo">{item.loteNombre}</Badge>
                      </td>
                      <td className={`px-4 py-3 ${ds.muted}`}>{item.almacenNombre}</td>
                      <td className="px-4 py-3 text-right font-bold text-amber-500">
                        {item.stock} {item.unidadMedida}
                      </td>
                      <td className={`px-4 py-3 text-right ${ds.muted}`}>
                        {formatPEN(item.costo)}
                      </td>
                      <td className="px-5 py-3 text-right font-extrabold text-red-400">
                        {formatPEN(item.valorizado)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              currentPage={safePage}
              totalItems={stockMuerto.length}
              pageSize={DEAD_STOCK_PAGE_SIZE}
              onPageChange={setDeadPage}
              itemLabel="productos sin rotación"
            />
          </>
        )}
      </Card>
    </div>
  );
};

export default InventarioComercialTab;
