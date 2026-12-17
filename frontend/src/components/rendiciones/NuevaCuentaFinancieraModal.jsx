import React, { useState } from 'react';
import { useDS } from '../../hooks/useDS';
import { useFinanzas } from '../../context/FinanzasContext';
import { usePermission } from '../../hooks/usePermission';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Input from '../ui/Input';
import { TIPOS_CUENTA } from '../../utils/treasuryLedger';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import { selectCls, TIPO_CUENTA_LABEL, formatMoneda } from './rendicionesUtils';

/**
 * Crea una cuenta financiera o, si recibe `cuenta`, edita sus datos y la activa/desactiva.
 * El saldo nunca se edita: el saldo inicial solo se define al crear (genera un movimiento APERTURA).
 */
const NuevaCuentaFinancieraModal = ({ cuenta = null, onClose, onSuccess }) => {
  const ds = useDS();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { crearCuentaFinanciera, actualizarCuentaFinanciera } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();
  const canCorporativa = can('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS');
  const editando = Boolean(cuenta);

  const [form, setForm] = useState(() => ({
    nombre: cuenta?.nombre || '',
    tipo_cuenta: cuenta?.tipo_cuenta || 'EFECTIVO',
    entidad: cuenta?.entidad || '',
    numero_referencia: cuenta?.numero_referencia || '',
    moneda: cuenta?.moneda || 'PEN',
    es_corporativa: cuenta?.es_corporativa || false,
    sucursal_id: cuenta?.sucursal_id ?? (isGlobalScope ? '' : String(effectiveSucursalId ?? '')),
    saldo_inicial: '',
    permite_sobregiro: cuenta?.permite_sobregiro || false,
    activa: cuenta?.activa ?? true,
  }));
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const set = (key, value) => { setForm((prev) => ({ ...prev, [key]: value })); setError(''); };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      if (editando) {
        const actualizada = await actualizarCuentaFinanciera(cuenta.id, {
          nombre: form.nombre, tipo_cuenta: form.tipo_cuenta, entidad: form.entidad, numero_referencia: form.numero_referencia,
          permite_sobregiro: form.permite_sobregiro, activa: form.activa,
        });
        onSuccess?.(`Cuenta "${actualizada?.nombre || form.nombre}" actualizada.`);
      } else {
        const creada = await crearCuentaFinanciera({
          ...form,
          saldo_inicial: form.saldo_inicial === '' ? 0 : Number(form.saldo_inicial),
        });
        onSuccess?.(`Cuenta "${creada?.nombre || form.nombre}" creada${(creada?.saldo_inicial || 0) > 0 ? ` con apertura de ${formatMoneda(creada.saldo_inicial, creada.moneda)}` : ''}.`);
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'No se pudo guardar la cuenta financiera.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <form onSubmit={handleSubmit} noValidate className="w-full max-w-lg">
        <Card variant="raised" className="flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
          <div>
            <h3 className={`font-bold text-lg ${ds.text}`}>{editando ? 'Editar cuenta financiera' : 'Nueva cuenta financiera'}</h3>
            <p className={`text-sm ${ds.muted}`}>
              {editando
                ? 'El saldo solo cambia con movimientos; aquí puedes ajustar datos o desactivarla (sin saldo).'
                : 'El saldo inicial genera un movimiento de APERTURA y no se suma al Estado de Resultados.'}
            </p>
          </div>

          {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2">{error}</p>}

          <Input label="Nombre de la cuenta" value={form.nombre} onChange={(e) => set('nombre', e.target.value)} placeholder="Ej. Caja Fuerte Sede Norte" autoFocus />

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Tipo de cuenta</label>
              <select value={form.tipo_cuenta} disabled={editando} onChange={(e) => set('tipo_cuenta', e.target.value)} className={selectCls(ds)}>
                {TIPOS_CUENTA.map((t) => <option key={t} value={t}>{TIPO_CUENTA_LABEL[t]}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Moneda</label>
              <select value={form.moneda} disabled={editando} onChange={(e) => set('moneda', e.target.value)} className={selectCls(ds)}>
                <option value="PEN">PEN (S/)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input label="Entidad" value={form.entidad} onChange={(e) => set('entidad', e.target.value)} placeholder="BCP, Yape, Niubiz…" />
            <Input label="Últimos dígitos / CCI (opcional)" value={form.numero_referencia} onChange={(e) => set('numero_referencia', e.target.value)} placeholder="****1234" />
          </div>

          {!editando && (
            <>
              {isGlobalScope && canCorporativa && (
                <label className={`flex items-center gap-2 text-sm cursor-pointer ${ds.text}`}>
                  <input type="checkbox" checked={form.es_corporativa} onChange={(e) => set('es_corporativa', e.target.checked)} />
                  Cuenta corporativa (todas las sucursales)
                </label>
              )}
              {!form.es_corporativa && (
                <div className="flex flex-col gap-1">
                  <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal</label>
                  <select value={form.sucursal_id} disabled={!isGlobalScope} onChange={(e) => set('sucursal_id', e.target.value)} className={selectCls(ds)}>
                    <option value="">Selecciona sucursal…</option>
                    {sucursales.map((s) => <option key={s.id} value={String(s.id)}>{s.nombre}</option>)}
                  </select>
                </div>
              )}
              <Input label={`Saldo inicial (${form.moneda})`} type="number" min="0" step="0.01" value={form.saldo_inicial} onChange={(e) => set('saldo_inicial', e.target.value)} placeholder="0.00" />
            </>
          )}

          <div className="flex flex-col gap-2">
            <label className={`flex items-center gap-2 text-sm cursor-pointer ${ds.text}`}>
              <input type="checkbox" checked={form.permite_sobregiro} onChange={(e) => set('permite_sobregiro', e.target.checked)} />
              Permitir sobregiro (saldo negativo)
            </label>
            <label className={`flex items-center gap-2 text-sm cursor-pointer ${ds.text}`}>
              <input type="checkbox" checked={form.activa} onChange={(e) => set('activa', e.target.checked)} />
              Cuenta activa
            </label>
          </div>

          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth disabled={submitting} onClick={onClose}>Cancelar</Btn>
            <Btn type="submit" fullWidth disabled={submitting}>{submitting ? 'Guardando…' : (editando ? 'Guardar cambios' : 'Crear cuenta')}</Btn>
          </div>
        </Card>
      </form>
    </div>
  );
};

export default NuevaCuentaFinancieraModal;
