/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

// ── Default credentials (used only the very first time, i.e. when localStorage is empty)
const DEFAULT_CREDENTIALS = { username: 'melgarejorom@gmail.com', password: 'master123' };
const CREDS_KEY = 'ersoft_credentials';
const USER_SESSION_KEY = 'ersoft_user';

// Keeps the legacy camelCase fields while exposing the live RBAC session contract.
const toSessionUser = (data, rolesList) => {
  if (!data) return null;
  const rawRole = data.rol || data.role || 'MASTER';
  const roleDef = resolveRoleDefinition(rawRole, rolesList);
  const rol = roleDef?.id || normalizeRoleId(rawRole) || 'MASTER';
  const roleLabel = roleDef?.nombre || data.role || rol;
  const isGlobal = roleDef ? roleDef.scope === 'GLOBAL' : rol === 'MASTER';

  const assignedSucursalId = String(
    data.assigned_sucursal_id ?? data.sucursal_id ?? data.sucursalId ?? '1',
  );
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
      return savedUser ? toSessionUser(JSON.parse(savedUser), loadRoles()) : null;
    } catch {
      return null;
    }
  });

  const syncUserWithRoles = useCallback((nextRoles) => {
    setUser((prev) => {
      if (!prev) return prev;
      const synced = toSessionUser(prev, nextRoles);
      persistUser(synced);
      return synced;
    });
  }, []);

  const refreshRoles = useCallback(() => {
    const fresh = loadRoles();
    setRoles(fresh);
    syncUserWithRoles(fresh);
    return fresh;
  }, [syncUserWithRoles]);

  useEffect(() => {
    const onStorage = (event) => {
      if (!event.key || event.key === ROLES_STORAGE_KEY) {
        refreshRoles();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refreshRoles]);

  const saveRolesState = useCallback((nextRolesInput) => {
    const persisted = saveRoles(nextRolesInput);
    setRoles(persisted);
    syncUserWithRoles(persisted);
    return persisted;
  }, [syncUserWithRoles]);

  const createRole = useCallback((payload) => {
    const result = createCustomRole(roles, payload);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [roles, syncUserWithRoles]);

  const cloneRoleFrom = useCallback((sourceRoleId, payload) => {
    const result = cloneRole(roles, sourceRoleId, payload);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [roles, syncUserWithRoles]);

  const updateRole = useCallback((roleId, patch) => {
    const result = updateRoleDefinition(roles, roleId, patch);
    setRoles(result.roles);
    syncUserWithRoles(result.roles);
    return result.role;
  }, [roles, syncUserWithRoles]);

  const deleteRole = useCallback((roleId, usuariosList) => {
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

  // ── Login: always reads credentials and live roles from localStorage ──
  const login = (username, password) => {
    const currentRoles = loadRoles();
    setRoles(currentRoles);

    const creds = loadCredentials();
    if (username === creds.username && password === creds.password) {
      let profileName = 'Alexander Lee Melgarejo';
      try {
        const savedProfile = localStorage.getItem('ersoft_profile');
        if (savedProfile) {
          const parsed = JSON.parse(savedProfile);
          if (parsed.name) {
            profileName = parsed.name.trim();
          }
        }
      } catch {
        profileName = 'Alexander Lee Melgarejo';
      }

      const userData = {
        id: 1,
        name: profileName,
        rol: 'MASTER',
        username: creds.username,
      };
      const sessionUser = persistUser(toSessionUser(userData, currentRoles));
      setUser(sessionUser);
      return { success: true };
    }

    // Fallback: check other users in localStorage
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

  // ── Verify password (master password for Master user, own password for others) ──
  const verifyPassword = (password) => {
    if (!user || !password) return false;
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

  // ── Verify master password (deprecated but kept for fallback compatibility) ──
  const verifyMasterPassword = (password) => verifyPassword(password);

  // ── Update credentials and refresh session ──
  const updateCredentials = (newUsername, newPassword) => {
    if (!user) return;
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

  // ── Sync user name from Profile updates ──
  const syncProfileName = (name) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = toSessionUser({ ...prev, name }, roles);
      persistUser(updated);
      return updated;
    });
  };

  // ── Sync current logged-in user if edited in Usuarios.jsx ──
  const syncCurrentUserRecord = useCallback((updatedRecord) => {
    if (!updatedRecord) return;
    setUser((prev) => {
      if (!prev || String(prev.id) !== String(updatedRecord.id)) return prev;
      const updated = toSessionUser(
        {
          ...prev,
          name: updatedRecord.name ?? prev.name,
          username: updatedRecord.email ?? prev.username,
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

  // ── Expose current credentials (for display in Perfil) ──
  const getCredentials = () => {
    if (!user) return { username: '', password: '' };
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

  const logout = () => {
    sessionStorage.removeItem(USER_SESSION_KEY);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        roles,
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
