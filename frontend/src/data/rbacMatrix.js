export const ROLES_STORAGE_KEY = 'ersoft_roles_v1';

export const DEFAULT_USUARIOS_SEED = [
  {
    id: '1',
    name: 'Alexander Lee Melgarejo',
    email: 'melgarejorom@gmail.com',
    password: 'master123',
    rol: 'MASTER',
    role: 'Master',
    sucursalId: '1',
    sucursal: 'Sede Principal',
    status: 'Activo',
    docType: 'DNI',
    docNumber: '12345678',
    created_en: '15/01/2025',
    sexo: 'Masculino',
    telefono: '975262030',
  },
  {
    id: '2',
    name: 'Juan Perez Lopez',
    email: 'juan_admin@ersoft.com',
    password: '123456',
    rol: 'ADMINISTRADOR',
    role: 'Administrador',
    sucursalId: '2',
    sucursal: 'Sede Norte',
    status: 'Activo',
    docType: 'DNI',
    docNumber: '87654321',
    created_en: '10/02/2025',
    sexo: 'Masculino',
    telefono: '987654321',
  },
  {
    id: '3',
    name: 'Maria Gomez Garcia',
    email: 'maria_cajero@ersoft.com',
    password: '123456',
    rol: 'CAJERO',
    role: 'Cajero',
    sucursalId: '3',
    sucursal: 'Sede Sur',
    status: 'Activo',
    docType: 'CE',
    docNumber: '987654321',
    created_en: '20/03/2025',
    sexo: 'Femenino',
    telefono: '912345678',
  },
  {
    id: '4',
    name: 'Pedro Rojas Diaz',
    email: 'pedro_almacen@ersoft.com',
    password: '123456',
    rol: 'ALMACENERO',
    role: 'Almacenero',
    sucursalId: '1',
    sucursal: 'Sede Principal',
    status: 'Inactivo',
    docType: 'DNI',
    docNumber: '43218765',
    created_en: '22/04/2025',
    sexo: 'Masculino',
    telefono: '998877665',
  },
];

export const PERMISSION_ACTIONS = [
  'VER',
  'CREAR',
  'EDITAR',
  'ELIMINAR',
  'TRANSPASAR',
  'ANULAR',
  'APROBAR_RENDICION',
  'TRANSFERIR',
  'CONCILIAR',
];

export const INVENTORY_RESOURCES = [
  'kardex',
  'almacenes',
  'lotes',
  'producto',
  'servicio',
  'categorias',
  'importar_dataset',
];

const actionDef = (codigo, etiqueta, descripcion, es_sensible = false) => ({
  codigo,
  etiqueta,
  descripcion,
  es_sensible,
});

/**
 * Catálogo maestro exhaustivo de permisos ERSOFT v1.1.0 (14 módulos de dominio).
 */
