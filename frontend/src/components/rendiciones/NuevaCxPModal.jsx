import React, { useState, useMemo } from 'react';
import { usePermission } from '../../hooks/usePermission';
import { useDS } from '../../hooks/useDS';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useFinanzas } from '../../context/FinanzasContext';
import { useTiposDocumentoQuery } from '../../hooks/useIamQueries';
import { useProveedoresQuery, useRendicionesSucursales, useTesoreriaInvalidation } from '../../hooks/useTesoreriaQueries';
import { isApiEnabled } from '../../services/apiClient';
import tesoreriaService from '../../services/tesoreriaService';
import { resolveAccountForPaymentMethod } from '../../utils/treasuryLedger';
import Card from '../ui/Card';
import Btn from '../ui/Btn';
import Input from '../ui/Input';
import { validateDocNumber, sanitizeDocNumber } from '../../utils/clientValidations';
import { formatPEN, selectCls, cuentaOptionLabel, sugerirCuentaPorMetodo } from './rendicionesUtils';

const FALLBACK_TIPOS_DOC = [
  { codigo: 'RUC', nombre: 'RUC (11 dígitos)' },
  { codigo: 'DNI', nombre: 'DNI (8 dígitos)' },
  { codigo: 'CE', nombre: 'Carnet Extranjería (9 dígitos)' },
  { codigo: 'PASAPORTE', nombre: 'Pasaporte' },
];

