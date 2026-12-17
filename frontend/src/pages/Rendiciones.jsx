import React, { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useDS } from '../hooks/useDS';
import { useFinanzas } from '../context/FinanzasContext';
import { usePermission } from '../hooks/usePermission';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import Card from '../components/ui/Card';
import EmptyState from '../components/ui/EmptyState';
import CxCPanel from '../components/rendiciones/CxCPanel';
import CxPPanel from '../components/rendiciones/CxPPanel';
import RendicionesGastoPanel from '../components/rendiciones/RendicionesGastoPanel';
import BalanceInicialCard from '../components/rendiciones/BalanceInicialCard';
import EstadoResultadosPanel from '../components/rendiciones/EstadoResultadosPanel';
import CuentasFinancierasPanel from '../components/rendiciones/CuentasFinancierasPanel';
import KardexTesoreriaPanel from '../components/rendiciones/KardexTesoreriaPanel';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { formatPEN } from '../components/rendiciones/rendicionesUtils';

const TABS = [
  { key: 'cxc', path: 'cuentas-por-cobrar', label: 'Cuentas por Cobrar (CxC)', canAccess: (can) => can('tesoreria', 'VER_CXC') },
  { key: 'cxp', path: 'cuentas-por-pagar', label: 'Cuentas por Pagar (CxP)', canAccess: (can) => can('tesoreria', 'VER_CXP') },
  {
    key: 'gastos',
    path: 'rendiciones-gasto',
    label: 'Rendiciones de Gasto',
    canAccess: (can) => can('tesoreria', 'CREAR_RENDICION') || can('tesoreria', 'APROBAR_RENDICION'),
  },
  { key: 'balance', path: 'balance-inicial', label: 'Balance Inicial', canAccess: (can) => can('tesoreria', 'VER_BALANCE_INICIAL') },
  { key: 'cuentas', path: 'cuentas-y-bancos', label: 'Cuentas y Bancos', canAccess: (can) => can('tesoreria', 'VER_CUENTAS_BANCOS') },
  { key: 'pnl', path: 'estado-resultados', label: 'Estado de Resultados (P&L)', canAccess: (can) => can('tesoreria', 'VER_PL') },
];

const SECCION_TO_TAB = {
  'cuentas-por-cobrar': 'cxc',
  'cxc': 'cxc',
  'cuentas-por-pagar': 'cxp',
  'cxp': 'cxp',
  'rendiciones-gasto': 'gastos',
  'rendiciones': 'gastos',
  'gastos': 'gastos',
  'balance-inicial': 'balance',
  'balance': 'balance',
  'cuentas-y-bancos': 'cuentas',
  'cuentas': 'cuentas',
  'estado-resultados': 'pnl',
  'pnl': 'pnl',
};

const TAB_TO_SECCION = {
  'cxc': 'cuentas-por-cobrar',
  'cxp': 'cuentas-por-pagar',
  'gastos': 'rendiciones-gasto',
  'balance': 'balance-inicial',
  'cuentas': 'cuentas-y-bancos',
  'pnl': 'estado-resultados',
};

const Kpi = ({ label, value, hint, tone }) => {
  const ds = useDS();
  return (
    <Card className="flex flex-col gap-1">
      <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>{label}</p>
      <p className={`text-2xl font-extrabold ${tone || ds.text}`}>{value}</p>
      {hint && <p className={`text-xs ${ds.subtle}`}>{hint}</p>}
    </Card>
  );
};

