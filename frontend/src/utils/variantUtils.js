/**
 * Utility functions for Dynamic Product Variants in ERSOFT
 * Supports arbitrary business types (apparel, mechanics, hardware, electronics, etc.)
 */

export const generateUniqueBarcode = () => {
  return '775' + String(Date.now()).slice(-6) + String(Math.floor(100 + Math.random() * 900));
};

const hasNonEmptyValue = (val) =>
  val !== undefined && val !== null && String(val).trim() !== '';

const normalizeAttrKey = (key) => String(key ?? '').trim().toLowerCase();

const normalizeAttrVal = (val) => String(val ?? '').trim().toLowerCase();

const lookupNormalizedAttr = (attrMap, attrName) => {
  if (!attrMap || typeof attrMap !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(attrMap, attrName) && hasNonEmptyValue(attrMap[attrName])) {
    return attrMap[attrName];
  }
  const target = normalizeAttrKey(attrName);
  if (!target) return undefined;
  for (const [k, v] of Object.entries(attrMap)) {
    if (normalizeAttrKey(k) === target && hasNonEmptyValue(v)) {
      return v;
    }
  }
  return undefined;
};

/**
 * Consistently extracts a clean `{ atributo: valor }` map from a variant,
 * merging `atributos`, `atributos_json`, and legacy `talla` / `color` fields
 * without overwriting keys already present.
 */
export const getVariantAttributesMap = (variant) => {
  if (!variant || typeof variant !== 'object') return {};

  const result = {};
  const seenKeys = new Set();

  const appendFromObject = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    Object.entries(obj).forEach(([rawKey, rawVal]) => {
      const cleanKey = String(rawKey ?? '').trim();
      const normKey = normalizeAttrKey(cleanKey);
      if (!cleanKey || !normKey || seenKeys.has(normKey) || !hasNonEmptyValue(rawVal)) {
        return;
      }
      result[cleanKey] = String(rawVal).trim();
      seenKeys.add(normKey);
    });
  };

  appendFromObject(variant.atributos);
  appendFromObject(variant.atributos_json);

  if (hasNonEmptyValue(variant.talla) && !seenKeys.has('talla')) {
    result.Talla = String(variant.talla).trim();
    seenKeys.add('talla');
  }
  if (hasNonEmptyValue(variant.color) && !seenKeys.has('color')) {
    result.Color = String(variant.color).trim();
    seenKeys.add('color');
  }

  return result;
};

/**
 * Returns a descriptive human-readable label for a variant,
 * supporting dynamic attributes (Medida, Rosca, Voltaje, etc.)
 * as well as legacy/fallback talla & color.
 */
export const getVariantLabel = (v) => {
  if (!v) return '';
  if (v.nombre_variante && typeof v.nombre_variante === 'string' && v.nombre_variante.trim()) {
    return v.nombre_variante;
  }
  const attrMap = getVariantAttributesMap(v);
  const parts = Object.entries(attrMap).map(([k, val]) => `${k}: ${val}`);
  if (parts.length > 0) return parts.join(' / ');
  return v.sku || v.barcode || 'Variante';
};

/**
 * Returns short badge text (e.g. "1/2\" · Bronce" or "M · Azul")
 */
export const getVariantShortLabel = (v) => {
  if (!v) return '';
  const attrMap = getVariantAttributesMap(v);
  const vals = Object.values(attrMap).filter(Boolean);
  if (vals.length > 0) return vals.join(' · ');
  return v.nombre_variante || v.sku || 'Var';
};

/**
 * Cartesian product of attribute option arrays:
 * attributes = [
 *   { nombre: 'Medida', opciones: ['1/2', '3/4'] },
 *   { nombre: 'Rosca', opciones: ['NPT', 'BSP'] }
 * ]
 * Returns:
 * [
 *   { Medida: '1/2', Rosca: 'NPT' },
 *   { Medida: '1/2', Rosca: 'BSP' },
 *   { Medida: '3/4', Rosca: 'NPT' },
 *   { Medida: '3/4', Rosca: 'BSP' }
 * ]
 */
export const generateCartesianCombinations = (attributes) => {
  const validAttrs = attributes.filter(a => a.nombre?.trim() && Array.isArray(a.opciones) && a.opciones.length > 0);
  if (validAttrs.length === 0) return [];

  return validAttrs.reduce((acc, currAttr) => {
    const attrName = currAttr.nombre.trim();
    const options = currAttr.opciones;
    const nextAcc = [];
    acc.forEach(prevComb => {
      options.forEach(opt => {
        nextAcc.push({
          ...prevComb,
          [attrName]: opt,
        });
      });
    });
    return nextAcc;
  }, [{}]);
};

/**
 * Normalizes an editItem or product to extract its attribute definitions.
 * When `includeDefaultTemplate` is false (e.g. POS variant selector), returns `[]`
 * if no real attributes can be derived instead of fabricating template dimensions.
 */
