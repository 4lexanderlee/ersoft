/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  ERSOFT v1.1.0 — Centro Gerencial de Estadísticas y Analítica (/graficos)
 *  5 Pestañas Modulares · Chart.js v4 · Modo Claro / Oscuro (useDS)
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaChartLine,
  FaBalanceScale,
  FaUniversity,
  FaBoxes,
  FaUserTie,
  FaCalendarAlt,
} from 'react-icons/fa';
import { useDS } from '../hooks/useDS';
import { usePermission } from '../hooks/usePermission';
import { useFinanzas } from '../context/FinanzasContext';
import { useInventario } from '../context/InventarioContext';
import { useCRM } from '../context/CRMContext';
import { getBranches, readStored, todayLima } from '../utils/businessData';
import PageHeader from '../components/ui/PageHeader';
import Card from '../components/ui/Card';
import Btn from '../components/ui/Btn';
import Badge from '../components/ui/Badge';
import Input from '../components/ui/Input';
import RefreshButton from '../components/ui/RefreshButton';
import {
  addDaysISO,
  calcClientesCRM,
  calcFinanzasPL,
  calcInventarioComercial,
  calcResumenEjecutivo,
  calcTesoreriaLiquidez,
  getTimeGranularity,
  resolveBranchId,
} from '../components/graficos/graficosCalculations';
import ResumenEjecutivoTab from '../components/graficos/ResumenEjecutivoTab';
import FinanzasPLTab from '../components/graficos/FinanzasPLTab';
import TesoreriaLiquidezTab from '../components/graficos/TesoreriaLiquidezTab';
import InventarioComercialTab from '../components/graficos/InventarioComercialTab';
import ClientesCRMTab from '../components/graficos/ClientesCRMTab';

const TABS = [
  { key: 'ejecutivo', label: 'Resumen Ejecutivo', icon: FaChartLine },
  { key: 'finanzas', label: 'Finanzas (P&L)', icon: FaBalanceScale },
  { key: 'tesoreria', label: 'Tesorería y Liquidez', icon: FaUniversity },
  { key: 'inventario', label: 'Inventario y Comercial', icon: FaBoxes },
  { key: 'crm', label: 'Clientes y CRM', icon: FaUserTie },
];

const buildPresets = () => {
  const hoy = todayLima();
  const startOfYear = `${hoy.slice(0, 4)}-01-01`;
  return [
    { label: '7d', desde: addDaysISO(hoy, -7), hasta: hoy },
    { label: '30d', desde: addDaysISO(hoy, -30), hasta: hoy },
    { label: '3 meses', desde: addDaysISO(hoy, -90), hasta: hoy },
    { label: 'Este año', desde: startOfYear, hasta: hoy },
    { label: 'Todo', desde: '', hasta: '' },
  ];
};

