import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  buildCatalogPermissions,
  evaluatePermission,
  normalizeRoleId,
  resolveRoleDefinition,
} from '../data/rbacMatrix';

/**
 * Evalúa permisos RBAC y alcance operativo leyendo en vivo la definición del rol (sistema o personalizado),
 * con respaldo directo a `user.permisos_json` durante la sincronización inicial de roles personalizados.
 */
export const usePermission = () => {
  const auth = useAuth() || {};
  const { user, roles } = auth;

  const roleDef = useMemo(() => {
    const resolved = resolveRoleDefinition(user?.rol || user?.role, roles);
    if (resolved) return resolved;

    if (user && user.permisos_json && typeof user.permisos_json === 'object') {
      const code = normalizeRoleId(user.rol || user.role || 'CAJERO');
      const scope = code === 'MASTER' || user.es_master ? 'GLOBAL' : 'SUCURSAL';
      return {
        id: code,
        nombre: user.role || code,
        descripcion: '',
        es_sistema: code === 'MASTER',
        scope,
        permissions: buildCatalogPermissions(user.permisos_json, scope),
      };
    }
    return null;
  }, [user, roles]);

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
