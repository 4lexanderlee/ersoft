import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useDS } from '../hooks/useDS';
import {
  iamKeys,
  useMeQuery,
  useQueryClient,
  useTiposDocumentoQuery,
} from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import { PERMISSION_CATALOG, PERMISSION_MODULE_ORDER } from '../data/rbacMatrix';
import { isApiEnabled } from '../services/apiClient';
import iamService, { formatApiError } from '../services/iamService';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import Card from '../components/ui/Card';
import Btn from '../components/ui/Btn';

import {
  FaUserCircle, FaEnvelope, FaPhone, FaShieldAlt,
  FaMars, FaVenus, FaPencilAlt, FaCheck, FaTimes,
  FaKey, FaUser, FaLock, FaEye, FaEyeSlash,
} from 'react-icons/fa';

const MASTER_PROFILE = {
  name: 'Alexander Lee Melgarejo Romero',
  sexo: 'Masculino',
  telefono: '975 262 030',
  cargo: 'Master',
  docType: 'DNI',
  docNumber: '40404040',
  correo: 'melgarejorom@gmail.com',
  sucursal: 'Todas las sucursales',
  fechaInicio: '31/05/25',
};

const STORAGE_KEY = 'ersoft_profile';

const loadLocalMasterProfile = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return { ...MASTER_PROFILE, ...JSON.parse(saved) };
  } catch {
    // ignore storage parse failure
  }
  return MASTER_PROFILE;
};

/**
 * Resume los permisos activos del rol desde la matriz RBAC oficial de 14 módulos
 * (sin depender de claves obsoletas de localStorage).
 */
const summarizeRolePermissions = (roleDef, isGlobalScope) => {
  if (!roleDef) return ['Sin rol activo'];
  if (roleDef.id === 'MASTER' || isGlobalScope) {
    return ['Acceso total multisede (14 módulos RBAC)'];
  }
  const perms = roleDef.permissions || {};
  const lines = [];
  PERMISSION_MODULE_ORDER.forEach((modKey) => {
    const modSpec = PERMISSION_CATALOG[modKey];
    const modPerms = perms[modKey] || {};
    const activeLabels = Object.keys(modSpec.acciones)
      .filter((actKey) => Boolean(modPerms[actKey]))
      .map((actKey) => modSpec.acciones[actKey]?.etiqueta || actKey);
    if (activeLabels.length > 0) {
      lines.push(`${modSpec.etiqueta}: ${activeLabels.join(', ')}`);
    }
  });
  return lines.length > 0 ? lines : ['Sin permisos asignados'];
};

