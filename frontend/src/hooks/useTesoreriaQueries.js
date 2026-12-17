import { useCallback, useMemo } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  TESORERIA_STALE_TIMES,
  iamKeys,
  posKeys,
  tesoreriaKeys,
} from '../lib/queryClient';
import tesoreriaService, { isUuid } from '../services/tesoreriaService';
import { isApiEnabled } from '../services/apiClient';
import { loadSucursales } from '../components/rendiciones/rendicionesUtils';
import { useIamApiReady, useSucursalesQuery } from './useIamQueries';

export { TESORERIA_STALE_TIMES, tesoreriaKeys, useQueryClient };

/** Hook oficial de sucursales para Tesorería: usa `useSucursalesQuery()` en modo API con fallback offline. */
export const useRendicionesSucursales = () => {
  const apiMode = isApiEnabled();
  const query = useSucursalesQuery();

  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(query.data) && query.data.length > 0) {
      return query.data;
    }
    return loadSucursales();
  }, [apiMode, query.data]);

  return { sucursales, refetchSucursales: query.refetch, isLoading: query.isLoading };
};

const compactParams = (raw = {}) => {
  const clean = {};
  Object.keys(raw || {})
    .sort()
    .forEach((key) => {
      const val = raw[key];
      if (val !== undefined && val !== null && val !== '') {
        clean[key] = val;
      }
    });
  return clean;
};

/* ──────────────────────────────────────────────────────────────────────────
   A. Proveedores (MAESTROS: 5 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useProveedoresQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: tesoreriaKeys.proveedoresList(clean),
    queryFn: () => tesoreriaService.listProveedores(clean),
    staleTime: TESORERIA_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   B. Balance Inicial (MAESTROS: 5 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useBalanceInicialQuery = (filters = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 100, offset: 0, ...filters }),
    [filters],
  );

  return useQuery({
    queryKey: tesoreriaKeys.balanceInicial(clean),
    queryFn: () => tesoreriaService.listBalanceInicial(clean),
    staleTime: TESORERIA_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   C. Cuentas Financieras (MAESTROS: 5 min) y Liquidez (OPERATIVOS: 1 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useCuentasFinancierasQuery = (filters = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 100, offset: 0, ...filters }),
    [filters],
  );

  return useQuery({
    queryKey: tesoreriaKeys.cuentasFinancieras(clean),
    queryFn: () => tesoreriaService.listCuentasFinancieras(clean),
    staleTime: TESORERIA_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useLiquidezQuery = (filters = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, cuentas = [], ...rest } = options;
  const clean = useMemo(() => compactParams(filters), [filters]);

  return useQuery({
    queryKey: tesoreriaKeys.liquidez(clean),
    queryFn: () => tesoreriaService.getLiquidez(clean, { cuentas }),
    staleTime: TESORERIA_STALE_TIMES.OPERATIVOS,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   D. Movimientos de Tesorería / Kardex (OPERATIVOS: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useMovimientosTesoreriaQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: tesoreriaKeys.movimientosList(clean),
    queryFn: () => tesoreriaService.listMovimientosTesoreria(clean),
    staleTime: TESORERIA_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   E. Cuentas por Cobrar y por Pagar (OPERATIVOS: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useCuentasCobrarPagarQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: tesoreriaKeys.cuentasCobrarPagarList(clean),
    queryFn: () => tesoreriaService.listCuentasCobrarPagar(clean),
    staleTime: TESORERIA_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useCuentaCobrarPagarDetailQuery = (cuentaId, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const validId = isUuid(cuentaId);

  return useQuery({
    queryKey: tesoreriaKeys.cuentaCobrarPagarDetail(cuentaId),
    queryFn: () => tesoreriaService.getCuentaCobrarPagar(cuentaId),
    staleTime: TESORERIA_STALE_TIMES.OPERATIVOS,
    enabled: apiReady && validId && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   F. Rendiciones de Gastos (OPERATIVOS: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useRendicionesQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: tesoreriaKeys.rendicionesList(clean),
    queryFn: () => tesoreriaService.listRendiciones(clean),
    staleTime: TESORERIA_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Invalidación Cruzada Atómica del Dominio Tesorería
   ────────────────────────────────────────────────────────────────────────── */

const invalidateKeyGroup = (qc, keysList) =>
  Promise.all(keysList.map((queryKey) => qc.invalidateQueries({ queryKey })));

export const invalidateAfterBalanceInicialMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.balanceInicial(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterCuentasFinancierasMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.cuentasFinancieras(),
    tesoreriaKeys.liquidez(),
    tesoreriaKeys.movimientosAll(),
    iamKeys.cuentasFinancieras(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterTransferenciaOConciliacionMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.cuentasFinancieras(),
    tesoreriaKeys.liquidez(),
    tesoreriaKeys.movimientosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterProveedoresMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.proveedoresAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterCxcCxpMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.cuentasCobrarPagarAll(),
    tesoreriaKeys.cuentasFinancieras(),
    tesoreriaKeys.liquidez(),
    tesoreriaKeys.movimientosAll(),
    posKeys.cajaSesionesAll(),
    ['caja-activa'],
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterRendicionMutation = (qc) =>
  invalidateKeyGroup(qc, [
    tesoreriaKeys.rendicionesAll(),
    tesoreriaKeys.cuentasFinancieras(),
    tesoreriaKeys.liquidez(),
    tesoreriaKeys.movimientosAll(),
    posKeys.cajaSesionesAll(),
    ['caja-activa'],
    iamKeys.auditoriaAll(),
  ]);

export const useTesoreriaInvalidation = () => {
  const qc = useQueryClient();

  const onBalanceInicialMutated = useCallback(
    () => invalidateAfterBalanceInicialMutation(qc),
    [qc],
  );
  const onCuentasFinancierasMutated = useCallback(
    () => invalidateAfterCuentasFinancierasMutation(qc),
    [qc],
  );
  const onTransferenciaOConciliacionMutated = useCallback(
    () => invalidateAfterTransferenciaOConciliacionMutation(qc),
    [qc],
  );
  const onProveedoresMutated = useCallback(
    () => invalidateAfterProveedoresMutation(qc),
    [qc],
  );
  const onCxcCxpMutated = useCallback(
    () => invalidateAfterCxcCxpMutation(qc),
    [qc],
  );
  const onRendicionMutated = useCallback(
    () => invalidateAfterRendicionMutation(qc),
    [qc],
  );

  return useMemo(
    () => ({
      onBalanceInicialMutated,
      onCuentasFinancierasMutated,
      onTransferenciaOConciliacionMutated,
      onProveedoresMutated,
      onCxcCxpMutated,
      onRendicionMutated,
    }),
    [
      onBalanceInicialMutated,
      onCuentasFinancierasMutated,
      onTransferenciaOConciliacionMutated,
      onProveedoresMutated,
      onCxcCxpMutated,
      onRendicionMutated,
    ],
  );
};
