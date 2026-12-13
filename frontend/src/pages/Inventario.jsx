import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useInventario } from '../context/InventarioContext';
import { useDS } from '../hooks/useDS';
import {
  useProductosQuery,
  useServiciosQuery,
} from '../hooks/useCatalogoQueries';
import { usePermission } from '../hooks/usePermission';
import { isApiEnabled } from '../services/apiClient';
import {
  formatCatalogoApiError,
  formatNullableMoney,
} from '../services/catalogoService';
import { getVariantLabel } from '../utils/variantUtils';
import {
  FaPlus,
  FaEllipsisV,
  FaImage,
  FaBoxOpen,
  FaSearch,
  FaCheckSquare,
  FaTrash,
  FaTh,
  FaTimes,
  FaPowerOff,
  FaExclamationTriangle,
  FaCheckCircle,
} from 'react-icons/fa';
import { MdTune } from 'react-icons/md';
import PageHeader from '../components/ui/PageHeader';
import Btn from '../components/ui/Btn';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import RefreshButton from '../components/ui/RefreshButton';
import PaginationBar from '../components/ui/PaginationBar';

// Panels
import ActionMenuPanel from '../components/inventario/ActionMenuPanel';
import AddProductPanel from '../components/inventario/AddProductPanel';
import AddServicioPanel from '../components/inventario/AddServicioPanel';
import AddCategoriasPanel from '../components/inventario/AddCategoriasPanel';
import ImportDatasetPanel from '../components/inventario/ImportDatasetPanel';
import AlmacenesPanel from '../components/inventario/AlmacenesPanel';

const PAGE_SIZE = 25;

/* ─── Helpers ───────────────────────────────────────────────────── */
const getCats = (item) => {
  if (Array.isArray(item?.categorias) && item.categorias.length > 0) {
    return item.categorias;
  }
  const derived = [item?.categoria, item?.familia].filter(Boolean);
  return [...new Set(derived)];
};

const sortItems = (list, sortBy) => {
  if (!sortBy) return list;
  const arr = [...list];
  if (sortBy === 'demanda') arr.sort((a, b) => (b.ventas_acumuladas || 0) - (a.ventas_acumuladas || 0));
  else if (sortBy === 'az') arr.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || '')));
  else if (sortBy === 'za') arr.sort((a, b) => String(b.nombre || '').localeCompare(String(a.nombre || '')));
  else if (sortBy === 'priceDsc') arr.sort((a, b) => (Number(b.precio) || 0) - (Number(a.precio) || 0));
  else if (sortBy === 'priceAsc') arr.sort((a, b) => (Number(a.precio) || 0) - (Number(b.precio) || 0));
  else if (sortBy === 'stockDsc') arr.sort((a, b) => (Number(b.stock) || 0) - (Number(a.stock) || 0));
  else if (sortBy === 'stockAsc') arr.sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
  return arr;
};

