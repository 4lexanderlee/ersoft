import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaPlus, FaChartPie } from 'react-icons/fa';
import { useDS } from '../hooks/useDS';
import { useFinanzas } from '../context/FinanzasContext';
import { usePermission } from '../hooks/usePermission';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import Btn from '../components/ui/Btn';
import Card from '../components/ui/Card';
import EmptyState from '../components/ui/EmptyState';
import CxCPanel from '../components/rendiciones/CxCPanel';
import CxPPanel from '../components/rendiciones/CxPPanel';
import RendicionesGastoPanel from '../components/rendiciones/RendicionesGastoPanel';
import BalanceInicialCard from '../components/rendiciones/BalanceInicialCard';
import NuevaCxPModal from '../components/rendiciones/NuevaCxPModal';
import { MODULO_RBAC, formatPEN } from '../components/rendiciones/rendicionesUtils';

const TABS = [
  { key: 'cxc', label: 'Cuentas por Cobrar (CxC)', module: 'tesoreria_cxc' },
  { key: 'cxp', label: 'Cuentas por Pagar (CxP)', module: 'tesoreria_cxp' },
  { key: 'gastos', label: 'Rendiciones de Gasto', module: 'tesoreria_gastos' },
  { key: 'balance', label: 'Balance Inicial', module: 'tesoreria_balance' },
];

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

const Rendiciones = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const { can, effectiveSucursalId } = usePermission();
  const { calcularResumenFinanzas, rendicionesGastos, refreshFinanzas } = useFinanzas();
  const [activeTab, setActiveTab] = useState('cxc');
  const [showNuevaCxPModal, setShowNuevaCxPModal] = useState(false);

  const canCrearCxP = can('cuentas_por_pagar_crear', 'CREAR') || can('tesoreria_cxp', 'CREAR') || can(MODULO_RBAC, 'CREAR');

  if (!can(MODULO_RBAC, 'VER') && !can('tesoreria_cxc', 'VER') && !can('tesoreria_cxp', 'VER')) {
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

  const allowedTabs = TABS.filter(t => !t.module || can(t.module, 'VER') || can(MODULO_RBAC, 'VER'));
  const currentTab = allowedTabs.some(t => t.key === activeTab) ? activeTab : (allowedTabs[0]?.key || 'cxc');

  return (
    <div className={`flex flex-col flex-1 -m-6 relative overflow-hidden ${ds.pageBg}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-2">
            {can('graficos_rendimiento', 'VER') && (
              <Btn variant="secondary" size="sm" leftIcon={<FaChartPie size={12} />} onClick={() => navigate('/graficos')}>
                Estado de Resultados (P&L)
              </Btn>
            )}
            {canCrearCxP && (
              <Btn size="sm" leftIcon={<FaPlus size={10} />} onClick={() => setShowNuevaCxPModal(true)}>
                Nueva Cuenta por Pagar (Proveedor)
              </Btn>
            )}
            <RefreshButton onRefresh={refreshFinanzas} />
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto">
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 p-6 pb-2">
          {can('tesoreria_cxc', 'VER') && (
            <Kpi label="Total por cobrar" value={formatPEN(resumen.totalPorCobrar)} tone="text-green-500" hint="Saldo pendiente de clientes" />
          )}
          {can('tesoreria_cxp', 'VER') && (
            <Kpi label="Total por pagar" value={formatPEN(resumen.totalPorPagar)} tone="text-red-400" hint="Saldo pendiente a proveedores" />
          )}
          {can('tesoreria_gastos', 'VER') && (
            <Kpi label="Rendiciones pendientes" value={String(pendientes.length)} hint={`${formatPEN(montoPendiente)} por aprobar`} />
          )}
          {can('tesoreria_balance', 'VER') && (
            <Kpi label="Patrimonio base" value={formatPEN(resumen.totalPatrimonioInicial)} hint="Balance inicial (no es venta · RN-01)" />
          )}
        </div>

        {/* Tabs */}
        <div className="flex items-center bg-[#1a1a1a] mt-4">
          {allowedTabs.map((t) => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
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
        </div>
      </div>

      {showNuevaCxPModal && (
        <NuevaCxPModal
          isOpen={showNuevaCxPModal}
          onClose={() => setShowNuevaCxPModal(false)}
          onSuccess={() => refreshFinanzas()}
        />
      )}
    </div>
  );
};

export default Rendiciones;
