/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ROLES_STORAGE_KEY,
  cloneRole,
  createCustomRole,
  deleteCustomRole,
  loadRoles,
  normalizeRoleId,
  resolveRoleDefinition,
  saveRoles,
  updateRoleDefinition,
} from '../data/rbacMatrix';
import { getAuthToken, isApiEnabled } from '../services/apiClient';
import { IAM_STALE_TIMES, iamKeys, queryClient } from '../lib/queryClient';
import iamService, {
  adaptUserFromApi,
  clearIamTokens,
  formatApiError,
  getRefreshToken,
} from '../services/iamService';

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

// ── Default credentials (used only when localStorage is empty in offline mode)
const DEFAULT_CREDENTIALS = { username: 'melgarejorom@gmail.com', password: 'master123' };
const CREDS_KEY = 'ersoft_credentials';
const USER_SESSION_KEY = 'ersoft_user';
const SESSION_VERIFIER_KEY = 'ersoft_session_verifier';

let bootHydrationInFlight = null;

const isAbortError = (err) =>
  Boolean(err?.code === 'ABORT_ERROR' || err?.name === 'AbortError');

/**
 * Digest determinista en memoria de sesión (sin guardar contraseñas en claro)
 * para mantener compatibilidad con los módulos que invocan `verifyPassword(pwd)` de forma síncrona.
 */
const computeSessionVerifier = (identity, password) => {
  const input = `${String(identity || '').trim().toLowerCase()}::ersoft_v1::${String(password || '')}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `v1_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
};

// Keeps the legacy camelCase fields while exposing the live RBAC session contract.
const toSessionUser = (data, rolesList) => {
  if (!data) return null;
  const rawRole = data.rol || data.role || 'MASTER';
  const roleDef = resolveRoleDefinition(rawRole, rolesList);
  const rol = roleDef?.id || normalizeRoleId(rawRole) || 'MASTER';
  const roleLabel = roleDef?.nombre || data.role || rol;
  const isGlobal = roleDef
    ? roleDef.scope === 'GLOBAL'
    : Boolean(data.es_master || rol === 'MASTER');

  const rawAssigned =
    data.assigned_sucursal_id ?? data.sucursal_id ?? data.sucursalId ?? (isApiEnabled() ? '' : '1');
  const assignedSucursalId = rawAssigned !== null && rawAssigned !== undefined
    ? String(rawAssigned)
    : '';
  const assignedSucursalNombre =
    data.assigned_sucursal_nombre
    ?? (data.sucursal_nombre && data.sucursal_nombre !== 'Todas las sucursales' ? data.sucursal_nombre : null)
    ?? (data.sucursalName && data.sucursalName !== 'Todas las sucursales' ? data.sucursalName : null)
    ?? (data.sucursal && data.sucursal !== 'Todas las sucursales' ? data.sucursal : null)
    ?? 'Sede Principal';

  const sucursalId = isGlobal ? null : assignedSucursalId;
  const sucursalNombre = isGlobal ? 'Todas las sucursales' : assignedSucursalNombre;

  return {
    ...data,
    sexo: data.sexo || 'Masculino',
    rol,
    role: roleLabel,
    scope: isGlobal ? 'GLOBAL' : 'SUCURSAL',
    assigned_sucursal_id: assignedSucursalId,
    assigned_sucursal_nombre: assignedSucursalNombre,
    sucursal_id: sucursalId,
    sucursal_nombre: sucursalNombre,
    // Compatibility for existing views while they migrate to the snake_case contract.
    sucursalId,
    sucursalName: sucursalNombre,
  };
};

const persistUser = (userData) => {
  if (userData) {
    sessionStorage.setItem(USER_SESSION_KEY, JSON.stringify(userData));
  }
  return userData;
};

/** Read credentials from localStorage, falling back to defaults */
const loadCredentials = () => {
  try {
    const stored = localStorage.getItem(CREDS_KEY);
    if (stored) return JSON.parse(stored);
  } catch {
    // fallback below
  }
  return { ...DEFAULT_CREDENTIALS };
};