/* ─── Auth Delete Modal ─────────────────────────────────────────── */
const AuthDeleteModal = ({
  theme,
  ds,
  onConfirm,
  onCancel,
  busy = false,
  label = 'este elemento',
}) => {
  const { verifyPassword, verifyPasswordAsync } = useAuth();
  const [pwd, setPwd] = useState('');
  const [err, setErr] = useState('');
  const inputCls = theme === 'dark'
    ? 'bg-gray-800 border-gray-600 text-white placeholder-gray-500'
    : 'bg-gray-50 border-gray-300 text-gray-900 placeholder-gray-400';

  const handleConfirm = async () => {
    const ok = verifyPasswordAsync
      ? await verifyPasswordAsync(pwd)
      : verifyPassword(pwd);
    if (!ok) {
      setErr('Contraseña incorrecta');
      return;
    }
    await onConfirm();
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
        <div>
          <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-3">
            <span className="text-2xl">🗑️</span>
          </div>
          <h3 className={`font-bold text-lg ${ds.text}`}>Eliminar</h3>
          <p className={`text-sm mt-1 ${ds.muted}`}>
            Confirma con tu contraseña para eliminar <strong>{label}</strong>.
          </p>
        </div>
        {err && <p className="text-red-400 text-sm">{err}</p>}
        <input
          type="password"
          value={pwd}
          disabled={busy}
          onChange={(e) => { setPwd(e.target.value); setErr(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleConfirm(); }}
          placeholder="Contraseña"
          autoFocus
          className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-red-500 ${inputCls}`}
        />
        <div className="flex gap-3">
          <Btn variant="secondary" fullWidth onClick={onCancel} disabled={busy}>
            Cancelar
          </Btn>
          <Btn variant="danger" fullWidth onClick={handleConfirm} disabled={busy}>
            {busy ? 'Eliminando…' : 'Eliminar'}
          </Btn>
        </div>
      </Card>
    </div>
  );
};

/* ─── Category Chips ────────────────────────────────────────────── */
const CatChips = ({ item, ds }) => {
  const cats = getCats(item);
  if (cats.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1 justify-center">
      {cats.map((cat) => (
        <span
          key={cat}
          className={`text-xs px-2 py-0.5 rounded-full ${ds.isDark ? 'bg-gray-700 text-gray-400' : 'bg-gray-100 text-gray-500'}`}
        >
          {cat}
        </span>
      ))}
    </div>
  );
};

/* ─── Variants Modal (Inspect Variant Stock & Masked Costs) ─────── */
const VariantsInspectionModal = ({ product, onClose, canVerCostos, theme, ds }) => {
  if (!product) return null;
  const variantes = product.variantes || [];

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <div className={`w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[85vh] ${theme === 'dark' ? 'bg-gray-900 border border-gray-700 text-white' : 'bg-white border border-gray-200 text-gray-900'}`}>
        <div className={`flex items-center justify-between p-4 border-b ${theme === 'dark' ? 'border-gray-800 bg-gray-850' : 'border-gray-200 bg-gray-50'}`}>
          <div className="flex items-center gap-2">
            <FaTh className="text-yellow-500" size={16} />
            <div>
              <h3 className="font-bold text-base">{product.nombre}</h3>
              <p className="text-xs text-gray-500">
                Matriz de {variantes.length} Variantes | Stock total: {product.stock} {product.unidadMedida || 'NIU'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-red-400 p-1">
            <FaTimes size={16} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          <table className="w-full text-xs">
            <thead className={theme === 'dark' ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-700'}>
              <tr>
                <th className="py-2 px-3 text-left">Variante / Atributos</th>
                <th className="py-2 px-3 text-left">SKU Hijo</th>
                <th className="py-2 px-3 text-left">Cód. Barras</th>
                <th className="py-2 px-3 text-right">Costo</th>
                <th className="py-2 px-3 text-right">Precio Venta</th>
                <th className="py-2 px-3 text-right">Stock</th>
              </tr>
            </thead>
            <tbody>
              {variantes.map((v) => (
                <tr key={v.id} className={`border-t ${theme === 'dark' ? 'border-gray-800 hover:bg-gray-800/40' : 'border-gray-200 hover:bg-gray-50'}`}>
                  <td className="py-2 px-3 font-bold">
                    <Badge color="yellow" size="sm">
                      {getVariantLabel(v)}
                    </Badge>
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-gray-500">{v.sku || '—'}</td>
                  <td className="py-2 px-3 font-mono text-[11px] text-gray-500">{v.barcode || '—'}</td>
                  <td className="py-2 px-3 text-right font-medium text-gray-400">
                    {canVerCostos ? formatNullableMoney(v.costo) : 'Restringido'}
                  </td>
                  <td className="py-2 px-3 text-right font-semibold text-green-500">
                    S/. {Number(v.precio ?? product.precio ?? 0).toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right font-bold text-yellow-500">
                    {v.stock} {product.unidadMedida || 'unid'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="p-3 border-t border-gray-200 dark:border-gray-800 flex justify-end">
          <Btn variant="secondary" size="sm" onClick={onClose}>Cerrar</Btn>
        </div>
      </div>
    </div>
  );
};

/* ─── Product Card ─────────────────────────────────────────────── */
const ProductCard = ({
  item,
  onEdit,
  onDelete,
  onToggleEstado,
  onInspectVariants,
  canEdit,
  canDelete,
  canVerCostos,
  apiMode,
  selectMode,
  isSelected,
  toggleSelect,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const ds = useDS();
  const hasVariants = item.variantes && item.variantes.length > 0;
  const isDecimal = item.permite_decimales;
  const isActive = item.activo !== false;

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <Card
      className={`flex flex-col gap-2 relative transition-all cursor-${selectMode ? 'pointer' : 'default'} ${
        !isActive ? 'opacity-65' : ''
      } ${
        selectMode && isSelected
          ? 'ring-2 ring-yellow-500/70 border-yellow-500/50'
          : 'hover:border-yellow-500/30'
      }`}
      padding="sm"
      onClick={selectMode ? () => toggleSelect(item.id) : undefined}
    >
      {selectMode && (
        <div className={`absolute top-2 left-2 z-10 w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'bg-yellow-500 border-yellow-500'
            : ds.isDark ? 'border-gray-500 bg-gray-800' : 'border-gray-400 bg-white'
        }`}>
          {isSelected && <span className="text-black text-xs font-bold">✓</span>}
        </div>
      )}

      {!selectMode && (canEdit || canDelete) && (
        <div ref={menuRef} className="absolute top-2 right-2 z-10">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen); }}
            className={`p-1.5 rounded-lg hover:bg-black/10 transition-colors ${ds.iconColor}`}
          >
            <FaEllipsisV size={13} />
          </button>
          {menuOpen && (
            <div className={`absolute right-0 top-8 w-36 rounded-xl border shadow-xl z-20 py-1 ${ds.dropBg}`}>
              {canEdit && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onEdit(); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:bg-blue-500/10 text-blue-500 transition-colors"
                >
                  ✏️ Editar
                </button>
              )}
              {apiMode && canDelete && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onToggleEstado(); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:bg-amber-500/10 text-amber-500 transition-colors"
                >
                  <FaPowerOff size={11} /> {isActive ? 'Desactivar' : 'Reactivar'}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onDelete(); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:bg-red-500/10 text-red-500 transition-colors"
                >
                  🗑️ Eliminar
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between pr-7 gap-1">
        {!isActive ? (
          <Badge color="gray" size="sm">INACTIVO</Badge>
        ) : (
          <span className="text-[10px] font-bold text-amber-500 flex items-center gap-1">
            🔥 {item.ventas_acumuladas || 0} vtas
          </span>
        )}
        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
          ds.isDark ? 'bg-gray-700 text-gray-300' : 'bg-gray-100 text-gray-700'
        }`}>
          {item.unidadMedida || 'NIU'}
        </span>
      </div>

      <p className={`text-xs font-bold uppercase tracking-wide truncate ${ds.text}`} title={item.nombre}>
        {item.nombre}
      </p>

      <div className={`w-full aspect-square rounded-xl flex items-center justify-center overflow-hidden ${
        ds.isDark ? 'bg-gray-700' : 'bg-gray-100'
      }`}>
        {item.imagen ? (
          <img src={item.imagen} alt={item.nombre} className="w-full h-full object-contain" />
        ) : (
          <FaImage size={36} className={ds.subtle} />
        )}
      </div>

      <p className={`text-sm text-center font-bold ${ds.muted}`}>
        S/. {Number(item.precio || 0).toFixed(2)}
      </p>

      {canVerCostos && (
        <p className={`text-[11px] text-center ${ds.subtle}`}>
          Costo: {formatNullableMoney(item.costoPromedio ?? item.costo, { placeholder: '—' })}
        </p>
      )}

      <p className={`text-xs text-center font-semibold ${
        (item.stock ?? 0) <= 0 ? 'text-red-400' : (item.stock ?? 0) <= 5 ? 'text-amber-400' : 'text-green-400'
      }`}>
        Stock: {isDecimal ? Number(item.stock || 0).toFixed(3) : (item.stock ?? 'N/A')} {item.unidadMedida || ''}
      </p>

      {hasVariants && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onInspectVariants(item); }}
          className="w-full py-1 px-2 rounded-lg bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 text-[11px] font-bold flex items-center justify-center gap-1 transition-colors"
        >
          <FaTh size={10} /> {item.variantes.length} Variantes ▼
        </button>
      )}

      <CatChips item={item} ds={ds} />
    </Card>
  );
};

