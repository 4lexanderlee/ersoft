/**
 * ERSOFT v1.1 — Importador Masivo de Dataset (Productos y Servicios)
 * Utilidades para normalización, validación, parsing y generación de plantillas.
 */

export const COLUMNS = ['LOTES', 'ALMACEN', 'NOMBRE', 'TIPO', 'UNIDAD_MEDIDA', 'FAMILIA', 'CATEGORIA', 'SUBCATEGORIA', 'PRECIO_VENTA', 'COSTO_UNI', 'COD_BARRAS', 'STOCK', 'IMAGEN_URL', 'DESCRIPCION'];

export const VALID_SUNAT_UMS = new Set([
  'NIU', 'KGM', 'MTR', 'LTR', 'ZZ',
  'UNIDAD', 'KILOGRAMO', 'METRO', 'LITRO',
  'KG', 'M', 'L', 'UND', 'PZA', 'PIEZA', 'SERV', 'SERVICIO',
]);

export const DECIMAL_UMS = new Set([
  'KGM', 'MTR', 'LTR',
  'KILOGRAMO', 'METRO', 'LITRO',
  'KG', 'M', 'L',
]);

export const safeStr = (v) => (v == null ? '' : String(v).trim());

/**
 * Normaliza nombres de encabezado eliminando acentos, caracteres especiales,
 * guiones, espacios y convirtiendo a minúsculas para comparaciones tolerantes.
 */
export const normalizeHeader = (str) => {
  if (str == null) return '';
  return String(str)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_\-/\\.]+/g, '');
};

/**
 * Mapeo de alias comunes tolerantes a mayúsculas, minúsculas, espacios y acentos.
 */
export const COLUMN_ALIASES = {
  LOTES: ['lote', 'lotes'],
  ALMACEN: ['almacen', 'almacenes', 'bodega', 'deposito'],
  NOMBRE: ['nombre', 'item', 'producto', 'servicio', 'nombreproducto', 'nombredelproducto', 'descripcioncorta'],
  TIPO: ['tipo', 'tipodeitem', 'tipoitem'],
  UNIDAD_MEDIDA: ['unidadmedida', 'um', 'unidaddemedida', 'unidad', 'medida'],
  FAMILIA: ['familia', 'familias'],
  CATEGORIA: ['categoria', 'categorias', 'rubro'],
  SUBCATEGORIA: ['subcategoria', 'subcategorias', 'subcat'],
  PRECIO_VENTA: ['precio', 'precioventa', 'preciounitario', 'pvp', 'preciofinal'],
  COSTO_UNI: ['costouni', 'costo', 'costocompra', 'costounitario', 'costoreferencia'],
  'COD_BARRAS': ['codbarras', 'codigobarras', 'codigodebarras', 'barcode', 'codigo', 'codigobarra', 'codbarra'],
  STOCK: ['stock', 'cantidad', 'cant', 'stockinicial'],
  DESCRIPCION: ['descripcion', 'notas', 'nota', 'detalle', 'observaciones', 'desc'],
  'IMAGEN_URL': ['imagenurl', 'imagen', 'urlimagen', 'url', 'fotourl', 'foto', 'image', 'imageurl', 'linkimagen', 'img', 'imgurl'],
};

/**
 * Encuentra el índice de una columna estándar dentro de la cabecera del archivo.
 */
