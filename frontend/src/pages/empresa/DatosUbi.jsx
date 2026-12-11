import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useEmpresa } from '../../context/EmpresaContext';
import { useDS } from '../../hooks/useDS';
import { isApiEnabled } from '../../services/apiClient';
import { formatApiError } from '../../services/iamService';
import {
  FaPencilAlt, FaSave, FaTimes, FaBuilding, FaImage, FaUpload,
  FaEye, FaEyeSlash, FaCloudUploadAlt, FaKey, FaLink,
} from 'react-icons/fa';
import PageHeader from '../../components/ui/PageHeader';
import RefreshButton from '../../components/ui/RefreshButton';
import Card from '../../components/ui/Card';
import Input from '../../components/ui/Input';
import Badge from '../../components/ui/Badge';
import Btn from '../../components/ui/Btn';
import { usePermission } from '../../hooks/usePermission';
import { logAuditAction } from '../../data/simulatedAudit';

/* ─────────────────────────────────────────────────────────
   CONSTANTS & NORMALIZER (Nubefact API JSON V1)
   ───────────────────────────────────────────────────────── */
const DOC_LENGTHS = { DNI: 8, CE: 9, RUC: 11 };

const BILLING_MODES = [
  { value: 'INTERNO_PRE_FORMALIZACION', label: 'INTERNO_PRE_FORMALIZACION · Nota de Venta (NV01)' },
  { value: 'HIBRIDO_MANUAL_SOL',        label: 'HIBRIDO_MANUAL_SOL · Notas de Venta + Portal SOL Manual (Costo S/ 0)' },
  { value: 'NUBEFACT_DEMO',             label: 'NUBEFACT_DEMO · Entorno Demo / Pruebas PSE' },
  { value: 'NUBEFACT_PRODUCCION',       label: 'NUBEFACT_PRODUCCION · Producción Oficial SUNAT' },
];

const PDF_FORMATS = [
  { value: 'TICKET', label: 'TICKET · Térmica 80mm' },
  { value: 'A4',     label: 'A4 · Hoja Completa' },
  { value: 'A5',     label: 'A5 · Media Hoja' },
];

