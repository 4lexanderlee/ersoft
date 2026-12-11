import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDS } from '../../hooks/useDS';
import {
  iamKeys,
  useQueryClient,
  useSucursalesQuery,
  useTiposDocumentoQuery,
  useUsuariosQuery,
} from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { DEFAULT_USUARIOS_SEED, normalizeRoleId, resolveRoleDefinition } from '../../data/rbacMatrix';
import { isApiEnabled } from '../../services/apiClient';
import iamService, { formatApiError } from '../../services/iamService';
import {
  FaUsers,
  FaPlus,
  FaPencilAlt,
  FaTrash,
  FaUserCheck,
  FaUserTimes,
  FaTimes,
  FaSave,
  FaSearch,
  FaFilter,
  FaCalendarAlt,
  FaIdCard,
  FaGlobe,
  FaStore,
  FaLock,
} from 'react-icons/fa';
import PageHeader from '../../components/ui/PageHeader';
import RefreshButton from '../../components/ui/RefreshButton';
import Card from '../../components/ui/Card';
import Btn from '../../components/ui/Btn';
import Input from '../../components/ui/Input';
import Badge from '../../components/ui/Badge';
import EmptyState from '../../components/ui/EmptyState';
import PaginationBar from '../../components/ui/PaginationBar';

const DEFAULT_USUARIOS = DEFAULT_USUARIOS_SEED;
const PAGE_SIZE = 25;

const normalizeStoredUser = (u, index, rolesList) => {
  const isMasterAccount = String(u.id) === '1' || Boolean(u.es_master);
  const rawRole = isMasterAccount ? 'MASTER' : (u.rol || u.role || 'CAJERO');
  const resolvedRole = resolveRoleDefinition(rawRole, rolesList);
  const canonicalRol = resolvedRole?.id || normalizeRoleId(rawRole) || 'CAJERO';
  const displayRole = resolvedRole?.nombre || u.role || canonicalRol;

  return {
    ...u,
    id: String(u.id),
    rol: canonicalRol,
    role: displayRole,
    password: u.password || (isMasterAccount ? 'master123' : '123456'),
    email: isMasterAccount && String(u.id) === '1'
      ? 'melgarejorom@gmail.com'
      : (u.email || (u.username ? `${u.username}@ersoft.com` : `usuario${index}@ersoft.com`)),
    sucursalId: String(u.sucursalId ?? u.sucursal_id ?? '1'),
    sucursal: u.sucursal ?? u.sucursal_nombre ?? 'Sede Principal',
    docType: u.docType || 'DNI',
    docNumber: u.docNumber ?? '12345678',
    created_en: u.created_en || '15/01/2025',
    sexo: u.sexo || (String(u.id) === '3' ? 'Femenino' : 'Masculino'),
    telefono: u.telefono ?? '999999999',
    status: isMasterAccount ? 'Activo' : (u.status || 'Activo'),
  };
};

const deriveUsernameFromEmail = (email) => {
  const local = String(email || '').split('@')[0] || 'operador';
  const clean = local.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return (clean.length >= 3 ? clean : `${clean}usr`).slice(0, 60);
};

