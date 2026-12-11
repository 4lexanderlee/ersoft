/**
 * @fileoverview Capa de servicios e hidratación del Dominio 1 (IAM, Empresa, Sedes,
 * Series, Métodos de Pago, Roles RBAC, Usuarios y Auditoría) contra FastAPI (`/api/v1`).
 *
 * Traduce de forma bidireccional entre el esquema `snake_case` de PostgreSQL / FastAPI
 * y los contratos de estado de React (`AuthContext`, `EmpresaContext` y vistas `/empresa/*`).
 */

import apiClient, {
  ApiError,
  clearAuthToken,
  getAuthToken,
  isApiEnabled,
  setAuthToken,
} from './apiClient';
import { buildCatalogPermissions, normalizeRoleId } from '../data/rbacMatrix';
import { normalizeMetodoPago } from '../utils/treasuryLedger';

const REFRESH_TOKEN_KEY = 'ersoft_refresh_token';

/* ──────────────────────────────────────────────────────────────────────────
   Helpers de sesión de tokens y formato de fechas
   ────────────────────────────────────────────────────────────────────────── */

export const setRefreshToken = (refreshToken, persist = false) => {
  if (typeof window === 'undefined') return;
  const clean = String(refreshToken || '').trim();
  if (!clean) return;
  if (persist) {
    window.localStorage?.setItem(REFRESH_TOKEN_KEY, clean);
  } else {
    window.sessionStorage?.setItem(REFRESH_TOKEN_KEY, clean);
  }
};

export const getRefreshToken = () => {
  if (typeof window === 'undefined') return null;
  const fromSession = window.sessionStorage?.getItem(REFRESH_TOKEN_KEY);
  if (fromSession && fromSession.trim()) return fromSession.trim();
  const fromLocal = window.localStorage?.getItem(REFRESH_TOKEN_KEY);
  if (fromLocal && fromLocal.trim()) return fromLocal.trim();
  return null;
};

export const clearIamTokens = () => {
  clearAuthToken();
  if (typeof window !== 'undefined') {
    window.sessionStorage?.removeItem(REFRESH_TOKEN_KEY);
    window.localStorage?.removeItem(REFRESH_TOKEN_KEY);
  }
};

const formatPeDate = (isoValue) => {
  if (!isoValue) return '';
  const dt = new Date(isoValue);
  if (Number.isNaN(dt.getTime())) return String(isoValue);
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
};

const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '').trim(),
  );

export const formatApiError = (err, fallbackMessage = 'No se pudo completar la operación.') => {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      return err.message || 'Tu sesión ha expirado (401). Inicia sesión nuevamente.';
    }
    if (err.status === 403) {
      return err.message || 'Acceso denegado (403): no cuentas con permisos para esta acción o sucursal.';
    }
    if (err.status === 422) {
      return err.message || 'Datos inválidos (422): revisa los campos requeridos.';
    }
    return err.message || fallbackMessage;
  }
  return err?.message || fallbackMessage;
};

/* ──────────────────────────────────────────────────────────────────────────
   1. Adaptadores de Roles RBAC (14 Módulos)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptRoleFromApi = (apiRol = {}) => {
  const code = normalizeRoleId(apiRol.codigo || apiRol.id || 'CAJERO');
  // Constraint de BD: solo MASTER tiene alcance GLOBAL; demás roles operan en SUCURSAL.
  const scope = code === 'MASTER' ? 'GLOBAL' : 'SUCURSAL';
  return {
    id: code,
    backendId: apiRol.id ? String(apiRol.id) : null,
    codigo: code,
    nombre: String(apiRol.nombre || code).trim(),
    descripcion: String(apiRol.descripcion || '').trim(),
    es_sistema: Boolean(apiRol.es_sistema),
    scope,
    alcance: scope,
    activo: apiRol.activo !== false,
    permissions: buildCatalogPermissions(apiRol.permisos_json || {}, scope),
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   2. Adaptadores de Usuario / Sesión
   ────────────────────────────────────────────────────────────────────────── */

