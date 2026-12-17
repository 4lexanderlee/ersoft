import React, { useMemo, useState } from 'react';
import { FaPlus, FaReceipt } from 'react-icons/fa';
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
import GastoRendicionModal from './GastoRendicionModal';
import { useRendicionesSucursales } from '../../hooks/useTesoreriaQueries';
import {
  formatPEN, labelCategoria, sucursalNombre,
  ESTADO_RENDICION_COLOR, selectCls, cuentaOptionLabel, sugerirCuentaPorMetodo,
} from './rendicionesUtils';

const ESTADOS = ['TODOS', 'PENDIENTE_APROBACION', 'APROBADO', 'RECHAZADO'];

/** Lista de rendiciones de gasto. Aprobar/Rechazar solo con permiso APROBAR_RENDICION (MASTER / ADMINISTRADOR). */
const RendicionesGastoPanel = ({ hideCreate = false, branchId = 'TODAS' }) => {
  const ds = useDS();
  const { user } = useAuth();
  const { metodosPago } = useEmpresa();
  const { can, effectiveSucursalId } = usePermission();
  const { rendicionesGastos, aprobarRechazarRendicion, getCuentasDisponibles } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();
  const metodosTesoreria = useMemo(
    () => metodosPago.filter((m) => m.activo !== false && m.disponible_en_tesoreria !== false),
    [metodosPago],
  );

  const [estadoFiltro, setEstadoFiltro] = useState('TODOS');
  const [showModal, setShowModal] = useState(false);
  const [rechazando, setRechazando] = useState(null);
  const [aprobando, setAprobando] = useState(null);
  const [metodoDesembolsoId, setMetodoDesembolsoId] = useState('');
  const [cuentaDesembolsoId, setCuentaDesembolsoId] = useState('');
  const [cuentaSugeridaId, setCuentaSugeridaId] = useState('');
  const [aprobarError, setAprobarError] = useState('');
  const [procesando, setProcesando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [motivoError, setMotivoError] = useState('');

  // Paginación a 25 registros
  const PAGE_SIZE = 25;
  const [currentPage, setCurrentPage] = useState(1);

  const canCrear = can('tesoreria', 'CREAR_RENDICION');
  const canAprobar = can('tesoreria', 'APROBAR_RENDICION');

  const filas = useMemo(() => rendicionesGastos
    .filter((r) => !effectiveSucursalId || String(r.sucursal_id) === String(effectiveSucursalId))
    .filter((r) => branchId === 'TODAS' || String(r.sucursal_id) === branchId)
    .filter((r) => estadoFiltro === 'TODOS' || r.estado === estadoFiltro)
    .sort((a, b) => String(b.fecha_solicitud).localeCompare(String(a.fecha_solicitud))),
  [rendicionesGastos, estadoFiltro, effectiveSucursalId, branchId]);


  const totalPages = Math.max(1, Math.ceil(filas.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedFilas = filas.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const cuentasDesembolso = aprobando ? getCuentasDisponibles(aprobando.sucursal_id, 'PEN') : [];

  const calcularSugerenciaDesembolso = (metodoObj, sucursalId, cuentasDisp) => {
    if (!metodoObj) return '';
    if (metodoObj.es_efectivo) return 'CAJA_ACTIVA';
    if (cuentasDisp.length === 0) return '';
    const enrutada = resolveAccountForPaymentMethod(metodoObj, sucursalId, cuentasDisp);
    if (enrutada && cuentasDisp.some((c) => String(c.id) === String(enrutada.id))) {
      return String(enrutada.id);
    }
    return String(sugerirCuentaPorMetodo(metodoObj.nombre, cuentasDisp) || '');
  };

  const abrirAprobacion = (r) => {
    if (!canAprobar) return;
    const cuentasDisp = getCuentasDisponibles(r.sucursal_id, 'PEN');
    const metodoPref = (r.metodo_pago_sugerido_id && metodosTesoreria.find((m) => String(m.id) === String(r.metodo_pago_sugerido_id)))
      || metodosTesoreria[0] || null;
    const sugerida = calcularSugerenciaDesembolso(metodoPref, r.sucursal_id, cuentasDisp);
    const cuentaPref = r.origen_sugerido === 'CAJA_ACTIVA'
      ? 'CAJA_ACTIVA'
      : (r.cuenta_financiera_sugerida_id && cuentasDisp.some((c) => String(c.id) === String(r.cuenta_financiera_sugerida_id)))
        ? String(r.cuenta_financiera_sugerida_id)
        : sugerida;
    setAprobando(r);
    setMetodoDesembolsoId(metodoPref?.id || '');
    setCuentaDesembolsoId(cuentaPref);
    setCuentaSugeridaId(sugerida);
    setAprobarError('');
  };

  const cambiarMetodoDesembolso = (nuevoMetodoId) => {
    setMetodoDesembolsoId(nuevoMetodoId);
    if (!aprobando) return;
    const metodoObj = metodosTesoreria.find((m) => String(m.id) === String(nuevoMetodoId)) || null;
    const sugerida = calcularSugerenciaDesembolso(metodoObj, aprobando.sucursal_id, cuentasDesembolso);
    setCuentaDesembolsoId(sugerida);
    setCuentaSugeridaId(sugerida);
    setAprobarError('');
  };

  const confirmarAprobacion = async () => {
    if (!canAprobar || !aprobando || procesando) return;
    const metodoObj = metodosTesoreria.find((m) => String(m.id) === String(metodoDesembolsoId)) || null;
    const metodoNombre = metodoObj?.es_efectivo ? 'Efectivo' : (metodoObj?.nombre || '');
    const esCajaActiva = cuentaDesembolsoId === 'CAJA_ACTIVA';
    if (!esCajaActiva && cuentasDesembolso.length > 0 && !cuentaDesembolsoId) {
      setAprobarError('Selecciona la cuenta de la que se desembolsa el gasto.');
      return;
    }
    setProcesando(true);
    setAprobarError('');
    try {
      await aprobarRechazarRendicion(aprobando.id, 'APROBADO', '', user?.name || 'Administrador', {
        cuentaFinancieraId: esCajaActiva ? null : (cuentaDesembolsoId || null),
        destinoFondos: esCajaActiva ? 'CAJA_ACTIVA' : (cuentaDesembolsoId ? 'CUENTA_FINANCIERA' : null),
        metodoPago: metodoNombre,
        metodoPagoId: metodoObj?.id || null,
      });
      setAprobando(null);
    } catch (err) {
      setAprobarError(err?.message || 'No se pudo aprobar la rendición.');
    } finally {
      setProcesando(false);
    }
  };

  const confirmarRechazo = async () => {
    if (!canAprobar || !rechazando || procesando) return;
    if (motivo.trim().length < 5) {
      setMotivoError('Indica el motivo del rechazo (mínimo 5 caracteres).');
      return;
    }
    setProcesando(true);
    setMotivoError('');
    try {
      await aprobarRechazarRendicion(rechazando.id, 'RECHAZADO', motivo.trim(), user?.name || 'Administrador');
      setRechazando(null);
      setMotivo('');
    } catch (err) {
      setMotivoError(err?.message || 'No se pudo rechazar la rendición.');
    } finally {
      setProcesando(false);
    }
  };

  const th = `px-4 py-3 text-xs font-semibold uppercase tracking-wider text-left ${ds.muted}`;
  const td = `px-4 py-3 text-sm ${ds.text}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex gap-1.5 flex-wrap">
          {ESTADOS.map((e) => (
            <button key={e} type="button" onClick={() => { setEstadoFiltro(e); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                estadoFiltro === e ? 'bg-yellow-500 border-yellow-500 text-black' : `${ds.cardBg} ${ds.muted} hover:border-yellow-500/50`
              }`}>
              {e === 'TODOS' ? 'Todas' : e.replace('_', ' ')}
            </button>
          ))}
        </div>
        {canCrear && !hideCreate && <Btn leftIcon={<FaPlus size={11} />} onClick={() => setShowModal(true)}>Nueva rendición</Btn>}
      </div>

      {!canAprobar && (
        <p className={`text-xs ${ds.muted}`}>Tu rol puede registrar solicitudes; la aprobación la realiza un MASTER o ADMINISTRADOR.</p>
      )}

      <Card padding="none" className="overflow-x-auto">
        {filas.length === 0 ? (
          <EmptyState icon={<FaReceipt />} title="Sin rendiciones" message="No hay solicitudes con los filtros seleccionados." />
        ) : (
          <table className="w-full min-w-[900px]">
            <thead className={`border-b ${ds.divider}`}>
              <tr>
                <th className={th}>Categoría</th><th className={th}>Concepto</th><th className={th}>Responsable</th>
                <th className={th}>Sucursal</th><th className={`${th} text-right`}>Monto</th>
                <th className={`${th} text-right`}>IGV</th><th className={th}>Estado</th><th className={th} />
              </tr>
            </thead>
            <tbody>
              {pagedFilas.map((r) => (
                <tr key={r.id} className={`border-b last:border-0 ${ds.divider}`}>
                  <td className={td}>{labelCategoria(r.categoria)}</td>
                  <td className={td}>
                    <p>{r.concepto}</p>
                    <p className={`text-xs ${ds.muted}`}>{r.comprobante_referencia} · {r.fecha_solicitud}</p>
                    {r.estado === 'RECHAZADO' && r.motivo_rechazo && (
                      <p className="text-xs text-red-400">Motivo: {r.motivo_rechazo}</p>
                    )}
                  </td>
                  <td className={td}>{r.usuario_responsable}</td>
                  <td className={td}>{sucursalNombre(sucursales, r.sucursal_id)}</td>
                  <td className={`${td} text-right font-bold`}>{formatPEN(r.monto)}</td>
                  <td className={`${td} text-right`}>
                    {r.tiene_credito_fiscal_igv ? formatPEN(r.monto_igv) : <span className={ds.muted}>—</span>}
                  </td>
                  <td className={td}><Badge color={ESTADO_RENDICION_COLOR[r.estado]} dot>{r.estado.replace('_', ' ')}</Badge></td>
                  <td className={`${td} text-right`}>
                    {r.estado === 'PENDIENTE_APROBACION' && (
                      <div className="flex gap-2 justify-end">
                        <Btn size="sm" disabled={!canAprobar} onClick={() => abrirAprobacion(r)}
                          title={canAprobar ? '' : 'Requiere rol MASTER o ADMINISTRADOR'}>Aprobar</Btn>
                        <Btn size="sm" variant="danger" disabled={!canAprobar}
                          onClick={() => { setRechazando(r); setMotivo(''); setMotivoError(''); }}
                          title={canAprobar ? '' : 'Requiere rol MASTER o ADMINISTRADOR'}>Rechazar</Btn>
                      </div>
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
          itemLabel="rendiciones"
        />
      </Card>

      {showModal && <GastoRendicionModal onClose={() => setShowModal(false)} />}

      {aprobando && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-md flex flex-col gap-4">
            <div>
              <h3 className={`font-bold text-lg ${ds.text}`}>Aprobar rendición</h3>
              <p className={`text-sm ${ds.muted}`}>{aprobando.concepto} · {formatPEN(aprobando.monto)}</p>
            </div>
            {aprobarError && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2">{aprobarError}</p>}
            {cuentasDesembolso.length > 0 ? (
              <div className="flex flex-col gap-3">
                {metodosTesoreria.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                      Método de pago / desembolso
                    </label>
                    <select
                      value={metodoDesembolsoId}
                      onChange={(e) => cambiarMetodoDesembolso(e.target.value)}
                      className={selectCls(ds)}
                    >
                      {metodosTesoreria.map((m) => (
                        <option key={m.id} value={m.id}>{m.nombre}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                      Cuenta de desembolso (descuenta saldo)
                    </label>
                    {cuentaSugeridaId && String(cuentaDesembolsoId) === String(cuentaSugeridaId) && (
                      <Badge color="teal" size="sm" dot>
                        Cuenta sugerida por método de pago
                      </Badge>
                    )}
                  </div>
                  <select value={cuentaDesembolsoId} onChange={(e) => { setCuentaDesembolsoId(e.target.value); setAprobarError(''); }} className={selectCls(ds)}>
                    <option value="">Selecciona una cuenta…</option>
                    <option value="CAJA_ACTIVA">Caja activa del turno (Efectivo)</option>
                    {cuentasDesembolso.map((c) => <option key={c.id} value={c.id}>{cuentaOptionLabel(c)}</option>)}
                  </select>
                  <p className={`text-xs ${ds.muted}`}>Se registrará un EGRESO en el Kardex de Tesorería por {formatPEN(aprobando.monto)}.</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-500">No hay cuentas financieras activas en esta sucursal: se aprobará sin descontar saldo.</p>
            )}
            <div className="flex gap-3">
              <Btn variant="secondary" fullWidth disabled={procesando} onClick={() => setAprobando(null)}>Cancelar</Btn>
              <Btn fullWidth disabled={procesando} onClick={confirmarAprobacion}>{procesando ? 'Aprobando…' : 'Aprobar'}</Btn>
            </div>
          </Card>
        </div>
      )}

      {rechazando && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4">
            <div>
              <h3 className={`font-bold text-lg ${ds.text}`}>Rechazar rendición</h3>
              <p className={`text-sm ${ds.muted}`}>{rechazando.concepto} · {formatPEN(rechazando.monto)}</p>
            </div>
            <Input as="textarea" rows={3} label="Motivo del rechazo" value={motivo} autoFocus
              onChange={(e) => { setMotivo(e.target.value); setMotivoError(''); }} error={motivoError} />
            <div className="flex gap-3">
              <Btn variant="secondary" fullWidth disabled={procesando} onClick={() => setRechazando(null)}>Cancelar</Btn>
              <Btn variant="danger" fullWidth disabled={procesando} onClick={confirmarRechazo}>{procesando ? 'Rechazando…' : 'Rechazar'}</Btn>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default RendicionesGastoPanel;
