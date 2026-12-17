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

export const POS_STALE_TIMES = {
  MAESTROS: 5 * 60 * 1000,        // 5 min: promociones
  OPERATIVOS: 60 * 1000,          // 1 min: clientes, caja, ventas
  CAJA_ACTIVA: 30 * 1000,         // 30 seg: sesión de caja activa por sede
  cajaActiva: 30 * 1000,
};

export const TESORERIA_STALE_TIMES = {
  MAESTROS: 5 * 60 * 1000,        // 5 min: proveedores, balance inicial, cuentas financieras
  OPERATIVOS: 60 * 1000,          // 1 min: liquidez, movimientos, CxC/CxP, rendiciones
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

export const posKeys = {
  clientesAll: () => ['clientes'],
  clientesList: (params = {}) => ['clientes', 'list', params],
  clienteDetail: (id) => ['clientes', 'detail', String(id ?? '')],

  promocionesAll: () => ['promociones'],
  promocionesList: (params = {}) => ['promociones', 'list', params],

  cajaSesionesAll: () => ['caja-sesiones'],
  cajaSesionesList: (params = {}) => ['caja-sesiones', 'list', params],
  cajaActiva: (sucursalId) =>
    sucursalId ? ['caja-activa', String(sucursalId)] : ['caja-activa'],

  ventasAll: () => ['ventas'],
  ventasList: (params = {}) => ['ventas', 'list', params],
  ventaDetail: (id) => ['ventas', 'detail', String(id ?? '')],
};

export const tesoreriaKeys = {
  proveedoresAll: () => ['proveedores'],
  proveedoresList: (params = {}) => ['proveedores', 'list', params],

  balanceInicial: (filters) =>
    filters ? ['tesoreria', 'balance-inicial', filters] : ['tesoreria', 'balance-inicial'],

  cuentasFinancieras: (filters) =>
    filters ? ['tesoreria', 'cuentas', filters] : ['tesoreria', 'cuentas'],

  liquidez: (filters) =>
    filters ? ['tesoreria', 'liquidez', filters] : ['tesoreria', 'liquidez'],

  movimientosAll: () => ['tesoreria', 'movimientos'],
  movimientosList: (params = {}) => ['tesoreria', 'movimientos', 'list', params],

  cuentasCobrarPagarAll: () => ['tesoreria', 'cxc-cxp'],
  cuentasCobrarPagarList: (params = {}) => ['tesoreria', 'cxc-cxp', 'list', params],
  cuentaCobrarPagarDetail: (id) => ['tesoreria', 'cxc-cxp', 'detail', String(id ?? '')],

  rendicionesAll: () => ['tesoreria', 'rendiciones'],
  rendicionesList: (params = {}) => ['tesoreria', 'rendiciones', 'list', params],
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