export const getProductAttributeDefs = (product, { includeDefaultTemplate = true } = {}) => {
  const rawAtributosDef = Array.isArray(product?.atributosDef)
    ? product.atributosDef
    : Array.isArray(product?.atributos_json?.atributosDef)
      ? product.atributos_json.atributosDef
      : null;

  if (Array.isArray(rawAtributosDef) && rawAtributosDef.length > 0) {
    const validDefs = rawAtributosDef
      .filter(
        (a) =>
          a
          && typeof a.nombre === 'string'
          && a.nombre.trim() !== ''
          && Array.isArray(a.opciones)
          && a.opciones.length > 0,
      )
      .map((a, idx) => ({
        ...a,
        id: a.id || `attr-${idx + 1}`,
        nombre: a.nombre.trim(),
        opciones: [...new Set(a.opciones.map((o) => String(o ?? '').trim()).filter(Boolean))],
      }))
      .filter((a) => a.opciones.length > 0);
    if (validDefs.length > 0) return validDefs;
  }

  // Derive from product.variantes using normalized attribute maps (supports atributos, atributos_json, legacy talla/color)
  if (Array.isArray(product?.variantes) && product.variantes.length > 0) {
    const sourceVariants = includeDefaultTemplate
      ? product.variantes.filter(Boolean)
      : product.variantes.filter((v) => v && v.activo !== false);

    const attrEntries = new Map();
    sourceVariants.forEach((v) => {
      const map = getVariantAttributesMap(v);
      Object.entries(map).forEach(([k, val]) => {
        const normKey = normalizeAttrKey(k);
        if (!normKey || !hasNonEmptyValue(val)) return;
        if (!attrEntries.has(normKey)) {
          attrEntries.set(normKey, { nombre: k, opciones: new Set() });
        }
        attrEntries.get(normKey).opciones.add(String(val).trim());
      });
    });

    if (attrEntries.size > 0) {
      return Array.from(attrEntries.values()).map((entry, idx) => ({
        id: `attr-${idx + 1}`,
        nombre: entry.nombre,
        opciones: Array.from(entry.opciones),
      }));
    }
  }

  // Fallback to tallas & colores if present
  const defs = [];
  if (Array.isArray(product?.tallas) && product.tallas.length > 0) {
    const opciones = [...new Set(product.tallas.map((t) => String(t ?? '').trim()).filter(Boolean))];
    if (opciones.length > 0) {
      defs.push({ id: 'attr-talla', nombre: 'Talla', opciones });
    }
  }
  if (Array.isArray(product?.colores) && product.colores.length > 0) {
    const opciones = [...new Set(product.colores.map((c) => String(c ?? '').trim()).filter(Boolean))];
    if (opciones.length > 0) {
      defs.push({ id: 'attr-color', nombre: 'Color', opciones });
    }
  }
  if (defs.length > 0) return defs;

  if (!includeDefaultTemplate) return [];

  // Default starting templates for new products in AddProductPanel
  return [
    { id: `attr-${Date.now()}-1`, nombre: 'Talla / Medida', opciones: ['S', 'M', 'L'] },
    { id: `attr-${Date.now()}-2`, nombre: 'Color / Acabado', opciones: ['Negro', 'Blanco'] },
  ];
};

/**
 * Finds the active variant that strictly matches EVERY attribute in `attributeDefs`
 * against `selectedAttrs` (case-insensitive & trimmed).
 * Never falls back silently to `variantes[0]`; returns `null` when no exact match exists.
 */
export const findMatchingVariant = (variantes = [], attributeDefs = [], selectedAttrs = {}) => {
  if (!Array.isArray(variantes) || variantes.length === 0) return null;
  if (!Array.isArray(attributeDefs) || attributeDefs.length === 0) return null;
  if (!selectedAttrs || typeof selectedAttrs !== 'object') return null;

  const activeVariantes = variantes.filter((v) => v && v.activo !== false);
  if (activeVariantes.length === 0) return null;

  const requiredSelections = [];
  for (const attr of attributeDefs) {
    const attrName = String(attr?.nombre ?? '').trim();
    if (!attrName) return null;
    const selVal = lookupNormalizedAttr(selectedAttrs, attrName);
    if (!hasNonEmptyValue(selVal)) return null;
    requiredSelections.push({ attrName, normVal: normalizeAttrVal(selVal) });
  }

  return (
    activeVariantes.find((v) => {
      const vMap = getVariantAttributesMap(v);
      return requiredSelections.every(({ attrName, normVal }) => {
        const varVal = lookupNormalizedAttr(vMap, attrName);
        if (!hasNonEmptyValue(varVal)) return false;
        return normalizeAttrVal(varVal) === normVal;
      });
    }) || null
  );
};

/**
 * Canonical cart line key for a product variant across POS, CRM preload and sessionStorage drafts.
 */
export const buildVariantCartKey = (parentProductId, variantId) =>
  `${parentProductId}::${variantId}`;

const toAllowedAlmacenSet = (allowedAlmacenIds) => {
  if (allowedAlmacenIds instanceof Set) return allowedAlmacenIds;
  if (Array.isArray(allowedAlmacenIds)) return new Set(allowedAlmacenIds.map(String));
  return null;
};

