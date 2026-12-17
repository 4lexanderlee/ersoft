import { useCallback, useMemo } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  POS_STALE_TIMES,
  catalogoKeys,
  iamKeys,
  logisticaKeys,
  posKeys,
} from '../lib/queryClient';
import posService, { isUuid } from '../services/posService';
import { useIamApiReady } from './useIamQueries';

export { POS_STALE_TIMES, posKeys, useQueryClient };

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
   A. Clientes (staleTime: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useClientesQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const queryClient = useQueryClient();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: posKeys.clientesList(clean),
    queryFn: () => {
      const cachedDocs = queryClient.getQueryData(iamKeys.tiposDocumento());
      const tiposDocMap = Array.isArray(cachedDocs)
        ? new Map(cachedDocs.map((d) => [String(d.id), d]))
        : null;
      return posService.listClientes(clean, { tiposDocMap });
    },
    staleTime: POS_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useClienteDetailQuery = (clienteId, options = {}) => {
  const apiReady = useIamApiReady();
  const queryClient = useQueryClient();
  const { enabled = true, ...rest } = options;
  const validId = isUuid(clienteId);

  return useQuery({
    queryKey: posKeys.clienteDetail(clienteId),
    queryFn: () => {
      const cachedDocs = queryClient.getQueryData(iamKeys.tiposDocumento());
      const tiposDocMap = Array.isArray(cachedDocs)
        ? new Map(cachedDocs.map((d) => [String(d.id), d]))
        : null;
      return posService.getCliente(clienteId, { tiposDocMap });
    },
    staleTime: POS_STALE_TIMES.OPERATIVOS,
    enabled: apiReady && validId && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   B. Promociones (staleTime: 5 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const usePromocionesQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: posKeys.promocionesList(clean),
    queryFn: () => posService.listPromociones(clean),
    staleTime: POS_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   C. Sesiones de Caja (1 min) y Sesión Activa por Sede (30 s)
   ────────────────────────────────────────────────────────────────────────── */

export const useCajaSesionesQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: posKeys.cajaSesionesList(clean),
    queryFn: () => posService.listCajaSesiones(clean),
    staleTime: POS_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useCajaActivaQuery = (sucursalId, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const validSucursalId = isUuid(sucursalId) ? String(sucursalId) : undefined;

  return useQuery({
    queryKey: posKeys.cajaActiva(validSucursalId),
    queryFn: () => posService.getCajaActiva(validSucursalId || null),
    staleTime: POS_STALE_TIMES.cajaActiva,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   D. Ventas POS y TBF (staleTime: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useVentasQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: posKeys.ventasList(clean),
    queryFn: () => posService.listVentas(clean),
    staleTime: POS_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useVentaDetailQuery = (ventaId, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const validId = isUuid(ventaId);

  return useQuery({
    queryKey: posKeys.ventaDetail(ventaId),
    queryFn: () => posService.getVenta(ventaId),
    staleTime: POS_STALE_TIMES.OPERATIVOS,
    enabled: apiReady && validId && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Invalidación Cruzada Atómica del Dominio 3
   ────────────────────────────────────────────────────────────────────────── */

const invalidateKeyGroup = (qc, keysList) =>
  Promise.all(keysList.map((queryKey) => qc.invalidateQueries({ queryKey })));

export const invalidateAfterClientesMutation = (qc) =>
  invalidateKeyGroup(qc, [posKeys.clientesAll(), iamKeys.auditoriaAll()]);

export const invalidateAfterPromocionesMutation = (qc) =>
  invalidateKeyGroup(qc, [posKeys.promocionesAll(), iamKeys.auditoriaAll()]);

export const invalidateAfterCajaMutation = (qc) =>
  invalidateKeyGroup(qc, [
    posKeys.cajaSesionesAll(),
    ['caja-activa'],
    iamKeys.cuentasFinancieras(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterVentaMutation = (qc) =>
  invalidateKeyGroup(qc, [
    posKeys.ventasAll(),
    posKeys.cajaSesionesAll(),
    ['caja-activa'],
    catalogoKeys.productosAll(),
    ['almacenes'],
    logisticaKeys.lotesAll(),
    logisticaKeys.kardexAll(),
    posKeys.clientesAll(),
    iamKeys.cuentasFinancieras(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterVincularSol = (qc) =>
  invalidateKeyGroup(qc, [posKeys.ventasAll(), iamKeys.auditoriaAll()]);

export const usePosInvalidation = () => {
  const qc = useQueryClient();

  const onClientesMutated = useCallback(
    () => invalidateAfterClientesMutation(qc),
    [qc],
  );
  const onPromocionesMutated = useCallback(
    () => invalidateAfterPromocionesMutation(qc),
    [qc],
  );
  const onCajaMutated = useCallback(
    () => invalidateAfterCajaMutation(qc),
    [qc],
  );
  const onVentaMutated = useCallback(
    () => invalidateAfterVentaMutation(qc),
    [qc],
  );
  const onVentaSolVinculado = useCallback(
    () => invalidateAfterVincularSol(qc),
    [qc],
  );

  return useMemo(
    () => ({
      onClientesMutated,
      onPromocionesMutated,
      onCajaMutated,
      onVentaMutated,
      onVentaSolVinculado,
    }),
    [
      onClientesMutated,
      onPromocionesMutated,
      onCajaMutated,
      onVentaMutated,
      onVentaSolVinculado,
    ],
  );
};