export const PERMISSION_CATALOG = {
  alcance: {
    codigo: 'alcance',
    orden: 1,
    etiqueta: 'Alcance Operativo y Sedes',
    descripcion: 'Define si el rol opera de forma multisede (Global) o restringida a su sucursal asignada y almacenes.',
    es_sensible: true,
    acciones: {
      GLOBAL: actionDef(
        'GLOBAL',
        'Alcance Global (Todas las sedes)',
        'Permite consultar y operar registros consolidados de todas las sucursales de la empresa.',
        true,
      ),
      SUCURSAL: actionDef(
        'SUCURSAL',
        'Alcance por Sucursal Asignada',
        'Restringe consultas y operaciones únicamente a la sede vinculada al usuario.',
        false,
      ),
      almacenes_sucursal: actionDef(
        'almacenes_sucursal',
        'Almacenes de Sucursal',
        'Habilita operar sobre los almacenes físicos vinculados a la sede asignada.',
        false,
      ),
    },
  },
  perfil: {
    codigo: 'perfil',
    orden: 2,
    etiqueta: 'Perfil de Usuario',
    descripcion: 'Consulta de ficha personal, actualización de datos de contacto y credenciales de acceso.',
    es_sensible: true,
    acciones: {
      VER: actionDef('VER', 'Ver perfil', 'Acceder a la vista de información personal y resumen de permisos.', false),
      EDITAR_DATOS: actionDef('EDITAR_DATOS', 'Editar datos personales', 'Actualizar nombre, teléfono y datos de perfil.', false),
      EDITAR_ACCESO: actionDef('EDITAR_ACCESO', 'Editar credenciales de acceso', 'Cambiar correo de inicio de sesión o contraseña propia.', true),
    },
  },
  ventas_pos: {
    codigo: 'ventas_pos',
    orden: 3,
    etiqueta: 'POS y Ventas Comerciales',
    descripcion: 'Terminal punto de venta, emisión al contado/crédito, descuentos comerciales y pase de cotización a CRM.',
    es_sensible: true,
    acciones: {
      ACCESO: actionDef('ACCESO', 'Acceso al módulo POS', 'Ingresar a la terminal de punto de venta y catálogo comercial.', false),
      VENDER_CONTADO: actionDef('VENDER_CONTADO', 'Emitir ventas al contado', 'Registrar tickets, boletas y facturas con cobro inmediato.', false),
      VENDER_CREDITO: actionDef('VENDER_CREDITO', 'Emitir ventas al crédito', 'Generar ventas con cronograma de cuotas hacia Cuentas por Cobrar.', true),
      APLICAR_DESCUENTO: actionDef('APLICAR_DESCUENTO', 'Aplicar descuentos manuales', 'Autorizar rebajas o descuentos directos sobre líneas del carrito.', true),
      COTIZAR_A_CRM: actionDef('COTIZAR_A_CRM', 'Enviar cotización a CRM', 'Convertir carritos del POS en oportunidades de seguimiento comercial.', false),
    },
  },
  caja: {
    codigo: 'caja',
    orden: 4,
    etiqueta: 'Control de Caja y Turnos',
    descripcion: 'Apertura/cierre de turnos, ingresos/egresos de caja chica, consolidación a tesorería y desbloqueo de terminales.',
    es_sensible: true,
    acciones: {
      VER: actionDef('VER', 'Ver módulo de caja', 'Visualizar el estado del turno actual y resumen de arqueo.', false),
      ABRIR_CERRAR_CAJA: actionDef('ABRIR_CERRAR_CAJA', 'Abrir y cerrar turnos de caja', 'Iniciar sesión de caja con fondo fijo y ejecutar arqueo de cierre.', false),
      REGISTRAR_MOVIMIENTO_CAJA: actionDef('REGISTRAR_MOVIMIENTO_CAJA', 'Registrar ingresos/egresos de caja', 'Anotar movimientos operativos manuales dentro del turno activo.', false),
      FILTROS_CAJA_ADMIN: actionDef('FILTROS_CAJA_ADMIN', 'Filtros administrativos de caja', 'Auditar historiales de turnos de otros cajeros o fechas anteriores.', false),
      CONSOLIDAR_CIERRE_A_CUENTA: actionDef('CONSOLIDAR_CIERRE_A_CUENTA', 'Consolidar cierre a cuenta financiera', 'Depositar o transferir el efectivo recaudado del cierre hacia Tesorería.', true),
      DESBLOQUEAR_TERMINAL: actionDef('DESBLOQUEAR_TERMINAL', 'Desbloquear terminal de caja', 'Liberar forzosamente sesiones o bloqueos de terminal POS trabados.', true),
    },
  },
  tbf: {
    codigo: 'tbf',
    orden: 5,
    etiqueta: 'TBF y Comprobantes Electrónicos',
    descripcion: 'Historial de Tickets, Boletas y Facturas, descarga de PDF/XML/CDR, consulta SUNAT y comunicación de baja.',
    es_sensible: true,
    acciones: {
      VER: actionDef('VER', 'Ver listado de comprobantes', 'Consultar el registro histórico de tickets, boletas y facturas emitidas.', false),
      DESCARGAR_CPE: actionDef('DESCARGAR_CPE', 'Descargar PDF / XML / CDR', 'Imprimir o exportar representaciones impresas y archivos tributarios.', false),
      CONSULTAR_SUNAT: actionDef('CONSULTAR_SUNAT', 'Consultar estado en SUNAT / PSE', 'Sincronizar y verificar validez tributaria del comprobante electrónico.', false),
      ANULAR_COMPROBANTE: actionDef('ANULAR_COMPROBANTE', 'Anular comprobante electrónico', 'Ejecutar anulación o comunicación de baja con reversión de stock/caja.', true),
    },
  },
  inventario_catalogo: {
    codigo: 'inventario_catalogo',
    orden: 6,
    etiqueta: 'Catálogo de Productos y Servicios',
    descripcion: 'Maestro de artículos, variantes, precios/costos, servicios intangibles, familias e importación masiva.',
    es_sensible: true,
    acciones: {
      VER_PRODUCTOS: actionDef('VER_PRODUCTOS', 'Ver catálogo de productos', 'Consultar listado de productos, variantes, precios de venta y stock.', false),
      CREAR_PRODUCTO: actionDef('CREAR_PRODUCTO', 'Crear nuevos productos', 'Registrar artículos físicos y sus variantes en el catálogo.', false),
      EDITAR_PRODUCTO: actionDef('EDITAR_PRODUCTO', 'Editar productos existentes', 'Modificar precios, atributos, códigos SKU/barras y estado de productos.', false),
      ELIMINAR_PRODUCTO: actionDef('ELIMINAR_PRODUCTO', 'Eliminar o dar de baja productos', 'Retirar registros del catálogo cuando no poseen bloqueos contables.', true),
      VER_COSTOS_COMPRA: actionDef('VER_COSTOS_COMPRA', 'Visualizar costos de compra y márgenes', 'Inspeccionar costo unitario, costo promedio ponderado y utilidad bruta.', true),
      GESTIONAR_SERVICIOS: actionDef('GESTIONAR_SERVICIOS', 'Gestionar catálogo de servicios', 'Crear y editar servicios intangibles sin control de lote físico.', false),
      GESTIONAR_FAMILIAS_CATEGORIAS: actionDef('GESTIONAR_FAMILIAS_CATEGORIAS', 'Gestionar familias y categorías', 'Administrar la taxonomía comercial de familias, líneas y categorías.', false),
      IMPORTAR_DATASET: actionDef('IMPORTAR_DATASET', 'Importar dataset masivo (Excel/CSV)', 'Ejecutar cargas masivas de catálogo e inventario inicial validado.', true),
    },
  },
  logistica: {
    codigo: 'logistica',
    orden: 7,
    etiqueta: 'Logística, Almacenes y Kardex',
    descripcion: 'Administración de almacenes, lotes de mercadería, Kardex valorizado y traspasos entre ubicaciones.',
    es_sensible: true,
    acciones: {
      GESTIONAR_ALMACENES: actionDef('GESTIONAR_ALMACENES', 'Gestionar almacenes', 'Crear y editar almacenes físicos asignados a las sucursales.', true),
      GESTIONAR_LOTES: actionDef('GESTIONAR_LOTES', 'Gestionar lotes de mercadería', 'Aperturar, editar y cerrar lotes de ingreso en almacén.', false),
      VER_KARDEX: actionDef('VER_KARDEX', 'Ver Kardex físico y valorizado', 'Consultar movimientos históricos de entradas, salidas y saldos.', false),
      AJUSTE_MANUAL_KARDEX: actionDef('AJUSTE_MANUAL_KARDEX', 'Registrar ajuste manual en Kardex', 'Ingresar ajustes por merma, sobrante o regularización de inventario.', true),
      VER_TRASPASOS: actionDef('VER_TRASPASOS', 'Ver guías de traspaso', 'Consultar envíos y recepciones de mercadería entre almacenes/sedes.', false),
      CREAR_TRASPASO: actionDef('CREAR_TRASPASO', 'Enviar traspaso de mercadería', 'Despachar stock desde el almacén de origen hacia otra ubicación.', false),
      APROBAR_TRASPASO: actionDef('APROBAR_TRASPASO', 'Aceptar o rechazar traspasos', 'Confirmar recepción en destino o devolver mercadería con sustento.', true),
    },
  },
  promociones: {
    codigo: 'promociones',
    orden: 8,
    etiqueta: 'Promociones y Campañas',
    descripcion: 'Reglas promocionales, descuentos por temporada, combos y vigencia comercial.',
    es_sensible: true,
    acciones: {
      VER: actionDef('VER', 'Ver promociones vigentes', 'Consultar campañas activas y condiciones aplicables en ventas.', false),
      CREAR: actionDef('CREAR', 'Crear promociones', 'Configurar nuevas campañas o descuentos automáticos.', false),
      EDITAR: actionDef('EDITAR', 'Editar promociones', 'Modificar porcentajes, vigencias o estado de campañas.', false),
      ELIMINAR: actionDef('ELIMINAR', 'Eliminar promociones', 'Suprimir campañas promocionales registradas.', true),
    },
  },
  tesoreria: {
    codigo: 'tesoreria',
    orden: 9,
    etiqueta: 'Tesorería, Bancos y Estado de Resultados',
    descripcion: 'Gestión integral de CxC, CxP, rendiciones, patrimonio inicial, cuentas financieras, conciliación y P&L.',
    es_sensible: true,
    acciones: {
      VER_CXC: actionDef('VER_CXC', 'Ver Cuentas por Cobrar (CxC)', 'Consultar cartera de créditos de clientes y cuotas pendientes.', false),
      COBRAR_CXC: actionDef('COBRAR_CXC', 'Registrar cobros / abonos CxC', 'Aplicar amortizaciones o cancelaciones de cuotas de clientes.', false),
      VER_CXP: actionDef('VER_CXP', 'Ver Cuentas por Pagar (CxP)', 'Consultar obligaciones pendientes con proveedores y terceros.', false),
      CREAR_CXP: actionDef('CREAR_CXP', 'Registrar obligaciones CxP', 'Crear nuevas cuentas por pagar a proveedores o servicios.', false),
      PAGAR_CXP: actionDef('PAGAR_CXP', 'Ejecutar pagos de CxP', 'Desembolsar fondos desde cuentas financieras para amortizar deudas.', true),
      CREAR_RENDICION: actionDef('CREAR_RENDICION', 'Registrar rendiciones y gastos', 'Presentar sustento de gastos operativos para revisión.', false),
      APROBAR_RENDICION: actionDef('APROBAR_RENDICION', 'Aprobar o rechazar rendiciones', 'Autorizar el reembolso/imputación contable de rendiciones de gasto.', true),
      VER_BALANCE_INICIAL: actionDef('VER_BALANCE_INICIAL', 'Ver Balance Inicial', 'Consultar el patrimonio de apertura por sucursal (RN-01).', false),
      EDITAR_BALANCE_INICIAL: actionDef('EDITAR_BALANCE_INICIAL', 'Editar Balance Inicial', 'Modificar montos de capital de apertura en caja o bancos.', true),
      VER_CUENTAS_BANCOS: actionDef('VER_CUENTAS_BANCOS', 'Ver cuentas financieras y liquidez', 'Visualizar saldos en cajas fuertes, bancos, billeteras y Kardex tesorería.', false),
      GESTIONAR_CUENTAS_SEDE: actionDef('GESTIONAR_CUENTAS_SEDE', 'Gestionar cuentas de sucursal', 'Crear o configurar cuentas operativas vinculadas a la sede.', true),
      GESTIONAR_CUENTAS_CORPORATIVAS: actionDef('GESTIONAR_CUENTAS_CORPORATIVAS', 'Gestionar cuentas corporativas', 'Crear o administrar cuentas bancarias corporativas multisede.', true),
      TRANSFERIR_FONDOS: actionDef('TRANSFERIR_FONDOS', 'Transferir fondos entre cuentas', 'Ejecutar transferencias internas atómicas entre cuentas propias.', true),
      CONCILIAR_MOVIMIENTOS: actionDef('CONCILIAR_MOVIMIENTOS', 'Conciliar movimientos bancarios', 'Marcar movimientos del libro de tesorería como conciliados con extracto.', true),
      VER_PL: actionDef('VER_PL', 'Ver Estado de Resultados (P&L)', 'Consultar utilidad bruta, gastos devengados y utilidad neta.', false),
      EXPORTAR_PL: actionDef('EXPORTAR_PL', 'Exportar Estado de Resultados', 'Descargar reportes financieros P&L para contabilidad o gerencia.', false),
    },
  },
  graficos: {
    codigo: 'graficos',
    orden: 10,
    etiqueta: 'Gráficos e Inteligencia de Negocios (BI)',
    descripcion: 'Dashboards analíticos por dominio: ejecutivo, rentabilidad P&L, liquidez, rotación comercial y embudo CRM.',
    es_sensible: true,
    acciones: {
      ACCESO: actionDef('ACCESO', 'Acceso al módulo BI', 'Ingresar al centro de analítica y tableros gerenciales.', false),
      RESUMEN_EJECUTIVO: actionDef('RESUMEN_EJECUTIVO', 'Pestaña Resumen Ejecutivo', 'Ver KPIs globales de ventas, tickets e indicadores diarios.', false),
      FINANZAS_PL: actionDef('FINANZAS_PL', 'Pestaña Finanzas y P&L', 'Analizar curvas de ingresos, costos, gastos e indicadores de margen.', true),
      TESORERIA_LIQUIDEZ: actionDef('TESORERIA_LIQUIDEZ', 'Pestaña Tesorería y Liquidez', 'Inspeccionar flujo de efectivo, cuentas bancarias y cartera CxC/CxP.', true),
      INVENTARIO_COMERCIAL: actionDef('INVENTARIO_COMERCIAL', 'Pestaña Inventario Comercial', 'Revisar valorización de stock, rotación ABC y quiebres.', false),
      CLIENTES_CRM: actionDef('CLIENTES_CRM', 'Pestaña Clientes y CRM', 'Visualizar conversión del embudo comercial y recurrencia de cartera.', false),
    },
  },
  crm_clientes: {
    codigo: 'crm_clientes',
    orden: 11,
    etiqueta: 'CRM y Directorio de Clientes',
    descripcion: 'Cartera de clientes, embudo de oportunidades comerciales, seguimientos, reasignación y conversión a venta.',
    es_sensible: true,
    acciones: {
      VER_CLIENTES: actionDef('VER_CLIENTES', 'Ver directorio de clientes', 'Consultar fichas de clientes, historial comercial y segmentación.', false),
      CREAR_EDITAR_CLIENTE: actionDef('CREAR_EDITAR_CLIENTE', 'Crear y editar clientes', 'Registrar nuevos clientes o actualizar sus datos tributarios/contacto.', false),
      ELIMINAR_CLIENTE: actionDef('ELIMINAR_CLIENTE', 'Eliminar clientes', 'Retirar fichas de clientes sin documentos contables asociados.', true),
      VER_EMBUDO: actionDef('VER_EMBUDO', 'Ver embudo de oportunidades', 'Visualizar tablero Kanban, lista de oportunidades y agenda comercial.', false),
      CREAR_EDITAR_OPORTUNIDAD: actionDef('CREAR_EDITAR_OPORTUNIDAD', 'Crear y editar oportunidades', 'Registrar leads, avanzar etapas del pipeline y anotar seguimientos.', false),
      ELIMINAR_OPORTUNIDAD: actionDef('ELIMINAR_OPORTUNIDAD', 'Eliminar oportunidades', 'Borrar oportunidades descartadas o duplicadas del embudo.', true),
      REASIGNAR_OPORTUNIDAD: actionDef('REASIGNAR_OPORTUNIDAD', 'Reasignar ejecutivo / sucursal', 'Transferir la titularidad de oportunidades entre asesores.', true),
      ENVIAR_A_POS: actionDef('ENVIAR_A_POS', 'Convertir oportunidad a POS', 'Enviar cotización ganada/cotizada directamente al carrito de ventas.', false),
    },
  },
  calendario: {
    codigo: 'calendario',
    orden: 12,
    etiqueta: 'Calendario Corporativo y Operativo',
    descripcion: 'Agenda de eventos globales y por sucursal, hitos de cobranza/pago y reprogramación de compromisos.',
    es_sensible: true,
    acciones: {
      VER_GLOBAL: actionDef('VER_GLOBAL', 'Ver calendario global', 'Visualizar eventos institucionales y feriados de toda la empresa.', false),
      GESTIONAR_GLOBAL: actionDef('GESTIONAR_GLOBAL', 'Gestionar eventos globales', 'Crear, editar o eliminar actividades en el calendario corporativo.', true),
      VER_SUCURSAL: actionDef('VER_SUCURSAL', 'Ver calendario de sucursal', 'Consultar agenda operativa, vencimientos y seguimientos de la sede.', false),
      GESTIONAR_SUCURSAL: actionDef('GESTIONAR_SUCURSAL', 'Gestionar eventos de sucursal', 'Programar, modificar o retirar eventos internos de la sede.', false),
      REPROGRAMAR_FINANZAS: actionDef('REPROGRAMAR_FINANZAS', 'Reprogramar vencimientos financieros', 'Mover fechas de compromisos CxC/CxP desde la agenda.', true),
      REPROGRAMAR_CRM: actionDef('REPROGRAMAR_CRM', 'Reprogramar contactos CRM', 'Ajustar fechas de próximos seguimientos comerciales desde calendario.', false),
    },
  },
  empresa: {
    codigo: 'empresa',
    orden: 13,
    etiqueta: 'Configuración de Empresa y Gobierno',
    descripcion: 'Datos fiscales, integración PSE Nubefact, sucursales, series SUNAT, medios de pago, roles y usuarios.',
    es_sensible: true,
    acciones: {
      ACCESO: actionDef('ACCESO', 'Acceso a Configuración de Empresa', 'Ingresar al panel administrativo de configuración organizacional.', false),
      EDITAR_DATOS_UBI: actionDef('EDITAR_DATOS_UBI', 'Editar datos fiscales y ubigeo', 'Modificar RUC, razón social, dirección fiscal y logotipo.', true),
      CONFIGURAR_NUBEFACT: actionDef('CONFIGURAR_NUBEFACT', 'Configurar credenciales PSE / Nubefact', 'Administrar modo de facturación electrónica, ruta API y tokens.', true),
      GESTIONAR_SUCURSALES: actionDef('GESTIONAR_SUCURSALES', 'Gestionar sucursales', 'Dar de alta, editar o desactivar sedes operativas de la empresa.', true),
      GESTIONAR_SERIES: actionDef('GESTIONAR_SERIES', 'Gestionar series y correlativos', 'Configurar series F001/B001/NV01 asignadas a cada establecimiento.', true),
      GESTIONAR_METODOS_PAGO: actionDef('GESTIONAR_METODOS_PAGO', 'Gestionar métodos de pago', 'Habilitar medios de cobro, cuentas destino y recargos/condiciones.', true),
      GESTIONAR_ROLES: actionDef('GESTIONAR_ROLES', 'Gestionar roles y matriz RBAC', 'Crear, clonar, editar o eliminar roles y sus permisos de seguridad.', true),
      GESTIONAR_USUARIOS: actionDef('GESTIONAR_USUARIOS', 'Gestionar usuarios del sistema', 'Crear cuentas de personal, asignar roles/sedes y activar o suspender accesos.', true),
    },
  },
  auditoria: {
    codigo: 'auditoria',
    orden: 14,
    etiqueta: 'Auditoría y Bitácora Inmutable',
    descripcion: 'Trazabilidad forense de operaciones críticas (solo lectura estricta), payloads JSON y exportación.',
    es_sensible: true,
    acciones: {
      VER_SUCURSAL: actionDef('VER_SUCURSAL', 'Ver bitácora de sucursal', 'Consultar eventos de auditoría generados en la sucursal asignada.', false),
      VER_GLOBAL: actionDef('VER_GLOBAL', 'Ver bitácora global multisede', 'Auditar la trazabilidad completa de todas las sucursales.', true),
      INSPECCIONAR_JSON: actionDef('INSPECCIONAR_JSON', 'Inspeccionar payload JSON (antes/después)', 'Abrir el detalle técnico de valores previos y nuevos por transacción.', true),
      EXPORTAR_BITACORA: actionDef('EXPORTAR_BITACORA', 'Exportar bitácora de auditoría', 'Descargar registros filtrados de auditoría para control interno.', true),
    },
  },
};

