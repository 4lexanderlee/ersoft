import React, { useEffect, useRef } from 'react';
import {
  Chart,
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  PieController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { FaChartBar } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import { formatCompactPEN, formatPEN } from './graficosCalculations';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  PieController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
);

const buildThemeOptions = ({
  isDark,
  type,
  valueType = 'currency',
  horizontal = false,
  showLegend = true,
  customOptions,
}) => {
  const isRadial = type === 'pie' || type === 'doughnut';
  const gridColor = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.07)';
  const tickColor = isDark ? '#94a3b8' : '#64748b';
  const formatAxisVal =
    valueType === 'currency'
      ? (val) => formatCompactPEN(val)
      : (val) => `${Number(val || 0).toLocaleString('es-PE')}`;

  const defaultTooltipLabel = (ctx) => {
    const dsLabel = ctx.dataset?.label ? `${ctx.dataset.label}: ` : '';
    const raw = ctx.raw;

    if (Array.isArray(raw)) {
      const signed = ctx.dataset?.signedValues?.[ctx.dataIndex];
      if (signed !== undefined) return ` ${dsLabel}${formatPEN(signed)}`;
      return ` ${dsLabel}${formatPEN(raw[1] - raw[0])}`;
    }

    if (isRadial) {
      const prefix = ctx.label ? `${ctx.label}: ` : '';
      return valueType === 'currency'
        ? ` ${prefix}${formatPEN(raw)}`
        : ` ${prefix}${Number(raw || 0).toLocaleString('es-PE')}`;
    }

    return valueType === 'currency'
      ? ` ${dsLabel}${formatPEN(raw)}`
      : ` ${dsLabel}${Number(raw || 0).toLocaleString('es-PE')}`;
  };

  const base = {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: horizontal ? 'y' : 'x',
    animation: { duration: 280 },
    plugins: {
      legend: {
        display: showLegend,
        labels: {
          color: isDark ? '#e2e8f0' : '#334155',
          font: { family: 'Inter, system-ui, sans-serif', size: 11, weight: '600' },
          boxWidth: 12,
          padding: 14,
        },
      },
      tooltip: {
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        titleColor: isDark ? '#cbd5e1' : '#475569',
        bodyColor: isDark ? '#f8fafc' : '#0f172a',
        borderColor: isDark ? '#334155' : '#e2e8f0',
        borderWidth: 1,
        padding: 11,
        cornerRadius: 10,
        callbacks: {
          label: defaultTooltipLabel,
        },
      },
    },
    scales: isRadial
      ? {}
      : {
          x: {
            ticks: {
              color: tickColor,
              font: { size: 10 },
              ...(horizontal ? { callback: formatAxisVal } : {}),
            },
            grid: { color: horizontal ? gridColor : 'transparent' },
          },
          y: {
            ticks: {
              color: tickColor,
              font: { size: 10 },
              ...(!horizontal ? { callback: formatAxisVal } : {}),
            },
            grid: { color: gridColor },
          },
        },
  };

  if (!customOptions) return base;

  return {
    ...base,
    ...customOptions,
    plugins: {
      ...base.plugins,
      ...(customOptions.plugins || {}),
      legend: {
        ...base.plugins.legend,
        ...(customOptions.plugins?.legend || {}),
      },
      tooltip: {
        ...base.plugins.tooltip,
        ...(customOptions.plugins?.tooltip || {}),
        callbacks: {
          ...base.plugins.tooltip.callbacks,
          ...(customOptions.plugins?.tooltip?.callbacks || {}),
        },
      },
    },
    scales: isRadial
      ? customOptions.scales || {}
      : {
          ...base.scales,
          ...(customOptions.scales || {}),
          x: {
            ...base.scales.x,
            ...(customOptions.scales?.x || {}),
            ticks: {
              ...base.scales.x.ticks,
              ...(customOptions.scales?.x?.ticks || {}),
            },
          },
          y: {
            ...base.scales.y,
            ...(customOptions.scales?.y || {}),
            ticks: {
              ...base.scales.y.ticks,
              ...(customOptions.scales?.y?.ticks || {}),
            },
          },
        },
  };
};

/**
 * Wrapper declarativo de Chart.js v4 con soporte de tema claro/oscuro,
 * tooltips en S/ y limpieza automática de instancias (`destroy()`).
 */
const ChartCanvas = ({
  type = 'bar',
  data,
  options,
  valueType = 'currency',
  horizontal = false,
  showLegend = true,
  heightClass = 'h-64',
  ariaLabel,
}) => {
  const { isDark } = useDS();
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const mergedOptions = buildThemeOptions({
      isDark,
      type,
      valueType,
      horizontal,
      showLegend,
      customOptions: options,
    });

    chartRef.current = new Chart(canvas, {
      type,
      data,
      options: mergedOptions,
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [type, data, options, valueType, horizontal, showLegend, isDark]);

  return (
    <div className={`relative w-full ${heightClass}`}>
      <canvas ref={canvasRef} role="img" aria-label={ariaLabel || 'Gráfico estadístico'} />
    </div>
  );
};

export const ChartCard = ({
  title,
  subtitle,
  right,
  isEmpty = false,
  emptyTitle = 'Sin datos en el período',
  emptyMessage = 'Ajusta el rango de fechas o la sucursal para visualizar información.',
  className = '',
  children,
}) => {
  const ds = useDS();
  return (
    <Card padding="md" className={`flex flex-col gap-3 min-h-[320px] ${className}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className={`font-bold text-xs uppercase tracking-wider ${ds.text}`}>{title}</h3>
          {subtitle && <p className={`text-[11px] mt-0.5 ${ds.muted}`}>{subtitle}</p>}
        </div>
        {right && <div className="flex items-center gap-1.5">{right}</div>}
      </div>
      <div className="flex-1 flex flex-col justify-center">
        {isEmpty ? (
          <EmptyState
            icon={<FaChartBar size={30} />}
            title={emptyTitle}
            message={emptyMessage}
          />
        ) : (
          children
        )}
      </div>
    </Card>
  );
};

export const KpiCard = ({ label, value, hint, accent = 'text-teal-500', badge }) => {
  const ds = useDS();
  return (
    <Card padding="sm" className="flex flex-col justify-between gap-1 px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[11px] font-semibold uppercase tracking-wider ${ds.muted}`}>
          {label}
        </span>
        {badge}
      </div>
      <span className={`text-xl font-extrabold tracking-tight ${accent}`}>{value}</span>
      {hint && <span className={`text-[11px] ${ds.muted}`}>{hint}</span>}
    </Card>
  );
};

export default ChartCanvas;
