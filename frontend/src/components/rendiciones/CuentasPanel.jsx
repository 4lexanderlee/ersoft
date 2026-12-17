import React, { useMemo, useState } from 'react';
import { FaMoneyBillWave, FaPlus } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useFinanzas } from '../../context/FinanzasContext';
import { usePermission } from '../../hooks/usePermission';
import { resolveAccountForPaymentMethod } from '../../utils/treasuryLedger';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Badge from '../ui/Badge';
import Input from '../ui/Input';
import EmptyState from '../ui/EmptyState';
import PaginationBar from '../ui/PaginationBar';
import NuevaCxPModal from './NuevaCxPModal';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import {
  formatPEN, estadoEfectivo, ESTADO_CUENTA_COLOR,
  sucursalNombre, selectCls, cuentaOptionLabel, sugerirCuentaPorMetodo,
} from './rendicionesUtils';

const ESTADOS = ['TODOS', 'PENDIENTE', 'PARCIAL', 'PAGADO', 'VENCIDO'];

const resolverCuentaSugeridaTesoreria = (metodoObj, sucursalId, cuentasFinancieras) => {
  if (!metodoObj) return { id: '', esSugerida: false };
  if (metodoObj.es_efectivo) {
    return { id: 'CAJA_ACTIVA', esSugerida: true };
  }
  const enrutada = resolveAccountForPaymentMethod(metodoObj, sucursalId, cuentasFinancieras);
  if (enrutada && cuentasFinancieras.some((c) => String(c.id) === String(enrutada.id))) {
    return { id: String(enrutada.id), esSugerida: true };
  }
  const fallbackId = sugerirCuentaPorMetodo(metodoObj.nombre, cuentasFinancieras);
  return { id: fallbackId ? String(fallbackId) : '', esSugerida: Boolean(fallbackId) };
};