/* ─── Servicio Card ─────────────────────────────────────────────── */
const ServicioCard = ({
  item,
  onEdit,
  onDelete,
  onToggleEstado,
  canManageServicios,
  apiMode,
  selectMode,
  isSelected,
  toggleSelect,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const ds = useDS();
  const isActive = item.activo !== false;

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <Card
      className={`flex flex-col gap-2 relative transition-all cursor-${selectMode ? 'pointer' : 'default'} ${
        !isActive ? 'opacity-65' : ''
      } ${
        selectMode && isSelected
          ? 'ring-2 ring-yellow-500/70 border-yellow-500/50'
          : 'hover:border-yellow-500/30'
      }`}
      padding="sm"
      onClick={selectMode ? () => toggleSelect(item.id) : undefined}
    >
      {selectMode && (
        <div className={`absolute top-2 left-2 z-10 w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'bg-yellow-500 border-yellow-500'
            : ds.isDark ? 'border-gray-500 bg-gray-800' : 'border-gray-400 bg-white'
        }`}>
          {isSelected && <span className="text-black text-xs font-bold">✓</span>}
        </div>
      )}

      {!selectMode && canManageServicios && (
        <div ref={menuRef} className="absolute top-2 right-2 z-10">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen); }}
            className={`p-1.5 rounded-lg hover:bg-black/10 ${ds.iconColor}`}
          >
            <FaEllipsisV size={13} />
          </button>
          {menuOpen && (
            <div className={`absolute right-0 top-8 w-36 rounded-xl border shadow-xl z-20 py-1 ${ds.dropBg}`}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onEdit(); }}
                className="w-full text-left px-4 py-2 text-xs font-semibold text-blue-500 hover:bg-blue-500/10"
              >
                ✏️ Editar
              </button>
              {apiMode && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onToggleEstado(); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold flex items-center gap-2 text-amber-500 hover:bg-amber-500/10"
                >
                  <FaPowerOff size={11} /> {isActive ? 'Desactivar' : 'Reactivar'}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onDelete(); }}
                className="w-full text-left px-4 py-2 text-xs font-semibold text-red-500 hover:bg-red-500/10"
              >
                🗑️ Eliminar
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between pr-7">
        {!isActive ? (
          <Badge color="gray" size="sm">INACTIVO</Badge>
        ) : (
          <span className="text-[10px] font-bold text-amber-500">
            🔥 {item.ventas_acumuladas || 0} vtas
          </span>
        )}
        <span className="text-[10px] font-bold text-indigo-400 bg-indigo-500/10 px-1.5 py-0.5 rounded">
          SERVICIO (ZZ)
        </span>
      </div>

      <p className={`text-xs font-bold uppercase tracking-wide truncate ${ds.text}`}>{item.nombre}</p>

      {item.imagen ? (
        <img src={item.imagen} alt={item.nombre} className="w-full aspect-square rounded-xl object-contain" />
      ) : (
        <div className={`w-full aspect-square rounded-xl flex items-center justify-center ${ds.isDark ? 'bg-gray-700' : 'bg-gray-100'}`}>
          <FaImage size={36} className={ds.subtle} />
        </div>
      )}

      <p className={`text-sm text-center font-bold ${ds.muted}`}>
        S/. {Number(item.precio || 0).toFixed(2)}
      </p>
      {item.descripcion && (
        <p className={`text-xs text-center line-clamp-2 ${ds.subtle}`}>{item.descripcion}</p>
      )}
      <CatChips item={item} ds={ds} />
    </Card>
  );
};

