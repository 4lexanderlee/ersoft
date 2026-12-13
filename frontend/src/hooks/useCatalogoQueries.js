import { useCallback, useMemo } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  CATALOGO_STALE_TIMES,
  catalogoKeys,
  iamKeys,
  logisticaKeys,
} from '../lib/queryClient';
import catalogoService, { isUuid } from '../services/catalogoService';
import { useIamApiReady } from './useIamQueries';

export {
  CATALOGO_STALE_TIMES,
  catalogoKeys,
  logisticaKeys,
  useQueryClient,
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
   Maestros de Catálogo y Logística (staleTime: 5 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useCategoriasQuery = (filters, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const cleanFilters = useMemo(
    () => (filters ? compactParams(filters) : undefined),
    [filters],
  );

  return useQuery({
    queryKey: catalogoKeys.categorias(cleanFilters),
    queryFn: () => catalogoService.listCategorias(cleanFilters || {}),
    staleTime: CATALOGO_STALE_TIMES.MAESTROS,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useAlmacenesQuery = (filters, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const cleanFilters = useMemo(
    () => (filters ? compactParams(filters) : undefined),
    [filters],
  );

  return useQuery({
    queryKey: logisticaKeys.almacenes(cleanFilters),
    queryFn: () =>
      catalogoService.listAlmacenes({
        limit: 100,
        offset: 0,
        ...(cleanFilters || {}),
      }),
    staleTime: CATALOGO_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useLotesQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: logisticaKeys.lotesList(clean),
    queryFn: () => catalogoService.listLotes(clean),
    staleTime: CATALOGO_STALE_TIMES.MAESTROS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Listados Operativos Paginados (staleTime: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useProductosQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: catalogoKeys.productosList(clean),
    queryFn: () => catalogoService.listProductos(clean),
    staleTime: CATALOGO_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useProductoDetailQuery = (productoId, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const validId = isUuid(productoId);

  return useQuery({
    queryKey: catalogoKeys.productoDetail(productoId),
    queryFn: () => catalogoService.getProducto(productoId),
    staleTime: CATALOGO_STALE_TIMES.OPERATIVOS,
    enabled: apiReady && validId && enabled,
    ...rest,
  });
};

export const useServiciosQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: catalogoKeys.serviciosList(clean),
    queryFn: () => catalogoService.listServicios(clean),
    staleTime: CATALOGO_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useKardexQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: logisticaKeys.kardexList(clean),
    queryFn: () => catalogoService.listKardex(clean),
    staleTime: CATALOGO_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useTraspasosQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const queryClient = useQueryClient();
  const { enabled = true, ...rest } = options;
  const clean = useMemo(
    () => compactParams({ limit: 25, offset: 0, ...params }),
    [params],
  );

  return useQuery({
    queryKey: logisticaKeys.traspasosList(clean),
    queryFn: () => {
      const cachedBranches = queryClient.getQueryData(iamKeys.sucursales());
      const sucursalesMap = Array.isArray(cachedBranches)
        ? new Map(cachedBranches.map((b) => [String(b.id), b]))
        : null;
      return catalogoService.listTraspasos(clean, { sucursalesMap });
    },
    staleTime: CATALOGO_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Invalidación Cruzada Atómica del Dominio 2
   ────────────────────────────────────────────────────────────────────────── */

const invalidateKeyGroup = (qc, keysList) =>
  Promise.all(
    keysList.map((queryKey) => qc.invalidateQueries({ queryKey })),
  );

export const invalidateAfterCategoriasMutation = (qc) =>
  invalidateKeyGroup(qc, [
    ['categorias'],
    catalogoKeys.productosAll(),
    catalogoKeys.serviciosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterProductosMutation = (qc) =>
  invalidateKeyGroup(qc, [
    catalogoKeys.productosAll(),
    ['almacenes'],
    logisticaKeys.lotesAll(),
    logisticaKeys.kardexAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterServiciosMutation = (qc) =>
  invalidateKeyGroup(qc, [
    catalogoKeys.serviciosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterImportConfirm = (qc) =>
  invalidateKeyGroup(qc, [
    ['categorias'],
    ['almacenes'],
    logisticaKeys.lotesAll(),
    catalogoKeys.productosAll(),
    catalogoKeys.serviciosAll(),
    logisticaKeys.kardexAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterStockMovement = (qc) =>
  invalidateKeyGroup(qc, [
    catalogoKeys.productosAll(),
    ['almacenes'],
    logisticaKeys.lotesAll(),
    logisticaKeys.kardexAll(),
    logisticaKeys.traspasosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterAlmacenesMutation = (qc) =>
  invalidateKeyGroup(qc, [
    ['almacenes'],
    logisticaKeys.lotesAll(),
    catalogoKeys.productosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const invalidateAfterLotesMutation = (qc) =>
  invalidateKeyGroup(qc, [
    logisticaKeys.lotesAll(),
    ['almacenes'],
    catalogoKeys.productosAll(),
    iamKeys.auditoriaAll(),
  ]);

export const useCatalogoInvalidation = () => {
  const qc = useQueryClient();

  const onCategoriasMutated = useCallback(
    () => invalidateAfterCategoriasMutation(qc),
    [qc],
  );
  const onProductosMutated = useCallback(
    () => invalidateAfterProductosMutation(qc),
    [qc],
  );
  const onServiciosMutated = useCallback(
    () => invalidateAfterServiciosMutation(qc),
    [qc],
  );
  const onImportConfirmed = useCallback(
    () => invalidateAfterImportConfirm(qc),
    [qc],
  );
  const onStockMovement = useCallback(
    () => invalidateAfterStockMovement(qc),
    [qc],
  );
  const onAlmacenesMutated = useCallback(
    () => invalidateAfterAlmacenesMutation(qc),
    [qc],
  );
  const onLotesMutated = useCallback(
    () => invalidateAfterLotesMutation(qc),
    [qc],
  );

  return useMemo(
    () => ({
      onCategoriasMutated,
      onProductosMutated,
      onServiciosMutated,
      onImportConfirmed,
      onStockMovement,
      onAlmacenesMutated,
      onLotesMutated,
    }),
    [
      onCategoriasMutated,
      onProductosMutated,
      onServiciosMutated,
      onImportConfirmed,
      onStockMovement,
      onAlmacenesMutated,
      onLotesMutated,
    ],
  );
};
