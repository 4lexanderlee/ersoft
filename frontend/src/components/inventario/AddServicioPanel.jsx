import React, { useMemo, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useInventario } from '../../context/InventarioContext';
import { useSucursalesQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import { formatCatalogoApiError } from '../../services/catalogoService';
import { FaTimes, FaTags } from 'react-icons/fa';
import { MdFileUpload } from 'react-icons/md';

const MAX_CATEGORIAS = 3;

const DEFAULT_SUCURSALES = [{ id: '1', nombre: 'Sede Principal' }];

const loadFallbackSucursales = () => {
  try {
    return JSON.parse(localStorage.getItem('ersoft_sucursales')) || DEFAULT_SUCURSALES;
  } catch {
    return DEFAULT_SUCURSALES;
  }
};

const AddServicioPanel = ({ onClose, editItem = null, onSaved }) => {
  const { theme } = useTheme();
  const {
    arbolCategorias = [],
    categorias,
    addServicio,
    updateServicio,
  } = useInventario();
  const { verifyPassword, verifyPasswordAsync, user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const sucursalesQuery = useSucursalesQuery();
  const imgRef = useRef(null);

  const apiMode = isApiEnabled();
  const canManageServicios = can('inventario_catalogo', 'GESTIONAR_SERVICIOS');
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');

  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return loadFallbackSucursales();
  }, [apiMode, sucursalesQuery.data]);

  const defaultBranchId = useMemo(() => {
    if (!isGlobalScope && effectiveSucursalId) return String(effectiveSucursalId);
    if (user?.assigned_sucursal_id) return String(user.assigned_sucursal_id);
    return sucursales[0]?.id ? String(sucursales[0].id) : (apiMode ? '' : '1');
  }, [apiMode, effectiveSucursalId, isGlobalScope, sucursales, user?.assigned_sucursal_id]);

  const normCats = (item) => {
    if (!item) return [];
    if (Array.isArray(item.categorias)) return item.categorias;
    if (item.categoria) return [item.categoria];
    return [];
  };

  const [form, setForm] = useState(() =>
    editItem
      ? {
          nombre: editItem.nombre || '',
          codigo: editItem.codigo || '',
          tipo: 'Servicio',
          precio: String(editItem.precio ?? ''),
          costo: editItem.costo !== null && editItem.costo !== undefined ? String(editItem.costo) : '0',
          codigo_afectacion_igv: editItem.codigo_afectacion_igv || '10',
          duracion_estimada_min: editItem.duracion_estimada_min ? String(editItem.duracion_estimada_min) : '',
          familia_id: editItem.familia_id || '',
          categoria_id: editItem.categoria_id || '',
          imagen: editItem.imagen || null,
          imagenUrl:
            typeof editItem.imagen === 'string' && editItem.imagen.startsWith('http')
              ? editItem.imagen
              : '',
          descripcion: editItem.descripcion || '',
          categorias: normCats(editItem),
          sucursalId: editItem.sucursalId || defaultBranchId,
        }
      : {
          nombre: '',
          codigo: '',
          tipo: 'Servicio',
          precio: '',
          costo: '0',
          codigo_afectacion_igv: '10',
          duracion_estimada_min: '',
          familia_id: arbolCategorias[0]?.id || '',
          categoria_id: arbolCategorias[0]?.categorias?.[0]?.id || '',
          imagen: null,
          imagenUrl: '',
          descripcion: '',
          categorias: [],
          sucursalId: defaultBranchId,
        },
  );

  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pwdError, setPwdError] = useState('');

  const selectedFamilia = useMemo(
    () => arbolCategorias.find((f) => String(f.id) === String(form.familia_id)) || null,
    [arbolCategorias, form.familia_id],
  );
  const childCategorias = useMemo(
    () => (selectedFamilia ? selectedFamilia.categorias || [] : []),
    [selectedFamilia],
  );

  const inputCls = theme === 'dark'
    ? 'bg-gray-800 border-gray-600 text-white placeholder-gray-500 focus:border-yellow-500'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400 focus:border-yellow-500';
  const labelCls = theme === 'dark' ? 'text-gray-300' : 'text-gray-700';
  const bg = theme === 'dark' ? 'bg-gray-900' : 'bg-white';
  const text = theme === 'dark' ? 'text-white' : 'text-gray-900';

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleFamiliaIdChange = (e) => {
    const famId = e.target.value;
    const fam = arbolCategorias.find((f) => String(f.id) === String(famId));
    const firstCatId = fam?.categorias?.[0]?.id || '';
    setForm((prev) => ({
      ...prev,
      familia_id: famId,
      categoria_id: firstCatId,
    }));
  };

  const handleImageUrlChange = (e) => {
    const url = e.target.value;
    setForm((prev) => ({
      ...prev,
      imagenUrl: url,
      imagen: url.trim()
        ? url.trim()
        : (prev.imagen && !prev.imagen.startsWith('http') ? prev.imagen : null),
    }));
  };

  const handleImg = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setForm((prev) => ({ ...prev, imagen: reader.result, imagenUrl: '' }));
    reader.readAsDataURL(file);
  };

  const toggleCategoria = (cat) => {
    setForm((prev) => {
      const current = prev.categorias;
      if (current.includes(cat)) return { ...prev, categorias: current.filter((c) => c !== cat) };
      if (current.length >= MAX_CATEGORIAS) return prev;
      return { ...prev, categorias: [...current, cat] };
    });
    setErrors((prev) => {
      const n = { ...prev };
      delete n.categorias;
      return n;
    });
  };

  const validate = () => {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'El nombre es obligatorio';
    if (form.precio === '' || Number.isNaN(parseFloat(form.precio)) || parseFloat(form.precio) < 0) {
      errs.precio = 'Precio inválido';
    }
    return errs;
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!canManageServicios) {
      setApiError('No cuentas con el permiso GESTIONAR_SERVICIOS.');
      return;
    }
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    setApiError('');
    setShowPwdModal(true);
  };

  const handlePwdConfirm = async () => {
    setSaving(true);
    setPwdError('');
    try {
      const authOk = verifyPasswordAsync
        ? await verifyPasswordAsync(pwd)
        : verifyPassword(pwd);
      if (!authOk) {
        setPwdError('Contraseña incorrecta');
        return;
      }

      const payload = {
        ...form,
        unidadMedida: 'ZZ',
        precio: parseFloat(form.precio) || 0,
        costo: canVerCostos ? (parseFloat(form.costo) || 0) : 0,
        sucursalId: form.sucursalId || defaultBranchId || null,
        familia_id: form.familia_id || null,
        categoria_id: form.categoria_id || null,
        codigo_afectacion_igv: form.codigo_afectacion_igv || '10',
        duracion_estimada_min: form.duracion_estimada_min ? Number(form.duracion_estimada_min) : null,
        imagen: form.imagen || form.imagenUrl?.trim() || null,
        categoria: undefined,
      };

      if (editItem) {
        await updateServicio(editItem.id, payload);
      } else {
        await addServicio(payload);
      }
      setShowPwdModal(false);
      onSaved?.();
      onClose();
    } catch (err) {
      setShowPwdModal(false);
      setApiError(formatCatalogoApiError(err, 'No se pudo guardar el servicio.'));
    } finally {
      setSaving(false);
    }
  };

  const chipBase = 'px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer border transition-colors select-none';
  const chipActive = 'bg-yellow-500 border-yellow-500 text-black';
  const chipInactive = theme === 'dark'
    ? 'bg-gray-700 border-gray-600 text-gray-300 hover:border-yellow-500'
    : 'bg-gray-100 border-gray-300 text-gray-600 hover:border-yellow-500';

  return (
    <>
      <div className={`h-full flex flex-col ${bg}`}>
        <div className={`flex items-center justify-between px-5 py-4 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
          <div>
            <h2 className={`font-bold text-base italic ${text}`}>
              {editItem ? 'Editar Servicio' : 'Agregar Servicio'}
            </h2>
            <span className="text-[10px] font-bold text-indigo-400">
              Unidad SUNAT fija: ZZ (Servicio — RN-03, sin Kardex ni lote)
            </span>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-red-400"><FaTimes /></button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {apiError && (
            <div role="alert" className="p-3 rounded-xl border border-red-500/50 bg-red-500/10 text-red-400 text-xs font-semibold">
              {apiError}
            </div>
          )}

          {/* Nombre */}
          <div>
            <label className={`text-xs font-semibold uppercase ${labelCls}`}>Nombre <span className="text-red-500">*</span></label>
            <input
              name="nombre"
              value={form.nombre}
              onChange={handleChange}
              placeholder="ej. Diseño de catálogo"
              className={`w-full mt-1 px-3 py-2 border rounded-full text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls} ${errors.nombre ? 'border-red-500' : ''}`}
            />
            {errors.nombre && <p className="text-red-400 text-xs mt-1">{errors.nombre}</p>}
          </div>

          {/* Sucursal selector (solo alcance global) */}
          {isGlobalScope && (
            <div>
              <label className={`text-xs font-semibold uppercase ${labelCls}`}>
                Sucursal
              </label>
              <select
                name="sucursalId"
                value={form.sucursalId}
                onChange={handleChange}
                className={`w-full mt-1 px-3 py-2 border rounded-full text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls}`}
              >
                {apiMode && <option value="">Global (Todas las sedes)</option>}
                {sucursales.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.nombre || s.nombreComercial}</option>
                ))}
              </select>
            </div>
          )}

          {/* Precio & Afectación IGV */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={`text-xs font-semibold uppercase ${labelCls}`}>Precio Venta <span className="text-red-500">*</span></label>
              <div className="relative mt-1">
                <span className={`absolute left-3 top-1/2 -translate-y-1/2 text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>S/.</span>
                <input
                  name="precio"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.precio}
                  onChange={handleChange}
                  placeholder="0.00"
                  className={`w-full pl-9 pr-3 py-2 border rounded-full text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls} ${errors.precio ? 'border-red-500' : ''}`}
                />
              </div>
              {errors.precio && <p className="text-red-400 text-xs mt-1">{errors.precio}</p>}
            </div>

            <div>
              <label className={`text-xs font-semibold uppercase ${labelCls}`}>Afectación IGV SUNAT</label>
              <select
                name="codigo_afectacion_igv"
                value={form.codigo_afectacion_igv}
                onChange={handleChange}
                className={`w-full mt-1 px-3 py-2 border rounded-full text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls}`}
              >
                <option value="10">10 — Gravado (IGV 18%)</option>
                <option value="20">20 — Exonerado</option>
                <option value="30">30 — Inafecto</option>
              </select>
            </div>
          </div>

          {/* Clasificación: Árbol oficial en modo API / Chips en modo local */}
          {apiMode ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={`text-xs font-semibold uppercase ${labelCls}`}>Familia</label>
                <select
                  value={form.familia_id}
                  onChange={handleFamiliaIdChange}
                  className={`w-full mt-1 px-3 py-2 border rounded-full text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls}`}
                >
                  <option value="">Sin familia</option>
                  {arbolCategorias.map((f) => (
                    <option key={f.id} value={f.id}>{f.nombre}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={`text-xs font-semibold uppercase ${labelCls}`}>Categoría</label>
                <select
                  name="categoria_id"
                  value={form.categoria_id}
                  onChange={handleChange}
                  disabled={!form.familia_id}
                  className={`w-full mt-1 px-3 py-2 border rounded-full text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls}`}
                >
                  <option value="">Sin categoría</option>
                  {childCategorias.map((c) => (
                    <option key={c.id} value={c.id}>{c.nombre}</option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between">
                <label className={`text-xs font-semibold uppercase ${labelCls}`}>Categoría</label>
                <span className={`text-xs ${theme === 'dark' ? 'text-gray-500' : 'text-gray-400'}`}>
                  <FaTags size={10} className="inline mr-1" />
                  {form.categorias.length}/{MAX_CATEGORIAS}
                </span>
              </div>
              {(categorias.servicios || []).length === 0 ? (
                <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-gray-500' : 'text-gray-400'}`}>
                  Sin categorías. Crea categorías de servicio primero.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 mt-2">
                  {(categorias.servicios || []).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategoria(cat)}
                      disabled={!form.categorias.includes(cat) && form.categorias.length >= MAX_CATEGORIAS}
                      className={`${chipBase} ${form.categorias.includes(cat) ? chipActive : chipInactive}
                        disabled:opacity-40 disabled:cursor-not-allowed`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Imagen (solo modo local o referencia visual) */}
          {!apiMode && (
            <div className="space-y-2">
              <label className={`text-xs font-semibold uppercase ${labelCls}`}>
                Imagen del Servicio <span className="text-[10px] font-normal lowercase opacity-80">(opcional)</span>
              </label>
              <div className="flex items-center gap-2">
                <span className={`text-[11px] px-2.5 py-1.5 border rounded-xl font-mono shrink-0 ${theme === 'dark' ? 'bg-gray-800 border-gray-700 text-gray-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                  URL
                </span>
                <input
                  type="url"
                  name="imagenUrl"
                  value={form.imagenUrl || ''}
                  onChange={handleImageUrlChange}
                  placeholder="https://ejemplo.com/imagen.jpg"
                  className={`w-full px-3 py-1.5 border rounded-xl text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${inputCls}`}
                />
              </div>
              <div
                onClick={() => imgRef.current?.click()}
                className={`border-2 border-dashed rounded-xl flex flex-col items-center justify-center py-4 cursor-pointer transition-colors ${
                  theme === 'dark' ? 'border-gray-600 hover:border-gray-400' : 'border-gray-300 hover:border-gray-500'
                }`}
              >
                {form.imagen ? (
                  <div className="flex flex-col items-center gap-1">
                    <img
                      src={form.imagen}
                      alt="preview"
                      className="max-h-24 object-contain rounded-lg shadow-sm"
                      onError={(e) => { e.target.style.display = 'none'; }}
                    />
                    <span className={`text-[10px] ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>
                      Click para cambiar archivo
                    </span>
                  </div>
                ) : (
                  <>
                    <MdFileUpload size={28} className={theme === 'dark' ? 'text-gray-500' : 'text-gray-400'} />
                    <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                      Subir desde explorador de archivos (PNG, JPG)
                    </p>
                  </>
                )}
              </div>
              <input ref={imgRef} type="file" accept="image/*" onChange={handleImg} className="hidden" />
              {form.imagen && (
                <button
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, imagen: null, imagenUrl: '' }))}
                  className="text-xs text-red-400 hover:text-red-300 mt-0.5 inline-block"
                >
                  ✕ Quitar imagen
                </button>
              )}
            </div>
          )}

          {/* Descripción */}
          <div>
            <label className={`text-xs font-semibold uppercase ${labelCls}`}>Descripción del Servicio</label>
            <textarea
              name="descripcion"
              value={form.descripcion}
              onChange={handleChange}
              rows={4}
              placeholder="Detalla qué incluye el servicio..."
              className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 resize-none ${inputCls}`}
            />
          </div>

          <button
            type="submit"
            disabled={saving || !canManageServicios}
            className="w-full py-3 bg-yellow-500 hover:bg-yellow-400 text-black font-bold rounded-full transition-colors disabled:opacity-50"
          >
            {editItem ? 'Guardar Cambios' : 'Agregar Servicio'}
          </button>
        </form>
      </div>

      {/* Password Modal */}
      {showPwdModal && (
        <div className="absolute inset-0 bg-black/60 flex items-center justify-center z-50 p-6">
          <div className={`w-full max-w-xs rounded-2xl shadow-2xl p-6 flex flex-col gap-4 ${theme === 'dark' ? 'bg-gray-800 text-white' : 'bg-white text-gray-900'}`}>
            <h3 className="font-bold text-center">Confirmar con contraseña</h3>
            {pwdError && <p className="text-red-400 text-sm text-center">{pwdError}</p>}
            <input
              type="password"
              value={pwd}
              disabled={saving}
              onChange={(e) => { setPwd(e.target.value); setPwdError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handlePwdConfirm(); }}
              placeholder={isGlobalScope ? 'Contraseña del master' : 'Tu contraseña'}
              autoFocus
              className={`w-full px-4 py-2 border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${inputCls}`}
            />
            <div className="flex gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => { setShowPwdModal(false); setPwd(''); setPwdError(''); }}
                className={`flex-1 py-2 rounded-xl border font-semibold text-sm ${theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handlePwdConfirm}
                className="flex-1 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm disabled:opacity-50"
              >
                {saving ? 'Guardando…' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default AddServicioPanel;
