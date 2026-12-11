/**
 * @fileoverview Cliente HTTP centralizado para ERSOFT v1.1.0 (FastAPI Backend).
 *
 * Prepara la transición progresiva desde `localStorage` hacia la API modular en FastAPI:
 * - Lee `import.meta.env.VITE_API_URL` sin romper el modo local cuando no está configurada.
 * - Adjunta automáticamente `Authorization: Bearer <token>` desde la sesión activa.
 * - Estandariza el manejo de errores HTTP (`401`, `403`, `422`, `500`, red y timeout) mediante `ApiError`.
 */

const TOKEN_STORAGE_KEYS = ['ersoft_token', 'ersoft_access_token'];
const USER_SESSION_KEY = 'ersoft_user';
const DEFAULT_TIMEOUT_MS = 15000;

let isPageUnloading = false;
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', () => {
    isPageUnloading = true;
  });
  window.addEventListener('pageshow', () => {
    isPageUnloading = false;
  });
}

/**
 * Obtiene la URL base configurada en `VITE_API_URL` sin barra final (`/`).
 * Compatible tanto con Vite (`import.meta.env`) como con entornos de test en Node.
 *
 * @returns {string} URL base normalizada o cadena vacía si no está definida.
 */
export const getApiBaseUrl = () => {
  const viteUrl = typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_API_URL
    : '';
  const fallbackEnv = viteUrl || (typeof globalThis !== 'undefined' && globalThis.process?.env?.VITE_API_URL) || '';
  return String(fallbackEnv).trim().replace(/\/+$/, '');
};

/**
 * Indica si la capa de API remota (FastAPI) está habilitada.
 * Permite activar endpoints progresivamente por módulo manteniendo `localStorage` como fallback seguro.
 *
 * @returns {boolean} `true` cuando `VITE_API_URL` contiene una URL activa.
 */
export const isApiEnabled = () => Boolean(getApiBaseUrl());

/**
 * Recupera el token JWT de la sesión activa (`sessionStorage` o `localStorage`).
 * Soporta tanto claves dedicadas (`ersoft_token`) como la sesión actual de `AuthContext` (`ersoft_user`).
 *
 * @returns {string|null} Token Bearer o `null` si no existe sesión autenticada con JWT.
 */
export const getAuthToken = () => {
  if (typeof window === 'undefined') return null;

  try {
    for (const key of TOKEN_STORAGE_KEYS) {
      const fromSession = window.sessionStorage?.getItem(key);
      if (fromSession && fromSession.trim()) return fromSession.trim();
      const fromLocal = window.localStorage?.getItem(key);
      if (fromLocal && fromLocal.trim()) return fromLocal.trim();
    }

    const rawUser = window.sessionStorage?.getItem(USER_SESSION_KEY)
      || window.localStorage?.getItem(USER_SESSION_KEY);
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      const userToken = parsed?.access_token || parsed?.token || null;
      if (userToken && String(userToken).trim()) return String(userToken).trim();
    }
  } catch {
    return null;
  }

  return null;
};

/**
 * Almacena el token JWT emitido por FastAPI (`/api/v1/auth/login`).
 *
 * @param {string} token - JWT de acceso.
 * @param {boolean} [persist=false] - Si es `true`, persiste en `localStorage`; por defecto usa `sessionStorage`.
 */
export const setAuthToken = (token, persist = false) => {
  if (typeof window === 'undefined') return;
  const clean = String(token || '').trim();
  if (!clean) return;
  if (persist) {
    window.localStorage?.setItem('ersoft_token', clean);
  } else {
    window.sessionStorage?.setItem('ersoft_token', clean);
  }
};

/**
 * Elimina los tokens JWT almacenados al cerrar sesión o recibir `401 Unauthorized`.
 */
export const clearAuthToken = () => {
  if (typeof window === 'undefined') return;
  TOKEN_STORAGE_KEYS.forEach((key) => {
    window.sessionStorage?.removeItem(key);
    window.localStorage?.removeItem(key);
  });
};

/**
 * Error estandarizado para respuestas HTTP y fallos de transporte de la API de ERSOFT.
 */
