import React, { useMemo, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useInventario } from '../../context/InventarioContext';
import { useDS } from '../../hooks/useDS';
import { useUnidadesMedidaQuery } from '../../hooks/useIamQueries';
import { usePermission } from '../../hooks/usePermission';
import { isApiEnabled } from '../../services/apiClient';
import {
  formatCatalogoApiError,
  formatNullableMoney,
  isLoteActivo,
} from '../../services/catalogoService';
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
  FaLock,
  FaInfoCircle,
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

const FALLBACK_SUNAT_UNIDADES = [
  { id: null, codigo_sunat: 'NIU', label: 'NIU — Unidad (Entero)', permite_decimales: false },
  { id: null, codigo_sunat: 'KGM', label: 'KGM — Kilogramo (Decimal)', permite_decimales: true },
  { id: null, codigo_sunat: 'MTR', label: 'MTR — Metro (Decimal)', permite_decimales: true },
  { id: null, codigo_sunat: 'LTR', label: 'LTR — Litro (Decimal)', permite_decimales: true },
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
  const { verifyPassword, verifyPasswordAsync, user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const unidadesQuery = useUnidadesMedidaQuery();
  const imgRef = useRef(null);

  const apiMode = isApiEnabled();
  const isEditing = Boolean(editItem);
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');
  const canSubmit = isEditing
    ? can('inventario_catalogo', 'EDITAR_PRODUCTO')
    : can('inventario_catalogo', 'CREAR_PRODUCTO');

  // Product SUNAT units (exclude ZZ / es_servicio)
  const unidadesProducto = useMemo(() => {
    if (apiMode && Array.isArray(unidadesQuery.data) && unidadesQuery.data.length > 0) {
      return unidadesQuery.data
        .filter(
          (u) =>
            !u.es_servicio
            && String(u.codigo_sunat || '').trim().toUpperCase() !== 'ZZ'
            && u.activo !== false,
        )
        .map((u) => {
          const code = String(u.codigo_sunat || u.codigo || 'NIU').toUpperCase();
          return {
            id: String(u.id),
            codigo_sunat: code,
            label: `${code} — ${u.nombre} (${u.permite_decimales ? 'Decimal' : 'Entero'})`,
            permite_decimales: Boolean(u.permite_decimales),
          };
        });
    }
    return FALLBACK_SUNAT_UNIDADES;
  }, [apiMode, unidadesQuery.data]);

  const allowedAlmacenes = useMemo(
    () =>
      (almacenes || []).filter((a) => {
        if (a.activo === false) return false;
        if (isGlobalScope) return true;
        const targetSuc = effectiveSucursalId || user?.sucursalId || user?.sucursal_id || '1';
        return String(a.sucursalId || a.sucursal_id) === String(targetSuc);
      }),
    [almacenes, effectiveSucursalId, isGlobalScope, user?.sucursalId, user?.sucursal_id],
  );

  const activeLotes = useMemo(
    () =>
      (lotes || []).filter((l) => {
        if (!isLoteActivo(l)) return false;
        if (isGlobalScope) return true;
        return allowedAlmacenes.some((a) => String(a.id) === String(l.almacenId || l.almacen_id));
      }),
    [allowedAlmacenes, isGlobalScope, lotes],
  );

  const normCats = (item) => {
    if (!item) return [];
    if (Array.isArray(item.categorias)) return item.categorias;
    if (item.categoria) return [item.categoria];
    return [];
  };

  const initialUM =
    editItem?.unidadMedida === 'Kilogramo'
      ? 'KGM'
      : (editItem?.unidadMedida || 'NIU');
  const initialTipoProducto =
    editItem?.tipoProducto || (editItem?.variantes?.length ? 'VARIANTES' : 'ESTANDAR');

  const initialFamiliaObj = editItem
    ? arbolCategorias.find(
        (f) =>
          (editItem.familia_id && String(f.id) === String(editItem.familia_id))
          || f.nombre === editItem.familia,
      ) || null
    : arbolCategorias[0] || null;
  const initialCatObj = initialFamiliaObj
    ? (initialFamiliaObj.categorias || []).find(
        (c) =>
          (editItem?.categoria_id && String(c.id) === String(editItem.categoria_id))
          || c.nombre === editItem?.categoria,
      ) || initialFamiliaObj.categorias?.[0] || null
    : null;
  const initialSubObj = initialCatObj
    ? (initialCatObj.subcategorias || []).find(
        (s) =>
          (editItem?.subcategoria_id && String(s.id) === String(editItem.subcategoria_id))
          || s.nombre === editItem?.subcategoria,
      ) || initialCatObj.subcategorias?.[0] || null
    : null;

  const initialLoteId = editItem?.loteId ?? activeLotes[0]?.id ?? '';
  const initialLoteObj = activeLotes.find((l) => String(l.id) === String(initialLoteId));
  const initialAlmacenId =
    editItem?.almacenId
    ?? initialLoteObj?.almacenId
    ?? allowedAlmacenes[0]?.id
    ?? '';

  const [form, setForm] = useState(() =>
    editItem
      ? {
          nombre: editItem.nombre || '',
          sku: editItem.sku || '',
          tipo: 'Producto',
          tipoProducto: initialTipoProducto,
          precio: String(editItem.precio ?? ''),
          costo:
            editItem.costo !== null && editItem.costo !== undefined
              ? String(editItem.costo)
              : '0',
          unidadMedida: initialUM,
          unidad_medida_id: editItem.unidad_medida_id || '',
          permite_decimales: Boolean(
            editItem.permite_decimales || ['KGM', 'MTR', 'LTR'].includes(initialUM),
          ),
          codigo_afectacion_igv: editItem.codigo_afectacion_igv || '10',
          codigoBarras: editItem.codigoBarras || '',
          imagen: editItem.imagen || null,
          imagenUrl:
            typeof editItem.imagen === 'string' && editItem.imagen.startsWith('http')
              ? editItem.imagen
              : (editItem.imagenUrl || ''),
          stock: String(editItem.stock ?? 0),
          stockMinimo: String(editItem.stockMinimo ?? 0),
          descripcion: editItem.descripcion || '',
          almacenId: initialAlmacenId ? String(initialAlmacenId) : '',
          loteId: initialLoteId ? String(initialLoteId) : '',
          familia_id: initialFamiliaObj?.id ? String(initialFamiliaObj.id) : (editItem.familia_id || ''),
          familia: initialFamiliaObj?.nombre || editItem.familia || '',
          categoria_id: initialCatObj?.id ? String(initialCatObj.id) : (editItem.categoria_id || ''),
          categoria: initialCatObj?.nombre || editItem.categoria || '',
          subcategoria_id: initialSubObj?.id ? String(initialSubObj.id) : (editItem.subcategoria_id || ''),
          subcategoria: initialSubObj?.nombre || editItem.subcategoria || '',
          categorias: normCats(editItem),
        }
      : {
          nombre: '',
          sku: '',
          tipo: 'Producto',
          tipoProducto: 'ESTANDAR',
          precio: '',
          costo: '0',
          unidadMedida: 'NIU',
          unidad_medida_id: '',
          permite_decimales: false,
          codigo_afectacion_igv: '10',
          codigoBarras: '',
          imagen: null,
          imagenUrl: '',
          stock: apiMode ? '0' : '1',
          stockMinimo: '0',
          descripcion: '',
          almacenId: initialAlmacenId ? String(initialAlmacenId) : '',
          loteId: initialLoteId ? String(initialLoteId) : '',
          familia_id: initialFamiliaObj?.id ? String(initialFamiliaObj.id) : '',
          familia: initialFamiliaObj?.nombre || '',
          categoria_id: initialCatObj?.id ? String(initialCatObj.id) : '',
          categoria: initialCatObj?.nombre || '',
          subcategoria_id: initialSubObj?.id ? String(initialSubObj.id) : '',
          subcategoria: initialSubObj?.nombre || '',
          categorias: [initialCatObj?.nombre, initialFamiliaObj?.nombre].filter(Boolean),
        },
  );

  const [atributosDef, setAtributosDef] = useState(() => getProductAttributeDefs(editItem));
  const [newOptionInputs, setNewOptionInputs] = useState({});
  const [variantes, setVariantes] = useState(() => editItem?.variantes || []);

  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pwdError, setPwdError] = useState('');

  const isDecimal = form.permite_decimales;

  // Resolve active unit UUID dynamically when query loads
  const resolvedUnit = useMemo(() => {
    if (form.unidad_medida_id) {
      const byId = unidadesProducto.find((u) => String(u.id) === String(form.unidad_medida_id));
      if (byId) return byId;
    }
    return (
      unidadesProducto.find((u) => u.codigo_sunat === form.unidadMedida)
      || unidadesProducto[0]
      || FALLBACK_SUNAT_UNIDADES[0]
    );
  }, [form.unidadMedida, form.unidad_medida_id, unidadesProducto]);

  const currentFamiliaObj = useMemo(
    () =>
      arbolCategorias.find(
        (f) =>
          (form.familia_id && String(f.id) === String(form.familia_id))
          || (form.familia && f.nombre === form.familia),
      ) || null,
    [arbolCategorias, form.familia, form.familia_id],
  );
  const availableCategorias = currentFamiliaObj ? currentFamiliaObj.categorias || [] : [];
  const currentCategoriaObj =
    availableCategorias.find(
      (c) =>
        (form.categoria_id && String(c.id) === String(form.categoria_id))
        || (form.categoria && c.nombre === form.categoria),
    ) || null;
  const availableSubcategorias = currentCategoriaObj
    ? currentCategoriaObj.subcategorias || []
    : [];

  const lotesForAlmacen = useMemo(() => {
    if (!form.almacenId) return activeLotes;
    return activeLotes.filter((l) => String(l.almacenId || l.almacen_id) === String(form.almacenId));
  }, [activeLotes, form.almacenId]);

  const handleFamiliaSelect = (famIdOrName) => {
    const fam = arbolCategorias.find(
      (f) => String(f.id) === String(famIdOrName) || f.nombre === famIdOrName,
    );
    if (!fam) {
      setForm((prev) => ({
        ...prev,
        familia_id: '',
        familia: '',
        categoria_id: '',
        categoria: '',
        subcategoria_id: '',
        subcategoria: '',
        categorias: [],
      }));
      return;
    }
    const firstCat = fam.categorias?.[0] || null;
    const firstSub = firstCat?.subcategorias?.[0] || null;
    setForm((prev) => ({
      ...prev,
      familia_id: String(fam.id),
      familia: fam.nombre,
      categoria_id: firstCat ? String(firstCat.id) : '',
      categoria: firstCat?.nombre || '',
      subcategoria_id: firstSub ? String(firstSub.id) : '',
      subcategoria: firstSub?.nombre || '',
      categorias: [firstCat?.nombre, fam.nombre].filter(Boolean),
    }));
  };

  const handleCategoriaSelect = (catIdOrName) => {
    const cat = availableCategorias.find(
      (c) => String(c.id) === String(catIdOrName) || c.nombre === catIdOrName,
    );
    if (!cat) {
      setForm((prev) => ({
        ...prev,
        categoria_id: '',
        categoria: '',
        subcategoria_id: '',
        subcategoria: '',
        categorias: [prev.familia].filter(Boolean),
      }));
      return;
    }
    const firstSub = cat.subcategorias?.[0] || null;
    setForm((prev) => ({
      ...prev,
      categoria_id: String(cat.id),
      categoria: cat.nombre,
      subcategoria_id: firstSub ? String(firstSub.id) : '',
      subcategoria: firstSub?.nombre || '',
      categorias: [cat.nombre, prev.familia].filter(Boolean),
    }));
  };

  const handleSubcategoriaSelect = (subIdOrName) => {
    const sub = availableSubcategorias.find(
      (s) => String(s.id) === String(subIdOrName) || s.nombre === subIdOrName,
    );
    setForm((prev) => ({
      ...prev,
      subcategoria_id: sub ? String(sub.id) : '',
      subcategoria: sub?.nombre || '',
    }));
  };

  const handleAlmacenChange = (e) => {
    const almId = e.target.value;
    const matchingLote = activeLotes.find(
      (l) => String(l.almacenId || l.almacen_id) === String(almId),
    );
    setForm((prev) => ({
      ...prev,
      almacenId: almId,
      loteId: matchingLote ? String(matchingLote.id) : '',
    }));
  };

  const handleLoteChange = (e) => {
    const ltId = e.target.value;
    const lt = activeLotes.find((l) => String(l.id) === String(ltId));
    setForm((prev) => ({
      ...prev,
      loteId: ltId,
      almacenId: lt ? String(lt.almacenId || lt.almacen_id) : prev.almacenId,
    }));
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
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

  const handleUMChange = (e) => {
    const umCode = e.target.value;
    const targetConfig =
      unidadesProducto.find((u) => u.codigo_sunat === umCode)
      || FALLBACK_SUNAT_UNIDADES.find((u) => u.codigo_sunat === umCode);
    const dec = Boolean(targetConfig?.permite_decimales);
    setForm((prev) => ({
      ...prev,
      unidadMedida: umCode,
      unidad_medida_id: targetConfig?.id ? String(targetConfig.id) : '',
      permite_decimales: dec,
      stock: isEditing
        ? prev.stock
        : dec
          ? (parseFloat(prev.stock) || 0).toFixed(3)
          : String(Math.max(0, parseInt(prev.stock, 10) || 0)),
    }));
  };

  const handleImg = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () =>
      setForm((prev) => ({ ...prev, imagen: reader.result, imagenUrl: '' }));
    reader.readAsDataURL(file);
  };

  const handleStockChange = (e) => {
    if (isEditing) return;
    setForm((prev) => ({ ...prev, stock: e.target.value }));
    setErrors((prev) => {
      const n = { ...prev };
      delete n.stock;
      return n;
    });
  };

  const changeStock = (delta) => {
    if (isEditing) return;
    const step = isDecimal ? 0.5 : 1;
    const current = isDecimal
      ? parseFloat(form.stock) || 0
      : parseInt(form.stock, 10) || 0;
    const minVal = apiMode ? 0 : (isDecimal ? 0.001 : 1);
    const next = Math.max(minVal, current + delta * step);
    setForm((prev) => ({
      ...prev,
      stock: isDecimal ? next.toFixed(3) : String(next),
    }));
  };

  const handleAddAttribute = () => {
    const count = atributosDef.length + 1;
    setAtributosDef((prev) => [
      ...prev,
      {
        id: `attr-${Date.now()}`,
        nombre: `Atributo ${count}`,
        opciones: [],
      },
    ]);
  };

  const handleUpdateAttrName = (attrId, newName) => {
    setAtributosDef((prev) =>
      prev.map((a) => (a.id === attrId ? { ...a, nombre: newName } : a)),
    );
  };

  const handleDeleteAttribute = (attrId) => {
    setAtributosDef((prev) => prev.filter((a) => a.id !== attrId));
  };

  const handleAddOption = (attrId) => {
    const val = (newOptionInputs[attrId] || '').trim();
    if (!val) return;
    setAtributosDef((prev) =>
      prev.map((a) => {
        if (a.id !== attrId) return a;
        if (a.opciones.includes(val)) return a;
        return { ...a, opciones: [...a.opciones, val] };
      }),
    );
    setNewOptionInputs((prev) => ({ ...prev, [attrId]: '' }));
  };

  const handleRemoveOption = (attrId, optionVal) => {
    setAtributosDef((prev) =>
      prev.map((a) => {
        if (a.id !== attrId) return a;
        return { ...a, opciones: a.opciones.filter((o) => o !== optionVal) };
      }),
    );
  };

  const matchesComb = (variant, comb) => {
    if (variant.atributos && typeof variant.atributos === 'object') {
      const keysA = Object.keys(comb);
      const keysB = Object.keys(variant.atributos);
      if (keysA.length !== keysB.length) return false;
      return keysA.every((k) => String(comb[k]) === String(variant.atributos[k]));
    }
    if (comb.Talla && String(comb.Talla) !== String(variant.talla)) return false;
    if (comb.Color && String(comb.Color) !== String(variant.color)) return false;
    return true;
  };

  const generateMatrix = () => {
    const validAttrs = atributosDef.filter(
      (a) => a.nombre?.trim() && a.opciones.length > 0,
    );
    if (validAttrs.length === 0) {
      window.alert('Debes agregar al menos un atributo con opciones para generar la matriz.');
      return;
    }

    const combinations = generateCartesianCombinations(validAttrs);
    if (combinations.length === 0) {
      window.alert('No se pudieron generar combinaciones. Revisa las opciones de tus atributos.');
      return;
    }

    const prefix = (
      form.nombre.trim() ? form.nombre.trim().slice(0, 4).toUpperCase() : 'PROD'
    ).replace(/\s+/g, '');
    const newMatrix = [];

    combinations.forEach((comb, idx) => {
      const existing = variantes.find((v) => matchesComb(v, comb));
      if (existing) {
        newMatrix.push({
          ...existing,
          atributos: comb,
        });
      } else {
        const optionValues = Object.values(comb);
        const codeSuffix = optionValues
          .map((val) =>
            String(val)
              .slice(0, 3)
              .toUpperCase()
              .replace(/[^A-Z0-9]/g, ''),
          )
          .join('-');

        const tallaVal =
          comb.Talla
          || comb['Talla / Medida']
          || (atributosDef[0] ? comb[atributosDef[0].nombre] : optionValues[0])
          || '';
        const colorVal =
          comb.Color
          || comb['Color / Acabado']
          || (atributosDef[1] ? comb[atributosDef[1].nombre] : optionValues[1])
          || '';

        newMatrix.push({
          id: `var-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
          sku: `${prefix}-${codeSuffix || idx + 1}`,
          barcode: generateUniqueBarcode(),
          atributos: comb,
          nombre_variante: optionValues.join(' / '),
          talla: tallaVal,
          color: colorVal,
          stock: isEditing ? 0 : (apiMode ? 0 : 10),
          precio: parseFloat(form.precio) || 10,
          costo: canVerCostos ? (parseFloat(form.costo) || 0) : 0,
          almacenId: form.almacenId || null,
          loteId: form.loteId || null,
        });
      }
    });

    setVariantes(newMatrix);
  };

  const updateVariantRow = (id, field, value) => {
    if (isEditing && field === 'stock') return;
    setVariantes((prev) =>
      prev.map((v) => (v.id === id ? { ...v, [field]: value } : v)),
    );
  };

  const deleteVariantRow = (id) => {
    setVariantes((prev) => prev.filter((v) => v.id !== id));
  };

  const totalVariantStock =
    form.tipoProducto === 'VARIANTES'
      ? variantes.reduce((acc, v) => acc + (parseFloat(v.stock) || 0), 0)
      : isDecimal
        ? parseFloat(form.stock) || 0
        : parseInt(form.stock, 10) || 0;

  const validate = () => {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'El nombre es obligatorio';
    if (apiMode && !resolvedUnit?.id) {
      errs.unidadMedida = 'No se pudo cargar el catálogo de Unidades de Medida SUNAT.';
    }

    if (form.tipoProducto === 'ESTANDAR') {
      if (
        form.precio === ''
        || Number.isNaN(parseFloat(form.precio))
        || parseFloat(form.precio) < 0
      ) {
        errs.precio = 'Precio de venta inválido';
      }
      if (
        canVerCostos
        && (form.costo === ''
          || Number.isNaN(parseFloat(form.costo))
          || parseFloat(form.costo) < 0)
      ) {
        errs.costo = 'Costo de compra inválido';
      }
      if (form.codigoBarras && form.codigoBarras.trim() !== '') {
        if (!/^\d{6,}$/.test(form.codigoBarras.trim())) {
          errs.codigoBarras = 'Mínimo 6 dígitos numéricos';
        } else if (isBarcodeInUse(form.codigoBarras.trim(), editItem?.id)) {
          errs.codigoBarras = 'Este código de barras ya está en uso';
        }
      }
      if (!isEditing) {
        const numStock = parseFloat(form.stock);
        if (Number.isNaN(numStock) || numStock < 0 || (!apiMode && numStock <= 0)) {
          errs.stock = apiMode
            ? 'Stock inicial debe ser mayor o igual a 0'
            : (isDecimal ? 'Stock debe ser mayor a 0' : 'Stock debe ser al menos 1 unidad');
        }
        if (apiMode && numStock > 0 && !form.almacenId) {
          errs.stock = 'Selecciona un almacén destino para registrar el stock inicial.';
        }
      }
    } else {
      if (variantes.length === 0) {
        errs.variantes =
          'Debes generar o añadir al menos una combinación de variante en la matriz';
      } else {
        const invalidPrices = variantes.some(
          (v) => Number.isNaN(parseFloat(v.precio)) || parseFloat(v.precio) < 0,
        );
        if (invalidPrices) {
          errs.variantes =
            'Todas las variantes deben tener un precio de venta válido (>= 0)';
        }
        const invalidSkus = variantes.some((v) => !String(v.sku || '').trim());
        if (invalidSkus) {
          errs.variantes = 'Cada variante debe tener su propio SKU';
        }
        if (!isEditing && apiMode && totalVariantStock > 0 && !form.almacenId) {
          errs.variantes =
            'Selecciona un almacén destino para registrar el stock inicial de las variantes.';
        }
      }
    }

    return errs;
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!canSubmit) {
      setApiError('No cuentas con permisos para registrar o editar productos.');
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

      const isDec = form.permite_decimales;
      const isVar = form.tipoProducto === 'VARIANTES';

      const finalPrice = isVar
        ? (variantes.length > 0
            ? Math.min(...variantes.map((v) => parseFloat(v.precio) || 0))
            : 0)
        : (parseFloat(form.precio) || 0);

      const finalCosto = canVerCostos
        ? isVar
          ? (variantes.length > 0 ? parseFloat(variantes[0]?.costo) || 0 : 0)
          : (parseFloat(form.costo) || 0)
        : 0;

      const finalStock = isVar
        ? totalVariantStock
        : isDec
          ? parseFloat(form.stock) || 0
          : parseInt(form.stock, 10) || 0;

      const finalBarcode = isVar
        ? (form.codigoBarras ? form.codigoBarras.trim() : null)
        : (form.codigoBarras ? form.codigoBarras.trim() : null);

      const selectedLoteObj = activeLotes.find(
        (l) => String(l.id) === String(form.loteId),
      );
      const resolvedAlmacenId =
        form.almacenId
        || selectedLoteObj?.almacenId
        || allowedAlmacenes[0]?.id
        || null;

      const payload = {
        ...form,
        unidad_medida_id: resolvedUnit?.id || null,
        unidadMedida: resolvedUnit?.codigo_sunat || form.unidadMedida || 'NIU',
        familia_id: currentFamiliaObj?.id || form.familia_id || null,
        familia: currentFamiliaObj?.nombre || form.familia || '',
        categoria_id: currentCategoriaObj?.id || form.categoria_id || null,
        categoria: currentCategoriaObj?.nombre || form.categoria || '',
        subcategoria_id: form.subcategoria_id || null,
        precio: finalPrice,
        precio_venta: finalPrice,
        costo: finalCosto,
        costo_compra: finalCosto,
        stock: finalStock,
        stock_inicial: isEditing ? 0 : finalStock,
        stock_minimo: parseFloat(form.stockMinimo) || 0,
        permite_decimales: isDec,
        almacen_id: resolvedAlmacenId,
        almacenId: resolvedAlmacenId,
        lote_id: form.loteId || null,
        loteId: apiMode ? (form.loteId || null) : (Number(form.loteId) || 101),
        codigo_afectacion_igv: form.codigo_afectacion_igv || '10',
        codigoBarras: finalBarcode,
        codigo_barras: finalBarcode,
        imagen: form.imagen || form.imagenUrl?.trim() || null,
        imagenUrl: form.imagenUrl?.trim() || null,
        imagen_url: form.imagenUrl?.trim() || form.imagen || null,
        atributosDef: isVar ? atributosDef : [],
        variantes: isVar
          ? variantes.map((v) => ({
              ...v,
              costo: canVerCostos ? (parseFloat(v.costo) || 0) : 0,
              almacen_id: resolvedAlmacenId,
              lote_id: form.loteId || null,
            }))
          : [],
        tallas: isVar
          ? (atributosDef.find((a) => /talla/i.test(a.nombre))?.opciones || [])
          : [],
        colores: isVar
          ? (atributosDef.find((a) => /color/i.test(a.nombre))?.opciones || [])
          : [],
      };

      if (isEditing) {
        await updateProducto(editItem.id, payload);
      } else {
        await addProducto(payload);
        if (!apiMode && form.loteId) incrementLoteCount(Number(form.loteId));
      }

      setShowPwdModal(false);
      onClose();
    } catch (err) {
      setShowPwdModal(false);
      setApiError(
        formatCatalogoApiError(err, 'No se pudo guardar el producto en el catálogo.'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-gray-900' : 'bg-white'}`}>
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-4 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
          <div className="flex items-center gap-2">
            <FaBoxes className="text-yellow-500" size={18} />
            <h2 className={`font-bold text-base italic ${ds.text}`}>
              {isEditing ? 'Editar Producto' : 'Nuevo Producto en Catálogo'}
            </h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-red-400 transition-colors">
            <FaTimes size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {apiError && (
            <div role="alert" className="p-3 rounded-xl border border-red-500/50 bg-red-500/10 text-red-400 text-xs font-semibold">
              {apiError}
            </div>
          )}

          {/* Product Type Selector (Pills) */}
          <div>
            <label className={`text-xs font-bold uppercase tracking-wider mb-2 block ${ds.muted}`}>
              Tipo de Producto Físico
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, tipoProducto: 'ESTANDAR' }))}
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
                onClick={() => setForm((p) => ({ ...p, tipoProducto: 'VARIANTES' }))}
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
              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>1. Familia</label>
                <select
                  value={apiMode ? form.familia_id : form.familia}
                  onChange={(e) => handleFamiliaSelect(e.target.value)}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {apiMode && <option value="">Sin familia</option>}
                  {arbolCategorias.map((f) => (
                    <option key={f.id} value={apiMode ? f.id : f.nombre}>{f.nombre}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>2. Categoría</label>
                <select
                  value={apiMode ? form.categoria_id : form.categoria}
                  onChange={(e) => handleCategoriaSelect(e.target.value)}
                  disabled={availableCategorias.length === 0}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {apiMode && <option value="">Sin categoría</option>}
                  {availableCategorias.map((c) => (
                    <option key={c.id} value={apiMode ? c.id : c.nombre}>{c.nombre}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className={`text-[11px] font-semibold uppercase ${ds.muted}`}>3. Subcategoría</label>
                <select
                  value={apiMode ? form.subcategoria_id : form.subcategoria}
                  onChange={(e) => handleSubcategoriaSelect(e.target.value)}
                  disabled={availableSubcategorias.length === 0}
                  className={`w-full mt-1 px-3 py-2 rounded-xl text-xs border outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {apiMode && <option value="">Sin subcategoría</option>}
                  {availableSubcategorias.map((s) => (
                    <option key={s.id} value={apiMode ? s.id : s.nombre}>{s.nombre}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Nombre, Afectación IGV & Ubicación Inicial */}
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
                Afectación IGV SUNAT
              </label>
              <select
                name="codigo_afectacion_igv"
                value={form.codigo_afectacion_igv}
                onChange={handleChange}
                className={`w-full mt-1 px-3 py-2 border rounded-xl text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
              >
                <option value="10">10 — Gravado (18%)</option>
                <option value="20">20 — Exonerado</option>
                <option value="30">30 — Inafecto</option>
              </select>
            </div>
          </div>

          {/* Ubicación de Stock Inicial (solo en creación) o Aviso de Bloqueo en Edición */}
          {isEditing ? (
            <div className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs ${
              theme === 'dark'
                ? 'bg-blue-950/30 border-blue-800/60 text-blue-300'
                : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}>
              <FaInfoCircle className="mt-0.5 shrink-0 text-blue-500" size={14} />
              <div>
                <p className="font-bold">
                  Stock actual registrado: {editItem.stock ?? 0} {form.unidadMedida}
                </p>
                <p className="mt-0.5 opacity-90">
                  La edición directa de existencias está bloqueada para preservar la trazabilidad contable. Ajusta el stock desde <strong>Kardex (Ajuste Manual)</strong> o <strong>Traspasos</strong>.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                  Almacén de Ingreso Inicial
                </label>
                <select
                  value={form.almacenId}
                  onChange={handleAlmacenChange}
                  className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {apiMode && <option value="">-- Selecciona un Almacén --</option>}
                  {allowedAlmacenes.map((a) => (
                    <option key={a.id} value={a.id}>{a.nombre}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                  Lote Activo {apiMode ? '(Opcional)' : '*'}
                </label>
                <select
                  name="loteId"
                  value={form.loteId}
                  onChange={handleLoteChange}
                  className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                >
                  {apiMode && <option value="">Sin lote específico</option>}
                  {lotesForAlmacen.map((l) => (
                    <option key={l.id} value={l.id}>{l.nombre}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* CONDITIONAL: Base fields for ESTANDAR ONLY */}
          {form.tipoProducto === 'ESTANDAR' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Precio Venta (S/.) <span className="text-red-500">*</span>
                  </label>
                  <input
                    name="precio"
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.precio}
                    onChange={handleChange}
                    placeholder="0.00"
                    className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.precio ? 'border-red-500' : ''}`}
                  />
                  {errors.precio && <p className="text-red-400 text-xs mt-1">{errors.precio}</p>}
                </div>

                <div>
                  <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
                    Costo Compra (S/.)
                  </label>
                  {canVerCostos ? (
                    <>
                      <input
                        name="costo"
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.costo}
                        onChange={handleChange}
                        placeholder="0.00"
                        className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.costo ? 'border-red-500' : ''}`}
                      />
                      {errors.costo && <p className="text-red-400 text-xs mt-1">{errors.costo}</p>}
                    </>
                  ) : (
                    <div className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm flex items-center gap-1.5 opacity-70 ${ds.inputCls}`}>
                      <FaLock size={11} />
                      <span>{formatNullableMoney(null)}</span>
                    </div>
                  )}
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
                    {unidadesProducto.map((u) => (
                      <option key={u.codigo_sunat} value={u.codigo_sunat}>{u.label}</option>
                    ))}
                  </select>
                  {errors.unidadMedida && <p className="text-red-400 text-xs mt-1">{errors.unidadMedida}</p>}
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
                    onClick={() => setForm((p) => ({ ...p, codigoBarras: generateUniqueBarcode() }))}
                    className="text-xs text-yellow-500 hover:underline flex items-center gap-1"
                  >
                    <FaBarcode size={10} /> Autogenerar
                  </button>
                </div>
                <input
                  name="codigoBarras"
                  value={form.codigoBarras}
                  onChange={(e) => setForm((p) => ({ ...p, codigoBarras: e.target.value.replace(/\D/g, '') }))}
                  placeholder="Identificador único numérico (mín. 6 dígitos)"
                  maxLength={20}
                  className={`w-full mt-1 px-3 py-2 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls} ${errors.codigoBarras ? 'border-red-500' : ''}`}
                />
                {errors.codigoBarras && <p className="text-red-400 text-xs mt-1">{errors.codigoBarras}</p>}
              </div>

              {/* SECTION: Standard Product Stock (Solo editable al crear) */}
              {!isEditing && (
                <div className={`p-4 rounded-2xl border ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
                  <div className="flex justify-between items-center mb-2">
                    <label className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                      {isDecimal ? `Stock Inicial (${form.unidadMedida})` : 'Stock Inicial (Unidades)'}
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
                      min={apiMode ? '0' : (isDecimal ? '0.001' : '1')}
                      step={isDecimal ? '0.001' : '1'}
                      placeholder={isDecimal ? '0.000' : '0'}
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
              )}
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
                {unidadesProducto.map((u) => (
                  <option key={u.codigo_sunat} value={u.codigo_sunat}>{u.label}</option>
                ))}
              </select>
              <p className={`text-[11px] mt-1 ${ds.subtle}`}>
                En productos con variantes, el precio de venta, SKU y código de barras se definen por cada variante en la matriz.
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
                      Personaliza atributos según tu negocio (ej. Medida, Material, Talla, Color).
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

              {/* Atributos Dinámicos */}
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
                          placeholder="Nombre del Atributo (ej. Talla, Color...)"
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

                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={newOptionInputs[attr.id] || ''}
                        onChange={(e) =>
                          setNewOptionInputs({ ...newOptionInputs, [attr.id]: e.target.value })
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddOption(attr.id);
                          }
                        }}
                        placeholder={`Añadir opción para ${attr.nombre}...`}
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

              {/* Matriz de Variantes */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <span className={`text-xs font-bold uppercase ${ds.text}`}>
                    Matriz de Variantes ({variantes.length} combinaciones)
                  </span>
                  <span className="text-xs font-bold text-yellow-500">
                    Stock Consolidado: {totalVariantStock} {form.unidadMedida || 'unid'}
                  </span>
                </div>

                {errors.variantes && (
                  <p className="text-red-400 text-xs mb-2 font-semibold">{errors.variantes}</p>
                )}

                {variantes.length === 0 ? (
                  <div className={`text-xs italic py-6 text-center border-2 border-dashed rounded-xl ${ds.muted}`}>
                    <p>Configura tus atributos arriba y haz clic en <strong>Generar Combinaciones</strong>.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700 max-h-72 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className={theme === 'dark' ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-700'}>
                        <tr>
                          <th className="py-2.5 px-3 text-left">Variante</th>
                          <th className="py-2.5 px-2 text-left">SKU Hijo</th>
                          <th className="py-2.5 px-2 text-left">Cód. Barras</th>
                          {canVerCostos && <th className="py-2.5 px-2 text-center w-24">Costo S/.</th>}
                          <th className="py-2.5 px-2 text-center w-24">Precio S/.</th>
                          <th className="py-2.5 px-2 text-center w-20">
                            {isEditing ? 'Stock Actual' : 'Stock Inicial'}
                          </th>
                          <th className="py-2.5 px-2 text-center w-10"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {variantes.map((v) => (
                          <tr key={v.id} className="border-t border-gray-200 dark:border-gray-700/60 hover:bg-black/5 dark:hover:bg-white/5">
                            <td className="py-2 px-3 font-bold">
                              <Badge color="yellow" size="sm">
                                {getVariantLabel(v)}
                              </Badge>
                            </td>
                            <td className="py-2 px-2">
                              <input
                                value={v.sku || ''}
                                onChange={(e) => updateVariantRow(v.id, 'sku', e.target.value)}
                                placeholder="SKU-001"
                                className={`w-28 px-2 py-1 border rounded text-[11px] font-mono outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2">
                              <div className="flex items-center gap-1">
                                <input
                                  value={v.barcode || ''}
                                  onChange={(e) =>
                                    updateVariantRow(v.id, 'barcode', e.target.value.replace(/\D/g, ''))
                                  }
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
                            {canVerCostos && (
                              <td className="py-2 px-2 text-center">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={v.costo ?? 0}
                                  onChange={(e) =>
                                    updateVariantRow(v.id, 'costo', parseFloat(e.target.value) || 0)
                                  }
                                  className={`w-20 px-2 py-1 text-center font-bold border rounded outline-none ${ds.inputCls}`}
                                />
                              </td>
                            )}
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={v.precio ?? ''}
                                onChange={(e) =>
                                  updateVariantRow(v.id, 'precio', parseFloat(e.target.value) || 0)
                                }
                                className={`w-20 px-2 py-1 text-center font-bold border rounded text-green-500 outline-none ${ds.inputCls}`}
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              {isEditing ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-gray-500/10 text-gray-400 font-bold"
                                  title="Ajustar mediante Kardex o Traspasos"
                                >
                                  <FaLock size={9} /> {v.stock ?? 0}
                                </span>
                              ) : (
                                <input
                                  type="number"
                                  min="0"
                                  step={isDecimal ? '0.001' : '1'}
                                  value={v.stock ?? ''}
                                  onChange={(e) =>
                                    updateVariantRow(
                                      v.id,
                                      'stock',
                                      isDecimal
                                        ? parseFloat(e.target.value) || 0
                                        : parseInt(e.target.value, 10) || 0,
                                    )
                                  }
                                  className={`w-16 px-1.5 py-1 text-center font-bold border rounded outline-none ${ds.inputCls}`}
                                />
                              )}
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

          {/* Imagen del Producto */}
          <div className="space-y-2">
            <label className={`text-xs font-semibold uppercase ${ds.muted}`}>
              Imagen del Producto <span className="text-[10px] font-normal lowercase opacity-80">(opcional: por URL o archivo)</span>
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
                className={`w-full px-3 py-1.5 border rounded-xl text-xs outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
              />
            </div>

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
                onClick={() => setForm((p) => ({ ...p, imagen: null, imagenUrl: '' }))}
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
            disabled={saving || !canSubmit}
            variant="primary"
            className="bg-yellow-500! text-black! hover:bg-yellow-400! font-bold text-sm"
          >
            {isEditing ? 'Guardar Cambios' : 'Registrar en Catálogo'}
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
              disabled={saving}
              onChange={(e) => { setPwd(e.target.value); setPwdError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handlePwdConfirm(); }}
              placeholder="Tu contraseña"
              autoFocus
              className={`w-full px-4 py-2 border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
            />
            <div className="flex gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => { setShowPwdModal(false); setPwd(''); setPwdError(''); }}
                className={`flex-1 py-2 rounded-xl border font-semibold text-sm ${
                  theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                }`}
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

export default AddProductPanel;