const Graficos = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const { isGlobalScope, effectiveSucursalId } = usePermission();

  const {
    ventas,
    cuentasCobrarPagar,
    rendicionesGastos,
    balancesIniciales,
    cuentasFinancieras,
    movimientosTesoreria,
    refreshFinanzas,
  } = useFinanzas();

  const {
    productos,
    servicios,
    lotes,
    almacenes,
    arbolCategorias,
    refreshData,
  } = useInventario();

  const {
    oportunidades,
    seguimientos,
    segmentosClientes,
    clientesSimulados,
    refreshCRM,
  } = useCRM();

  const initialToday = todayLima();
  const [branchFilter, setBranchFilter] = useState('TODOS');
  const [activeTab, setActiveTab] = useState(0);
  const [desde, setDesde] = useState(`${initialToday.slice(0, 4)}-01-01`);
  const [hasta, setHasta] = useState(initialToday);
  const [activePreset, setActivePreset] = useState(3); // "Este año"
  const [extraClientsTick, setExtraClientsTick] = useState(0);

  const branches = useMemo(() => getBranches(), []);
  const visibleBranches = useMemo(
    () =>
      branches.filter(
        (b) => isGlobalScope || String(b.id) === String(effectiveSucursalId),
      ),
    [branches, isGlobalScope, effectiveSucursalId],
  );

  const branchId = useMemo(
    () => resolveBranchId(isGlobalScope, branchFilter, effectiveSucursalId),
    [isGlobalScope, branchFilter, effectiveSucursalId],
  );

  const granularity = useMemo(() => getTimeGranularity(desde, hasta), [desde, hasta]);

  const applyPreset = (idx) => {
    const presets = buildPresets();
    const chosen = presets[idx];
    if (!chosen) return;
    setDesde(chosen.desde);
    setHasta(chosen.hasta);
    setActivePreset(idx);
  };

  const handleRefreshAll = () => {
    refreshFinanzas();
    refreshData();
    refreshCRM();
    setExtraClientsTick((n) => n + 1);
  };

  const clientesExtra = useMemo(() => {
    void extraClientsTick;
    return readStored('ersoft_clients', []);
  }, [extraClientsTick]);

  const resumenData = useMemo(
    () =>
      activeTab === 0
        ? calcResumenEjecutivo({
            ventas,
            rendicionesGastos,
            cuentasCobrarPagar,
            balancesIniciales,
            branches,
            branchId,
            isGlobalScope,
            desde,
            hasta,
          })
        : null,
    [
      activeTab,
      ventas,
      rendicionesGastos,
      cuentasCobrarPagar,
      balancesIniciales,
      branches,
      branchId,
      isGlobalScope,
      desde,
      hasta,
    ],
  );

  const finanzasData = useMemo(
    () =>
      activeTab === 1
        ? calcFinanzasPL({
            ventas,
            cuentasCobrarPagar,
            rendicionesGastos,
            balancesIniciales,
            branchId,
            desde,
            hasta,
          })
        : null,
    [
      activeTab,
      ventas,
      cuentasCobrarPagar,
      rendicionesGastos,
      balancesIniciales,
      branchId,
      desde,
      hasta,
    ],
  );

  const tesoreriaData = useMemo(
    () =>
      activeTab === 2
        ? calcTesoreriaLiquidez({
            cuentasFinancieras,
            movimientosTesoreria,
            cuentasCobrarPagar,
            branchId,
            desde,
            hasta,
          })
        : null,
    [
      activeTab,
      cuentasFinancieras,
      movimientosTesoreria,
      cuentasCobrarPagar,
      branchId,
      desde,
      hasta,
    ],
  );

  const inventarioData = useMemo(
    () =>
      activeTab === 3
        ? calcInventarioComercial({
            productos,
            servicios,
            lotes,
            almacenes,
            arbolCategorias,
            ventas,
            branchId,
            desde,
            hasta,
          })
        : null,
    [
      activeTab,
      productos,
      servicios,
      lotes,
      almacenes,
      arbolCategorias,
      ventas,
      branchId,
      desde,
      hasta,
    ],
  );

  const crmData = useMemo(
    () =>
      activeTab === 4
        ? calcClientesCRM({
            oportunidades,
            seguimientos,
            segmentosClientes,
            clientesSimulados,
            clientesExtra,
            ventas,
            branchId,
            desde,
            hasta,
          })
        : null,
    [
      activeTab,
      oportunidades,
      seguimientos,
      segmentosClientes,
      clientesSimulados,
      clientesExtra,
      ventas,
      branchId,
      desde,
      hasta,
    ],
  );

  const presets = buildPresets();

  return (
    <div className={`flex flex-col min-h-full -m-6 ${ds.pageBg} ${ds.text}`}>
      {/* Barra Superior con PageHeader + Selector de Sede RBAC + Refresco Integral */}
      <PageHeader
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-2.5">
            <div className="w-52 sm:w-64">
              <Input
                as="select"
                size="sm"
                filled
                aria-label="Sucursal de reportes"
                value={isGlobalScope ? branchFilter : String(effectiveSucursalId ?? '')}
                disabled={!isGlobalScope}
                onChange={(e) => setBranchFilter(e.target.value)}
              >
                {isGlobalScope && (
                  <option value="TODOS">Todas las Sucursales (Global)</option>
                )}
                {visibleBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.nombre || b.nombreComercial}
                  </option>
                ))}
              </Input>
            </div>
            <RefreshButton onRefresh={handleRefreshAll} />
          </div>
        }
      />

      <div className="flex flex-col gap-5 px-6 md:px-8 py-6 flex-1">
        {/* Título de vista y estado de granularidad */}
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold tracking-tight">
              Analítica Gerencial y Reportes
            </h1>
            <p className={`text-xs mt-0.5 ${ds.muted}`}>
              Indicadores conectados en tiempo real a POS, Finanzas, Tesorería, Inventario y CRM
            </p>
          </div>
          <Badge color={granularity === 'day' ? 'teal' : 'blue'} size="md" dot>
            {granularity === 'day' ? 'Serie diaria (≤ 45d)' : 'Serie mensual (> 45d)'}
          </Badge>
        </div>

        {/* Barra de rango de fechas */}
        <Card padding="sm" className="flex flex-wrap items-center gap-2.5 px-4 py-3">
          <span className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider mr-1 ${ds.muted}`}>
            <FaCalendarAlt size={12} />
            Rango:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((p, idx) => (
              <Btn
                key={p.label}
                size="sm"
                variant={idx === activePreset ? 'primary' : 'secondary'}
                onClick={() => applyPreset(idx)}
              >
                {p.label}
              </Btn>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <span className={`text-xs font-semibold ${ds.muted}`}>Desde</span>
            <div className="w-36">
              <Input
                type="date"
                size="sm"
                filled
                aria-label="Fecha desde"
                value={desde}
                onChange={(e) => {
                  setDesde(e.target.value);
                  setActivePreset(-1);
                }}
              />
            </div>
            <span className={`text-xs font-semibold ${ds.muted}`}>Hasta</span>
            <div className="w-36">
              <Input
                type="date"
                size="sm"
                filled
                aria-label="Fecha hasta"
                value={hasta}
                onChange={(e) => {
                  setHasta(e.target.value);
                  setActivePreset(-1);
                }}
              />
            </div>
          </div>
        </Card>

        {/* Navegación de las 5 Pestañas */}
        <div
          role="tablist"
          aria-label="Secciones de analítica gerencial"
          className={`flex gap-1.5 border-b overflow-x-auto ${ds.divider}`}
        >
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const selected = activeTab === idx;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(idx)}
                className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-bold whitespace-nowrap rounded-t-xl border-b-2 transition-colors cursor-pointer ${
                  selected
                    ? ds.isDark
                      ? 'bg-gray-800/90 text-teal-400 border-teal-400'
                      : 'bg-white text-teal-700 border-teal-600 shadow-xs'
                    : `border-transparent ${ds.muted} hover:${ds.text}`
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Contenido Modular por Pestaña */}
        <div role="tabpanel" className="flex-1">
          {activeTab === 0 && resumenData && <ResumenEjecutivoTab data={resumenData} />}
          {activeTab === 1 && finanzasData && <FinanzasPLTab data={finanzasData} />}
          {activeTab === 2 && tesoreriaData && <TesoreriaLiquidezTab data={tesoreriaData} />}
          {activeTab === 3 && inventarioData && <InventarioComercialTab data={inventarioData} />}
          {activeTab === 4 && crmData && <ClientesCRMTab data={crmData} />}
        </div>
      </div>
    </div>
  );
};

export default Graficos;