/* ─── Modal: Registrar Abono / Pago de Cuota ─────────────────────── */
const AbonoModal = ({ cuenta, esCobro, cuentasFinancieras, metodosTesoreria, canCambiarCuenta, onClose, onConfirm }) => {
  const ds = useDS();
  const metodoInicial = metodosTesoreria[0] || null;
  const sugerenciaInicial = resolverCuentaSugeridaTesoreria(
    metodoInicial,
    cuenta.sucursal_id,
    cuentasFinancieras,
  );

  const [monto, setMonto] = useState('');
  const [metodoId, setMetodoId] = useState(metodoInicial?.id || '');
  const [referencia, setReferencia] = useState('');
  const [cuentaFinancieraId, setCuentaFinancieraId] = useState(sugerenciaInicial.id);
  const [suggestedAccountId, setSuggestedAccountId] = useState(
    sugerenciaInicial.esSugerida ? sugerenciaInicial.id : '',
  );
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedMetodoObj = metodosTesoreria.find((m) => String(m.id) === String(metodoId)) || null;

  const cambiarMetodo = (nuevoId) => {
    setMetodoId(nuevoId);
    const encontrado = metodosTesoreria.find((m) => String(m.id) === String(nuevoId)) || null;
    const sugerida = resolverCuentaSugeridaTesoreria(
      encontrado,
      cuenta.sucursal_id,
      cuentasFinancieras,
    );
    setCuentaFinancieraId(sugerida.id);
    setSuggestedAccountId(sugerida.esSugerida ? sugerida.id : '');
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!cuentaFinancieraId) { setError('Selecciona la cuenta financiera.'); return; }
    const valor = parseFloat(monto);
    if (!valor || valor <= 0) { setError('Ingresa un monto mayor a 0.'); return; }
    if (valor > cuenta.saldo_pendiente + 0.001) {
      setError(`El monto excede el saldo pendiente (${formatPEN(cuenta.saldo_pendiente)}).`);
      return;
    }
    if (selectedMetodoObj?.requiere_referencia && !referencia.trim()) {
      setError(`El método ${selectedMetodoObj.nombre} exige ingresar N° de operación / referencia.`);
      return;
    }
    const metodoNombre = selectedMetodoObj?.es_efectivo
      ? 'Efectivo'
      : (selectedMetodoObj?.nombre || 'Efectivo');
    const esCajaActiva = cuentaFinancieraId === 'CAJA_ACTIVA';
    setSubmitting(true);
    setError('');
    try {
      await onConfirm({
        monto: valor,
        metodoPago: metodoNombre,
        metodoPagoId: selectedMetodoObj?.id || null,
        referencia: referencia.trim(),
        cuentaFinancieraId: esCajaActiva ? null : cuentaFinancieraId,
        destinoFondos: esCajaActiva ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
      });
    } catch (err) {
      setError(err?.message || 'No se pudo registrar el movimiento.');
    } finally {
      setSubmitting(false);
    }
  };

  const mostrarIndicadorSugerida =
    Boolean(suggestedAccountId) && String(cuentaFinancieraId) === String(suggestedAccountId);

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <form onSubmit={handleSubmit} noValidate>
        <Card variant="raised" className="w-full max-w-md flex flex-col gap-4">
          <div>
            <h3 className={`font-bold text-lg ${ds.text}`}>
              {esCobro ? 'Registrar abono' : 'Registrar pago de cuota'}
            </h3>
            <p className={`text-sm ${ds.muted}`}>
              {cuenta.cliente_proveedor_nombre} · {cuenta.comprobante_referencia}
            </p>
          </div>

          <div className={`grid grid-cols-3 gap-2 text-center rounded-xl border p-3 ${ds.cardFlat}`}>
            <div><p className={`text-[11px] uppercase ${ds.muted}`}>Total</p><p className={`font-bold text-sm ${ds.text}`}>{formatPEN(cuenta.monto_total)}</p></div>
            <div><p className={`text-[11px] uppercase ${ds.muted}`}>Pagado</p><p className="font-bold text-sm text-green-500">{formatPEN(cuenta.monto_pagado)}</p></div>
            <div><p className={`text-[11px] uppercase ${ds.muted}`}>Saldo</p><p className="font-bold text-sm text-amber-500">{formatPEN(cuenta.saldo_pendiente)}</p></div>
          </div>

          <Input
            label="Monto (S/)" type="number" min="0" step="0.01" autoFocus
            value={monto} onChange={(e) => { setMonto(e.target.value); setError(''); }}
            placeholder="0.00" error={error}
          />
          <div className="flex flex-col gap-1">
            <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Método de pago</label>
            <select value={metodoId} onChange={(e) => cambiarMetodo(e.target.value)} className={selectCls(ds)}>
              {metodosTesoreria.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                {esCobro ? 'Cuenta financiera destino' : 'Cuenta financiera origen'}
              </label>
              {mostrarIndicadorSugerida && (
                <Badge color="teal" size="sm" dot>
                  Cuenta sugerida por método de pago
                </Badge>
              )}
            </div>
            <select
              value={cuentaFinancieraId}
              disabled={!canCambiarCuenta && Boolean(suggestedAccountId)}
              onChange={(e) => { setCuentaFinancieraId(e.target.value); setError(''); }}
              className={selectCls(ds)}
            >
              <option value="">Selecciona una cuenta…</option>
              {selectedMetodoObj?.es_efectivo && (
                <option value="CAJA_ACTIVA">Caja activa del turno (Efectivo)</option>
              )}
              {cuentasFinancieras.map((c) => <option key={c.id} value={c.id}>{cuentaOptionLabel(c)}</option>)}
            </select>
            {cuentasFinancieras.length === 0 && !selectedMetodoObj?.es_efectivo && (
              <p className="text-xs text-amber-500">No hay cuentas financieras activas para esta sucursal. Crea una en la pestaña Cuentas y Bancos.</p>
            )}
          </div>
          <Input
            label={selectedMetodoObj?.requiere_referencia ? 'Referencia / N° de operación *' : 'Referencia (opcional)'}
            value={referencia}
            onChange={(e) => { setReferencia(e.target.value); setError(''); }}
            placeholder="N° de operación / recibo"
          />

          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth disabled={submitting} onClick={onClose}>Cancelar</Btn>
            <Btn type="submit" fullWidth disabled={submitting || (cuentasFinancieras.length === 0 && !selectedMetodoObj?.es_efectivo)}>
              {submitting ? 'Procesando…' : 'Confirmar'}
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
};

