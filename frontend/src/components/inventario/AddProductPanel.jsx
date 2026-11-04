import React, { useState, useRef } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useInventario } from '../../context/InventarioContext';
import { useDS } from '../../hooks/useDS';
import {
  FaTimes,
  FaPlus,
  FaMinus,
  FaTh,
  FaWeightHanging,
  FaBoxes,
  FaTrash,
  FaLayerGroup,
  FaBarcode,
  FaMagic,
} from 'react-icons/fa';
import { MdFileUpload } from 'react-icons/md';
import Btn from '../ui/Btn';
import Badge from '../ui/Badge';
import {
  generateUniqueBarcode,
  getVariantLabel,
  generateCartesianCombinations,
  getProductAttributeDefs,
} from '../../utils/variantUtils';

const SUNAT_UNIDADES = [
  { codigo: 'NIU', label: 'NIU — Unidad (Entero)', decimales: false, icon: '📦' },
  { codigo: 'KGM', label: 'KGM — Kilogramo (Decimal)', decimales: true, icon: '⚖️' },
  { codigo: 'MTR', label: 'MTR — Metro (Decimal)', decimales: true, icon: '📏' },
  { codigo: 'LTR', label: 'LTR — Litro (Decimal)', decimales: true, icon: '🧪' },
];

const AddProductPanel = ({ onClose, editItem = null }) => {
  const { theme } = useTheme();
  const ds = useDS();
  const {
    arbolCategorias = [],
    addProducto,
    updateProducto,
    lotes,
    almacenes,
    incrementLoteCount,
    isBarcodeInUse,
  } = useInventario();
  const { verifyPassword, user } = useAuth();
  const imgRef = useRef(null);

  // Active lotes only - filtered by branch if not Master
  const activeLotes = lotes.filter(l => {
    if (l.estado !== 'Activo') return false;
    if (user?.role === 'Master' || user?.rol === 'MASTER') return true;
    const alm = almacenes.find(a => String(a.id) === String(l.almacenId));
    return alm && String(alm.sucursalId) === String(user?.sucursalId || user?.sucursal_id || '1');
  });

  // Normalize legacy categoria string -> array
  const normCats = (item) => {
    if (!item) return [];
    if (Array.isArray(item.categorias)) return item.categorias;
    if (item.categoria) return [item.categoria];
    return [];
  };

  const initialUM = editItem?.unidadMedida === 'Kilogramo' ? 'KGM' : (editItem?.unidadMedida || 'NIU');
  const initialTipoProducto = editItem?.tipoProducto || (editItem?.variantes?.length ? 'VARIANTES' : 'ESTANDAR');

  const [form, setForm] = useState(editItem
    ? {
        nombre: editItem.nombre || '',
        tipo: 'Producto',
        tipoProducto: initialTipoProducto,
        precio: String(editItem.precio ?? ''),
        costo: String(editItem.costo ?? '0'),
        unidadMedida: initialUM,
        permite_decimales: Boolean(editItem.permite_decimales || ['KGM', 'MTR', 'LTR'].includes(initialUM)),
        codigoBarras: editItem.codigoBarras || '',
        imagen: editItem.imagen || null,
        imagenUrl: (typeof editItem.imagen === 'string' && editItem.imagen.startsWith('http')) ? editItem.imagen : '',
        stock: String(editItem.stock ?? 1),
        descripcion: editItem.descripcion || '',
        loteId: editItem.loteId || activeLotes[0]?.id || 101,
        familia: editItem.familia || '',
        categoria: editItem.categoria || '',
        subcategoria: editItem.subcategoria || '',
        categorias: normCats(editItem),
      }
    : {
        nombre: '',
        tipo: 'Producto',
        tipoProducto: 'ESTANDAR',
        precio: '',
        costo: '0',
        unidadMedida: 'NIU',
        permite_decimales: false,
        codigoBarras: '',
        imagen: null,
        imagenUrl: '',
        stock: '1',
        descripcion: '',
        loteId: activeLotes[0]?.id || 101,
        familia: arbolCategorias[0]?.nombre || '',
        categoria: arbolCategorias[0]?.categorias?.[0]?.nombre || '',
        subcategoria: arbolCategorias[0]?.categorias?.[0]?.subcategorias?.[0]?.nombre || '',
        categorias: [],
      }
  );

  // Dynamic Attribute Definitions state (e.g. Medida, Rosca, Material, Voltaje, Talla, Color)
  const [atributosDef, setAtributosDef] = useState(() => getProductAttributeDefs(editItem));
  const [newOptionInputs, setNewOptionInputs] = useState({});
  const [variantes, setVariantes] = useState(editItem?.variantes || []);

  const [errors, setErrors] = useState({});
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pwdError, setPwdError] = useState('');

  const isDecimal = form.permite_decimales;

  // Selected Familia object and its child categories
  const currentFamiliaObj = arbolCategorias.find(f => f.nombre === form.familia) || arbolCategorias[0] || null;
  const availableCategorias = currentFamiliaObj ? currentFamiliaObj.categorias || [] : [];
  const currentCategoriaObj = availableCategorias.find(c => c.nombre === form.categoria) || availableCategorias[0] || null;
  const availableSubcategorias = currentCategoriaObj ? currentCategoriaObj.subcategorias || [] : [];

  const handleFamiliaChange = (famNombre) => {
    const fam = arbolCategorias.find(f => f.nombre === famNombre);
    const firstCat = fam?.categorias?.[0]?.nombre || '';
    const firstSub = fam?.categorias?.[0]?.subcategorias?.[0]?.nombre || '';
    setForm(prev => ({
      ...prev,
      familia: famNombre,
      categoria: firstCat,
      subcategoria: firstSub,
      categorias: [firstCat, famNombre].filter(Boolean),
    }));
  };

  const handleCategoriaChange = (catNombre) => {
    const cat = availableCategorias.find(c => c.nombre === catNombre);
    const firstSub = cat?.subcategorias?.[0]?.nombre || '';
    setForm(prev => ({
      ...prev,
      categoria: catNombre,
      subcategoria: firstSub,
      categorias: [catNombre, prev.familia].filter(Boolean),
    }));
  };

  const handleChange = e => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleImageUrlChange = (e) => {
    const url = e.target.value;
    setForm(prev => ({
      ...prev,
      imagenUrl: url,
      imagen: url.trim() ? url.trim() : (prev.imagen && !prev.imagen.startsWith('http') ? prev.imagen : null),
    }));
  };

  const handleUMChange = (e) => {
    const um = e.target.value;
    const targetConfig = SUNAT_UNIDADES.find(u => u.codigo === um);
    const dec = Boolean(targetConfig?.decimales);
    setForm(prev => ({
      ...prev,
      unidadMedida: um,
      permite_decimales: dec,
      stock: dec ? (parseFloat(prev.stock) || 0.001).toFixed(3) : String(Math.max(1, parseInt(prev.stock, 10) || 1)),
    }));
  };

  const handleImg = e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setForm(prev => ({ ...prev, imagen: reader.result, imagenUrl: '' }));
    reader.readAsDataURL(file);
  };

  // Stock handlers for standard product
  const handleStockChange = e => {
    setForm(prev => ({ ...prev, stock: e.target.value }));
    setErrors(prev => { const n = { ...prev }; delete n.stock; return n; });
  };

  const changeStock = delta => {
    const step = isDecimal ? 0.5 : 1;
    const current = isDecimal ? (parseFloat(form.stock) || 0) : (parseInt(form.stock, 10) || 0);
    const next = Math.max(isDecimal ? 0.001 : 1, current + delta * step);
    setForm(prev => ({ ...prev, stock: isDecimal ? next.toFixed(3) : String(next) }));
  };

  // Dynamic Attribute definition managers
  const handleAddAttribute = () => {
    const count = atributosDef.length + 1;
    setAtributosDef(prev => [
      ...prev,
      {
        id: `attr-${Date.now()}`,
        nombre: `Atributo ${count}`,
        opciones: [],
      },
    ]);
  };

  const handleUpdateAttrName = (attrId, newName) => {
    setAtributosDef(prev =>
      prev.map(a => (a.id === attrId ? { ...a, nombre: newName } : a))
    );
  };

  const handleDeleteAttribute = (attrId) => {
    setAtributosDef(prev => prev.filter(a => a.id !== attrId));
  };

  const handleAddOption = (attrId) => {
    const val = (newOptionInputs[attrId] || '').trim();
    if (!val) return;
    setAtributosDef(prev =>
      prev.map(a => {
        if (a.id !== attrId) return a;
        if (a.opciones.includes(val)) return a;
        return { ...a, opciones: [...a.opciones, val] };
      })
    );
    setNewOptionInputs(prev => ({ ...prev, [attrId]: '' }));
  };

  const handleRemoveOption = (attrId, optionVal) => {
    setAtributosDef(prev =>
      prev.map(a => {
        if (a.id !== attrId) return a;
        return { ...a, opciones: a.opciones.filter(o => o !== optionVal) };
      })
    );
  };

  // Helper to compare attribute combinations
  const matchesComb = (variant, comb) => {
    if (variant.atributos && typeof variant.atributos === 'object') {
      const keysA = Object.keys(comb);
      const keysB = Object.keys(variant.atributos);
      if (keysA.length !== keysB.length) return false;
      return keysA.every(k => String(comb[k]) === String(variant.atributos[k]));
    }
    // Fallback comparison for legacy talla / color
    if (comb.Talla && String(comb.Talla) !== String(variant.talla)) return false;
    if (comb.Color && String(comb.Color) !== String(variant.color)) return false;
    return true;
  };

  // Variant Matrix Generation
  const generateMatrix = () => {
    const validAttrs = atributosDef.filter(a => a.nombre?.trim() && a.opciones.length > 0);
    if (validAttrs.length === 0) {
      alert('Debes agregar al menos un atributo con opciones para generar la matriz.');
      return;
    }

    const combinations = generateCartesianCombinations(validAttrs);
    if (combinations.length === 0) {
      alert('No se pudieron generar combinaciones. Revisa las opciones de tus atributos.');
      return;
    }

    const prefix = (form.nombre.trim() ? form.nombre.trim().slice(0, 4).toUpperCase() : 'PROD').replace(/\s+/g, '');
    const newMatrix = [];

    combinations.forEach((comb, idx) => {
      const existing = variantes.find(v => matchesComb(v, comb));
      if (existing) {
        newMatrix.push({
          ...existing,
          atributos: comb,
        });
      } else {
        const optionValues = Object.values(comb);
        const codeSuffix = optionValues
          .map(val => String(val).slice(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, ''))
          .join('-');

        const tallaVal = comb.Talla || comb['Talla / Medida'] || (atributosDef[0] ? comb[atributosDef[0].nombre] : optionValues[0]) || '';
        const colorVal = comb.Color || comb['Color / Acabado'] || (atributosDef[1] ? comb[atributosDef[1].nombre] : optionValues[1]) || '';

        newMatrix.push({
          id: `var-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
          sku: `${prefix}-${codeSuffix || (idx + 1)}`,
          barcode: generateUniqueBarcode(),
          atributos: comb,
          nombre_variante: optionValues.join(' / '),
          talla: tallaVal,
          color: colorVal,
          stock: 10,
          precio: parseFloat(form.precio) || 10,
          costo: parseFloat(form.costo) || 5,
          loteId: Number(form.loteId) || 101,
        });
      }
    });

    setVariantes(newMatrix);
  };

  const updateVariantRow = (id, field, value) => {
    setVariantes(prev => prev.map(v => (v.id === id ? { ...v, [field]: value } : v)));
  };

  const deleteVariantRow = (id) => {
    setVariantes(prev => prev.filter(v => v.id !== id));
  };

  // Total stock derived for variants or standard
  const totalVariantStock = form.tipoProducto === 'VARIANTES'
    ? variantes.reduce((acc, v) => acc + (parseFloat(v.stock) || 0), 0)
    : (isDecimal ? (parseFloat(form.stock) || 0) : (parseInt(form.stock, 10) || 0));

  // Validation
  const validate = () => {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'El nombre es obligatorio';

    if (form.tipoProducto === 'ESTANDAR') {
      if (!form.precio || isNaN(parseFloat(form.precio)) || parseFloat(form.precio) < 0) {
        errs.precio = 'Precio de venta inválido';
      }
      if (!form.costo || isNaN(parseFloat(form.costo)) || parseFloat(form.costo) < 0) {
        errs.costo = 'Costo de compra inválido';
      }
      if (form.codigoBarras && form.codigoBarras.trim() !== '') {
        if (!/^\d{6,}$/.test(form.codigoBarras.trim())) {
          errs.codigoBarras = 'Mínimo 6 dígitos numéricos';
        } else if (isBarcodeInUse(form.codigoBarras.trim(), editItem?.id)) {
          errs.codigoBarras = 'Este código de barras ya está en uso';
        }
      }
      const numStock = parseFloat(form.stock);
      if (isNaN(numStock) || numStock <= 0) {
        errs.stock = isDecimal ? 'Stock debe ser mayor a 0 (decimal permitido)' : 'Stock debe ser al menos 1 unidad';
      }
    } else {
      // VARIANTES: Validate matrix
      if (variantes.length === 0) {
        errs.variantes = 'Debes generar o añadir al menos una combinación de variante en la matriz';
      } else {
        const invalidPrices = variantes.some(v => isNaN(parseFloat(v.precio)) || parseFloat(v.precio) < 0);
        if (invalidPrices) errs.variantes = 'Todas las variantes deben tener un precio de venta válido (>= 0)';
        const invalidSkus = variantes.some(v => !String(v.sku || '').trim());
        if (invalidSkus) errs.variantes = 'Cada variante debe tener su propio SKU';
      }
    }

    return errs;
  };

  const handleSave = (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    setShowPwdModal(true);
  };

  const handlePwdConfirm = () => {
    if (!verifyPassword(pwd)) {
      setPwdError('Contraseña incorrecta');
      return;
    }

    const isDec = form.permite_decimales;
    const isVar = form.tipoProducto === 'VARIANTES';

    // When variants, derive parent price and cost from matrix
    const finalPrice = isVar
      ? (variantes.length > 0 ? Math.min(...variantes.map(v => parseFloat(v.precio) || 0)) : 0)
      : (parseFloat(form.precio) || 0);

    const finalCosto = isVar
      ? (variantes.length > 0 ? (parseFloat(variantes[0]?.costo) || 0) : 0)
      : (parseFloat(form.costo) || 0);

    const finalStock = isVar
      ? totalVariantStock
      : (isDec ? parseFloat(form.stock) || 0 : parseInt(form.stock, 10) || 0);

    const finalBarcode = isVar
      ? (variantes[0]?.barcode || generateUniqueBarcode())
      : (form.codigoBarras ? form.codigoBarras.trim() : null);

    const payload = {
      ...form,
      precio: finalPrice,
      costo: finalCosto,
      stock: finalStock,
      permite_decimales: isDec,
      loteId: Number(form.loteId) || 101,
      codigoBarras: finalBarcode,
      imagen: form.imagen || form.imagenUrl?.trim() || null,
      imagenUrl: form.imagenUrl || null,
      atributosDef: isVar ? atributosDef : [],
      variantes: isVar ? variantes : [],
      tallas: isVar ? (atributosDef.find(a => /talla/i.test(a.nombre))?.opciones || []) : [],
      colores: isVar ? (atributosDef.find(a => /color/i.test(a.nombre))?.opciones || []) : [],
    };

    if (editItem) {
      updateProducto(editItem.id, payload);
    } else {
      addProducto(payload);
      if (form.loteId) incrementLoteCount(Number(form.loteId));
    }

    setShowPwdModal(false);
    onClose();
  };

  return (
    <>
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-gray-900' : 'bg-white'}`}>
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-4 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
          <div className="flex items-center gap-2">
            <FaBoxes className="text-yellow-500" size={18} />
            <h2 className={`font-bold text-base italic ${ds.text}`}>
              {editItem ? 'Editar Producto' : 'Nuevo Producto en Catálogo'}
            </h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-red-400 transition-colors">
            <FaTimes size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Product Type Selector (Pills) */}
          <div>
            <label className={`text-xs font-bold uppercase tracking-wider mb-2 block ${ds.muted}`}>
              Tipo de Producto Físico
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              <button
                type="button"
                onClick={() => setForm(p => ({ ...p, tipoProducto: 'ESTANDAR' }))}
                className={`py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all ${
                  form.tipoProducto === 'ESTANDAR'
                    ? 'bg-yellow-500 text-black shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <FaWeightHanging size={12} /> Estándar / Por Peso
              </button>
              <button
                type="button"
                onClick={() => setForm(p => ({ ...p, tipoProducto: 'VARIANTES' }))}
                className={`py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all ${
                  form.tipoProducto === 'VARIANTES'
                    ? 'bg-yellow-500 text-black shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <FaTh size={12} /> Con Variantes Dinámicas
              </button>
            </div>
          </div>

          {/* 3-Level Hierarchy Selectors */}
          <div className={`p-4 rounded-2xl border ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
            <div className="flex items-center gap-2 mb-3">
              <FaLayerGroup className="text-yellow-500" size={14} />
              <span className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                Clasificación Jerárquica Logística (3 Niveles)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Familia */}
              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>1. Familia</label>
                <select
                  value={form.familia}
                  onChange={e => handleFamiliaChange(e.target.value)}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {arbolCategorias.map(f => (
                    <option key={f.id} value={f.nombre}>{f.nombre}</option>
                  ))}
                </select>
              </div>

              {/* Categoría */}
              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>2. Categoría</label>
                <select
                  value={form.categoria}
                  onChange={e => handleCategoriaChange(e.target.value)}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {availableCategorias.map(c => (
                    <option key={c.id} value={c.nombre}>{c.nombre}</option>
                  ))}
                </select>
              </div>

              {/* Subcategoría */}
              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>3. Subcategoría</label>
                <select
                  value={form.subcategoria}
                  onChange={e => setForm(p => ({ ...p, subcategoria: e.target.value }))}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {availableSubcategorias.map(s => (
                    <option key={s.id} value={s.nombre}>{s.nombre}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Nombre & Lote */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                Nombre del Producto <span className="text-red-500">*</span>
              </label>
              <input
                name="nombre"
                value={form.nombre}
                onChange={handleChange}
                placeholder="ej. Válvula Check / Broca de Acero / Polo Piqué..."
                className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.nombre ? 'border-red-500' : ''}`}
              />
              {errors.nombre && <p className="text-red-400 text-xs mt-1">{errors.nombre}</p>}
            </div>

            <div>
              <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                Lote Activo <span className="text-red-500">*</span>
              </label>
              <select
                name="loteId"
                value={form.loteId}
                onChange={handleChange}
                className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
              >
                {activeLotes.map(l => (
                  <option key={l.id} value={l.id}>{l.nombre}</option>
                ))}
              </select>
            </div>
          </div>

          {/* CONDITIONAL: Base fields for ESTANDAR ONLY */}
          {form.tipoProducto === 'ESTANDAR' && (
            <>
              {/* Precio, Costo, Unidad SUNAT */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Precio Venta (S/.) <span className="text-red-500">*</span>
                  </label>
                  <input
                    name="precio"
                    type="number"
                    step="0.01"
                    value={form.precio}
                    onChange={handleChange}
                    placeholder="0.00"
                    className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.precio ? 'border-red-500' : ''}`}
                  />
                  {errors.precio && <p className="text-red-400 text-xs mt-1">{errors.precio}</p>}
                </div>

                <div>
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Costo Compra (S/.) <span className="text-red-500">*</span>
                  </label>
                  <input
                    name="costo"
                    type="number"
                    step="0.01"
                    value={form.costo}
                    onChange={handleChange}
                    placeholder="0.00"
                    className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.costo ? 'border-red-500' : ''}`}
                  />
                  {errors.costo && <p className="text-red-400 text-xs mt-1">{errors.costo}</p>}
                </div>

                <div>
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Unidad Medida SUNAT
                  </label>
                  <select
                    name="unidadMedida"
                    value={form.unidadMedida}
                    onChange={handleUMChange}
                    className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                  >
                    {SUNAT_UNIDADES.map(u => (
                      <option key={u.codigo} value={u.codigo}>{u.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Código de barras del Producto Padre */}
              <div>
                <div className="flex justify-between items-center">
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Código de Barras Padre <span className="text-[10px] font-normal">(Opcional)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setForm(p => ({ ...p, codigoBarras: generateUniqueBarcode() }))}
                    className="text-xs text-yellow-500 hover:underline flex items-center gap-1"
                  >
                    <FaBarcode size={10} /> Autogenerar
                  </button>
                </div>
                <input
                  name="codigoBarras"
                  value={form.codigoBarras}
                  onChange={e => setForm(p => ({ ...p, codigoBarras: e.target.value.replace(/\D/g, '') }))}
                  placeholder="Identificador único numérico (mín. 6 dígitos)"
                  maxLength={20}
                  className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.codigoBarras ? 'border-red-500' : ''}`}
                />
                {errors.codigoBarras && <p className="text-red-400 text-xs mt-1">{errors.codigoBarras}</p>}
              </div>

              {/* SECTION: Standard Product Stock */}
              <div className={`p-4 rounded-2xl border ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
                <div className="flex justify-between items-center mb-2">
                  <label className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                    {isDecimal ? `Stock Físico Fraccionado (${form.unidadMedida})` : 'Stock Físico (Unidades)'}
                  </label>
                  {isDecimal && (
                    <span className="text-xs font-semibold text-blue-500 bg-blue-500/10 px-2 py-0.5 rounded-full">
                      permite_decimales: true (Paso 0.001)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => changeStock(-1)}
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                      theme === 'dark' ? 'border-gray-600 hover:bg-gray-700 text-gray-200' : 'border-gray-300 hover:bg-gray-100 text-gray-700'
                    }`}
                  >
                    <FaMinus size={11} />
                  </button>
                  <input
                    type="number"
                    value={form.stock}
                    onChange={handleStockChange}
                    min={isDecimal ? '0.001' : '1'}
                    step={isDecimal ? '0.001' : '1'}
                    placeholder={isDecimal ? '25.500' : '10'}
                    className={`flex-1 px-3 py-2 border rounded-xl text-sm text-center font-bold outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={() => changeStock(1)}
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                      theme === 'dark' ? 'border-gray-600 hover:bg-gray-700 text-gray-200' : 'border-gray-300 hover:bg-gray-100 text-gray-700'
                    }`}
                  >
                    <FaPlus size={11} />
                  </button>
                </div>
                {errors.stock && <p className="text-red-400 text-xs mt-1">{errors.stock}</p>}
              </div>
            </>
          )}

          {/* Unidad Medida for VARIANTES */}
          {form.tipoProducto === 'VARIANTES' && (
            <div>
              <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                Unidad de Medida Base
              </label>
              <select
                name="unidadMedida"
                value={form.unidadMedida}
                onChange={handleUMChange}
                className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
              >
                {SUNAT_UNIDADES.map(u => (
                  <option key={u.codigo} value={u.codigo}>{u.label}</option>
                ))}
              </select>
              <p className={`text-[11px] mt-1 ${ds.subtle}`}>
                ℹ️ Nota: En productos con variantes, el precio de venta, costo y código de barras se definen individualmente por cada variante en la matriz.
              </p>
            </div>
          )}

          {/* SECTION: Product with Variants (Dynamic Matrix Constructor) */}
          {form.tipoProducto === 'VARIANTES' && (
            <div className={`p-4 rounded-2xl border space-y-4 ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 border-gray-200 dark:border-gray-700">
                <div className="flex items-center gap-2">
                  <FaTh className="text-yellow-500" size={16} />
                  <div>
                    <span className={`text-xs font-bold uppercase tracking-wider block ${ds.text}`}>
                      Constructor de Matriz de Variantes
                    </span>
                    <span className={`text-[11px] ${ds.subtle}`}>
                      Personaliza atributos según tu negocio (ej. Medida, Rosca, Material, Voltaje, Talla, Color).
                    </span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Btn
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleAddAttribute}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <FaPlus size={10} /> Añadir Atributo
                  </Btn>
                  <Btn
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={generateMatrix}
                    className="bg-yellow-500! text-black! hover:bg-yellow-400! flex items-center gap-1.5 font-bold text-xs"
                  >
                    <FaMagic size={10} /> Generar Combinaciones
                  </Btn>
                </div>
              </div>

              {/* Atributos Dinámicos y sus Opciones */}
              <div className="space-y-3">
                {atributosDef.map((attr, index) => (
                  <div
                    key={attr.id}
                    className={`p-3 rounded-xl border ${theme === 'dark' ? 'bg-gray-900/60 border-gray-700' : 'bg-white border-gray-200'} space-y-2`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1">
                        <span className="text-[11px] font-bold text-yellow-500">
                          {index + 1}.
                        </span>
                        <input
                          type="text"
                          value={attr.nombre}
                          onChange={(e) => handleUpdateAttrName(attr.id, e.target.value)}
                          placeholder="Nombre del Atributo (ej. Medida, Rosca, Talla...)"
                          className={`font-bold text-xs px-2.5 py-1 rounded-lg border outline-none focus:ring-1 focus:ring-yellow-500 w-full max-w-xs ${ds.inputCls}`}
                        />
                      </div>
                      {atributosDef.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteAttribute(attr.id)}
                          className="text-red-400 hover:text-red-500 p-1.5 rounded-lg transition-colors"
                          title="Eliminar este atributo"
                        >
                          <FaTrash size={12} />
                        </button>
                      )}
                    </div>

                    {/* Chips de Opciones actuales */}
                    <div className="flex flex-wrap gap-1.5">
                      {attr.opciones.map((opt) => (
                        <span
                          key={opt}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-yellow-500/15 border border-yellow-500/40 text-yellow-600 dark:text-yellow-400 text-xs font-bold"
                        >
                          {opt}
                          <button
                            type="button"
                            onClick={() => handleRemoveOption(attr.id, opt)}
                            className="hover:text-red-400 font-normal leading-none"
                            title="Remover opción"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {attr.opciones.length === 0 && (
                        <span className={`text-[11px] italic ${ds.subtle}`}>
                          Sin opciones aún. Añade al menos una opción abajo.
                        </span>
                      )}
                    </div>

                    {/* Input para agregar opción a este atributo */}
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={newOptionInputs[attr.id] || ''}
                        onChange={(e) => setNewOptionInputs({ ...newOptionInputs, [attr.id]: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddOption(attr.id);
                          }
                        }}
                        placeholder={`Añadir opción para ${attr.nombre}... (Presiona Enter o Añadir)`}
                        className={`flex-1 px-3 py-1.5 text-xs rounded-xl border outline-none ${ds.inputCls}`}
                      />
                      <Btn
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => handleAddOption(attr.id)}
                      >
                        + Añadir
                      </Btn>
                    </div>
                  </div>
                ))}
              </div>

              {/* Matriz de Variantes Generadas */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <span className={`text-xs font-bold uppercase ${ds.text}`}>
                    Matriz de Variantes ({variantes.length} combinaciones)
                  </span>
                  <span className="text-xs font-bold text-yellow-500">
                    Stock Total Consolidado: {totalVariantStock} {form.unidadMedida || 'unid'}
                  </span>
                </div>

                {errors.variantes && <p className="text-red-400 text-xs mb-2 font-semibold">{errors.variantes}</p>}

                {variantes.length === 0 ? (
                  <div className={`text-xs italic py-6 text-center border-2 border-dashed rounded-xl ${ds.muted}`}>
                    <p>Configura tus atributos arriba y haz clic en <strong>"Generar Combinaciones"</strong>.</p>
                    <p className="text-[11px] mt-1 text-gray-500">
                      Cada combinación tendrá su propio precio de venta, costo de compra, SKU y código de barras.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700 max-h-72 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className={theme === 'dark' ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-700'}>
                        <tr>
                          <th className="py-2.5 px-3 text-left">Variante / Atributos</th>
                          <th className="py-2.5 px-2 text-left">SKU Hijo</th>
                          <th className="py-2.5 px-2 text-left">Cód. Barras</th>
                          <th className="py-2.5 px-2 text-center w-24">Costo S/.</th>
                          <th className="py-2.5 px-2 text-center w-24">Precio S/.</th>
                          <th className="py-2.5 px-2 text-center w-20">Stock</th>
                          <th className="py-2.5 px-2 text-center w-10"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {variantes.map(v => (
                          <tr key={v.id} className="border-t border-gray-200 dark:border-gray-700/60 hover:bg-black/5 dark:hover:bg-white/5">
                            <td className="py-2 px-3 font-bold">
                              <Badge color="yellow" size="sm">
                                {getVariantLabel(v)}
                              </Badge>
                            </td>
                            <td className="py-2 px-2">
                              <input
                                value={v.sku || ''}
                                onChange={e => updateVariantRow(v.id, 'sku', e.target.value)}
                                placeholder="SKU-001"
                                className={`w-28 px-2 py-1 border rounded text-[11px] font-mono outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2">
                              <div className="flex items-center gap-1">
                                <input
                                  value={v.barcode || ''}
                                  onChange={e => updateVariantRow(v.id, 'barcode', e.target.value.replace(/\D/g, ''))}
                                  placeholder="775..."
                                  className={`w-28 px-2 py-1 border rounded text-[11px] font-mono outline-none ${ds.inputCls}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => updateVariantRow(v.id, 'barcode', generateUniqueBarcode())}
                                  className="text-yellow-500 hover:text-yellow-400 p-1"
                                  title="Autogenerar código de barras"
                                >
                                  <FaBarcode size={12} />
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={v.costo ?? ''}
                                onChange={e => updateVariantRow(v.id, 'costo', parseFloat(e.target.value) || 0)}
                                className={`w-20 px-2 py-1 text-center font-bold border rounded outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={v.precio ?? ''}
                                onChange={e => updateVariantRow(v.id, 'precio', parseFloat(e.target.value) || 0)}
                                className={`w-20 px-2 py-1 text-center font-bold border rounded text-green-500 outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                min="0"
                                value={v.stock ?? ''}
                                onChange={e => updateVariantRow(v.id, 'stock', parseInt(e.target.value, 10) || 0)}
                                className={`w-16 px-1.5 py-1 text-center font-bold border rounded outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => deleteVariantRow(v.id)}
                                className="text-red-400 hover:text-red-500 p-1 transition-colors"
                                title="Eliminar fila"
                              >
                                <FaTrash size={11} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Imagen del Producto (URL o Explorador) */}
          <div className="space-y-2">
            <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
              Imagen del Producto <span className="text-[10px] font-normal lowercase opacity-80">(opcional: por URL o explorador de archivo)</span>
            </label>

            {/* URL Input */}
            <div className="flex items-center gap-2">
              <span className={`text-[11px] px-2.5 py-1.5 border rounded-xl font-mono shrink-0 ${theme === 'dark' ? 'bg-gray-800 border-gray-700 text-gray-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                URL
              </span>
              <input
                type="url"
                name="imagenUrl"
                value={form.imagenUrl || ''}
                onChange={handleImageUrlChange}
                placeholder="https://ejemplo.com/imagen.jpg (o usa el explorador abajo)"
                className={`w-full px-3 py-1.5 border rounded-xl text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
              />
            </div>

            {/* Explorador de archivos */}
            <div
              onClick={() => imgRef.current?.click()}
              className={`border-2 border-dashed rounded-xl flex flex-col items-center justify-center py-5 cursor-pointer transition-colors ${
                theme === 'dark' ? 'border-gray-600 hover:border-gray-400' : 'border-gray-300 hover:border-gray-500'
              }`}
            >
              {form.imagen ? (
                <div className="flex flex-col items-center gap-1">
                  <img
                    src={form.imagen}
                    alt="preview"
                    className="max-h-28 object-contain rounded-lg shadow-sm"
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                  <span className={`text-[10px] ${ds.subtle}`}>
                    Click para cambiar archivo
                  </span>
                </div>
              ) : (
                <>
                  <MdFileUpload size={30} className={ds.subtle} />
                  <p className={`text-xs mt-1 ${ds.subtle}`}>
                    Subir desde explorador de archivos (PNG, JPG)
                  </p>
                </>
              )}
            </div>
            <input ref={imgRef} type="file" accept="image/*" onChange={handleImg} className="hidden" />

            {form.imagen && (
              <button
                type="button"
                onClick={() => setForm(p => ({ ...p, imagen: null, imagenUrl: '' }))}
                className="text-xs text-red-400 hover:text-red-300 mt-0.5 inline-block"
              >
                ✕ Quitar imagen
              </button>
            )}
          </div>

          {/* Descripción */}
          <div>
            <label className={`text-xs font-semibold uppercase ${ds.muted}`}>Descripción</label>
            <textarea
              name="descripcion"
              value={form.descripcion}
              onChange={handleChange}
              rows={2}
              className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 resize-none ${ds.inputCls}`}
              placeholder="Detalles técnicos, materiales o notas de inventario..."
            />
          </div>

          {/* Submit button */}
          <Btn
            type="submit"
            fullWidth
            size="lg"
            variant="primary"
            className="bg-yellow-500! text-black! hover:bg-yellow-400! font-bold text-sm"
          >
            {editItem ? 'Guardar Cambios' : 'Registrar en Catálogo'}
          </Btn>
        </form>
      </div>

      {/* Password Confirmation Modal */}
      {showPwdModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-6">
          <div className={`w-full max-w-xs rounded-2xl shadow-2xl p-6 flex flex-col gap-4 ${theme === 'dark' ? 'bg-gray-800 text-white' : 'bg-white text-gray-900'}`}>
            <h3 className="font-bold text-center">Confirmar con Contraseña</h3>
            <p className={`text-xs text-center ${ds.muted}`}>
              Confirma tus credenciales para registrar o actualizar este producto en el catálogo.
            </p>
            {pwdError && <p className="text-red-400 text-sm text-center">{pwdError}</p>}
            <input
              type="password"
              value={pwd}
              onChange={e => { setPwd(e.target.value); setPwdError(''); }}
              placeholder="Tu contraseña"
              autoFocus
              className={`w-full px-4 py-2 border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
            />
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setShowPwdModal(false); setPwd(''); setPwdError(''); }}
                className={`flex-1 py-2 rounded-xl border font-semibold text-sm ${
                  theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                }`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handlePwdConfirm}
                className="flex-1 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default AddProductPanel;
