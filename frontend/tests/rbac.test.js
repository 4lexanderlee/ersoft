import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MASTER_GOVERNANCE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_MODULE_ORDER,
  RBAC_MATRIX,
  ROLES_STORAGE_KEY,
  SYSTEM_ROLES,
  cloneRole,
  countUsersForRole,
  createCustomRole,
  deleteCustomRole,
  enforceMasterProtection,
  evaluatePermission,
  getRolePermissionStats,
  loadRoles,
  resolveRoleDefinition,
  updateRoleDefinition,
} from '../src/data/rbacMatrix.js';
import { assertTransferAccess } from '../src/utils/transferRules.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    dump: () => Object.fromEntries(store.entries()),
  };
};

const EXPECTED_CATALOG_SPEC = {
  alcance: ['GLOBAL', 'SUCURSAL', 'almacenes_sucursal'],
  perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
  ventas_pos: ['ACCESO', 'VENDER_CONTADO', 'VENDER_CREDITO', 'APLICAR_DESCUENTO', 'COTIZAR_A_CRM'],
  caja: ['VER', 'ABRIR_CERRAR_CAJA', 'REGISTRAR_MOVIMIENTO_CAJA', 'FILTROS_CAJA_ADMIN', 'CONSOLIDAR_CIERRE_A_CUENTA', 'DESBLOQUEAR_TERMINAL'],
  tbf: ['VER', 'DESCARGAR_CPE', 'CONSULTAR_SUNAT', 'ANULAR_COMPROBANTE'],
  inventario_catalogo: [
    'VER_PRODUCTOS',
    'CREAR_PRODUCTO',
    'EDITAR_PRODUCTO',
    'ELIMINAR_PRODUCTO',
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
    'EDITAR_BALANCE_INICIAL',
    'VER_CUENTAS_BANCOS',
    'GESTIONAR_CUENTAS_SEDE',
    'GESTIONAR_CUENTAS_CORPORATIVAS',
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
    'ELIMINAR_CLIENTE',
    'VER_EMBUDO',
    'CREAR_EDITAR_OPORTUNIDAD',
    'ELIMINAR_OPORTUNIDAD',
    'REASIGNAR_OPORTUNIDAD',
    'ENVIAR_A_POS',
  ],
  calendario: [
    'VER_GLOBAL',
    'GESTIONAR_GLOBAL',
    'VER_SUCURSAL',
    'GESTIONAR_SUCURSAL',
    'REPROGRAMAR_FINANZAS',
    'REPROGRAMAR_CRM',
  ],
  empresa: [
    'ACCESO',
    'EDITAR_DATOS_UBI',
    'CONFIGURAR_NUBEFACT',
    'GESTIONAR_SUCURSALES',
    'GESTIONAR_SERIES',
    'GESTIONAR_METODOS_PAGO',
    'GESTIONAR_ROLES',
    'GESTIONAR_USUARIOS',
  ],
  auditoria: ['VER_SUCURSAL', 'VER_GLOBAL', 'INSPECCIONAR_JSON', 'EXPORTAR_BITACORA'],
};

test('PERMISSION_CATALOG cubre exactamente los 14 módulos de dominio y está sincronizado con docs/rbac_matrix.json', () => {
  assert.deepEqual(PERMISSION_MODULE_ORDER, Object.keys(EXPECTED_CATALOG_SPEC));
  assert.equal(PERMISSION_MODULE_ORDER.length, 14);

  for (const [modKey, expectedActions] of Object.entries(EXPECTED_CATALOG_SPEC)) {
    const mod = PERMISSION_CATALOG[modKey];
    assert.ok(mod, `Falta el módulo ${modKey}`);
    assert.ok(mod.etiqueta.length > 0);
    assert.ok(mod.descripcion.length > 0);
    assert.equal(typeof mod.es_sensible, 'boolean');
    assert.deepEqual(Object.keys(mod.acciones), expectedActions, `Acciones distintas en ${modKey}`);

    for (const actKey of expectedActions) {
      const act = mod.acciones[actKey];
      assert.equal(act.codigo, actKey);
      assert.ok(act.etiqueta.length > 0);
      assert.ok(act.descripcion.length > 0);
      assert.equal(typeof act.es_sensible, 'boolean');
    }
  }

  const jsonPath = path.resolve(__dirname, '../../docs/rbac_matrix.json');
  const jsonDoc = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(jsonDoc.storage_key, ROLES_STORAGE_KEY);
  assert.deepEqual(jsonDoc.catalog, PERMISSION_CATALOG);
  assert.deepEqual(jsonDoc.roles, SYSTEM_ROLES);
});