export class ApiError extends Error {
  /**
   * @param {Object} params
   * @param {number} params.status - Código de estado HTTP (`0` en errores de red/timeout).
   * @param {string} params.code - Código semántico (`UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `SERVER_ERROR`, etc.).
   * @param {string} params.message - Mensaje legible para mostrar en UI.
   * @param {any} [params.details=null] - Detalle estructurado (ej. errores Pydantic de FastAPI en `422`).
   * @param {any} [params.raw=null] - Cuerpo crudo devuelto por el servidor.
   * @param {string} [params.endpoint=''] - Ruta invocada.
   */
  constructor({ status, code, message, details = null, raw = null, endpoint = '' }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.raw = raw;
    this.endpoint = endpoint;
  }
}

/**
 * Extrae un mensaje legible desde respuestas de error de FastAPI / Pydantic (`{ detail: ... }`).
 *
 * @param {any} payload
 * @returns {{ message: string|null, details: any }}
 */
const parseFastApiErrorPayload = (payload) => {
  if (!payload) return { message: null, details: null };
  if (typeof payload === 'string') return { message: payload.trim() || null, details: null };

  const detail = payload.detail ?? payload.message ?? payload.errors ?? null;
  if (typeof detail === 'string') {
    return { message: detail, details: detail };
  }
  if (Array.isArray(detail)) {
    const formatted = detail
      .map((err) => {
        const loc = Array.isArray(err?.loc)
          ? err.loc.filter((seg) => seg !== 'body').join('.')
          : '';
        const msg = err?.msg || err?.message || 'Valor inválido';
        return loc ? `${loc}: ${msg}` : msg;
      })
      .join(' | ');
    return { message: formatted || 'Error de validación en los datos enviados.', details: detail };
  }
  if (detail && typeof detail === 'object') {
    return { message: detail.message || JSON.stringify(detail), details: detail };
  }
  return { message: null, details: payload };
};

/**
 * Construye una instancia estandarizada de `ApiError` según el código HTTP.
 *
 * @param {number} status
 * @param {any} payload
 * @param {string} endpoint
 * @returns {ApiError}
 */
const createHttpApiError = (status, payload, endpoint, { suppressUnauthorizedEvent = false } = {}) => {
  const { message: serverMsg, details } = parseFastApiErrorPayload(payload);

  if (status === 401) {
    if (
      !suppressUnauthorizedEvent
      && !isPageUnloading
      && typeof window !== 'undefined'
      && typeof window.dispatchEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent('ersoft:unauthorized', { detail: { endpoint } }));
    }
    return new ApiError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: serverMsg || 'Tu sesión ha expirado o no es válida. Inicia sesión nuevamente.',
      details,
      raw: payload,
      endpoint,
    });
  }

  if (status === 403) {
    return new ApiError({
      status: 403,
      code: 'FORBIDDEN',
      message: serverMsg || 'No tienes permisos suficientes para realizar esta operación en esta sucursal.',
      details,
      raw: payload,
      endpoint,
    });
  }

  if (status === 422) {
    return new ApiError({
      status: 422,
      code: 'VALIDATION_ERROR',
      message: serverMsg || 'Los datos enviados no cumplen las reglas de validación (HTTP 422).',
      details,
      raw: payload,
      endpoint,
    });
  }

  if (status >= 500) {
    return new ApiError({
      status,
      code: 'SERVER_ERROR',
      message: serverMsg || 'Error interno en el servidor de ERSOFT. Inténtalo nuevamente en unos segundos.',
      details,
      raw: payload,
      endpoint,
    });
  }

  return new ApiError({
    status,
    code: 'HTTP_ERROR',
    message: serverMsg || `Error en la solicitud HTTP (${status}).`,
    details,
    raw: payload,
    endpoint,
  });
};

