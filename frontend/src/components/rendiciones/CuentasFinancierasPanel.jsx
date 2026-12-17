import React, { useMemo, useState } from 'react';
import { FaPlus, FaExchangeAlt, FaUniversity, FaPen, FaTrash } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import { useFinanzas } from '../../context/FinanzasContext';
import { usePermission } from '../../hooks/usePermission';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import { TIPOS_CUENTA } from '../../utils/treasuryLedger';
import NuevaCuentaFinancieraModal from './NuevaCuentaFinancieraModal';
import TransferenciaInternaModal from './TransferenciaInternaModal';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import {
  selectCls, formatMoneda, alcanceLabel, TIPO_CUENTA_LABEL, TIPO_CUENTA_COLOR,
} from './rendicionesUtils';

/** Grilla de cuentas financieras con saldo real, filtros y acciones de creación/transferencia. */
const CuentasFinancierasPanel = () => {
  const ds = useDS();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { cuentasFinancieras, eliminarCuentaFinanciera } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();

  const [sucursalFiltro, setSucursalFiltro] = useState(isGlobalScope ? 'TODAS' : String(effectiveSucursalId ?? ''));
  const [tipoFiltro, setTipoFiltro] = useState('TODOS');
  const [modalCuenta, setModalCuenta] = useState(null); // null | { cuenta?: object }
  const [cuentaAEliminar, setCuentaAEliminar] = useState(null);
  const [errorEliminar, setErrorEliminar] = useState('');
  const [eliminando, setEliminando] = useState(false);
  const [showTransferencia, setShowTransferencia] = useState(false);
  const [aviso, setAviso] = useState('');

  const canCrear = can('tesoreria', 'GESTIONAR_CUENTAS_SEDE') || can('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS');
  const canTransferir = can('tesoreria', 'TRANSFERIR_FONDOS');

  const filas = useMemo(() => cuentasFinancieras
    .filter((c) => isGlobalScope || (!c.es_corporativa && String(c.sucursal_id) === String(effectiveSucursalId)))
    .filter((c) => sucursalFiltro === 'TODAS'
      || (sucursalFiltro === 'CORPORATIVA' ? c.es_corporativa : String(c.sucursal_id) === sucursalFiltro))
    .filter((c) => tipoFiltro === 'TODOS' || c.tipo_cuenta === tipoFiltro),
  [cuentasFinancieras, isGlobalScope, effectiveSucursalId, sucursalFiltro, tipoFiltro]);

  const handleConfirmDelete = async () => {
    if (!cuentaAEliminar || eliminando) return;
    setEliminando(true);
    setErrorEliminar('');
    try {
      await eliminarCuentaFinanciera(cuentaAEliminar.id);
      setAviso(`Cuenta «${cuentaAEliminar.nombre}» eliminada correctamente.`);
      setCuentaAEliminar(null);
    } catch (err) {
      setErrorEliminar(err?.message || 'No se pudo eliminar la cuenta financiera.');
    } finally {
      setEliminando(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 min-w-[190px]">
            <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal</span>
            <select value={sucursalFiltro} disabled={!isGlobalScope} onChange={(e) => setSucursalFiltro(e.target.value)} className={`${selectCls(ds)} !py-1.5`}>
              <option value="TODAS">Todas las sucursales</option>
              {isGlobalScope && <option value="CORPORATIVA">Corporativa</option>}
              {sucursales.map((s) => <option key={s.id} value={String(s.id)}>{s.nombre}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1 min-w-[190px]">
            <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Tipo de cuenta</span>
            <select value={tipoFiltro} onChange={(e) => setTipoFiltro(e.target.value)} className={`${selectCls(ds)} !py-1.5`}>
              <option value="TODOS">Todos los tipos</option>
              {TIPOS_CUENTA.map((t) => <option key={t} value={t}>{TIPO_CUENTA_LABEL[t]}</option>)}
            </select>
          </div>
        </div>
        <div className="flex gap-2">
          {canTransferir && (
            <Btn variant="secondary" leftIcon={<FaExchangeAlt size={11} />} onClick={() => { setAviso(''); setShowTransferencia(true); }}>
              Transferencia Interna
            </Btn>
          )}
          {canCrear && (
            <Btn leftIcon={<FaPlus size={11} />} onClick={() => { setAviso(''); setModalCuenta({}); }}>
              Nueva Cuenta
            </Btn>
          )}
        </div>
      </div>

      {aviso && <p className="text-sm text-green-500 bg-green-500/10 border border-green-500/25 rounded-xl px-4 py-2">{aviso}</p>}

      {filas.length === 0 ? (
        <Card><EmptyState icon={<FaUniversity />} title="Sin cuentas financieras" message="No hay cuentas con los filtros seleccionados." /></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filas.map((c) => (
            <Card key={c.id} className={`flex flex-col gap-3 ${c.activa ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className={`font-bold truncate ${ds.text}`}>{c.nombre}</p>
                  <p className={`text-xs ${ds.muted}`}>
                    {alcanceLabel(sucursales, c.sucursal_id, c.es_corporativa)} · {c.entidad || '—'}{c.numero_referencia ? ` · ${c.numero_referencia}` : ''}
                  </p>
                </div>
                <Badge color={TIPO_CUENTA_COLOR[c.tipo_cuenta]}>{TIPO_CUENTA_LABEL[c.tipo_cuenta]}</Badge>
              </div>
              <div>
                <p className={`text-[11px] uppercase font-semibold ${ds.muted}`}>Saldo actual</p>
                <p className={`text-2xl font-extrabold ${c.saldo_actual < 0 ? 'text-red-400' : ds.text}`}>{formatMoneda(c.saldo_actual, c.moneda)}</p>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge color="gray">{c.moneda}</Badge>
                  <Badge color={c.activa ? 'green' : 'red'} dot>{c.activa ? 'Activa' : 'Inactiva'}</Badge>
                </div>
                {canCrear && (() => {
                  const tieneSaldo = Math.abs(Number(c.saldo_actual) || 0) > 0.001;
                  return (
                    <div className="flex items-center gap-1">
                      <Btn size="sm" variant="ghost" leftIcon={<FaPen size={10} />} onClick={() => { setAviso(''); setModalCuenta({ cuenta: c }); }}>
                        Editar
                      </Btn>
                      <button
                        type="button"
                        disabled={tieneSaldo}
                        onClick={() => { setAviso(''); setErrorEliminar(''); setCuentaAEliminar(c); }}
                        aria-label={`Eliminar cuenta ${c.nombre}`}
                        title={
                          tieneSaldo
                            ? 'Solo se puede eliminar una cuenta con saldo exactamente en 0.00'
                            : `Eliminar cuenta ${c.nombre}`
                        }
                        className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                          tieneSaldo
                            ? 'text-red-500/40 cursor-not-allowed'
                            : 'text-red-500 hover:bg-red-500/15 hover:text-red-400 cursor-pointer'
                        }`}
                      >
                        <FaTrash size={12} />
                      </button>
                    </div>
                  );
                })()}
              </div>
            </Card>
          ))}
        </div>
      )}

      {modalCuenta && (
        <NuevaCuentaFinancieraModal cuenta={modalCuenta.cuenta} onClose={() => setModalCuenta(null)} onSuccess={setAviso} />
      )}
      {showTransferencia && (
        <TransferenciaInternaModal onClose={() => setShowTransferencia(false)} onSuccess={setAviso} />
      )}

      {cuentaAEliminar && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className={`w-full max-w-sm flex flex-col gap-4 ${ds.text}`}>
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                <FaTrash size={14} />
              </div>
              <div>
                <h3 className="font-bold text-base">Eliminar Cuenta</h3>
                <p className={`text-xs ${ds.muted}`}>Esta acción no se puede deshacer.</p>
              </div>
            </div>

            <p className={`text-sm ${ds.muted}`}>
              ¿Deseas eliminar la cuenta <strong className={ds.text}>{cuentaAEliminar.nombre}</strong> (saldo actual{' '}
              <strong className={ds.text}>{formatMoneda(cuentaAEliminar.saldo_actual, cuentaAEliminar.moneda)}</strong>)?
            </p>

            {errorEliminar && (
              <p role="alert" className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
                {errorEliminar}
              </p>
            )}

            <div className="flex gap-3">
              <Btn type="button" variant="secondary" fullWidth disabled={eliminando} onClick={() => { setCuentaAEliminar(null); setErrorEliminar(''); }}>
                Cancelar
              </Btn>
              <Btn type="button" variant="danger" fullWidth disabled={eliminando} onClick={handleConfirmDelete}>
                {eliminando ? 'Eliminando…' : 'Eliminar'}
              </Btn>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default CuentasFinancierasPanel;
