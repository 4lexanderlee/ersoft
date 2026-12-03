import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaCheckCircle,
  FaCreditCard,
  FaMobileAlt,
  FaMoneyBillWave,
  FaPencilAlt,
  FaPlus,
  FaQrcode,
  FaSave,
  FaTimes,
  FaTimesCircle,
  FaTrash,
  FaUniversity,
  FaUpload,
} from 'react-icons/fa';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useFinanzas } from '../../context/FinanzasContext';
import { useDS } from '../../hooks/useDS';
import { usePermission } from '../../hooks/usePermission';
import { getBranches } from '../../utils/businessData';
import {
  CODIGOS_METODO_PAGO,
  resolveAccountForPaymentMethod,
} from '../../utils/treasuryLedger';
import {
  TIPO_CUENTA_LABEL,
  formatMoneda,
  selectCls,
} from '../../components/rendiciones/rendicionesUtils';
import PageHeader from '../../components/ui/PageHeader';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import Badge from '../../components/ui/Badge';
import Input from '../../components/ui/Input';
import EmptyState from '../../components/ui/EmptyState';

const ROUTING_BADGE = {
  CAJA_TURNO_ACTIVA: { label: 'Efectivo / Caja', color: 'green' },
  CUENTA_CORPORATIVA: { label: 'Cuenta Corporativa', color: 'blue' },
  CUENTA_POR_SUCURSAL: { label: 'Por Sucursal', color: 'indigo' },
};

const CODIGO_LABELS = {
  EFECTIVO: 'EFECTIVO (Efectivo físico)',
  YAPE: 'YAPE (Billetera digital)',
  PLIN: 'PLIN (Billetera digital)',
  TRANSFERENCIA: 'TRANSFERENCIA (Banca / CCI)',
  TARJETA_POS: 'TARJETA_POS (Pasarela POS)',
  DEPOSITO: 'DEPOSITO (Depósito en ventanilla)',
  OTRO: 'OTRO (Medio personalizado)',
};

const emptyForm = () => ({
  id: '',
  nombre: '',
  codigo: 'YAPE',
  descripcion: '',
  es_efectivo: false,
  requiere_referencia: false,
  comision_porcentaje: '0',
  disponible_en_pos: true,
  disponible_en_tesoreria: true,
  activo: true,
  modo_enrutamiento: 'CUENTA_POR_SUCURSAL',
  cuenta_corporativa_id: '',
  mapeo_sucursales: {},
  celular: '',
  titular: '',
  banco: '',
  cuenta: '',
  cci: '',
  proveedor: '',
  qrPath: null,
});

const getMetodoIcon = (codigo, esEfectivo) => {
  if (esEfectivo || codigo === 'EFECTIVO') {
    return <FaMoneyBillWave size={20} className="text-green-500 shrink-0" />;
  }
  if (['YAPE', 'PLIN'].includes(codigo)) {
    return <FaMobileAlt size={20} className="text-teal-500 shrink-0" />;
  }
  if (['TRANSFERENCIA', 'DEPOSITO'].includes(codigo)) {
    return <FaUniversity size={20} className="text-blue-500 shrink-0" />;
  }
  return <FaCreditCard size={20} className="text-indigo-500 shrink-0" />;
};

const formatAccountShort = (cuenta) => {
  if (!cuenta) return 'Sin cuenta vinculada';
  const tipo = TIPO_CUENTA_LABEL[cuenta.tipo_cuenta] || cuenta.tipo_cuenta;
  const scope = cuenta.es_corporativa ? 'Corporativa' : `Sede ${cuenta.sucursal_id}`;
  return `${cuenta.nombre} (${tipo} · ${scope} · ${formatMoneda(cuenta.saldo_actual, cuenta.moneda)})`;
};