const buildUrl = (endpoint, params) => {
  const baseUrl = getApiBaseUrl();
  const isAbsolute = /^https?:\/\//i.test(endpoint);
  const normalizedPath = isAbsolute
    ? endpoint
    : `${baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  if (!params || typeof params !== 'object') return normalizedPath;

  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val === undefined || val === null || val === '') return;
    if (Array.isArray(val)) {
      val.forEach((item) => searchParams.append(key, String(item)));
    } else {
      searchParams.append(key, String(val));
    }
  });
  const qs = searchParams.toString();
  if (!qs) return normalizedPath;
  return `${normalizedPath}${normalizedPath.includes('?') ? '&' : '?'}${qs}`;
};

const isRawBody = (body) => (
  body === null
  || body === undefined
  || typeof body === 'string'
  || (typeof FormData !== 'undefined' && body instanceof FormData)
  || (typeof Blob !== 'undefined' && body instanceof Blob)
  || (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams)
);

/**
 * Ejecuta una petición HTTP contra el backend FastAPI de ERSOFT.
 *
 * @template T
 * @param {string} endpoint - Ruta relativa (ej. `'/api/v1/ventas'`) o URL absoluta.
 * @param {Object} [options={}]
 * @param {string} [options.method='GET']
 * @param {any} [options.body]
 * @param {Record<string, string|number|boolean|undefined|null>} [options.params]
 * @param {Record<string, string>} [options.headers]
 * @param {string} [options.token] - Permite sobreescribir el token Bearer puntual.
 * @param {boolean} [options.skipAuth=false] - Omite el header `Authorization`.
 * @param {number} [options.timeoutMs=15000] - Tiempo máximo de espera en milisegundos.
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<T>}
 */
export const request = async (endpoint, options = {}) => {
  const {
    method = 'GET',
    body,
    params,
    headers: customHeaders = {},
    token: overrideToken,
    skipAuth = false,
    suppressUnauthorizedEvent = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal: externalSignal,
  } = options;

  if (!/^https?:\/\//i.test(endpoint) && !isApiEnabled()) {
    throw new ApiError({
      status: 0,
      code: 'API_DISABLED',
      message: 'VITE_API_URL no está configurada; ERSOFT opera actualmente en modo localStorage.',
      endpoint,
    });
  }

  const url = buildUrl(endpoint, params);
  const headers = new Headers({
    Accept: 'application/json',
    ...customHeaders,
  });

  if (!skipAuth && !headers.has('Authorization')) {
    const token = overrideToken ?? getAuthToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let preparedBody = body;
  if (body !== undefined && !isRawBody(body)) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json; charset=utf-8');
    }
    preparedBody = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timeoutId = timeoutMs > 0
    ? setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs)
    : null;

  const abortFromExternal = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener('abort', abortFromExternal, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: method.toUpperCase(),
      headers,
      body: ['GET', 'HEAD'].includes(method.toUpperCase()) ? undefined : preparedBody,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    let parsedPayload = null;
    if (response.status !== 204) {
      if (contentType.includes('application/json')) {
        parsedPayload = await response.json().catch(() => null);
      } else {
        const text = await response.text().catch(() => '');
        parsedPayload = text || null;
      }
    }

    if (!response.ok) {
      throw createHttpApiError(response.status, parsedPayload, endpoint, {
        suppressUnauthorizedEvent,
      });
    }

    return parsedPayload;
  } catch (err) {
    if (err instanceof ApiError) throw err;

    const isTimeout = err?.name === 'TimeoutError'
      || controller.signal.reason?.name === 'TimeoutError';

    const isAbort = !isTimeout && (
      isPageUnloading
      || err?.name === 'AbortError'
      || Boolean(externalSignal?.aborted)
      || Boolean(controller.signal.aborted)
    );
    if (isAbort) {
      throw new ApiError({
        status: 0,
        code: 'ABORT_ERROR',
        message: 'Solicitud cancelada por recarga o cambio de vista.',
        raw: err,
        endpoint,
      });
    }

    if (isTimeout) {
      throw new ApiError({
        status: 0,
        code: 'TIMEOUT_ERROR',
        message: 'El servidor tardó demasiado en responder. Verifica tu conexión e inténtalo nuevamente.',
        raw: err,
        endpoint,
      });
    }

    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'No se pudo conectar con el servidor de ERSOFT. Verifica que el backend esté en ejecución.',
      raw: err,
      endpoint,
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', abortFromExternal);
  }
};

export const apiClient = {
  isApiEnabled,
  getBaseUrl: getApiBaseUrl,
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  request,
  get: (endpoint, options = {}) => request(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'PUT', body }),
  patch: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'PATCH', body }),
  delete: (endpoint, options = {}) => request(endpoint, { ...options, method: 'DELETE' }),
};

export default apiClient;
