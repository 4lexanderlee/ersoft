/**
 * Utility functions for Dynamic Product Variants in ERSOFT
 * Supports arbitrary business types (apparel, mechanics, hardware, electronics, etc.)
 */

export const generateUniqueBarcode = () => {
  return '775' + String(Date.now()).slice(-6) + String(Math.floor(100 + Math.random() * 900));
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
  if (v.atributos && typeof v.atributos === 'object') {
    const parts = Object.entries(v.atributos)
      .filter(([_, val]) => val !== undefined && val !== null && String(val).trim() !== '')
      .map(([k, val]) => `${k}: ${val}`);
    if (parts.length > 0) return parts.join(' / ');
  }
  const parts = [];
  if (v.talla) parts.push(`Talla: ${v.talla}`);
  if (v.color) parts.push(`Color: ${v.color}`);
  if (parts.length > 0) return parts.join(' / ');
  return v.sku || v.barcode || 'Variante';
};

/**
 * Returns short badge text (e.g. "1/2\" · Bronce" or "M · Azul")
 */
export const getVariantShortLabel = (v) => {
  if (!v) return '';
  if (v.atributos && typeof v.atributos === 'object') {
    const vals = Object.values(v.atributos).filter(Boolean);
    if (vals.length > 0) return vals.join(' · ');
  }
  const parts = [];
  if (v.talla) parts.push(v.talla);
  if (v.color) parts.push(v.color);
  if (parts.length > 0) return parts.join(' · ');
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
 * Normalizes an editItem or product to extract its attribute definitions
 */
export const getProductAttributeDefs = (product) => {
  if (Array.isArray(product?.atributosDef) && product.atributosDef.length > 0) {
    return product.atributosDef;
  }
  // Try to derive from product.variantes if present
  if (Array.isArray(product?.variantes) && product.variantes.length > 0) {
    const attrKeys = new Set();
    product.variantes.forEach(v => {
      if (v.atributos && typeof v.atributos === 'object') {
        Object.keys(v.atributos).forEach(k => attrKeys.add(k));
      }
    });
    if (attrKeys.size > 0) {
      return Array.from(attrKeys).map((name, idx) => {
        const opciones = [
          ...new Set(
            product.variantes
              .map(v => v.atributos?.[name])
              .filter(Boolean)
          ),
        ];
        return {
          id: `attr-${idx + 1}`,
          nombre: name,
          opciones,
        };
      });
    }
  }
  // Fallback to tallas & colores if present
  const defs = [];
  if (Array.isArray(product?.tallas) && product.tallas.length > 0) {
    defs.push({ id: 'attr-talla', nombre: 'Talla', opciones: product.tallas });
  }
  if (Array.isArray(product?.colores) && product.colores.length > 0) {
    defs.push({ id: 'attr-color', nombre: 'Color', opciones: product.colores });
  }
  if (defs.length > 0) return defs;

  // Default starting templates for new products
  return [
    { id: `attr-${Date.now()}-1`, nombre: 'Talla / Medida', opciones: ['S', 'M', 'L'] },
    { id: `attr-${Date.now()}-2`, nombre: 'Color / Acabado', opciones: ['Negro', 'Blanco'] },
  ];
};
