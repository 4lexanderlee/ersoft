import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDS } from '../../hooks/useDS';
import { useRolesQuery, useUsuariosQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import { formatApiError } from '../../services/iamService';
import {
  DEFAULT_USUARIOS_SEED,
  PERMISSION_CATALOG,
  PERMISSION_MODULE_ORDER,
  SYSTEM_ROLES,
  buildCatalogPermissions,
  countUsersForRole,
  getRolePermissionStats,
  isMasterProtectedPermission,
  normalizeRoleId,
  resolveRoleDefinition,
} from '../../data/rbacMatrix';
import {
  FaUserShield,
  FaSave,
  FaTimes,
  FaLock,
  FaPlus,
  FaTrash,
  FaCopy,
  FaSearch,
  FaChevronDown,
  FaChevronRight,
  FaExclamationTriangle,
  FaCheckDouble,
  FaUndo,
  FaEdit,
  FaUsers,
  FaGlobe,
  FaStore,
  FaShieldAlt,
} from 'react-icons/fa';
import PageHeader from '../../components/ui/PageHeader';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import Input from '../../components/ui/Input';
import Badge from '../../components/ui/Badge';
import EmptyState from '../../components/ui/EmptyState';
import RefreshButton from '../../components/ui/RefreshButton';

const ROLE_TEMPLATES = [
  {
    label: 'Contador / Finanzas',
    nombre: 'Contador / Finanzas',
    descripcion: 'Control contable de CxC, CxP, conciliación bancaria, Estado de Resultados y auditoría de sucursal.',
    scope: 'SUCURSAL',
    cloneFromId: 'CAJERO',
    presetModules: {
      alcance: ['SUCURSAL'],
      perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
      tbf: ['VER', 'DESCARGAR_CPE', 'CONSULTAR_SUNAT'],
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
        'TRANSFERIR_FONDOS',
        'CONCILIAR_MOVIMIENTOS',
        'VER_PL',
        'EXPORTAR_PL',
      ],
      graficos: ['ACCESO', 'RESUMEN_EJECUTIVO', 'FINANZAS_PL', 'TESORERIA_LIQUIDEZ'],
      calendario: ['VER_GLOBAL', 'VER_SUCURSAL', 'REPROGRAMAR_FINANZAS'],
      auditoria: ['VER_SUCURSAL', 'INSPECCIONAR_JSON', 'EXPORTAR_BITACORA'],
    },
  },
  {
    label: 'Vendedor CRM',
    nombre: 'Vendedor CRM',
    descripcion: 'Prospección comercial, embudo de oportunidades, cotizaciones POS y agenda de clientes.',
    scope: 'SUCURSAL',
    cloneFromId: 'CAJERO',
    presetModules: {
      alcance: ['SUCURSAL'],
      perfil: ['VER', 'EDITAR_DATOS', 'EDITAR_ACCESO'],
      ventas_pos: ['ACCESO', 'VENDER_CONTADO', 'COTIZAR_A_CRM'],
      inventario_catalogo: ['VER_PRODUCTOS'],
      promociones: ['VER'],
      graficos: ['ACCESO', 'CLIENTES_CRM'],
      crm_clientes: [
        'VER_CLIENTES',
        'CREAR_EDITAR_CLIENTE',
        'VER_EMBUDO',
        'CREAR_EDITAR_OPORTUNIDAD',
        'ENVIAR_A_POS',
      ],
      calendario: ['VER_GLOBAL', 'VER_SUCURSAL', 'GESTIONAR_SUCURSAL', 'REPROGRAMAR_CRM'],
    },
  },
  {
    label: 'Auditor Interno',
    nombre: 'Auditor Interno',
    descripcion: 'Supervisión en modo lectura de comprobantes, Kardex, tesorería y bitácora de la sede.',
    scope: 'SUCURSAL',
    cloneFromId: 'none',
    presetModules: {
      alcance: ['SUCURSAL'],
      perfil: ['VER'],
      caja: ['VER', 'FILTROS_CAJA_ADMIN'],
      tbf: ['VER', 'DESCARGAR_CPE', 'CONSULTAR_SUNAT'],
      inventario_catalogo: ['VER_PRODUCTOS', 'VER_COSTOS_COMPRA'],
      logistica: ['VER_KARDEX', 'VER_TRASPASOS'],
      tesoreria: ['VER_CXC', 'VER_CXP', 'VER_BALANCE_INICIAL', 'VER_CUENTAS_BANCOS', 'VER_PL', 'EXPORTAR_PL'],
      graficos: ['ACCESO', 'RESUMEN_EJECUTIVO', 'FINANZAS_PL', 'TESORERIA_LIQUIDEZ', 'INVENTARIO_COMERCIAL', 'CLIENTES_CRM'],
      auditoria: ['VER_SUCURSAL', 'INSPECCIONAR_JSON', 'EXPORTAR_BITACORA'],
    },
  },
];

const buildPresetPermissions = (presetModules, scope) => {
  const partial = {};
  for (const modKey of PERMISSION_MODULE_ORDER) {
    const allowed = presetModules[modKey] || [];
    partial[modKey] = Object.fromEntries(
      Object.keys(PERMISSION_CATALOG[modKey].acciones).map((act) => [act, allowed.includes(act)]),
    );
  }
  return buildCatalogPermissions(partial, scope);
};

const loadStoredUsuarios = () => {
  try {
    const raw = localStorage.getItem('ersoft_usuarios');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback below
  }
  return DEFAULT_USUARIOS_SEED;
};