export const PERMISSION_MODULE_ORDER = Object.keys(PERMISSION_CATALOG);

/**
 * Permisos de gobierno que el rol MASTER jamás puede perder para impedir bloqueo administrativo.
 */
export const MASTER_GOVERNANCE_PERMISSIONS = [
  ['alcance', 'GLOBAL'],
  ['perfil', 'VER'],
  ['perfil', 'EDITAR_DATOS'],
  ['perfil', 'EDITAR_ACCESO'],
  ['caja', 'DESBLOQUEAR_TERMINAL'],
  ['tesoreria', 'EDITAR_BALANCE_INICIAL'],
  ['tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS'],
  ['empresa', 'ACCESO'],
  ['empresa', 'EDITAR_DATOS_UBI'],
  ['empresa', 'CONFIGURAR_NUBEFACT'],
  ['empresa', 'GESTIONAR_SUCURSALES'],
  ['empresa', 'GESTIONAR_SERIES'],
  ['empresa', 'GESTIONAR_METODOS_PAGO'],
  ['empresa', 'GESTIONAR_ROLES'],
  ['empresa', 'GESTIONAR_USUARIOS'],
  ['auditoria', 'VER_SUCURSAL'],
  ['auditoria', 'VER_GLOBAL'],
  ['auditoria', 'INSPECCIONAR_JSON'],
  ['auditoria', 'EXPORTAR_BITACORA'],
];