export const AuthProvider = ({ children }) => {
  const [roles, setRoles] = useState(() => {
    const initial = loadRoles();
    if (!localStorage.getItem(ROLES_STORAGE_KEY)) {
      saveRoles(initial);
    }
    return initial;
  });

  const [user, setUser] = useState(() => {
    try {
      const savedUser = sessionStorage.getItem(USER_SESSION_KEY);
      if (!savedUser) return null;
      if (isApiEnabled() && !getAuthToken() && !getRefreshToken()) return null;
      return toSessionUser(JSON.parse(savedUser), loadRoles());
    } catch {
      return null;
    }
  });

  const [isHydrating, setIsHydrating] = useState(() =>
    Boolean(isApiEnabled() && (getAuthToken() || getRefreshToken())),
  );
  const authReady = !isHydrating;
  const silentRefreshInFlightRef = useRef(null);

  const syncUserWithRoles = useCallback((nextRoles) => {
    setUser((prev) => {
      if (!prev) return prev;
      const synced = toSessionUser(prev, nextRoles);
      persistUser(synced);
      return synced;
    });
  }, []);

  const clearLocalSession = useCallback(() => {
    sessionStorage.removeItem(USER_SESSION_KEY);
    sessionStorage.removeItem(SESSION_VERIFIER_KEY);
    clearIamTokens();
    queryClient.clear();
    setUser(null);
  }, []);

  // Escucha global de 401 Unauthorized emitido por llamadas en tiempo de ejecución:
  // intenta primero un refresh silencioso si existe refresh_token antes de cerrar sesión.
  useEffect(() => {
    const handleUnauthorized = () => {
      if (!isApiEnabled()) {
        clearLocalSession();
        return;
      }
      const refreshTok = getRefreshToken();
      if (!refreshTok) {
        clearLocalSession();
        return;
      }
      if (silentRefreshInFlightRef.current) return;

      silentRefreshInFlightRef.current = iamService
        .refreshSession(refreshTok)
        .then((refreshed) => {
          if (refreshed?.user) {
            const currentRoles = loadRoles();
            const adapted = adaptUserFromApi(refreshed.user);
            setUser(persistUser(toSessionUser(adapted, currentRoles)));
          }
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            clearLocalSession();
          }
        })
        .finally(() => {
          silentRefreshInFlightRef.current = null;
        });
    };

    window.addEventListener('ersoft:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('ersoft:unauthorized', handleUnauthorized);
  }, [clearLocalSession]);

  // Rehidratación resiliente al recargar (F5 / doble F5) y sin duplicación en React.StrictMode:
  // - Comparte la promesa en vuelo entre ciclos de StrictMode y puebla TanStack Query.
  // - Intenta refresh silencioso (/api/v1/auth/refresh) si /api/v1/auth/me devuelve 401.
  // - Mantiene isHydrating=true hasta resolver usuario + roles evitando redirecciones prematuras.
  useEffect(() => {
    if (!isApiEnabled()) {
      return undefined;
    }

    const initialAccessToken = getAuthToken();
    const initialRefreshToken = getRefreshToken();
    if (!initialAccessToken && !initialRefreshToken) {
      return undefined;
    }

    let active = true;

    if (!bootHydrationInFlight) {
      bootHydrationInFlight = (async () => {
        let meProfile = null;

        if (initialAccessToken) {
          try {
            meProfile = await queryClient.fetchQuery({
              queryKey: iamKeys.me(),
              queryFn: () => iamService.getMe({ suppressUnauthorizedEvent: true }),
              staleTime: IAM_STALE_TIMES.ORGANIZACION,
            });
          } catch (meErr) {
            if (isAbortError(meErr)) return null;
            const refreshCandidate = getRefreshToken();
            if (meErr?.status === 401 && refreshCandidate) {
              const refreshed = await iamService.refreshSession(refreshCandidate, {
                suppressUnauthorizedEvent: true,
              });
              meProfile = refreshed?.user || null;
              if (meProfile) {
                queryClient.setQueryData(iamKeys.me(), meProfile);
              }
            } else {
              throw meErr;
            }
          }
        } else if (initialRefreshToken) {
          const refreshed = await iamService.refreshSession(initialRefreshToken, {
            suppressUnauthorizedEvent: true,
          });
          meProfile = refreshed?.user || null;
          if (meProfile) {
            queryClient.setQueryData(iamKeys.me(), meProfile);
          }
        }

        if (!meProfile) return null;

        const [rolesItems, branchesItems] = await Promise.all([
          queryClient
            .fetchQuery({
              queryKey: iamKeys.roles(),
              queryFn: async () => {
                const res = await iamService.listRoles(
                  { limit: 100, offset: 0 },
                  { suppressUnauthorizedEvent: true },
                );
                return Array.isArray(res?.items) ? res.items : [];
              },
              staleTime: IAM_STALE_TIMES.ORGANIZACION,
            })
            .catch(() => null),
          queryClient
            .fetchQuery({
              queryKey: iamKeys.sucursales(),
              queryFn: async () => {
                const res = await iamService.listSucursales(
                  { limit: 100, offset: 0 },
                  { suppressUnauthorizedEvent: true },
                );
                return Array.isArray(res?.items) ? res.items : [];
              },
              staleTime: IAM_STALE_TIMES.ORGANIZACION,
            })
            .catch(() => null),
        ]);

        return { meProfile, rolesItems, branchesItems };
      })().finally(() => {
        bootHydrationInFlight = null;
      });
    }

    bootHydrationInFlight
      .then((result) => {
        if (!active || !result?.meProfile) return;
        const { meProfile, rolesItems, branchesItems } = result;

        if (branchesItems?.length) {
          localStorage.setItem('ersoft_sucursales', JSON.stringify(branchesItems));
        }

        let effectiveRoles = loadRoles();
        if (rolesItems?.length) {
          effectiveRoles = rolesItems;
          localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(effectiveRoles));
          setRoles(effectiveRoles);
        }

        const sucursalesMap = new Map(
          (branchesItems || []).map((b) => [String(b.id), b]),
        );
        const adaptedUser = adaptUserFromApi(meProfile, { sucursalesMap });
        const sessionUser = persistUser(toSessionUser(adaptedUser, effectiveRoles));
        setUser(sessionUser);
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return;
        if (err?.status === 401 || err?.status === 403) {
          clearLocalSession();
          return;
        }
        if (!sessionStorage.getItem(USER_SESSION_KEY)) {
          clearLocalSession();
        }
      })
      .finally(() => {
        if (active) {
          setIsHydrating(false);
        }
      });

    return () => {
      active = false;
    };
  }, [clearLocalSession]);

  const refreshRoles = useCallback(() => {
    if (isApiEnabled() && getAuthToken()) {
      return queryClient
        .fetchQuery({
          queryKey: iamKeys.roles(),
          queryFn: async () => {
            const res = await iamService.listRoles({ limit: 100, offset: 0 });
            return Array.isArray(res?.items) ? res.items : [];
          },
          staleTime: 0,
        })
        .then((items) => {
          if (items?.length) {
            localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(items));
            setRoles(items);
            syncUserWithRoles(items);
            return items;
          }
          return roles;
        })
        .catch(() => roles);
    }
    const fresh = loadRoles();
    setRoles(fresh);
    syncUserWithRoles(fresh);
    return fresh;
  }, [roles, syncUserWithRoles]);

  useEffect(() => {
    const onStorage = (event) => {
      if (!isApiEnabled() && (!event.key || event.key === ROLES_STORAGE_KEY)) {
        const fresh = loadRoles();
        setRoles(fresh);
        syncUserWithRoles(fresh);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [syncUserWithRoles]);

  const saveRolesState = useCallback((nextRolesInput) => {
    const persisted = saveRoles(nextRolesInput);
    setRoles(persisted);
    syncUserWithRoles(persisted);
    return persisted;
  }, [syncUserWithRoles]);

  const createRole = useCallback((payload) => {
    if (isApiEnabled()) {
      return (async () => {
        const sourceRole = payload.cloneFromId
          ? resolveRoleDefinition(payload.cloneFromId, roles)
          : null;
        const created = await iamService.createRole({
          nombre: payload.nombre,
          descripcion: payload.descripcion,
          cloneFromBackendId: sourceRole?.backendId || null,
          permissions: payload.permissions || sourceRole?.permissions || null,
        });
        const nextRoles = [...roles, created];
        localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(nextRoles));
        queryClient.setQueryData(iamKeys.roles(), nextRoles);
        queryClient.invalidateQueries({ queryKey: iamKeys.roles() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        setRoles(nextRoles);
        syncUserWithRoles(nextRoles);
        return created;
      })();
    }

    const result = createCustomRole(roles, payload);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [roles, syncUserWithRoles]);

  const cloneRoleFrom = useCallback((sourceRoleId, payload) => {
    if (isApiEnabled()) {
      return createRole({ ...payload, cloneFromId: sourceRoleId });
    }
    const result = cloneRole(roles, sourceRoleId, payload);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [createRole, roles, syncUserWithRoles]);

  const updateRole = useCallback((roleId, patch) => {
    if (isApiEnabled()) {
      return (async () => {
        const target = resolveRoleDefinition(roleId, roles);
        if (!target || !target.backendId) {
          throw new Error('No se encontró el identificador del rol en el servidor.');
        }
        const mergedPermissions = patch.permissions || target.permissions;
        const updated = await iamService.updateRole(target.backendId, {
          nombre: patch.nombre !== undefined ? patch.nombre : target.nombre,
          descripcion: patch.descripcion !== undefined ? patch.descripcion : target.descripcion,
          permissions: mergedPermissions,
          activo: patch.activo !== undefined ? patch.activo : target.activo !== false,
        });
        const nextRoles = roles.map((r) => (r.id === target.id ? updated : r));
        localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(nextRoles));
        queryClient.setQueryData(iamKeys.roles(), nextRoles);
        queryClient.invalidateQueries({ queryKey: iamKeys.roles() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        setRoles(nextRoles);
        syncUserWithRoles(nextRoles);
        return updated;
      })();
    }

    const result = updateRoleDefinition(roles, roleId, patch);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [roles, syncUserWithRoles]);

  const deleteRole = useCallback((roleId, usuariosList) => {
    if (isApiEnabled()) {
      return (async () => {
        const target = resolveRoleDefinition(roleId, roles);
        if (!target || !target.backendId) {
          throw new Error('No se encontró el rol a eliminar.');
        }
        await iamService.deleteRole(target.backendId);
        const nextRoles = roles.filter((r) => r.id !== target.id);
        localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(nextRoles));
        queryClient.setQueryData(iamKeys.roles(), nextRoles);
        queryClient.invalidateQueries({ queryKey: iamKeys.roles() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        setRoles(nextRoles);
        syncUserWithRoles(nextRoles);
        return target.id;
      })();
    }

    let effectiveUsers = usuariosList;
    if (!Array.isArray(effectiveUsers)) {
      try {
        const rawUsers = localStorage.getItem('ersoft_usuarios');
        effectiveUsers = rawUsers ? JSON.parse(rawUsers) : [];
      } catch {
        effectiveUsers = [];
      }
    }
    const result = deleteCustomRole(roles, roleId, effectiveUsers);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.deletedId;
  }, [roles, syncUserWithRoles]);

  // ── Login: API real cuando VITE_API_URL está activa; fallback localStorage en modo offline ──
  const loginLocal = (username, password) => {
    const currentRoles = loadRoles();
    setRoles(currentRoles);

    const creds = loadCredentials();
    if (username === creds.username && password === creds.password) {
      let profileName = 'Alexander Lee Melgarejo';
      let profileSexo = 'Masculino';
      try {
        const savedProfile = localStorage.getItem('ersoft_profile');
        if (savedProfile) {
          const parsed = JSON.parse(savedProfile);
          if (parsed.name) {
            profileName = parsed.name.trim();
          }
          if (parsed.sexo) {
            profileSexo = parsed.sexo;
          }
        }
      } catch {
        profileName = 'Alexander Lee Melgarejo';
      }

      const userData = {
        id: 1,
        name: profileName,
        sexo: profileSexo,
        rol: 'MASTER',
        username: creds.username,
      };
      const sessionUser = persistUser(toSessionUser(userData, currentRoles));
      setUser(sessionUser);
      return { success: true };
    }

    try {
      const savedUsersStr = localStorage.getItem('ersoft_usuarios');
      if (savedUsersStr) {
        const usersList = JSON.parse(savedUsersStr);
        const found = usersList.find(
          (u) => u.email
            && u.email.trim().toLowerCase() === username.trim().toLowerCase()
            && u.password === password
            && u.status === 'Activo',
        );
        if (found) {
          const userData = {
            id: found.id,
            name: found.name,
            sexo: found.sexo || 'Masculino',
            rol: found.rol || found.role,
            role: found.role,
            username: found.email,
            assigned_sucursal_id: found.sucursal_id ?? found.sucursalId,
            assigned_sucursal_nombre: found.sucursal_nombre ?? found.sucursal,
            sucursal_id: found.sucursal_id ?? found.sucursalId,
            sucursal_nombre: found.sucursal_nombre ?? found.sucursal,
          };
          const sessionUser = persistUser(toSessionUser(userData, currentRoles));
          setUser(sessionUser);
          return { success: true };
        }
      }
    } catch (e) {
      console.error('Error authenticating against user database:', e);
    }

    return { success: false, error: 'Usuario o contraseña incorrectos' };
  };

  const login = (username, password) => {
    if (!isApiEnabled()) {
      return loginLocal(username, password);
    }

    return (async () => {
      try {
        queryClient.clear();
        const loginRes = await iamService.login(username, password);
        queryClient.setQueryData(iamKeys.me(), loginRes.user);
        const [rolesItems, branchesItems] = await Promise.all([
          queryClient
            .fetchQuery({
              queryKey: iamKeys.roles(),
              queryFn: async () => {
                const res = await iamService.listRoles({ limit: 100, offset: 0 });
                return Array.isArray(res?.items) ? res.items : [];
              },
              staleTime: IAM_STALE_TIMES.ORGANIZACION,
            })
            .catch(() => null),
          queryClient
            .fetchQuery({
              queryKey: iamKeys.sucursales(),
              queryFn: async () => {
                const res = await iamService.listSucursales({ limit: 100, offset: 0 });
                return Array.isArray(res?.items) ? res.items : [];
              },
              staleTime: IAM_STALE_TIMES.ORGANIZACION,
            })
            .catch(() => null),
        ]);

        if (branchesItems?.length) {
          localStorage.setItem('ersoft_sucursales', JSON.stringify(branchesItems));
        }

        let effectiveRoles = loadRoles();
        if (rolesItems?.length) {
          effectiveRoles = rolesItems;
          localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(effectiveRoles));
          setRoles(effectiveRoles);
        }

        const sucursalesMap = new Map(
          (branchesItems || []).map((b) => [String(b.id), b]),
        );
        const adaptedUser = adaptUserFromApi(loginRes.user, { sucursalesMap });
        const sessionUser = persistUser(toSessionUser(adaptedUser, effectiveRoles));

        const identity = adaptedUser.email || username;
        sessionStorage.setItem(
          SESSION_VERIFIER_KEY,
          computeSessionVerifier(identity, password),
        );

        setUser(sessionUser);
        setIsHydrating(false);
        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: formatApiError(err, 'Usuario o contraseña incorrectos'),
        };
      }
    })();
  };

  // ── Verify password (síncrono para módulos aún en localStorage) ──
  const verifyPassword = (password) => {
    if (!user || !password) return false;
    if (isApiEnabled()) {
      const storedVerifier = sessionStorage.getItem(SESSION_VERIFIER_KEY);
      if (storedVerifier) {
        const identity = user.email || user.username;
        return computeSessionVerifier(identity, password) === storedVerifier;
      }
      return false;
    }
    if (user.rol === 'MASTER' || String(user.id) === '1') {
      const creds = loadCredentials();
      return creds.password === password;
    }
    try {
      const savedUsersStr = localStorage.getItem('ersoft_usuarios');
      if (savedUsersStr) {
        const usersList = JSON.parse(savedUsersStr);
        const found = usersList.find((u) => String(u.id) === String(user.id));
        if (found) {
          return found.password === password;
        }
      }
    } catch (e) {
      console.error('Error verifying user password:', e);
    }
    return false;
  };

  // ── Verify password asíncrono (soporta re-verificación contra FastAPI tras recargar página) ──
  const verifyPasswordAsync = async (password) => {
    if (!user || !password) return false;
    if (!isApiEnabled()) {
      return verifyPassword(password);
    }
    const storedVerifier = sessionStorage.getItem(SESSION_VERIFIER_KEY);
    const identity = user.email || user.username;
    if (storedVerifier) {
      return computeSessionVerifier(identity, password) === storedVerifier;
    }
    try {
      await iamService.login(identity, password);
      sessionStorage.setItem(
        SESSION_VERIFIER_KEY,
        computeSessionVerifier(identity, password),
      );
      return true;
    } catch {
      return false;
    }
  };

  const verifyMasterPassword = (password) => verifyPassword(password);

  // ── Update credentials and refresh session ──
  const updateCredentials = (newUsername, newPassword) => {
    if (!user) return;
    if (isApiEnabled()) {
      const identity = newUsername || user.email || user.username;
      if (newPassword) {
        sessionStorage.setItem(
          SESSION_VERIFIER_KEY,
          computeSessionVerifier(identity, newPassword),
        );
      }
      return;
    }
    if (user.rol === 'MASTER' || String(user.id) === '1') {
      const creds = { username: newUsername, password: newPassword };
      localStorage.setItem(CREDS_KEY, JSON.stringify(creds));
      setUser((prev) => {
        if (!prev) return prev;
        const updated = toSessionUser({ ...prev, username: newUsername }, roles);
        persistUser(updated);
        return updated;
      });
    } else {
      try {
        const savedUsersStr = localStorage.getItem('ersoft_usuarios');
        if (savedUsersStr) {
          const usersList = JSON.parse(savedUsersStr);
          const updatedList = usersList.map((u) => {
            if (String(u.id) === String(user.id)) {
              return { ...u, email: newUsername, password: newPassword };
            }
            return u;
          });
          localStorage.setItem('ersoft_usuarios', JSON.stringify(updatedList));
        }
        setUser((prev) => {
          if (!prev) return prev;
          const updated = toSessionUser({ ...prev, username: newUsername }, roles);
          persistUser(updated);
          return updated;
        });
      } catch (e) {
        console.error('Error updating standard user credentials:', e);
      }
    }
  };

  const syncProfileName = (name, sexo) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = toSessionUser(
        {
          ...prev,
          name: name ?? prev.name,
          ...(sexo ? { sexo } : {}),
        },
        roles,
      );
      persistUser(updated);
      return updated;
    });
  };

  const syncCurrentUserRecord = useCallback((updatedRecord) => {
    if (!updatedRecord) return;
    setUser((prev) => {
      if (!prev || String(prev.id) !== String(updatedRecord.id)) return prev;
      const updated = toSessionUser(
        {
          ...prev,
          name: updatedRecord.name ?? prev.name,
          sexo: updatedRecord.sexo ?? prev.sexo,
          username: updatedRecord.email ?? prev.username,
          email: updatedRecord.email ?? prev.email,
          rol: updatedRecord.rol || updatedRecord.role || prev.rol,
          role: updatedRecord.role || prev.role,
          assigned_sucursal_id: updatedRecord.sucursalId ?? updatedRecord.sucursal_id ?? prev.assigned_sucursal_id,
          assigned_sucursal_nombre: updatedRecord.sucursal ?? updatedRecord.sucursal_nombre ?? prev.assigned_sucursal_nombre,
        },
        roles,
      );
      persistUser(updated);
      return updated;
    });
  }, [roles]);

  const getCredentials = () => {
    if (!user) return { username: '', password: '' };
    if (isApiEnabled()) {
      return { username: user.email || user.username || '', password: '••••••••' };
    }
    if (user.rol === 'MASTER' || String(user.id) === '1') {
      return loadCredentials();
    }
    try {
      const savedUsersStr = localStorage.getItem('ersoft_usuarios');
      if (savedUsersStr) {
        const usersList = JSON.parse(savedUsersStr);
        const found = usersList.find((u) => String(u.id) === String(user.id));
        if (found) {
          return { username: found.email, password: found.password };
        }
      }
    } catch (e) {
      console.error('Error getting user credentials:', e);
    }
    return { username: user.username, password: '' };
  };

  const logout = useCallback(() => {
    if (isApiEnabled()) {
      iamService.logout().catch(() => {});
    }
    clearLocalSession();
    setIsHydrating(false);
  }, [clearLocalSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        roles,
        isHydrating,
        authReady,
        authLoading: isHydrating,
        refreshRoles,
        saveRolesState,
        createRole,
        cloneRoleFrom,
        updateRole,
        deleteRole,
        syncCurrentUserRecord,
        login,
        logout,
        verifyPassword,
        verifyPasswordAsync,
        verifyMasterPassword,
        updateCredentials,
        syncProfileName,
        getCredentials,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
