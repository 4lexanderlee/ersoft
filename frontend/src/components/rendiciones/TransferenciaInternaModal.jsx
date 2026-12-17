import React, { useMemo, useState } from 'react';
import { useDS } from '../../hooks/useDS';
import { useFinanzas } from '../../context/FinanzasContext';
import { usePermission } from '../../hooks/usePermission';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Input from '../ui/Input';
import { round2 } from '../../utils/treasuryLedger';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import { selectCls, formatMoneda, cuentaOptionLabel, alcanceLabel } from './rendicionesUtils';

const SaldoPreview = ({ titulo, cuenta, delta, sucursales }) => {
  const ds = useDS();
  if (!cuenta) return (
    <div className={`rounded-xl border p-3 text-xs ${ds.cardFlat} ${ds.muted}`}>{titulo}: selecciona una cuenta</div>
  );
  const resultante = round2(cuenta.saldo_actual + delta);
  return (
    <div className={`rounded-xl border p-3 flex flex-col gap-0.5 ${ds.cardFlat}`}>
      <p className={`text-[11px] uppercase font-semibold ${ds.muted}`}>{titulo}</p>
      <p className={`text-sm font-bold ${ds.text}`}>{cuenta.nombre}</p>
      <p className={`text-xs ${ds.muted}`}>{alcanceLabel(sucursales, cuenta.sucursal_id, cuenta.es_corporativa)}</p>
      <div className="flex justify-between text-xs mt-1">
        <span className={ds.muted}>Actual: <strong className={ds.text}>{formatMoneda(cuenta.saldo_actual, cuenta.moneda)}</strong></span>
        <span className={ds.muted}>Resultante: <strong className={resultante < 0 ? 'text-red-400' : 'text-green-500'}>{formatMoneda(resultante, cuenta.moneda)}</strong></span>
      </div>
    </div>
  );
};

/** Transferencia interna entre cuentas (misma sede, entre sucursales o corporativa). */
const TransferenciaInternaModal = ({ onClose, onSuccess }) => {
  const ds = useDS();
  const { isGlobalScope, effectiveSucursalId } = usePermission();
  const { cuentasFinancieras, registrarTransferenciaInterna } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();

  const cuentasOperables = useMemo(() => cuentasFinancieras.filter((c) => c.activa
    && (isGlobalScope || (!c.es_corporativa && String(c.sucursal_id) === String(effectiveSucursalId)))),
  [cuentasFinancieras, isGlobalScope, effectiveSucursalId]);

  const [origenId, setOrigenId] = useState('');
  const [destinoId, setDestinoId] = useState('');
  const [monto, setMonto] = useState('');
  const [concepto, setConcepto] = useState('');
  const [referencia, setReferencia] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const origen = cuentasOperables.find((c) => c.id === origenId);
  const destino = cuentasOperables.find((c) => c.id === destinoId);
  const importe = Number(monto) > 0 ? round2(monto) : 0;
  const destinos = cuentasOperables.filter((c) => c.id !== origenId && (!origen || c.moneda === origen.moneda));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await registrarTransferenciaInterna({
        cuenta_origen_id: origenId, cuenta_destino_id: destinoId,
        monto: importe, concepto: concepto.trim(), referencia: referencia.trim(),
      });
      onSuccess?.(`Transferencia ${res?.transferencia_ref_id || ''} registrada: ${formatMoneda(importe, origen.moneda)} de ${origen.nombre} a ${destino.nombre}.`);
      onClose();
    } catch (err) {
      setError(err?.message || 'No se pudo completar la transferencia interna.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <form onSubmit={handleSubmit} noValidate className="w-full max-w-xl">
        <Card variant="raised" className="flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
          <div>
            <h3 className={`font-bold text-lg ${ds.text}`}>Transferencia interna</h3>
            <p className={`text-sm ${ds.muted}`}>Mueve fondos entre cuentas sin afectar ingresos ni gastos (no impacta el P&L).</p>
          </div>

          {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2">{error}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Cuenta origen</label>
              <select value={origenId} onChange={(e) => { setOrigenId(e.target.value); setDestinoId(''); setError(''); }} className={selectCls(ds)}>
                <option value="">Selecciona…</option>
                {cuentasOperables.map((c) => <option key={c.id} value={c.id}>{cuentaOptionLabel(c)}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Cuenta destino</label>
              <select value={destinoId} onChange={(e) => { setDestinoId(e.target.value); setError(''); }} disabled={!origenId} className={selectCls(ds)}>
                <option value="">Selecciona…</option>
                {destinos.map((c) => <option key={c.id} value={c.id}>{cuentaOptionLabel(c)}</option>)}
              </select>
            </div>
          </div>

          <Input label={`Monto (${origen?.moneda || 'PEN'})`} type="number" min="0" step="0.01" value={monto}
            onChange={(e) => { setMonto(e.target.value); setError(''); }} placeholder="0.00" />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SaldoPreview titulo="Origen (sale)" cuenta={origen} delta={-importe} sucursales={sucursales} />
            <SaldoPreview titulo="Destino (entra)" cuenta={destino} delta={importe} sucursales={sucursales} />
          </div>

          <Input label="Concepto (opcional)" value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="Ej. Depósito de efectivo al banco" />
          <Input label="Referencia (opcional)" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="N° de operación / voucher" />

          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth disabled={submitting} onClick={onClose}>Cancelar</Btn>
            <Btn type="submit" fullWidth disabled={submitting || !origen || !destino || importe <= 0}>
              {submitting ? 'Procesando…' : 'Confirmar transferencia'}
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
};

export default TransferenciaInternaModal;