const LiquidezCard = ({ detalle, formatPEN: fmt }) => {
  const ds = useDS();
  return (
    <Card variant="raised" className="flex flex-col gap-2 col-span-2 border-yellow-500/50">
      <p className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Liquidez total</p>
      <p className={`text-3xl font-extrabold ${detalle.total < 0 ? 'text-red-400' : 'text-yellow-500'}`}>{fmt(detalle.total)}</p>
      <div className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${ds.muted}`}>
        <span>Efectivo <strong className={ds.text}>{fmt(detalle.efectivo)}</strong></span>
        <span>Bancos <strong className={ds.text}>{fmt(detalle.bancos)}</strong></span>
        <span>Billeteras <strong className={ds.text}>{fmt(detalle.billeteras)}</strong></span>
      </div>
      <p className={`text-xs border-t pt-2 ${ds.divider} ${ds.muted}`}>
        Liquidez proyectada (+CxC −CxP): <strong className={detalle.proyectada < 0 ? 'text-red-400' : ds.text}>{fmt(detalle.proyectada)}</strong>
      </p>
    </Card>
  );
};

const Rendiciones = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const { seccion } = useParams();
  const { can, effectiveSucursalId } = usePermission();
  const { calcularResumenFinanzas, rendicionesGastos, refreshFinanzas, liquidezDetalle } = useFinanzas();
  const sucursalesQuery = useSucursalesQuery();

  const activeTab = SECCION_TO_TAB[seccion] || 'cxc';

  useEffect(() => {
    if (!seccion || !SECCION_TO_TAB[seccion]) {
      navigate('/tesoreria/cuentas-por-cobrar', { replace: true });
    }
  }, [seccion, navigate]);

  const handleTabChange = (key) => {
    const slug = TAB_TO_SECCION[key] || 'cuentas-por-cobrar';
    navigate(`/tesoreria/${slug}`);
  };

  const canVerCxc = can('tesoreria', 'VER_CXC');
  const canVerCxp = can('tesoreria', 'VER_CXP');
  const canVerGastos = can('tesoreria', 'CREAR_RENDICION') || can('tesoreria', 'APROBAR_RENDICION');
  const canVerBalance = can('tesoreria', 'VER_BALANCE_INICIAL');
  const canVerCuentas = can('tesoreria', 'VER_CUENTAS_BANCOS');
  const canVerPl = can('tesoreria', 'VER_PL');

  if (!canVerCxc && !canVerCxp && !canVerGastos && !canVerBalance && !canVerCuentas && !canVerPl) {
    return (
      <div className={`flex flex-col flex-1 -m-6 ${ds.pageBg}`}>
        <PageHeader onBack={() => navigate('/principal')} />
        <EmptyState title="Sin acceso" message="Tu rol no tiene permiso para ver Tesorería y Rendiciones." />
      </div>
    );
  }

  const resumen = calcularResumenFinanzas(effectiveSucursalId);
  const pendientes = rendicionesGastos.filter((r) =>
    r.estado === 'PENDIENTE_APROBACION' && (!effectiveSucursalId || String(r.sucursal_id) === String(effectiveSucursalId)));
  const montoPendiente = pendientes.reduce((s, r) => s + r.monto, 0);

  const allowedTabs = TABS.filter((t) => t.canAccess(can));
  const currentTab = allowedTabs.some((t) => t.key === activeTab) ? activeTab : (allowedTabs[0]?.key || 'cxc');

  const handleRefresh = async () => {
    await Promise.all([
      refreshFinanzas(),
      sucursalesQuery.refetch ? sucursalesQuery.refetch() : Promise.resolve(),
    ]);
  };

  return (
    <div className={`flex flex-col flex-1 -m-6 relative overflow-hidden ${ds.pageBg}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        right={<RefreshButton onRefresh={handleRefresh} />}
      />

      <div className="flex-1 overflow-y-auto">
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4 p-6 pb-2">
          {canVerCuentas && <LiquidezCard detalle={liquidezDetalle} formatPEN={formatPEN} />}
          {canVerCxc && (
            <Kpi label="Total por cobrar" value={formatPEN(resumen.totalPorCobrar)} tone="text-green-500" hint="Saldo pendiente de clientes" />
          )}
          {canVerCxp && (
            <Kpi label="Total por pagar" value={formatPEN(resumen.totalPorPagar)} tone="text-red-400" hint="Saldo pendiente a proveedores" />
          )}
          {canVerGastos && (
            <Kpi label="Rendiciones pendientes" value={String(pendientes.length)} hint={`${formatPEN(montoPendiente)} por aprobar`} />
          )}
          {canVerBalance && (
            <Kpi label="Patrimonio base" value={formatPEN(resumen.totalPatrimonioInicial)} hint="Balance inicial (no es venta · RN-01)" />
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center bg-[#1a1a1a] mt-4">
          {allowedTabs.map((t) => (
            <button key={t.key} onClick={() => handleTabChange(t.key)}
              className={`flex-1 py-3 text-sm font-bold uppercase tracking-wider transition-colors ${
                currentTab === t.key ? 'text-white underline underline-offset-4' : 'text-gray-400 hover:text-gray-200'
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {currentTab === 'cxc' && <CxCPanel />}
          {currentTab === 'cxp' && <CxPPanel />}
          {currentTab === 'gastos' && <RendicionesGastoPanel />}
          {currentTab === 'balance' && <BalanceInicialCard />}
          {currentTab === 'cuentas' && (
            <div className="flex flex-col gap-8">
              <CuentasFinancierasPanel />
              <KardexTesoreriaPanel />
            </div>
          )}
          {currentTab === 'pnl' && <EstadoResultadosPanel embedded />}
        </div>
      </div>
    </div>
  );
};

export default Rendiciones;