export const isMasterProtectedPermission = (moduleKey, actionKey) => MASTER_GOVERNANCE_PERMISSIONS.some(
  ([mod, act]) => mod === moduleKey && act === actionKey,
);

/**
 * Normaliza un nombre o identificador de rol a código canónico en mayúsculas (ej. "Contador / Finanzas" -> "CONTADOR_FINANZAS").
 */
export const normalizeRoleId = (role) => String(role || '')
  .trim()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '');

/**
 * Construye una matriz completa de los 14 módulos garantizando todas las claves booleanas y sincronía alcance <-> scope.
 */
export const buildCatalogPermissions = (partialPermissions = {}, scope = 'SUCURSAL') => {
  const normalizedScope = scope === 'GLOBAL' ? 'GLOBAL' : 'SUCURSAL';
  const result = {};

  for (const moduleKey of PERMISSION_MODULE_ORDER) {
    const modDef = PERMISSION_CATALOG[moduleKey];
    const sourceMod = partialPermissions?.[moduleKey] || {};
    result[moduleKey] = {};
    for (const actionKey of Object.keys(modDef.acciones)) {
      result[moduleKey][actionKey] = Boolean(sourceMod[actionKey]);
    }
  }

  result.alcance.GLOBAL = normalizedScope === 'GLOBAL';
  result.alcance.SUCURSAL = normalizedScope !== 'GLOBAL';

  return result;
};

const allModuleActions = (moduleKey) => Object.keys(PERMISSION_CATALOG[moduleKey].acciones);

const buildFromAllowedMap = (scope, allowedByModule) => {
  const partial = {};
  for (const moduleKey of PERMISSION_MODULE_ORDER) {
    const allowed = allowedByModule[moduleKey] || [];
    partial[moduleKey] = Object.fromEntries(
      allModuleActions(moduleKey).map((act) => [act, allowed === '*' || allowed.includes(act)]),
    );
  }
  return buildCatalogPermissions(partial, scope);
};

export const SYSTEM_ROLES = {
  MASTER: {
    id: 'MASTER',
    nombre: 'Master',
    descripcion: 'Gobierno corporativo total con alcance global multisede y control absoluto de seguridad.',
    es_sistema: true,
    scope: 'GLOBAL',
    permissions: buildFromAllowedMap('GLOBAL', {
      alcance: ['GLOBAL', 'almacenes_sucursal'],
      perfil: '*',
      ventas_pos: '*',
      caja: '*',
      tbf: '*',
      inventario_catalogo: '*',
      logistica: '*',
      promociones: '*',
      tesoreria: '*',
      graficos: '*',
      crm_clientes: '*',
      calendario: '*',
      empresa: '*',
      auditoria: '*',
    }),
  },
  ADMINISTRADOR: {
    id: 'ADMINISTRADOR',
    nombre: 'Administrador',
    descripcion: 'Dirección operativa, comercial y administrativa restringida a su sucursal asignada.',
    es_sistema: true,
    scope: 'SUCURSAL',
    permissions: buildFromAllowedMap('SUCURSAL', {
      alcance: ['SUCURSAL', 'almacenes_sucursal'],
      perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
      ventas_pos: ['ACCESO', 'VENDER_CONTADO', 'VENDER_CREDITO', 'APLICAR_DESCUENTO', 'COTIZAR_A_CRM'],
      caja: ['VER', 'ABRIR_CERRAR_CAJA', 'REGISTRAR_MOVIMIENTO_CAJA', 'FILTROS_CAJA_ADMIN', 'CONSOLIDAR_CIERRE_A_CUENTA'],
      tbf: ['VER', 'DESCARGAR_CPE', 'CONSULTAR_SUNAT', 'ANULAR_COMPROBANTE'],
      inventario_catalogo: [
        'VER_PRODUCTOS',
        'CREAR_PRODUCTO',
        'EDITAR_PRODUCTO',
        'VER_COSTOS_COMPRA',
        'GESTIONAR_SERVICIOS',
        'GESTIONAR_FAMILIAS_CATEGORIAS',
        'IMPORTAR_DATASET',
      ],
      logistica: [
        'GESTIONAR_ALMACENES',
        'GESTIONAR_LOTES',
        'VER_KARDEX',
        'AJUSTE_MANUAL_KARDEX',
        'VER_TRASPASOS',
        'CREAR_TRASPASO',
        'APROBAR_TRASPASO',
      ],
      promociones: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
      tesoreria: [
        'VER_CXC',
        'COBRAR_CXC',
        'VER_CXP',
        'CREAR_CXP',
        'PAGAR_CXP',
        'CREAR_RENDICION',
        'APROBAR_RENDICION',
        'VER_BALANCE_INICIAL',
        'VER_CUENTAS_BANCOS',
        'GESTIONAR_CUENTAS_SEDE',
        'TRANSFERIR_FONDOS',
        'CONCILIAR_MOVIMIENTOS',
        'VER_PL',
        'EXPORTAR_PL',
      ],
      graficos: [
        'ACCESO',
        'RESUMEN_EJECUTIVO',
        'FINANZAS_PL',
        'TESORERIA_LIQUIDEZ',
        'INVENTARIO_COMERCIAL',
        'CLIENTES_CRM',
      ],
      crm_clientes: [
        'VER_CLIENTES',
        'CREAR_EDITAR_CLIENTE',
        'VER_EMBUDO',
        'CREAR_EDITAR_OPORTUNIDAD',
        'ELIMINAR_OPORTUNIDAD',
        'REASIGNAR_OPORTUNIDAD',
        'ENVIAR_A_POS',
      ],
      calendario: [
        'VER_GLOBAL',
        'VER_SUCURSAL',
        'GESTIONAR_SUCURSAL',
        'REPROGRAMAR_FINANZAS',
        'REPROGRAMAR_CRM',
      ],
      empresa: [
        'ACCESO',
        'EDITAR_DATOS_UBI',
        'GESTIONAR_SUCURSALES',
        'GESTIONAR_SERIES',
        'GESTIONAR_METODOS_PAGO',
        'GESTIONAR_USUARIOS',
      ],
      auditoria: ['VER_SUCURSAL', 'INSPECCIONAR_JSON', 'EXPORTAR_BITACORA'],
    }),
  },
  CAJERO: {
    id: 'CAJERO',
    nombre: 'Cajero',
    descripcion: 'Atención en punto de venta, cobros de turno, emisión de CPE, cobranza CxC y gestión comercial de clientes.',
    es_sistema: true,
    scope: 'SUCURSAL',
    permissions: buildFromAllowedMap('SUCURSAL', {
      alcance: ['SUCURSAL'],
      perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
      ventas_pos: ['ACCESO', 'VENDER_CONTADO', 'VENDER_CREDITO', 'COTIZAR_A_CRM'],
      caja: ['VER', 'ABRIR_CERRAR_CAJA', 'REGISTRAR_MOVIMIENTO_CAJA'],
      tbf: ['VER', 'DESCARGAR_CPE', 'CONSULTAR_SUNAT'],
      inventario_catalogo: ['VER_PRODUCTOS'],
      logistica: [],
      promociones: ['VER'],
      tesoreria: ['VER_CXC', 'COBRAR_CXC'],
      graficos: [],
      crm_clientes: [
        'VER_CLIENTES',
        'CREAR_EDITAR_CLIENTE',
        'VER_EMBUDO',
        'CREAR_EDITAR_OPORTUNIDAD',
        'ENVIAR_A_POS',
      ],
      calendario: ['VER_GLOBAL', 'VER_SUCURSAL', 'GESTIONAR_SUCURSAL', 'REPROGRAMAR_CRM'],
      empresa: [],
      auditoria: [],
    }),
  },
  ALMACENERO: {
    id: 'ALMACENERO',
    nombre: 'Almacenero',
    descripcion: 'Control físico de almacenes, lotes, Kardex, catálogo, familias e importación/traspasos de stock en sede.',
    es_sistema: true,
    scope: 'SUCURSAL',
    permissions: buildFromAllowedMap('SUCURSAL', {
      alcance: ['SUCURSAL', 'almacenes_sucursal'],
      perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
      ventas_pos: [],
      caja: [],
      tbf: [],
      inventario_catalogo: [
        'VER_PRODUCTOS',
        'CREAR_PRODUCTO',
        'EDITAR_PRODUCTO',
        'VER_COSTOS_COMPRA',
        'GESTIONAR_FAMILIAS_CATEGORIAS',
        'IMPORTAR_DATASET',
      ],
      logistica: [
        'GESTIONAR_ALMACENES',
        'GESTIONAR_LOTES',
        'VER_KARDEX',
        'AJUSTE_MANUAL_KARDEX',
        'VER_TRASPASOS',
        'CREAR_TRASPASO',
        'APROBAR_TRASPASO',
      ],
      promociones: [],
      tesoreria: [],
      graficos: [],
      crm_clientes: [],
      calendario: ['VER_GLOBAL', 'VER_SUCURSAL', 'GESTIONAR_SUCURSAL'],
      empresa: [],
      auditoria: [],
    }),
  },
};