/* ─── Password confirmation modal ─── */
const MasterPasswordModal = ({ onConfirm, onCancel, ds, isMaster }) => {
  const [pwd, setPwd] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [checking, setChecking] = useState(false);

  const handleConfirm = async () => {
    if (!pwd) return;
    setChecking(true);
    try {
      const ok = await onConfirm(pwd);
      if (ok) {
        setErr('');
      } else {
        setErr('Contraseña incorrecta');
        setPwd('');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <Card variant="raised" padding="lg" className="w-full max-w-sm flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <FaLock className={ds.muted} size={18} />
          <h2 className={`text-base font-extrabold uppercase tracking-wider ${ds.text}`}>
            Confirmar identidad
          </h2>
        </div>
        <p className={`text-sm ${ds.muted}`}>
          Ingresa {isMaster ? 'la contraseña master' : 'tu contraseña'} para editar tu perfil.
        </p>

        <div className="relative">
          <input
            autoFocus
            type={show ? 'text' : 'password'}
            placeholder={isMaster ? 'Contraseña master' : 'Contraseña'}
            value={pwd}
            disabled={checking}
            onChange={(e) => { setPwd(e.target.value); setErr(''); }}
            onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
            className={`w-full px-4 py-2.5 rounded-lg border text-sm outline-none transition-colors pr-10 ${ds.inputDarkFilled}`}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className={`absolute right-3 top-1/2 -translate-y-1/2 ${ds.muted} hover:text-white transition-colors`}
          >
            {show ? <FaEyeSlash size={14} /> : <FaEye size={14} />}
          </button>
        </div>

        {err && <p className="text-red-400 text-xs font-semibold">{err}</p>}

        <div className="flex gap-3 justify-end mt-1">
          <Btn variant="secondary" size="sm" onClick={onCancel} disabled={checking}>
            Cancelar
          </Btn>
          <Btn
            size="sm"
            onClick={handleConfirm}
            disabled={checking}
            className="!bg-yellow-500 !text-black hover:!bg-yellow-400"
          >
            {checking ? 'Verificando…' : 'Confirmar'}
          </Btn>
        </div>
      </Card>
    </div>
  );
};

const maskPassword = (pw = '') => {
  if (!pw) return '••••••••';
  if (pw === '••••••••') return pw;
  return pw[0] + '*'.repeat(Math.max(pw.length - 1, 7));
};

const buildLocalProfileForUser = (currentUser) => {
  if (!currentUser) return MASTER_PROFILE;
  if (isApiEnabled()) {
    return {
      name: currentUser.name || '',
      sexo: currentUser.sexo || 'Masculino',
      telefono: currentUser.telefono || '',
      cargo: currentUser.role || currentUser.rol || '',
      docType: currentUser.docType || 'DNI',
      docNumber: currentUser.numero_documento || currentUser.docNumber || '',
      correo: currentUser.email || currentUser.username || '',
      sucursal: currentUser.sucursal_nombre || currentUser.sucursalName || 'Sede Principal',
      fechaInicio: currentUser.created_en || '—',
    };
  }
  if (currentUser.rol === 'MASTER' || currentUser.role === 'Master') {
    return loadLocalMasterProfile();
  }
  try {
    const savedUsersStr = localStorage.getItem('ersoft_usuarios');
    if (savedUsersStr) {
      const usersList = JSON.parse(savedUsersStr);
      const found = usersList.find((u) => String(u.id) === String(currentUser.id));
      if (found) {
        return {
          name: found.name || '',
          sexo: found.sexo || 'Masculino',
          telefono: found.telefono || '',
          cargo: found.role || '',
          docType: found.docType || 'DNI',
          docNumber: found.docNumber || '',
          correo: found.email || '',
          sucursal: found.sucursal || 'Sede Principal',
          fechaInicio: found.created_en || '15/01/2025',
        };
      }
    }
  } catch (e) {
    console.error('Error loading standard user profile:', e);
  }
  return {
    name: currentUser.name || '',
    sexo: currentUser.sexo || 'Masculino',
    telefono: '',
    cargo: currentUser.role || '',
    docType: 'DNI',
    docNumber: '',
    correo: currentUser.username || '',
    sucursal: currentUser.sucursalName || 'Sede Principal',
    fechaInicio: '15/01/2025',
  };
};

const Perfil = () => {
  const { theme } = useTheme();
  const {
    user,
    verifyPasswordAsync,
    updateCredentials,
    getCredentials,
    syncProfileName,
  } = useAuth();
  const { can, role: roleDef, isGlobalScope } = usePermission();
  const navigate = useNavigate();
  const ds = useDS();

  const canEditarDatos = can('perfil', 'EDITAR_DATOS');
  const canEditarAcceso = can('perfil', 'EDITAR_ACCESO');

  const permissionsSummary = useMemo(
    () => summarizeRolePermissions(roleDef, isGlobalScope),
    [roleDef, isGlobalScope],
  );

  const queryClient = useQueryClient();
  const [localProfile, setLocalProfile] = useState(() => buildLocalProfileForUser(user));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [formData, setFormData] = useState(() => buildLocalProfileForUser(user));
  const [saveMsg, setSaveMsg] = useState('');
  const [mutationError, setMutationError] = useState('');

  const meQuery = useMeQuery();
  const tiposDocQuery = useTiposDocumentoQuery();
  const tiposDoc = useMemo(
    () => (Array.isArray(tiposDocQuery.data) ? tiposDocQuery.data : []),
    [tiposDocQuery.data],
  );

  const apiProfile = useMemo(() => {
    const me = meQuery.data;
    if (!me) return buildLocalProfileForUser(user);
    const docObj = tiposDoc.find((d) => String(d.id) === String(me.tipo_documento_id));
    const fullName = [me.nombres, me.apellidos].filter(Boolean).join(' ').trim();
    return {
      name: fullName || me.username || me.email,
      sexo: me.sexo || 'Masculino',
      telefono: me.telefono || '',
      cargo: me.rol_nombre || me.rol_codigo || '',
      docType: docObj?.codigo || 'DNI',
      tipo_documento_id: me.tipo_documento_id || null,
      docNumber: me.numero_documento || '',
      correo: me.email || '',
      sucursal: me.es_master
        ? 'Todas las sucursales'
        : (me.sucursal_nombre || 'Sede Principal'),
      fechaInicio: me.ultimo_acceso
        ? new Date(me.ultimo_acceso).toLocaleDateString('es-PE')
        : '—',
    };
  }, [meQuery.data, tiposDoc, user]);

  const profile = isApiEnabled() ? apiProfile : localProfile;
  const apiError = mutationError || (
    isApiEnabled() && meQuery.error
      ? formatApiError(meQuery.error, 'No se pudo cargar tu perfil desde el servidor.')
      : ''
  );

  const creds = useMemo(
    () => (editing ? { username: '', password: '' } : getCredentials()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing, user],
  );

  const [showModal, setShowModal] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);

  const handleManualRefresh = async () => {
    setManualRefreshing(true);
    setMutationError('');
    try {
      await Promise.all([
        meQuery.refetch({ throwOnError: true }),
        tiposDocQuery.refetch(),
      ]);
    } catch (err) {
      setMutationError(formatApiError(err, 'No se pudo cargar tu perfil desde el servidor.'));
    } finally {
      setManualRefreshing(false);
    }
  };

  const avatarBg = ds.isDark ? 'bg-gray-700 border-gray-600' : 'bg-gray-100 border-gray-300';
  const inputCls = ds.inputDarkFilled;
  const cardBg = ds.cardBg;
  const labelColor = ds.muted;
  const valueColor = ds.text;
  const badgeBg = ds.isDark ? 'bg-gray-700 text-gray-200' : 'bg-gray-100 text-gray-700';

  const startEdit = () => {
    if (!canEditarDatos) return;
    setMutationError('');
    setShowModal(true);
  };

  const handleModalConfirm = async (pwd) => {
    const ok = await verifyPasswordAsync(pwd);
    if (ok) {
      setShowModal(false);
      const currentCreds = getCredentials();
      setFormData({ ...profile });
      setNewUsername(currentCreds.username);
      setNewPassword(isApiEnabled() ? '' : currentCreds.password);
      setSaveMsg('');
      setEditing(true);
      return true;
    }
    return false;
  };

  const cancelEdit = () => {
    setEditing(false);
    setSaveMsg('');
    setMutationError('');
  };

  const saveEdit = async () => {
    const finalName = String(formData.name || '').trim();
    if (!finalName) {
      setMutationError('El nombre completo no puede quedar vacío.');
      return;
    }
    setMutationError('');

    if (isApiEnabled()) {
      setSaving(true);
      try {
        const parts = finalName.split(/\s+/);
        const nombres = parts[0] || finalName;
        const apellidos = parts.length > 1 ? parts.slice(1).join(' ') : null;
        const matchedDoc = tiposDoc.find((d) => d.codigo === formData.docType);
        const updatedMe = await iamService.updateMe({
          nombres,
          apellidos,
          sexo: formData.sexo || 'Masculino',
          telefono: String(formData.telefono || '').trim() || null,
          tipo_documento_id: matchedDoc?.id || formData.tipo_documento_id || null,
          numero_documento: String(formData.docNumber || '').trim() || null,
        });
        queryClient.setQueryData(iamKeys.me(), updatedMe);
        queryClient.invalidateQueries({ queryKey: iamKeys.me() });
        queryClient.invalidateQueries({ queryKey: iamKeys.usuariosAll() });
        queryClient.invalidateQueries({ queryKey: iamKeys.auditoriaAll() });
        const newFull = [updatedMe.nombres, updatedMe.apellidos].filter(Boolean).join(' ').trim();
        const nextSexo = updatedMe.sexo || formData.sexo || 'Masculino';
        if (syncProfileName) syncProfileName(newFull || finalName, nextSexo);
        setEditing(false);
        setSaveMsg('✓ Perfil actualizado en el servidor');
        setTimeout(() => setSaveMsg(''), 3000);
      } catch (err) {
        setMutationError(formatApiError(err, 'No se pudo actualizar el perfil.'));
      } finally {
        setSaving(false);
      }
      return;
    }

    const updated = { ...profile, ...formData, name: finalName };
    setLocalProfile(updated);

    const trimUser = newUsername.trim();
    const trimPwd = newPassword.trim();

    if (user?.rol === 'MASTER' || user?.role === 'Master') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event('storage'));
      } catch {
        // ignore storage quota errors
      }
    } else {
      try {
        const savedUsersStr = localStorage.getItem('ersoft_usuarios');
        if (savedUsersStr) {
          const usersList = JSON.parse(savedUsersStr);
          const updatedList = usersList.map((u) => {
            if (String(u.id) === String(user.id)) {
              return {
                ...u,
                name: finalName,
                sexo: formData.sexo,
                telefono: formData.telefono,
                email: trimUser || u.email,
                password: trimPwd || u.password,
              };
            }
            return u;
          });
          localStorage.setItem('ersoft_usuarios', JSON.stringify(updatedList));
        }
      } catch (e) {
        console.error('Error saving user profile data:', e);
      }
    }

    if (syncProfileName) syncProfileName(finalName, formData.sexo || 'Masculino');
    if (canEditarAcceso && trimUser && trimPwd) {
      updateCredentials(trimUser, trimPwd);
    }

    setEditing(false);
    setSaveMsg('✓ Guardado correctamente');
    setTimeout(() => setSaveMsg(''), 3000);
  };

  const field = (k, v) => setFormData((p) => ({ ...p, [k]: v }));

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      {showModal && (
        <MasterPasswordModal
          onConfirm={handleModalConfirm}
          onCancel={() => setShowModal(false)}
          ds={ds}
          isMaster={user?.rol === 'MASTER' || user?.role === 'Master'}
        />
      )}

      <PageHeader
        onBack={() => navigate('/principal')}
        right={isApiEnabled() ? <RefreshButton onRefresh={handleManualRefresh} /> : null}
      />

      <div className="flex-1 flex flex-col gap-4 px-10 py-6 max-w-3xl mx-auto w-full overflow-y-auto">
        {manualRefreshing && (
          <div className={`text-xs text-center py-2 rounded-xl border ${ds.cardFlat} ${ds.muted}`}>
            Sincronizando perfil con el servidor…
          </div>
        )}

        {apiError && (
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs font-semibold text-red-400">
            {apiError}
          </div>
        )}

        {saveMsg && (
          <div className="text-green-400 text-sm font-semibold text-center">{saveMsg}</div>
        )}

        {/* ── Card 1: Personal info ── */}
        <div className={`rounded-2xl border p-6 flex gap-6 items-start ${cardBg}`}>
          <div className={`w-24 h-24 rounded-full border-2 flex items-center justify-center shrink-0 ${avatarBg}`}>
            <FaUserCircle size={64} className={theme === 'dark' ? 'text-gray-400' : 'text-gray-500'} />
          </div>

          <div className="flex flex-col gap-3 flex-1">
            <div className="flex items-start gap-3 flex-wrap">
              <div className="flex-1">
                <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Nombre Completo</span>
                {editing ? (
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => field('name', e.target.value)}
                    placeholder="Nombre completo"
                    className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors w-full ${inputCls}`}
                  />
                ) : (
                  <p className={`text-lg font-extrabold uppercase leading-tight ${valueColor}`}>{profile.name}</p>
                )}
              </div>

              {editing ? (
                <button
                  type="button"
                  onClick={() => field('sexo', formData.sexo === 'Masculino' ? 'Femenino' : 'Masculino')}
                  className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 border-2 border-dashed transition-colors cursor-pointer select-none
                    ${formData.sexo === 'Femenino'
                      ? 'border-pink-400 text-pink-500 bg-pink-50'
                      : 'border-blue-400 text-blue-600 bg-blue-50'}`}
                  title="Clic para cambiar género"
                >
                  {formData.sexo === 'Femenino' ? <FaVenus size={10} /> : <FaMars size={10} />}
                  {formData.sexo}
                </button>
              ) : (
                <span className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${badgeBg}`}>
                  {profile.sexo === 'Femenino' ? <FaVenus size={10} /> : <FaMars size={10} />}
                  {profile.sexo}
                </span>
              )}

              {!editing ? (
                canEditarDatos && (
                  <button
                    onClick={startEdit}
                    title="Editar perfil"
                    className={`p-2 rounded-full border transition-colors hover:scale-105 ${theme === 'dark' ? 'border-gray-600 text-gray-400 hover:text-yellow-400 hover:border-yellow-400' : 'border-gray-300 text-gray-400 hover:text-yellow-600 hover:border-yellow-500'}`}
                  >
                    <FaPencilAlt size={13} />
                  </button>
                )
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={saveEdit}
                    disabled={saving}
                    title="Guardar"
                    className="p-2 rounded-full border border-green-500 text-green-400 hover:bg-green-500/10 transition-colors disabled:opacity-50"
                  >
                    <FaCheck size={13} />
                  </button>
                  <button
                    onClick={cancelEdit}
                    disabled={saving}
                    title="Cancelar"
                    className="p-2 rounded-full border border-red-500 text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                  >
                    <FaTimes size={13} />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 mt-1">
              <FaPhone size={13} className={labelColor} />
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Teléfono</span>
              {editing ? (
                <input
                  type="text"
                  value={formData.telefono}
                  onChange={(e) => field('telefono', e.target.value)}
                  placeholder="XXX XXX XXX"
                  className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors flex-1 ${inputCls}`}
                />
              ) : (
                <span className={`font-bold ml-1 ${valueColor}`}>{profile.telefono || '—'}</span>
              )}
            </div>
          </div>
        </div>

        {/* ── Card 2: Work info ── */}
        <div className={`rounded-2xl border p-6 ${cardBg}`}>
          <div className="grid grid-cols-2 gap-y-4 gap-x-8">
            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Cargo</span>
              <p className={`text-lg font-extrabold uppercase ${valueColor}`}>{profile.cargo}</p>
            </div>
            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Documento ({profile.docType || 'DNI'})</span>
              {editing ? (
                <input
                  type="text"
                  value={formData.docNumber}
                  onChange={(e) => field('docNumber', e.target.value)}
                  placeholder="Número de documento"
                  className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors w-full mt-1 ${inputCls}`}
                />
              ) : (
                <p className={`text-lg font-extrabold ${valueColor}`}>{profile.docNumber || '—'}</p>
              )}
            </div>
            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Correo</span>
              {editing && !isApiEnabled() ? (
                <input
                  type="email"
                  value={formData.correo}
                  onChange={(e) => field('correo', e.target.value)}
                  placeholder="correo@ejemplo.com"
                  className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors w-full mt-1 ${inputCls}`}
                />
              ) : (
                <p className={`font-bold flex items-center gap-2 ${valueColor}`}>
                  <FaEnvelope size={13} className={labelColor} />
                  {profile.correo || '—'}
                </p>
              )}
            </div>
            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Sucursal</span>
              <p className={`font-bold ${valueColor}`}>{profile.sucursal}</p>
            </div>
            <div className="col-span-2">
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>
                {isApiEnabled() ? 'Último Acceso' : 'Fecha de Inicio'}
              </span>
              <p className={`text-lg font-extrabold ${valueColor}`}>{profile.fechaInicio}</p>
            </div>
          </div>
        </div>

        {/* ── Card 3: Permissions (live RBAC 14 modules) ── */}
        <div className={`rounded-2xl border p-6 ${cardBg}`}>
          <div className="flex items-center gap-2 mb-3">
            <FaShieldAlt className={labelColor} />
            <span className={`text-sm font-bold uppercase tracking-widest ${labelColor}`}>
              Permisos Activos ({roleDef?.nombre || profile.cargo})
            </span>
          </div>
          <ul className="list-disc list-inside space-y-1 text-sm">
            {permissionsSummary.map((p) => (
              <li key={p} className={`font-medium ${valueColor}`}>{p}</li>
            ))}
          </ul>
        </div>

        {/* ── Card 4: Access credentials ── */}
        <div className={`rounded-2xl border p-6 ${cardBg}`}>
          <div className="flex items-center gap-2 mb-4">
            <FaKey className={labelColor} />
            <span className={`text-sm font-bold uppercase tracking-widest ${labelColor}`}>Datos de acceso</span>
          </div>

          <div className="grid grid-cols-2 gap-y-4 gap-x-8">
            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Usuario</span>
              {editing && !isApiEnabled() && canEditarAcceso ? (
                <div className="flex items-center gap-2 mt-1">
                  <FaUser size={13} className={labelColor} />
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="Nombre de usuario"
                    className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors flex-1 ${inputCls}`}
                  />
                </div>
              ) : (
                <p className={`font-bold flex items-center gap-2 mt-0.5 ${valueColor}`}>
                  <FaUser size={13} className={labelColor} />
                  {creds.username || profile.correo}
                </p>
              )}
            </div>

            <div>
              <span className={`text-xs uppercase tracking-wider ${labelColor}`}>Contraseña</span>
              {editing && !isApiEnabled() && canEditarAcceso ? (
                <div className="relative mt-1">
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nueva contraseña"
                    className={`px-3 py-1.5 rounded-lg border text-sm outline-none transition-colors w-full pr-8 ${inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((s) => !s)}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 text-xs ${labelColor} hover:text-white transition-colors`}
                  >
                    {showNewPwd ? <FaEyeSlash size={13} /> : <FaEye size={13} />}
                  </button>
                </div>
              ) : (
                <p className={`font-bold font-mono flex items-center gap-2 mt-0.5 ${valueColor}`}>
                  <FaLock size={13} className={labelColor} />
                  {maskPassword(creds.password)}
                </p>
              )}
            </div>
          </div>

          {!editing && (
            <p className={`text-xs mt-4 ${labelColor}`}>
              {isApiEnabled()
                ? 'Las credenciales de acceso están protegidas por Supabase Auth.'
                : 'Usa el lápiz de editar para actualizar tus datos personales o de acceso.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default Perfil;