const NuevaCxPModal = ({ isOpen, onClose, onSuccess, branchId = 'TODAS' }) => {
  const ds = useDS();
  const { user } = useAuth();
  const { metodosPago } = useEmpresa();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { addCuenta, getCuentasDisponibles } = useFinanzas();
  const { sucursales } = useRendicionesSucursales();
  const apiMode = isApiEnabled();
  const tiposDocQuery = useTiposDocumentoQuery({ enabled: isOpen });
  const proveedoresQuery = useProveedoresQuery(
    { activo: true, limit: 100, offset: 0 },
    { enabled: isOpen && apiMode },
  );
  const { onProveedoresMutated } = useTesoreriaInvalidation();

  const tiposDocumento = useMemo(() => {
    const raw = Array.isArray(tiposDocQuery.data) && tiposDocQuery.data.length > 0
      ? tiposDocQuery.data
      : FALLBACK_TIPOS_DOC;
    return raw.filter((d) => String(d.codigo || '').trim().toUpperCase() !== 'RUS');
  }, [tiposDocQuery.data]);

  const proveedores = useMemo(
    () => (Array.isArray(proveedoresQuery.data?.items) ? proveedoresQuery.data.items : []),
    [proveedoresQuery.data],
  );

  const metodosTesoreria = useMemo(
    () => metodosPago.filter((m) => m.activo !== false && m.disponible_en_tesoreria !== false),
    [metodosPago],
  );

  const [todayStr] = useState(() => new Date().toISOString().split('T')[0]);
  const [in30Days] = useState(() => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);

  const [proveedorId, setProveedorId] = useState('');
  const [tipoDoc, setTipoDoc] = useState('RUC');
  const [numDoc, setNumDoc] = useState('');
  const [proveedorNombre, setProveedorNombre] = useState('');
  const [creatingProveedor, setCreatingProveedor] = useState(false);
  const [proveedorAviso, setProveedorAviso] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [comprobanteRef, setComprobanteRef] = useState('');
  const [concepto, setConcepto] = useState('');
  const [sucursalId, setSucursalId] = useState(String(effectiveSucursalId ?? (branchId !== 'TODAS' ? branchId : sucursales[0]?.id || '1')));
  const [montoTotal, setMontoTotal] = useState('');
  const [tieneCreditoFiscal, setTieneCreditoFiscal] = useState(true);
  const [fechaEmision, setFechaEmision] = useState(todayStr);
  const [fechaVencimiento, setFechaVencimiento] = useState(in30Days);

  // Pago adelantado opcional
  const [conAdelanto, setConAdelanto] = useState(false);
  const [montoAdelanto, setMontoAdelanto] = useState('');
  const [metodoPagoId, setMetodoPagoId] = useState(() => metodosTesoreria[0]?.id || '');
  const [cuentaAdelantoId, setCuentaAdelantoId] = useState('');
  const [referenciaAbono, setReferenciaAbono] = useState('');

  const cuentasDisponibles = useMemo(
    () => getCuentasDisponibles(sucursalId, 'PEN'),
    [getCuentasDisponibles, sucursalId],
  );

  const selectedMetodoObj = metodosTesoreria.find((m) => String(m.id) === String(metodoPagoId)) || metodosTesoreria[0] || null;

  const resolverCuentaAdelanto = (metodoObj, cuentasDisp) => {
    if (!metodoObj) return '';
    if (metodoObj.es_efectivo) return 'CAJA_ACTIVA';
    const enrutada = resolveAccountForPaymentMethod(metodoObj, sucursalId, cuentasDisp);
    if (enrutada && cuentasDisp.some((c) => String(c.id) === String(enrutada.id))) return String(enrutada.id);
    return String(sugerirCuentaPorMetodo(metodoObj.nombre, cuentasDisp) || '');
  };

  const effectiveCuentaAdelantoId = cuentaAdelantoId || resolverCuentaAdelanto(selectedMetodoObj, cuentasDisponibles);

  const [errors, setErrors] = useState({});

  if (!isOpen) return null;

  const handleSelectProveedor = (selectedId) => {
    setProveedorId(selectedId);
    setProveedorAviso('');
    const found = proveedores.find((p) => String(p.id) === String(selectedId));
    if (found) {
      setTipoDoc(found.tipo_documento_codigo || 'RUC');
      setNumDoc(found.numero_documento || '');
      setProveedorNombre(found.razon_social || '');
      setErrors((p) => ({ ...p, numDoc: null, proveedorNombre: null, general: null }));
    }
  };

  const handleAltaRapidaProveedor = async () => {
    if (!apiMode || creatingProveedor) return;
    const docErr = validateDocNumber(tipoDoc, numDoc);
    if (docErr) {
      setErrors((p) => ({ ...p, numDoc: docErr }));
      return;
    }
    if (!proveedorNombre.trim() || proveedorNombre.trim().length < 2) {
      setErrors((p) => ({ ...p, proveedorNombre: 'Ingresa la razón social del proveedor (mínimo 2 caracteres).' }));
      return;
    }
    setCreatingProveedor(true);
    setProveedorAviso('');
    setErrors((p) => ({ ...p, general: null }));
    try {
      const creado = await tesoreriaService.createProveedor(
        {
          sucursal_id: sucursalId,
          tipo_documento_codigo: tipoDoc,
          numero_documento: numDoc.trim(),
          razon_social: proveedorNombre.trim(),
        },
        { tiposDoc: tiposDocumento },
      );
      await onProveedoresMutated();
      setProveedorId(creado.id);
      setProveedorAviso(`Proveedor "${creado.razon_social}" registrado y vinculado.`);
    } catch (err) {
      setErrors((p) => ({ ...p, general: err?.message || 'No se pudo registrar el proveedor.' }));
    } finally {
      setCreatingProveedor(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!can('tesoreria', 'CREAR_CXP') || (!isGlobalScope && String(sucursalId) !== String(effectiveSucursalId))) { setErrors({ general: 'Sin permiso para crear cuentas en esta sucursal.' }); return; }
    const newErrors = {};

    // Validate doc
    const docErr = validateDocNumber(tipoDoc, numDoc);
    if (docErr) newErrors.numDoc = docErr;

    // Validate proveedor
    if (!proveedorNombre.trim()) newErrors.proveedorNombre = 'Ingrese la razón social o nombre del proveedor.';
    if (!comprobanteRef.trim()) newErrors.comprobanteRef = 'Ingrese el N° de factura o comprobante del proveedor.';
    if (!concepto.trim()) newErrors.concepto = 'Ingrese el concepto u obligación contractual.';

    const total = parseFloat(montoTotal);
    if (isNaN(total) || total <= 0) {
      newErrors.montoTotal = 'Ingrese un monto total válido mayor a 0.';
    }

    let adelanto = 0;
    if (conAdelanto) {
      adelanto = parseFloat(montoAdelanto);
      if (isNaN(adelanto) || adelanto <= 0) {
        newErrors.montoAdelanto = 'Ingrese un monto de adelanto válido (> 0).';
      } else if (adelanto > total) {
        newErrors.montoAdelanto = `El adelanto no puede exceder el monto total (${formatPEN(total)}).`;
      }
      if (!effectiveCuentaAdelantoId) {
        newErrors.cuentaAdelanto = 'Seleccione el origen de fondos o cuenta financiera.';
      }
    }

    if (!fechaEmision) newErrors.fechaEmision = 'Seleccione la fecha de emisión.';
    if (!fechaVencimiento) newErrors.fechaVencimiento = 'Seleccione la fecha de vencimiento.';
    if (fechaEmision && fechaVencimiento && fechaVencimiento < fechaEmision) {
      newErrors.fechaVencimiento = 'La fecha de vencimiento no puede ser anterior a la de emisión.';
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    const saldoPendiente = Math.max(0, parseFloat((total - adelanto).toFixed(2)));
    const estado = saldoPendiente === 0 ? 'PAGADO' : adelanto > 0 ? 'PARCIAL' : 'PENDIENTE';

    const esCajaActiva = effectiveCuentaAdelantoId === 'CAJA_ACTIVA';
    const metodoNombre = selectedMetodoObj?.es_efectivo ? 'Efectivo' : (selectedMetodoObj?.nombre || 'Transferencia');

    const abonos = adelanto > 0 ? [{
      id: Date.now(),
      fecha: fechaEmision,
      monto: adelanto,
      metodo_pago: metodoNombre,
      metodo_pago_id: selectedMetodoObj?.id || null,
      destino_fondos: esCajaActiva ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
      cuenta_financiera_id: esCajaActiva ? null : effectiveCuentaAdelantoId,
      referencia: referenciaAbono.trim() || 'Pago adelantado inicial',
      usuario: user?.name || user?.username || 'Usuario'
    }] : [];

    const cuentaData = {
      tipo: 'POR_PAGAR',
      proveedor_id: proveedorId || null,
      cliente_proveedor_nombre: proveedorNombre.trim(),
      tipo_documento: tipoDoc,
      documento_identidad: numDoc.trim(),
      comprobante_referencia: comprobanteRef.trim(),
      concepto: concepto.trim(),
      tiene_credito_fiscal_igv: tieneCreditoFiscal,
      monto_total: total,
      monto_pagado: adelanto,
      saldo_pendiente: saldoPendiente,
      fecha_emision: fechaEmision,
      fecha_vencimiento: fechaVencimiento,
      sucursal_id: String(sucursalId),
      adelanto_destino_fondos: adelanto > 0 ? (esCajaActiva ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA') : null,
      adelanto_cuenta_financiera_id: adelanto > 0 && !esCajaActiva ? effectiveCuentaAdelantoId : null,
      adelanto_metodo_pago_id: adelanto > 0 ? (selectedMetodoObj?.id || null) : null,
      estado,
      abonos
    };

    // 1. Guardar en FinanzasContext
    setSubmitting(true);
    setErrors({});
    try {
      const created = await addCuenta(cuentaData);
      if (onSuccess) onSuccess(created);
      onClose();
    } catch (error) {
      setErrors({ general: error?.message || 'No se pudo registrar la cuenta por pagar.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <form onSubmit={handleSubmit} noValidate className="w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <Card variant="raised" className="flex flex-col gap-4">
          {errors.general && <p role="alert" className="text-red-400">{errors.general}</p>}
          <div className="flex items-center justify-between pb-3 border-b border-gray-200 dark:border-gray-700">
            <div>
              <h3 className={`font-black text-lg ${ds.text}`}>
                Nueva Cuenta por Pagar (Proveedor)
              </h3>
              <p className={`text-xs ${ds.muted}`}>
                Registra una obligación pendiente con proveedor y programa su fecha de vencimiento en el calendario.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-lg text-gray-400 hover:text-gray-200 transition-colors`}
            >
              ✕
            </button>
          </div>

          {/* Datos del Proveedor */}
          {apiMode && (
            <div className={`p-3 rounded-xl border ${ds.cardFlat} flex flex-col gap-2`}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                  Proveedor registrado (opcional)
                </label>
                <Btn
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={creatingProveedor || !numDoc.trim() || !proveedorNombre.trim()}
                  onClick={handleAltaRapidaProveedor}
                >
                  {creatingProveedor ? 'Guardando…' : '+ Alta rápida de proveedor'}
                </Btn>
              </div>
              <select
                value={proveedorId}
                onChange={(e) => handleSelectProveedor(e.target.value)}
                className={selectCls(ds)}
              >
                <option value="">Ingreso manual o seleccionar proveedor…</option>
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.razon_social} ({p.tipo_documento_codigo} {p.numero_documento})
                  </option>
                ))}
              </select>
              {proveedorAviso && (
                <p className="text-xs text-emerald-500 font-semibold">{proveedorAviso}</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Tipo Doc.</label>
              <select
                value={tipoDoc}
                onChange={(e) => {
                  setTipoDoc(e.target.value);
                  setNumDoc('');
                  setProveedorId('');
                  setErrors(p => ({ ...p, numDoc: null }));
                }}
                className={selectCls(ds)}
              >
                {tiposDocumento.map((d) => (
                  <option key={d.codigo} value={d.codigo}>
                    {d.nombre || d.codigo}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <Input
                label={`Número de Documento (${tipoDoc})`}
                value={numDoc}
                onChange={(e) => {
                  setNumDoc(sanitizeDocNumber(tipoDoc, e.target.value));
                  setErrors(p => ({ ...p, numDoc: null }));
                }}
                placeholder={tipoDoc === 'RUC' ? '20600000001' : '10000001'}
                error={errors.numDoc}
                required
              />
            </div>
          </div>

          <Input
            label="Razón Social / Proveedor"
            value={proveedorNombre}
            onChange={(e) => {
              setProveedorNombre(e.target.value);
              setErrors(p => ({ ...p, proveedorNombre: null }));
            }}
            placeholder="ej. Distribuidora Textil Lima SAC"
            error={errors.proveedorNombre}
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Comprobante / Factura Proveedor"
              value={comprobanteRef}
              onChange={(e) => {
                setComprobanteRef(e.target.value);
                setErrors(p => ({ ...p, comprobanteRef: null }));
              }}
              placeholder="ej. F001-0004921"
              error={errors.comprobanteRef}
              required
            />
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Sucursal de Cargo</label>
              <select
                value={sucursalId}
                disabled={!isGlobalScope}
                onChange={(e) => setSucursalId(e.target.value)}
                className={selectCls(ds)}
              >
                {sucursales.filter(s => isGlobalScope || String(s.id) === String(effectiveSucursalId)).map(s => (
                  <option key={s.id} value={String(s.id)}>{s.nombre}</option>
                ))}
              </select>
            </div>
          </div>

          <Input
            label="Concepto u Obligación"
            value={concepto}
            onChange={(e) => {
              setConcepto(e.target.value);
              setErrors(p => ({ ...p, concepto: null }));
            }}
            placeholder="ej. Adquisición de telas e insumos confección lote verano"
            error={errors.concepto}
            required
          />

          {/* Importe y Fechas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Monto Total (S/)"
              type="number"
              step="0.01"
              min="0"
              value={montoTotal}
              onChange={(e) => {
                setMontoTotal(e.target.value);
                setErrors(p => ({ ...p, montoTotal: null }));
              }}
              placeholder="0.00"
              error={errors.montoTotal}
              required
            />
            <Input
              label="Fecha Emisión"
              type="date"
              value={fechaEmision}
              onChange={(e) => {
                setFechaEmision(e.target.value);
                setErrors(p => ({ ...p, fechaEmision: null }));
              }}
              error={errors.fechaEmision}
              required
            />
            <Input
              label="Fecha Vencimiento"
              type="date"
              value={fechaVencimiento}
              onChange={(e) => {
                setFechaVencimiento(e.target.value);
                setErrors(p => ({ ...p, fechaVencimiento: null }));
              }}
              error={errors.fechaVencimiento}
              required
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="creditoFiscal"
              checked={tieneCreditoFiscal}
              onChange={(e) => setTieneCreditoFiscal(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-400"
            />
            <label htmlFor="creditoFiscal" className={`text-xs font-semibold ${ds.text} cursor-pointer`}>
              Obligación con Crédito Fiscal IGV (18% deducible)
            </label>
          </div>

          {/* Sección de Pago Adelantado */}
          <div className={`p-4 rounded-xl border ${ds.cardFlat} flex flex-col gap-3 mt-1`}>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider cursor-pointer">
                <input
                  type="checkbox"
                  checked={conAdelanto}
                  onChange={(e) => setConAdelanto(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-400"
                />
                <span className={conAdelanto ? 'text-yellow-500' : ds.text}>
                  ¿Registrar Pago / Abono Adelantado Inmediato?
                </span>
              </label>
              {conAdelanto && (
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Abono Inicial
                </span>
              )}
            </div>

            {conAdelanto && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                <Input
                  label="Monto Abonado (S/)"
                  type="number"
                  step="0.01"
                  min="0"
                  value={montoAdelanto}
                  onChange={(e) => {
                    setMontoAdelanto(e.target.value);
                    setErrors(p => ({ ...p, montoAdelanto: null }));
                  }}
                  placeholder="0.00"
                  error={errors.montoAdelanto}
                />
                <div className="flex flex-col gap-1">
                  <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Método de Pago</label>
                  <select
                    value={selectedMetodoObj?.id || ''}
                    onChange={(e) => {
                      const nuevoId = e.target.value;
                      setMetodoPagoId(nuevoId);
                      const mObj = metodosTesoreria.find((m) => String(m.id) === String(nuevoId)) || null;
                      setCuentaAdelantoId(resolverCuentaAdelanto(mObj, cuentasDisponibles));
                      setErrors(p => ({ ...p, cuentaAdelanto: null }));
                    }}
                    className={selectCls(ds)}
                  >
                    {metodosTesoreria.map(m => (
                      <option key={m.id} value={m.id}>{m.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1 sm:col-span-3">
                  <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Origen de Fondos / Cuenta Financiera</label>
                  <select
                    value={effectiveCuentaAdelantoId}
                    onChange={(e) => {
                      setCuentaAdelantoId(e.target.value);
                      setErrors(p => ({ ...p, cuentaAdelanto: null }));
                    }}
                    className={selectCls(ds)}
                  >
                    <option value="">Selecciona origen de fondos…</option>
                    {selectedMetodoObj?.es_efectivo && (
                      <option value="CAJA_ACTIVA">Caja activa del turno (Efectivo)</option>
                    )}
                    {cuentasDisponibles.map(c => (
                      <option key={c.id} value={c.id}>{cuentaOptionLabel(c)}</option>
                    ))}
                  </select>
                  {errors.cuentaAdelanto && <p className="text-xs text-red-400">{errors.cuentaAdelanto}</p>}
                </div>
                <Input
                  label="N° Operación / Referencia"
                  value={referenciaAbono}
                  onChange={(e) => setReferenciaAbono(e.target.value)}
                  placeholder="ej. Op. 4481023"
                />
              </div>
            )}
          </div>

          <div className="flex gap-3 pt-3 border-t border-gray-200 dark:border-gray-700">
            <Btn type="button" variant="secondary" fullWidth disabled={submitting} onClick={onClose}>
              Cancelar
            </Btn>
            <Btn type="submit" fullWidth disabled={submitting}>
              {submitting ? 'Guardando…' : 'Guardar Cuenta por Pagar'}
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
};

export default NuevaCxPModal;