const PasswordModal = ({ onConfirm, onCancel }) => {
  const ds = useDS();
  const { login, user } = useAuth();
  const [pwd, setPwd] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const result = login(user.username, pwd);
    if (result.success) {
      onConfirm();
    } else {
      setError('Contraseña incorrecta. Inténtalo nuevamente.');
    }
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <form onSubmit={handleSubmit} className="w-full max-w-sm">
        <Card variant="raised" className={`flex flex-col gap-4 ${ds.text}`}>
          <div>
            <h3 className="text-lg font-bold text-center">Confirmar Identidad</h3>
            <p className={`text-xs text-center mt-1 ${ds.muted}`}>
              Ingresa tu contraseña para aplicar cambios en el enrutamiento de métodos de pago.
            </p>
          </div>

          <Input
            type="password"
            filled
            autoFocus
            placeholder="Contraseña de acceso"
            value={pwd}
            error={error}
            onChange={(e) => {
              setPwd(e.target.value);
              setError('');
            }}
          />

          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth onClick={onCancel}>
              Cancelar
            </Btn>
            <Btn type="submit" fullWidth>
              Confirmar
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
};

const MetodosPago = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const {
    metodosPago,
    upsertMetodoPago,
    toggleMetodoPagoActivo,
    deleteMetodoPago,
  } = useEmpresa();
  const { cuentasFinancieras } = useFinanzas();

  const canCrear = can('empresa', 'CREAR');
  const canEditar = can('empresa', 'EDITAR');
  const canEliminar = can('empresa', 'ELIMINAR');

  const sucursales = useMemo(() => {
    const all = getBranches();
    return isGlobalScope
      ? all
      : all.filter((b) => String(b.id) === String(effectiveSucursalId));
  }, [isGlobalScope, effectiveSucursalId]);

  const cuentasActivas = useMemo(
    () => cuentasFinancieras.filter((c) => Boolean(c) && c.activa !== false),
    [cuentasFinancieras],
  );

  const cuentasCorporativasActivas = useMemo(
    () => cuentasActivas.filter((c) => c.es_corporativa === true),
    [cuentasActivas],
  );

  const cuentaById = useMemo(
    () => new Map(cuentasFinancieras.map((c) => [String(c.id), c])),
    [cuentasFinancieras],
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [form, setForm] = useState(() => emptyForm());
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [pendingAction, setPendingAction] = useState(null);
  const qrInputRef = useRef(null);

  const openCreateModal = () => {
    if (!canCrear) return;
    setIsCreating(true);
    setFormError('');
    setForm({
      ...emptyForm(),
      id: `mp-${Date.now()}`,
      cuenta_corporativa_id: cuentasCorporativasActivas[0]?.id || '',
    });
    setModalOpen(true);
  };

  const openEditModal = (metodo) => {
    if (!canEditar) return;
    setIsCreating(false);
    setFormError('');
    setForm({
      ...emptyForm(),
      ...metodo,
      comision_porcentaje: String(metodo.comision_porcentaje ?? 0),
      cuenta_corporativa_id: metodo.cuenta_corporativa_id || '',
      mapeo_sucursales: { ...(metodo.mapeo_sucursales || {}) },
    });
    setModalOpen(true);
  };

  const handleToggle = (metodo) => {
    if (!canEditar) return;
    setPendingAction({ type: 'toggle', id: metodo.id, nombre: metodo.nombre });
  };

  const handleDelete = (metodo) => {
    if (!canEliminar || String(metodo.id) === 'cash') return;
    setPendingAction({ type: 'delete', id: metodo.id, nombre: metodo.nombre });
  };

  const handleQrUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setForm((prev) => ({ ...prev, qrPath: reader.result }));
    reader.readAsDataURL(file);
  };

  const handleChangeCodigo = (nuevoCodigo) => {
    const esEfectivo = nuevoCodigo === 'EFECTIVO';
    setForm((prev) => ({
      ...prev,
      codigo: nuevoCodigo,
      es_efectivo: esEfectivo,
      requiere_referencia: esEfectivo ? false : prev.requiere_referencia,
      modo_enrutamiento: esEfectivo
        ? 'CAJA_TURNO_ACTIVA'
        : prev.modo_enrutamiento === 'CAJA_TURNO_ACTIVA'
          ? 'CUENTA_CORPORATIVA'
          : prev.modo_enrutamiento,
    }));
    setFormError('');
  };

  const handleChangeRoutingMode = (modo) => {
    const esEfectivo = modo === 'CAJA_TURNO_ACTIVA';
    setForm((prev) => ({
      ...prev,
      modo_enrutamiento: modo,
      es_efectivo: esEfectivo,
      codigo: esEfectivo ? 'EFECTIVO' : prev.codigo === 'EFECTIVO' ? 'TRANSFERENCIA' : prev.codigo,
      requiere_referencia: esEfectivo ? false : prev.requiere_referencia,
    }));
    setFormError('');
  };

  const handleBranchAccountChange = (sucursalId, cuentaId) => {
    setForm((prev) => {
      const nextMap = { ...(prev.mapeo_sucursales || {}) };
      if (!cuentaId) {
        delete nextMap[String(sucursalId)];
      } else {
        nextMap[String(sucursalId)] = String(cuentaId);
      }
      return { ...prev, mapeo_sucursales: nextMap };
    });
    setFormError('');
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    if (isCreating ? !canCrear : !canEditar) return;

    const cleanNombre = String(form.nombre || '').trim();
    if (!cleanNombre) {
      setFormError('Ingresa el nombre comercial del método de pago.');
      return;
    }

    const comision = parseFloat(form.comision_porcentaje);
    if (!Number.isFinite(comision) || comision < 0 || comision > 100) {
      setFormError('La comisión debe ser un porcentaje válido entre 0 y 100.');
      return;
    }

    if (!form.disponible_en_pos && !form.disponible_en_tesoreria) {
      setFormError('Habilita al menos un alcance operativo (POS o Tesorería).');
      return;
    }

    if (form.modo_enrutamiento === 'CUENTA_CORPORATIVA' && !form.cuenta_corporativa_id) {
      setFormError('Selecciona la cuenta financiera corporativa vinculada.');
      return;
    }

    if (form.modo_enrutamiento === 'CUENTA_POR_SUCURSAL') {
      const tieneAlgunaSede = Object.values(form.mapeo_sucursales || {}).some(Boolean);
      if (!tieneAlgunaSede && !form.cuenta_corporativa_id) {
        setFormError(
          'Asigna al menos una cuenta por sucursal o define una cuenta corporativa de respaldo.',
        );
        return;
      }
    }

    setPendingAction({
      type: 'save',
      payload: {
        ...form,
        nombre: cleanNombre,
        comision_porcentaje: comision,
        cuenta_corporativa_id: form.cuenta_corporativa_id || null,
      },
    });
  };

  const executePendingAction = () => {
    if (!pendingAction) return;
    try {
      if (pendingAction.type === 'toggle') {
        const updated = toggleMetodoPagoActivo(pendingAction.id);
        setFeedback(
          `Método «${pendingAction.nombre}» ${updated?.activo ? 'activado' : 'desactivado'} correctamente.`,
        );
      } else if (pendingAction.type === 'delete') {
        deleteMetodoPago(pendingAction.id);
        setFeedback(`Método «${pendingAction.nombre}» eliminado.`);
      } else if (pendingAction.type === 'save') {
        const saved = upsertMetodoPago(pendingAction.payload);
        setFeedback(`Configuración de «${saved.nombre}» guardada y sincronizada con Tesorería.`);
        setModalOpen(false);
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setPendingAction(null);
    }
  };

  const renderRoutingSummary = (metodo) => {
    if (metodo.modo_enrutamiento === 'CAJA_TURNO_ACTIVA' || metodo.es_efectivo) {
      return (
        <p className={`text-xs ${ds.muted}`}>
          Los cobros ingresan a la <strong>sesión activa de Caja</strong> de cada sede y se consolidan en Tesorería al cierre de turno (sin duplicar efectivo).
        </p>
      );
    }

    if (metodo.modo_enrutamiento === 'CUENTA_CORPORATIVA') {
      const corp = cuentaById.get(String(metodo.cuenta_corporativa_id));
      return (
        <div className="space-y-1 text-xs">
          <span className={`font-semibold uppercase tracking-wider text-[11px] ${ds.muted}`}>
            Cuenta corporativa destino / origen:
          </span>
          <p className={`font-semibold ${corp && corp.activa !== false ? ds.text : 'text-amber-500'}`}>
            {corp ? formatAccountShort(corp) : 'Sin cuenta corporativa activa asignada'}
          </p>
        </div>
      );
    }

    const fallbackCorp = metodo.cuenta_corporativa_id
      ? cuentaById.get(String(metodo.cuenta_corporativa_id))
      : null;

    return (
      <div className="space-y-1.5 text-xs">
        <span className={`font-semibold uppercase tracking-wider text-[11px] ${ds.muted}`}>
          Cuentas asignadas por sede:
        </span>
        <div className="space-y-1">
          {sucursales.map((suc) => {
            const resolved = resolveAccountForPaymentMethod(
              metodo,
              suc.id,
              cuentasFinancieras,
            );
            const isDirectMap = Boolean(metodo.mapeo_sucursales?.[String(suc.id)]);
            return (
              <div key={suc.id} className="flex items-center justify-between gap-2">
                <span className={ds.muted}>{suc.nombre || suc.nombreComercial}:</span>
                <span className={`font-semibold text-right ${resolved ? ds.text : 'text-amber-500'}`}>
                  {resolved
                    ? `${resolved.nombre}${!isDirectMap && resolved.es_corporativa ? ' (Respaldo corp.)' : ''}`
                    : 'Sin cuenta'}
                </span>
              </div>
            );
          })}
        </div>
        {fallbackCorp && (
          <p className={`text-[11px] pt-1 border-t ${ds.divider} ${ds.muted}`}>
            Respaldo corporativo: <strong>{fallbackCorp.nombre}</strong>
          </p>
        )}
      </div>
    );
  };

  const isDigitalForm = ['YAPE', 'PLIN'].includes(form.codigo);

  return (
    <div className={`flex flex-col min-h-full -m-6 ${ds.pageBg} ${ds.text}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          canCrear && (
            <Btn size="sm" leftIcon={<FaPlus size={11} />} onClick={openCreateModal}>
              Nuevo método de pago
            </Btn>
          )
        }
      />

      <div className="flex-1 flex flex-col gap-6 px-6 md:px-10 py-6 max-w-6xl mx-auto w-full">
        <div className={`flex flex-wrap items-center justify-between gap-3 pb-3 border-b ${ds.divider}`}>
          <div className="flex items-center gap-2.5">
            <FaCreditCard className="text-yellow-500" size={18} />
            <div>
              <h1 className="font-extrabold text-base md:text-lg uppercase tracking-wider">
                Métodos de Pago y Enrutamiento Financiero
              </h1>
              <p className={`text-xs ${ds.muted}`}>
                Conecta los medios de cobro del POS y Tesorería con tus cuentas por sucursal o corporativas
              </p>
            </div>
          </div>
          <Badge color="teal" size="md">
            {metodosPago.filter((m) => m.activo).length} activos de {metodosPago.length}
          </Badge>
        </div>

        {feedback && (
          <div className="rounded-xl border border-green-500/30 bg-green-500/10 px-4 py-2.5 text-xs font-semibold text-green-500 flex items-center justify-between gap-2">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback('')} className="hover:opacity-70">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {metodosPago.length === 0 ? (
          <EmptyState
            icon={<FaCreditCard />}
            title="Sin métodos de pago configurados"
            message="Registra al menos un método de cobro para habilitar ventas y tesorería."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {metodosPago.map((metodo) => {
              const routingMeta =
                ROUTING_BADGE[metodo.modo_enrutamiento] || ROUTING_BADGE.CUENTA_CORPORATIVA;
              const isSystemCash = String(metodo.id) === 'cash';

              return (
                <Card
                  key={metodo.id}
                  variant="raised"
                  padding="md"
                  className={`flex flex-col justify-between gap-4 transition-opacity ${
                    !metodo.activo ? 'opacity-65' : ''
                  }`}
                >
                  <div className="space-y-3">
                    {/* Cabecera de tarjeta */}
                    <div className={`flex items-start justify-between gap-3 pb-3 border-b ${ds.divider}`}>
                      <div className="flex items-center gap-2.5">
                        {getMetodoIcon(metodo.codigo, metodo.es_efectivo)}
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-bold text-base">{metodo.nombre}</h2>
                            <span className={`text-[11px] font-mono ${ds.muted}`}>
                              [{metodo.codigo}]
                            </span>
                          </div>
                          {metodo.descripcion && (
                            <p className={`text-xs mt-0.5 ${ds.muted}`}>{metodo.descripcion}</p>
                          )}
                        </div>
                      </div>

                      {canEditar ? (
                        <button
                          type="button"
                          onClick={() => handleToggle(metodo)}
                          className={`px-3 py-1 text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
                            metodo.activo
                              ? 'bg-green-500/15 text-green-500 hover:bg-green-500/25'
                              : 'bg-red-500/15 text-red-400 hover:bg-red-500/25'
                          }`}
                        >
                          {metodo.activo ? (
                            <>
                              <FaCheckCircle size={11} /> Activo
                            </>
                          ) : (
                            <>
                              <FaTimesCircle size={11} /> Inactivo
                            </>
                          )}
                        </button>
                      ) : (
                        <Badge color={metodo.activo ? 'green' : 'red'} dot>
                          {metodo.activo ? 'Activo' : 'Inactivo'}
                        </Badge>
                      )}
                    </div>

                    {/* Badges de Enrutamiento, Referencia, Comisión y Alcance */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge color={routingMeta.color} dot>
                        {routingMeta.label}
                      </Badge>
                      <Badge color={metodo.requiere_referencia ? 'amber' : 'gray'}>
                        {metodo.requiere_referencia ? 'Exige N° Referencia' : 'Ref. Opcional'}
                      </Badge>
                      <Badge color={metodo.comision_porcentaje > 0 ? 'amber' : 'gray'}>
                        Comisión: {Number(metodo.comision_porcentaje || 0).toFixed(2)}%
                      </Badge>
                      {metodo.disponible_en_pos && <Badge color="teal">POS</Badge>}
                      {metodo.disponible_en_tesoreria && <Badge color="indigo">Tesorería</Badge>}
                      {metodo.qrPath && (
                        <Badge color="green">
                          <FaQrcode size={10} /> QR Activo
                        </Badge>
                      )}
                    </div>

                    {/* Detalle de cuenta vinculada */}
                    <div className={`rounded-xl border p-3.5 ${ds.cardFlat}`}>
                      {renderRoutingSummary(metodo)}
                    </div>
                  </div>

                  {/* Acciones protegidas por RBAC */}
                  {(canEditar || canEliminar) && (
                    <div className={`flex items-center justify-end gap-2 pt-3 border-t ${ds.divider}`}>
                      {canEliminar && !isSystemCash && (
                        <Btn
                          type="button"
                          size="sm"
                          variant="ghost"
                          leftIcon={<FaTrash size={11} />}
                          onClick={() => handleDelete(metodo)}
                          className="text-red-400 hover:text-red-500"
                        >
                          Eliminar
                        </Btn>
                      )}
                      {canEditar && (
                        <Btn
                          type="button"
                          size="sm"
                          variant="secondary"
                          leftIcon={<FaPencilAlt size={11} />}
                          onClick={() => openEditModal(metodo)}
                        >
                          Configurar enrutamiento
                        </Btn>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Crear / Editar Método de Pago */}
      {modalOpen && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <form onSubmit={handleSubmitForm} noValidate className="w-full max-w-2xl">
            <Card
              variant="raised"
              padding="md"
              className={`flex flex-col gap-4 max-h-[90vh] overflow-y-auto ${ds.text}`}
            >
              <div className={`flex items-center justify-between gap-3 pb-3 border-b ${ds.divider}`}>
                <div className="flex items-center gap-2.5">
                  {getMetodoIcon(form.codigo, form.es_efectivo)}
                  <div>
                    <h3 className="text-base font-extrabold">
                      {isCreating ? 'Nuevo Método de Pago' : `Configurar ${form.nombre}`}
                    </h3>
                    <p className={`text-xs ${ds.muted}`}>
                      Define el alcance operativo y la cuenta financiera destino/origen
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Cerrar modal"
                  className={`p-1.5 rounded-lg hover:opacity-75 ${ds.muted}`}
                >
                  <FaTimes size={16} />
                </button>
              </div>

              {formError && (
                <p role="alert" className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3.5 py-2.5">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Input
                  label="Nombre del método"
                  filled
                  value={form.nombre}
                  disabled={String(form.id) === 'cash'}
                  placeholder="Ej. Yape Empresarial, POS Izipay…"
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, nombre: e.target.value }));
                    setFormError('');
                  }}
                />

                <div className="flex flex-col gap-1">
                  <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                    Código estándar
                  </label>
                  <select
                    value={form.codigo}
                    disabled={String(form.id) === 'cash'}
                    onChange={(e) => handleChangeCodigo(e.target.value)}
                    className={selectCls(ds)}
                  >
                    {CODIGOS_METODO_PAGO.map((cod) => (
                      <option key={cod} value={cod}>
                        {CODIGO_LABELS[cod] || cod}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <Input
                    label="Descripción breve"
                    filled
                    value={form.descripcion || ''}
                    placeholder="Instrucción o referencia visible para caja y finanzas"
                    onChange={(e) => setForm((prev) => ({ ...prev, descripcion: e.target.value }))}
                  />
                </div>
                <Input
                  label="Comisión (%)"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  filled
                  disabled={form.es_efectivo}
                  value={form.comision_porcentaje}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, comision_porcentaje: e.target.value }));
                    setFormError('');
                  }}
                />
              </div>

              {/* Toggles de reglas y alcance */}
              <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border p-3.5 ${ds.cardFlat}`}>
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.disponible_en_pos)}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, disponible_en_pos: e.target.checked }))
                    }
                    className="w-4 h-4 accent-yellow-500"
                  />
                  Disponible en POS (Ventas)
                </label>

                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.disponible_en_tesoreria)}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, disponible_en_tesoreria: e.target.checked }))
                    }
                    className="w-4 h-4 accent-yellow-500"
                  />
                  Disponible en Tesorería
                </label>

                <label
                  className={`flex items-center gap-2 text-xs font-semibold ${
                    form.es_efectivo ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={form.es_efectivo}
                    checked={Boolean(form.requiere_referencia)}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, requiere_referencia: e.target.checked }))
                    }
                    className="w-4 h-4 accent-yellow-500"
                  />
                  Exigir N° de operación
                </label>
              </div>

              {/* Modo de Enrutamiento Financiero */}
              <div className="space-y-3">
                <div className="flex flex-col gap-1">
                  <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                    Modo de Enrutamiento hacia Cuentas Financieras
                  </label>
                  <select
                    aria-label="Modo de enrutamiento"
                    value={form.modo_enrutamiento}
                    disabled={String(form.id) === 'cash'}
                    onChange={(e) => handleChangeRoutingMode(e.target.value)}
                    className={selectCls(ds)}
                  >
                    <option value="CAJA_TURNO_ACTIVA">
                      CAJA_TURNO_ACTIVA — Ingresa al turno activo de Caja (Efectivo)
                    </option>
                    <option value="CUENTA_CORPORATIVA">
                      CUENTA_CORPORATIVA — Enruta siempre a una Cuenta Corporativa única
                    </option>
                    <option value="CUENTA_POR_SUCURSAL">
                      CUENTA_POR_SUCURSAL — Enruta a la cuenta asignada según cada Sucursal
                    </option>
                  </select>
                </div>

                {/* Panel 1: CAJA_TURNO_ACTIVA */}
                {form.modo_enrutamiento === 'CAJA_TURNO_ACTIVA' && (
                  <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-3.5 text-xs space-y-1">
                    <p className="font-bold text-green-500">
                      Flujo de Efectivo Protegido contra Duplicidad
                    </p>
                    <p className={ds.muted}>
                      Los cobros realizados en POS con este método ingresan primero a la{' '}
                      <strong>sesión de caja activa de la sede</strong> y recién impactan{' '}
                      <code>cuentasFinancieras</code> al ejecutar el arqueo y depósito de cierre de turno.
                    </p>
                  </div>
                )}

                {/* Panel 2: CUENTA_CORPORATIVA */}
                {form.modo_enrutamiento === 'CUENTA_CORPORATIVA' && (
                  <div className={`rounded-xl border p-3.5 space-y-2 ${ds.cardFlat}`}>
                    <label className={`text-xs font-semibold uppercase tracking-wider block ${ds.muted}`}>
                      Cuenta Financiera Corporativa Activa
                    </label>
                    <select
                      aria-label="Cuenta corporativa destino"
                      value={form.cuenta_corporativa_id || ''}
                      onChange={(e) => {
                        setForm((prev) => ({ ...prev, cuenta_corporativa_id: e.target.value }));
                        setFormError('');
                      }}
                      className={selectCls(ds)}
                    >
                      <option value="">Selecciona una cuenta corporativa…</option>
                      {cuentasCorporativasActivas.map((c) => (
                        <option key={c.id} value={c.id}>
                          {formatAccountShort(c)}
                        </option>
                      ))}
                    </select>
                    {cuentasCorporativasActivas.length === 0 && (
                      <p className="text-xs text-amber-500">
                        No existen cuentas activas con <code>es_corporativa = true</code>. Crea una desde Tesorería → Cuentas y Bancos.
                      </p>
                    )}
                  </div>
                )}

                {/* Panel 3: CUENTA_POR_SUCURSAL */}
                {form.modo_enrutamiento === 'CUENTA_POR_SUCURSAL' && (
                  <div className={`rounded-xl border p-3.5 space-y-3 ${ds.cardFlat}`}>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider">
                        Matriz de Cuentas por Sucursal
                      </p>
                      <p className={`text-[11px] mt-0.5 ${ds.muted}`}>
                        Asigna la cuenta recaudadora/pagadora específica de cada sede (o una corporativa como respaldo).
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      {sucursales.map((suc) => {
                        const opcionesSede = cuentasActivas.filter(
                          (c) =>
                            String(c.sucursal_id) === String(suc.id) || c.es_corporativa === true,
                        );
                        const valorActual = form.mapeo_sucursales?.[String(suc.id)] || '';
                        return (
                          <div
                            key={suc.id}
                            className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2"
                          >
                            <div className="sm:col-span-4">
                              <span className="text-xs font-bold block">
                                {suc.nombre || suc.nombreComercial}
                              </span>
                              {suc.ciudad && (
                                <span className={`text-[11px] ${ds.muted}`}>{suc.ciudad}</span>
                              )}
                            </div>
                            <div className="sm:col-span-8">
                              <select
                                aria-label={`Cuenta para ${suc.nombre || suc.id}`}
                                value={valorActual}
                                onChange={(e) =>
                                  handleBranchAccountChange(suc.id, e.target.value)
                                }
                                className={selectCls(ds)}
                              >
                                <option value="">Usar respaldo corporativo / Sin asignar</option>
                                {opcionesSede.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {formatAccountShort(c)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className={`pt-2.5 border-t ${ds.divider}`}>
                      <label className={`text-xs font-semibold uppercase tracking-wider block mb-1 ${ds.muted}`}>
                        Cuenta Corporativa de Respaldo (Fallback para sedes sin cuenta propia)
                      </label>
                      <select
                        aria-label="Cuenta corporativa de respaldo"
                        value={form.cuenta_corporativa_id || ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, cuenta_corporativa_id: e.target.value }))
                        }
                        className={selectCls(ds)}
                      >
                        <option value="">Sin cuenta de respaldo</option>
                        {cuentasCorporativasActivas.map((c) => (
                          <option key={c.id} value={c.id}>
                            {formatAccountShort(c)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Carga opcional de QR para billeteras digitales */}
              {isDigitalForm && (
                <div className={`rounded-xl border p-3.5 flex flex-wrap items-center gap-4 ${ds.cardFlat}`}>
                  <div className="w-16 h-16 rounded-xl border border-dashed border-gray-500 flex items-center justify-center overflow-hidden bg-white shrink-0">
                    {form.qrPath ? (
                      <img src={form.qrPath} alt="QR de cobro" className="w-full h-full object-contain" />
                    ) : (
                      <FaQrcode size={22} className="text-gray-400" />
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5 flex-1 min-w-[200px]">
                    <span className="text-xs font-bold">Imagen QR para POS / Proformas</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Btn
                        type="button"
                        size="sm"
                        variant="secondary"
                        leftIcon={<FaUpload size={10} />}
                        onClick={() => qrInputRef.current?.click()}
                      >
                        Subir QR (PNG/JPG)
                      </Btn>
                      {form.qrPath && (
                        <Btn
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setForm((prev) => ({ ...prev, qrPath: null }))}
                          className="text-red-400"
                        >
                          Quitar QR
                        </Btn>
                      )}
                      <input
                        ref={qrInputRef}
                        type="file"
                        accept="image/png,image/jpeg"
                        onChange={handleQrUpload}
                        className="hidden"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className={`flex justify-end gap-3 pt-3 border-t ${ds.divider}`}>
                <Btn type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancelar
                </Btn>
                <Btn type="submit" leftIcon={<FaSave size={12} />}>
                  Guardar Configuración
                </Btn>
              </div>
            </Card>
          </form>
        </div>
      )}

      {pendingAction && (
        <PasswordModal
          onConfirm={executePendingAction}
          onCancel={() => setPendingAction(null)}
        />
      )}
    </div>
  );
};

export default MetodosPago;
