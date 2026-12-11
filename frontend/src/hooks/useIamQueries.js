import { useMemo } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { ROLES_STORAGE_KEY } from '../data/rbacMatrix';
import { IAM_STALE_TIMES, iamKeys } from '../lib/queryClient';
import { getAuthToken, isApiEnabled } from '../services/apiClient';
import iamService from '../services/iamService';

export { IAM_STALE_TIMES, iamKeys };

const compactParams = (raw = {}) => {
  const clean = {};
  Object.keys(raw)
    .sort()
    .forEach((key) => {
      const val = raw[key];
      if (val !== undefined && val !== null && val !== '') {
        clean[key] = val;
      }
    });
  return clean;
};

export const useIamApiReady = () => {
  const auth = useAuth();
  const authReady = auth?.authReady ?? true;
  const hasUser = Boolean(auth?.user);
  return Boolean(isApiEnabled() && authReady && hasUser && getAuthToken());
};

/* ──────────────────────────────────────────────────────────────────────────
   Auth / Perfil propio (staleTime: 5 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useMeQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.me(),
    queryFn: () => iamService.getMe(),
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Catálogos base SUNAT & Tesorería (staleTime: 30 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useTiposDocumentoQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.tiposDocumento(),
    queryFn: async () => {
      const res = await iamService.listTiposDocumento();
      return Array.isArray(res) ? res : [];
    },
    staleTime: IAM_STALE_TIMES.CATALOGOS_BASE,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useUnidadesMedidaQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.unidadesMedida(),
    queryFn: async () => {
      const res = await iamService.listUnidadesMedida();
      return Array.isArray(res) ? res : [];
    },
    staleTime: IAM_STALE_TIMES.CATALOGOS_BASE,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useCuentasFinancierasCatalogoQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.cuentasFinancieras(),
    queryFn: async () => {
      const res = await iamService.listCuentasFinancierasCatalogo();
      if (!Array.isArray(res)) return [];
      return res.map((c) => ({
        ...c,
        id: String(c.id),
        sucursal_id: c.sucursal_id ? String(c.sucursal_id) : null,
      }));
    },
    staleTime: IAM_STALE_TIMES.CATALOGOS_BASE,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Datos de Organización (staleTime: 5 min)
   ────────────────────────────────────────────────────────────────────────── */

export const useEmpresaQuery = (fallbackEmpresa = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.empresa(),
    queryFn: async () => {
      const emp = await iamService.getEmpresa(fallbackEmpresa);
      localStorage.setItem('ersoft_empresa', JSON.stringify(emp));
      return emp;
    },
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useSucursalesQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.sucursales(),
    queryFn: async () => {
      const res = await iamService.listSucursales({ limit: 100, offset: 0 });
      const items = Array.isArray(res?.items) ? res.items : [];
      if (items.length > 0) {
        localStorage.setItem('ersoft_sucursales', JSON.stringify(items));
      }
      return items;
    },
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useSeriesQuery = (filters, options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;
  const cleanFilters = useMemo(
    () => (filters ? compactParams(filters) : undefined),
    [filters],
  );

  return useQuery({
    queryKey: iamKeys.series(cleanFilters),
    queryFn: async () => {
      const res = await iamService.listSeries({
        limit: 100,
        offset: 0,
        ...(cleanFilters || {}),
      });
      return Array.isArray(res?.items) ? res.items : [];
    },
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useMetodosPagoQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.metodosPago(),
    queryFn: async () => {
      const res = await iamService.listMetodosPago({ limit: 100, offset: 0 });
      const items = Array.isArray(res?.items) ? res.items : [];
      if (items.length > 0) {
        localStorage.setItem('ersoft_metodos_pago', JSON.stringify(items));
      }
      return items;
    },
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

export const useRolesQuery = (options = {}) => {
  const apiReady = useIamApiReady();
  const { enabled = true, ...rest } = options;

  return useQuery({
    queryKey: iamKeys.roles(),
    queryFn: async () => {
      const res = await iamService.listRoles({ limit: 100, offset: 0 });
      const items = Array.isArray(res?.items) ? res.items : [];
      if (items.length > 0) {
        localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(items));
      }
      return items;
    },
    staleTime: IAM_STALE_TIMES.ORGANIZACION,
    enabled: apiReady && enabled,
    ...rest,
  });
};

/* ──────────────────────────────────────────────────────────────────────────
   Listados Operativos Paginados (staleTime: 1 min + keepPreviousData)
   ────────────────────────────────────────────────────────────────────────── */

export const useUsuariosQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const {
    enabled = true,
    sucursales = [],
    tiposDoc = [],
    ...rest
  } = options;

  const cleanParams = useMemo(() => compactParams(params), [params]);

  const query = useQuery({
    queryKey: iamKeys.usuariosList(cleanParams),
    queryFn: () => iamService.listUsuarios(cleanParams),
    staleTime: IAM_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });

  const enrichedData = useMemo(() => {
    if (!query.data) return undefined;
    if (!sucursales.length && !tiposDoc.length) return query.data;

    const sucMap = new Map(sucursales.map((b) => [String(b.id), b]));
    const docMap = new Map(tiposDoc.map((d) => [String(d.id), d]));

    const items = (query.data.items || []).map((u) => {
      const branchObj = u.sucursalId ? sucMap.get(String(u.sucursalId)) : null;
      const docObj = u.tipo_documento_id ? docMap.get(String(u.tipo_documento_id)) : null;
      const branchName = branchObj?.nombre || u.assigned_sucursal_nombre || u.sucursal;
      return {
        ...u,
        docType: docObj?.codigo || u.docType || 'DNI',
        assigned_sucursal_nombre: branchName,
        sucursal: branchName,
        sucursal_nombre: u.es_master ? 'Todas las sucursales' : branchName,
        sucursalName: u.es_master ? 'Todas las sucursales' : branchName,
      };
    });

    return {
      ...query.data,
      items,
    };
  }, [query.data, sucursales, tiposDoc]);

  return {
    ...query,
    data: enrichedData,
  };
};

export const useAuditoriaQuery = (params = {}, options = {}) => {
  const apiReady = useIamApiReady();
  const {
    enabled = true,
    branches = [],
    ...rest
  } = options;

  const cleanParams = useMemo(() => compactParams(params), [params]);

  const query = useQuery({
    queryKey: iamKeys.auditoriaList(cleanParams),
    queryFn: () => iamService.listAuditoria(cleanParams),
    staleTime: IAM_STALE_TIMES.OPERATIVOS,
    placeholderData: keepPreviousData,
    enabled: apiReady && enabled,
    ...rest,
  });

  const enrichedData = useMemo(() => {
    if (!query.data) return undefined;
    if (!branches.length) return query.data;

    const branchNameMap = new Map(
      branches.map((b) => [
        String(b.id),
        b.nombre || b.nombreComercial || `Sede ${b.id}`,
      ]),
    );

    const items = (query.data.items || []).map((row) => {
      if (!row.sucursal_id) return row;
      const resolvedName = branchNameMap.get(String(row.sucursal_id));
      return resolvedName
        ? { ...row, sucursal_nombre: resolvedName }
        : row;
    });

    return {
      ...query.data,
      items,
    };
  }, [query.data, branches]);

  return {
    ...query,
    data: enrichedData,
  };
};

export { useQueryClient };