export const adaptUserFromApi = (
  apiUser = {},
  { sucursalesMap = new Map(), tiposDocMap = new Map() } = {},
) => {
  const rolCode = normalizeRoleId(apiUser.rol_codigo || apiUser.rol || 'CAJERO');
  const isMaster = Boolean(apiUser.es_master || rolCode === 'MASTER');
  const fullName = [apiUser.nombres, apiUser.apellidos]
    .filter(Boolean)
    .join(' ')
    .trim() || apiUser.name || apiUser.username || apiUser.email || 'Usuario';

  const branchId = apiUser.sucursal_id ? String(apiUser.sucursal_id) : null;
  const branchObj = branchId ? sucursalesMap.get(branchId) : null;
  const branchName =
    apiUser.sucursal_nombre
    || branchObj?.nombre
    || (isMaster ? 'Sede Principal' : 'Sucursal asignada');

  const docMeta = apiUser.tipo_documento_id
    ? tiposDocMap.get(String(apiUser.tipo_documento_id))
    : null;

  return {
    id: String(apiUser.id),
    backendId: String(apiUser.id),
    auth_user_id: apiUser.auth_user_id ? String(apiUser.auth_user_id) : null,
    empresa_id: apiUser.empresa_id ? String(apiUser.empresa_id) : null,
    name: fullName,
    nombres: apiUser.nombres || fullName,
    apellidos: apiUser.apellidos || '',
    sexo: apiUser.sexo || 'Masculino',
    username: apiUser.email || apiUser.username || '',
    login_username: apiUser.username || '',
    email: apiUser.email || '',
    rol: rolCode,
    role: apiUser.rol_nombre || rolCode,
    rol_id: apiUser.rol_id ? String(apiUser.rol_id) : null,
    es_master: isMaster,
    scope: isMaster ? 'GLOBAL' : 'SUCURSAL',
    permisos_json: apiUser.permisos_json || {},
    assigned_sucursal_id: branchId || '',
    assigned_sucursal_nombre: branchName,
    sucursal_id: isMaster ? null : branchId,
    sucursal_nombre: isMaster ? 'Todas las sucursales' : branchName,
    sucursalId: branchId || '',
    sucursalName: isMaster ? 'Todas las sucursales' : branchName,
    sucursal: branchName,
    tipo_documento_id: apiUser.tipo_documento_id ? String(apiUser.tipo_documento_id) : null,
    docType: docMeta?.codigo || 'DNI',
    docNumber: apiUser.numero_documento || '',
    numero_documento: apiUser.numero_documento || '',
    telefono: apiUser.telefono || '',
    activo: apiUser.activo !== false,
    status: apiUser.activo === false ? 'Inactivo' : 'Activo',
    created_en: formatPeDate(apiUser.created_at) || '—',
    ultimo_acceso: apiUser.ultimo_acceso || null,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   3. Adaptadores de Empresa (RN-04 sin RUS + RN-06 4 niveles)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptEmpresaFromApi = (apiEmp = {}, prev = {}) => ({
  ...prev,
  id: apiEmp.id ? String(apiEmp.id) : prev.id,
  tipo_documento_id: apiEmp.tipo_documento_id ? String(apiEmp.tipo_documento_id) : null,
  tipoDocumento:
    apiEmp.tipo_documento_codigo && apiEmp.tipo_documento_codigo !== 'RUS'
      ? apiEmp.tipo_documento_codigo
      : 'RUC',
  ruc: apiEmp.numero_documento ?? prev.ruc ?? '',
  razonSocial: apiEmp.razon_social ?? prev.razonSocial ?? '',
  nombreComercial: apiEmp.nombre_comercial ?? prev.nombreComercial ?? '',
  direccion: apiEmp.direccion ?? prev.direccion ?? '',
  distrito: apiEmp.distrito ?? prev.distrito ?? '',
  provincia: apiEmp.provincia ?? prev.provincia ?? '',
  departamento: apiEmp.departamento ?? prev.departamento ?? '',
  ciudad: apiEmp.ciudad ?? prev.ciudad ?? '',
  ubigeo: String(apiEmp.ubigeo || prev.ubigeo || '150122').trim(),
  codigoEstablecimiento: String(
    apiEmp.codigo_establecimiento || prev.codigoEstablecimiento || '0000',
  ).trim(),
  telefono: apiEmp.telefono ?? prev.telefono ?? '',
  email: apiEmp.email ?? prev.email ?? '',
  encargado: apiEmp.encargado ?? prev.encargado ?? '',
  logoPath: apiEmp.logo_url ?? null,
  qrPath: apiEmp.qr_url ?? null,
  moneda: String(apiEmp.moneda_base || prev.moneda || 'PEN').trim(),
  igv: String(Number(apiEmp.porcentaje_igv ?? prev.igv ?? 18)),
  limiteCajasSimultaneas: Number(
    apiEmp.limite_cajas_simultaneas ?? prev.limiteCajasSimultaneas ?? 2,
  ),
  modo_facturacion: apiEmp.modo_facturacion || 'INTERNO_PRE_FORMALIZACION',
  nubefact_ruta_api: apiEmp.nubefact_ruta_api || '',
  tiene_nubefact_token: Boolean(apiEmp.tiene_nubefact_token),
  // El backend nunca expone el token en claro; se mantiene vacío en UI salvo edición explícita.
  nubefact_token: '',
  formato_de_pdf: apiEmp.formato_de_pdf || 'TICKET',
  enviar_automaticamente_a_la_sunat: Boolean(
    apiEmp.enviar_automaticamente_a_la_sunat ?? true,
  ),
  enviar_automaticamente_al_cliente: Boolean(
    apiEmp.enviar_automaticamente_al_cliente ?? false,
  ),
  usuario_sol_secundario: apiEmp.usuario_sol_secundario || '',
  pieFactura: apiEmp.pie_factura ?? prev.pieFactura ?? '',
  cuentaBancaria: apiEmp.cuenta_bancaria_referencia ?? prev.cuentaBancaria ?? '',
});

export const adaptEmpresaToApi = (formEmp = {}) => {
  const cleanToken = String(formEmp.nubefact_token || '').trim();
  const cleanRuta = String(formEmp.nubefact_ruta_api || '').trim();
  const igvNum = Number.parseFloat(formEmp.igv);

  return {
    tipo_documento_codigo: String(formEmp.tipoDocumento || 'RUC').trim().toUpperCase(),
    numero_documento: String(formEmp.ruc || '').trim(),
    razon_social: String(formEmp.razonSocial || '').trim(),
    nombre_comercial: String(formEmp.nombreComercial || '').trim() || null,
    direccion: String(formEmp.direccion || '').trim(),
    distrito: String(formEmp.distrito || '').trim() || null,
    provincia: String(formEmp.provincia || formEmp.ciudad || '').trim() || null,
    departamento: String(formEmp.departamento || formEmp.ciudad || '').trim() || null,
    ciudad: String(formEmp.ciudad || '').trim() || null,
    ubigeo: String(formEmp.ubigeo || '150122').trim(),
    codigo_establecimiento: String(formEmp.codigoEstablecimiento || '0000').trim(),
    telefono: String(formEmp.telefono || '').trim() || null,
    email: String(formEmp.email || '').trim() || null,
    encargado: String(formEmp.encargado || '').trim() || null,
    logo_url: formEmp.logoPath || null,
    qr_url: formEmp.qrPath || null,
    moneda_base: formEmp.moneda === 'USD' ? 'USD' : 'PEN',
    porcentaje_igv: Number.isFinite(igvNum) ? igvNum : 18,
    limite_cajas_simultaneas: Math.max(
      1,
      Number.parseInt(formEmp.limiteCajasSimultaneas, 10) || 2,
    ),
    modo_facturacion: formEmp.modo_facturacion || 'INTERNO_PRE_FORMALIZACION',
    nubefact_ruta_api: cleanRuta || null,
    // null indica a FastAPI conservar el nubefact_token ya almacenado en PostgreSQL
    nubefact_token: cleanToken || null,
    formato_de_pdf: ['TICKET', 'A4', 'A5'].includes(formEmp.formato_de_pdf)
      ? formEmp.formato_de_pdf
      : 'TICKET',
    enviar_automaticamente_a_la_sunat: Boolean(
      formEmp.enviar_automaticamente_a_la_sunat ?? true,
    ),
    enviar_automaticamente_al_cliente: Boolean(
      formEmp.enviar_automaticamente_al_cliente ?? false,
    ),
    usuario_sol_secundario: String(formEmp.usuario_sol_secundario || '').trim() || null,
    pie_factura: String(formEmp.pieFactura || '').trim() || null,
    cuenta_bancaria_referencia: String(formEmp.cuentaBancaria || '').trim() || null,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   4. Adaptadores de Sucursales
   ────────────────────────────────────────────────────────────────────────── */

export const adaptSucursalFromApi = (apiSuc = {}) => ({
  id: String(apiSuc.id),
  backendId: String(apiSuc.id),
  codigo: apiSuc.codigo || 'SEDE-01',
  nombre: apiSuc.nombre || '',
  direccion: apiSuc.direccion || '',
  distrito: apiSuc.distrito || '',
  ciudad: apiSuc.ciudad || '',
  ubigeo: apiSuc.ubigeo ? String(apiSuc.ubigeo).trim() : '150122',
  telefono: apiSuc.telefono || '',
  email: apiSuc.email || '',
  encargado: apiSuc.encargado || '',
  codigoEstablecimiento: String(
    apiSuc.codigo_establecimiento_sunat || '0000',
  ).trim(),
  es_principal: Boolean(apiSuc.es_principal),
  limiteCajasSimultaneas: Math.max(1, Number(apiSuc.limite_cajas ?? 2)),
  limite_cajas: Math.max(1, Number(apiSuc.limite_cajas ?? 2)),
  activa: apiSuc.activa !== false,
  fechaCreacion: formatPeDate(apiSuc.created_at) || '—',
});

export const adaptSucursalToApi = (formSuc = {}, existingSucursales = []) => {
  let codigo = String(formSuc.codigo || '').trim().toUpperCase();
  if (!codigo) {
    const nextIdx = existingSucursales.length + 1;
    codigo = `SEDE-${String(nextIdx).padStart(2, '0')}`;
    const taken = new Set(
      existingSucursales.map((s) => String(s.codigo || '').toUpperCase()),
    );
    let seq = nextIdx;
    while (taken.has(codigo)) {
      seq += 1;
      codigo = `SEDE-${String(seq).padStart(2, '0')}`;
    }
  }

  return {
    codigo,
    codigo_establecimiento_sunat: String(
      formSuc.codigoEstablecimiento || '0000',
    ).trim(),
    nombre: String(formSuc.nombre || '').trim(),
    direccion: String(formSuc.direccion || '').trim() || null,
    distrito: String(formSuc.distrito || '').trim() || null,
    ciudad: String(formSuc.ciudad || '').trim() || null,
    ubigeo: String(formSuc.ubigeo || '').trim() || null,
    telefono: String(formSuc.telefono || '').trim() || null,
    email: String(formSuc.email || '').trim() || null,
    encargado: String(formSuc.encargado || '').trim() || null,
    es_principal: Boolean(formSuc.es_principal),
    limite_cajas: Math.max(
      1,
      Number.parseInt(formSuc.limiteCajasSimultaneas, 10) || 1,
    ),
    ...(formSuc.activa !== undefined ? { activa: Boolean(formSuc.activa) } : {}),
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   5. Adaptadores de Series de Comprobante
   ────────────────────────────────────────────────────────────────────────── */

export const SERIE_DOC_SPECS = {
  boleta: {
    tipo_comprobante: 'BOLETA',
    codigo_sunat_tipo: '03',
    tipo_nubefact: 2,
    defaultPrefix: 'B0',
  },
  factura: {
    tipo_comprobante: 'FACTURA',
    codigo_sunat_tipo: '01',
    tipo_nubefact: 1,
    defaultPrefix: 'F0',
  },
  notaCredito: {
    tipo_comprobante: 'NOTA_CREDITO',
    codigo_sunat_tipo: '07',
    tipo_nubefact: 3,
    defaultPrefix: 'BC',
  },
  ticket: {
    tipo_comprobante: 'NOTA_VENTA',
    codigo_sunat_tipo: 'NV',
    tipo_nubefact: null,
    defaultPrefix: 'NV',
  },
};

const TIPO_TO_DOC_KEY = {
  BOLETA: 'boleta',
  FACTURA: 'factura',
  NOTA_CREDITO: 'notaCredito',
  NOTA_VENTA: 'ticket',
};

export const buildSeriesMapFromApi = (apiSeries = [], sucursales = []) => {
  const map = {};

  sucursales.forEach((suc, idx) => {
    const suffix = String(idx + 1).padStart(2, '0');
    map[String(suc.id)] = {
      boleta: { id: null, serie: `B0${suffix}`, correlativo: 0, activa: true },
      factura: { id: null, serie: `F0${suffix}`, correlativo: 0, activa: true },
      notaCredito: { id: null, serie: `BC${suffix}`, correlativo: 0, activa: true },
      ticket: { id: null, serie: `NV${suffix}`, correlativo: 0, activa: true },
    };
  });

  apiSeries.forEach((row) => {
    const branchKey = String(row.sucursal_id);
    const docKey = TIPO_TO_DOC_KEY[row.tipo_comprobante];
    if (!docKey) return;
    if (!map[branchKey]) {
      map[branchKey] = {
        boleta: { id: null, serie: 'B001', correlativo: 0, activa: true },
        factura: { id: null, serie: 'F001', correlativo: 0, activa: true },
        notaCredito: { id: null, serie: 'BC01', correlativo: 0, activa: true },
        ticket: { id: null, serie: 'NV01', correlativo: 0, activa: true },
      };
    }
    // Prioriza la serie estándar sobre una serie de contingencia SOL si coexistieran
    if (map[branchKey][docKey]?.id && row.es_contingencia_sol) return;
    map[branchKey][docKey] = {
      id: String(row.id),
      serie: row.serie,
      correlativo: Number(row.correlativo_actual ?? 0),
      activa: row.activa !== false,
      es_contingencia_sol: Boolean(row.es_contingencia_sol),
    };
  });

  return map;
};

/* ──────────────────────────────────────────────────────────────────────────
   6. Adaptadores de Métodos de Pago (RN-07)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptMetodoPagoFromApi = (apiMp = {}) => {
  const detalles =
    apiMp.detalles_json && typeof apiMp.detalles_json === 'object'
      ? apiMp.detalles_json
      : {};
  const rawCode = String(apiMp.codigo || '').toUpperCase();
  const uiCodigo =
    detalles.codigo_ui
    || (rawCode === 'TRANSFERENCIA_BANCARIA' ? 'TRANSFERENCIA' : rawCode);

  const normalized = normalizeMetodoPago({
    id: String(apiMp.id),
    backendId: String(apiMp.id),
    backendCodigo: rawCode,
    sucursal_id: apiMp.sucursal_id ? String(apiMp.sucursal_id) : null,
    codigo: uiCodigo,
    nombre: apiMp.nombre,
    tipo: apiMp.tipo,
    descripcion: apiMp.descripcion || '',
    es_efectivo: Boolean(apiMp.es_efectivo),
    requiere_referencia: Boolean(apiMp.requiere_referencia),
    comision_porcentaje: Number(apiMp.comision_porcentaje ?? 0),
    disponible_en_pos: apiMp.disponible_en_pos !== false,
    disponible_en_tesoreria: apiMp.disponible_en_tesoreria !== false,
    activo: apiMp.activo !== false,
    modo_enrutamiento: apiMp.modo_enrutamiento,
    cuenta_corporativa_id: apiMp.cuenta_corporativa_id
      ? String(apiMp.cuenta_corporativa_id)
      : null,
    mapeo_sucursales: apiMp.mapeo_sucursales_json || {},
    qr_por_sucursal: apiMp.qr_por_sucursal_json || {},
    qrPath: apiMp.qr_url || null,
    celular: detalles.celular || '',
    titular: detalles.titular || '',
    banco: detalles.banco || '',
    cuenta: detalles.cuenta || '',
    cci: detalles.cci || '',
    proveedor: detalles.proveedor || '',
  });

  return {
    ...normalized,
    id: String(apiMp.id),
    backendId: String(apiMp.id),
    backendCodigo: rawCode,
  };
};

const resolveApiTipoMetodoPago = (codigo, esEfectivo) => {
  if (esEfectivo || codigo === 'EFECTIVO') return 'cash';
  if (['YAPE', 'PLIN'].includes(codigo)) return 'digital';
  if (['TRANSFERENCIA', 'TRANSFERENCIA_BANCARIA', 'DEPOSITO'].includes(codigo)) {
    return 'bank';
  }
  return 'pos';
};

export const adaptMetodoPagoToApi = (formMp = {}, existingMetodos = []) => {
  const esEfectivo =
    Boolean(formMp.es_efectivo) || formMp.modo_enrutamiento === 'CAJA_TURNO_ACTIVA';
  const uiCodigo = esEfectivo
    ? 'EFECTIVO'
    : String(formMp.codigo || 'OTRO').trim().toUpperCase();

  let dbCodigo = formMp.backendCodigo || uiCodigo;
  if (!formMp.backendCodigo) {
    const existingCodes = new Set(
      existingMetodos
        .filter((m) => String(m.id) !== String(formMp.id))
        .map((m) => String(m.backendCodigo || m.codigo || '').toUpperCase()),
    );
    if (existingCodes.has(dbCodigo)) {
      const slug = String(formMp.nombre || Date.now())
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 14);
      dbCodigo = `${uiCodigo}_${slug || Date.now().toString().slice(-4)}`.slice(0, 30);
    }
  }

  const cleanMapeo = {};
  if (!esEfectivo && formMp.mapeo_sucursales && typeof formMp.mapeo_sucursales === 'object') {
    Object.entries(formMp.mapeo_sucursales).forEach(([sucId, cuentaId]) => {
      if (isUuid(sucId) && isUuid(cuentaId)) {
        cleanMapeo[String(sucId)] = String(cuentaId);
      }
    });
  }

  const corpId =
    !esEfectivo && isUuid(formMp.cuenta_corporativa_id)
      ? String(formMp.cuenta_corporativa_id)
      : null;

  return {
    sucursal_id: isUuid(formMp.sucursal_id) ? String(formMp.sucursal_id) : null,
    codigo: dbCodigo,
    nombre: String(formMp.nombre || '').trim(),
    tipo: resolveApiTipoMetodoPago(uiCodigo, esEfectivo),
    es_efectivo: esEfectivo,
    requiere_referencia: esEfectivo ? false : Boolean(formMp.requiere_referencia),
    comision_porcentaje: esEfectivo
      ? 0
      : Number.parseFloat(formMp.comision_porcentaje || 0) || 0,
    disponible_en_pos: Boolean(formMp.disponible_en_pos ?? true),
    disponible_en_tesoreria: Boolean(formMp.disponible_en_tesoreria ?? true),
    modo_enrutamiento: esEfectivo
      ? 'CAJA_TURNO_ACTIVA'
      : formMp.modo_enrutamiento || 'CUENTA_CORPORATIVA',
    cuenta_corporativa_id: corpId,
    mapeo_sucursales_json: cleanMapeo,
    qr_por_sucursal_json: esEfectivo ? {} : (formMp.qr_por_sucursal || {}),
    qr_url: esEfectivo ? null : (formMp.qrPath || null),
    detalles_json: {
      codigo_ui: uiCodigo,
      celular: formMp.celular || '',
      titular: formMp.titular || '',
      banco: formMp.banco || '',
      cuenta: formMp.cuenta || '',
      cci: formMp.cci || '',
      proveedor: formMp.proveedor || '',
    },
    descripcion: String(formMp.descripcion || '').trim() || null,
    ...(formMp.activo !== undefined ? { activo: Boolean(formMp.activo) } : {}),
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   7. Adaptadores de Auditoría Inmutable (RN-08)
   ────────────────────────────────────────────────────────────────────────── */

export const adaptAuditoriaFromApi = (apiLog = {}, branchNameMap = new Map()) => {
  const sucId = apiLog.sucursal_id ? String(apiLog.sucursal_id) : null;
  const sucursalNombre = sucId
    ? (branchNameMap.get(sucId) || `Sede ${sucId.slice(0, 8)}`)
    : 'Alcance Global';

  return {
    id: String(apiLog.id),
    empresa_id: apiLog.empresa_id ? String(apiLog.empresa_id) : null,
    sucursal_id: sucId,
    sucursal_nombre: sucursalNombre,
    usuario_id: apiLog.usuario_id ? String(apiLog.usuario_id) : null,
    usuario: apiLog.usuario_nombre || 'Sistema',
    rol_codigo: apiLog.rol_codigo || '',
    modulo: String(apiLog.modulo || '').toUpperCase(),
    modulo_raw: apiLog.modulo || '',
    tipo_accion: String(apiLog.tipo_accion || '').toUpperCase(),
    entidad_nombre: apiLog.entidad_nombre || '',
    entidad_id: apiLog.entidad_id ? String(apiLog.entidad_id) : null,
    descripcion_legible: apiLog.descripcion_legible || '',
    datos_previos_json: apiLog.datos_previos_json ?? null,
    datos_nuevos_json: apiLog.datos_nuevos_json ?? null,
    ip: apiLog.ip_origen || null,
    terminal_id: apiLog.terminal_id || null,
    user_agent: apiLog.user_agent || null,
    fecha_hora: apiLog.fecha || apiLog.created_at,
  };
};

/* ──────────────────────────────────────────────────────────────────────────
   Endpoints HTTP `/api/v1/*`
   ────────────────────────────────────────────────────────────────────────── */

export const iamService = {
  isApiEnabled,
  getAuthToken,
  isUuid,

  // ── Auth & Perfil ──────────────────────────────────────────────────────────
  async login(email, password) {
    const data = await apiClient.post(
      '/api/v1/auth/login',
      { email: String(email || '').trim().toLowerCase(), password },
      { skipAuth: true },
    );
    if (data?.access_token) setAuthToken(data.access_token);
    if (data?.refresh_token) setRefreshToken(data.refresh_token);
    return data;
  },

  async refreshSession(refreshToken = getRefreshToken(), options = {}) {
    if (!refreshToken) {
      throw new ApiError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'No hay refresh token disponible.',
      });
    }
    const data = await apiClient.post(
      '/api/v1/auth/refresh',
      { refresh_token: refreshToken },
      { ...options, skipAuth: true, suppressUnauthorizedEvent: true },
    );
    if (data?.access_token) setAuthToken(data.access_token);
    if (data?.refresh_token) setRefreshToken(data.refresh_token);
    return data;
  },

  async logout() {
    try {
      if (getAuthToken()) {
        await apiClient.post('/api/v1/auth/logout', {});
      }
    } finally {
      clearIamTokens();
    }
  },

  async getMe(options = {}) {
    return apiClient.get('/api/v1/auth/me', options);
  },

  async updateMe(patch) {
    return apiClient.patch('/api/v1/auth/me', patch);
  },

  // ── Catálogos Base ─────────────────────────────────────────────────────────
  async listTiposDocumento() {
    return apiClient.get('/api/v1/catalogos-base/tipos-documento');
  },

  async listUnidadesMedida() {
    return apiClient.get('/api/v1/catalogos-base/unidades-medida');
  },

  async listCuentasFinancierasCatalogo() {
    return apiClient.get('/api/v1/catalogos-base/cuentas-financieras');
  },

  // ── Empresa ────────────────────────────────────────────────────────────────
  async getEmpresa(prev = {}, options = {}) {
    const raw = await apiClient.get('/api/v1/empresa', options);
    return adaptEmpresaFromApi(raw, prev);
  },

  async updateEmpresa(formEmp, prev = {}) {
    const payload = adaptEmpresaToApi(formEmp);
    const raw = await apiClient.put('/api/v1/empresa', payload);
    return adaptEmpresaFromApi(raw, prev);
  },

  // ── Sucursales ─────────────────────────────────────────────────────────────
  async listSucursales({ limit = 100, offset = 0 } = {}, options = {}) {
    const res = await apiClient.get('/api/v1/sucursales', {
      ...options,
      params: { limit, offset },
    });
    const items = Array.isArray(res?.items) ? res.items : [];
    return {
      ...res,
      items: items.map(adaptSucursalFromApi),
    };
  },

  async createSucursal(formSuc, existingSucursales = []) {
    const payload = adaptSucursalToApi(formSuc, existingSucursales);
    const created = await apiClient.post('/api/v1/sucursales', payload);
    return adaptSucursalFromApi(created);
  },

  async updateSucursal(sucursalId, formSuc, existingSucursales = []) {
    const current = existingSucursales.find((s) => String(s.id) === String(sucursalId));
    const payload = adaptSucursalToApi(
      { ...current, ...formSuc, codigo: formSuc.codigo || current?.codigo },
      existingSucursales,
    );
    delete payload.activa;
    const updated = await apiClient.put(`/api/v1/sucursales/${sucursalId}`, payload);
    return adaptSucursalFromApi(updated);
  },

  async toggleSucursalEstado(sucursalId, activa) {
    const updated = await apiClient.patch(`/api/v1/sucursales/${sucursalId}/estado`, {
      activa: Boolean(activa),
    });
    return adaptSucursalFromApi(updated);
  },

  // ── Series de Comprobante ──────────────────────────────────────────────────
  async listSeries({ sucursal_id, tipo_comprobante, activa, limit = 100, offset = 0 } = {}) {
    return apiClient.get('/api/v1/series', {
      params: { sucursal_id, tipo_comprobante, activa, limit, offset },
    });
  },

  async syncSucursalSeries(sucursalId, branchConfig) {
    const docKeys = ['boleta', 'factura', 'notaCredito', 'ticket'];
    const results = [];

    for (const docKey of docKeys) {
      const spec = SERIE_DOC_SPECS[docKey];
      const entry = branchConfig[docKey];
      if (!spec || !entry) continue;

      const body = {
        sucursal_id: String(sucursalId),
        tipo_comprobante: spec.tipo_comprobante,
        codigo_sunat_tipo: spec.codigo_sunat_tipo,
        tipo_nubefact: spec.tipo_nubefact,
        serie: String(entry.serie || '').trim().toUpperCase(),
        correlativo_actual: Math.max(0, Number.parseInt(entry.correlativo, 10) || 0),
        es_contingencia_sol: Boolean(entry.es_contingencia_sol ?? false),
      };

      if (entry.id && isUuid(entry.id)) {
        const updated = await apiClient.put(`/api/v1/series/${entry.id}`, body);
        results.push(updated);
      } else {
        const created = await apiClient.post('/api/v1/series', {
          ...body,
          activa: true,
        });
        results.push(created);
      }
    }
    return results;
  },

  // ── Métodos de Pago ────────────────────────────────────────────────────────
  async listMetodosPago({ activo, limit = 100, offset = 0 } = {}, options = {}) {
    const res = await apiClient.get('/api/v1/metodos-pago', {
      ...options,
      params: { activo, limit, offset },
    });
    const items = Array.isArray(res?.items) ? res.items : [];
    return {
      ...res,
      items: items.map(adaptMetodoPagoFromApi),
    };
  },

  async createMetodoPago(formMp, existingMetodos = []) {
    const payload = adaptMetodoPagoToApi(formMp, existingMetodos);
    const created = await apiClient.post('/api/v1/metodos-pago', payload);
    return adaptMetodoPagoFromApi(created);
  },

  async updateMetodoPago(metodoId, formMp, existingMetodos = []) {
    const payload = adaptMetodoPagoToApi(formMp, existingMetodos);
    delete payload.activo;
    const updated = await apiClient.put(`/api/v1/metodos-pago/${metodoId}`, payload);
    return adaptMetodoPagoFromApi(updated);
  },

  async toggleMetodoPagoEstado(metodoId, activo) {
    const updated = await apiClient.patch(`/api/v1/metodos-pago/${metodoId}/estado`, {
      activo: Boolean(activo),
    });
    return adaptMetodoPagoFromApi(updated);
  },

  async deleteMetodoPago(metodoId) {
    return apiClient.delete(`/api/v1/metodos-pago/${metodoId}`);
  },

  // ── Roles y Permisos ───────────────────────────────────────────────────────
  async listRoles({ limit = 100, offset = 0 } = {}, options = {}) {
    const res = await apiClient.get('/api/v1/roles', {
      ...options,
      params: { limit, offset },
    });
    const items = Array.isArray(res?.items) ? res.items : [];
    return {
      ...res,
      items: items.map(adaptRoleFromApi),
    };
  },

  async createRole({ nombre, descripcion = '', cloneFromBackendId = null, permissions = null }) {
    const codigo = normalizeRoleId(nombre);
    const payload = {
      codigo,
      nombre: String(nombre || '').trim(),
      descripcion: String(descripcion || '').trim() || null,
      alcance: 'SUCURSAL',
      permisos_json: permissions || {},
      clonar_de_rol_id: isUuid(cloneFromBackendId) ? String(cloneFromBackendId) : null,
      activo: true,
    };
    const created = await apiClient.post('/api/v1/roles', payload);
    return adaptRoleFromApi(created);
  },

  async updateRole(roleBackendId, { nombre, descripcion = '', permissions = {}, activo = true }) {
    const updated = await apiClient.put(`/api/v1/roles/${roleBackendId}`, {
      nombre: String(nombre || '').trim(),
      descripcion: String(descripcion || '').trim() || null,
      permisos_json: permissions,
      activo: Boolean(activo),
    });
    return adaptRoleFromApi(updated);
  },

  async deleteRole(roleBackendId) {
    return apiClient.delete(`/api/v1/roles/${roleBackendId}`);
  },

  // ── Usuarios ───────────────────────────────────────────────────────────────
  async listUsuarios({
    sucursal_id,
    rol_id,
    activo,
    q,
    limit = 25,
    offset = 0,
    sucursalesMap,
    tiposDocMap,
  } = {}) {
    const res = await apiClient.get('/api/v1/usuarios', {
      params: { sucursal_id, rol_id, activo, q, limit, offset },
    });
    const items = Array.isArray(res?.items) ? res.items : [];
    return {
      total: Number(res?.total ?? items.length),
      limit: Number(res?.limit ?? limit),
      offset: Number(res?.offset ?? offset),
      items: items.map((u) => adaptUserFromApi(u, { sucursalesMap, tiposDocMap })),
    };
  },

  async createUsuario(payload, { sucursalesMap, tiposDocMap } = {}) {
    const created = await apiClient.post('/api/v1/usuarios', payload);
    return adaptUserFromApi(created, { sucursalesMap, tiposDocMap });
  },

  async updateUsuario(usuarioId, payload, { sucursalesMap, tiposDocMap } = {}) {
    const updated = await apiClient.put(`/api/v1/usuarios/${usuarioId}`, payload);
    return adaptUserFromApi(updated, { sucursalesMap, tiposDocMap });
  },

  async toggleUsuarioEstado(usuarioId, activo, { sucursalesMap, tiposDocMap } = {}) {
    const updated = await apiClient.patch(`/api/v1/usuarios/${usuarioId}/estado`, {
      activo: Boolean(activo),
    });
    return adaptUserFromApi(updated, { sucursalesMap, tiposDocMap });
  },

  // ── Auditoría (Solo lectura estricta + Exportación CSV) ────────────────────
  async listAuditoria({
    sucursal_id,
    modulo,
    tipo_accion,
    usuario_id,
    desde,
    hasta,
    q,
    limit = 25,
    offset = 0,
    branchNameMap = new Map(),
  } = {}) {
    const res = await apiClient.get('/api/v1/auditoria', {
      params: {
        sucursal_id,
        modulo,
        tipo_accion,
        usuario_id,
        desde,
        hasta,
        q,
        limit,
        offset,
      },
    });
    const items = Array.isArray(res?.items) ? res.items : [];
    return {
      total: Number(res?.total ?? items.length),
      limit: Number(res?.limit ?? limit),
      offset: Number(res?.offset ?? offset),
      items: items.map((row) => adaptAuditoriaFromApi(row, branchNameMap)),
    };
  },

  async exportAuditoriaCsv({
    sucursal_id,
    modulo,
    tipo_accion,
    usuario_id,
    desde,
    hasta,
    q,
  } = {}) {
    return apiClient.get('/api/v1/auditoria/export', {
      params: { sucursal_id, modulo, tipo_accion, usuario_id, desde, hasta, q },
      headers: { Accept: 'text/csv' },
    });
  },
};

export default iamService;
