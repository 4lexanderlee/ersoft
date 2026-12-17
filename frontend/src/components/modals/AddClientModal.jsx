import React, { useEffect, useState } from 'react';
import { useDS } from '../../hooks/useDS';
import { useTiposDocumentoQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { usePosInvalidation } from '../../hooks/usePosQueries';
import { isApiEnabled } from '../../services/apiClient';
import posService, {
  formatPosApiError,
  isUuid,
} from '../../services/posService';
import {
  sanitizeDocNumber,
  sanitizeName,
  sanitizePhone,
  validateDocNumber,
  validateEmail,
  validateName,
  validatePhone,
} from '../../utils/clientValidations';
import { isValidPassportNumber } from '../../utils/saleRules';

const Field = ({ label, required, error, children }) => (
  <div className="space-y-1">
    <label className="text-xs font-medium text-gray-400 uppercase tracking-wide">
      {label} {required && <span className="text-red-400">*</span>}
    </label>
    {children}
    {error && <p className="text-red-400 text-[11px] pl-1">{error}</p>}
  </div>
);

const PillInput = ({ inputCls, hasError, ...props }) => (
  <input
    {...props}
    className={`w-full px-4 py-2.5 border-2 rounded-full text-sm outline-none focus:ring-2 ${
      hasError
        ? 'border-red-500 focus:ring-red-400'
        : 'focus:ring-yellow-500'
    } ${inputCls}`}
  />
);

const validateClientDocumentByType = (docType, value) => {
  const cleanType = String(docType || 'DNI').trim().toUpperCase();
  const cleanVal = String(value || '').trim();
  if (cleanType === 'RUS') {
    return 'El tipo de documento RUS está eliminado en ERSOFT v1.1.0 (RN-04).';
  }
  if (cleanType === 'PASAPORTE') {
    if (!cleanVal) return 'El Pasaporte es obligatorio.';
    if (!isValidPassportNumber(cleanVal)) {
      return 'El Pasaporte debe tener entre 6 y 12 caracteres alfanuméricos.';
    }
    return null;
  }
  if (cleanType === 'CE') {
    if (!cleanVal) return 'El Carnet de Extranjería es obligatorio.';
    if (!/^[A-Za-z0-9]{9,12}$/.test(cleanVal)) {
      return 'El Carnet de Extranjería debe tener entre 9 y 12 caracteres alfanuméricos.';
    }
    return null;
  }
  return validateDocNumber(cleanType, cleanVal);
};

const sanitizeClientDocumentByType = (docType, value) => {
  const cleanType = String(docType || 'DNI').trim().toUpperCase();
  if (cleanType === 'PASAPORTE' || cleanType === 'CE') {
    return String(value || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 12);
  }
  return sanitizeDocNumber(cleanType, value);
};

const AddClientModal = ({
  isOpen,
  onClose,
  initialDocType = 'DNI',
  initialDocNumber = '',
  onClientAdded,
  isEditing = false,
  initialClientData = null,
}) => {
  const ds = useDS();
  const { can, effectiveSucursalId } = usePermission();
  const tiposDocQuery = useTiposDocumentoQuery();
  const { onClientesMutated } = usePosInvalidation();
  const apiMode = isApiEnabled();

  const canCreateOrEdit = can('crm_clientes', 'CREAR_EDITAR_CLIENTE');
  const resolvedDocType = String(
    isEditing ? initialClientData?.docType || initialDocType : initialDocType,
  )
    .trim()
    .toUpperCase();
  const activeDocType = resolvedDocType === 'RUS' ? 'RUC' : resolvedDocType;
  const isRUC = activeDocType === 'RUC';

  /* ── Person (DNI / CE / PASAPORTE) state ── */
  const [nombre, setNombre] = useState('');
  const [apellidos, setApellidos] = useState('');
  const [documento, setDocumento] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [direccionPersona, setDireccionPersona] = useState('');

  /* ── Company (RUC) state ── */
  const [razonSocial, setRazonSocial] = useState('');
  const [ruc, setRuc] = useState('');
  const [correoRuc, setCorreoRuc] = useState('');
  const [telefonoRuc, setTelefonoRuc] = useState('');
  const [direccionFiscal, setDireccionFiscal] = useState('');

  /* ── Errors & Async state ── */
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setApiError('');
    if (isEditing && initialClientData) {
      if (isRUC) {
        setRuc(initialClientData.docNumber || initialClientData.numero_documento || '');
        setRazonSocial(initialClientData.name || initialClientData.nombres_razon_social || '');
        setCorreoRuc(initialClientData.correo || initialClientData.email || '');
        setTelefonoRuc(initialClientData.telefono || '');
        setDireccionFiscal(
          initialClientData.direccionFiscal || initialClientData.direccion || '',
        );
      } else {
        setDocumento(
          initialClientData.docNumber || initialClientData.numero_documento || '',
        );
        setNombre(initialClientData.name || initialClientData.nombres_razon_social || '');
        setApellidos(
          initialClientData.surname || initialClientData.apellidos_nombre_comercial || '',
        );
        setTelefono(initialClientData.telefono || '');
        setCorreo(initialClientData.correo || initialClientData.email || '');
        setDireccionPersona(
          initialClientData.direccionFiscal || initialClientData.direccion || '',
        );
      }
    } else if (isRUC) {
      setRuc(initialDocNumber || '');
      setRazonSocial('');
      setCorreoRuc('');
      setTelefonoRuc('');
      setDireccionFiscal('');
    } else {
      setDocumento(initialDocNumber || '');
      setNombre('');
      setApellidos('');
      setTelefono('');
      setCorreo('');
      setDireccionPersona('');
    }
  }, [
    initialClientData,
    initialDocNumber,
    isEditing,
    isOpen,
    isRUC,
  ]);

  if (!isOpen) return null;

  const setFieldError = (field, msg) =>
    setErrors((prev) => ({ ...prev, [field]: msg }));
  const clearFieldError = (field) =>
    setErrors((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });

  const persistClient = async (clientObj) => {
    if (!canCreateOrEdit) {
      setApiError('No cuentas con el permiso crm_clientes.CREAR_EDITAR_CLIENTE.');
      return;
    }

    if (apiMode) {
      setSubmitting(true);
      setApiError('');
      try {
        const tiposDocumento = Array.isArray(tiposDocQuery.data)
          ? tiposDocQuery.data
          : [];
        const payload = {
          ...clientObj,
          sucursal_id:
            initialClientData?.sucursal_id
            ?? (isUuid(effectiveSucursalId) ? effectiveSucursalId : null),
          segmento: initialClientData?.segmento || 'NUEVO',
          limite_credito: initialClientData?.limite_credito ?? 0,
        };

        const saved =
          isEditing && isUuid(initialClientData?.id)
            ? await posService.updateCliente(initialClientData.id, payload, {
                tiposDocumento,
              })
            : await posService.createCliente(payload, { tiposDocumento });

        await onClientesMutated();
        onClientAdded?.(saved);
        onClose();
      } catch (err) {
        setApiError(
          formatPosApiError(err, 'No se pudo guardar el cliente en el servidor.'),
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const prev = JSON.parse(localStorage.getItem('ersoft_clients') || '[]');
    const updatedList =
      isEditing && initialClientData
        ? prev.map((c) =>
            String(c.id) === String(initialClientData.id)
              ? { ...c, ...clientObj }
              : c,
          )
        : [clientObj, ...prev];
    localStorage.setItem('ersoft_clients', JSON.stringify(updatedList));
    onClientAdded?.(clientObj);
    onClose();
  };

  const handleSubmitPerson = async (e) => {
    e.preventDefault();
    const errs = {};
    const eNombre = validateName(nombre, 'Nombres');
    const eApellidos = validateName(apellidos, 'Apellidos');
    const eDoc = validateClientDocumentByType(activeDocType, documento);
    const eTel = validatePhone(telefono);
    const eEmail = validateEmail(correo);

    if (eNombre) errs.nombre = eNombre;
    if (eApellidos) errs.apellidos = eApellidos;
    if (eDoc) errs.documento = eDoc;
    if (eTel) errs.telefono = eTel;
    if (eEmail) errs.correo = eEmail;

    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setErrors({});
    await persistClient({
      id: isEditing ? initialClientData.id : Date.now(),
      docType: activeDocType,
      docNumber: documento.trim(),
      name: nombre.trim(),
      surname: apellidos.trim(),
      telefono: telefono.trim(),
      correo: correo.trim(),
      direccionFiscal: direccionPersona.trim(),
    });
  };

  const handleSubmitRUC = async (e) => {
    e.preventDefault();
    const errs = {};
    const eRazon =
      !razonSocial.trim() || razonSocial.trim().length < 2
        ? 'Razón Social es obligatoria (mín. 2 caracteres).'
        : null;
    const eRuc = validateClientDocumentByType('RUC', ruc);
    const eTel = validatePhone(telefonoRuc);
    const eEmail = validateEmail(correoRuc);

    if (eRazon) errs.razonSocial = eRazon;
    if (eRuc) errs.ruc = eRuc;
    if (eTel) errs.telefonoRuc = eTel;
    if (eEmail) errs.correoRuc = eEmail;

    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setErrors({});
    await persistClient({
      id: isEditing ? initialClientData.id : Date.now(),
      docType: 'RUC',
      docNumber: ruc.trim(),
      name: razonSocial.trim(),
      surname: '',
      correo: correoRuc.trim(),
      telefono: telefonoRuc.trim(),
      direccionFiscal: direccionFiscal.trim(),
    });
  };

  const overlay = 'fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4';
  const modalBg = ds.cardBg;
  const inputCls = ds.inputCls;

  const CloseBtn = () => (
    <button
      type="button"
      onClick={onClose}
      className="absolute top-3 right-3 w-8 h-8 rounded-full bg-gray-800 text-white flex items-center justify-center hover:bg-red-500 transition-colors z-10 cursor-pointer"
    >
      ✕
    </button>
  );

  const docPlaceholder =
    activeDocType === 'DNI'
      ? '8 dígitos'
      : activeDocType === 'PASAPORTE'
        ? '6 a 12 caracteres'
        : '9 a 12 caracteres';

  if (!isRUC) {
    return (
      <div className={overlay}>
        <form
          onSubmit={handleSubmitPerson}
          noValidate
          className={`relative w-full max-w-lg rounded-2xl border shadow-2xl p-6 ${modalBg}`}
        >
          <CloseBtn />
          <p className={`text-xs font-bold uppercase tracking-wider mb-3 ${ds.muted}`}>
            {isEditing ? 'Editar Cliente' : 'Registrar Cliente'} · {activeDocType}
          </p>
          {apiError && (
            <p
              role="alert"
              className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-400"
            >
              {apiError}
            </p>
          )}
          <div className="grid grid-cols-2 gap-4">
            <Field label="Nombres" required error={errors.nombre}>
              <PillInput
                inputCls={inputCls}
                hasError={!!errors.nombre}
                placeholder="ej. Alexander Lee"
                value={nombre}
                onChange={(e) => {
                  const v = sanitizeName(e.target.value);
                  setNombre(v);
                  if (errors.nombre) clearFieldError('nombre');
                }}
                onBlur={() => {
                  const err = validateName(nombre, 'Nombres');
                  if (err) setFieldError('nombre', err);
                  else clearFieldError('nombre');
                }}
              />
            </Field>
            <Field label="Apellidos" required error={errors.apellidos}>
              <PillInput
                inputCls={inputCls}
                hasError={!!errors.apellidos}
                placeholder="ej. Melgarejo Romero"
                value={apellidos}
                onChange={(e) => {
                  const v = sanitizeName(e.target.value);
                  setApellidos(v);
                  if (errors.apellidos) clearFieldError('apellidos');
                }}
                onBlur={() => {
                  const err = validateName(apellidos, 'Apellidos');
                  if (err) setFieldError('apellidos', err);
                  else clearFieldError('apellidos');
                }}
              />
            </Field>
            <Field label={`Documento (${activeDocType})`} required error={errors.documento}>
              <PillInput
                inputCls={inputCls}
                hasError={!!errors.documento}
                placeholder={docPlaceholder}
                value={documento}
                onChange={(e) => {
                  const v = sanitizeClientDocumentByType(activeDocType, e.target.value);
                  setDocumento(v);
                  if (errors.documento) clearFieldError('documento');
                }}
                onBlur={() => {
                  const err = validateClientDocumentByType(activeDocType, documento);
                  if (err) setFieldError('documento', err);
                  else clearFieldError('documento');
                }}
              />
            </Field>
            <Field label="Teléfono" error={errors.telefono}>
              <PillInput
                inputCls={inputCls}
                hasError={!!errors.telefono}
                placeholder="XXX XXX XXX"
                value={telefono}
                onChange={(e) => {
                  const v = sanitizePhone(e.target.value);
                  setTelefono(v);
                  if (errors.telefono) clearFieldError('telefono');
                }}
                onBlur={() => {
                  const err = validatePhone(telefono);
                  if (err) setFieldError('telefono', err);
                  else clearFieldError('telefono');
                }}
              />
            </Field>
            <div className="col-span-2">
              <Field label="Correo" error={errors.correo}>
                <PillInput
                  inputCls={inputCls}
                  hasError={!!errors.correo}
                  type="text"
                  placeholder="ej. cliente_correo@ersoft.pe"
                  value={correo}
                  onChange={(e) => {
                    setCorreo(e.target.value);
                    if (errors.correo) clearFieldError('correo');
                  }}
                  onBlur={() => {
                    const err = validateEmail(correo);
                    if (err) setFieldError('correo', err);
                    else clearFieldError('correo');
                  }}
                />
              </Field>
            </div>
            <div className="col-span-2">
              <Field label="Dirección">
                <PillInput
                  inputCls={inputCls}
                  placeholder="ej. Av. Arequipa 1250 - Lima"
                  value={direccionPersona}
                  onChange={(e) => setDireccionPersona(e.target.value)}
                />
              </Field>
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting || !canCreateOrEdit}
            className="mt-5 w-full py-3 bg-[#1a1a1a] hover:bg-gray-700 disabled:opacity-50 text-white font-bold rounded-full tracking-widest text-sm transition-colors cursor-pointer"
          >
            {submitting
              ? 'GUARDANDO...'
              : isEditing
                ? 'GUARDAR CAMBIOS'
                : 'AGREGAR CLIENTE'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={overlay}>
      <form
        onSubmit={handleSubmitRUC}
        noValidate
        className={`relative w-full max-w-lg rounded-2xl border shadow-2xl p-6 ${modalBg}`}
      >
        <CloseBtn />
        <p className={`text-xs font-bold uppercase tracking-wider mb-3 ${ds.muted}`}>
          {isEditing ? 'Editar Empresa Cliente' : 'Registrar Empresa Cliente'} · RUC
        </p>
        {apiError && (
          <p
            role="alert"
            className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-400"
          >
            {apiError}
          </p>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Razón Social" required error={errors.razonSocial}>
            <PillInput
              inputCls={inputCls}
              hasError={!!errors.razonSocial}
              placeholder="ej. R&E TALLERES SAC"
              value={razonSocial}
              onChange={(e) => {
                setRazonSocial(e.target.value.slice(0, 180));
                if (errors.razonSocial) clearFieldError('razonSocial');
              }}
              onBlur={() => {
                if (!razonSocial.trim()) {
                  setFieldError('razonSocial', 'Razón Social es obligatoria.');
                } else {
                  clearFieldError('razonSocial');
                }
              }}
            />
          </Field>
          <Field label="Correo" error={errors.correoRuc}>
            <PillInput
              inputCls={inputCls}
              hasError={!!errors.correoRuc}
              type="text"
              placeholder="ej. retalleres@re.pe"
              value={correoRuc}
              onChange={(e) => {
                setCorreoRuc(e.target.value);
                if (errors.correoRuc) clearFieldError('correoRuc');
              }}
              onBlur={() => {
                const err = validateEmail(correoRuc);
                if (err) setFieldError('correoRuc', err);
                else clearFieldError('correoRuc');
              }}
            />
          </Field>
          <Field label="RUC" required error={errors.ruc}>
            <PillInput
              inputCls={inputCls}
              hasError={!!errors.ruc}
              placeholder="11 dígitos"
              value={ruc}
              onChange={(e) => {
                const v = sanitizeClientDocumentByType('RUC', e.target.value);
                setRuc(v);
                if (errors.ruc) clearFieldError('ruc');
              }}
              onBlur={() => {
                const err = validateClientDocumentByType('RUC', ruc);
                if (err) setFieldError('ruc', err);
                else clearFieldError('ruc');
              }}
            />
          </Field>
          <Field label="Teléfono" error={errors.telefonoRuc}>
            <PillInput
              inputCls={inputCls}
              hasError={!!errors.telefonoRuc}
              placeholder="XXX XXX XXX"
              value={telefonoRuc}
              onChange={(e) => {
                const v = sanitizePhone(e.target.value);
                setTelefonoRuc(v);
                if (errors.telefonoRuc) clearFieldError('telefonoRuc');
              }}
              onBlur={() => {
                const err = validatePhone(telefonoRuc);
                if (err) setFieldError('telefonoRuc', err);
                else clearFieldError('telefonoRuc');
              }}
            />
          </Field>
          <div className="col-span-2">
            <Field label="Dirección Fiscal">
              <PillInput
                inputCls={inputCls}
                placeholder="ej. JR. BELLAVISTA 156 - LIMA - LIMA - SMP"
                value={direccionFiscal}
                onChange={(e) => setDireccionFiscal(e.target.value)}
              />
            </Field>
          </div>
        </div>
        <button
          type="submit"
          disabled={submitting || !canCreateOrEdit}
          className="mt-5 w-full py-3 bg-[#1a1a1a] hover:bg-gray-700 disabled:opacity-50 text-white font-bold rounded-full tracking-widest text-sm transition-colors cursor-pointer"
        >
          {submitting
            ? 'GUARDANDO...'
            : isEditing
              ? 'GUARDAR CAMBIOS'
              : 'AGREGAR CLIENTE'}
        </button>
      </form>
    </div>
  );
};

export default AddClientModal;
