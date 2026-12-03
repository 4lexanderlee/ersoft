import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { evaluatePermission, resolveRoleDefinition } from '../data/rbacMatrix';

/**
 * Evalúa permisos RBAC y alcance operativo leyendo en vivo la definición del rol (sistema o personalizado).
 */
export const usePermission = () => {
  const auth = useAuth() || {};
  const { user, roles } = auth;

  const roleDef = useMemo(
    () => resolveRoleDefinition(user?.rol || user?.role, roles),
    [user?.rol, user?.role, roles],
  );

  const can = useCallback(
    (modulo, accion = 'VER') => evaluatePermission(roleDef, modulo, accion),
    [roleDef],
  );

  const isGlobalScope = roleDef?.scope === 'GLOBAL';
  const effectiveSucursalId = isGlobalScope
    ? null
    : (user?.sucursal_id ?? user?.sucursalId ?? user?.assigned_sucursal_id ?? null);

  return useMemo(
    () => ({
      can,
      isGlobalScope,
      effectiveSucursalId,
      role: roleDef,
      scope: roleDef?.scope || 'SUCURSAL',
      isSystemRole: Boolean(roleDef?.es_sistema),
    }),
    [can, isGlobalScope, effectiveSucursalId, roleDef],
  );
};

export default usePermission;