test('los 4 roles de sistema tienen bandera es_sistema, alcance correcto y respetan reglas críticas RBAC', () => {
  const rolesList = loadRoles(null);
  assert.deepEqual(rolesList.map((r) => r.id), ['MASTER', 'ADMINISTRADOR', 'CAJERO', 'ALMACENERO']);
  for (const r of rolesList) {
    assert.equal(r.es_sistema, true);
    assert.equal(RBAC_MATRIX[r.id].es_sistema, true);
  }

  assert.equal(SYSTEM_ROLES.MASTER.scope, 'GLOBAL');
  assert.equal(SYSTEM_ROLES.ADMINISTRADOR.scope, 'SUCURSAL');
  assert.equal(SYSTEM_ROLES.CAJERO.scope, 'SUCURSAL');
  assert.equal(SYSTEM_ROLES.ALMACENERO.scope, 'SUCURSAL');

  // Solo MASTER puede desbloquear terminal y editar Balance Inicial
  assert.equal(evaluatePermission(SYSTEM_ROLES.MASTER, 'caja', 'DESBLOQUEAR_TERMINAL'), true);
  assert.equal(evaluatePermission(SYSTEM_ROLES.ADMINISTRADOR, 'caja', 'DESBLOQUEAR_TERMINAL'), false);
  assert.equal(evaluatePermission(SYSTEM_ROLES.CAJERO, 'caja', 'DESBLOQUEAR_TERMINAL'), false);

  assert.equal(evaluatePermission(SYSTEM_ROLES.MASTER, 'tesoreria', 'EDITAR_BALANCE_INICIAL'), true);
  assert.equal(evaluatePermission(SYSTEM_ROLES.ADMINISTRADOR, 'tesoreria', 'EDITAR_BALANCE_INICIAL'), false);

  // Aprobar rendición y anular comprobante: solo MASTER y ADMINISTRADOR
  for (const roleId of ['MASTER', 'ADMINISTRADOR']) {
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'tesoreria', 'APROBAR_RENDICION'), true);
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'tbf', 'ANULAR_COMPROBANTE'), true);
  }
  for (const roleId of ['CAJERO', 'ALMACENERO']) {
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'tesoreria', 'APROBAR_RENDICION'), false);
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'tbf', 'ANULAR_COMPROBANTE'), false);
  }

  // Traspasos e Importar Dataset: MASTER, ADMINISTRADOR y ALMACENERO
  for (const roleId of ['MASTER', 'ADMINISTRADOR', 'ALMACENERO']) {
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'inventario_catalogo', 'IMPORTAR_DATASET'), true);
    assert.equal(evaluatePermission(SYSTEM_ROLES[roleId], 'logistica', 'CREAR_TRASPASO'), true);
  }
  assert.equal(evaluatePermission(SYSTEM_ROLES.CAJERO, 'inventario_catalogo', 'IMPORTAR_DATASET'), false);
  assert.equal(evaluatePermission(SYSTEM_ROLES.CAJERO, 'logistica', 'CREAR_TRASPASO'), false);

  // Estadísticas coherentes en MASTER (todos los permisos seleccionables activos)
  const masterStats = getRolePermissionStats(SYSTEM_ROLES.MASTER);
  assert.equal(masterStats.active, masterStats.maxSelectable);
});

