/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useState } from 'react';
import {
  DEFAULT_METODOS_PAGO,
  normalizeMetodoPago,
  normalizeMetodosPagoList,
  resolveAccountForPaymentMethod,
} from '../utils/treasuryLedger';
import {
  iamKeys,
  useEmpresaQuery,
  useMetodosPagoQuery,
  useQueryClient,
} from '../hooks/useIamQueries';
import { getAuthToken, isApiEnabled } from '../services/apiClient';
import iamService from '../services/iamService';

export { resolveAccountForPaymentMethod };

const EmpresaContext = createContext();

export const useEmpresa = () => useContext(EmpresaContext);

const METODOS_PAGO_KEY = 'ersoft_metodos_pago';
const EMPRESA_KEY = 'ersoft_empresa';

const loadMetodosPago = () => {
  try {
    const raw = localStorage.getItem(METODOS_PAGO_KEY);
    if (!raw) {
      const seeded = normalizeMetodosPagoList(DEFAULT_METODOS_PAGO);
      localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    const normalized = normalizeMetodosPagoList(parsed);
    localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(normalized));
    return normalized;
  } catch {
    return normalizeMetodosPagoList(DEFAULT_METODOS_PAGO);
  }
};

const DEFAULT_EMPRESA = {
  razonSocial: 'ERSOFT S.A.C.',
  nombreComercial: 'ER-Soft',
  tipoDocumento: 'RUC',
  ruc: '20123456789',
  logoPath: null,
  distrito: 'Miraflores',
  ciudad: 'Lima',
  direccion: 'Av. Pardo y Aliaga 640, Piso 3',
  telefono: '975262030',
  email: 'contacto@ersoft.com',
  codigoEstablecimiento: '0000',
  ubigeo: '150122',
  encargado: 'Alexander Lee',
  limiteCajasSimultaneas: 2,
  modo_facturacion: 'INTERNO_PRE_FORMALIZACION',
  nubefact_ruta_api: '',
  nubefact_token: '',
  tiene_nubefact_token: false,
  formato_de_pdf: 'TICKET',
  enviar_automaticamente_a_la_sunat: true,
  enviar_automaticamente_al_cliente: false,
  usuario_sol_secundario: '',
  certificado_digital: null,
  serieFactura: 'F001',
  serieBoleta: 'B001',
  igv: '18',
  moneda: 'PEN',
  pieFactura: 'Gracias por su preferencia. Para consultas: contacto@ersoft.com',
  cuentaBancaria: '194-1234567890-1-23 (BCP)',
  qrPath: null,
};

