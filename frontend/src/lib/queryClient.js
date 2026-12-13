import { QueryClient } from '@tanstack/react-query';

export const IAM_STALE_TIMES = {
  CATALOGOS_BASE: 30 * 60 * 1000, // 30 min: tipos-documento, unidades-medida, cuentas-financieras
  ORGANIZACION: 5 * 60 * 1000,    // 5 min: auth/me, empresa, sucursales, series, metodos-pago, roles
  OPERATIVOS: 60 * 1000,          // 1 min: usuarios, auditoria (paginados)
};

export const CATALOGO_STALE_TIMES = {
  MAESTROS: 5 * 60 * 1000,        // 5 min: categorias, almacenes, lotes
  OPERATIVOS: 60 * 1000,          // 1 min: productos, servicios, kardex, traspasos
};

export const iamKeys = {
  me: () => ['auth', 'me'],

  catalogosBase: () => ['catalogos-base'],
  tiposDocumento: () => ['catalogos-base', 'tipos-documento'],
  unidadesMedida: () => ['catalogos-base', 'unidades-medida'],
  cuentasFinancieras: () => ['catalogos-base', 'cuentas-financieras'],

  empresa: () => ['empresa'],
  sucursales: () => ['sucursales'],
  series: (filters) => (filters ? ['series', filters] : ['series']),
  metodosPago: () => ['metodos-pago'],
  roles: () => ['roles'],

  usuariosAll: () => ['usuarios'],
  usuariosList: (params = {}) => ['usuarios', 'list', params],

  auditoriaAll: () => ['auditoria'],
  auditoriaList: (params = {}) => ['auditoria', 'list', params],
};

export const catalogoKeys = {
  categorias: (filters) => (filters ? ['categorias', filters] : ['categorias']),
  productosAll: () => ['productos'],
  productosList: (params = {}) => ['productos', 'list', params],
  productoDetail: (id) => ['productos', 'detail', String(id ?? '')],
  serviciosAll: () => ['servicios'],
  serviciosList: (params = {}) => ['servicios', 'list', params],
};

export const logisticaKeys = {
  almacenes: (filters) => (filters ? ['almacenes', filters] : ['almacenes']),
  lotesAll: () => ['lotes'],
  lotesList: (params = {}) => ['lotes', 'list', params],
  kardexAll: () => ['kardex'],
  kardexList: (params = {}) => ['kardex', 'list', params],
  traspasosAll: () => ['traspasos'],
  traspasosList: (params = {}) => ['traspasos', 'list', params],
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 2 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
    },
  },
});

export default queryClient;
