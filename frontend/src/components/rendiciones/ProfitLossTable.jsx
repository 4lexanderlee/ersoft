import React, { useState } from 'react';
import { FaChevronDown, FaChevronRight } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Btn from '../ui/Btn';

const formatContable = (amount, isNegativeDisplay = false) => {
  const val = Number(amount || 0);
  const formatted = Math.abs(val).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (val < 0 || (isNegativeDisplay && val > 0)) return `(S/ ${formatted})`;
  return `S/ ${formatted}`;
};

const ALL_DETAIL_KEYS = ['mostrador', 'credito', 'cogs', 'opex_rend', 'opex_srv', 'opex_otros'];

/**
 * Estado de Resultados contable con partidas expandibles y desglose de comprobantes.
 */
export const ProfitLossTable = ({ data }) => {
  const ds = useDS();

  const {
    ingresos = {},
    costoVentas = {},
    utilidadBruta = 0,
    margenBrutoPct = 0,
    gastosOperativos = {},
    utilidadNeta = 0,
    margenNetoPct = 0,
    igvInformativoVentas = 0,
    creditoFiscalIgvGastos = 0,
  } = data;

  const [expandedSections, setExpandedSections] = useState({
    ingresos: true,
    cogs: true,
    opex: true,
  });
  const [expandedDetails, setExpandedDetails] = useState({});

  const allExpanded = ALL_DETAIL_KEYS.every((k) => expandedDetails[k]);

  const toggleAllDetails = () => {
    const nextState = !allExpanded;
    setExpandedSections({ ingresos: true, cogs: true, opex: true });
    setExpandedDetails(Object.fromEntries(ALL_DETAIL_KEYS.map((k) => [k, nextState])));
  };

  const toggleSection = (key) =>
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleDetail = (key) =>
    setExpandedDetails((prev) => ({ ...prev, [key]: !prev[key] }));

  const totalIncome = Number(ingresos.totalIngresosNetos || 0);
  const pct = (val) =>
    totalIncome > 0 ? `${((Number(val || 0) / totalIncome) * 100).toFixed(1)}%` : '0.0%';

  const isGrossPositive = utilidadBruta >= 0;
  const isNetPositive = utilidadNeta >= 0;
  const igvNeto = Number(igvInformativoVentas || 0) - Number(creditoFiscalIgvGastos || 0);

  const hoverRow = ds.isDark ? 'hover:bg-gray-700/40' : 'hover:bg-gray-50';
  const sectionBg = ds.isDark ? 'bg-gray-900/50 hover:bg-gray-900/80' : 'bg-gray-50 hover:bg-gray-100/80';
  const subtotalBg = ds.isDark ? 'bg-gray-900/70' : 'bg-gray-100/70';

  const renderDetailDrawer = (key, items = []) => {
    if (!expandedDetails[key]) return null;
    if (items.length === 0) {
      return (
        <tr className={`border-b ${ds.divider} ${ds.cardFlat}`}>
          <td colSpan={4} className={`pl-12 pr-6 py-3 text-xs ${ds.muted}`}>
            Sin comprobantes registrados en este rubro para el período seleccionado.
          </td>
        </tr>
      );
    }
    return (
      <tr className={`border-b ${ds.divider} ${ds.isDark ? 'bg-gray-900/60' : 'bg-gray-50/80'}`}>
        <td colSpan={4} className="px-6 py-3">
          <div className={`rounded-xl border overflow-hidden max-h-56 overflow-y-auto ${ds.cardBg}`}>
            <table className="w-full text-xs">
              <thead className={`border-b ${ds.divider} ${ds.cardFlat}`}>
                <tr className={ds.muted}>
                  <th className="py-2 px-3 text-left font-semibold">Fecha</th>
                  <th className="py-2 px-3 text-left font-semibold">Documento</th>
                  <th className="py-2 px-3 text-left font-semibold">Sucursal</th>
                  <th className="py-2 px-3 text-left font-semibold">Concepto</th>
                  <th className="py-2 px-3 text-right font-semibold">Importe</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${ds.divider}`}>
                {items.map((item) => (
                  <tr key={item.id} className={hoverRow}>
                    <td className={`py-2 px-3 whitespace-nowrap tabular-nums ${ds.muted}`}>{item.fecha}</td>
                    <td className={`py-2 px-3 whitespace-nowrap font-mono font-semibold ${ds.text}`}>{item.referencia}</td>
                    <td className={`py-2 px-3 whitespace-nowrap ${ds.muted}`}>{item.sucursalNombre}</td>
                    <td className={`py-2 px-3 ${ds.text}`}>{item.concepto}</td>
                    <td className={`py-2 px-3 text-right tabular-nums font-semibold ${ds.text}`}>
                      {formatContable(item.monto)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </td>
      </tr>
    );
  };

  const renderLineRow = ({ detailKey, label, count, amount, negative = false, items }) => (
    <React.Fragment key={detailKey}>
      <tr onClick={() => toggleDetail(detailKey)} className={`cursor-pointer transition-colors ${hoverRow}`}>
        <td className={`py-3 pl-10 pr-6 flex items-center gap-2 ${ds.text}`}>
          {expandedDetails[detailKey]
            ? <FaChevronDown size={10} className="text-yellow-500 shrink-0" />
            : <FaChevronRight size={10} className={`${ds.subtle} shrink-0`} />}
          <span>{label}</span>
        </td>
        <td className={`py-3 px-4 text-center text-xs tabular-nums ${ds.muted}`}>{count}</td>
        <td className={`py-3 px-4 text-right text-xs tabular-nums ${ds.muted}`}>{pct(amount)}</td>
        <td className={`py-3 px-6 text-right tabular-nums font-medium ${ds.text}`}>
          {formatContable(amount, negative)}
        </td>
      </tr>
      {renderDetailDrawer(detailKey, items)}
    </React.Fragment>
  );

  return (
    <Card padding="none" className="overflow-hidden">
      {/* Cabecera limpia de la tabla */}
      <div className={`px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3 ${ds.divider}`}>
        <div>
          <h3 className={`text-base font-bold ${ds.text}`}>Detalle Contable</h3>
          <p className={`text-xs ${ds.muted}`}>Haz clic en cualquier partida para auditar los comprobantes que la componen.</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge color="gray">PEN (S/)</Badge>
          <Btn type="button" variant="secondary" size="sm" onClick={toggleAllDetails}>
            {allExpanded ? 'Contraer detalle' : 'Expandir detalle'}
          </Btn>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse min-w-[680px]">
          <thead>
            <tr className={`border-b text-[11px] font-semibold uppercase tracking-wider ${ds.divider} ${ds.cardFlat} ${ds.muted}`}>
              <th className="py-3 px-6 text-left">Partida</th>
              <th className="py-3 px-4 text-center">Operaciones</th>
              <th className="py-3 px-4 text-right">% Ventas</th>
              <th className="py-3 px-6 text-right">Importe (S/)</th>
            </tr>
          </thead>

          <tbody className={`divide-y ${ds.divider}`}>
            {/* 1. INGRESOS OPERACIONALES */}
            <tr onClick={() => toggleSection('ingresos')} className={`cursor-pointer transition-colors ${sectionBg}`}>
              <td className={`py-3.5 px-6 font-bold flex items-center gap-2 ${ds.text}`}>
                {expandedSections.ingresos ? <FaChevronDown size={11} className={ds.muted} /> : <FaChevronRight size={11} className={ds.muted} />}
                <span>Ingresos Operacionales</span>
              </td>
              <td className={`py-3.5 px-4 text-center text-xs tabular-nums ${ds.muted}`}>
                {(ingresos.detallesMostrador?.length || 0) + (ingresos.detallesCorporativas?.length || 0)}
              </td>
              <td className={`py-3.5 px-4 text-right text-xs font-semibold tabular-nums ${ds.muted}`}>100.0%</td>
              <td className={`py-3.5 px-6 text-right font-bold tabular-nums ${ds.text}`}>
                {formatContable(ingresos.totalIngresosNetos)}
              </td>
            </tr>

            {expandedSections.ingresos && (
              <>
                {renderLineRow({
                  detailKey: 'mostrador',
                  label: 'Ventas al contado (Mostrador / TPV)',
                  count: ingresos.detallesMostrador?.length || 0,
                  amount: ingresos.ventasMostrador,
                  items: ingresos.detallesMostrador,
                })}
                {renderLineRow({
                  detailKey: 'credito',
                  label: 'Ventas al crédito devengadas',
                  count: ingresos.detallesCorporativas?.length || 0,
                  amount: ingresos.ventasCorporativasCredito,
                  items: ingresos.detallesCorporativas,
                })}
                {Number(ingresos.descuentosNotasCredito || 0) > 0 && (
                  <tr className={hoverRow}>
                    <td className={`py-3 pl-10 pr-6 ${ds.muted}`}>Descuentos y rebajas otorgadas</td>
                    <td className={`py-3 px-4 text-center text-xs ${ds.muted}`}>—</td>
                    <td className="py-3 px-4 text-right text-xs tabular-nums text-red-400">
                      -{pct(ingresos.descuentosNotasCredito)}
                    </td>
                    <td className="py-3 px-6 text-right tabular-nums text-red-400 font-medium">
                      {formatContable(ingresos.descuentosNotasCredito, true)}
                    </td>
                  </tr>
                )}
              </>
            )}

            {/* 2. COSTO DE VENTAS */}
            <tr onClick={() => toggleSection('cogs')} className={`cursor-pointer transition-colors ${sectionBg}`}>
              <td className={`py-3.5 px-6 font-bold flex items-center gap-2 ${ds.text}`}>
                {expandedSections.cogs ? <FaChevronDown size={11} className={ds.muted} /> : <FaChevronRight size={11} className={ds.muted} />}
                <span>(−) Costo de Ventas</span>
              </td>
              <td className={`py-3.5 px-4 text-center text-xs tabular-nums ${ds.muted}`}>
                {costoVentas.detallesCostoVentas?.length || 0}
              </td>
              <td className={`py-3.5 px-4 text-right text-xs font-semibold tabular-nums ${ds.muted}`}>
                {pct(costoVentas.totalCostoVentas)}
              </td>
              <td className={`py-3.5 px-6 text-right font-bold tabular-nums ${ds.text}`}>
                {formatContable(costoVentas.totalCostoVentas, true)}
              </td>
            </tr>

            {expandedSections.cogs && renderLineRow({
              detailKey: 'cogs',
              label: 'Costo de mercadería vendida (excluye servicios)',
              count: costoVentas.detallesCostoVentas?.length || 0,
              amount: costoVentas.costoMercaderiaVendida,
              negative: true,
              items: costoVentas.detallesCostoVentas,
            })}

            {/* 3. UTILIDAD BRUTA */}
            <tr className={`border-t-2 ${ds.divider} ${subtotalBg}`}>
              <td className={`py-4 px-6 font-extrabold flex items-center gap-2.5 ${ds.text}`}>
                <span>Utilidad Bruta</span>
                <Badge color={isGrossPositive ? 'teal' : 'red'}>
                  Margen {Number(margenBrutoPct || 0).toFixed(1)}%
                </Badge>
              </td>
              <td className={`py-4 px-4 text-center text-xs ${ds.muted}`}>Ingresos − Costos</td>
              <td className={`py-4 px-4 text-right text-xs font-bold tabular-nums ${isGrossPositive ? 'text-teal-500' : 'text-red-400'}`}>
                {Number(margenBrutoPct || 0).toFixed(1)}%
              </td>
              <td className={`py-4 px-6 text-right font-extrabold text-base tabular-nums ${isGrossPositive ? ds.text : 'text-red-400'}`}>
                {formatContable(utilidadBruta)}
              </td>
            </tr>

            {/* 4. GASTOS OPERATIVOS */}
            <tr onClick={() => toggleSection('opex')} className={`cursor-pointer transition-colors ${sectionBg}`}>
              <td className={`py-3.5 px-6 font-bold flex items-center gap-2 ${ds.text}`}>
                {expandedSections.opex ? <FaChevronDown size={11} className={ds.muted} /> : <FaChevronRight size={11} className={ds.muted} />}
                <span>(−) Gastos Operativos</span>
              </td>
              <td className={`py-3.5 px-4 text-center text-xs tabular-nums ${ds.muted}`}>
                {(gastosOperativos.detallesRendiciones?.length || 0)
                  + (gastosOperativos.detallesServiciosPublicos?.length || 0)
                  + (gastosOperativos.detallesOtrosEgresos?.length || 0)}
              </td>
              <td className={`py-3.5 px-4 text-right text-xs font-semibold tabular-nums ${ds.muted}`}>
                {pct(gastosOperativos.totalGastosOperativos)}
              </td>
              <td className={`py-3.5 px-6 text-right font-bold tabular-nums ${ds.text}`}>
                {formatContable(gastosOperativos.totalGastosOperativos, true)}
              </td>
            </tr>

            {expandedSections.opex && (
              <>
                {renderLineRow({
                  detailKey: 'opex_rend',
                  label: 'Rendiciones de gasto aprobadas',
                  count: gastosOperativos.detallesRendiciones?.length || 0,
                  amount: gastosOperativos.rendicionesAprobadas,
                  negative: true,
                  items: gastosOperativos.detallesRendiciones,
                })}
                {renderLineRow({
                  detailKey: 'opex_srv',
                  label: 'Servicios públicos, alquileres y mantenimiento',
                  count: gastosOperativos.detallesServiciosPublicos?.length || 0,
                  amount: gastosOperativos.serviciosPublicosMantenimiento,
                  negative: true,
                  items: gastosOperativos.detallesServiciosPublicos,
                })}
                {renderLineRow({
                  detailKey: 'opex_otros',
                  label: 'Otros gastos operativos (fletes, logística e insumos)',
                  count: gastosOperativos.detallesOtrosEgresos?.length || 0,
                  amount: gastosOperativos.otrosEgresosOperativos,
                  negative: true,
                  items: gastosOperativos.detallesOtrosEgresos,
                })}
              </>
            )}

            {/* 5. UTILIDAD NETA */}
            <tr className={`border-t-2 ${ds.divider} ${subtotalBg}`}>
              <td className={`py-4 px-6 font-black text-base flex items-center gap-2.5 flex-wrap ${ds.text}`}>
                <span>Utilidad Neta del Período</span>
                <Badge color={isNetPositive ? 'green' : 'red'} dot>
                  {isNetPositive ? 'Rentable' : 'Pérdida'} · {Number(margenNetoPct || 0).toFixed(1)}%
                </Badge>
              </td>
              <td className={`py-4 px-4 text-center text-xs ${ds.muted}`}>Utilidad Bruta − Gastos</td>
              <td className={`py-4 px-4 text-right text-sm font-bold tabular-nums ${isNetPositive ? 'text-emerald-500' : 'text-red-400'}`}>
                {Number(margenNetoPct || 0).toFixed(1)}%
              </td>
              <td className={`py-4 px-6 text-right font-black text-lg tabular-nums ${isNetPositive ? 'text-emerald-500' : 'text-red-400'}`}>
                {formatContable(utilidadNeta)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Pie tributario y nota contable */}
      <div className={`px-6 py-4 border-t flex flex-wrap items-center justify-between gap-4 text-xs ${ds.divider} ${ds.cardFlat}`}>
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <span className={ds.muted}>IGV Débito (Ventas): </span>
            <strong className={`${ds.text} tabular-nums`}>{formatContable(igvInformativoVentas)}</strong>
          </div>
          <div>
            <span className={ds.muted}>Crédito Fiscal (Gastos): </span>
            <strong className="text-emerald-500 tabular-nums">{formatContable(creditoFiscalIgvGastos)}</strong>
          </div>
          <div>
            <span className={ds.muted}>{igvNeto < 0 ? 'Saldo a favor IGV: ' : 'IGV Neto estimado: '}</span>
            <strong className={`${igvNeto <= 0 ? 'text-emerald-500' : 'text-amber-500'} tabular-nums`}>
              {formatContable(Math.abs(igvNeto))}
            </strong>
          </div>
        </div>
        <span className={ds.subtle}>
          Excluye Balance Inicial (RN-01) y transferencias internas.
        </span>
      </div>
    </Card>
  );
};

export default ProfitLossTable;