export const findColumnIndex = (headers, colName) => {
  const normHeaders = headers.map(h => normalizeHeader(h));
  const aliases = COLUMN_ALIASES[colName] || [normalizeHeader(colName)];
  for (const alias of aliases) {
    const idx = normHeaders.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
};

/**
 * Normaliza el tipo a 'Producto' o 'Servicio'. Retorna '' si no es válido.
 */
export const normalizeTipo = (rawTipo) => {
  const t = normalizeHeader(rawTipo);
  if (['producto', 'prod', 'productos', 'p', 'product'].includes(t)) return 'Producto';
  if (['servicio', 'serv', 'servicios', 's', 'service'].includes(t)) return 'Servicio';
  return '';
};

/**
 * Normaliza unidad de medida SUNAT oficial.
 */
export const normalizeUnidadMedida = (rawUM, tipo = 'Producto') => {
  const um = safeStr(rawUM).toUpperCase();
  if (!um) {
    return tipo === 'Servicio' ? 'ZZ' : 'NIU';
  }
  if (['KGM', 'KILOGRAMO', 'KG'].includes(um)) return 'KGM';
  if (['MTR', 'METRO', 'M'].includes(um)) return 'MTR';
  if (['LTR', 'LITRO', 'L'].includes(um)) return 'LTR';
  if (['ZZ', 'SERV', 'SERVICIO'].includes(um)) return 'ZZ';
  if (['NIU', 'UNIDAD', 'UND', 'PZA', 'PIEZA'].includes(um)) return 'NIU';
  return um;
};

/**
 * Convierte formatos de fecha comunes de Excel o texto a YYYY-MM-DD.
 */
export const parseExcelDate = (v) => {
  if (v == null || v === '') return '';

  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const s = String(v).trim();
  if (s === '') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const dmySlash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmySlash) {
    const [, d, m, y] = dmySlash;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const dmyDash = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmyDash) {
    const [, d, m, y] = dmyDash;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const num = parseFloat(s);
  if (!isNaN(num) && num > 1000 && /^\d+(\.\d+)?$/.test(s)) {
    try {
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const targetDate = new Date(excelEpoch.getTime() + num * 86400000);
      if (!isNaN(targetDate.getTime()) && targetDate.getUTCFullYear() > 1900) {
        const y = targetDate.getUTCFullYear();
        const m = String(targetDate.getUTCMonth() + 1).padStart(2, '0');
        const d = String(targetDate.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    } catch {
      /* ignore */
    }
  }

  return '';
};

/**
 * Normaliza una fila individual a un objeto plano con las claves canónicas de COLUMNS.
 */
export const parseDatasetRow = (rawRow, colIndices = {}) => {
  const obj = {};
  const isArray = Array.isArray(rawRow);

  COLUMNS.forEach((col, defaultIdx) => {
    let val = '';
    if (isArray) {
      const idx = Object.hasOwn(colIndices, col) ? colIndices[col] : defaultIdx;
      val = rawRow[idx] != null ? rawRow[idx] : '';
    } else {
      if (rawRow[col] != null && rawRow[col] !== '') {
        val = rawRow[col];
      } else {
        const aliases = COLUMN_ALIASES[col] || [normalizeHeader(col)];
        for (const [key, rawVal] of Object.entries(rawRow)) {
          if (aliases.includes(normalizeHeader(key)) && rawVal != null && rawVal !== '') {
            val = rawVal;
            break;
          }
        }
      }
    }

    obj[col] = val !== '' && val != null ? String(val).trim() : '';
  });

  return obj;
};

/**
 * Parsea matriz completa (cabecera + filas de datos)
 */
export const parseDatasetMatrix = (headers, rows) => {
  const colIndices = {};
  COLUMNS.forEach(col => {
    colIndices[col] = findColumnIndex(headers, col);
  });

  return rows
    .filter(r => (Array.isArray(r) ? r.some(c => c !== '' && c != null) : Boolean(r)))
    .map(r => parseDatasetRow(r, colIndices));
};

/**
 * Valida una fila individual según reglas de negocio RN-01, RN-02, RN-05, etc.
 */
export const validateRow = (row, rowIndex, lotes = [], existingBarcodes = new Set(), almacenes = []) => {
  const errs = [];
  const tipo = normalizeTipo(row['TIPO']);

  if (!tipo) {
    errs.push(`Fila ${rowIndex}: Tipo inválido "${row['TIPO'] || ''}" (debe ser Producto o Servicio)`);
  }

  // Validación de Nombre
  if (!safeStr(row['NOMBRE'])) {
    errs.push(`Fila ${rowIndex}: Nombre es obligatorio`);
  }

  // Validación de Precio
  const precioStr = safeStr(row['PRECIO_VENTA']);
  if (!precioStr || !Number.isFinite(Number(precioStr)) || Number(precioStr) < 0) {
    errs.push(`Fila ${rowIndex}: Precio inválido`);
  }

  // Validación de U.M.
  const rawUM = safeStr(row['UNIDAD_MEDIDA']);
  if (rawUM !== '' && !VALID_SUNAT_UMS.has(rawUM.toUpperCase())) {
    errs.push(`Fila ${rowIndex}: Unidad de Medida "${rawUM}" inválida. Usa NIU, KGM, MTR, LTR o ZZ.`);
  }

  // Reglas específicas de PRODUCTOS
  if (tipo === 'Producto') {
    // Costo obligatorio
    const costoStr = safeStr(row['COSTO_UNI']);
    if (!costoStr || !Number.isFinite(Number(costoStr)) || Number(costoStr) < 0) {
      errs.push(`Fila ${rowIndex}: Costo inválido (Deje en 0 mínimo)`);
    }

    // Lote obligatorio y activo
    if (!safeStr(row['LOTES'])) {
      errs.push(`Fila ${rowIndex}: Lote es obligatorio para Productos`);
    } else {
      const loteExists = lotes.some(
        l => safeStr(l.nombre).toLowerCase() === safeStr(row['LOTES']).toLowerCase() && l.estado === 'Activo'
      );
      if (!loteExists) {
        errs.push(`Fila ${rowIndex}: Lote "${row['LOTES']}" no existe o no está activo`);
      }
    }

    if (resolveProductLocation(row, lotes, almacenes).length !== 1) {
      errs.push(`Fila ${rowIndex}: ALMACEN y LOTES deben identificar un único lote activo de un almacén permitido`);
    }

    // Validación de Stock
    const stockStr = safeStr(row['STOCK']);
    const isDecimal = DECIMAL_UMS.has(normalizeUnidadMedida(rawUM, 'Producto'));
    if (stockStr !== '') {
      const stockNum = Number(stockStr);
      if (!Number.isFinite(stockNum) || stockNum < 0) {
        errs.push(`Fila ${rowIndex}: Stock debe ser un número positivo (o 0)`);
      } else if (!isDecimal && !Number.isInteger(stockNum)) {
        errs.push(`Fila ${rowIndex}: Stock en NIU debe ser entero`);
      }
    }
  }

  // Reglas específicas de SERVICIOS (RN-05)
  if (tipo === 'Servicio') {
    const costoStr = safeStr(row['COSTO_UNI']);
    if (costoStr !== '' && (!Number.isFinite(Number(costoStr)) || Number(costoStr) < 0)) {
      errs.push(`Fila ${rowIndex}: Costo de servicio inválido (debe ser número >= 0 o dejarse en blanco)`);
    }
  }

  // Código de barras (válido si se define)
  const barcode = safeStr(row['COD_BARRAS']);
  if (barcode !== '') {
    if (!/^\d{6,}$/.test(barcode)) {
      errs.push(`Fila ${rowIndex}: Código de barras "${barcode}" debe tener mínimo 6 dígitos numéricos`);
    } else if (existingBarcodes.has(barcode)) {
      errs.push(`Fila ${rowIndex}: Código de barras "${barcode}" ya está en uso`);
    }
  }

  return errs;
};

/**
 * Transforma una fila estandarizada en el objeto que recibe InventarioContext.
 * Importa productos estándar; las variantes se configuran manualmente. Servicios sin lote ni almacén (RN-05),
 * e imágenes por URL guardadas tanto en `imagen` como en `imagenUrl`.
 */
export const transformRowToItem = (
  row,
  { lotes = [], almacenes = [], defaultSucursalId = '1' } = {}
) => {
  const tipo = normalizeTipo(row['TIPO']) || 'Producto';
  const rawUM = safeStr(row['UNIDAD_MEDIDA']);
  const unidadMedida = normalizeUnidadMedida(rawUM, tipo);
  const isDecimal = DECIMAL_UMS.has(unidadMedida);

  const familia = safeStr(row['FAMILIA']);
  const categoria = safeStr(row['CATEGORIA']);
  const subcategoria = safeStr(row['SUBCATEGORIA']);
  const cats = [categoria, familia].filter(Boolean);

  const imgUrl = safeStr(row['IMAGEN_URL']) || null;
  const precio = parseFloat(safeStr(row['PRECIO_VENTA'])) || 0;
  const costo = parseFloat(safeStr(row['COSTO_UNI'])) || 0;
  const descripcion = safeStr(row['DESCRIPCION']) || '';
  const codigoBarras = safeStr(row['COD_BARRAS']) || null;

  if (tipo === 'Servicio') {
    return {
      tipo: 'Servicio',
      nombre: safeStr(row['NOMBRE']),
      precio,
      costo,
      unidadMedida: unidadMedida || 'ZZ',
      descripcion,
      sucursalId: defaultSucursalId || '1',
      familia: familia || 'Servicios',
      categoria: categoria || 'General',
      subcategoria: subcategoria || '',
      categorias: cats.length > 0 ? cats : ['Servicios'],
      imagen: imgUrl,
      imagenUrl: imgUrl,
      codigoBarras,
      ventas_acumuladas: 0,
    };
  }

  // PRODUCTO
  const matches = resolveProductLocation(row, lotes, almacenes);
  if (matches.length !== 1) throw new Error('ALMACEN y LOTES no identifican un lote activo único.');
  const { lote, almacen: resolvedAlmacen } = matches[0];

  const rawStock = safeStr(row['STOCK']);
  let stockVal = 0;
  if (rawStock !== '') {
    stockVal = isDecimal ? (parseFloat(rawStock) || 0) : (parseInt(rawStock, 10) || 0);
  }

  return {
    tipo: 'Producto',
    nombre: safeStr(row['NOMBRE']),
    precio,
    costo,
    unidadMedida,
    permite_decimales: isDecimal,
    familia: familia || 'Textil y Moda',
    categoria: categoria || 'General',
    subcategoria: subcategoria || '',
    categorias: cats.length > 0 ? cats : ['General'],
    tipoProducto: 'ESTANDAR',
    variantes: [],
    stock: stockVal,
    codigoBarras,
    imagen: imgUrl,
    imagenUrl: imgUrl,
    descripcion,
    loteId: lote?.id || null,
    almacenId: resolvedAlmacen.id,
    sucursalId: resolvedAlmacen.sucursalId,
    ventas_acumuladas: 0,
  };
};

/**
 * Retorna las filas y cabeceras de ejemplo para la Plantilla Oficial ERSOFT v1.1.
 */
export const getOfficialSampleDataset = (activeLoteName = 'Lote Apertura 2025', activeAlmacenName = 'Almacén Central Principal') => {
  const sampleRows = [
    {
      'LOTES': activeLoteName,
      'ALMACEN': activeAlmacenName,
      'NOMBRE': 'Polo Jersey Clásico Algodón',
      'TIPO': 'Producto',
      'UNIDAD_MEDIDA': 'NIU',
      'FAMILIA': 'Textil y Moda',
      'CATEGORIA': 'Polos',
      'SUBCATEGORIA': 'Manga Corta',
      'PRECIO_VENTA': 39.90,
      'COSTO_UNI': 18.00,
      'COD_BARRAS': '775900000001',
      'STOCK': 40,
      'DESCRIPCION': 'Polo 100% algodón peinado nacional 30/1',
      'IMAGEN_URL': 'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=500',
    },
    {
      'LOTES': activeLoteName,
      'ALMACEN': activeAlmacenName,
      'NOMBRE': 'Hilado de Cono Industrial',
      'TIPO': 'Producto',
      'UNIDAD_MEDIDA': 'KGM',
      'FAMILIA': 'Insumos y Materiales',
      'CATEGORIA': 'Avíos y Fornituras',
      'SUBCATEGORIA': 'Hilos 40/2',
      'PRECIO_VENTA': 44.00,
      'COSTO_UNI': 21.00,
      'COD_BARRAS': '775900000002',
      'STOCK': 85.500,
      'DESCRIPCION': 'Cono pesado en báscula digital con decimales',
      'IMAGEN_URL': 'https://images.unsplash.com/photo-1584992236310-6edddc08acff?w=500',
    },
    {
      'LOTES': activeLoteName,
      'ALMACEN': activeAlmacenName,
      'NOMBRE': 'Tela Algodón Pima 50/1',
      'TIPO': 'Producto',
      'UNIDAD_MEDIDA': 'MTR',
      'FAMILIA': 'Insumos y Materiales',
      'CATEGORIA': 'Telas',
      'SUBCATEGORIA': 'Algodón Jersey 30/1',
      'PRECIO_VENTA': 29.50,
      'COSTO_UNI': 14.20,
      'COD_BARRAS': '775900000003',
      'STOCK': 125.750,
      'DESCRIPCION': 'Rollo métrico vendido al corte fraccionado',
      'IMAGEN_URL': 'https://images.unsplash.com/photo-1604014237800-1c9102c219da?w=500',
    },
    {
      'LOTES': '',
      'ALMACEN': '',
      'NOMBRE': 'Servicio de Estampado Serigráfico Textil',
      'TIPO': 'Servicio',
      'UNIDAD_MEDIDA': 'ZZ',
      'FAMILIA': 'Servicios',
      'CATEGORIA': 'Servicios Textiles',
      'SUBCATEGORIA': 'Estampados',
      'PRECIO_VENTA': 12.00,
      'COSTO_UNI': 0,
      'COD_BARRAS': '',
      'STOCK': '',
      'DESCRIPCION': 'Servicio operativo sin control de kardex físico',
      'IMAGEN_URL': 'https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?w=500',
    },
    {
      'LOTES': '',
      'ALMACEN': '',
      'NOMBRE': 'Servicio de Bordado Computarizado',
      'TIPO': 'Servicio',
      'UNIDAD_MEDIDA': 'ZZ',
      'FAMILIA': 'Servicios',
      'CATEGORIA': 'Bordados',
      'SUBCATEGORIA': 'Institucional',
      'PRECIO_VENTA': 18.50,
      'COSTO_UNI': 0,
      'COD_BARRAS': '',
      'STOCK': '',
      'DESCRIPCION': 'Bordado frontal en alta definición con hilo de seda',
      'IMAGEN_URL': 'https://images.unsplash.com/photo-1558769132-cb1aea458c5e?w=500',
    },
  ];

  return {
    headers: COLUMNS,
    sampleRows: sampleRows.map(row => Object.fromEntries(COLUMNS.map(column => [column, row[column] ?? '']))),
  };
};

/** Resolve the pair together: names may repeat across warehouses. */
export const resolveProductLocation = (row, lotes, almacenes) => {
  const warehouses = almacenes.filter(a => safeStr(a.nombre).toLowerCase() === safeStr(row.ALMACEN).toLowerCase());
  return lotes.filter(l => l.estado === 'Activo' && safeStr(l.nombre).toLowerCase() === safeStr(row.LOTES).toLowerCase())
    .flatMap(lote => warehouses.filter(a => String(a.id) === String(lote.almacenId)).map(almacen => ({ lote, almacen })));
};

export const validateDatasetHeaders = headers => COLUMNS.flatMap(column => {
  const matches = headers.filter(header => COLUMN_ALIASES[column].includes(normalizeHeader(header)));
  return matches.length === 1 ? [] : [matches.length ? 'Columna duplicada: ' + column : 'Falta la columna: ' + column];
});