test('creación, clonación, edición, persistencia en ersoft_roles_v1 y bloqueo de eliminación con usuarios asignados', () => {
  const storage = createMemoryStorage();
  const baseRoles = loadRoles(storage);

  // 1. Clonar rol Finanzas desde Cajero y ampliar permisos de Tesorería y P&L
  const cloned = cloneRole(
    baseRoles,
    'CAJERO',
    {
      nombre: 'Contador / Finanzas',
      descripcion: 'Gestión de CxC, CxP, bancos y estados financieros.',
      scope: 'GLOBAL',
    },
    storage,
  );

  assert.equal(cloned.role.id, 'CONTADOR_FINANZAS');
  assert.equal(cloned.role.es_sistema, false);
  assert.equal(cloned.role.scope, 'GLOBAL');
  assert.equal(cloned.role.permissions.alcance.GLOBAL, true);
  assert.equal(cloned.role.permissions.alcance.SUCURSAL, false);

  // Actualizar permisos de Finanzas
  const updated = updateRoleDefinition(
    cloned.roles,
    'CONTADOR_FINANZAS',
    {
      nombre: 'Finanzas Corporativas',
      permissions: {
        ventas_pos: { ACCESO: false, VENDER_CONTADO: false, VENDER_CREDITO: false },
        tesoreria: {
          VER_CXP: true,
          CREAR_CXP: true,
          PAGAR_CXP: true,
          APROBAR_RENDICION: true,
          VER_CUENTAS_BANCOS: true,
          TRANSFERIR_FONDOS: true,
          CONCILIAR_MOVIMIENTOS: true,
          VER_PL: true,
          EXPORTAR_PL: true,
        },
        graficos: { ACCESO: true, FINANZAS_PL: true, TESORERIA_LIQUIDEZ: true },
        auditoria: { VER_GLOBAL: true, INSPECCIONAR_JSON: true },
      },
    },
    storage,
  );

  assert.equal(updated.role.nombre, 'Finanzas Corporativas');
  assert.ok(storage.getItem(ROLES_STORAGE_KEY), 'Debe persistir en ersoft_roles_v1');

  // Resolución viva por id o por nombre actualizado
  const resolvedByName = resolveRoleDefinition('Finanzas Corporativas', null, storage);
  assert.equal(resolvedByName.id, 'CONTADOR_FINANZAS');
  assert.equal(evaluatePermission(resolvedByName, 'tesoreria', 'CONCILIAR_MOVIMIENTOS'), true);
  assert.equal(evaluatePermission(resolvedByName, 'ventas_pos', 'VENDER_CONTADO'), false);

  // Rechaza duplicados
  assert.throws(
    () => createCustomRole(updated.roles, { nombre: 'Finanzas Corporativas' }, storage),
    /Ya existe/,
  );

  // 2. Bloquea eliminación si tiene usuarios asignados
  const usuariosActivos = [
    { id: '1', rol: 'MASTER', role: 'Master' },
    { id: '99', rol: 'CONTADOR_FINANZAS', role: 'Finanzas Corporativas' },
  ];
  assert.equal(countUsersForRole(resolvedByName, usuariosActivos), 1);
  assert.throws(
    () => deleteCustomRole(updated.roles, 'CONTADOR_FINANZAS', usuariosActivos, storage),
    /1 usuario\(s\) asignado\(s\)/,
  );

  // 3. Permite eliminación cuando no tiene usuarios asignados
  const sinAsignados = [{ id: '1', rol: 'MASTER', role: 'Master' }];
  const afterDelete = deleteCustomRole(updated.roles, 'CONTADOR_FINANZAS', sinAsignados, storage);
  assert.equal(afterDelete.deletedId, 'CONTADOR_FINANZAS');
  assert.equal(loadRoles(storage).some((r) => r.id === 'CONTADOR_FINANZAS'), false);
});