export const SYSTEM_ROLE_IDS = Object.keys(SYSTEM_ROLES);

/**
 * Garantiza que el rol MASTER conserve siempre su bandera de sistema, alcance GLOBAL y permisos de gobierno.
 */
export const enforceMasterProtection = (roleDef) => {
  if (!roleDef || normalizeRoleId(roleDef.id || roleDef.nombre) !== 'MASTER') return roleDef;
  const protectedPerms = buildCatalogPermissions(
    roleDef.permissions || SYSTEM_ROLES.MASTER.permissions,
    'GLOBAL',
  );
  for (const [mod, act] of MASTER_GOVERNANCE_PERMISSIONS) {
    if (protectedPerms[mod]) protectedPerms[mod][act] = true;
  }
  protectedPerms.alcance.GLOBAL = true;
  protectedPerms.alcance.SUCURSAL = false;

  return {
    ...SYSTEM_ROLES.MASTER,
    ...roleDef,
    id: 'MASTER',
    nombre: roleDef.nombre?.trim() || 'Master',
    es_sistema: true,
    scope: 'GLOBAL',
    permissions: protectedPerms,
  };
};

// ── Compatibilidad Legacy para RBAC_MATRIX estático (tests de tesorería, traspasos, etc.) ──
const toGranularLegacyPermissions = (allowedByModule) => Object.fromEntries(
  Object.entries(allowedByModule).map(([module, allowedActions]) => [
    module,
    Object.fromEntries(PERMISSION_ACTIONS.map((action) => [action, allowedActions.includes(action)])),
  ]),
);

const mergeCatalogWithLegacy = (systemRole, legacyMap) => {
  const legacy = toGranularLegacyPermissions(legacyMap);
  const mergedPermissions = { ...legacy };
  for (const moduleKey of PERMISSION_MODULE_ORDER) {
    mergedPermissions[moduleKey] = {
      ...(mergedPermissions[moduleKey] || {}),
      ...systemRole.permissions[moduleKey],
    };
  }
  return {
    id: systemRole.id,
    nombre: systemRole.nombre,
    descripcion: systemRole.descripcion,
    es_sistema: true,
    scope: systemRole.scope,
    permissions: mergedPermissions,
  };
};

export const RBAC_MATRIX = {
  MASTER: mergeCatalogWithLegacy(SYSTEM_ROLES.MASTER, {
    perfil: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    clientes: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    crm: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    calendario_global: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    calendario_sucursal: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    ventas_caja: ['VER', 'CREAR', 'EDITAR', 'ANULAR'],
    rendiciones_cxc_cxp: ['VER', 'CREAR', 'EDITAR', 'ANULAR', 'APROBAR_RENDICION'],
    tesoreria_cxc: ['VER', 'CREAR', 'EDITAR'],
    tesoreria_cxp: ['VER', 'CREAR', 'EDITAR'],
    tesoreria_gastos: ['VER', 'CREAR', 'EDITAR', 'APROBAR_RENDICION'],
    tesoreria_balance: ['VER', 'CREAR', 'EDITAR'],
    cuentas_financieras: ['VER', 'CREAR', 'TRANSFERIR', 'CONCILIAR'],
    estado_resultados: ['VER'],
    graficos_rendimiento: ['VER'],
    tbf: ['VER', 'CREAR', 'EDITAR', 'ANULAR'],
    inventario: ['VER', 'CREAR', 'EDITAR', 'TRANSPASAR', 'ANULAR'],
    empresa: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    auditoria: ['VER'],
    familias_categorias: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    cotizaciones_pos_crm: ['VER', 'CREAR', 'EDITAR'],
    cuentas_por_pagar_crear: ['VER', 'CREAR', 'EDITAR'],
    desbloquear_terminal_caja: ['VER', 'CREAR', 'EDITAR'],
    reprogramar_calendario: ['VER', 'CREAR', 'EDITAR'],
  }),
  ADMINISTRADOR: mergeCatalogWithLegacy(SYSTEM_ROLES.ADMINISTRADOR, {
    perfil: ['VER', 'EDITAR'],
    clientes: ['VER', 'CREAR', 'EDITAR'],
    crm: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    calendario_global: ['VER'],
    calendario_sucursal: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    ventas_caja: ['VER', 'CREAR', 'EDITAR', 'ANULAR'],
    rendiciones_cxc_cxp: ['VER', 'CREAR', 'EDITAR', 'ANULAR', 'APROBAR_RENDICION'],
    tesoreria_cxc: ['VER', 'CREAR', 'EDITAR'],
    tesoreria_cxp: ['VER', 'CREAR', 'EDITAR'],
    tesoreria_gastos: ['VER', 'CREAR', 'EDITAR', 'APROBAR_RENDICION'],
    tesoreria_balance: ['VER', 'CREAR', 'EDITAR'],
    cuentas_financieras: ['VER', 'CREAR', 'TRANSFERIR', 'CONCILIAR'],
    estado_resultados: ['VER'],
    graficos_rendimiento: ['VER'],
    tbf: ['VER', 'CREAR', 'EDITAR', 'ANULAR'],
    inventario: ['VER', 'CREAR', 'EDITAR', 'TRANSPASAR', 'ANULAR'],
    empresa: ['VER', 'CREAR', 'EDITAR'],
    auditoria: ['VER'],
    familias_categorias: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    cotizaciones_pos_crm: ['VER', 'CREAR', 'EDITAR'],
    cuentas_por_pagar_crear: ['VER', 'CREAR'],
    desbloquear_terminal_caja: [],
    reprogramar_calendario: ['VER', 'CREAR', 'EDITAR'],
  }),
  CAJERO: mergeCatalogWithLegacy(SYSTEM_ROLES.CAJERO, {
    perfil: ['VER', 'EDITAR'],
    clientes: ['VER', 'CREAR', 'EDITAR'],
    crm: ['VER', 'CREAR', 'EDITAR'],
    calendario_global: ['VER'],
    calendario_sucursal: ['VER', 'CREAR', 'EDITAR'],
    ventas_caja: ['VER', 'CREAR', 'EDITAR'],
    rendiciones_cxc_cxp: ['VER'],
    tesoreria_cxc: ['VER', 'EDITAR'],
    tesoreria_cxp: [],
    tesoreria_gastos: [],
    tesoreria_balance: [],
    cuentas_financieras: [],
    estado_resultados: [],
    graficos_rendimiento: [],
    tbf: ['VER', 'CREAR'],
    inventario: ['VER'],
    empresa: [],
    auditoria: [],
    familias_categorias: ['VER'],
    cotizaciones_pos_crm: ['VER', 'CREAR', 'EDITAR'],
    cuentas_por_pagar_crear: [],
    desbloquear_terminal_caja: [],
    reprogramar_calendario: ['VER', 'CREAR', 'EDITAR'],
  }),
  ALMACENERO: mergeCatalogWithLegacy(SYSTEM_ROLES.ALMACENERO, {
    perfil: ['VER', 'EDITAR'],
    clientes: [],
    crm: [],
    calendario_global: ['VER'],
    calendario_sucursal: ['VER', 'CREAR', 'EDITAR'],
    ventas_caja: [],
    rendiciones_cxc_cxp: [],
    tesoreria_cxc: [],
    tesoreria_cxp: [],
    tesoreria_gastos: [],
    tesoreria_balance: [],
    cuentas_financieras: [],
    estado_resultados: [],
    graficos_rendimiento: [],
    tbf: [],
    inventario: ['VER', 'CREAR', 'EDITAR', 'TRANSPASAR'],
    empresa: [],
    auditoria: [],
    familias_categorias: ['VER', 'CREAR', 'EDITAR', 'ELIMINAR'],
    cotizaciones_pos_crm: [],
    cuentas_por_pagar_crear: [],
    desbloquear_terminal_caja: [],
    reprogramar_calendario: [],
  }),
};

const getDefaultStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/**
 * Normaliza un objeto de rol asegurando estructura completa de los 14 módulos.
 */