/* ─── Filter Panel ──────────────────────────────────────────────── */
const FilterPanel = ({
  onClose,
  sortBy,
  onChangeSort,
  selectedCats,
  onChangeSelectedCats,
  categorias,
  arbolCategorias,
  selectedFamiliaId,
  onChangeFamiliaId,
  selectedCategoriaId,
  onChangeCategoriaId,
  apiMode,
  theme,
  activeTab,
  lotes,
  selectedLote,
  onChangeSelectedLote,
  almacenes,
  selectedWarehouse,
  onChangeSelectedWarehouse,
  isGlobalScope,
  effectiveSucursalId,
}) => {
  const panelRef = useRef(null);
  useEffect(() => {
    const handler = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  const bg = theme === 'dark'
    ? 'bg-gray-800 border-gray-700 text-white'
    : 'bg-white border-gray-200 text-gray-800';
  const sorts = [
    { label: 'Todos', val: '' },
    { label: '🔥 Demanda (Más Vendidos)', val: 'demanda' },
    { label: 'A - Z', val: 'az' },
    { label: 'Z - A', val: 'za' },
    { label: 'S/. Mayor - Menor', val: 'priceDsc' },
    { label: 'S/. Menor - Mayor', val: 'priceAsc' },
    { label: 'Stock mayor - menor', val: 'stockDsc' },
    { label: 'Stock menor - mayor', val: 'stockAsc' },
  ];

  const toggleCat = (cat) =>
    onChangeSelectedCats(
      selectedCats.includes(cat)
        ? selectedCats.filter((c) => c !== cat)
        : [...selectedCats, cat],
    );

  const allowedAlmacenes = (almacenes || []).filter(
    (w) => isGlobalScope || String(w.sucursalId) === String(effectiveSucursalId || '1'),
  );
  const allowedWarehouseIds = allowedAlmacenes.map((w) => String(w.id));
  const filteredLotes = selectedWarehouse
    ? (lotes || []).filter((l) => String(l.almacenId) === String(selectedWarehouse))
    : (lotes || []).filter((l) => isGlobalScope || allowedWarehouseIds.includes(String(l.almacenId)));

  const currentFamilia = (arbolCategorias || []).find(
    (f) => String(f.id) === String(selectedFamiliaId),
  );
  const childCategorias = currentFamilia ? currentFamilia.categorias || [] : [];

  return (
    <div ref={panelRef} className={`absolute top-full right-0 mt-1 w-72 rounded-2xl border shadow-2xl z-30 p-4 ${bg}`}>
      <span className="block text-xs font-bold uppercase tracking-wider mb-2 text-yellow-500">
        Ordenar y Filtrar
      </span>
      <div className="space-y-1">
        {sorts.map((s) => (
          <label key={s.val} className="flex items-center justify-between py-1 cursor-pointer">
            <span className="text-xs">{s.label}</span>
            <input
              type="radio"
              name="sort"
              checked={sortBy === s.val}
              onChange={() => onChangeSort(s.val)}
              className="accent-yellow-500"
            />
          </label>
        ))}
      </div>

      {apiMode ? (
        <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-2">
          <div>
            <label className="block font-semibold text-xs mb-1">Familia</label>
            <select
              value={selectedFamiliaId}
              onChange={(e) => {
                onChangeFamiliaId(e.target.value);
                onChangeCategoriaId('');
              }}
              className={`w-full text-xs px-2 py-1.5 border rounded-lg ${theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'} outline-none`}
            >
              <option value="">Todas las familias</option>
              {(arbolCategorias || []).map((f) => (
                <option key={f.id} value={f.id}>{f.nombre}</option>
              ))}
            </select>
          </div>
          {childCategorias.length > 0 && (
            <div>
              <label className="block font-semibold text-xs mb-1">Categoría</label>
              <select
                value={selectedCategoriaId}
                onChange={(e) => onChangeCategoriaId(e.target.value)}
                className={`w-full text-xs px-2 py-1.5 border rounded-lg ${theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'} outline-none`}
              >
                <option value="">Todas las categorías</option>
                {childCategorias.map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      ) : (
        categorias.length > 0 && (
          <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700">
            <label className="flex items-center justify-between font-semibold text-xs mb-2">
              Categorías
              <input
                type="checkbox"
                checked={selectedCats.length === 0}
                onChange={() => onChangeSelectedCats([])}
                className="accent-yellow-500"
              />
            </label>
            <div className="max-h-36 overflow-y-auto space-y-0.5">
              {categorias.map((cat) => (
                <label key={cat} className="flex items-center justify-between py-0.5 cursor-pointer">
                  <span className={`text-xs ml-2 ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-600'}`}>{cat}</span>
                  <input
                    type="checkbox"
                    checked={selectedCats.includes(cat)}
                    onChange={() => toggleCat(cat)}
                    className="accent-yellow-500"
                  />
                </label>
              ))}
            </div>
          </div>
        )
      )}

      {activeTab === 'productos' && allowedAlmacenes.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700">
          <label className="flex items-center justify-between font-semibold text-xs mb-1.5">
            Almacén
          </label>
          <select
            value={selectedWarehouse}
            onChange={(e) => {
              onChangeSelectedWarehouse(e.target.value);
              onChangeSelectedLote('');
            }}
            className={`w-full text-xs px-2 py-1.5 border rounded-lg ${theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'} outline-none`}
          >
            <option value="">Todos los almacenes</option>
            {allowedAlmacenes.map((w) => (
              <option key={w.id} value={w.id}>{w.nombre}</option>
            ))}
          </select>
        </div>
      )}

      {activeTab === 'productos' && filteredLotes && filteredLotes.length > 0 && (
        <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700">
          <label className="flex items-center justify-between font-semibold text-xs mb-1.5">
            Lote
          </label>
          <select
            value={selectedLote}
            onChange={(e) => onChangeSelectedLote(e.target.value)}
            className={`w-full text-xs px-2 py-1.5 border rounded-lg ${theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'} outline-none`}
          >
            <option value="">Todos los lotes</option>
            {filteredLotes.map((l) => (
              <option key={l.id} value={l.id}>{l.nombre}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

/* ─── Main Inventario Page ──────────────────────────────────────── */
const Inventario = () => {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const { seccion } = useParams();
  const ds = useDS();
  const { verifyPassword, verifyPasswordAsync } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const {
    productos,
    toggleProductoEstado,
    deleteProducto,
    servicios,
    toggleServicioEstado,
    deleteServicio,
    loteActivo,
    arbolCategorias = [],
    lotes,
    almacenes,
    refreshData,
  } = useInventario();

  const apiMode = isApiEnabled();
  const canVerProductos = can('inventario_catalogo', 'VER_PRODUCTOS');
  const canCrearProducto = can('inventario_catalogo', 'CREAR_PRODUCTO');
  const canEditarProducto = can('inventario_catalogo', 'EDITAR_PRODUCTO');
  const canEliminarProducto = can('inventario_catalogo', 'ELIMINAR_PRODUCTO');
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');
  const canGestionarServicios = can('inventario_catalogo', 'GESTIONAR_SERVICIOS');

  // Navigation & slide panel derived from route without setState inside useEffect
  const [lastTab, setLastTab] = useState('productos');
  const [menuOpen, setMenuOpen] = useState(false);
  const [editItem, setEditItem] = useState(null);

  const activeTab =
    seccion === 'servicios' || seccion === 'nuevo-servicio'
      ? 'servicios'
      : seccion === 'productos' || seccion === 'nuevo-producto'
        ? 'productos'
        : lastTab;

  const panel = menuOpen
    ? 'menu'
    : seccion === 'almacenes'
      ? 'almacenes'
      : seccion === 'categorias' || seccion === 'arbol-categorias'
        ? 'cats'
        : seccion === 'importar'
          ? 'importar'
          : seccion === 'nuevo-producto'
            ? 'add'
            : seccion === 'nuevo-servicio'
              ? 'addServicio'
              : null;

  // Pagination & Filters state (25 per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [sortBy, setSortBy] = useState('');
  const [selectedCats, setSelectedCats] = useState([]);
  const [selectedFamiliaId, setSelectedFamiliaId] = useState('');
  const [selectedCategoriaId, setSelectedCategoriaId] = useState('');
  const [searchText, setSearchText] = useState('');
  const [selectedLote, setSelectedLote] = useState('');
  const [selectedWarehouse, setSelectedWarehouse] = useState('');

  const [noLoteAlert, setNoLoteAlert] = useState(false);
  const [inspectingProduct, setInspectingProduct] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [conflictDeactivateTarget, setConflictDeactivateTarget] = useState(null);
  const [syncBanner, setSyncBanner] = useState(null);
  const [actionAlert, setActionAlert] = useState(null);

  // Bulk selection state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkPwd, setBulkPwd] = useState('');
  const [bulkPwdError, setBulkPwdError] = useState('');

  // Server-side paginated TanStack Queries (limit = 25, keepPreviousData)
  const productosQueryParams = useMemo(
    () => ({
      q: searchText.trim() || undefined,
      familia_id: selectedFamiliaId || undefined,
      categoria_id: selectedCategoriaId || undefined,
      almacen_id: selectedWarehouse || undefined,
      lote_id: selectedLote || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    }),
    [
      currentPage,
      searchText,
      selectedCategoriaId,
      selectedFamiliaId,
      selectedLote,
      selectedWarehouse,
    ],
  );

  const serviciosQueryParams = useMemo(
    () => ({
      q: searchText.trim() || undefined,
      familia_id: selectedFamiliaId || undefined,
      categoria_id: selectedCategoriaId || undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    }),
    [currentPage, searchText, selectedCategoriaId, selectedFamiliaId],
  );

  const productosPageQuery = useProductosQuery(productosQueryParams, {
    enabled: canVerProductos,
  });
  const serviciosPageQuery = useServiciosQuery(serviciosQueryParams);

  // Offline filtering fallback (when VITE_API_URL is empty)
  const allowedWarehouseIds = useMemo(
    () =>
      (almacenes || [])
        .filter((w) => isGlobalScope || String(w.sucursalId) === String(effectiveSucursalId || '1'))
        .map((w) => String(w.id)),
    [almacenes, effectiveSucursalId, isGlobalScope],
  );
  const allowedLoteIds = useMemo(
    () =>
      (lotes || [])
        .filter((l) => isGlobalScope || allowedWarehouseIds.includes(String(l.almacenId)))
        .map((l) => String(l.id)),
    [allowedWarehouseIds, isGlobalScope, lotes],
  );

  const localMyProductos = useMemo(
    () =>
      productos.filter(
        (p) => isGlobalScope || allowedLoteIds.includes(String(p.loteId)),
      ),
    [allowedLoteIds, isGlobalScope, productos],
  );
  const localMyServicios = useMemo(
    () =>
      servicios.filter(
        (s) => isGlobalScope || String(s.sucursalId) === String(effectiveSucursalId || '1'),
      ),
    [effectiveSucursalId, isGlobalScope, servicios],
  );

  const applyLocalFilters = (items, isProdTab) => {
    let arr = [...items];
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      arr = arr.filter(
        (i) =>
          String(i.nombre || '').toLowerCase().includes(q)
          || (i.codigoBarras && String(i.codigoBarras).toLowerCase().includes(q))
          || (i.sku && String(i.sku).toLowerCase().includes(q))
          || (i.familia && i.familia.toLowerCase().includes(q))
          || (i.categoria && i.categoria.toLowerCase().includes(q)),
      );
    }
    if (selectedCats.length > 0) {
      arr = arr.filter((i) => {
        const cats = getCats(i);
        return (
          cats.some((c) => selectedCats.includes(c))
          || selectedCats.includes(i.familia)
          || selectedCats.includes(i.categoria)
          || selectedCats.includes(i.subcategoria)
        );
      });
    }
    if (selectedLote && isProdTab) {
      arr = arr.filter((i) => String(i.loteId) === String(selectedLote));
    }
    if (selectedWarehouse && isProdTab) {
      arr = arr.filter((i) => {
        const lote = lotes.find((l) => String(l.id) === String(i.loteId));
        return lote && String(lote.almacenId) === String(selectedWarehouse);
      });
    }
    return sortItems(arr, sortBy);
  };

  const localFilteredProductos = applyLocalFilters(localMyProductos, true);
  const localFilteredServicios = applyLocalFilters(localMyServicios, false);

  // Unified items + total count for API vs Local mode
  const totalProductosCount = apiMode
    ? Number(productosPageQuery.data?.total ?? 0)
    : localFilteredProductos.length;
  const totalProductPages = Math.max(1, Math.ceil(totalProductosCount / PAGE_SIZE));
  const safeProductPage = Math.min(Math.max(1, currentPage), totalProductPages);

  const paginatedProductos = useMemo(() => {
    if (apiMode) {
      return sortItems(productosPageQuery.data?.items ?? [], sortBy);
    }
    const start = (safeProductPage - 1) * PAGE_SIZE;
    return localFilteredProductos.slice(start, start + PAGE_SIZE);
  }, [apiMode, localFilteredProductos, productosPageQuery.data, safeProductPage, sortBy]);

  const totalServiciosCount = apiMode
    ? Number(serviciosPageQuery.data?.total ?? 0)
    : localFilteredServicios.length;
  const totalServicioPages = Math.max(1, Math.ceil(totalServiciosCount / PAGE_SIZE));
  const safeServicioPage = Math.min(Math.max(1, currentPage), totalServicioPages);

  const paginatedServicios = useMemo(() => {
    if (apiMode) {
      return sortItems(serviciosPageQuery.data?.items ?? [], sortBy);
    }
    const start = (safeServicioPage - 1) * PAGE_SIZE;
    return localFilteredServicios.slice(start, start + PAGE_SIZE);
  }, [apiMode, localFilteredServicios, safeServicioPage, serviciosPageQuery.data, sortBy]);

  const allProductCats = [...new Set(localMyProductos.flatMap((p) => getCats(p)))];
  const allServicioCats = [...new Set(localMyServicios.flatMap((s) => getCats(s)))];

  // Explicit RefreshButton handler (sync banner ONLY on manual click)
  const handleManualRefresh = async () => {
    setActionAlert(null);
    try {
      if (apiMode) {
        await Promise.all([
          refreshData(),
          canVerProductos ? productosPageQuery.refetch() : Promise.resolve(),
          serviciosPageQuery.refetch(),
        ]);
        setSyncBanner('Catálogo sincronizado con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } else {
        await refreshData();
      }
    } catch (err) {
      setActionAlert(formatCatalogoApiError(err, 'No se pudo refrescar el catálogo.'));
    }
  };

  const handlePlusClick = () => {
    setEditItem(null);
    setMenuOpen(true);
  };

  const handleClosePanel = () => {
    setMenuOpen(false);
    setEditItem(null);
    navigate(`/inventario/${activeTab}`);
  };

  const handleTabClick = (tabKey) => {
    setLastTab(tabKey);
    setMenuOpen(false);
    setSearchText('');
    setCurrentPage(1);
    setSelectMode(false);
    setSelectedIds([]);
    navigate(`/inventario/${tabKey}`);
  };

  const handleMenuSelect = (key) => {
    setMenuOpen(false);
    if (key === 'add') {
      if (activeTab === 'productos' && !apiMode && !loteActivo) {
        setNoLoteAlert(true);
        return;
      }
      const route =
        activeTab === 'servicios'
          ? '/inventario/nuevo-servicio'
          : '/inventario/nuevo-producto';
      navigate(route);
    } else if (key === 'categorias') {
      navigate('/inventario/categorias');
    } else if (key === 'importar') {
      navigate('/inventario/importar');
    } else if (key === 'almacenes') {
      navigate('/inventario/almacenes');
    }
  };

  const handleToggleEstado = async (type, item) => {
    setActionAlert(null);
    try {
      const nextState = item.activo === false;
      if (type === 'producto') {
        await toggleProductoEstado(item.id, nextState);
      } else {
        await toggleServicioEstado(item.id, nextState);
      }
    } catch (err) {
      setActionAlert(
        formatCatalogoApiError(err, 'No se pudo cambiar el estado del registro.'),
      );
    }
  };

  const handleConfirmSingleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setActionAlert(null);
    try {
      if (deleteTarget.type === 'producto') {
        await deleteProducto(deleteTarget.id);
      } else {
        await deleteServicio(deleteTarget.id);
      }
      setDeleteTarget(null);
    } catch (err) {
      const targetSnapshot = deleteTarget;
      setDeleteTarget(null);
      if (err?.status === 409 && targetSnapshot.type === 'producto') {
        setConflictDeactivateTarget({
          ...targetSnapshot,
          reason: formatCatalogoApiError(
            err,
            'El producto posee movimientos históricos o existencias y no puede borrarse físicamente.',
          ),
        });
      } else {
        setActionAlert(
          formatCatalogoApiError(err, 'No se pudo eliminar el elemento.'),
        );
      }
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleConfirmConflictDeactivate = async () => {
    if (!conflictDeactivateTarget) return;
    setDeleteBusy(true);
    try {
      await toggleProductoEstado(conflictDeactivateTarget.id, false);
      setConflictDeactivateTarget(null);
    } catch (err) {
      setActionAlert(
        formatCatalogoApiError(err, 'No se pudo desactivar el producto.'),
      );
      setConflictDeactivateTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  // Bulk selection helpers (operates over current page in API mode or filtered list offline)
  const selectableIds =
    activeTab === 'productos'
      ? (apiMode ? paginatedProductos : localFilteredProductos).map((p) => p.id)
      : (apiMode ? paginatedServicios : localFilteredServicios).map((s) => s.id);

  const enterSelectMode = () => {
    setSelectedIds(selectableIds);
    setSelectMode(true);
  };
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };
  const toggleSelect = (id) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  const selectAll = () => setSelectedIds(selectableIds);
  const deselectAll = () => setSelectedIds([]);

  const openBulkDeleteModal = () => {
    setBulkPwd('');
    setBulkPwdError('');
    setShowBulkModal(true);
  };
  const handleBulkDelete = async () => {
    const ok = verifyPasswordAsync
      ? await verifyPasswordAsync(bulkPwd)
      : verifyPassword(bulkPwd);
    if (!ok) {
      setBulkPwdError('Contraseña incorrecta');
      return;
    }

    setDeleteBusy(true);
    setActionAlert(null);
    let deactivatedFallbackCount = 0;
    try {
      for (const id of selectedIds) {
        try {
          if (activeTab === 'productos') {
            await deleteProducto(id);
          } else {
            await deleteServicio(id);
          }
        } catch (err) {
          if (err?.status === 409 && activeTab === 'productos') {
            await toggleProductoEstado(id, false);
            deactivatedFallbackCount += 1;
          } else {
            throw err;
          }
        }
      }
      if (deactivatedFallbackCount > 0) {
        setActionAlert(
          `${deactivatedFallbackCount} producto(s) con historial contable fueron desactivados lógicamente en lugar de eliminarse.`,
        );
      }
      setShowBulkModal(false);
      exitSelectMode();
    } catch (err) {
      setActionAlert(
        formatCatalogoApiError(err, 'No se pudieron eliminar todos los elementos seleccionados.'),
      );
      setShowBulkModal(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  const isPanelOpen = panel !== null;
  const tabBarBg = 'bg-[#1a1a1a]';

  const panelContent = () => {
    if (panel === 'menu') {
      return (
        <ActionMenuPanel
          onClose={handleClosePanel}
          onSelect={handleMenuSelect}
          activeTab={activeTab}
        />
      );
    }
    if (panel === 'add') {
      return (
        <AddProductPanel
          key={editItem?.id || 'new-prod'}
          onClose={handleClosePanel}
          editItem={editItem}
        />
      );
    }
    if (panel === 'addServicio') {
      return (
        <AddServicioPanel
          key={editItem?.id || 'new-serv'}
          onClose={handleClosePanel}
          editItem={editItem}
        />
      );
    }
    if (panel === 'cats') return <AddCategoriasPanel onClose={handleClosePanel} />;
    if (panel === 'importar') return <ImportDatasetPanel onClose={handleClosePanel} />;
    if (panel === 'almacenes') return <AlmacenesPanel onClose={handleClosePanel} />;
    return null;
  };

  return (
    <div className={`flex flex-col flex-1 -m-6 relative overflow-hidden ${ds.pageBg}`}>
      {/* Header */}
      <PageHeader
        onBack={() => navigate('/principal')}
        right={<RefreshButton onRefresh={handleManualRefresh} />}
      />

      {syncBanner && (
        <div
          role="status"
          className="mx-5 mt-2 px-4 py-2 rounded-xl border border-green-500/40 bg-green-500/10 text-green-500 text-xs font-semibold flex items-center gap-2"
        >
          <FaCheckCircle />
          <span>{syncBanner}</span>
        </div>
      )}

      {actionAlert && (
        <div
          role="alert"
          className="mx-5 mt-2 px-4 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <FaExclamationTriangle />
            <span>{actionAlert}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionAlert(null)}
            className="text-amber-300 hover:text-white font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Area */}
      <div className="flex flex-1 overflow-hidden">
        <div className={`flex-1 flex flex-col overflow-hidden transition-all ${isPanelOpen ? 'w-1/2' : 'w-full'}`}>
          {/* Navigation Tab Bar */}
          <div className={`flex items-center ${tabBarBg}`}>
            <button
              type="button"
              onClick={() => handleTabClick('productos')}
              className={`flex-1 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider transition-colors relative ${
                activeTab === 'productos'
                  ? 'text-white underline underline-offset-4'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Catálogo de Ítems ({totalProductosCount})
            </button>
            <button
              type="button"
              onClick={() => handleTabClick('servicios')}
              className={`flex-1 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider transition-colors ${
                activeTab === 'servicios'
                  ? 'text-white underline underline-offset-4'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              Servicios ({totalServiciosCount})
            </button>

            <div className="relative px-4">
              <button
                type="button"
                onClick={() => setShowFilters(!showFilters)}
                className="p-2 text-white hover:text-yellow-400 transition-colors"
                title="Filtros y orden"
              >
                <MdTune size={22} />
              </button>
              {showFilters && (
                <FilterPanel
                  onClose={() => setShowFilters(false)}
                  sortBy={sortBy}
                  onChangeSort={(val) => { setSortBy(val); setCurrentPage(1); }}
                  selectedCats={selectedCats}
                  onChangeSelectedCats={(val) => { setSelectedCats(val); setCurrentPage(1); }}
                  categorias={activeTab === 'productos' ? allProductCats : allServicioCats}
                  arbolCategorias={arbolCategorias}
                  selectedFamiliaId={selectedFamiliaId}
                  onChangeFamiliaId={(val) => { setSelectedFamiliaId(val); setCurrentPage(1); }}
                  selectedCategoriaId={selectedCategoriaId}
                  onChangeCategoriaId={(val) => { setSelectedCategoriaId(val); setCurrentPage(1); }}
                  apiMode={apiMode}
                  theme={theme}
                  activeTab={activeTab}
                  lotes={lotes}
                  selectedLote={selectedLote}
                  onChangeSelectedLote={(val) => { setSelectedLote(val); setCurrentPage(1); }}
                  almacenes={almacenes}
                  selectedWarehouse={selectedWarehouse}
                  onChangeSelectedWarehouse={(val) => { setSelectedWarehouse(val); setCurrentPage(1); }}
                  isGlobalScope={isGlobalScope}
                  effectiveSucursalId={effectiveSucursalId}
                />
              )}
            </div>
          </div>

          {/* Search bar & Bulk actions */}
          <div className={`flex items-center gap-2 px-5 py-3 border-b ${
            ds.isDark ? 'bg-gray-800/60 border-gray-700' : 'bg-white/60 border-gray-200'
          }`}>
            <FaSearch size={13} className={ds.subtle} />
            <input
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={
                activeTab === 'productos'
                  ? 'Buscar por nombre, código de barras o SKU...'
                  : 'Buscar servicio por nombre o código...'
              }
              className={`flex-1 bg-transparent outline-none text-sm ${
                ds.isDark ? 'text-white placeholder-gray-500' : 'text-gray-900 placeholder-gray-400'
              }`}
            />
            {searchText && (
              <button
                type="button"
                onClick={() => { setSearchText(''); setCurrentPage(1); }}
                className={`text-xs px-2 py-0.5 rounded-full transition-colors ${
                  ds.isDark ? 'text-gray-400 hover:text-white' : 'text-gray-400 hover:text-gray-700'
                }`}
              >
                ✕
              </button>
            )}

            {(selectedCats.length > 0 || selectedFamiliaId || selectedWarehouse || selectedLote) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCats([]);
                  setSelectedFamiliaId('');
                  setSelectedCategoriaId('');
                  setSelectedWarehouse('');
                  setSelectedLote('');
                  setCurrentPage(1);
                }}
                className="text-xs px-2.5 py-0.5 bg-yellow-500/15 text-yellow-500 font-bold rounded-full hover:bg-yellow-500/25"
              >
                Limpiar filtros ✕
              </button>
            )}

            {((activeTab === 'productos' && canEliminarProducto)
              || (activeTab === 'servicios' && canGestionarServicios)) && (
              <div className="ml-auto">
                {!selectMode ? (
                  <Btn
                    variant="secondary"
                    size="sm"
                    leftIcon={<FaCheckSquare size={12} />}
                    onClick={enterSelectMode}
                  >
                    Seleccionar
                  </Btn>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className={`text-xs font-semibold ${ds.muted}`}>
                      {selectedIds.length} seleccionado{selectedIds.length !== 1 ? 's' : ''}
                    </span>
                    <Btn variant="secondary" size="sm" onClick={selectAll}>Todo</Btn>
                    <Btn variant="secondary" size="sm" onClick={deselectAll}>Ninguno</Btn>
                    <Btn
                      variant="danger"
                      size="sm"
                      leftIcon={<FaTrash size={11} />}
                      onClick={openBulkDeleteModal}
                      disabled={selectedIds.length === 0 || deleteBusy}
                    >
                      Eliminar
                    </Btn>
                    <Btn variant="secondary" size="sm" onClick={exitSelectMode}>Cancelar</Btn>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* VIEW: Catálogo de Ítems */}
          {activeTab === 'productos' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5">
                {!canVerProductos ? (
                  <EmptyState
                    icon={<FaBoxOpen />}
                    title="Sin acceso al catálogo"
                    message="Tu rol actual no cuenta con el permiso VER_PRODUCTOS."
                  />
                ) : paginatedProductos.length === 0 ? (
                  <EmptyState
                    icon={<FaBoxOpen />}
                    title="Sin productos"
                    message="No hay productos que coincidan con los filtros aplicados. Presiona + para agregar."
                  />
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {paginatedProductos.map((p) => (
                      <ProductCard
                        key={p.id}
                        item={p}
                        apiMode={apiMode}
                        canEdit={canEditarProducto}
                        canDelete={canEliminarProducto}
                        canVerCostos={canVerCostos}
                        selectMode={selectMode}
                        isSelected={selectedIds.includes(p.id)}
                        toggleSelect={toggleSelect}
                        onEdit={() => {
                          setMenuOpen(false);
                          setEditItem(p);
                          navigate('/inventario/nuevo-producto');
                        }}
                        onToggleEstado={() => handleToggleEstado('producto', p)}
                        onDelete={() =>
                          setDeleteTarget({ type: 'producto', id: p.id, nombre: p.nombre })
                        }
                        onInspectVariants={(prod) => setInspectingProduct(prod)}
                      />
                    ))}
                  </div>
                )}
              </div>

              <PaginationBar
                currentPage={safeProductPage}
                totalItems={totalProductosCount}
                pageSize={PAGE_SIZE}
                onPageChange={setCurrentPage}
                itemLabel="productos"
              />
            </div>
          )}

          {/* VIEW: Servicios */}
          {activeTab === 'servicios' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5">
                {paginatedServicios.length === 0 ? (
                  <EmptyState
                    icon={<FaBoxOpen />}
                    title="Sin servicios"
                    message="No hay servicios aún. Presiona + para agregar."
                  />
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {paginatedServicios.map((s) => (
                      <ServicioCard
                        key={s.id}
                        item={s}
                        apiMode={apiMode}
                        canManageServicios={canGestionarServicios}
                        selectMode={selectMode}
                        isSelected={selectedIds.includes(s.id)}
                        toggleSelect={toggleSelect}
                        onEdit={() => {
                          setMenuOpen(false);
                          setEditItem(s);
                          navigate('/inventario/nuevo-servicio');
                        }}
                        onToggleEstado={() => handleToggleEstado('servicio', s)}
                        onDelete={() =>
                          setDeleteTarget({ type: 'servicio', id: s.id, nombre: s.nombre })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>

              <PaginationBar
                currentPage={safeServicioPage}
                totalItems={totalServiciosCount}
                pageSize={PAGE_SIZE}
                onPageChange={setCurrentPage}
                itemLabel="servicios"
              />
            </div>
          )}
        </div>

        {/* Right Slide Panel */}
        <div
          className={`transition-all duration-300 overflow-hidden relative h-full ${isPanelOpen ? 'w-1/2 border-l border-gray-300' : 'w-0'}`}
          style={{ borderColor: theme === 'dark' ? '#374151' : '#d1d5db' }}
        >
          {isPanelOpen && <div className="h-full">{panelContent()}</div>}
        </div>
      </div>

      {/* Floating + button */}
      {!isPanelOpen && !selectMode && (canCrearProducto || canGestionarServicios) && (
        <button
          type="button"
          onClick={handlePlusClick}
          className="fixed bottom-8 right-8 w-14 h-14 rounded-full bg-[#1a1a1a] hover:bg-yellow-500 hover:text-black text-white shadow-2xl flex items-center justify-center transition-all duration-300 cursor-pointer hover:scale-110 active:scale-95 z-40"
        >
          <FaPlus size={22} />
        </button>
      )}

      {/* No lote alert (offline mode) */}
      {noLoteAlert && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
            <div className="text-4xl">⚠</div>
            <h3 className={`font-bold text-lg ${ds.text}`}>Sin lote activo</h3>
            <p className={`text-sm ${ds.muted}`}>
              No puedes agregar productos sin un lote activo. Crea un lote primero desde <strong>Crear Lotes</strong>.
            </p>
            <div className="flex gap-3">
              <Btn variant="secondary" fullWidth onClick={() => setNoLoteAlert(false)}>Cerrar</Btn>
              <Btn
                variant="primary"
                fullWidth
                onClick={() => { setNoLoteAlert(false); navigate('/inventario/lotes'); }}
                className="bg-yellow-500! text-black! hover:bg-yellow-400!"
              >
                Ir a Lotes
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* Variants Inspection Modal */}
      {inspectingProduct && (
        <VariantsInspectionModal
          product={inspectingProduct}
          canVerCostos={canVerCostos}
          onClose={() => setInspectingProduct(null)}
          theme={theme}
          ds={ds}
        />
      )}

      {/* Auth Delete Modal */}
      {deleteTarget && (
        <AuthDeleteModal
          theme={theme}
          ds={ds}
          busy={deleteBusy}
          label={deleteTarget.nombre}
          onConfirm={handleConfirmSingleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {/* 409 Conflict -> Offer Logical Deactivation Modal */}
      {conflictDeactivateTarget && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-md flex flex-col gap-4 text-center">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 flex items-center justify-center mx-auto">
              <FaExclamationTriangle className="text-amber-500" size={22} />
            </div>
            <div>
              <h3 className={`font-bold text-lg ${ds.text}`}>
                Eliminación bloqueada por historial contable
              </h3>
              <p className={`text-xs mt-1.5 ${ds.muted}`}>
                {conflictDeactivateTarget.reason}
              </p>
              <p className={`text-xs mt-2 font-semibold ${ds.text}`}>
                ¿Deseas desactivar lógicamente <strong>{conflictDeactivateTarget.nombre}</strong> para ocultarlo de nuevas operaciones sin perder trazabilidad en Kardex?
              </p>
            </div>
            <div className="flex gap-3">
              <Btn
                variant="secondary"
                fullWidth
                disabled={deleteBusy}
                onClick={() => setConflictDeactivateTarget(null)}
              >
                Cancelar
              </Btn>
              <Btn
                variant="primary"
                fullWidth
                disabled={deleteBusy}
                onClick={handleConfirmConflictDeactivate}
                className="bg-amber-500! text-black! hover:bg-amber-400! font-bold"
              >
                {deleteBusy ? 'Desactivando…' : 'Desactivar Producto'}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* Bulk Delete Modal */}
      {showBulkModal && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
          <Card variant="raised" className="w-full max-w-sm flex flex-col gap-4 text-center">
            <div>
              <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-3">
                <FaTrash className="text-red-400" size={20} />
              </div>
              <h3 className={`font-bold text-lg ${ds.text}`}>Eliminar Múltiples</h3>
              <p className={`text-sm mt-1 ${ds.muted}`}>
                Confirma con tu contraseña para eliminar <strong>{selectedIds.length} elemento{selectedIds.length !== 1 ? 's' : ''}</strong>.
              </p>
            </div>
            {bulkPwdError && <p className="text-red-400 text-sm">{bulkPwdError}</p>}
            <input
              type="password"
              value={bulkPwd}
              disabled={deleteBusy}
              onChange={(e) => { setBulkPwd(e.target.value); setBulkPwdError(''); }}
              placeholder="Contraseña"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleBulkDelete()}
              className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-red-500 ${ds.inputDarkFilled}`}
            />
            <div className="flex gap-3">
              <Btn
                variant="secondary"
                fullWidth
                disabled={deleteBusy}
                onClick={() => setShowBulkModal(false)}
              >
                Cancelar
              </Btn>
              <Btn
                variant="danger"
                fullWidth
                disabled={deleteBusy}
                onClick={handleBulkDelete}
              >
                {deleteBusy ? 'Procesando…' : 'Confirmar'}
              </Btn>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default Inventario;