test('retrocompatibilidad total de evaluatePermission en claves nuevas y legacy para roles personalizados', () => {
  const storage = createMemoryStorage();
  const { role: customFinanzas } = createCustomRole(
    loadRoles(storage),
    {
      nombre: 'Analista Tesorería',
      scope: 'SUCURSAL',
      permissions: {
        alcance: { almacenes_sucursal: true },
        tesoreria: {
          VER_CXC: true,
          COBRAR_CXC: true,
          VER_CXP: true,
          CREAR_CXP: true,
          PAGAR_CXP: false,
          VER_CUENTAS_BANCOS: true,
          CONCILIAR_MOVIMIENTOS: true,
          VER_PL: true,
        },
        graficos: { ACCESO: true, FINANZAS_PL: true },
        logistica: { CREAR_TRASPASO: true, VER_TRASPASOS: true },
        calendario: { VER_SUCURSAL: true, REPROGRAMAR_FINANZAS: true },
        auditoria: { VER_SUCURSAL: true },
      },
    },
    storage,
  );

  // Claves nuevas (incluyendo case-insensitive en almacenes_sucursal)
  assert.equal(evaluatePermission(customFinanzas, 'alcance', 'almacenes_sucursal'), true);
  assert.equal(evaluatePermission(customFinanzas, 'alcance', 'ALMACENES_SUCURSAL'), true);
  assert.equal(evaluatePermission(customFinanzas, 'alcance', 'GLOBAL'), false);
  assert.equal(evaluatePermission(customFinanzas, 'alcance', 'SUCURSAL'), true);

  // Claves legacy usadas en Sidebar, App, Rendiciones, Calendario, Auditoría, etc.
  assert.equal(evaluatePermission(customFinanzas, 'rendiciones_cxc_cxp', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'tesoreria_cxc', 'EDITAR'), true);
  assert.equal(evaluatePermission(customFinanzas, 'tesoreria_cxp', 'CREAR'), true);
  assert.equal(evaluatePermission(customFinanzas, 'tesoreria_cxp', 'EDITAR'), false);
  assert.equal(evaluatePermission(customFinanzas, 'cuentas_por_pagar_crear', 'CREAR'), true);
  assert.equal(evaluatePermission(customFinanzas, 'cuentas_financieras', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'cuentas_financieras', 'CONCILIAR'), true);
  assert.equal(evaluatePermission(customFinanzas, 'cuentas_financieras', 'TRANSFERIR'), false);
  assert.equal(evaluatePermission(customFinanzas, 'estado_resultados', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'graficos', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'graficos_rendimiento', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'calendario', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'calendario_global', 'VER'), false);
  assert.equal(evaluatePermission(customFinanzas, 'reprogramar_calendario', 'EDITAR'), true);
  assert.equal(evaluatePermission(customFinanzas, 'auditoria', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'transpasos', 'VER'), true);
  assert.equal(evaluatePermission(customFinanzas, 'empresa', 'VER'), false);

  // Integración de traspasos con rol personalizado en localStorage global simulado
  globalThis.localStorage = storage;
  try {
    assert.doesNotThrow(() => assertTransferAccess({ rol: 'ANALISTA_TESORERIA', sucursal_id: '2' }, '2'));
    assert.throws(() => assertTransferAccess({ rol: 'ANALISTA_TESORERIA', sucursal_id: '2' }, '1'), /permiso/);
  } finally {
    delete globalThis.localStorage;
  }
});

test('protección inquebrantable del rol MASTER frente a eliminación, degradación de alcance o pérdida de gobierno', () => {
  const storage = createMemoryStorage();
  const initial = loadRoles(storage);

  // Prohibido eliminar roles de sistema (incluido MASTER)
  assert.throws(() => deleteCustomRole(initial, 'MASTER', [], storage), /no puede ser eliminado/);
  assert.throws(() => deleteCustomRole(initial, 'ADMINISTRADOR', [], storage), /no puede ser eliminado/);

  // Intento malicioso o accidental de quitar permisos de gobierno y pasar MASTER a SUCURSAL
  const degradedAttempt = updateRoleDefinition(
    initial,
    'MASTER',
    {
      scope: 'SUCURSAL',
      permissions: {
        alcance: { GLOBAL: false, SUCURSAL: true },
        empresa: {
          ACCESO: false,
          GESTIONAR_ROLES: false,
          GESTIONAR_USUARIOS: false,
          CONFIGURAR_NUBEFACT: false,
        },
        caja: { DESBLOQUEAR_TERMINAL: false },
        auditoria: { VER_GLOBAL: false },
      },
    },
    storage,
  );

  assert.equal(degradedAttempt.role.es_sistema, true);
  assert.equal(degradedAttempt.role.scope, 'GLOBAL');
  assert.equal(degradedAttempt.role.permissions.alcance.GLOBAL, true);
  assert.equal(degradedAttempt.role.permissions.alcance.SUCURSAL, false);

  for (const [mod, act] of MASTER_GOVERNANCE_PERMISSIONS) {
    assert.equal(
      degradedAttempt.role.permissions[mod][act],
      true,
      `MASTER nunca debe perder ${mod}.${act}`,
    );
  }

  // enforceMasterProtection también repara objetos corruptos cargados desde storage externo
  const corrupted = enforceMasterProtection({
    id: 'MASTER',
    es_sistema: false,
    scope: 'SUCURSAL',
    permissions: { empresa: { GESTIONAR_ROLES: false } },
  });
  assert.equal(corrupted.es_sistema, true);
  assert.equal(corrupted.scope, 'GLOBAL');
  assert.equal(corrupted.permissions.empresa.GESTIONAR_ROLES, true);
});