export const sanitizeRoleDefinition = (rawRole, fallbackId = '') => {
  const id = normalizeRoleId(rawRole?.id || fallbackId || rawRole?.nombre);
  const systemBase = SYSTEM_ROLES[id];
  const scope = id === 'MASTER'
    ? 'GLOBAL'
    : (rawRole?.scope === 'GLOBAL' || rawRole?.permissions?.alcance?.GLOBAL === true ? 'GLOBAL' : 'SUCURSAL');

  const role = {
    id,
    ...(rawRole?.backendId ? { backendId: String(rawRole.backendId) } : {}),
    nombre: String(rawRole?.nombre || systemBase?.nombre || fallbackId || id).trim(),
    descripcion: String(rawRole?.descripcion ?? systemBase?.descripcion ?? '').trim(),
    es_sistema: Boolean(systemBase),
    scope,
    permissions: buildCatalogPermissions(
      rawRole?.permissions || systemBase?.permissions || {},
      scope,
    ),
  };

  return id === 'MASTER' ? enforceMasterProtection(role) : role;
};

/**
 * Carga todos los roles (los 4 de sistema + personalizados) desde storage (`ersoft_roles_v1`).
 * Devuelve una lista ordenada: primero los 4 de sistema en orden jerárquico, luego personalizados.
 */
export const loadRoles = (storage = getDefaultStorage()) => {
  let storedList = null;
  if (storage) {
    try {
      const raw = storage.getItem(ROLES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          storedList = parsed;
        } else if (parsed && typeof parsed === 'object') {
          storedList = Object.entries(parsed).map(([k, v]) => ({ id: k, ...v }));
        }
      }
    } catch {
      storedList = null;
    }
  }

  const byId = new Map();
  // Garantizar siempre los 4 roles de sistema base
  for (const sysId of SYSTEM_ROLE_IDS) {
    byId.set(sysId, sanitizeRoleDefinition(SYSTEM_ROLES[sysId], sysId));
  }

  if (Array.isArray(storedList)) {
    for (const item of storedList) {
      if (!item || typeof item !== 'object') continue;
      const sanitized = sanitizeRoleDefinition(item, item.id);
      if (!sanitized.id) continue;
      byId.set(sanitized.id, sanitized);
    }
  }

  const systemOrdered = SYSTEM_ROLE_IDS.map((id) => byId.get(id));
  const customOrdered = [...byId.values()].filter((r) => !r.es_sistema);
  return [...systemOrdered, ...customOrdered];
};

/**
 * Persiste la lista de roles en `ersoft_roles_v1` asegurando los 4 roles de sistema y la protección de MASTER.
 */
export const saveRoles = (rolesInput, storage = getDefaultStorage()) => {
  const list = Array.isArray(rolesInput) ? rolesInput : Object.values(rolesInput || {});
  const byId = new Map();
  for (const sysId of SYSTEM_ROLE_IDS) {
    byId.set(sysId, sanitizeRoleDefinition(SYSTEM_ROLES[sysId], sysId));
  }
  for (const item of list) {
    if (!item) continue;
    const sanitized = sanitizeRoleDefinition(item, item.id);
    if (sanitized.id) byId.set(sanitized.id, sanitized);
  }
  const normalized = [
    ...SYSTEM_ROLE_IDS.map((id) => byId.get(id)),
    ...[...byId.values()].filter((r) => !r.es_sistema),
  ];
  if (storage) {
    storage.setItem(ROLES_STORAGE_KEY, JSON.stringify(normalized));
  }
  return normalized;
};

/**
 * Resuelve la definición viva de un rol a partir de su `id` o `nombre` legible.
 */
export const resolveRoleDefinition = (roleRef, rolesCollection = null, storage = getDefaultStorage()) => {
  const normalizedTarget = normalizeRoleId(roleRef);
  if (!normalizedTarget) return null;

  const list = Array.isArray(rolesCollection)
    ? rolesCollection
    : (rolesCollection && typeof rolesCollection === 'object'
        ? Object.values(rolesCollection)
        : loadRoles(storage));

  const found = list.find(
    (r) => normalizeRoleId(r.id) === normalizedTarget || normalizeRoleId(r.nombre) === normalizedTarget,
  );
  if (found) return sanitizeRoleDefinition(found, found.id);

  if (SYSTEM_ROLES[normalizedTarget]) {
    return sanitizeRoleDefinition(SYSTEM_ROLES[normalizedTarget], normalizedTarget);
  }
  return null;
};

/**
 * Crea o clona un nuevo rol personalizado validando unicidad y estructura.
 */
export const createCustomRole = (
  rolesInput,
  { nombre, descripcion = '', scope, cloneFromId = null, permissions = null },
  storage = getDefaultStorage(),
) => {
  const current = loadRolesFromCollection(rolesInput, storage);
  const cleanName = String(nombre || '').trim();
  if (!cleanName) {
    throw new Error('El nombre del rol es obligatorio.');
  }
  if (cleanName.length > 40) {
    throw new Error('El nombre del rol no debe exceder 40 caracteres.');
  }
  const id = normalizeRoleId(cleanName);
  if (!id) {
    throw new Error('El nombre del rol debe contener letras o números válidos.');
  }
  const exists = current.some(
    (r) => normalizeRoleId(r.id) === id || normalizeRoleId(r.nombre) === id,
  );
  if (exists) {
    throw new Error(`Ya existe un rol registrado como "${cleanName}".`);
  }

  const baseRole = cloneFromId ? resolveRoleDefinition(cloneFromId, current, storage) : null;
  const effectiveScope = scope
    ? (scope === 'GLOBAL' ? 'GLOBAL' : 'SUCURSAL')
    : (baseRole?.scope === 'GLOBAL' ? 'GLOBAL' : 'SUCURSAL');

  const sourcePerms = permissions || baseRole?.permissions || {};
  const newRole = {
    id,
    nombre: cleanName,
    descripcion: String(descripcion || '').trim() || (baseRole ? ` Basado en ${baseRole.nombre}.`.trim() : 'Rol personalizado.'),
    es_sistema: false,
    scope: effectiveScope,
    permissions: buildCatalogPermissions(sourcePerms, effectiveScope),
  };

  const nextRoles = saveRoles([...current, newRole], storage);
  return { role: newRole, roles: nextRoles };
};

export const cloneRole = (
  rolesInput,
  sourceRoleId,
  { nombre, descripcion = '', scope } = {},
  storage = getDefaultStorage(),
) => {
  const current = loadRolesFromCollection(rolesInput, storage);
  const source = resolveRoleDefinition(sourceRoleId, current, storage);
  if (!source) {
    throw new Error('El rol base a clonar no existe.');
  }
  return createCustomRole(
    current,
    {
      nombre,
      descripcion: descripcion || `Clonado desde ${source.nombre}.`,
      scope: scope || source.scope,
      cloneFromId: source.id,
    },
    storage,
  );
};

/**
 * Actualiza un rol existente (nombre/alcance en personalizados, permisos en todos respetando protección MASTER).
 */
export const updateRoleDefinition = (rolesInput, roleId, patch = {}, storage = getDefaultStorage()) => {
  const current = loadRolesFromCollection(rolesInput, storage);
  const target = resolveRoleDefinition(roleId, current, storage);
  if (!target) {
    throw new Error('El rol especificado no existe.');
  }

  let nextScope = patch.scope
    ? (patch.scope === 'GLOBAL' ? 'GLOBAL' : 'SUCURSAL')
    : target.scope;

  // Si en permissions.alcance se cambió explícitamente GLOBAL o SUCURSAL y no vino patch.scope, sincronizar:
  if (!patch.scope && patch.permissions?.alcance) {
    if (patch.permissions.alcance.GLOBAL === true && target.scope !== 'GLOBAL') {
      nextScope = 'GLOBAL';
    } else if (patch.permissions.alcance.SUCURSAL === true && patch.permissions.alcance.GLOBAL === false) {
      nextScope = 'SUCURSAL';
    }
  }

  if (target.id === 'MASTER') {
    nextScope = 'GLOBAL';
  }

  let nextName = target.nombre;
  if (!target.es_sistema && patch.nombre !== undefined) {
    const cleanName = String(patch.nombre || '').trim();
    if (!cleanName) throw new Error('El nombre del rol no puede quedar vacío.');
    if (cleanName.length > 40) throw new Error('El nombre del rol no debe exceder 40 caracteres.');
    const duplicate = current.some(
      (r) => r.id !== target.id && normalizeRoleId(r.nombre) === normalizeRoleId(cleanName),
    );
    if (duplicate) throw new Error(`Ya existe otro rol con el nombre "${cleanName}".`);
    nextName = cleanName;
  }

  const mergedPerms = buildCatalogPermissions(
    patch.permissions
      ? Object.fromEntries(
          PERMISSION_MODULE_ORDER.map((modKey) => [
            modKey,
            {
              ...(target.permissions?.[modKey] || {}),
              ...(patch.permissions?.[modKey] || {}),
            },
          ]),
        )
      : target.permissions,
    nextScope,
  );

  const updatedRole = sanitizeRoleDefinition(
    {
      ...target,
      nombre: nextName,
      descripcion: patch.descripcion !== undefined ? String(patch.descripcion).trim() : target.descripcion,
      scope: nextScope,
      permissions: mergedPerms,
    },
    target.id,
  );

  const nextRoles = saveRoles(
    current.map((r) => (r.id === target.id ? updatedRole : r)),
    storage,
  );
  return { role: updatedRole, roles: nextRoles };
};