const matchesBranchAndFilters = (existencia, { userSucursalId, allowedSet, almacenFilter, loteFilter }) => {
  const almId = String(existencia?.almacen_id ?? existencia?.almacenId ?? '');
  const rowSucId = String(existencia?.sucursal_id ?? existencia?.sucursalId ?? '');
  const inBranch =
    (allowedSet && allowedSet.size > 0 && allowedSet.has(almId))
    || (userSucursalId && rowSucId === userSucursalId)
    || (!userSucursalId && (!allowedSet || allowedSet.size === 0));

  if (!inBranch) return false;
  if (almacenFilter && almId !== String(almacenFilter)) return false;
  const lotId = String(existencia?.lote_id ?? existencia?.loteId ?? '');
  if (loteFilter && lotId !== String(loteFilter)) return false;
  return true;
};

/**
 * Resolves available stock, almacenId and loteId for a specific variant under the active
 * branch / almacen / lote context. Uses `product.existencias` when available (API mode)
 * and falls back to variant/product fields in local simulated mode.
 */
export const resolveVariantInventory = (product, variant, context = {}) => {
  const {
    sucursalId = null,
    allowedAlmacenIds = null,
    almacenFilter = '',
    loteFilter = '',
    defaultAlmacenId = null,
  } = context || {};

  const userSucursalId =
    sucursalId !== null && sucursalId !== undefined && String(sucursalId).trim() !== ''
      ? String(sucursalId)
      : '';
  const allowedSet = toAllowedAlmacenSet(allowedAlmacenIds);
  const existencias = Array.isArray(product?.existencias) ? product.existencias : [];

  if (existencias.length > 0) {
    const targetVarId = String(variant?.id ?? '');
    const matching = existencias.filter((e) => {
      if (!e || String(e.variante_id ?? e.varianteId ?? '') !== targetVarId) return false;
      return matchesBranchAndFilters(e, { userSucursalId, allowedSet, almacenFilter, loteFilter });
    });

    const rawStock = matching.reduce(
      (sum, e) => sum + Math.max(0, Number(e.stock_actual ?? e.stock ?? 0)),
      0,
    );
    const primary =
      matching.find((e) => Number(e.stock_actual ?? e.stock ?? 0) > 0)
      || matching[0]
      || null;

    const resolvedAlmacen =
      primary?.almacen_id
      ?? primary?.almacenId
      ?? (almacenFilter || null)
      ?? variant?.almacenId
      ?? product?.almacenId
      ?? defaultAlmacenId
      ?? null;
    const resolvedLote =
      primary?.lote_id
      ?? primary?.loteId
      ?? (loteFilter || null)
      ?? variant?.loteId
      ?? product?.loteId
      ?? null;

    return {
      stock: Number(rawStock.toFixed(3)),
      almacenId: resolvedAlmacen ? String(resolvedAlmacen) : null,
      loteId: resolvedLote ? String(resolvedLote) : null,
    };
  }

  const localStock = Math.max(0, Number(variant?.stock ?? variant?.stock_actual ?? 0));
  const localAlmacen =
    variant?.almacenId
    ?? variant?.almacen_id
    ?? product?.almacenId
    ?? product?.almacen_id
    ?? defaultAlmacenId
    ?? null;
  const localLote =
    variant?.loteId
    ?? variant?.lote_id
    ?? product?.loteId
    ?? product?.lote_id
    ?? null;

  return {
    stock: Number(localStock.toFixed(3)),
    almacenId: localAlmacen ? String(localAlmacen) : null,
    loteId: localLote ? String(localLote) : null,
  };
};

/**
 * Resolves the visible stock of a product under the active branch / almacen / lote context.
 * For products with variants, sums the resolved stock of active variants so the catalog card
 * matches the VariantSelectorModal availability.
 */
export const resolveProductStockForContext = (product, context = {}) => {
  if (!product) return 0;
  if (Array.isArray(product.variantes) && product.variantes.length > 0) {
    const activeVariantes = product.variantes.filter((v) => v && v.activo !== false);
    const total = activeVariantes.reduce(
      (sum, v) => sum + resolveVariantInventory(product, v, context).stock,
      0,
    );
    return Number(total.toFixed(3));
  }

  const existencias = Array.isArray(product.existencias) ? product.existencias : [];
  if (existencias.length > 0) {
    const {
      sucursalId = null,
      allowedAlmacenIds = null,
      almacenFilter = '',
      loteFilter = '',
    } = context || {};
    const userSucursalId =
      sucursalId !== null && sucursalId !== undefined && String(sucursalId).trim() !== ''
        ? String(sucursalId)
        : '';
    const allowedSet = toAllowedAlmacenSet(allowedAlmacenIds);
    const matching = existencias.filter((e) =>
      e && matchesBranchAndFilters(e, { userSucursalId, allowedSet, almacenFilter, loteFilter }),
    );
    const total = matching.reduce(
      (sum, e) => sum + Math.max(0, Number(e.stock_actual ?? e.stock ?? 0)),
      0,
    );
    return Number(total.toFixed(3));
  }

  return Number(Math.max(0, Number(product.stock ?? 0)).toFixed(3));
};