const normalizeBillingMode = (mode) => {
  if (mode === 'SUNAT_BETA') return 'NUBEFACT_DEMO';
  if (mode === 'SUNAT_PRODUCCION') return 'NUBEFACT_PRODUCCION';
  if (['INTERNO_PRE_FORMALIZACION', 'HIBRIDO_MANUAL_SOL', 'NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(mode)) return mode;
  return 'INTERNO_PRE_FORMALIZACION';
};

const normalizeEmpresaForm = (empresa = {}) => ({
  ...empresa,
  modo_facturacion: normalizeBillingMode(empresa.modo_facturacion),
  nubefact_ruta_api: empresa.nubefact_ruta_api ?? '',
  nubefact_token: empresa.nubefact_token ?? '',
  formato_de_pdf: ['TICKET', 'A4', 'A5'].includes(empresa.formato_de_pdf) ? empresa.formato_de_pdf : 'TICKET',
  enviar_automaticamente_a_la_sunat: empresa.enviar_automaticamente_a_la_sunat ?? true,
  enviar_automaticamente_al_cliente: empresa.enviar_automaticamente_al_cliente ?? false,
});

/* ─────────────────────────────────────────────────────────
   VALIDATORS
   ───────────────────────────────────────────────────────── */
const validators = {
  razonSocial: v => {
    if (!v || v.trim().length < 3) return 'La razón social debe tener al menos 3 caracteres.';
    if (v.trim().length > 60) return 'Máximo 60 caracteres.';
    return '';
  },
  nombreComercial: v => {
    if (!v || v.trim().length < 2) return 'El nombre comercial debe tener al menos 2 caracteres.';
    if (v.trim().length > 60) return 'Máximo 60 caracteres.';
    return '';
  },
  tipoDocumento: v => (!v) ? 'Selecciona el tipo de documento.' : '',
  ruc: (v, form) => {
    const trimmed = String(v || '').trim();
    if (!trimmed) return 'El número de documento es obligatorio.';
    if (form.tipoDocumento === 'CE') {
      if (!/^[A-Za-z0-9]{9}$/.test(trimmed)) return 'El CE debe tener 9 caracteres alfanuméricos.';
      return '';
    }
    if (!/^\d+$/.test(trimmed)) return 'El número de documento solo acepta dígitos.';
    const expected = DOC_LENGTHS[form.tipoDocumento];
    if (expected && trimmed.length !== expected) return `El ${form.tipoDocumento} debe tener ${expected} dígitos.`;
    return '';
  },
  distrito: v => {
    if (!v || v.trim() === '') return 'El distrito es obligatorio.';
    if (/\d/.test(v))          return 'El distrito no debe contener números.';
    if (v.trim().length > 30)  return 'Máximo 30 caracteres.';
    return '';
  },
  ciudad: v => {
    if (!v || v.trim() === '') return 'La ciudad es obligatoria.';
    if (/\d/.test(v))          return 'La ciudad no debe contener números.';
    if (v.trim().length > 30)  return 'Máximo 30 caracteres.';
    return '';
  },
  direccion: v => {
    if (!v || v.trim().length < 5) return 'La dirección debe tener al menos 5 caracteres.';
    if (v.trim().length > 100) return 'Máximo 100 caracteres.';
    return '';
  },
  telefono: v => {
    if (!v || v.trim() === '') return 'El teléfono es obligatorio.';
    if (!/^\d{9}$/.test(v.trim())) return 'El teléfono debe tener exactamente 9 dígitos numéricos.';
    return '';
  },
  codigoEstablecimiento: v => {
    if (!v || v.trim() === '') return 'El código de establecimiento es obligatorio.';
    if (!/^\d{4}$/.test(v.trim())) return 'El código de establecimiento debe tener exactamente 4 dígitos numéricos.';
    return '';
  },
  ubigeo: v => {
    if (!v || v.trim() === '') return 'El UBIGEO es obligatorio.';
    if (!/^\d{6}$/.test(v.trim())) return 'El UBIGEO debe tener exactamente 6 dígitos numéricos.';
    return '';
  },
  email: v => {
    if (!v || v.trim() === '') return 'El email es obligatorio.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Ingresa un email válido.';
    if (v.trim().length > 50) return 'Máximo 50 caracteres.';
    return '';
  },
  encargado: v => {
    if (v && v.trim().length > 40) return 'Máximo 40 caracteres.';
    return '';
  },
  igv: v => {
    if (v === undefined || v === null || String(v).trim() === '') return 'El IGV es obligatorio.';
    const num = parseFloat(v);
    if (isNaN(num) || num < 0 || num > 100) return 'El IGV debe ser un número entre 0 y 100.';
    return '';
  },
  nubefact_ruta_api: (v, form) => {
    const isNubefact = ['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(form.modo_facturacion);
    const trimmed = (v || '').trim();
    if (!isNubefact && !trimmed) return '';
    if (!trimmed) return 'La Ruta API de Nubefact es obligatoria para el modo seleccionado.';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return 'La Ruta API debe iniciar con https://';
    } catch {
      return 'Ingresa una URL válida de Nubefact (ej. https://api.nubefact.com/api/v1/...).';
    }
    return '';
  },
  nubefact_token: (v, form) => {
    const isNubefact = ['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(form.modo_facturacion);
    const trimmed = (v || '').trim();
    if (!isNubefact && !trimmed) return '';
    if (!trimmed && isApiEnabled() && form.tiene_nubefact_token) return '';
    if (!trimmed) return 'El Token de Autorización de Nubefact es obligatorio.';
    if (trimmed.length < 8) return 'El Token de Autorización parece incompleto (mínimo 8 caracteres).';
    return '';
  },
};

const REQUIRED_FIELDS = [
  'razonSocial', 'nombreComercial', 'tipoDocumento', 'ruc',
  'distrito', 'ciudad', 'direccion',
  'telefono', 'codigoEstablecimiento', 'ubigeo', 'email', 'igv',
];

function validateAll(form) {
  const errs = {};
  REQUIRED_FIELDS.forEach(key => {
    const fn = validators[key];
    if (fn) {
      const msg = fn(form[key], form);
      if (msg) errs[key] = msg;
    }
  });
  const encMsg = validators.encargado(form.encargado, form);
  if (encMsg) errs.encargado = encMsg;

  const rutaMsg = validators.nubefact_ruta_api(form.nubefact_ruta_api, form);
  if (rutaMsg) errs.nubefact_ruta_api = rutaMsg;

  const tokenMsg = validators.nubefact_token(form.nubefact_token, form);
  if (tokenMsg) errs.nubefact_token = tokenMsg;

  if (form.modo_facturacion === 'HIBRIDO_MANUAL_SOL' && form.tipoDocumento !== 'RUC') {
    errs.tipoDocumento = 'En modo HIBRIDO_MANUAL_SOL la empresa debe estar identificada con RUC (11 dígitos) para emitir en SUNAT Portal SOL.';
  }
  if (['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(form.modo_facturacion) && form.tipoDocumento !== 'RUC') {
    errs.tipoDocumento = 'Para emitir CPE vía Nubefact la empresa debe estar identificada con RUC (11 dígitos).';
  }
  return errs;
}

/* ─────────────────────────────────────────────────────────
   SUB-COMPONENTS (useDS homologated)
   ───────────────────────────────────────────────────────── */
// eslint-disable-next-line no-unused-vars
const SectionTitle = ({ icon: Icon, title, ds, right }) => (
  <div className={`flex flex-wrap items-center justify-between gap-2 mb-4 pb-2.5 border-b ${ds.divider} ${ds.text}`}>
    <div className="flex items-center gap-2">
      <Icon className="text-yellow-500 shrink-0" />
      <h2 className="font-bold text-sm md:text-base uppercase tracking-wider">{title}</h2>
    </div>
    {right && <div className="flex items-center gap-2 flex-wrap">{right}</div>}
  </div>
);

const Field = ({
  label, name, value, editing, onChange, type = 'text',
  textarea, ds, required, error, onKeyDown, maxLength, step, min, max,
}) => (
  <div className="flex flex-col gap-1">
    <label className={`text-xs uppercase tracking-wider font-semibold ${ds.muted}`}>
      {label}
      {required && <span className="text-red-400 ml-1">*</span>}
    </label>
    {editing ? (
      <Input
        as={textarea ? 'textarea' : 'input'}
        filled
        type={textarea ? undefined : type}
        rows={textarea ? 2 : undefined}
        name={name}
        value={value ?? ''}
        onChange={onChange}
        onKeyDown={onKeyDown}
        maxLength={maxLength}
        step={step}
        min={min}
        max={max}
        error={error}
        className={error ? 'border-red-500 focus:border-red-500' : ''}
      />
    ) : (
      <p className={`text-sm font-medium ${ds.text}`}>{value || '—'}</p>
    )}
  </div>
);

const DocField = ({ form, editing, onChange, errors, ds }) => {
  const DOC_OPTIONS = [
    { value: 'DNI', label: 'DNI – Persona Natural' },
    { value: 'CE',  label: 'CE – Carné de Extranjería' },
    { value: 'RUC', label: 'RUC – Registro Único de Contribuyentes' },
  ];

  const docOption = DOC_OPTIONS.find(o => o.value === form.tipoDocumento);

  return (
    <div className="flex flex-col gap-2 md:col-span-2">
      <label className={`text-xs uppercase tracking-wider font-semibold ${ds.muted}`}>
        Tipo de Documento / Número
        <span className="text-red-400 ml-1">*</span>
      </label>

      {editing ? (
        <>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="sm:w-72 shrink-0">
              <Input
                as="select"
                filled
                name="tipoDocumento"
                value={form.tipoDocumento ?? ''}
                onChange={onChange}
                className={errors.tipoDocumento ? 'border-red-500 focus:border-red-500' : ''}
              >
                <option value="">Seleccionar tipo…</option>
                {DOC_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Input>
            </div>

            <div className="flex-1">
              <Input
                filled
                type="text"
                name="ruc"
                value={form.ruc ?? ''}
                onChange={e => {
                  const clean = form.tipoDocumento === 'CE'
                    ? e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
                    : e.target.value.replace(/\D/g, '');
                  onChange({ target: { name: 'ruc', value: clean } });
                }}
                placeholder={
                  DOC_LENGTHS[form.tipoDocumento]
                    ? `${DOC_LENGTHS[form.tipoDocumento]} dígitos`
                    : 'Número de documento'
                }
                maxLength={DOC_LENGTHS[form.tipoDocumento] || 11}
                className={errors.ruc ? 'border-red-500 focus:border-red-500' : ''}
              />
            </div>
          </div>

          {errors.tipoDocumento && <p className="text-xs text-red-400">{errors.tipoDocumento}</p>}
          {errors.ruc           && <p className="text-xs text-red-400">{errors.ruc}</p>}
        </>
      ) : (
        <p className={`text-sm font-medium ${ds.text}`}>
          {docOption ? <span className="font-bold text-yellow-500 mr-1">[{docOption.value}]</span> : null}
          {form.ruc || '—'}
        </p>
      )}
    </div>
  );
};

const ToggleOption = ({ label, description, checked, disabled, onChange, ds }) => (
  <div
    className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 transition-colors ${ds.cardFlat} ${disabled ? 'opacity-80' : ''}`}
  >
    <div className="min-w-0">
      <p className={`text-sm font-semibold ${ds.text}`}>{label}</p>
      {description && <p className={`text-xs mt-0.5 ${ds.muted}`}>{description}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-500 ${
        checked ? 'bg-yellow-500' : ds.isDark ? 'bg-gray-600' : 'bg-gray-300'
      } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  </div>
);

const ConfirmModal = ({ onConfirm, onCancel, ds }) => (
  <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
    <Card variant="raised" padding="lg" className={`w-full max-w-sm flex flex-col items-center gap-6 ${ds.text}`}>
      <div className="w-14 h-14 rounded-full bg-yellow-500/20 flex items-center justify-center">
        <FaSave className="text-yellow-500 text-2xl" />
      </div>
      <div className="text-center">
        <h3 className="text-lg font-bold mb-1">¿Estás seguro de los cambios?</h3>
        <p className={`text-sm ${ds.muted}`}>
          Esta acción actualizará los datos fiscales y de Nubefact de la empresa. A continuación deberás confirmar con tu clave.
        </p>
      </div>
      <div className="flex gap-3 w-full">
        <Btn variant="secondary" fullWidth onClick={onCancel}>Cancelar</Btn>
        <Btn
          variant="primary"
          fullWidth
          onClick={onConfirm}
          className="!bg-yellow-500 hover:!bg-yellow-400 !text-black font-bold"
        >
          Continuar
        </Btn>
      </div>
    </Card>
  </div>
);

const PasswordModal = ({ onConfirm, onCancel, ds }) => {
  const [pwd, setPwd]     = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const { verifyPasswordAsync } = useAuth();

  const handleSubmit = async e => {
    e.preventDefault();
    setChecking(true);
    try {
      const ok = await verifyPasswordAsync(pwd);
      if (ok) { await onConfirm(); }
      else { setError('Contraseña incorrecta. Inténtalo nuevamente.'); }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <Card variant="raised" padding="lg" className={`w-full max-w-sm flex flex-col gap-5 ${ds.text}`}>
        <h3 className="text-lg font-bold text-center">Confirmar identidad</h3>
        <p className={`text-sm text-center ${ds.muted}`}>
          Ingresa tu contraseña para aplicar los cambios.
        </p>
        {error && <p className="text-red-400 text-sm text-center bg-red-500/10 py-2 rounded-xl">{error}</p>}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            filled
            type="password"
            value={pwd}
            onChange={e => { setPwd(e.target.value); setError(''); }}
            placeholder="Contraseña"
            autoFocus
          />
          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth onClick={onCancel}>Cancelar</Btn>
            <Btn
              type="submit"
              variant="primary"
              fullWidth
              disabled={checking}
              className="!bg-green-600 hover:!bg-green-500 !text-white font-bold"
            >
              {checking ? 'Guardando…' : 'Confirmar'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

/* ─────────────────────────────────────────────────────────
   MAIN COMPONENT
   ───────────────────────────────────────────────────────── */
const DatosUbi = () => {
  const ds = useDS();
  const { can } = usePermission();
  const { user } = useAuth();
  const { empresa, refreshEmpresa, updateEmpresa } = useEmpresa();
  const navigate = useNavigate();

  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [editing, setEditing]                 = useState(false);
  const [draftForm, setDraftForm]             = useState(() => normalizeEmpresaForm(empresa));
  const form = editing ? draftForm : normalizeEmpresaForm(empresa);
  const setForm = setDraftForm;
  const [errors, setErrors]                   = useState({});
  const [apiBanner, setApiBanner]             = useState(null);
  const [showConfirm, setShowConfirm]         = useState(false);
  const [showPassword, setShowPassword]       = useState(false);
  const [showNubefactToken, setShowNubefactToken] = useState(false);

  const logoInputRef = useRef(null);

  const handleChange = e => {
    const { name, value } = e.target;
    const nextForm = name === 'tipoDocumento' && DOC_LENGTHS[value]
      ? { ...form, [name]: value, ruc: String(form.ruc || '').slice(0, DOC_LENGTHS[value]) }
      : { ...form, [name]: value };
    setForm(nextForm);
    const fn = validators[name];
    if (fn) {
      const msg = fn(value, nextForm);
      setErrors(prev => ({
        ...prev,
        [name]: msg,
        ...(name === 'tipoDocumento' ? { ruc: validators.ruc(nextForm.ruc, nextForm) } : {}),
      }));
    }
  };

  const handleBillingModeChange = e => {
    const nextMode = e.target.value;
    const nextForm = { ...form, modo_facturacion: nextMode };
    const isNubefact = ['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(nextMode);
    setForm(nextForm);
    setErrors(prev => ({
      ...prev,
      nubefact_ruta_api: !isNubefact ? '' : prev.nubefact_ruta_api,
      nubefact_token: !isNubefact ? '' : prev.nubefact_token,
      tipoDocumento: nextMode === 'INTERNO_PRE_FORMALIZACION' ? '' : prev.tipoDocumento,
    }));
  };

  const handleLogoUpload = e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setForm(prev => ({ ...prev, logoPath: reader.result }));
    reader.readAsDataURL(file);
  };

  const onlyDigitsKey = e => {
    if (!/[\d\s\-+()\backspace]/.test(e.key) && e.key.length === 1) e.preventDefault();
  };

  const noDigitsKey = e => {
    if (/\d/.test(e.key)) e.preventDefault();
  };

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    setApiBanner(null);
    try {
      await refreshEmpresa();
    } catch (err) {
      setApiBanner({ type: 'error', message: formatApiError(err, 'No se pudieron sincronizar los datos de la empresa.') });
    } finally {
      setManualRefreshing(false);
    }
  };

  const handleSaveClick = () => {
    if (!can('empresa', 'EDITAR')) return;
    const errs = validateAll(form);
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setShowConfirm(true);
    }
  };

  const handleConfirmed = () => {
    setShowConfirm(false);
    setShowPassword(true);
  };

  const handlePasswordConfirmed = async () => {
    if (!can('empresa', 'EDITAR_DATOS_UBI')) return;
    setApiBanner(null);
    const cleanPayload = {
      ...form,
      modo_facturacion: normalizeBillingMode(form.modo_facturacion),
      nubefact_ruta_api: (form.nubefact_ruta_api || '').trim(),
      nubefact_token: (form.nubefact_token || '').trim(),
      formato_de_pdf: ['TICKET', 'A4', 'A5'].includes(form.formato_de_pdf) ? form.formato_de_pdf : 'TICKET',
      enviar_automaticamente_a_la_sunat: Boolean(form.enviar_automaticamente_a_la_sunat),
      enviar_automaticamente_al_cliente: Boolean(form.enviar_automaticamente_al_cliente),
    };

    try {
      const saved = await updateEmpresa(cleanPayload);
      if (!isApiEnabled()) {
        try {
          const rawBranches = JSON.parse(localStorage.getItem('ersoft_sucursales') || '[]');
          if (Array.isArray(rawBranches) && rawBranches.length > 0) {
            const syncedBranches = rawBranches.map((b) => (
              b.id === '1' || b.es_principal
                ? {
                    ...b,
                    direccion: cleanPayload.direccion,
                    distrito: cleanPayload.distrito,
                    ciudad: cleanPayload.ciudad,
                    ubigeo: cleanPayload.ubigeo,
                    telefono: cleanPayload.telefono,
                    email: cleanPayload.email,
                    encargado: cleanPayload.encargado,
                    codigoEstablecimiento: cleanPayload.codigoEstablecimiento,
                    limiteCajasSimultaneas: cleanPayload.limiteCajasSimultaneas ?? b.limiteCajasSimultaneas,
                  }
                : b
            ));
            localStorage.setItem('ersoft_sucursales', JSON.stringify(syncedBranches));
          }
        } catch {
          // ignore local branch sync errors
        }
        const redact = (obj) => ({
          ...obj,
          nubefact_token: obj?.nubefact_token ? '••••••••' : '',
        });
        logAuditAction({
          usuario: user?.name || 'Sistema',
          sucursalId: user?.sucursal_id ?? user?.sucursalId ?? '1',
          modulo: 'EMPRESA',
          tipoAccion: 'EDITAR',
          descripcion: `Actualización de empresa y configuración Nubefact (${cleanPayload.modo_facturacion} · PDF ${cleanPayload.formato_de_pdf})`,
          datosPrevios: redact(empresa),
          datosNuevos: redact(cleanPayload),
        });
      }
      setForm(normalizeEmpresaForm(saved || cleanPayload));
      setShowPassword(false);
      setEditing(false);
      setShowNubefactToken(false);
      setErrors({});
      setApiBanner({ type: 'success', message: 'Datos fiscales y configuración PSE guardados correctamente.' });
    } catch (err) {
      setShowPassword(false);
      setApiBanner({ type: 'error', message: formatApiError(err, 'No se pudo actualizar la empresa.') });
    }
  };

  const handleCancelEdit = () => {
    setForm(normalizeEmpresaForm(empresa));
    setEditing(false);
    setShowNubefactToken(false);
    setErrors({});
  };

  const fp = (name, label, extra = {}) => ({
    label,
    name,
    value: form[name],
    editing,
    onChange: handleChange,
    ds,
    required: REQUIRED_FIELDS.includes(name),
    error: errors[name],
    ...extra,
  });

  const isNubefactActive = ['NUBEFACT_DEMO', 'NUBEFACT_PRODUCCION'].includes(form.modo_facturacion);
  const hasNubefactCreds = Boolean(
    form.nubefact_ruta_api?.trim() && (form.nubefact_token?.trim() || form.tiene_nubefact_token),
  );

  const modeBadgeProps = form.modo_facturacion === 'NUBEFACT_PRODUCCION'
    ? { color: 'green', label: 'Nubefact Producción' }
    : form.modo_facturacion === 'NUBEFACT_DEMO'
      ? { color: 'blue', label: 'Nubefact Demo' }
      : form.modo_facturacion === 'HIBRIDO_MANUAL_SOL'
        ? { color: 'teal', label: 'Híbrido · Portal SOL (S/ 0)' }
        : { color: 'amber', label: 'Interno · NV01' };

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          editing ? (
            <div className="flex items-center gap-2">
              <Btn variant="secondary" size="sm" leftIcon={<FaTimes />} onClick={handleCancelEdit}>
                Cancelar
              </Btn>
              <Btn
                variant="primary"
                size="sm"
                leftIcon={<FaSave />}
                onClick={handleSaveClick}
                className="!bg-yellow-500 hover:!bg-yellow-400 !text-black font-bold"
              >
                Guardar Cambios
              </Btn>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              {isApiEnabled() && <RefreshButton onRefresh={handleManualRefresh} />}
              <Btn
                variant="secondary"
                size="sm"
                leftIcon={<FaPencilAlt />}
                disabled={!can('empresa', 'EDITAR')}
                onClick={() => { setForm(normalizeEmpresaForm(empresa)); setEditing(true); }}
              >
                Editar
              </Btn>
            </div>
          )
        }
      />

      <div className="flex-1 flex flex-col gap-5 px-6 md:px-10 py-6 max-w-4xl mx-auto w-full pb-10 overflow-y-auto">
        {manualRefreshing && (
          <div className={`rounded-xl border px-4 py-2.5 text-xs text-center ${ds.cardFlat} ${ds.muted}`}>
            Sincronizando datos de empresa con el servidor…
          </div>
        )}

        {apiBanner && (
          <div
            role="alert"
            className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              apiBanner.type === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-400'
                : 'border-green-500/30 bg-green-500/10 text-green-500'
            }`}
          >
            <span>{apiBanner.message}</span>
            <button type="button" onClick={() => setApiBanner(null)} className="hover:opacity-75">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {/* CARD 1: Datos Generales */}
        <Card padding="lg">
          <SectionTitle icon={FaBuilding} title="Datos Generales de la Empresa" ds={ds} />

          <div className="mb-6">
            <label className={`text-xs uppercase tracking-wider font-semibold block mb-2 ${ds.muted}`}>
              <FaImage className="inline mr-1" /> Logo de la Empresa (PNG)
            </label>
            <div className="flex items-start gap-6 flex-wrap">
              <div className={`w-36 h-36 rounded-xl border-2 border-dashed flex items-center justify-center overflow-hidden shrink-0 ${ds.cardFlat}`}>
                {form.logoPath ? (
                  <img src={form.logoPath} alt="Logo empresa" className="w-full h-full object-contain p-2" />
                ) : (
                  <FaImage size={38} className={ds.subtle} />
                )}
              </div>

              <div className="flex flex-col gap-2 justify-center">
                <p className={`text-sm ${ds.muted}`}>
                  El logo aparecerá en la parte superior del ticket, boleta o factura.
                </p>
                {editing && (
                  <>
                    <Btn
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<FaUpload />}
                      onClick={() => logoInputRef.current?.click()}
                      className="w-fit"
                    >
                      Subir Logo PNG
                    </Btn>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    {form.logoPath && (
                      <button
                        type="button"
                        onClick={() => setForm(prev => ({ ...prev, logoPath: null }))}
                        className="text-xs text-red-400 hover:text-red-300 text-left font-medium"
                      >
                        Eliminar logo
                      </button>
                    )}
                  </>
                )}
                {!editing && !form.logoPath && (
                  <p className={`text-sm ${ds.subtle}`}>
                    No se ha cargado ningún logo todavía.
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Field {...fp('razonSocial', 'Razón Social', { maxLength: 60 })} />
            <Field {...fp('nombreComercial', 'Nombre Comercial', { maxLength: 60 })} />
            <DocField form={form} editing={editing} onChange={handleChange} errors={errors} ds={ds} />
            <Field {...fp('igv', 'IGV (%)', { type: 'number', step: '0.1', min: '0', max: '100' })} />
          </div>
        </Card>

        {/* CARD 2: Integración PSE — Nubefact API JSON V1 */}
        <Card padding="lg" className={`space-y-5 ${ds.text}`}>
          <SectionTitle
            icon={FaCloudUploadAlt}
            title="Facturación Electrónica — Nubefact API JSON V1"
            ds={ds}
            right={
              <>
                <Badge dot color={modeBadgeProps.color}>
                  {modeBadgeProps.label}
                </Badge>
                <Badge color="indigo">
                  PDF: {form.formato_de_pdf || 'TICKET'}
                </Badge>
                {isNubefactActive && (
                  <Badge color={hasNubefactCreds ? 'teal' : 'red'}>
                    {hasNubefactCreds ? 'API Configurada' : 'Credenciales Incompletas'}
                  </Badge>
                )}
              </>
            }
          />

          <p className={`text-xs -mt-2 ${ds.muted}`}>
            Define si ERSOFT emite comprobantes internos pre-formalización (<strong className={ds.text}>NV01</strong>) o Comprobantes de Pago Electrónicos (<strong className={ds.text}>F001 / B001</strong>) conectados al PSE Nubefact.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              as="select"
              filled
              label="Modo de Facturación"
              aria-label="Modo de Facturación"
              name="modo_facturacion"
              value={form.modo_facturacion || 'INTERNO_PRE_FORMALIZACION'}
              disabled={!editing}
              onChange={handleBillingModeChange}
            >
              {BILLING_MODES.map(m => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </Input>

            <Input
              as="select"
              filled
              label="Formato de PDF por defecto"
              aria-label="Formato de PDF por defecto"
              name="formato_de_pdf"
              value={form.formato_de_pdf || 'TICKET'}
              disabled={!editing}
              onChange={handleChange}
            >
              {PDF_FORMATS.map(fmt => (
                <option key={fmt.value} value={fmt.value}>{fmt.label}</option>
              ))}
            </Input>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              filled
              label={`Ruta API Nubefact${isNubefactActive ? ' *' : ''}`}
              aria-label="Ruta API Nubefact"
              name="nubefact_ruta_api"
              leftIcon={<FaLink size={12} />}
              placeholder="https://api.nubefact.com/api/v1/..."
              value={form.nubefact_ruta_api || ''}
              disabled={!editing}
              onChange={handleChange}
              error={errors.nubefact_ruta_api}
              autoComplete="off"
            />

            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                Token de Autorización{isNubefactActive ? ' *' : ''}
              </label>
              <div className="relative flex items-center">
                <span className={`absolute left-3 pointer-events-none z-10 ${ds.muted}`}>
                  <FaKey size={12} />
                </span>
                <input
                  type={showNubefactToken ? 'text' : 'password'}
                  aria-label="Token de Autorización"
                  name="nubefact_token"
                  placeholder={
                    form.tiene_nubefact_token
                      ? '•••••••• (Token guardado en servidor — escribe solo si deseas reemplazarlo)'
                      : editing
                        ? 'Ingresa el Token proporcionado por Nubefact'
                        : 'Sin token configurado'
                  }
                  value={form.nubefact_token || ''}
                  disabled={!editing}
                  onChange={handleChange}
                  autoComplete="new-password"
                  className={`w-full border rounded-xl outline-none transition-colors pl-9 pr-10 py-2.5 text-sm ${ds.inputDarkFilled} ${
                    errors.nubefact_token ? 'border-red-500 focus:border-red-500' : ''
                  } ${!editing ? 'opacity-75 cursor-not-allowed' : ''}`}
                />
                <button
                  type="button"
                  onClick={() => setShowNubefactToken(v => !v)}
                  disabled={!form.nubefact_token && !editing}
                  title={showNubefactToken ? 'Ocultar token' : 'Mostrar token'}
                  aria-label={showNubefactToken ? 'Ocultar token' : 'Mostrar token'}
                  className={`absolute right-3 p-1 rounded-lg transition-colors ${ds.iconColor} hover:${ds.text} disabled:opacity-40`}
                >
                  {showNubefactToken ? <FaEyeSlash size={14} /> : <FaEye size={14} />}
                </button>
              </div>
              {errors.nubefact_token && (
                <p className="text-red-400 text-xs">{errors.nubefact_token}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <ToggleOption
              label="Enviar automáticamente a SUNAT"
              description="Despacha el CPE a SUNAT inmediatamente tras generar_comprobante en Nubefact."
              checked={Boolean(form.enviar_automaticamente_a_la_sunat)}
              disabled={!editing}
              onChange={val => setForm(prev => ({ ...prev, enviar_automaticamente_a_la_sunat: val }))}
              ds={ds}
            />
            <ToggleOption
              label="Enviar automáticamente al cliente"
              description="Envía el PDF/XML por correo electrónico al cliente si cuenta con email registrado."
              checked={Boolean(form.enviar_automaticamente_al_cliente)}
              disabled={!editing}
              onChange={val => setForm(prev => ({ ...prev, enviar_automaticamente_al_cliente: val }))}
              ds={ds}
            />
          </div>

          {form.modo_facturacion === 'INTERNO_PRE_FORMALIZACION' && (
            <div className={`rounded-xl border px-4 py-2.5 text-xs ${ds.cardFlat} ${ds.muted}`}>
              En modo <strong className={ds.text}>INTERNO_PRE_FORMALIZACION</strong> solo se emiten Notas de Venta internas (<strong className={ds.text}>NV01</strong>) con estado SUNAT <strong className={ds.text}>NO_APLICA</strong>, permitiendo identificar la empresa con DNI, CE o RUC sin credenciales Nubefact.
            </div>
          )}

          {form.modo_facturacion === 'HIBRIDO_MANUAL_SOL' && (
            <div className={`rounded-xl border px-4 py-2.5 text-xs ${ds.cardFlat} ${ds.muted}`}>
              En modo <strong className={ds.text}>HIBRIDO_MANUAL_SOL</strong> (costo PSE S/ 0) se emiten Notas de Venta (<strong className={ds.text}>NV01</strong>) y se registran manualmente Boletas (<strong className={ds.text}>EB01</strong>) y Facturas (<strong className={ds.text}>E001</strong>) generadas gratis en SUNAT Portal SOL, sin exigir Ruta ni Token de Nubefact.
            </div>
          )}
        </Card>

        {/* CARD 3: Ubicación y Contacto */}
        <Card padding="lg">
          <SectionTitle icon={FaBuilding} title="Ubicación y Contacto" ds={ds} />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <Field {...fp('direccion', 'Dirección', { maxLength: 100 })} />
            <Field {...fp('distrito', 'Distrito', { maxLength: 30 })} onKeyDown={noDigitsKey} />
            <Field {...fp('ciudad', 'Ciudad / Provincia', { maxLength: 30 })} onKeyDown={noDigitsKey} />
            <Field {...fp('telefono', 'Teléfono (9 dígitos)', { maxLength: 9 })} onKeyDown={onlyDigitsKey} />
            <Field {...fp('codigoEstablecimiento', 'Código Establecimiento (SUNAT)', { maxLength: 4 })} onKeyDown={onlyDigitsKey} />
            <Field {...fp('ubigeo', 'UBIGEO', { maxLength: 6 })} onKeyDown={onlyDigitsKey} />
            <Field {...fp('email', 'Email', { maxLength: 50, type: 'email' })} />
            <Field {...fp('encargado', 'Encargado', { maxLength: 40 })} />
          </div>
        </Card>
      </div>

      {showConfirm && (
        <ConfirmModal
          onConfirm={handleConfirmed}
          onCancel={() => setShowConfirm(false)}
          ds={ds}
        />
      )}
      {showPassword && (
        <PasswordModal
          onConfirm={handlePasswordConfirmed}
          onCancel={() => setShowPassword(false)}
          ds={ds}
        />
      )}
    </div>
  );
};

export default DatosUbi;