/**
 * Cuenta cuántos usuarios tienen asignado cada rol.
 */
export const countUsersForRole = (roleDefOrId, usuarios = []) => {
  const targetId = typeof roleDefOrId === 'object'
    ? normalizeRoleId(roleDefOrId?.id)
    : normalizeRoleId(roleDefOrId);
  const targetName = typeof roleDefOrId === 'object'
    ? normalizeRoleId(roleDefOrId?.nombre)
    : targetId;
  if (!targetId || !Array.isArray(usuarios)) return 0;

  return usuarios.filter((u) => {
    if (!u) return false;
    if (String(u.id) === '1' && targetId === 'MASTER') return true;
    const uRole = normalizeRoleId(u.rol || u.role);
    if (String(u.id) === '1' && targetId !== 'MASTER' && (uRole === 'MASTER' || !u.rol)) return false;
    return uRole === targetId || uRole === targetName;
  }).length;
};

/**
 * Elimina un rol personalizado validando que no sea de sistema ni tenga usuarios asignados.
 */
export const deleteCustomRole = (rolesInput, roleId, usuarios = [], storage = getDefaultStorage()) => {
  const current = loadRolesFromCollection(rolesInput, storage);
  const target = resolveRoleDefinition(roleId, current, storage);
  if (!target) {
    throw new Error('El rol que intentas eliminar no existe.');
  }
  if (target.es_sistema || SYSTEM_ROLE_IDS.includes(target.id)) {
    throw new Error(`El rol de sistema "${target.nombre}" no puede ser eliminado.`);
  }
  const assignedCount = countUsersForRole(target, usuarios);
  if (assignedCount > 0) {
    throw new Error(
      `No se puede eliminar el rol "${target.nombre}" porque tiene ${assignedCount} usuario(s) asignado(s). Reasígnalos primero.`,
    );
  }
  const nextRoles = saveRoles(
    current.filter((r) => r.id !== target.id),
    storage,
  );
  return { deletedId: target.id, roles: nextRoles };
};

function loadRolesFromCollection(rolesInput, storage) {
  if (Array.isArray(rolesInput) && rolesInput.length > 0) {
    return rolesInput.map((r) => sanitizeRoleDefinition(r, r.id));
  }
  return loadRoles(storage);
}

/**
 * Estadísticas resumidas de permisos de un rol para badges e indicadores visuales.
 */
export const getRolePermissionStats = (roleDef) => {
  const perms = roleDef?.permissions || {};
  let active = 0;
  let total = 0;
  let criticalActive = 0;
  let criticalTotal = 0;

  for (const modKey of PERMISSION_MODULE_ORDER) {
    const actions = PERMISSION_CATALOG[modKey].acciones;
    for (const actKey of Object.keys(actions)) {
      const isCrit = Boolean(actions[actKey].es_sensible);
      const isOn = Boolean(perms?.[modKey]?.[actKey]);
      total += 1;
      if (isOn) active += 1;
      if (isCrit) {
        criticalTotal += 1;
        if (isOn) criticalActive += 1;
      }
    }
  }

  // En `alcance`, GLOBAL y SUCURSAL son mutuamente excluyentes (máximo seleccionable real = total - 1)
  return {
    active,
    total,
    maxSelectable: total - 1,
    criticalActive,
    criticalTotal,
  };
};

/**
 * Evaluador universal de permisos (soporta el catálogo de 14 módulos + 100% de retrocompatibilidad legacy).
 */
