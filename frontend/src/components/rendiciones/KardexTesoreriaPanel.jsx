import React, { useMemo, useState } from 'react';
import { FaBook } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import { useFinanzas } from '../../context/FinanzasContext';
import { usePermission } from '../../hooks/usePermission';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Input from '../ui/Input';
import EmptyState from '../ui/EmptyState';
import PaginationBar from '../ui/PaginationBar';
import { TIPOS_MOVIMIENTO, ESTADOS_CONCILIACION } from '../../utils/treasuryLedger';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import {
  selectCls, formatMoneda, alcanceLabel, formatFechaHora,
  TIPO_MOVIMIENTO_LABEL, TIPO_MOVIMIENTO_COLOR, CONCILIACION_COLOR,
} from './rendicionesUtils';

const PAGE_SIZE = 25;

/** Kardex de Tesorería: libro inmutable de movimientos por cuenta, paginado a 25 registros. */
const KardexTesoreriaPanel = () => {
  const ds = useDS();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { movimientosTesoreria, cuentasFinancieras, toggleConciliacionMovimiento } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();

  const [cuentaFiltro, setCuentaFiltro] = useState('TODAS');
  const [sucursalFiltro, setSucursalFiltro] = useState(isGlobalScope ? 'TODAS' : String(effectiveSucursalId ?? ''));
  const [tipoFiltro, setTipoFiltro] = useState('TODOS');
  const [conciliacionFiltro, setConciliacionFiltro] = useState('TODOS');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [error, setError] = useState('');
  const [conciliatingId, setConciliatingId] = useState(null);

  const canConciliar = can('tesoreria', 'CONCILIAR_MOVIMIENTOS');
  const cuentasPorId = useMemo(() => Object.fromEntries(cuentasFinancieras.map((c) => [c.id, c])), [cuentasFinancieras]);

  const cuentasVisibles = useMemo(() => cuentasFinancieras
    .filter((c) => isGlobalScope || (!c.es_corporativa && String(c.sucursal_id) === String(effectiveSucursalId))),
  [cuentasFinancieras, isGlobalScope, effectiveSucursalId]);

  const filas = useMemo(() => movimientosTesoreria
    .filter((m) => isGlobalScope || String(cuentasPorId[m.cuenta_id]?.sucursal_id) === String(effectiveSucursalId))
    .filter((m) => cuentaFiltro === 'TODAS' || m.cuenta_id === cuentaFiltro)
    .filter((m) => sucursalFiltro === 'TODAS' || String(m.sucursal_id) === sucursalFiltro)
    .filter((m) => tipoFiltro === 'TODOS' || m.tipo === tipoFiltro)
    .filter((m) => conciliacionFiltro === 'TODOS' || m.estado_conciliacion === conciliacionFiltro)
    .filter((m) => !desde || m.fecha.slice(0, 10) >= desde)
    .filter((m) => !hasta || m.fecha.slice(0, 10) <= hasta)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.id).localeCompare(String(a.id))),
  [movimientosTesoreria, cuentasPorId, isGlobalScope, effectiveSucursalId, cuentaFiltro, sucursalFiltro, tipoFiltro, conciliacionFiltro, desde, hasta]);

  const totalPages = Math.max(1, Math.ceil(filas.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedFilas = filas.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const onFilter = (setter) => (e) => { setter(e.target.value); setCurrentPage(1); };

  const conciliar = async (m) => {
    if (conciliatingId) return;
    setConciliatingId(m.id);
    setError('');
    try {
      await toggleConciliacionMovimiento(m.id);
    } catch (err) {
      setError(err?.message || 'No se pudo actualizar la conciliación.');
    } finally {
      setConciliatingId(null);
    }
  };

  const th = `px-3 py-3 text-xs font-semibold uppercase tracking-wider text-left ${ds.muted}`;
  const td = `px-3 py-3 text-sm ${ds.text}`;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className={`font-bold text-base ${ds.text}`}>Kardex de Tesorería</h2>
        <p className={`text-xs ${ds.muted}`}>Libro inmutable de movimientos de liquidez. Solo el estado de conciliación es editable.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="flex flex-col gap-1">
          <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Cuenta</span>
          <select value={cuentaFiltro} onChange={onFilter(setCuentaFiltro)} className={`${selectCls(ds)} !py-1.5`}>
            <option value="TODAS">Todas</option>
            {cuentasVisibles.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal</span>
          <select value={sucursalFiltro} disabled={!isGlobalScope} onChange={onFilter(setSucursalFiltro)} className={`${selectCls(ds)} !py-1.5`}>
            <option value="TODAS">Todas</option>
            {sucursales.map((s) => <option key={s.id} value={String(s.id)}>{s.nombre}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Tipo</span>
          <select value={tipoFiltro} onChange={onFilter(setTipoFiltro)} className={`${selectCls(ds)} !py-1.5`}>
            <option value="TODOS">Todos</option>
            {TIPOS_MOVIMIENTO.map((t) => <option key={t} value={t}>{TIPO_MOVIMIENTO_LABEL[t]}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Conciliación</span>
          <select value={conciliacionFiltro} onChange={onFilter(setConciliacionFiltro)} className={`${selectCls(ds)} !py-1.5`}>
            <option value="TODOS">Todos</option>
            {ESTADOS_CONCILIACION.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
        </div>
        <Input label="Desde" type="date" size="sm" value={desde} onChange={onFilter(setDesde)} />
        <Input label="Hasta" type="date" size="sm" value={hasta} onChange={onFilter(setHasta)} />
      </div>

      {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2">{error}</p>}

      <Card padding="none" className="overflow-x-auto">
        {filas.length === 0 ? (
          <EmptyState icon={<FaBook />} title="Sin movimientos" message="No hay movimientos con los filtros seleccionados." />
        ) : (
          <table className="w-full min-w-[1200px]">
            <thead className={`border-b ${ds.divider}`}>
              <tr>
                <th className={th}>Fecha / hora</th>
                <th className={th}>Sucursal</th>
                <th className={th}>Cuenta</th>
                <th className={th}>Tipo</th>
                <th className={`${th} text-right`}>Monto</th>
                <th className={`${th} text-right`}>Saldo anterior</th>
                <th className={`${th} text-right`}>Saldo posterior</th>
                <th className={th}>Referencia</th>
                <th className={th}>Concepto</th>
                <th className={th}>Usuario</th>
                <th className={th}>Conciliación</th>
              </tr>
            </thead>
            <tbody>
              {pagedFilas.map((m) => {
                const cuenta = cuentasPorId[m.cuenta_id];
                const moneda = cuenta?.moneda || 'PEN';
                const entrada = m.saldo_posterior >= m.saldo_anterior;
                return (
                  <tr key={m.id} className={`border-b last:border-0 ${ds.divider}`}>
                    <td className={`${td} whitespace-nowrap`}>{formatFechaHora(m.fecha)}</td>
                    <td className={td}>{alcanceLabel(sucursales, m.sucursal_id, !m.sucursal_id)}</td>
                    <td className={td}>{cuenta?.nombre || m.cuenta_id}</td>
                    <td className={td}><Badge color={TIPO_MOVIMIENTO_COLOR[m.tipo]}>{TIPO_MOVIMIENTO_LABEL[m.tipo]}</Badge></td>
                    <td className={`${td} text-right font-bold ${entrada ? 'text-green-500' : 'text-red-400'}`}>
                      {entrada ? '+' : '−'}{formatMoneda(m.monto, moneda)}
                    </td>
                    <td className={`${td} text-right ${ds.muted}`}>{formatMoneda(m.saldo_anterior, moneda)}</td>
                    <td className={`${td} text-right font-semibold`}>{formatMoneda(m.saldo_posterior, moneda)}</td>
                    <td className={`${td} font-mono text-xs`}>{m.referencia_documento || '—'}</td>
                    <td className={td}>{m.concepto}</td>
                    <td className={td}>{m.usuario_nombre}</td>
                    <td className={td}>
                      {canConciliar ? (
                        <button type="button" disabled={conciliatingId === m.id} onClick={() => conciliar(m)} title="Alternar estado de conciliación" className="cursor-pointer disabled:opacity-50">
                          <Badge color={CONCILIACION_COLOR[m.estado_conciliacion]} dot>{m.estado_conciliacion.replace('_', ' ')}</Badge>
                        </button>
                      ) : (
                        <Badge color={CONCILIACION_COLOR[m.estado_conciliacion]} dot>{m.estado_conciliacion.replace('_', ' ')}</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <PaginationBar
          currentPage={safePage}
          totalItems={filas.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="movimientos"
        />
      </Card>
    </div>
  );
};

export default KardexTesoreriaPanel;