const PasswordModal = ({ onConfirm, onCancel, ds }) => {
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
        setError('Contraseña incorrecta. Inténtalo nuevamente.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <Card variant="raised" padding="lg" className="w-full max-w-sm flex flex-col gap-5">
        <h3 className={`text-lg font-bold text-center ${ds.text}`}>Confirmar Identidad</h3>
        <p className={`text-sm text-center ${ds.muted}`}>
          Ingresa tu contraseña actual para autorizar este cambio en Usuarios.
        </p>
        {error && (
          <p className="text-red-400 text-xs font-semibold text-center bg-red-500/10 border border-red-500/20 py-2 px-3 rounded-xl">
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            type="password"
            value={pwd}
            disabled={checking}
            onChange={(e) => {
              setPwd(e.target.value);
              setError('');
            }}
            placeholder="Contraseña"
            autoFocus
            filled
          />
          <div className="flex gap-3">
            <Btn type="button" variant="secondary" fullWidth onClick={onCancel} disabled={checking}>
              Cancelar
            </Btn>
            <Btn
              type="submit"
              fullWidth
              disabled={checking}
              className="!bg-yellow-500 !text-black hover:!bg-yellow-400"
            >
              {checking ? 'Procesando…' : 'Confirmar'}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  );
};

const Usuarios = () => {
  const ds = useDS();
  const { user: currentUser, roles = [], refreshRoles, syncCurrentUserRecord } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const navigate = useNavigate();

  const queryClient = useQueryClient();
  const canManageUsers = can('empresa', 'GESTIONAR_USUARIOS');
  const isMasterSession =
    currentUser?.rol === 'MASTER' || Boolean(currentUser?.es_master) || String(currentUser?.id) === '1';

  const [localSucursales] = useState(() => {
    try {
      const saved = localStorage.getItem('ersoft_sucursales');
      if (saved) return JSON.parse(saved);
    } catch {
      // fallback below
    }
    return [
      { id: '1', nombre: 'Sede Principal' },
      { id: '2', nombre: 'Sede Norte' },
      { id: '3', nombre: 'Sede Sur' },
    ];
  });

  const sucursalesQuery = useSucursalesQuery();
  const tiposDocQuery = useTiposDocumentoQuery();

  const sucursales = useMemo(
    () => (isApiEnabled() && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0
      ? sucursalesQuery.data
      : localSucursales),
    [localSucursales, sucursalesQuery.data],
  );
  const tiposDoc = useMemo(
    () => (Array.isArray(tiposDocQuery.data) ? tiposDocQuery.data : []),
    [tiposDocQuery.data],
  );

  const visibleSucursales = useMemo(
    () => (isGlobalScope
      ? sucursales
      : sucursales.filter((s) => String(s.id) === String(effectiveSucursalId || '1'))),
    [sucursales, isGlobalScope, effectiveSucursalId],
  );

  const [localUsuarios, setLocalUsuarios] = useState(() => {
    if (isApiEnabled()) return [];
    try {
      const saved = localStorage.getItem('ersoft_usuarios');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((u, idx) => normalizeStoredUser(u, idx, roles));
        }
      }
    } catch {
      // fallback below
    }
    return DEFAULT_USUARIOS.map((u, idx) => normalizeStoredUser(u, idx, roles));
  });

  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [banner, setBanner] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('Todos');
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [sucursalFilter, setSucursalFilter] = useState(() => (
    isGlobalScope ? 'Todos' : String(effectiveSucursalId || '1')
  ));

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    roleId: 'CAJERO',
    sucursalId: String(effectiveSucursalId || '1'),
    status: 'Activo',
    docType: 'DNI',
    docNumber: '',
    sexo: 'Masculino',
    telefono: '',
  });
  const [errors, setErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);

  useEffect(() => {
    if (!isApiEnabled()) {
      localStorage.setItem('ersoft_usuarios', JSON.stringify(localUsuarios));
    }
  }, [localUsuarios]);

  const rolesById = useMemo(() => {
    const map = new Map();
    roles.forEach((r) => map.set(r.id, r));
    return map;
  }, [roles]);

  const assignableRoles = useMemo(
    () => roles.filter((r) => isMasterSession || r.id !== 'MASTER'),
    [roles, isMasterSession],
  );

  const selectedFormRole = useMemo(
    () => resolveRoleDefinition(form.roleId, roles),
    [form.roleId, roles],
  );

  const apiQueryParams = useMemo(() => {
    const targetRoleObj = roleFilter !== 'Todos' ? rolesById.get(roleFilter) : null;
    const apiSucParam =
      sucursalFilter !== 'Todos' && iamService.isUuid(sucursalFilter)
        ? sucursalFilter
        : undefined;
    const apiRolParam =
      targetRoleObj?.backendId && iamService.isUuid(targetRoleObj.backendId)
        ? targetRoleObj.backendId
        : undefined;
    const apiActivoParam =
      statusFilter === 'Activo' ? true : statusFilter === 'Inactivo' ? false : undefined;

    return {
      sucursal_id: apiSucParam,
      rol_id: apiRolParam,
      activo: apiActivoParam,
      q: search.trim() || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    };
  }, [currentPage, roleFilter, rolesById, search, statusFilter, sucursalFilter]);

  const usuariosQuery = useUsuariosQuery(apiQueryParams, {
    enabled: canManageUsers,
    sucursales,
    tiposDoc,
  });

  const usuarios = useMemo(
    () => (isApiEnabled() ? (usuariosQuery.data?.items || []) : localUsuarios),
    [localUsuarios, usuariosQuery.data],
  );
  const totalApiUsers = usuariosQuery.data?.total ?? 0;
  const loadingApi = isApiEnabled() ? usuariosQuery.isLoading : false;

  const handleRefresh = async () => {
    if (isApiEnabled()) {
      setManualRefreshing(true);
      setBanner(null);
      try {
        await Promise.all([
          refreshRoles ? refreshRoles() : null,
          sucursalesQuery.refetch(),
          tiposDocQuery.refetch(),
          canManageUsers ? usuariosQuery.refetch({ throwOnError: true }) : null,
        ]);
      } catch (err) {
        setBanner({ type: 'error', message: formatApiError(err, 'No se pudieron cargar los usuarios.') });
      } finally {
        setManualRefreshing(false);
      }
      return;
    }
    const freshRoles = refreshRoles ? refreshRoles() : roles;
    try {
      const saved = localStorage.getItem('ersoft_usuarios');
      if (saved) {
        const parsed = JSON.parse(saved);
        setLocalUsuarios(parsed.map((u, i) => normalizeStoredUser(u, i, freshRoles)));
      }
    } catch (e) {
      console.error('Error refreshing users:', e);
    }
  };

  const validate = () => {
    const temp = {};
    if (!form.name.trim()) {
      temp.name = 'El nombre completo es obligatorio.';
    } else if (form.name.length > 80) {
      temp.name = 'El nombre no puede superar los 80 caracteres.';
    }

    if (!form.email.trim()) {
      temp.email = 'El correo electrónico es obligatorio.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      temp.email = 'El formato del correo es inválido.';
    } else if (form.email.length > 100) {
      temp.email = 'El correo no puede superar los 100 caracteres.';
    } else if (
      usuarios.some(
        (u) => u.email.toLowerCase() === form.email.trim().toLowerCase()
          && (!editingUser || String(u.id) !== String(editingUser.id)),
      )
    ) {
      temp.email = 'Este correo ya está registrado.';
    }

    if (!editingUser && !form.password) {
      temp.password = 'La contraseña inicial es obligatoria.';
    } else if (form.password && form.password.length < (isApiEnabled() ? 8 : 4)) {
      temp.password = isApiEnabled()
        ? 'La contraseña debe tener al menos 8 caracteres para Supabase Auth.'
        : 'La contraseña es demasiado corta.';
    }

    if (!form.docNumber.trim()) {
      temp.docNumber = 'El número de documento es obligatorio.';
    } else if (form.docType === 'CE') {
      if (!/^[A-Za-z0-9]{9}$/.test(form.docNumber.trim())) {
        temp.docNumber = 'El CE debe tener 9 caracteres alfanuméricos.';
      }
    } else if (!/^\d{8}$/.test(form.docNumber.trim())) {
      temp.docNumber = 'El DNI debe tener exactamente 8 dígitos.';
    }

    if (!form.telefono || !form.telefono.trim()) {
      temp.telefono = 'El teléfono es obligatorio.';
    } else if (!/^\d{9}$/.test(form.telefono.trim())) {
      temp.telefono = 'El teléfono debe tener exactamente 9 dígitos.';
    }

    if (!form.roleId) {
      temp.roleId = 'Selecciona un rol para el usuario.';
    }

    setErrors(temp);
    return Object.keys(temp).length === 0;
  };

  const handleOpenAdd = () => {
    if (!canManageUsers) return;
    setEditingUser(null);
    const defaultRoleObj = assignableRoles.find((r) => r.id === 'CAJERO') || assignableRoles[0] || roles[0];
    const defaultSucId = isGlobalScope
      ? String(sucursales[0]?.id || '1')
      : String(effectiveSucursalId || sucursales[0]?.id || '1');

    setForm({
      name: '',
      email: '',
      password: '',
      roleId: defaultRoleObj?.id || 'CAJERO',
      sucursalId: defaultSucId,
      status: 'Activo',
      docType: 'DNI',
      docNumber: '',
      sexo: 'Masculino',
      telefono: '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleOpenEdit = (targetUser) => {
    if (!canManageUsers) return;
    const isTargetMaster =
      String(targetUser.id) === '1' || Boolean(targetUser.es_master) || targetUser.rol === 'MASTER';
    if (isTargetMaster && !isMasterSession) return;
    const resolved = resolveRoleDefinition(targetUser.rol || targetUser.role, roles);
    setEditingUser(targetUser);
    setForm({
      name: targetUser.name || '',
      email: targetUser.email || '',
      password: '',
      roleId: resolved?.id || normalizeRoleId(targetUser.rol || targetUser.role) || 'CAJERO',
      sucursalId: String(targetUser.sucursalId || sucursales[0]?.id || '1'),
      status: targetUser.status || 'Activo',
      docType: targetUser.docType || 'DNI',
      docNumber: targetUser.docNumber || '',
      sexo: targetUser.sexo || 'Masculino',
      telefono: targetUser.telefono || '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleDeleteClick = (id, email) => {
    if (!canManageUsers || isApiEnabled()) return;
    if (String(id) === '1') {
      alert('El usuario Master principal no puede ser eliminado.');
      return;
    }
    if (window.confirm(`¿Estás seguro de eliminar el usuario "${email}"?`)) {
      setPendingAction({ type: 'delete', id });
      setShowPassword(true);
    }
  };

  const handleToggleStatusClick = (targetUser, nextStatus) => {
    if (!canManageUsers) return;
    const isSelf = String(targetUser.id) === String(currentUser?.id);
    if (isSelf && nextStatus === 'Inactivo') {
      setBanner({ type: 'error', message: 'No puedes desactivar tu propia cuenta activa.' });
      return;
    }
    if (String(targetUser.id) === '1' || (targetUser.es_master && !isMasterSession)) {
      setBanner({ type: 'error', message: 'No tienes permisos para desactivar una cuenta MASTER.' });
      return;
    }
    setPendingAction({ type: 'toggle', id: targetUser.id, nextStatus });
    setShowPassword(true);
  };

  const handleSaveClick = (e) => {
    e.preventDefault();
    if (!canManageUsers || !validate()) return;
    setPendingAction({ type: 'save' });
    setShowPassword(true);
  };

  const handlePasswordConfirmed = async () => {
    setShowPassword(false);
    if (!pendingAction) return;
    setBanner(null);

    try {
      if (isApiEnabled()) {
        const sucursalesMap = new Map(sucursales.map((b) => [String(b.id), b]));
        const tiposDocMap = new Map(tiposDoc.map((d) => [String(d.id), d]));

        if (pendingAction.type === 'toggle') {
          const nextActivo = pendingAction.nextStatus === 'Activo';
          const updated = await iamService.toggleUsuarioEstado(pendingAction.id, nextActivo, {
            sucursalesMap,
            tiposDocMap,
          });
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: iamKeys.usuariosAll() }),
            queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() }),
          ]);
          setBanner({
            type: 'success',
            message: `Usuario ${updated.email} ${updated.activo ? 'activado' : 'desactivado'}.`,
          });
        } else if (pendingAction.type === 'save') {
          const chosenRole = resolveRoleDefinition(form.roleId, roles);
          if (!chosenRole?.backendId) {
            throw new Error('El rol seleccionado no está sincronizado con el servidor.');
          }
          const matchedDoc = tiposDoc.find((d) => d.codigo === form.docType);
          const nameParts = form.name.trim().split(/\s+/);
          const nombres = nameParts[0] || form.name.trim();
          const apellidos = nameParts.length > 1 ? nameParts.slice(1).join(' ') : null;
          const isMasterRole = chosenRole.id === 'MASTER';
          const targetSucId = iamService.isUuid(form.sucursalId) ? form.sucursalId : null;

          if (editingUser) {
            const updated = await iamService.updateUsuario(
              editingUser.id,
              {
                sucursal_id: targetSucId,
                rol_id: chosenRole.backendId,
                tipo_documento_id: matchedDoc?.id || editingUser.tipo_documento_id || null,
                nombres,
                apellidos,
                sexo: form.sexo || 'Masculino',
                numero_documento: form.docNumber.trim() || null,
                telefono: form.telefono.trim() || null,
                ...(form.password ? { password: form.password } : {}),
              },
              { sucursalesMap, tiposDocMap },
            );

            let finalUser = updated;
            const desiredActivo = form.status === 'Activo';
            if (updated.activo !== desiredActivo && String(updated.id) !== String(currentUser?.id)) {
              finalUser = await iamService.toggleUsuarioEstado(updated.id, desiredActivo, {
                sucursalesMap,
                tiposDocMap,
              });
            }

            if (syncCurrentUserRecord) syncCurrentUserRecord(finalUser);
            const invalidations = [
              queryClient.invalidateQueries({ queryKey: iamKeys.usuariosAll() }),
              queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() }),
            ];
            if (String(finalUser.id) === String(currentUser?.id)) {
              invalidations.push(queryClient.invalidateQueries({ queryKey: iamKeys.me() }));
            }
            await Promise.all(invalidations);
            setBanner({ type: 'success', message: `Usuario ${finalUser.email} actualizado.` });
          } else {
            const created = await iamService.createUsuario(
              {
                sucursal_id: targetSucId,
                rol_id: chosenRole.backendId,
                tipo_documento_id: matchedDoc?.id || null,
                username: deriveUsernameFromEmail(form.email),
                email: form.email.trim().toLowerCase(),
                password: form.password,
                nombres,
                apellidos,
                sexo: form.sexo || 'Masculino',
                numero_documento: form.docNumber.trim() || null,
                telefono: form.telefono.trim() || null,
                es_master: isMasterRole,
                activo: form.status === 'Activo',
              },
              { sucursalesMap, tiposDocMap },
            );
            setCurrentPage(1);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: iamKeys.usuariosAll() }),
              queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() }),
            ]);
            setBanner({
              type: 'success',
              message: `Usuario ${created.email} creado en Supabase Auth y ERP.`,
            });
          }
          setModalOpen(false);
        }
        return;
      }

      // ── Modo localStorage (Fallback Offline) ──
      if (pendingAction.type === 'delete') {
        setLocalUsuarios((prev) => prev.filter((item) => String(item.id) !== String(pendingAction.id)));
      } else if (pendingAction.type === 'toggle') {
        setLocalUsuarios((prev) =>
          prev.map((item) =>
            String(item.id) === String(pendingAction.id)
              ? { ...item, status: pendingAction.nextStatus }
              : item,
          ),
        );
      } else if (pendingAction.type === 'save') {
        const branch = sucursales.find((s) => String(s.id) === String(form.sucursalId)) || sucursales[0];
        const sucursalName = branch ? (branch.nombre || branch.nombreComercial) : 'Sede Principal';
        const chosenRole = resolveRoleDefinition(form.roleId, roles);
        const effectiveRoleId = editingUser && String(editingUser.id) === '1'
          ? 'MASTER'
          : (chosenRole?.id || normalizeRoleId(form.roleId));
        const effectiveRoleName = editingUser && String(editingUser.id) === '1'
          ? 'Master'
          : (chosenRole?.nombre || form.roleId);

        if (editingUser) {
          let updatedTarget = null;
          setLocalUsuarios((prev) =>
            prev.map((item) => {
              if (String(item.id) !== String(editingUser.id)) return item;
              updatedTarget = {
                ...item,
                name: form.name.trim(),
                email: form.email.trim(),
                rol: effectiveRoleId,
                role: effectiveRoleName,
                sucursalId: String(form.sucursalId),
                sucursal_id: String(form.sucursalId),
                sucursal: sucursalName,
                sucursal_nombre: sucursalName,
                status: String(editingUser.id) === '1' ? 'Activo' : form.status,
                docType: form.docType,
                docNumber: form.docNumber.trim(),
                sexo: form.sexo || 'Masculino',
                telefono: form.telefono.trim(),
                ...(form.password ? { password: form.password } : {}),
              };
              return updatedTarget;
            }),
          );
          if (updatedTarget && syncCurrentUserRecord) {
            syncCurrentUserRecord(updatedTarget);
          }
        } else {
          const newId = Date.now().toString();
          setLocalUsuarios((prev) => [
            ...prev,
            {
              id: newId,
              name: form.name.trim(),
              email: form.email.trim(),
              rol: effectiveRoleId,
              role: effectiveRoleName,
              sucursalId: String(form.sucursalId),
              sucursal_id: String(form.sucursalId),
              sucursal: sucursalName,
              sucursal_nombre: sucursalName,
              status: form.status,
              password: form.password,
              docType: form.docType,
              docNumber: form.docNumber.trim(),
              sexo: form.sexo || 'Masculino',
              telefono: form.telefono.trim(),
              created_en: new Date().toLocaleDateString('es-PE'),
            },
          ]);
        }
        setModalOpen(false);
      }
    } catch (err) {
      setBanner({ type: 'error', message: formatApiError(err, 'No se pudo procesar el cambio en usuarios.') });
    } finally {
      setPendingAction(null);
    }
  };

  const onlyDigitsKey = (e) => {
    if (!/[\d\b]/.test(e.key) && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
    }
  };

  const filteredLocalUsers = useMemo(
    () =>
      usuarios.filter((u) => {
        if (!isGlobalScope && effectiveSucursalId && String(u.id) !== '1' && !u.es_master) {
          if (String(u.sucursalId) !== String(effectiveSucursalId)) return false;
        }
        const matchesSearch =
          u.name.toLowerCase().includes(search.toLowerCase())
          || u.email.toLowerCase().includes(search.toLowerCase())
          || String(u.docNumber || '').includes(search);
        const userRoleCode = normalizeRoleId(u.rol || u.role);
        const matchesRole = roleFilter === 'Todos' || userRoleCode === roleFilter;
        const matchesStatus = statusFilter === 'Todos' || u.status === statusFilter;
        const matchesSucursal =
          sucursalFilter === 'Todos' || String(u.sucursalId) === String(sucursalFilter);
        return matchesSearch && matchesRole && matchesStatus && matchesSucursal;
      }),
    [usuarios, isGlobalScope, effectiveSucursalId, search, roleFilter, statusFilter, sucursalFilter],
  );

  const displayedUsers = isApiEnabled()
    ? usuarios
    : filteredLocalUsers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const totalCount = isApiEnabled() ? totalApiUsers : filteredLocalUsers.length;

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-3">
            <RefreshButton onRefresh={handleRefresh} />
            {canManageUsers && (
              <Btn
                size="sm"
                leftIcon={<FaPlus size={11} />}
                onClick={handleOpenAdd}
                className="!bg-yellow-500 !text-black hover:!bg-yellow-400 !rounded-xl"
              >
                Agregar Usuario
              </Btn>
            )}
          </div>
        }
      />

      <div className="flex-1 flex flex-col gap-6 px-6 md:px-10 py-6 max-w-7xl mx-auto w-full pb-10 overflow-y-auto">
        <div className={`flex flex-wrap items-center justify-between gap-3 pb-2 border-b ${ds.divider}`}>
          <div className="flex items-center gap-2">
            <FaUsers className="text-yellow-500" />
            <h2 className={`font-bold text-base uppercase tracking-wider ${ds.text}`}>
              Usuarios del Sistema
            </h2>
            <Badge color="amber">{totalCount} registrados</Badge>
          </div>
          {!canManageUsers && (
            <Badge color="gray">
              <FaLock size={10} /> Modo solo lectura
            </Badge>
          )}
        </div>

        {manualRefreshing && (
          <div className={`rounded-xl border px-4 py-2.5 text-xs text-center ${ds.cardFlat} ${ds.muted}`}>
            Consultando usuarios en el servidor…
          </div>
        )}

        {banner && (
          <div
            role="alert"
            className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
              banner.type === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-400'
                : 'border-green-500/30 bg-green-500/10 text-green-500'
            }`}
          >
            <span>{banner.message}</span>
            <button type="button" onClick={() => setBanner(null)} className="hover:opacity-75">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {!banner && isApiEnabled() && usuariosQuery.error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 px-4 py-2.5 text-xs font-semibold"
          >
            {formatApiError(usuariosQuery.error, 'No se pudieron cargar los usuarios.')}
          </div>
        )}

        {/* Filters Bar */}
        <Card padding="sm" className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex-1 max-w-md">
            <Input
              size="sm"
              leftIcon={<FaSearch size={13} />}
              placeholder="Buscar por nombre, correo o documento..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className={`flex items-center gap-1.5 text-xs font-semibold ${ds.muted}`}>
              <FaFilter size={11} /> Filtros:
            </div>

            <select
              aria-label="Filtrar por sucursal"
              value={sucursalFilter}
              disabled={!isGlobalScope}
              onChange={(e) => {
                setSucursalFilter(e.target.value);
                setCurrentPage(1);
              }}
              className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} disabled:opacity-60`}
            >
              {isGlobalScope && <option value="Todos">Todas las Sucursales</option>}
              {visibleSucursales.map((s) => (
                <option key={s.id} value={s.id}>{s.nombre || s.nombreComercial}</option>
              ))}
            </select>

            <select
              aria-label="Filtrar por rol"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setCurrentPage(1);
              }}
              className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="Todos">Todos los Roles ({roles.length})</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre} {r.es_sistema ? '' : '• Personalizado'}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por estado"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="Todos">Todos los Estados</option>
              <option value="Activo">Activos</option>
              <option value="Inactivo">Inactivos</option>
            </select>
          </div>
        </Card>

        {/* Users Table */}
        <Card padding="none" className="overflow-x-auto">
          {!loadingApi && displayedUsers.length === 0 ? (
            <EmptyState
              icon={<FaUsers />}
              title="Sin usuarios en esta vista"
              message="Ajusta los filtros de búsqueda, rol o sucursal para visualizar cuentas."
            />
          ) : (
            <>
              <table className="w-full text-left border-collapse min-w-[860px]">
                <thead>
                  <tr className={`border-b ${ds.divider} ${ds.cardFlat}`}>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Nombre Completo</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Documento</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Correo</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Rol y Alcance</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Sucursal</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Creado En</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>Estado</th>
                    <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider text-right ${ds.muted}`}>Acciones</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${ds.divider}`}>
                  {displayedUsers.map((u) => {
                    const roleCode = normalizeRoleId(u.rol || u.role);
                    const liveRole = rolesById.get(roleCode);
                    const roleLabel = liveRole?.nombre || u.role || roleCode;
                    const isRoleGlobal = liveRole ? liveRole.scope === 'GLOBAL' : roleCode === 'MASTER';
                    const isCustomRole = liveRole ? !liveRole.es_sistema : false;
                    const isMasterRow = String(u.id) === '1' || Boolean(u.es_master) || roleCode === 'MASTER';
                    const isSelfRow = String(u.id) === String(currentUser?.id);

                    return (
                      <tr key={u.id} className="hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
                        <td className={`px-6 py-4 text-sm font-semibold ${ds.text}`}>
                          <div className="flex items-center gap-2">
                            <span>{u.name}</span>
                            {isMasterRow && <Badge color="indigo">Master</Badge>}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-sm font-medium">
                          {u.docNumber ? (
                            <span className={`flex items-center gap-1.5 font-mono ${ds.muted}`}>
                              <FaIdCard size={12} />
                              <span className="font-bold text-yellow-600 dark:text-yellow-400 text-xs">
                                [{u.docType}]
                              </span>
                              {u.docNumber}
                            </span>
                          ) : (
                            <span className={ds.muted}>—</span>
                          )}
                        </td>
                        <td className={`px-6 py-4 text-sm font-mono ${ds.text}`}>{u.email}</td>
                        <td className="px-6 py-4 text-sm">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge color={isCustomRole ? 'teal' : 'amber'}>{roleLabel}</Badge>
                            <Badge color={isRoleGlobal ? 'indigo' : 'blue'}>
                              {isRoleGlobal ? 'GLOBAL' : 'SUCURSAL'}
                            </Badge>
                          </div>
                        </td>
                        <td className={`px-6 py-4 text-sm ${ds.text}`}>
                          {isRoleGlobal ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
                              <FaGlobe size={11} /> Todas las sedes ({u.sucursal || 'Global'})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs">
                              <FaStore size={11} className={ds.muted} /> {u.sucursal}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-sm">
                          <span className={`flex items-center gap-1 text-xs ${ds.muted}`}>
                            <FaCalendarAlt size={11} /> {u.created_en || '—'}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-sm">
                          <button
                            type="button"
                            disabled={!canManageUsers || String(u.id) === '1' || isSelfRow || (isMasterRow && !isMasterSession)}
                            onClick={() =>
                              handleToggleStatusClick(u, u.status === 'Activo' ? 'Inactivo' : 'Activo')
                            }
                            className={`px-2.5 py-1 text-xs font-bold rounded-full flex items-center gap-1 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                              u.status === 'Activo'
                                ? 'bg-green-500/15 text-green-500 hover:bg-green-500/25'
                                : 'bg-red-500/15 text-red-400 hover:bg-red-500/25'
                            }`}
                          >
                            {u.status === 'Activo' ? (
                              <>
                                <FaUserCheck size={11} /> Activo
                              </>
                            ) : (
                              <>
                                <FaUserTimes size={11} /> Inactivo
                              </>
                            )}
                          </button>
                        </td>
                        <td className="px-6 py-4 text-sm text-right">
                          <div className="flex justify-end gap-2">
                            {canManageUsers && (!isMasterRow || isMasterSession) && (
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(u)}
                                className={`p-2 rounded-lg text-xs font-semibold hover:bg-gray-500/15 ${ds.muted}`}
                                title="Editar Usuario"
                              >
                                <FaPencilAlt size={12} />
                              </button>
                            )}
                            {canManageUsers && !isMasterRow && !isApiEnabled() && (
                              <button
                                type="button"
                                onClick={() => handleDeleteClick(u.id, u.email)}
                                className="p-2 rounded-lg text-xs font-semibold bg-red-500/10 hover:bg-red-500/25 text-red-400 transition-colors"
                                title="Eliminar Usuario"
                              >
                                <FaTrash size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <PaginationBar
                currentPage={currentPage}
                totalItems={totalCount}
                pageSize={PAGE_SIZE}
                onPageChange={setCurrentPage}
                itemLabel="usuarios"
              />
            </>
          )}
        </Card>
      </div>

      {/* MODAL USER ADD / EDIT */}
      {modalOpen && (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center z-50 p-4">
          <Card variant="raised" padding="md" className="w-full max-w-lg max-h-[92vh] overflow-y-auto">
            <form onSubmit={handleSaveClick} className="flex flex-col gap-4">
              <div className={`flex justify-between items-center border-b ${ds.divider} pb-3`}>
                <h3 className={`text-lg font-bold ${ds.text}`}>
                  {editingUser ? 'Editar Usuario' : 'Agregar Nuevo Usuario'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className={`${ds.muted} hover:opacity-80`}
                >
                  <FaTimes size={18} />
                </button>
              </div>

              <div className="flex flex-col gap-3">
                <Input
                  label="Nombre Completo *"
                  maxLength={80}
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Ej. Ana Torres Quispe"
                  error={errors.name}
                />

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-1 flex flex-col gap-1">
                    <label className={`text-xs uppercase tracking-wider font-semibold ${ds.muted}`}>
                      Doc *
                    </label>
                    <select
                      value={form.docType}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          docType: e.target.value,
                          docNumber: '',
                        }))
                      }
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls}`}
                    >
                      <option value="DNI">DNI</option>
                      <option value="CE">C.E.</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <Input
                      label="Número Documento *"
                      maxLength={form.docType === 'DNI' ? 8 : 9}
                      value={form.docNumber}
                      onKeyDown={form.docType === 'DNI' ? onlyDigitsKey : undefined}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          docNumber:
                            form.docType === 'CE'
                              ? e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
                              : e.target.value.replace(/\D/g, ''),
                        }))
                      }
                      placeholder={form.docType === 'DNI' ? '8 dígitos' : '9 caracteres'}
                      error={errors.docNumber}
                    />
                  </div>
                </div>

                <Input
                  label="Teléfono *"
                  maxLength={9}
                  value={form.telefono || ''}
                  onKeyDown={onlyDigitsKey}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      telefono: e.target.value.replace(/\D/g, ''),
                    }))
                  }
                  placeholder="9 dígitos"
                  error={errors.telefono}
                />

                <Card variant="flat" padding="sm" className="space-y-3">
                  <p className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                    Datos de Acceso
                  </p>
                  <Input
                    label="Correo Electrónico *"
                    type="email"
                    maxLength={100}
                    value={form.email}
                    onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="Ej. contabilidad@ersoft.com"
                    disabled={Boolean(editingUser && (String(editingUser.id) === '1' || isApiEnabled()))}
                    error={errors.email}
                  />
                  <Input
                    label={editingUser ? 'Nueva Contraseña (opcional)' : 'Contraseña *'}
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder={editingUser ? 'Dejar vacío para conservar actual' : 'Mínimo 8 caracteres'}
                    error={errors.password}
                  />
                </Card>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className={`text-xs uppercase tracking-wider font-semibold ${ds.muted}`}>
                      Rol Asignado
                    </label>
                    <select
                      aria-label="Rol asignado"
                      value={form.roleId}
                      onChange={(e) => setForm((prev) => ({ ...prev, roleId: e.target.value }))}
                      disabled={Boolean(editingUser && String(editingUser.id) === '1')}
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls} disabled:opacity-60`}
                    >
                      {(editingUser && String(editingUser.id) === '1' ? roles : assignableRoles).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nombre} ({r.es_sistema ? 'Sistema' : 'Personalizado'} · {r.scope})
                        </option>
                      ))}
                      {form.roleId && !rolesById.has(form.roleId) && (
                        <option value={form.roleId}>{form.roleId}</option>
                      )}
                    </select>
                    {errors.roleId && <p className="text-red-400 text-xs">{errors.roleId}</p>}
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className={`text-xs uppercase tracking-wider font-semibold ${ds.muted}`}>
                      {selectedFormRole?.scope === 'GLOBAL' ? 'Sede Base (Alcance Global)' : 'Sucursal Asignada'}
                    </label>
                    <select
                      aria-label="Sucursal asignada"
                      value={form.sucursalId}
                      disabled={!isGlobalScope}
                      onChange={(e) => setForm((prev) => ({ ...prev, sucursalId: e.target.value }))}
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls} disabled:opacity-60`}
                    >
                      {visibleSucursales.map((s) => (
                        <option key={s.id} value={s.id}>{s.nombre || s.nombreComercial}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedFormRole && (
                  <div className={`rounded-xl border px-3 py-2.5 text-xs flex flex-col gap-1 ${ds.cardFlat}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={selectedFormRole.es_sistema ? 'amber' : 'teal'}>
                        {selectedFormRole.es_sistema ? 'Rol de Sistema' : 'Rol Personalizado'}
                      </Badge>
                      <Badge color={selectedFormRole.scope === 'GLOBAL' ? 'indigo' : 'blue'}>
                        Alcance {selectedFormRole.scope}
                      </Badge>
                    </div>
                    {selectedFormRole.descripcion && (
                      <p className={ds.muted}>{selectedFormRole.descripcion}</p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className={editingUser ? 'col-span-1' : 'col-span-2'}>
                    <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                      Género
                    </label>
                    <select
                      value={form.sexo || 'Masculino'}
                      onChange={(e) => setForm((prev) => ({ ...prev, sexo: e.target.value }))}
                      className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls}`}
                    >
                      <option value="Masculino">Masculino</option>
                      <option value="Femenino">Femenino</option>
                    </select>
                  </div>

                  {editingUser && (
                    <div>
                      <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                        Estado
                      </label>
                      <select
                        value={form.status}
                        onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value }))}
                        disabled={String(editingUser.id) === '1' || String(editingUser.id) === String(currentUser?.id)}
                        className={`w-full px-3 py-2.5 border rounded-xl text-sm focus:outline-none ${ds.inputCls} disabled:opacity-60`}
                      >
                        <option value="Activo">Activo</option>
                        <option value="Inactivo">Inactivo</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className={`flex gap-3 justify-end border-t ${ds.divider} pt-4 mt-1`}>
                <Btn type="button" variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
                  Cancelar
                </Btn>
                <Btn
                  type="submit"
                  size="sm"
                  leftIcon={<FaSave size={12} />}
                  className="!bg-yellow-500 !text-black hover:!bg-yellow-400"
                >
                  {editingUser ? 'Guardar Cambios' : 'Crear Usuario'}
                </Btn>
              </div>
            </form>
          </Card>
        </div>
      )}

      {showPassword && (
        <PasswordModal
          onConfirm={handlePasswordConfirmed}
          onCancel={() => {
            setShowPassword(false);
            setPendingAction(null);
          }}
          ds={ds}
        />
      )}
    </div>
  );
};

export default Usuarios;