export const EmpresaProvider = ({ children }) => {
  const queryClient = useQueryClient();

  const [localEmpresa, setLocalEmpresa] = useState(() => {
    try {
      const saved = localStorage.getItem(EMPRESA_KEY);
      if (!saved) return DEFAULT_EMPRESA;
      const parsed = JSON.parse(saved);
      if (parsed.tipoDocumento === 'RUS') {
        parsed.tipoDocumento = 'RUC';
      }
      return { ...DEFAULT_EMPRESA, ...parsed };
    } catch {
      return DEFAULT_EMPRESA;
    }
  });

  const [localMetodosPago, setLocalMetodosPago] = useState(() => loadMetodosPago());

  const empresaQuery = useEmpresaQuery(DEFAULT_EMPRESA);
  const metodosQuery = useMetodosPagoQuery();

  const empresa = isApiEnabled() && empresaQuery.data
    ? empresaQuery.data
    : localEmpresa;

  const metodosPago =
    isApiEnabled() && Array.isArray(metodosQuery.data) && metodosQuery.data.length > 0
      ? metodosQuery.data
      : localMetodosPago;

  const empresaLoading = isApiEnabled() ? empresaQuery.isFetching : false;

  const persistLocalEmpresa = useCallback((nextEmp) => {
    localStorage.setItem(EMPRESA_KEY, JSON.stringify(nextEmp));
    setLocalEmpresa(nextEmp);
    return nextEmp;
  }, []);

  const persistLocalMetodos = useCallback((nextList) => {
    localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(nextList));
    setLocalMetodosPago(nextList);
    return nextList;
  }, []);

  const refreshEmpresa = useCallback(async () => {
    if (!isApiEnabled() || !getAuthToken()) return empresa;
    const res = await empresaQuery.refetch({ throwOnError: true });
    return res.data || empresa;
  }, [empresa, empresaQuery]);

  const refreshMetodosPago = useCallback(async () => {
    if (isApiEnabled() && getAuthToken()) {
      const res = await metodosQuery.refetch({ throwOnError: true });
      return Array.isArray(res.data) && res.data.length > 0 ? res.data : metodosPago;
    }
    const localList = loadMetodosPago();
    setLocalMetodosPago(localList);
    return localList;
  }, [metodosPago, metodosQuery]);

  const updateEmpresa = useCallback((newData) => {
    const merged = { ...empresa, ...newData };
    if (isApiEnabled() && getAuthToken()) {
      return iamService.updateEmpresa(merged, empresa).then((saved) => {
        localStorage.setItem(EMPRESA_KEY, JSON.stringify(saved));
        queryClient.setQueryData(iamKeys.empresa(), saved);
        queryClient.invalidateQueries({ queryKey: iamKeys.empresa() });
        queryClient.invalidateQueries({ queryKey: iamKeys.sucursales() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        return saved;
      });
    }
    return persistLocalEmpresa(merged);
  }, [empresa, persistLocalEmpresa, queryClient]);

  const saveMetodosPago = useCallback((nextList) => {
    const normalized = normalizeMetodosPagoList(nextList);
    return persistLocalMetodos(normalized);
  }, [persistLocalMetodos]);

  const upsertMetodoPago = useCallback((metodoData) => {
    if (isApiEnabled() && getAuthToken()) {
      return (async () => {
        const isExisting = iamService.isUuid(metodoData.id);
        const saved = isExisting
          ? await iamService.updateMetodoPago(metodoData.id, metodoData, metodosPago)
          : await iamService.createMetodoPago(metodoData, metodosPago);
        const next = isExisting
          ? metodosPago.map((m) => (String(m.id) === String(saved.id) ? saved : m))
          : [...metodosPago, saved];
        localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(next));
        queryClient.setQueryData(iamKeys.metodosPago(), next);
        queryClient.invalidateQueries({ queryKey: iamKeys.metodosPago() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        return saved;
      })();
    }

    const normalizedItem = normalizeMetodoPago(metodoData);
    const exists = metodosPago.some((m) => String(m.id) === String(normalizedItem.id));
    const next = exists
      ? metodosPago.map((m) => (String(m.id) === String(normalizedItem.id) ? normalizedItem : m))
      : [...metodosPago, normalizedItem];
    saveMetodosPago(next);
    return normalizedItem;
  }, [metodosPago, queryClient, saveMetodosPago]);

  const toggleMetodoPagoActivo = useCallback((id) => {
    const current = metodosPago.find((m) => String(m.id) === String(id));
    if (!current) return null;

    if (isApiEnabled() && getAuthToken() && iamService.isUuid(id)) {
      return (async () => {
        const updated = await iamService.toggleMetodoPagoEstado(id, !current.activo);
        const next = metodosPago.map((m) => (String(m.id) === String(id) ? updated : m));
        localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(next));
        queryClient.setQueryData(iamKeys.metodosPago(), next);
        queryClient.invalidateQueries({ queryKey: iamKeys.metodosPago() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        return updated;
      })();
    }

    const next = metodosPago.map((m) =>
      String(m.id) === String(id) ? { ...m, activo: !m.activo } : m,
    );
    saveMetodosPago(next);
    return next.find((m) => String(m.id) === String(id)) || null;
  }, [metodosPago, queryClient, saveMetodosPago]);

  const deleteMetodoPago = useCallback((id) => {
    const target = metodosPago.find((m) => String(m.id) === String(id));
    if (String(id) === 'cash' || target?.codigo === 'EFECTIVO' || target?.es_efectivo) {
      throw new Error('El método Efectivo base no puede eliminarse porque sostiene el arqueo de caja.');
    }

    if (isApiEnabled() && getAuthToken() && iamService.isUuid(id)) {
      return (async () => {
        await iamService.deleteMetodoPago(id);
        const next = metodosPago.filter((m) => String(m.id) !== String(id));
        localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(next));
        queryClient.setQueryData(iamKeys.metodosPago(), next);
        queryClient.invalidateQueries({ queryKey: iamKeys.metodosPago() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
      })();
    }

    const next = metodosPago.filter((m) => String(m.id) !== String(id));
    saveMetodosPago(next);
    return undefined;
  }, [metodosPago, queryClient, saveMetodosPago]);

  return (
    <EmpresaContext.Provider
      value={{
        empresa,
        empresaLoading,
        refreshEmpresa,
        updateEmpresa,
        metodosPago,
        saveMetodosPago,
        upsertMetodoPago,
        toggleMetodoPagoActivo,
        deleteMetodoPago,
        refreshMetodosPago,
        resolveAccountForPaymentMethod,
      }}
    >
      {children}
    </EmpresaContext.Provider>
  );
};