export const evaluatePermission = (roleDef, modulo, accion) => {
  if (!roleDef || !modulo) return false;
  const perms = roleDef.permissions || {};
  const rawModule = String(modulo).trim();
  const mod = rawModule.toLowerCase();
  const rawAction = String(accion || 'VER').trim();
  const actUpper = rawAction.toUpperCase();
  const actLower = rawAction.toLowerCase();

  // 1. Consulta directa sobre cualquiera de los 14 módulos del catálogo maestro
  if (PERMISSION_CATALOG[mod]) {
    const modActions = PERMISSION_CATALOG[mod].acciones;
    const modPerms = perms[mod] || {};

    if (Object.prototype.hasOwnProperty.call(modActions, rawAction)) {
      return Boolean(modPerms[rawAction]);
    }
    if (Object.prototype.hasOwnProperty.call(modActions, actUpper)) {
      return Boolean(modPerms[actUpper]);
    }
    if (Object.prototype.hasOwnProperty.call(modActions, actLower)) {
      return Boolean(modPerms[actLower]);
    }
  }

  // Helpers rápidos sobre el catálogo nuevo
  const p = (m, a) => Boolean(perms?.[m]?.[a]);

  // 2. Mapeo de retrocompatibilidad total para llamadas legacy `can(modulo, accion)` en todo el frontend
  switch (mod) {
    case 'alcance':
      if (actUpper === 'GLOBAL') return roleDef.scope === 'GLOBAL' || p('alcance', 'GLOBAL');
      if (actUpper === 'SUCURSAL') return roleDef.scope === 'SUCURSAL' || p('alcance', 'SUCURSAL');
      if (actUpper === 'ALMACENES_SUCURSAL') return p('alcance', 'almacenes_sucursal');
      return false;

    case 'perfil':
      if (actUpper === 'VER') return p('perfil', 'VER');
      if (actUpper === 'EDITAR') return p('perfil', 'EDITAR_DATOS') || p('perfil', 'EDITAR_ACCESO');
      if (actUpper === 'CREAR' || actUpper === 'ELIMINAR') return p('empresa', 'GESTIONAR_USUARIOS');
      return false;

    case 'ventas':
      if (actUpper === 'VER') return p('ventas_pos', 'ACCESO');
      if (actUpper === 'CREAR') return p('ventas_pos', 'VENDER_CONTADO') || p('ventas_pos', 'VENDER_CREDITO');
      if (actUpper === 'EDITAR') return p('ventas_pos', 'APLICAR_DESCUENTO');
      if (actUpper === 'ANULAR' || actUpper === 'ELIMINAR') return p('tbf', 'ANULAR_COMPROBANTE');
      return false;

    case 'ventas_caja':
      if (actUpper === 'VER') return p('ventas_pos', 'ACCESO') || p('caja', 'VER');
      if (actUpper === 'CREAR') {
        return p('ventas_pos', 'VENDER_CONTADO') || p('ventas_pos', 'VENDER_CREDITO') || p('caja', 'ABRIR_CERRAR_CAJA');
      }
      if (actUpper === 'EDITAR') return p('caja', 'REGISTRAR_MOVIMIENTO_CAJA') || p('ventas_pos', 'APLICAR_DESCUENTO');
      if (actUpper === 'ANULAR') return p('tbf', 'ANULAR_COMPROBANTE');
      return false;

    case 'caja':
      if (actUpper === 'CREAR') return p('caja', 'ABRIR_CERRAR_CAJA');
      if (actUpper === 'EDITAR') return p('caja', 'REGISTRAR_MOVIMIENTO_CAJA') || p('caja', 'CONSOLIDAR_CIERRE_A_CUENTA');
      if (actUpper === 'ANULAR' || actUpper === 'ELIMINAR') return p('caja', 'DESBLOQUEAR_TERMINAL');
      return false;

    case 'desbloquear_terminal_caja':
      return p('caja', 'DESBLOQUEAR_TERMINAL');

    case 'cotizaciones_pos_crm':
      return p('ventas_pos', 'COTIZAR_A_CRM') || p('crm_clientes', 'ENVIAR_A_POS');

    case 'tbf':
      if (actUpper === 'CREAR') return p('ventas_pos', 'VENDER_CONTADO') || p('ventas_pos', 'VENDER_CREDITO') || p('tbf', 'VER');
      if (actUpper === 'EDITAR') return p('tbf', 'CONSULTAR_SUNAT') || p('tbf', 'ANULAR_COMPROBANTE');
      if (actUpper === 'ANULAR' || actUpper === 'ELIMINAR') return p('tbf', 'ANULAR_COMPROBANTE');
      return false;

    case 'inventario':
      if (actUpper === 'VER') return p('inventario_catalogo', 'VER_PRODUCTOS') || p('logistica', 'VER_KARDEX');
      if (actUpper === 'CREAR') return p('inventario_catalogo', 'CREAR_PRODUCTO') || p('inventario_catalogo', 'IMPORTAR_DATASET');
      if (actUpper === 'EDITAR') return p('inventario_catalogo', 'EDITAR_PRODUCTO') || p('logistica', 'AJUSTE_MANUAL_KARDEX');
      if (actUpper === 'ELIMINAR') return p('inventario_catalogo', 'ELIMINAR_PRODUCTO');
      if (actUpper === 'TRANSPASAR') return p('logistica', 'CREAR_TRASPASO') || p('logistica', 'APROBAR_TRASPASO');
      if (actUpper === 'ANULAR') return p('inventario_catalogo', 'ELIMINAR_PRODUCTO') || p('logistica', 'AJUSTE_MANUAL_KARDEX');
      return false;

    case 'lotes':
      if (actUpper === 'VER') return p('logistica', 'GESTIONAR_LOTES') || p('inventario_catalogo', 'VER_PRODUCTOS');
      return p('logistica', 'GESTIONAR_LOTES');

    case 'transpasos':
      if (actUpper === 'CREAR') return p('logistica', 'CREAR_TRASPASO');
      if (actUpper === 'APROBAR' || actUpper === 'EDITAR') return p('logistica', 'APROBAR_TRASPASO');
      return p('logistica', 'VER_TRASPASOS') || p('logistica', 'CREAR_TRASPASO') || p('logistica', 'APROBAR_TRASPASO');

    case 'familias_categorias':
      if (actUpper === 'VER') return p('inventario_catalogo', 'VER_PRODUCTOS') || p('inventario_catalogo', 'GESTIONAR_FAMILIAS_CATEGORIAS');
      return p('inventario_catalogo', 'GESTIONAR_FAMILIAS_CATEGORIAS');

    case 'rendiciones_cxc_cxp':
      if (actUpper === 'VER') {
        return (
          p('tesoreria', 'VER_CXC')
          || p('tesoreria', 'VER_CXP')
          || p('tesoreria', 'CREAR_RENDICION')
          || p('tesoreria', 'APROBAR_RENDICION')
          || p('tesoreria', 'VER_BALANCE_INICIAL')
          || p('tesoreria', 'VER_CUENTAS_BANCOS')
          || p('tesoreria', 'VER_PL')
        );
      }
      if (actUpper === 'CREAR') return p('tesoreria', 'CREAR_CXP') || p('tesoreria', 'CREAR_RENDICION');
      if (actUpper === 'EDITAR') {
        return p('tesoreria', 'COBRAR_CXC') || p('tesoreria', 'PAGAR_CXP') || p('tesoreria', 'APROBAR_RENDICION') || p('tesoreria', 'EDITAR_BALANCE_INICIAL');
      }
      if (actUpper === 'ANULAR' || actUpper === 'APROBAR_RENDICION') return p('tesoreria', 'APROBAR_RENDICION');
      return false;

    case 'tesoreria_cxc':
      if (actUpper === 'VER') return p('tesoreria', 'VER_CXC');
      if (actUpper === 'CREAR') return p('ventas_pos', 'VENDER_CREDITO') && p('tesoreria', 'COBRAR_CXC');
      if (actUpper === 'EDITAR') return p('tesoreria', 'COBRAR_CXC');
      return false;

    case 'tesoreria_cxp':
      if (actUpper === 'VER') return p('tesoreria', 'VER_CXP');
      if (actUpper === 'CREAR') return p('tesoreria', 'CREAR_CXP');
      if (actUpper === 'EDITAR') return p('tesoreria', 'PAGAR_CXP');
      return false;

    case 'cuentas_por_pagar_crear':
      if (actUpper === 'VER' || actUpper === 'CREAR') return p('tesoreria', 'CREAR_CXP');
      if (actUpper === 'EDITAR') return p('tesoreria', 'PAGAR_CXP');
      return false;

    case 'tesoreria_gastos':
      if (actUpper === 'VER') return p('tesoreria', 'CREAR_RENDICION') || p('tesoreria', 'APROBAR_RENDICION');
      if (actUpper === 'CREAR') return p('tesoreria', 'CREAR_RENDICION');
      if (actUpper === 'EDITAR') return p('tesoreria', 'CREAR_RENDICION') || p('tesoreria', 'APROBAR_RENDICION');
      if (actUpper === 'APROBAR_RENDICION') return p('tesoreria', 'APROBAR_RENDICION');
      return false;

    case 'tesoreria_balance':
      if (actUpper === 'VER') return p('tesoreria', 'VER_BALANCE_INICIAL');
      if (actUpper === 'CREAR' || actUpper === 'EDITAR') return p('tesoreria', 'EDITAR_BALANCE_INICIAL');
      return false;

    case 'cuentas_financieras':
      if (actUpper === 'VER') return p('tesoreria', 'VER_CUENTAS_BANCOS');
      if (actUpper === 'CREAR') return p('tesoreria', 'GESTIONAR_CUENTAS_SEDE') || p('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS');
      if (actUpper === 'TRANSFERIR') return p('tesoreria', 'TRANSFERIR_FONDOS');
      if (actUpper === 'CONCILIAR') return p('tesoreria', 'CONCILIAR_MOVIMIENTOS');
      if (actUpper === 'EDITAR') return p('tesoreria', 'GESTIONAR_CUENTAS_SEDE') || p('tesoreria', 'GESTIONAR_CUENTAS_CORPORATIVAS');
      return false;

    case 'estado_resultados':
      if (actUpper === 'VER') return p('tesoreria', 'VER_PL');
      if (actUpper === 'EXPORTAR') return p('tesoreria', 'EXPORTAR_PL');
      return false;

    case 'graficos':
    case 'graficos_rendimiento':
      if (actUpper === 'VER') return p('graficos', 'ACCESO');
      return false;

    case 'clientes':
      if (actUpper === 'VER') return p('crm_clientes', 'VER_CLIENTES');
      if (actUpper === 'CREAR' || actUpper === 'EDITAR') return p('crm_clientes', 'CREAR_EDITAR_CLIENTE');
      if (actUpper === 'ELIMINAR') return p('crm_clientes', 'ELIMINAR_CLIENTE');
      return false;

    case 'crm':
      if (actUpper === 'VER') return p('crm_clientes', 'VER_EMBUDO') || p('crm_clientes', 'VER_CLIENTES');
      if (actUpper === 'CREAR' || actUpper === 'EDITAR') return p('crm_clientes', 'CREAR_EDITAR_OPORTUNIDAD');
      if (actUpper === 'ELIMINAR') return p('crm_clientes', 'ELIMINAR_OPORTUNIDAD');
      return false;

    case 'calendario':
      if (actUpper === 'VER') return p('calendario', 'VER_GLOBAL') || p('calendario', 'VER_SUCURSAL');
      if (actUpper === 'CREAR' || actUpper === 'EDITAR' || actUpper === 'ELIMINAR') {
        return p('calendario', 'GESTIONAR_GLOBAL') || p('calendario', 'GESTIONAR_SUCURSAL');
      }
      return false;

    case 'calendario_global':
      if (actUpper === 'VER') return p('calendario', 'VER_GLOBAL');
      return p('calendario', 'GESTIONAR_GLOBAL');

    case 'calendario_sucursal':
      if (actUpper === 'VER') return p('calendario', 'VER_SUCURSAL');
      return p('calendario', 'GESTIONAR_SUCURSAL');

    case 'reprogramar_calendario':
      return p('calendario', 'REPROGRAMAR_FINANZAS') || p('calendario', 'REPROGRAMAR_CRM');

    case 'empresa':
      if (actUpper === 'VER') return p('empresa', 'ACCESO');
      if (actUpper === 'CREAR' || actUpper === 'EDITAR') {
        return (
          p('empresa', 'EDITAR_DATOS_UBI')
          || p('empresa', 'CONFIGURAR_NUBEFACT')
          || p('empresa', 'GESTIONAR_SUCURSALES')
          || p('empresa', 'GESTIONAR_SERIES')
          || p('empresa', 'GESTIONAR_METODOS_PAGO')
          || p('empresa', 'GESTIONAR_ROLES')
          || p('empresa', 'GESTIONAR_USUARIOS')
        );
      }
      if (actUpper === 'ELIMINAR') {
        return p('empresa', 'GESTIONAR_ROLES') || p('empresa', 'GESTIONAR_USUARIOS') || p('empresa', 'GESTIONAR_SUCURSALES');
      }
      return false;

    case 'auditoria':
      if (actUpper === 'VER') return p('auditoria', 'VER_GLOBAL') || p('auditoria', 'VER_SUCURSAL');
      return false;

    default:
      return Boolean(perms?.[rawModule]?.[actUpper]);
  }
};

export default RBAC_MATRIX;