const PasswordModal = ({ title = 'Confirmar Identidad', subtitle, onConfirm, onCancel, ds }) => {
  const [pwd, setPwd] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const { verifyPasswordAsync } = useAuth();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setChecking(true);
    try {
      const ok = await verifyPasswordAsync(pwd);
      if (ok) {
        await onConfirm();
      } else {
        setError('Contraseña incorrecta. Verifica tus credenciales.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <Card variant="raised" padding="lg" className="w-full max-w-sm flex flex-col gap-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="w-11 h-11 rounded-full bg-yellow-500/15 text-yellow-500 flex items-center justify-center">
            <FaShieldAlt size={18} />
          </div>
          <h3 className={`text-lg font-bold ${ds.text}`}>{title}</h3>
          <p className={`text-xs ${ds.muted}`}>
            {subtitle || 'Ingresa tu contraseña para aplicar cambios en la matriz de seguridad RBAC.'}
          </p>
        </div>

        {error && (
          <p className="text-red-400 text-xs font-semibold text-center bg-red-500/10 border border-red-500/20 py-2 px-3 rounded-xl">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            type="password"
            value={pwd}
            onChange={(e) => {
              setPwd(e.target.value);
              setError('');
            }}
            placeholder="Contraseña actual"
            autoFocus
            filled
          />
          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth size="sm" onClick={onCancel} disabled={checking}>
              Cancelar
            </Btn>
            <Btn
              type="submit"
              fullWidth
              size="sm"
              disabled={checking}
              className="!bg-yellow-500 !text-black hover:!bg-yellow-400"
            >
              {checking ? 'Guardando…' : 'Confirmar'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

const RoleFormModal = ({
  mode = 'create',
  initialCloneId = 'none',
  targetRole = null,
  existingRoles = [],
  onClose,
  onSubmitRole,
  ds,
}) => {
  const isEdit = mode === 'edit' && targetRole;

  const [nombre, setNombre] = useState(() => (
    isEdit ? targetRole.nombre : ''
  ));
  const [descripcion, setDescripcion] = useState(() => (
    isEdit ? (targetRole.descripcion || '') : ''
  ));
  const [copyFrom, setCopyFrom] = useState(() => (
    isEdit ? 'keep' : (initialCloneId || 'none')
  ));
  const [scope, setScope] = useState(() => (
    isEdit && targetRole.id === 'MASTER' ? 'GLOBAL' : 'SUCURSAL'
  ));
  const [templatePermissions, setTemplatePermissions] = useState(null);
  const [error, setError] = useState('');

  const handleApplyTemplate = (tpl) => {
    setNombre(tpl.nombre);
    setDescripcion(tpl.descripcion);
    setScope('SUCURSAL');
    setCopyFrom('template');
    setTemplatePermissions(buildPresetPermissions(tpl.presetModules, 'SUCURSAL'));
    setError('');
  };

  const handleCopySourceChange = (val) => {
    setCopyFrom(val);
    setTemplatePermissions(null);
    if (val && val !== 'none') {
      const src = resolveRoleDefinition(val, existingRoles);
      if (src) {
        // Solo MASTER opera en GLOBAL; cualquier rol clonado opera en SUCURSAL.
        setScope('SUCURSAL');
        if (!descripcion.trim()) {
          setDescripcion(`Basado en el perfil ${src.nombre}.`);
        }
      }
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanName = nombre.trim();
    if (!cleanName) {
      setError('El nombre del rol es obligatorio.');
      return;
    }
    if (cleanName.length > 40) {
      setError('El nombre del rol no debe exceder 40 caracteres.');
      return;
    }
    const candidateId = normalizeRoleId(cleanName);
    if (!candidateId) {
      setError('Ingresa un nombre válido con letras o números.');
      return;
    }

    const duplicate = existingRoles.some((r) => {
      if (isEdit && r.id === targetRole.id) return false;
      return normalizeRoleId(r.id) === candidateId || normalizeRoleId(r.nombre) === candidateId;
    });
    if (duplicate) {
      setError(`Ya existe un rol registrado como "${cleanName}".`);
      return;
    }

    if (candidateId === 'MASTER' && !isEdit) {
      setError('El código MASTER está reservado e inamovible.');
      return;
    }

    const finalScope = isEdit && targetRole.id === 'MASTER' ? 'GLOBAL' : 'SUCURSAL';

    if (isEdit) {
      onSubmitRole({
        mode: 'edit',
        roleId: targetRole.id,
        nombre: targetRole.es_sistema ? targetRole.nombre : cleanName,
        descripcion: descripcion.trim(),
        scope: targetRole.id === 'MASTER' ? 'GLOBAL' : finalScope,
      });
      return;
    }

    onSubmitRole({
      mode: 'create',
      nombre: cleanName,
      descripcion: descripcion.trim(),
      scope: finalScope,
      cloneFromId: copyFrom !== 'none' && copyFrom !== 'template' ? copyFrom : null,
      permissions: copyFrom === 'template' && templatePermissions
        ? buildCatalogPermissions(templatePermissions, finalScope)
        : null,
    });
  };

  return (
    <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
      <Card variant="raised" padding="md" className="w-full max-w-xl max-h-[92vh] overflow-y-auto flex flex-col gap-4">
        <div className={`flex justify-between items-center border-b ${ds.divider} pb-3`}>
          <div>
            <h3 className={`text-lg font-bold ${ds.text}`}>
              {isEdit ? `Editar Rol: ${targetRole.nombre}` : 'Nuevo Rol Personalizado'}
            </h3>
            <p className={`text-xs ${ds.muted}`}>
              {isEdit
                ? 'Actualiza el nombre, descripción o alcance operativo de este perfil.'
                : 'Crea un rol desde cero, usa una plantilla sugerida o clona permisos desde un rol existente.'}
            </p>
          </div>
          <button type="button" onClick={onClose} className={`${ds.muted} hover:opacity-80`}>
            <FaTimes size={16} />
          </button>
        </div>

        {!isEdit && (
          <div className="flex flex-col gap-2">
            <span className={`text-[11px] font-bold uppercase tracking-wider ${ds.muted}`}>
              Plantillas rápidas sugeridas
            </span>
            <div className="flex flex-wrap gap-2">
              {ROLE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => handleApplyTemplate(tpl)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${ds.cardFlat} hover:border-yellow-500 ${ds.text}`}
                >
                  + {tpl.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="text-red-400 text-xs font-semibold text-center bg-red-500/10 border border-red-500/20 py-2 px-3 rounded-xl">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="Nombre del Rol *"
            value={nombre}
            disabled={Boolean(isEdit && targetRole.es_sistema)}
            onChange={(e) => {
              setNombre(e.target.value);
              setError('');
            }}
            placeholder="Ej. Contador / Finanzas, Vendedor CRM, Supervisor"
            maxLength={40}
            autoFocus={!isEdit || !targetRole.es_sistema}
          />

          <Input
            as="textarea"
            rows={2}
            label="Descripción funcional"
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            placeholder="Describe qué responsabilidades cubre este rol dentro de ERSOFT..."
            maxLength={160}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                Alcance Operativo
              </label>
              <select
                aria-label="Alcance del rol"
                value={isEdit && targetRole.id === 'MASTER' ? 'GLOBAL' : scope}
                disabled
                onChange={(e) => setScope(e.target.value)}
                className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls} disabled:opacity-60`}
              >
                <option value="SUCURSAL">SUCURSAL (Solo sede asignada)</option>
                {isEdit && targetRole.id === 'MASTER' && (
                  <option value="GLOBAL">GLOBAL (Todas las sucursales)</option>
                )}
              </select>
              <span className={`text-[11px] ${ds.muted}`}>
                Solo el rol MASTER posee alcance GLOBAL; los roles operativos y personalizados operan por SUCURSAL.
              </span>
            </div>

            {!isEdit && (
              <div className="flex flex-col gap-1">
                <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                  Base de Permisos (Clonar)
                </label>
                <select
                  aria-label="Clonar permisos desde"
                  value={copyFrom}
                  onChange={(e) => handleCopySourceChange(e.target.value)}
                  className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls}`}
                >
                  <option value="none">Desde cero (Sin permisos activos)</option>
                  {copyFrom === 'template' && (
                    <option value="template">Plantilla sugerida preconfigurada</option>
                  )}
                  {existingRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      Clonar de: {r.nombre} ({r.es_sistema ? 'Sistema' : 'Personalizado'})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className={`flex gap-3 justify-end border-t ${ds.divider} pt-4 mt-1`}>
            <Btn type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancelar
            </Btn>
            <Btn
              type="submit"
              size="sm"
              leftIcon={isEdit ? <FaSave size={12} /> : <FaPlus size={11} />}
              className="!bg-yellow-500 !text-black hover:!bg-yellow-400"
            >
              {isEdit ? 'Guardar Datos' : 'Crear Rol'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

const RolesPer = () => {
  const ds = useDS();
  const navigate = useNavigate();
  const {
    user,
    roles = [],
    createRole,
    updateRole,
    deleteRole,
    refreshRoles,
  } = useAuth();
  const { can } = usePermission();

  const isMasterUser = user?.rol === 'MASTER' || String(user?.id) === '1';
  const canManageRoles = isMasterUser || can('empresa', 'GESTIONAR_ROLES');
  const canGestionarUsuarios = can('empresa', 'GESTIONAR_USUARIOS');

  const rolesQuery = useRolesQuery();
  const effectiveRoles = useMemo(
    () => (isApiEnabled() && Array.isArray(rolesQuery.data) && rolesQuery.data.length > 0
      ? rolesQuery.data
      : roles),
    [roles, rolesQuery.data],
  );

  const usuariosCountQuery = useUsuariosQuery(
    { limit: 100, offset: 0 },
    { enabled: canGestionarUsuarios },
  );

  const [localUsuariosSnapshot, setLocalUsuariosSnapshot] = useState(() => (
    isApiEnabled() ? [] : loadStoredUsuarios()
  ));
  const usuariosSnapshot = useMemo(
    () => (isApiEnabled()
      ? (usuariosCountQuery.data?.items || [])
      : localUsuariosSnapshot),
    [localUsuariosSnapshot, usuariosCountQuery.data],
  );
  const [selectedRoleId, setSelectedRoleId] = useState('ADMINISTRADOR');

  // Draft de permisos/alcance por rol cuando el usuario edita checkboxes antes de confirmar guardado
  const [draftsByRole, setDraftsByRole] = useState({});

  // Filtros y estado de acordeones de los 14 módulos
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('TODOS');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [collapsedModules, setCollapsedModules] = useState({});

  // Modales
  const [roleModal, setRoleModal] = useState(null); // { mode: 'create' | 'edit', cloneFromId?: string }
  const [pendingSecurityAction, setPendingSecurityAction] = useState(null);
  const [feedbackBanner, setFeedbackBanner] = useState(null);

  const activeSavedRole = useMemo(
    () => resolveRoleDefinition(selectedRoleId, effectiveRoles) || effectiveRoles[0] || SYSTEM_ROLES.MASTER,
    [selectedRoleId, effectiveRoles],
  );

  const currentRoleView = useMemo(() => {
    const draft = draftsByRole[activeSavedRole.id];
    if (!draft) return activeSavedRole;
    return {
      ...activeSavedRole,
      ...draft,
      permissions: buildCatalogPermissions(draft.permissions, draft.scope || activeSavedRole.scope),
    };
  }, [activeSavedRole, draftsByRole]);

  const hasUnsavedChanges = useMemo(() => {
    const draft = draftsByRole[activeSavedRole.id];
    if (!draft) return false;
    return (
      draft.scope !== activeSavedRole.scope
      || JSON.stringify(draft.permissions) !== JSON.stringify(activeSavedRole.permissions)
    );
  }, [draftsByRole, activeSavedRole]);

  // ¿El usuario actual puede editar el rol seleccionado? (MASTER es inamovible en BD y API)
  const isRoleReadOnly = useMemo(() => {
    if (!canManageRoles) return true;
    if (activeSavedRole.id === 'MASTER') return true;
    if (activeSavedRole.id === 'ADMINISTRADOR' && !isMasterUser) {
      return true;
    }
    return false;
  }, [canManageRoles, activeSavedRole.id, isMasterUser]);

  const userCountsByRole = useMemo(() => {
    const counts = {};
    effectiveRoles.forEach((r) => {
      counts[r.id] = countUsersForRole(r, usuariosSnapshot);
    });
    return counts;
  }, [effectiveRoles, usuariosSnapshot]);

  const selectedRoleAssignedUsers = userCountsByRole[activeSavedRole.id] || 0;
  const selectedStats = useMemo(() => getRolePermissionStats(currentRoleView), [currentRoleView]);

  const canResetSystemDefaults = useMemo(() => {
    if (!activeSavedRole.es_sistema || activeSavedRole.id === 'MASTER' || isRoleReadOnly) return false;
    const baseSystem = SYSTEM_ROLES[activeSavedRole.id];
    if (!baseSystem) return false;
    return JSON.stringify(currentRoleView.permissions) !== JSON.stringify(baseSystem.permissions);
  }, [activeSavedRole, currentRoleView.permissions, isRoleReadOnly]);

  const notify = (type, message) => {
    setFeedbackBanner({ type, message });
  };

  const handleRefreshAll = async () => {
    try {
      if (isApiEnabled()) {
        await Promise.all([
          refreshRoles ? refreshRoles() : rolesQuery.refetch({ throwOnError: true }),
          ...(canGestionarUsuarios ? [usuariosCountQuery.refetch()] : []),
        ]);
      } else {
        if (refreshRoles) await refreshRoles();
        setLocalUsuariosSnapshot(loadStoredUsuarios());
      }
      notify(
        'info',
        isApiEnabled()
          ? 'Roles y asignaciones sincronizados desde el servidor.'
          : 'Roles y asignaciones sincronizados desde almacenamiento local.',
      );
    } catch (err) {
      notify('error', formatApiError(err, 'No se pudieron sincronizar los roles.'));
    }
  };

  const updateDraftForCurrentRole = (updater) => {
    if (isRoleReadOnly) return;
    setDraftsByRole((prev) => {
      const current = prev[activeSavedRole.id] || {
        scope: activeSavedRole.scope,
        permissions: structuredClone(activeSavedRole.permissions),
      };
      const nextDraft = updater(structuredClone(current));
      return {
        ...prev,
        [activeSavedRole.id]: nextDraft,
      };
    });
  };

  const handleDiscardChanges = () => {
    setDraftsByRole((prev) => {
      const next = { ...prev };
      delete next[activeSavedRole.id];
      return next;
    });
    setFeedbackBanner(null);
  };

  const handleTogglePermission = (moduleKey, actionKey) => {
    if (isRoleReadOnly) return;
    if (activeSavedRole.id === 'MASTER' && isMasterProtectedPermission(moduleKey, actionKey)) {
      return;
    }

    // En BD (ck_rol_master_gobernanza), solo MASTER tiene alcance GLOBAL; demás roles operan en SUCURSAL
    if (moduleKey === 'alcance' && (actionKey === 'GLOBAL' || actionKey === 'SUCURSAL')) {
      return;
    }

    updateDraftForCurrentRole((draft) => {
      const currentVal = Boolean(draft.permissions?.[moduleKey]?.[actionKey]);
      draft.permissions[moduleKey][actionKey] = !currentVal;
      return draft;
    });
  };

  const handleToggleWholeModule = (moduleKey, visibleActionKeys) => {
    if (isRoleReadOnly) return;

    updateDraftForCurrentRole((draft) => {
      const editableKeys = visibleActionKeys.filter((actKey) => {
        if (moduleKey === 'alcance' && (actKey === 'GLOBAL' || actKey === 'SUCURSAL')) return false;
        if (activeSavedRole.id === 'MASTER' && isMasterProtectedPermission(moduleKey, actKey)) return false;
        return true;
      });

      if (editableKeys.length === 0) return draft;

      const allChecked = editableKeys.every((actKey) => Boolean(draft.permissions?.[moduleKey]?.[actKey]));
      const nextValue = !allChecked;
      editableKeys.forEach((actKey) => {
        draft.permissions[moduleKey][actKey] = nextValue;
      });
      return draft;
    });
  };

  const handleRestoreSystemDefaults = () => {
    const baseSystem = SYSTEM_ROLES[activeSavedRole.id];
    if (!baseSystem || isRoleReadOnly) return;
    updateDraftForCurrentRole(() => ({
      scope: baseSystem.scope,
      permissions: structuredClone(baseSystem.permissions),
    }));
    notify('info', `Se cargaron los permisos predeterminados de ${baseSystem.nombre}. Pulsa Guardar Cambios para confirmar.`);
  };

  const handleSavePermissionsClick = () => {
    if (!hasUnsavedChanges || isRoleReadOnly) return;
    setPendingSecurityAction({
      type: 'save_permissions',
      roleId: activeSavedRole.id,
      scope: currentRoleView.scope,
      permissions: currentRoleView.permissions,
    });
  };

  const handleRoleModalSubmit = (payload) => {
    setPendingSecurityAction({
      type: payload.mode === 'edit' ? 'edit_metadata' : 'create_role',
      payload,
    });
  };

  const handleDeleteRoleClick = () => {
    if (activeSavedRole.es_sistema) {
      notify('error', `El rol de sistema "${activeSavedRole.nombre}" está protegido y no puede eliminarse.`);
      return;
    }
    if (selectedRoleAssignedUsers > 0) {
      notify(
        'error',
        `No puedes eliminar "${activeSavedRole.nombre}" porque tiene ${selectedRoleAssignedUsers} usuario(s) asignado(s). Reasígnalos primero en Usuarios.`,
      );
      return;
    }
    if (window.confirm(`¿Confirmas eliminar permanentemente el rol personalizado "${activeSavedRole.nombre}"?`)) {
      setPendingSecurityAction({
        type: 'delete_role',
        roleId: activeSavedRole.id,
        roleName: activeSavedRole.nombre,
      });
    }
  };

  const executeConfirmedSecurityAction = async () => {
    const action = pendingSecurityAction;
    setPendingSecurityAction(null);
    if (!action) return;

    try {
      if (action.type === 'save_permissions') {
        const saved = await updateRole(action.roleId, {
          scope: action.roleId === 'MASTER' ? 'GLOBAL' : 'SUCURSAL',
          permissions: action.permissions,
        });
        setDraftsByRole((prev) => {
          const next = { ...prev };
          delete next[action.roleId];
          return next;
        });
        notify('success', `Permisos de "${saved.nombre}" actualizados y sincronizados en vivo.`);
      } else if (action.type === 'create_role') {
        const created = await createRole({ ...action.payload, scope: 'SUCURSAL' });
        setSelectedRoleId(created.id);
        setRoleModal(null);
        notify('success', `Rol personalizado "${created.nombre}" creado correctamente.`);
      } else if (action.type === 'edit_metadata') {
        const { roleId, nombre, descripcion } = action.payload;
        const updated = await updateRole(roleId, {
          nombre,
          descripcion,
          scope: roleId === 'MASTER' ? 'GLOBAL' : 'SUCURSAL',
        });
        setDraftsByRole((prev) => {
          if (!prev[roleId]) return prev;
          return {
            ...prev,
            [roleId]: {
              ...prev[roleId],
              scope: updated.scope,
              permissions: buildCatalogPermissions(prev[roleId].permissions, updated.scope),
            },
          };
        });
        setRoleModal(null);
        notify('success', `Configuración del rol "${updated.nombre}" actualizada.`);
      } else if (action.type === 'delete_role') {
        await deleteRole(action.roleId, usuariosSnapshot);
        setDraftsByRole((prev) => {
          const next = { ...prev };
          delete next[action.roleId];
          return next;
        });
        setSelectedRoleId('ADMINISTRADOR');
        notify('success', `El rol "${action.roleName}" fue eliminado del sistema.`);
      }
    } catch (err) {
      notify('error', formatApiError(err, 'Ocurrió un error al procesar el cambio de seguridad.'));
    }
  };

  // Filtrado en tiempo real de los 14 bloques de permisos
  const visibleModules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return PERMISSION_MODULE_ORDER
      .filter((modKey) => moduleFilter === 'TODOS' || moduleFilter === modKey)
      .map((modKey) => {
        const modDef = PERMISSION_CATALOG[modKey];
        const modMatchesQuery = !q
          || modDef.etiqueta.toLowerCase().includes(q)
          || modDef.descripcion.toLowerCase().includes(q)
          || modDef.codigo.toLowerCase().includes(q);

        const filteredActions = Object.values(modDef.acciones).filter((act) => {
          if (onlyCritical && !act.es_sensible) return false;
          if (!q || modMatchesQuery) return true;
          return (
            act.etiqueta.toLowerCase().includes(q)
            || act.descripcion.toLowerCase().includes(q)
            || act.codigo.toLowerCase().includes(q)
          );
        });

        return {
          ...modDef,
          filteredActions,
        };
      })
      .filter((mod) => mod.filteredActions.length > 0);
  }, [searchQuery, moduleFilter, onlyCritical]);

  const toggleCollapseModule = (modKey) => {
    setCollapsedModules((prev) => ({
      ...prev,
      [modKey]: !prev[modKey],
    }));
  };

  const setAllCollapsed = (collapsed) => {
    const next = {};
    PERMISSION_MODULE_ORDER.forEach((k) => {
      next[k] = collapsed;
    });
    setCollapsedModules(next);
  };

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          <div className="flex flex-wrap items-center gap-2.5">
            <RefreshButton onRefresh={handleRefreshAll} />
            {canManageRoles && (
              <Btn
                size="sm"
                variant="secondary"
                leftIcon={<FaPlus size={10} />}
                onClick={() => setRoleModal({ mode: 'create', cloneFromId: 'none' })}
                className="!rounded-xl"
              >
                Nuevo Rol
              </Btn>
            )}
            {hasUnsavedChanges && (
              <>
                <Btn
                  size="sm"
                  variant="ghost"
                  leftIcon={<FaUndo size={11} />}
                  onClick={handleDiscardChanges}
                  className="!rounded-xl"
                >
                  Descartar
                </Btn>
                <Btn
                  size="sm"
                  leftIcon={<FaSave size={12} />}
                  onClick={handleSavePermissionsClick}
                  className="!bg-yellow-500 !text-black hover:!bg-yellow-400 !rounded-xl"
                >
                  Guardar Permisos
                </Btn>
              </>
            )}
          </div>
        }
      />

      <div className="flex-1 flex flex-col gap-6 px-6 md:px-10 py-6 max-w-7xl mx-auto w-full pb-12 overflow-y-auto">
        {/* Title Row */}
        <div className={`flex flex-wrap items-center justify-between gap-3 pb-3 border-b ${ds.divider}`}>
          <div className="flex items-center gap-2.5">
            <FaUserShield className="text-yellow-500 text-lg" />
            <div>
              <h2 className={`font-bold text-base uppercase tracking-wider ${ds.text}`}>
                Gobierno RBAC: Roles y Matriz de Permisos
              </h2>
              <p className={`text-xs ${ds.muted}`}>
                14 dominios funcionales de ERSOFT v1.1.0 sincronizados en vivo con Usuarios y sesiones activas.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge color="amber">{roles.filter((r) => r.es_sistema).length} Sistema</Badge>
            <Badge color="teal">{roles.filter((r) => !r.es_sistema).length} Personalizados</Badge>
          </div>
        </div>

        {/* Feedback Banner */}
        {feedbackBanner && (
          <Card
            variant="flat"
            padding="sm"
            className={`flex items-center justify-between gap-3 text-xs font-medium ${
              feedbackBanner.type === 'error'
                ? 'border-red-500/40 text-red-400 bg-red-500/10'
                : feedbackBanner.type === 'success'
                  ? 'border-green-500/40 text-green-500 bg-green-500/10'
                  : ''
            }`}
          >
            <span>{feedbackBanner.message}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="opacity-70 hover:opacity-100"
            >
              <FaTimes size={12} />
            </button>
          </Card>
        )}

        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* ═══ LISTA LATERAL DE ROLES ═══ */}
          <div className="w-full lg:w-80 shrink-0 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className={`text-xs uppercase tracking-wider font-bold ${ds.muted}`}>
                Perfiles Definidos ({roles.length})
              </h3>
              {canManageRoles && (
                <button
                  type="button"
                  onClick={() => setRoleModal({ mode: 'create', cloneFromId: activeSavedRole.id })}
                  className="text-xs font-semibold text-yellow-500 hover:underline inline-flex items-center gap-1"
                >
                  <FaCopy size={10} /> Clonar actual
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
              {roles.map((roleItem) => {
                const isSelected = activeSavedRole.id === roleItem.id;
                const effectiveView = draftsByRole[roleItem.id]
                  ? {
                      ...roleItem,
                      scope: draftsByRole[roleItem.id].scope,
                      permissions: draftsByRole[roleItem.id].permissions,
                    }
                  : roleItem;
                const stats = getRolePermissionStats(effectiveView);
                const assignedCount = userCountsByRole[roleItem.id] || 0;
                const roleHasDraft = Boolean(draftsByRole[roleItem.id])
                  && (
                    draftsByRole[roleItem.id].scope !== roleItem.scope
                    || JSON.stringify(draftsByRole[roleItem.id].permissions) !== JSON.stringify(roleItem.permissions)
                  );

                return (
                  <button
                    key={roleItem.id}
                    type="button"
                    onClick={() => setSelectedRoleId(roleItem.id)}
                    className={`w-full text-left p-3.5 rounded-2xl border transition-all flex flex-col gap-2 ${
                      isSelected
                        ? 'border-yellow-500 ring-2 ring-yellow-500/25 bg-yellow-500/10'
                        : `${ds.cardBg} hover:border-yellow-500/50`
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`font-bold text-sm truncate ${ds.text}`}>
                            {roleItem.nombre}
                          </span>
                          {roleHasDraft && (
                            <span className="w-2 h-2 rounded-full bg-yellow-500 shrink-0" title="Cambios sin guardar" />
                          )}
                        </div>
                        <p className={`text-[11px] line-clamp-1 ${ds.muted}`}>
                          {roleItem.descripcion || 'Sin descripción'}
                        </p>
                      </div>
                      <Badge color={roleItem.es_sistema ? 'amber' : 'teal'}>
                        {roleItem.es_sistema ? 'Sistema' : 'Personalizado'}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                      <Badge color={effectiveView.scope === 'GLOBAL' ? 'indigo' : 'blue'}>
                        {effectiveView.scope === 'GLOBAL' ? (
                          <>
                            <FaGlobe size={9} /> GLOBAL
                          </>
                        ) : (
                          <>
                            <FaStore size={9} /> SUCURSAL
                          </>
                        )}
                      </Badge>

                      <div className={`flex items-center gap-2.5 text-[11px] font-medium ${ds.muted}`}>
                        <span>
                          <strong className={ds.text}>{stats.active}</strong>/{stats.maxSelectable} perm.
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <FaUsers size={10} /> {assignedCount}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ═══ PANEL PRINCIPAL DE MATRIZ ═══ */}
          <div className="flex-1 w-full min-w-0 flex flex-col gap-4">
            {/* Cabecera del rol seleccionado */}
            <Card padding="md" className="flex flex-col gap-4">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className={`text-xl font-bold ${ds.text}`}>{currentRoleView.nombre}</h3>
                    <Badge color={currentRoleView.es_sistema ? 'amber' : 'teal'} size="md">
                      {currentRoleView.es_sistema ? 'Sistema' : 'Personalizado'}
                    </Badge>
                    <Badge color={currentRoleView.scope === 'GLOBAL' ? 'indigo' : 'blue'} size="md">
                      Alcance {currentRoleView.scope}
                    </Badge>
                    <Badge color="green" size="md">
                      {selectedStats.active} / {selectedStats.maxSelectable} activos
                    </Badge>
                    <Badge color="red" size="md">
                      {selectedStats.criticalActive} críticos
                    </Badge>
                    <Badge color="gray" size="md">
                      {selectedRoleAssignedUsers} usuario(s)
                    </Badge>
                  </div>

                  <p className={`text-xs ${ds.muted}`}>
                    {currentRoleView.descripcion || 'Configura los accesos operativos y críticos de este rol.'}
                  </p>
                </div>

                {/* Acciones de gestión del rol */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canManageRoles && (
                    <Btn
                      size="sm"
                      variant="secondary"
                      leftIcon={<FaCopy size={11} />}
                      onClick={() => setRoleModal({ mode: 'create', cloneFromId: activeSavedRole.id })}
                      className="!rounded-xl"
                    >
                      Clonar
                    </Btn>
                  )}

                  {!isRoleReadOnly && (
                    <Btn
                      size="sm"
                      variant="secondary"
                      leftIcon={<FaEdit size={11} />}
                      onClick={() => setRoleModal({ mode: 'edit' })}
                      className="!rounded-xl"
                    >
                      Editar Rol
                    </Btn>
                  )}

                  {canResetSystemDefaults && (
                    <Btn
                      size="sm"
                      variant="ghost"
                      leftIcon={<FaUndo size={11} />}
                      onClick={handleRestoreSystemDefaults}
                      className="!rounded-xl"
                    >
                      Restaurar Base
                    </Btn>
                  )}

                  {!activeSavedRole.es_sistema && canManageRoles && (
                    <Btn
                      size="sm"
                      variant="danger"
                      disabled={selectedRoleAssignedUsers > 0}
                      leftIcon={<FaTrash size={11} />}
                      onClick={handleDeleteRoleClick}
                      title={
                        selectedRoleAssignedUsers > 0
                          ? `No se puede eliminar: tiene ${selectedRoleAssignedUsers} usuario(s) asignado(s)`
                          : 'Eliminar este rol personalizado'
                      }
                      className="!rounded-xl"
                    >
                      Eliminar
                    </Btn>
                  )}
                </div>
              </div>

              {/* Avisos de gobierno / bloqueo */}
              {activeSavedRole.id === 'MASTER' && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs flex items-center gap-2 text-indigo-300">
                  <FaLock className="shrink-0 text-indigo-400" size={12} />
                  <span>
                    <strong>Protección anti-bloqueo activa:</strong> El rol <strong>Master</strong> conserva de forma inmutable su alcance <strong>GLOBAL</strong> y sus permisos de gobierno empresarial, desbloqueo y auditoría.
                  </span>
                </div>
              )}

              {!activeSavedRole.es_sistema && selectedRoleAssignedUsers > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs flex items-center gap-2 text-amber-500">
                  <FaExclamationTriangle className="shrink-0" size={12} />
                  <span>
                    Este rol personalizado está asignado actualmente a <strong>{selectedRoleAssignedUsers} usuario(s)</strong>. Para eliminarlo, primero reasigna esos usuarios a otro perfil en la pestaña Usuarios.
                  </span>
                </div>
              )}

              {isRoleReadOnly && (
                <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3.5 py-2 text-xs flex items-center gap-2 text-yellow-500">
                  <FaLock className="shrink-0" size={12} />
                  <span>
                    Vista en modo de solo lectura para tu nivel de autorización actual sobre este perfil.
                  </span>
                </div>
              )}

              {/* Barra de búsqueda y filtros de módulos */}
              <div className={`pt-3 border-t ${ds.divider} flex flex-col gap-3`}>
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex-1 max-w-md">
                    <Input
                      size="sm"
                      leftIcon={<FaSearch size={13} />}
                      placeholder="Buscar permiso por acción, descripción o código..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOnlyCritical((v) => !v)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        onlyCritical
                          ? 'bg-red-500/15 border-red-500/40 text-red-400'
                          : `${ds.cardFlat} ${ds.muted}`
                      }`}
                    >
                      <FaExclamationTriangle size={10} /> Solo Críticos
                    </button>

                    <button
                      type="button"
                      onClick={() => setAllCollapsed(false)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold ${ds.cardFlat} ${ds.muted} hover:opacity-80`}
                    >
                      Expandir todo
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllCollapsed(true)}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold ${ds.cardFlat} ${ds.muted} hover:opacity-80`}
                    >
                      Contraer todo
                    </button>
                  </div>
                </div>

                {/* Chips / Pestañas rápidas de módulo */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setModuleFilter('TODOS')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border transition-colors ${
                      moduleFilter === 'TODOS'
                        ? 'bg-yellow-500 border-yellow-500 text-black'
                        : `${ds.cardFlat} ${ds.muted}`
                    }`}
                  >
                    Todos (14)
                  </button>
                  {PERMISSION_MODULE_ORDER.map((modKey) => {
                    const m = PERMISSION_CATALOG[modKey];
                    const isSelectedMod = moduleFilter === modKey;
                    return (
                      <button
                        key={modKey}
                        type="button"
                        onClick={() => setModuleFilter(modKey)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap border transition-colors ${
                          isSelectedMod
                            ? 'bg-yellow-500 border-yellow-500 text-black'
                            : `${ds.cardFlat} ${ds.muted}`
                        }`}
                      >
                        {String(m.orden).padStart(2, '0')}. {m.etiqueta.split(' ')[0]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </Card>

            {/* ═══ SECCIONES COLAPSABLES DE LOS 14 MÓDULOS DE DOMINIO ═══ */}
            {visibleModules.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<FaSearch />}
                  title="Sin permisos coincidentes"
                  message="No hay acciones que coincidan con el filtro o término buscado."
                  action={
                    <Btn
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSearchQuery('');
                        setModuleFilter('TODOS');
                        setOnlyCritical(false);
                      }}
                    >
                      Limpiar filtros
                    </Btn>
                  }
                />
              </Card>
            ) : (
              <div className="flex flex-col gap-3">
                {visibleModules.map((mod) => {
                  const isCollapsed = Boolean(collapsedModules[mod.codigo]) && !searchQuery.trim();
                  const allActionsOfMod = Object.keys(mod.acciones);
                  const activeInMod = allActionsOfMod.filter(
                    (k) => Boolean(currentRoleView.permissions?.[mod.codigo]?.[k]),
                  ).length;
                  const maxInMod = mod.codigo === 'alcance' ? allActionsOfMod.length - 1 : allActionsOfMod.length;

                  const bulkEditableKeys = mod.filteredActions
                    .map((a) => a.codigo)
                    .filter((actKey) => {
                      if (mod.codigo === 'alcance' && (actKey === 'GLOBAL' || actKey === 'SUCURSAL')) return false;
                      if (activeSavedRole.id === 'MASTER' && isMasterProtectedPermission(mod.codigo, actKey)) return false;
                      return true;
                    });
                  const allBulkChecked = bulkEditableKeys.length > 0
                    && bulkEditableKeys.every((k) => Boolean(currentRoleView.permissions?.[mod.codigo]?.[k]));

                  return (
                    <Card key={mod.codigo} padding="none" className="overflow-hidden">
                      {/* Header del módulo */}
                      <div
                        className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${ds.cardFlat} ${
                          !isCollapsed ? `border-b ${ds.divider}` : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleCollapseModule(mod.codigo)}
                          className="flex items-start sm:items-center gap-3 text-left flex-1 min-w-0"
                        >
                          <span className={`mt-0.5 sm:mt-0 ${ds.muted}`}>
                            {isCollapsed ? <FaChevronRight size={12} /> : <FaChevronDown size={12} />}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-yellow-500/15 text-yellow-500 font-mono text-xs font-bold shrink-0">
                            {String(mod.orden).padStart(2, '0')}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className={`font-bold text-sm ${ds.text}`}>{mod.etiqueta}</h4>
                              <span className={`text-[10px] font-mono ${ds.muted}`}>({mod.codigo})</span>
                            </div>
                            <p className={`text-xs line-clamp-1 ${ds.muted}`}>{mod.descripcion}</p>
                          </div>
                        </button>

                        <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                          <Badge color={activeInMod > 0 ? 'green' : 'gray'}>
                            {activeInMod}/{maxInMod} activos
                          </Badge>

                          {!isRoleReadOnly && bulkEditableKeys.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleToggleWholeModule(
                                mod.codigo,
                                mod.filteredActions.map((a) => a.codigo),
                              )}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${ds.cardBg} hover:border-yellow-500 ${ds.text}`}
                            >
                              <FaCheckDouble size={10} className="text-yellow-500" />
                              {allBulkChecked ? 'Desmarcar módulo' : 'Marcar todo el módulo'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Grilla de acciones del módulo */}
                      {!isCollapsed && (
                        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                          {mod.filteredActions.map((act) => {
                            const isChecked = Boolean(currentRoleView.permissions?.[mod.codigo]?.[act.codigo]);
                            const isProtectedMasterGov = activeSavedRole.id === 'MASTER'
                              && (
                                isMasterProtectedPermission(mod.codigo, act.codigo)
                                || (mod.codigo === 'alcance' && act.codigo === 'SUCURSAL')
                              );
                            const isGlobalRestricted = mod.codigo === 'alcance'
                              && (act.codigo === 'GLOBAL' || act.codigo === 'SUCURSAL');
                            const isDisabled = isRoleReadOnly || isProtectedMasterGov || isGlobalRestricted;
                            const isExclusiveScopeOption = mod.codigo === 'alcance'
                              && (act.codigo === 'GLOBAL' || act.codigo === 'SUCURSAL');

                            return (
                              <label
                                key={act.codigo}
                                className={`p-3 rounded-xl border flex items-start gap-3 transition-all select-none ${
                                  isChecked
                                    ? 'border-yellow-500/40 bg-yellow-500/5'
                                    : `${ds.cardFlat}`
                                } ${isDisabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer hover:border-yellow-500/60'}`}
                              >
                                <input
                                  type={isExclusiveScopeOption ? 'radio' : 'checkbox'}
                                  name={isExclusiveScopeOption ? `scope_${activeSavedRole.id}` : undefined}
                                  checked={isChecked}
                                  disabled={isDisabled}
                                  onChange={() => handleTogglePermission(mod.codigo, act.codigo)}
                                  className="mt-0.5 w-4 h-4 rounded border-gray-400 text-yellow-500 focus:ring-yellow-400 shrink-0"
                                />

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className={`text-xs font-bold ${ds.text}`}>
                                      {act.etiqueta}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {act.es_sensible && (
                                        <Badge color="red">Crítico</Badge>
                                      )}
                                      {isProtectedMasterGov && (
                                        <Badge color="indigo">
                                          <FaLock size={8} /> Gobierno
                                        </Badge>
                                      )}
                                    </div>
                                  </div>

                                  <p className={`text-[11px] leading-relaxed ${ds.muted}`}>
                                    {act.descripcion}
                                  </p>

                                  <span className={`block text-[10px] font-mono ${ds.subtle}`}>
                                    {mod.codigo}.{act.codigo}
                                  </span>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal Crear / Clonar / Editar Rol */}
      {roleModal && (
        <RoleFormModal
          mode={roleModal.mode}
          initialCloneId={roleModal.cloneFromId || 'none'}
          targetRole={roleModal.mode === 'edit' ? activeSavedRole : null}
          existingRoles={roles}
          onClose={() => setRoleModal(null)}
          onSubmitRole={handleRoleModalSubmit}
          ds={ds}
        />
      )}

      {/* Modal Confirmación Contraseña */}
      {pendingSecurityAction && (
        <PasswordModal
          title="Confirmar Cambio de Seguridad"
          subtitle="Autoriza con tu contraseña para persistir este cambio en la política RBAC."
          onConfirm={executeConfirmedSecurityAction}
          onCancel={() => setPendingSecurityAction(null)}
          ds={ds}
        />
      )}
    </div>
  );
};

export default RolesPer;