/* ─── Panel genérico CxC / CxP ───────────────────────────────────── */
const CuentasPanel = ({ tipo }) => {
  const ds = useDS();
  const { user } = useAuth();
  const { metodosPago } = useEmpresa();
  const { can, effectiveSucursalId } = usePermission();
  const { cuentasCobrarPagar, registrarAbonoCuenta, getCuentasDisponibles } = useFinanzas();

  const metodosTesoreria = useMemo(
    () => metodosPago.filter((m) => m.activo !== false && m.disponible_en_tesoreria !== false),
    [metodosPago],
  );
  const canCambiarCuenta = can('tesoreria', 'VER_CUENTAS_BANCOS');

  const esCobro = tipo === 'POR_COBRAR';
  const { sucursales } = useRendicionesSucursales();
  const [estadoFiltro, setEstadoFiltro] = useState('TODOS');
  const [sucursalFiltro, setSucursalFiltro] = useState(effectiveSucursalId ? String(effectiveSucursalId) : 'TODAS');
  const [abonoCuenta, setAbonoCuenta] = useState(null);
  const [showNuevaCxP, setShowNuevaCxP] = useState(false);
  const [aviso, setAviso] = useState('');

  // Paginación a 25 registros
  const PAGE_SIZE = 25;
  const [currentPage, setCurrentPage] = useState(1);

  const canAbonar = esCobro ? can('tesoreria', 'COBRAR_CXC') : can('tesoreria', 'PAGAR_CXP');
  const canCrearCxP = !esCobro && can('tesoreria', 'CREAR_CXP');

  const filas = useMemo(() => cuentasCobrarPagar
    .filter((c) => c.tipo === tipo)
    .map((c) => ({ ...c, estadoUI: estadoEfectivo(c) }))
    .filter((c) => estadoFiltro === 'TODOS' || c.estadoUI === estadoFiltro)
    .filter((c) => sucursalFiltro === 'TODAS' || String(c.sucursal_id) === sucursalFiltro)
    .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento))),
  [cuentasCobrarPagar, tipo, estadoFiltro, sucursalFiltro]);

  const totalPages = Math.max(1, Math.ceil(filas.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedFilas = filas.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const totalSaldo = filas.filter((c) => c.estadoUI !== 'PAGADO').reduce((s, c) => s + c.saldo_pendiente, 0);

  const handleConfirm = async (datos) => {
    await registrarAbonoCuenta(abonoCuenta.id, { ...datos, usuario: user?.name || 'Usuario' });
    setAviso(`${esCobro ? 'Abono' : 'Pago'} de ${formatPEN(datos.monto)} registrado correctamente.`);
    setAbonoCuenta(null);
  };

  const th = `px-4 py-3 text-xs font-semibold uppercase tracking-wider text-left ${ds.muted}`;
  const td = `px-4 py-3 text-sm ${ds.text}`;

  return (
    <div className="flex flex-col gap-4">
      {/* Barra superior: Filtros y Botón Nueva CxP */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Estado</span>
            <div className="flex gap-1.5 flex-wrap">
              {ESTADOS.map((e) => (
                <button
                  key={e} type="button" onClick={() => { setEstadoFiltro(e); setCurrentPage(1); }}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    estadoFiltro === e
                      ? 'bg-yellow-500 border-yellow-500 text-black'
                      : `${ds.cardBg} ${ds.muted} hover:border-yellow-500/50`
                  }`}
                >
                  {e === 'TODOS' ? 'Todos' : e}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1 min-w-[180px]">
            <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal</span>
            <select
              value={sucursalFiltro} onChange={(e) => { setSucursalFiltro(e.target.value); setCurrentPage(1); }}
              disabled={Boolean(effectiveSucursalId)} className={`${selectCls(ds)} !py-1.5`}
            >
              <option value="TODAS">Todas las sucursales</option>
              {sucursales.map((s) => <option key={s.id} value={String(s.id)}>{s.nombre}</option>)}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-4 ml-auto">
          <div className={`text-sm ${ds.muted}`}>
            Saldo {esCobro ? 'por cobrar' : 'por pagar'}:{' '}
            <strong className={ds.text}>{formatPEN(totalSaldo)}</strong>
          </div>
          {canCrearCxP && (
            <Btn
              leftIcon={<FaPlus size={11} />}
              onClick={() => { setAviso(''); setShowNuevaCxP(true); }}
            >
              Nueva Cuenta por Pagar (Proveedor)
            </Btn>
          )}
        </div>
      </div>

      {aviso && (
        <p className="text-sm text-green-500 bg-green-500/10 border border-green-500/25 rounded-xl px-4 py-2">{aviso}</p>
      )}

      <Card padding="none" className="overflow-x-auto">
        {filas.length === 0 ? (
          <EmptyState
            icon={<FaMoneyBillWave />}
            title={`Sin cuentas ${esCobro ? 'por cobrar' : 'por pagar'}`}
            message="No hay registros con los filtros seleccionados."
          />
        ) : (
          <table className="w-full min-w-[860px]">
            <thead className={`border-b ${ds.divider}`}>
              <tr>
                <th className={th}>{esCobro ? 'Cliente' : 'Proveedor'}</th>
                <th className={th}>Concepto</th>
                <th className={th}>Sucursal</th>
                <th className={`${th} text-right`}>Total</th>
                <th className={`${th} text-right`}>Pagado</th>
                <th className={`${th} text-right`}>Saldo</th>
                <th className={th}>Vence</th>
                <th className={th}>Estado</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {pagedFilas.map((c) => (
                <tr key={c.id} className={`border-b last:border-0 ${ds.divider}`}>
                  <td className={td}>
                    <p className="font-semibold">{c.cliente_proveedor_nombre}</p>
                    <p className={`text-xs ${ds.muted}`}>{c.tipo_documento} {c.documento_identidad}</p>
                  </td>
                  <td className={td}>
                    <p>{c.concepto}</p>
                    <p className={`text-xs ${ds.muted}`}>{c.comprobante_referencia}</p>
                  </td>
                  <td className={td}>{sucursalNombre(sucursales, c.sucursal_id)}</td>
                  <td className={`${td} text-right`}>{formatPEN(c.monto_total)}</td>
                  <td className={`${td} text-right text-green-500`}>{formatPEN(c.monto_pagado)}</td>
                  <td className={`${td} text-right font-bold`}>{formatPEN(c.saldo_pendiente)}</td>
                  <td className={td}>{c.fecha_vencimiento}</td>
                  <td className={td}><Badge color={ESTADO_CUENTA_COLOR[c.estadoUI]} dot>{c.estadoUI}</Badge></td>
                  <td className={`${td} text-right`}>
                    {c.estadoUI !== 'PAGADO' && canAbonar && (
                      <Btn size="sm" onClick={() => { setAviso(''); setAbonoCuenta(c); }}>
                        {esCobro ? 'Registrar abono' : 'Pagar cuota'}
                      </Btn>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Barra de Paginación a 25 registros */}
        <PaginationBar
          currentPage={safePage}
          totalItems={filas.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="registros"
        />
      </Card>

      {abonoCuenta && (
        <AbonoModal
          key={abonoCuenta.id}
          cuenta={abonoCuenta} esCobro={esCobro}
          cuentasFinancieras={getCuentasDisponibles(abonoCuenta.sucursal_id, abonoCuenta.moneda || 'PEN')}
          metodosTesoreria={metodosTesoreria}
          canCambiarCuenta={canCambiarCuenta}
          onClose={() => setAbonoCuenta(null)} onConfirm={handleConfirm}
        />
      )}

      {showNuevaCxP && (
        <NuevaCxPModal
          isOpen={showNuevaCxP}
          onClose={() => setShowNuevaCxP(false)}
          onSuccess={(creada) => {
            setAviso(`Cuenta por pagar de ${creada?.cliente_proveedor_nombre} registrada exitosamente y programada en el calendario.`);
          }}
        />
      )}
    </div>
  );
};

export default CuentasPanel;
