import React, { useState, useRef, useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useInventario } from '../context/InventarioContext';
import { useEmpresa } from '../context/EmpresaContext';
import { useAuth } from '../context/AuthContext';
import { simulatedClients } from '../data/simulatedClients';
import {
  FaArrowLeft, FaSearch, FaShoppingCart, FaTrash, FaImage,
  FaPlus, FaMinus, FaTimes, FaChevronDown, FaChevronUp,
  FaLock, FaCashRegister, FaLayerGroup, FaCheckCircle,
} from 'react-icons/fa';
import { MdTune } from 'react-icons/md';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import { useCRM } from '../context/CRMContext';
import { useFinanzas } from '../context/FinanzasContext';
import {
  useSeriesQuery,
  useSucursalesQuery,
  useTiposDocumentoQuery,
} from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import {
  useCajaActivaQuery,
  usePosInvalidation,
  usePromocionesQuery,
} from '../hooks/usePosQueries';
import { useDS } from '../hooks/useDS';
import { isApiEnabled } from '../services/apiClient';
import posService, {
  formatPosApiError,
  isUuid,
  resolveSerieComprobanteForSale,
  resolveTipoDocumentoId,
} from '../services/posService';
import { todayLima, getBranches } from '../utils/businessData';
import {
  resolveAccountForPaymentMethod,
  resolveQrForPaymentMethod,
} from '../utils/treasuryLedger';
import {
  validateSale,
  validateQuoteForCRM,
  buildQuoteSignature,
  calculateCreditSummary,
  resolvePosAccessState,
  resolveVentasRouteGuard,
  hasCartItems,
  getActivePosPaymentMethods,
  getAvailablePosAccounts,
  allowsDecimals,
  getUnitLabel,
  getNubefactUnitCode,
  hasProductVariants,
  normalizeQty,
  calcExactSubtotal,
  calcCartTotals,
  normalizeBillingMode,
  resolveNubefactClientDocType,
  resolveCanalEmision,
  resolveInitialSunatStatus,
  formatDateToNubefact,
  nubefactDateToIso,
  addDaysIso,
  generateVentaAlCredito,
  isValidPassportNumber,
  NUBEFACT_TIPO_COMPROBANTE,
  ADELANTO_METHOD_TO_KEY,
  POS_DRAFT_STORAGE_KEY,
  TOP_DEMAND_LIMIT,
} from '../utils/saleRules';
import Card from '../components/ui/Card';
import Input from '../components/ui/Input';
import Btn from '../components/ui/Btn';
import Badge from '../components/ui/Badge';
import {
  validateDocNumber, validatePhone, validateEmail,
  validateName, sanitizeName, sanitizePhone, sanitizeDocNumber,
} from '../utils/clientValidations';
import {
  getVariantLabel,
  getVariantAttributesMap,
  getProductAttributeDefs,
  findMatchingVariant,
  buildVariantCartKey,
  resolveVariantInventory,
  resolveProductStockForContext,
} from '../utils/variantUtils';


/* ─────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────── */
const DOC_TYPES = ['DNI', 'CE', 'RUC', 'PASAPORTE', '-'];
const DOC_TYPE_LABELS = {
  DNI: 'DNI',
  CE: 'CE',
  RUC: 'RUC',
  PASAPORTE: 'Pasaporte',
  '-': 'Varios (-)',
};
const SALE_TYPES = ['Ticket', 'Boleta', 'Factura', 'Cotizar'];

const loadPosDraft = () => {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(POS_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

const savePosDraft = (draft) => {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(POS_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
};

const clearPosDraft = () => {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(POS_DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
};

const hydratePreloadCart = (rawPreloadCart = [], productos = [], servicios = []) =>
  (Array.isArray(rawPreloadCart) ? rawPreloadCart : []).reduce((rows, line) => {
    if (!line?.item) return rows;
    const type = line.item._type || (String(line.item.tipo || '').toUpperCase() === 'SERVICIO' ? 'Servicio' : 'Producto');
    const lookupParentId = line.item.parentProductId ?? line.item.id;
    const source = (type === 'Servicio' ? servicios : productos).find(
      (p) => String(p.id) === String(lookupParentId)
        && p.nombre === (line.item.nombreBase || line.item.nombre),
    );
    const rawBase = { ...source, ...line.item, precio: line.item.precio, _type: type };
    const isDec = allowsDecimals(rawBase);
    const qty = normalizeQty(line.qty, isDec);
    if (qty <= 0) return rows;
    const resolvedParentId = rawBase.parentProductId || source?.id || rawBase.id;
    const key = rawBase.varianteId
      ? buildVariantCartKey(resolvedParentId, rawBase.varianteId)
      : `${type}-${rawBase.id}`;
    const baseItem = rawBase.varianteId
      ? { ...rawBase, id: key, parentProductId: resolvedParentId }
      : rawBase;
    const getRowKey = (row) => (
      row.cartKey
      || (row.item.varianteId
        ? buildVariantCartKey(row.item.parentProductId || row.item.id, row.item.varianteId)
        : `${row.item._type}-${row.item.id}`)
    );
    const exists = rows.some((row) => getRowKey(row) === key);
    if (exists) {
      return rows.map((row) => (
        getRowKey(row) === key ? { ...row, qty: normalizeQty(row.qty + qty, isDec) } : row
      ));
    }
    return [...rows, { cartKey: key, item: baseItem, qty }];
  }, []);

const computeCartPromotionsDiscount = (
  cart = [],
  sucursalId = '1',
  appliedCodes = [],
  promosSource = null,
) => {
  try {
    let promos = promosSource;
    if (!Array.isArray(promos)) {
      if (isApiEnabled()) {
        promos = [];
      } else {
        const saved = localStorage.getItem('ersoft_promociones');
        promos = saved ? JSON.parse(saved) : [
          { id: '1', nombre: 'PRUEBA DEF', tipo: 'coupon', valorTipo: '%', valor: 50, codigo: 'PRUEBA2', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-27' },
          { id: '2', nombre: 'PRUEBA 10', tipo: 'coupon', valorTipo: '%', valor: 40, codigo: 'INV2026', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-29', vigenciaHasta: '2026-08-30' },
          { id: '3', nombre: '40% TODO', tipo: 'product', valorTipo: '%', valor: 40, sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-23' },
          { id: '4', nombre: '30% TODO', tipo: 'product', valorTipo: '%', valor: 30, sucursales: 'global', estado: 'Activo', aplicaA: 'categoria', aplicaId: 'Bebidas', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-22' },
          { id: '5', nombre: '3x2', tipo: 'qty', valorTipo: 'PEN', valor: 0, sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', qtyX: 3, qtyY: 2, qtyTipo: 'gratis', vigenciaDesde: '2026-04-18', vigenciaHasta: '2026-07-29' },
          { id: '6', nombre: 'CLIENTES VIP', tipo: 'coupon', valorTipo: '%', valor: 15, codigo: 'VIP2026', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-08-30' },
        ];
      }
    }

    const d = new Date();
    const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const activePromos = promos.filter(p => {
      if (p.estado !== 'Activo' && p.activa !== true) return false;
      const branchMatches = p.sucursales === 'global'
        || !p.sucursal_id && p.sucursales === undefined
        || (p.sucursal_id && String(p.sucursal_id) === String(sucursalId))
        || (Array.isArray(p.sucursales) && p.sucursales.map(String).includes(String(sucursalId)));
      if (!branchMatches) return false;
      if (p.vigenciaDesde && todayStr < p.vigenciaDesde) return false;
      if (p.vigenciaHasta && todayStr > p.vigenciaHasta) return false;
      return true;
    });

    const subtotal = cart.reduce((s, { item, qty }) => s + calcExactSubtotal(qty, item.precio), 0);
    let totalItemDiscounts = 0;

    cart.forEach(({ item, qty }) => {
      const itemSubtotal = calcExactSubtotal(qty, item.precio);
      const matchingPromos = activePromos.filter(p => {
        if (p.tipo === 'product' || p.tipo === 'qty') return true;
        if (p.tipo === 'coupon') return Boolean(p.codigo) && appliedCodes.includes(p.codigo.trim().toUpperCase());
        return false;
      }).filter(p => {
        if (p.aplicaA === 'catalogo') return true;
        if (p.aplicaA === 'categoria' || p.aplicaA === 'familia') {
          const itemCats = Array.isArray(item.categorias) ? item.categorias : (item.categoria ? [item.categoria] : []);
          const itemNodeIds = [item.familia_id, item.categoria_id, item.subcategoria_id].filter(Boolean).map(String);
          return (
            itemCats.includes(p.aplicaId)
            || (p.aplicaNombre && itemCats.includes(p.aplicaNombre))
            || itemNodeIds.includes(String(p.aplicaId))
          );
        }
        if (p.aplicaA === 'producto' || p.aplicaA === 'servicio') {
          return String(item.parentProductId ?? item.id) === String(p.aplicaId);
        }
        return false;
      });

      const appliedCoupon = matchingPromos.find(p => p.tipo === 'coupon');
      const promoToApply = appliedCoupon || matchingPromos[0];
      let itemDiscount = 0;
      if (promoToApply) {
        if (promoToApply.tipo === 'qty') {
          const qX = parseInt(promoToApply.qtyX, 10) || 1;
          const qY = parseInt(promoToApply.qtyY, 10) || 0;
          if (qty >= qX && qX > qY) {
            const groups = Math.floor(qty / qX);
            const promoQty = groups * (qX - qY);
            if (promoToApply.qtyTipo === 'gratis') {
              itemDiscount = promoQty * (parseFloat(item.precio) || 0);
            } else if (promoToApply.qtyTipo === 'descuento') {
              const pct = parseFloat(promoToApply.qtyDescuento) || 0;
              itemDiscount = promoQty * (parseFloat(item.precio) || 0) * (pct / 100);
            }
          }
        } else if (promoToApply.valorTipo === '%') {
          itemDiscount = (parseFloat(item.precio) || 0) * (parseFloat(promoToApply.valor) / 100) * qty;
        } else {
          itemDiscount = parseFloat(promoToApply.valor) * qty;
        }
      }
      totalItemDiscounts += Math.min(itemSubtotal, itemDiscount);
    });

    const subtotalAfterItems = subtotal - totalItemDiscounts;
    const orderPromos = activePromos.filter(p => {
      if (p.tipo === 'order') return true;
      if (p.tipo === 'coupon') return p.aplicaA === 'pedido' && Boolean(p.codigo) && appliedCodes.includes(p.codigo.trim().toUpperCase());
      return false;
    });
    const orderPromoToApply = orderPromos.find(p => subtotalAfterItems >= (parseFloat(p.minCompra) || 0));
    let orderDiscount = 0;
    if (orderPromoToApply) {
      if (orderPromoToApply.valorTipo === '%') {
        orderDiscount = subtotalAfterItems * (parseFloat(orderPromoToApply.valor) / 100);
      } else {
        orderDiscount = parseFloat(orderPromoToApply.valor);
      }
    }

    const totalDiscountAmt = Number(Math.min(subtotal, Math.max(0, totalItemDiscounts + orderDiscount)).toFixed(2));
    return {
      activePromos,
      rate: subtotal > 0 ? totalDiscountAmt / subtotal : 0,
      amt: totalDiscountAmt,
    };
  } catch {
    return { activePromos: [], rate: 0, amt: 0 };
  }
};

/* ─────────────────────────────────────────────────────────────────
   MODAL SELECTOR RÁPIDO DE VARIANTES DINÁMICAS (Cualquier Atributo)
───────────────────────────────────────────────────────────────── */
const buildSelectedAttrsForVariant = (variant, defs) => {
  const varMap = getVariantAttributesMap(variant);
  if (!Array.isArray(defs) || defs.length === 0) return varMap;
  const normalizedEntries = Object.entries(varMap).map(([k, val]) => [
    String(k).trim().toLowerCase(),
    val,
  ]);
  const result = {};
  defs.forEach((attr) => {
    const direct = varMap[attr.nombre];
    if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
      result[attr.nombre] = direct;
      return;
    }
    const targetKey = String(attr.nombre || '').trim().toLowerCase();
    const matched = normalizedEntries.find(([k]) => k === targetKey);
    result[attr.nombre] =
      matched && matched[1] !== undefined && matched[1] !== null && String(matched[1]).trim() !== ''
        ? matched[1]
        : '';
  });
  return result;
};

const VariantSelectorModal = ({ product, cart, inventoryContext, onAddVariant, onClose }) => {
  const ds = useDS();
  const activeVariantes = Array.isArray(product?.variantes)
    ? product.variantes.filter((v) => v && v.activo !== false)
    : [];
  const attributeDefs = getProductAttributeDefs(product, { includeDefaultTemplate: false });

  const getVarInventory = (v) => resolveVariantInventory(product, v, inventoryContext);

  const getCartQtyForVariant = (varId) => {
    if (!product) return 0;
    const canonicalKey = buildVariantCartKey(product.id, varId);
    return (Array.isArray(cart) ? cart : []).reduce((sum, c) => {
      const lineKey = c.cartKey || String(c.item?.id ?? '');
      const matches =
        lineKey === canonicalKey
        || (
          c.item?.varianteId !== undefined
          && c.item?.varianteId !== null
          && String(c.item.parentProductId ?? '') === String(product.id)
          && String(c.item.varianteId) === String(varId)
        );
      return matches ? sum + Number(c.qty || 0) : sum;
    }, 0);
  };

  const isDec = allowsDecimals(product);

  const getAvailableForVariant = (variant) => {
    if (!variant) return 0;
    const inv = getVarInventory(variant);
    const inCart = getCartQtyForVariant(variant.id);
    return Math.max(
      0,
      isDec
        ? Math.round((inv.stock - inCart) * 1000) / 1000
        : Math.trunc(inv.stock - inCart),
    );
  };

  const firstAvailable = activeVariantes.find(
    (v) => getAvailableForVariant(v) > 0,
  ) || activeVariantes[0] || null;

  const [selectedAttrs, setSelectedAttrs] = useState(() => (
    firstAvailable ? buildSelectedAttrsForVariant(firstAvailable, attributeDefs) : {}
  ));
  const [selectedVariantId, setSelectedVariantId] = useState(() => (
    firstAvailable ? firstAvailable.id : null
  ));
  const [qtyInput, setQtyInput] = useState(() => {
    const initAvail = getAvailableForVariant(firstAvailable);
    if (initAvail <= 0) return '1';
    return String(Math.min(1, initAvail));
  });

  if (!product) return null;

  const selectedVariant =
    selectedVariantId !== null && selectedVariantId !== undefined
      ? (activeVariantes.find((v) => String(v.id) === String(selectedVariantId)) || null)
      : findMatchingVariant(activeVariantes, attributeDefs, selectedAttrs);

  const selectedInventory = selectedVariant
    ? getVarInventory(selectedVariant)
    : { stock: 0, almacenId: null, loteId: null };
  const inCartQty = selectedVariant ? getCartQtyForVariant(selectedVariant.id) : 0;
  const physicalStock = selectedInventory.stock;
  const availableToAdd = Math.max(
    0,
    isDec
      ? Math.round((physicalStock - inCartQty) * 1000) / 1000
      : Math.trunc(physicalStock - inCartQty),
  );

  const unitLabel = getUnitLabel(product);
  const unitPrice = Number(selectedVariant?.precio ?? product.precio ?? 0);
  const parsedQty = normalizeQty(qtyInput, isDec);
  const validQty = Boolean(selectedVariant) && parsedQty > 0 && parsedQty <= availableToAdd;

  const syncQtyForTargetVariant = (nextVariant) => {
    const nextAvail = getAvailableForVariant(nextVariant);
    setQtyInput((prev) => {
      if (nextAvail <= 0) return '1';
      const currentParsed = normalizeQty(prev, isDec);
      if (currentParsed <= 0 || currentParsed > nextAvail) {
        return String(currentParsed > nextAvail ? nextAvail : Math.min(1, nextAvail));
      }
      return prev;
    });
  };

  const handleSelectOption = (attrName, optVal) => {
    const nextAttrs = { ...selectedAttrs, [attrName]: optVal };
    setSelectedAttrs(nextAttrs);
    setSelectedVariantId(null);
    const nextVar = findMatchingVariant(activeVariantes, attributeDefs, nextAttrs);
    syncQtyForTargetVariant(nextVar);
  };

  const handleSelectVariantRow = (v) => {
    setSelectedVariantId(v.id);
    setSelectedAttrs(buildSelectedAttrsForVariant(v, attributeDefs));
    syncQtyForTargetVariant(v);
  };

  const handleConfirm = () => {
    if (!selectedVariant || !validQty) return;
    onAddVariant(product, selectedVariant, parsedQty, selectedInventory);
    onClose();
  };

  return (
    <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}>
      <Card variant="raised" padding="md" className={`w-full max-w-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto ${ds.text}`}>
        <div className={`flex items-start justify-between gap-3 pb-3 border-b ${ds.divider}`}>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge color="indigo" dot>Selector de Variantes</Badge>
              <span className={`text-xs font-semibold ${ds.muted}`}> S/. {unitPrice.toFixed(2)} / {unitLabel}</span>
            </div>
            <h3 className="font-bold text-base mt-1">{product.nombre}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de variantes"
            className={`p-1.5 rounded-lg hover:text-red-400 transition-colors ${ds.muted}`}
          >
            <FaTimes size={15} />
          </button>
        </div>

        {/* Dynamic Selectors for each attribute dimension */}
        {attributeDefs.map((attr, idx) => (
          <div key={attr.id || attr.nombre} className="space-y-1.5">
            <label className={`text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
              {idx + 1}. Selecciona {attr.nombre}
            </label>
            <div className="flex flex-wrap gap-2">
              {attr.opciones.map((opt) => {
                const isSelected =
                  String(selectedAttrs[attr.nombre] ?? '').trim().toLowerCase()
                  === String(opt ?? '').trim().toLowerCase();
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => handleSelectOption(attr.nombre, opt)}
                    className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-yellow-500 text-black border-yellow-500 shadow-sm'
                        : `${ds.cardFlat} ${ds.text} hover:border-yellow-500/50`
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Tabla de disponibilidad por variante */}
        <div className="space-y-1.5">
          <span className={`text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
            Disponibilidad de Combinaciones ({activeVariantes.length})
          </span>
          {activeVariantes.length === 0 ? (
            <div className={`rounded-xl border p-4 text-center text-xs ${ds.cardFlat} ${ds.muted}`}>
              No hay variantes activas disponibles para este producto.
            </div>
          ) : (
            <div className={`rounded-xl border overflow-hidden max-h-48 overflow-y-auto ${ds.divider}`}>
              <table className="w-full text-xs">
                <thead className={`${ds.cardFlat} border-b ${ds.divider}`}>
                  <tr>
                    <th className="py-2 px-3 text-left">Variante / Atributos</th>
                    <th className="py-2 px-3 text-left">SKU / Cód.</th>
                    <th className="py-2 px-3 text-right">Precio</th>
                    <th className="py-2 px-3 text-right">Stock Disp.</th>
                  </tr>
                </thead>
                <tbody>
                  {activeVariantes.map((v) => {
                    const varInv = getVarInventory(v);
                    const inCart = getCartQtyForVariant(v.id);
                    const disp = Math.max(
                      0,
                      isDec
                        ? Math.round((varInv.stock - inCart) * 1000) / 1000
                        : Math.trunc(varInv.stock - inCart),
                    );
                    const isActive = selectedVariant && String(selectedVariant.id) === String(v.id);
                    return (
                      <tr
                        key={v.id}
                        onClick={() => handleSelectVariantRow(v)}
                        className={`border-t cursor-pointer transition-colors ${ds.divider} ${
                          isActive ? 'bg-yellow-500/15 font-bold' : 'hover:bg-yellow-500/5'
                        }`}
                      >
                        <td className="py-2 px-3">
                          <Badge color={isActive ? 'yellow' : 'default'} size="sm">
                            {getVariantLabel(v)}
                          </Badge>
                        </td>
                        <td className={`py-2 px-3 font-mono text-[11px] ${ds.muted}`}>{v.sku || v.barcode || '—'}</td>
                        <td className="py-2 px-3 text-right">S/. {Number(v.precio ?? product.precio ?? 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">
                          <Badge color={disp > 0 ? 'green' : 'red'} size="sm">
                            {disp} {unitLabel}{inCart > 0 ? ` (${inCart} en carrito)` : ''}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Resumen de variante seleccionada + cantidad */}
        <div className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 ${ds.cardFlat}`}>
          <div>
            <p className={`text-xs font-bold ${!selectedVariant ? 'text-amber-500' : ''}`}>
              {selectedVariant
                ? `Variante: ${getVariantLabel(selectedVariant)}`
                : 'Combinación no disponible'}
            </p>
            <p className={`text-xs ${ds.muted}`}>
              Stock disponible: <strong>{availableToAdd} {unitLabel}</strong>
              {inCartQty > 0 ? ` (En carrito: ${inCartQty})` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              aria-label="Cantidad variante"
              type="number"
              size="sm"
              min={isDec ? '0.001' : '1'}
              max={availableToAdd}
              step={isDec ? '0.001' : '1'}
              disabled={!selectedVariant || availableToAdd <= 0}
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              className="w-24 text-center"
            />
            <span className="text-xs font-bold">
              Subtotal: S/. {calcExactSubtotal(validQty ? parsedQty : 0, unitPrice).toFixed(2)}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Btn type="button" variant="secondary" onClick={onClose}>Cancelar</Btn>
          <Btn
            type="button"
            variant="primary"
            disabled={!selectedVariant || !validQty}
            onClick={handleConfirm}
          >
            Agregar al Carrito
          </Btn>
        </div>
      </Card>
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────
   STEP 1 – Product selection + cart
───────────────────────────────────────────────────────────────── */
const StepProductos = ({
  cart,
  setCart,
  onClearCart,
  onNext,
  theme,
  pageBg,
  sucursalId,
  onSucursalChange,
  crmPreloadInfo,
  appliedCodes = [],
  branchesList = null,
  promosSource = null,
  onManualRefreshPos = null,
}) => {
  const ds = useDS();
  const { isGlobalScope } = usePermission();
  const { empresa } = useEmpresa();
  const navigate = useNavigate();
  const { productos, servicios, categorias, arbolCategorias = [], lotes, almacenes, refreshData } = useInventario();
  const [syncBanner, setSyncBanner] = useState(null);

  const [typeFilter, setTypeFilter] = useState('Todos');
  const [searchText, setSearchText] = useState('');
  const [familiaFilter, setFamiliaFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [loteFilter, setLoteFilter] = useState('');
  const [almacenFilter, setAlmacenFilter] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [showTypeMenu, setShowTypeMenu] = useState(false);
  const [showFamiliaMenu, setShowFamiliaMenu] = useState(false);
  const [showCatMenu, setShowCatMenu] = useState(false);
  const [showLoteMenu, setShowLoteMenu] = useState(false);
  const [showAlmacenMenu, setShowAlmacenMenu] = useState(false);
  const [rawInputs, setRawInputs] = useState({});
  const [variantModalProduct, setVariantModalProduct] = useState(null);

  const typeRef = useRef(null);
  const familiaRef = useRef(null);
  const catRef = useRef(null);
  const loteRef = useRef(null);
  const almacenRef = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (typeRef.current && !typeRef.current.contains(e.target)) setShowTypeMenu(false);
      if (familiaRef.current && !familiaRef.current.contains(e.target)) setShowFamiliaMenu(false);
      if (catRef.current && !catRef.current.contains(e.target)) setShowCatMenu(false);
      if (loteRef.current && !loteRef.current.contains(e.target)) setShowLoteMenu(false);
      if (almacenRef.current && !almacenRef.current.contains(e.target)) setShowAlmacenMenu(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const userSucursalId = String(sucursalId);
  const allowedAlmacenes = (almacenes || []).filter(
    w => String(w.sucursalId ?? w.sucursal_id) === userSucursalId,
  );
  const allowedAlmacenIds = new Set(allowedAlmacenes.map(w => String(w.id)));
  const inventoryContext = {
    sucursalId: userSucursalId,
    allowedAlmacenIds,
    almacenFilter,
    loteFilter,
    defaultAlmacenId: allowedAlmacenes[0]?.id ?? null,
  };

  const allowedLotes = (lotes || []).filter(l => {
    const lotAlmId = String(l.almacenId ?? l.almacen_id ?? '');
    const almacenOfLote = (almacenes || []).find(w => String(w.id) === lotAlmId);
    if (!almacenOfLote) return false;
    const matchesBranch = String(almacenOfLote.sucursalId ?? almacenOfLote.sucursal_id) === userSucursalId;
    const matchesAlmacen = !almacenFilter || lotAlmId === String(almacenFilter);
    return matchesBranch && matchesAlmacen;
  });

  const visibleServicios = (servicios || []).filter(
    s => !s.sucursalId || String(s.sucursalId) === userSucursalId,
  );

  const allItems = [
    ...productos.map(p => ({ ...p, _type: 'Producto' })),
    ...visibleServicios.map(s => ({ ...s, _type: 'Servicio' })),
  ];

  const allFamilias = [
    ...new Set([
      ...(arbolCategorias || []).map(f => f.nombre).filter(Boolean),
      ...productos.map(p => p.familia).filter(Boolean),
    ]),
  ];

  const selectedFamiliaNode = (arbolCategorias || []).find(f => f.nombre === familiaFilter);
  const allCats = familiaFilter && selectedFamiliaNode
    ? [...new Set((selectedFamiliaNode.categorias || []).map(c => c.nombre))]
    : [...new Set([...(categorias?.productos || []), ...(categorias?.servicios || [])])];

  const qRaw = searchText.trim();
  const q = qRaw.toLowerCase();
  const isSearchAndFilterEmpty = !qRaw && !familiaFilter && !catFilter && !loteFilter && !almacenFilter && typeFilter === 'Todos';

  const filtered = allItems.filter(item => {
    const matchType = typeFilter === 'Todos'
      || (typeFilter === 'Productos' && item._type === 'Producto')
      || (typeFilter === 'Servicios' && item._type === 'Servicio');

    const matchVariantSearch = Array.isArray(item.variantes) && item.variantes.some(
      v => v && v.activo !== false && (
        (v.barcode && String(v.barcode).toLowerCase().includes(q))
        || (v.sku && String(v.sku).toLowerCase().includes(q))
      )
    );
    const matchSearch = !qRaw
      || (item.nombre && item.nombre.toLowerCase().includes(q))
      || (item.codigoBarras && String(item.codigoBarras).toLowerCase().includes(q))
      || (item.sku && String(item.sku).toLowerCase().includes(q))
      || matchVariantSearch;

    const itemCats = Array.isArray(item.categorias) ? item.categorias : (item.categoria ? [item.categoria] : []);
    const matchFamilia = !familiaFilter || item.familia === familiaFilter || itemCats.includes(familiaFilter);
    const matchCat = !catFilter || item.categoria === catFilter || itemCats.includes(catFilter);

    const itemExistencias = Array.isArray(item.existencias) ? item.existencias : [];
    const matchLote = !loteFilter || (
      item._type === 'Producto'
      && (
        String(item.loteId ?? '') === String(loteFilter)
        || itemExistencias.some(e => String(e.lote_id ?? '') === String(loteFilter))
      )
    );

    let matchAlmacen = true;
    if (item._type === 'Producto') {
      if (itemExistencias.length > 0) {
        matchAlmacen = itemExistencias.some(e => {
          const almId = String(e.almacen_id ?? '');
          const inBranchAlm = allowedAlmacenIds.has(almId) || String(e.sucursal_id ?? '') === userSucursalId;
          return inBranchAlm && (!almacenFilter || almId === String(almacenFilter));
        });
      } else if (item.almacenId) {
        const almId = String(item.almacenId);
        matchAlmacen = allowedAlmacenIds.has(almId) && (!almacenFilter || almId === String(almacenFilter));
      } else if (item.loteId) {
        const lote = (lotes || []).find(l => String(l.id) === String(item.loteId));
        if (!lote) {
          matchAlmacen = false;
        } else {
          const lotAlmId = String(lote.almacenId ?? lote.almacen_id ?? '');
          matchAlmacen = allowedAlmacenIds.has(lotAlmId) && (!almacenFilter || lotAlmId === String(almacenFilter));
        }
      } else if (item.sucursal_id || item.sucursalId) {
        matchAlmacen = String(item.sucursal_id ?? item.sucursalId) === userSucursalId && !almacenFilter;
      } else if (isApiEnabled()) {
        // Producto recién creado en catálogo global de empresa sin movimiento inicial aún
        matchAlmacen = !almacenFilter;
      } else {
        matchAlmacen = false;
      }
    }

    return matchType && matchSearch && matchFamilia && matchCat && matchLote && matchAlmacen;
  });

  // Sort by ventas_acumuladas descending (boost exact barcode match when searching)
  const sortedItems = [...filtered].sort((a, b) => {
    if (qRaw) {
      const aExact = String(a.codigoBarras || '') === qRaw || (a.variantes || []).some(v => String(v.barcode || '') === qRaw);
      const bExact = String(b.codigoBarras || '') === qRaw || (b.variantes || []).some(v => String(v.barcode || '') === qRaw);
      if (aExact && !bExact) return -1;
      if (!aExact && bExact) return 1;
    }
    return (Number(b.ventas_acumuladas) || 0) - (Number(a.ventas_acumuladas) || 0);
  });

  const totalPages = isSearchAndFilterEmpty
    ? 1
    : Math.max(1, Math.ceil(sortedItems.length / TOP_DEMAND_LIMIT));
  const safePage = Math.min(currentPage, totalPages);
  const displayedItems = isSearchAndFilterEmpty
    ? sortedItems.slice(0, TOP_DEMAND_LIMIT)
    : sortedItems.slice((safePage - 1) * TOP_DEMAND_LIMIT, safePage * TOP_DEMAND_LIMIT);

  const getLineKey = (line) => line.cartKey || String(line.item.id);

  const cartCount = cart.reduce((s, i) => s + (allowsDecimals(i.item) ? 1 : Number(i.qty || 0)), 0);
  const igvRate = Number(empresa?.igv) || 18;
  const { amt: liveDiscountAmt } = computeCartPromotionsDiscount(cart, sucursalId, appliedCodes, promosSource);
  const cartBreakdown = calcCartTotals(cart, liveDiscountAmt, igvRate);

  const getQty = (key) => cart.find(c => getLineKey(c) === String(key))?.qty || 0;
  const getParentCartQty = (parentId) => cart
    .filter(c => String(c.item.parentProductId ?? c.item.id) === String(parentId))
    .reduce((sum, c) => sum + Number(c.qty || 0), 0);

  const getMaxQty = (item) => {
    if (item._type !== 'Producto') return 999;
    if (!item.varianteId && Array.isArray(item.existencias) && item.existencias.length > 0) {
      return resolveProductStockForContext(item, inventoryContext);
    }
    return Number(item.stock ?? 999);
  };

  const setQtyByKey = (item, rawQty, customKey = null) => {
    const key = customKey || String(item.id);
    const isDec = allowsDecimals(item);
    const max = getMaxQty(item);
    let qty = Math.max(0, Math.min(Number(rawQty) || 0, max));
    qty = isDec ? Math.round(qty * 1000) / 1000 : Math.trunc(qty);

    setCart(prev => {
      const existing = prev.find(c => getLineKey(c) === key);
      if (qty <= 0) return prev.filter(c => getLineKey(c) !== key);
      if (existing) return prev.map(c => getLineKey(c) === key ? { ...c, qty } : c);
      return [...prev, { cartKey: key, item, qty }];
    });
  };

  const handleAddVariantToCart = (parentProduct, variant, addQty, resolvedInv = null) => {
    if (!parentProduct || !variant || variant.activo === false) return;
    const key = buildVariantCartKey(parentProduct.id, variant.id);
    const isDec = allowsDecimals(parentProduct);
    const varInv = resolvedInv || resolveVariantInventory(parentProduct, variant, inventoryContext);
    const maxVarStock = Number(varInv.stock || 0);
    const currentInCart = getQty(key);
    const nextQty = Math.min(
      maxVarStock,
      isDec ? Math.round((currentInCart + addQty) * 1000) / 1000 : Math.trunc(currentInCart + addQty)
    );
    if (nextQty <= 0) return;

    const varAttrs = getVariantAttributesMap(variant);
    const varLabel = getVariantLabel(variant);
    const resolvedAlmacenId = varInv.almacenId ?? parentProduct.almacenId ?? allowedAlmacenes[0]?.id ?? null;
    const resolvedLoteId = varInv.loteId ?? parentProduct.loteId ?? null;
    const variantCartItem = {
      ...parentProduct,
      id: key,
      parentProductId: parentProduct.id,
      varianteId: variant.id,
      varianteTalla: variant.talla || varAttrs.Talla || null,
      varianteColor: variant.color || varAttrs.Color || null,
      varianteAtributos: varAttrs,
      varianteDesc: varLabel,
      varianteSku: variant.sku || variant.barcode || parentProduct.codigoBarras,
      nombre: `${parentProduct.nombre} (${varLabel})`,
      nombreBase: parentProduct.nombre,
      precio: Number(variant.precio ?? parentProduct.precio ?? 0),
      costo: variant.costo ?? parentProduct.costo ?? null,
      stock: maxVarStock,
      almacenId: resolvedAlmacenId,
      almacen_id: resolvedAlmacenId,
      loteId: resolvedLoteId,
      lote_id: resolvedLoteId,
      _type: 'Producto',
      variantes: [], // Cart line represents a specific resolved child variant
    };

    setQtyByKey(variantCartItem, nextQty, key);
  };

  const removeFromCart = (key) => {
    const strKey = String(key);
    setCart(prev => prev.filter(c => getLineKey(c) !== strKey));
    setRawInputs(prev => {
      const next = { ...prev };
      delete next[strKey];
      return next;
    });
  };
  const clearCart = () => {
    setRawInputs({});
    if (typeof onClearCart === 'function') {
      onClearCart();
    } else {
      setCart([]);
    }
  };

  const getDisplayQty = (key) => {
    const strKey = String(key);
    if (strKey in rawInputs) return rawInputs[strKey];
    return String(getQty(strKey));
  };

  const handleQtyInputChange = (item, val, customKey = null) => {
    const key = String(customKey || item.id);
    setRawInputs(prev => ({ ...prev, [key]: val }));
    const isDec = allowsDecimals(item);
    const parsed = isDec ? parseFloat(val) : parseInt(val, 10);
    if (isDec) {
      if (!isNaN(parsed) && parsed > 0) setQtyByKey(item, parsed, key);
    } else {
      if (!isNaN(parsed) && parsed >= 0) setQtyByKey(item, parsed, key);
    }
  };

  const handleQtyInputBlur = (item, customKey = null) => {
    const key = String(customKey || item.id);
    const raw = rawInputs[key];
    if (raw !== undefined) {
      const isDec = allowsDecimals(item);
      const parsed = isDec ? parseFloat(raw) : parseInt(raw, 10);
      const val = Math.max(0, isNaN(parsed) ? 0 : parsed);
      setQtyByKey(item, val, key);
      setRawInputs(prev => { const n = { ...prev }; delete n[key]; return n; });
    }
  };

  const inputCls = theme === 'dark'
    ? 'bg-gray-800 border-gray-600 text-white placeholder-gray-500'
    : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400';
  const cardBg = theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200';
  const dropBg = theme === 'dark' ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-800';

  const effectiveBranches = Array.isArray(branchesList) && branchesList.length > 0
    ? branchesList
    : getBranches();

  const handleRefreshCatalog = async () => {
    await Promise.all([
      Promise.resolve(refreshData?.()),
      Promise.resolve(onManualRefreshPos?.()),
    ]);
    if (isApiEnabled()) {
      setSyncBanner('Catálogo POS, promociones y caja sincronizados.');
      setTimeout(() => setSyncBanner(null), 3000);
    }
  };

  return (
    <div className={`flex flex-col flex-1 min-h-0 -m-6 ${pageBg}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        right={
          <>
            {crmPreloadInfo && (
              <Badge color="indigo" dot>
                CRM: {crmPreloadInfo.oportunidadId}
              </Badge>
            )}
            <Input
              as="select"
              aria-label="Sucursal POS"
              value={sucursalId}
              disabled={!isGlobalScope || cart.length > 0}
              onChange={e => { onSucursalChange(e.target.value); setCurrentPage(1); }}
            >
              {effectiveBranches.filter(b => isGlobalScope || String(b.id) === String(sucursalId)).map(b => (
                <option key={b.id} value={b.id}>{b.nombre || b.nombreComercial}</option>
              ))}
            </Input>
            <RefreshButton onRefresh={handleRefreshCatalog} />
          </>
        }
      />

      {syncBanner && (
        <div className="mx-6 mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 flex items-center justify-between text-xs font-semibold text-emerald-400">
          <span>✓ {syncBanner}</span>
          <Badge color="green" size="sm">TanStack Query</Badge>
        </div>
      )}

      {/* Main */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Products area */}
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Search & Filter Bar */}
          <div className="flex items-center gap-2.5 px-6 pt-4 pb-2 flex-wrap">
            {/* Tipo dropdown */}
            <div ref={typeRef} className="relative">
              <button
                type="button"
                onClick={() => setShowTypeMenu(!showTypeMenu)}
                className={`flex items-center gap-2 px-4 py-2 border rounded-full text-sm font-medium min-w-[100px] ${inputCls}`}
              >
                {typeFilter} {showTypeMenu ? <FaChevronUp size={10} /> : <FaChevronDown size={10} />}
              </button>
              {showTypeMenu && (
                <div className={`absolute top-full left-0 mt-1 w-36 rounded-2xl border shadow-xl z-30 py-1 ${dropBg}`}>
                  {['Productos', 'Servicios', 'Todos'].map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => { setTypeFilter(t); setCurrentPage(1); setShowTypeMenu(false); }}
                      className={`w-full text-left px-4 py-2 text-sm hover:bg-yellow-500/10 transition-colors
                        ${typeFilter === t ? 'font-bold text-yellow-500' : ''}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Search */}
            <div className={`flex items-center flex-1 min-w-[220px] gap-2 px-4 py-2 border rounded-full ${inputCls}`}>
              <FaSearch className="text-gray-400" size={14} />
              <input
                value={searchText}
                onChange={e => { setSearchText(e.target.value); setCurrentPage(1); }}
                placeholder="Buscar por nombre, SKU o código de barras..."
                className="flex-1 bg-transparent outline-none text-sm"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => { setSearchText(''); setCurrentPage(1); }}
                  aria-label="Limpiar búsqueda"
                  className="text-gray-400 hover:text-red-400"
                >
                  <FaTimes size={12} />
                </button>
              )}
            </div>

            {/* Familia filter */}
            {allFamilias.length > 0 && (
              <div ref={familiaRef} className="relative z-20">
                <button
                  type="button"
                  onClick={() => setShowFamiliaMenu(!showFamiliaMenu)}
                  className={`flex items-center gap-2 px-3.5 py-2 border rounded-full text-xs font-semibold ${inputCls} hover:border-yellow-500 transition-colors`}
                >
                  {familiaFilter || 'Familia'} {showFamiliaMenu ? <FaChevronUp size={10} /> : <FaChevronDown size={10} />}
                </button>
                {showFamiliaMenu && (
                  <div className={`absolute top-full right-0 mt-1 w-48 rounded-2xl border shadow-xl z-30 py-2 ${dropBg}`}>
                    <button
                      type="button"
                      onClick={() => { setFamiliaFilter(''); setCatFilter(''); setCurrentPage(1); setShowFamiliaMenu(false); }}
                      className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${!familiaFilter ? 'font-bold text-yellow-500' : ''}`}
                    >
                      Todas las Familias
                    </button>
                    {allFamilias.map(fam => (
                      <button
                        key={fam}
                        type="button"
                        onClick={() => { setFamiliaFilter(fam); setCatFilter(''); setCurrentPage(1); setShowFamiliaMenu(false); }}
                        className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${familiaFilter === fam ? 'font-bold text-yellow-500' : ''}`}
                      >
                        {fam}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Category filter */}
            <div ref={catRef} className="relative z-20">
              <button
                type="button"
                onClick={() => setShowCatMenu(!showCatMenu)}
                title="Filtrar por Categoría"
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold ${inputCls} hover:border-yellow-500 transition-colors`}
              >
                <MdTune size={16} />
                <span>{catFilter || 'Categoría'}</span>
              </button>
              {showCatMenu && allCats.length > 0 && (
                <div className={`absolute top-full right-0 mt-1 w-48 rounded-2xl border shadow-xl z-30 py-2 ${dropBg}`}>
                  <button
                    type="button"
                    onClick={() => { setCatFilter(''); setCurrentPage(1); setShowCatMenu(false); }}
                    className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${!catFilter ? 'font-bold text-yellow-500' : ''}`}
                  >
                    Todas las Categorías
                  </button>
                  {allCats.map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => { setCatFilter(c); setCurrentPage(1); setShowCatMenu(false); }}
                      className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${catFilter === c ? 'font-bold text-yellow-500' : ''}`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Almacén filter */}
            {typeFilter !== 'Servicios' && allowedAlmacenes.length > 0 && (
              <div ref={almacenRef} className="relative z-20">
                <button
                  type="button"
                  onClick={() => setShowAlmacenMenu(!showAlmacenMenu)}
                  className={`flex items-center gap-2 px-3.5 py-2 border rounded-full text-xs font-semibold ${inputCls} hover:border-yellow-500 transition-colors`}
                >
                  {almacenFilter ? (allowedAlmacenes.find(w => String(w.id) === String(almacenFilter))?.nombre || 'Almacén') : 'Todos los Almacenes'} {showAlmacenMenu ? <FaChevronUp size={10} /> : <FaChevronDown size={10} />}
                </button>
                {showAlmacenMenu && (
                  <div className={`absolute top-full left-0 mt-1 w-48 rounded-2xl border shadow-xl z-30 py-2 ${dropBg}`}>
                    <button
                      type="button"
                      onClick={() => { setAlmacenFilter(''); setLoteFilter(''); setCurrentPage(1); setShowAlmacenMenu(false); }}
                      className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${!almacenFilter ? 'font-bold text-yellow-500' : ''}`}
                    >
                      Todos los Almacenes
                    </button>
                    {allowedAlmacenes.map(w => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => { setAlmacenFilter(String(w.id)); setLoteFilter(''); setCurrentPage(1); setShowAlmacenMenu(false); }}
                        className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${String(almacenFilter) === String(w.id) ? 'font-bold text-yellow-500' : ''}`}
                      >
                        {w.nombre}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Lote filter */}
            {typeFilter !== 'Servicios' && allowedLotes.length > 0 && (
              <div ref={loteRef} className="relative z-20">
                <button
                  type="button"
                  onClick={() => setShowLoteMenu(!showLoteMenu)}
                  className={`flex items-center gap-2 px-3.5 py-2 border rounded-full text-xs font-semibold ${inputCls} hover:border-yellow-500 transition-colors`}
                >
                  {loteFilter ? (allowedLotes.find(l => String(l.id) === String(loteFilter))?.nombre || 'Lote') : 'Todos los Lotes'} {showLoteMenu ? <FaChevronUp size={10} /> : <FaChevronDown size={10} />}
                </button>
                {showLoteMenu && (
                  <div className={`absolute top-full left-0 mt-1 w-44 rounded-2xl border shadow-xl z-30 py-2 ${dropBg}`}>
                    <button
                      type="button"
                      onClick={() => { setLoteFilter(''); setCurrentPage(1); setShowLoteMenu(false); }}
                      className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${!loteFilter ? 'font-bold text-yellow-500' : ''}`}
                    >
                      Todos los Lotes
                    </button>
                    {allowedLotes.map(l => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => { setLoteFilter(String(l.id)); setCurrentPage(1); setShowLoteMenu(false); }}
                        className={`w-full text-left px-4 py-1.5 text-sm hover:bg-yellow-500/10 ${String(loteFilter) === String(l.id) ? 'font-bold text-yellow-500' : ''}`}
                      >
                        {l.nombre}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Indicador en vivo del carrito (panel fijo siempre visible) */}
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-bold ${ds.cardBg} ${ds.text}`}
              title="El panel lateral del carrito se mantiene siempre visible"
            >
              <FaShoppingCart size={14} className="text-yellow-500" />
              <span>{cartCount}</span>
            </div>
          </div>

          {/* Product Grid */}
          <div className="flex-1 overflow-y-auto px-6 pt-2 pb-20">
            {displayedItems.length === 0 ? (
              <div className="flex items-center justify-center h-48">
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>
                  No se encontraron productos o servicios.
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {displayedItems.map(item => {
                    const isVarProduct = hasProductVariants(item);
                    const activeVariantesCount = isVarProduct
                      ? item.variantes.filter((v) => v && v.activo !== false).length
                      : 0;
                    const isDecItem = allowsDecimals(item);
                    const unitLbl = getUnitLabel(item);
                    const qty = isVarProduct ? getParentCartQty(item.id) : getQty(item.id);
                    const displayStock = item._type === 'Producto'
                      ? resolveProductStockForContext(item, inventoryContext)
                      : 0;
                    const maxQty = item._type === 'Producto' ? displayStock : 999;
                    const isInCart = qty > 0;

                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border p-4 flex flex-col gap-2 transition-all ${cardBg}
                          ${isInCart ? (theme === 'dark' ? 'border-yellow-500/60' : 'border-yellow-400') : ''}`}
                      >
                        {(isVarProduct || (item._type === 'Producto' && isDecItem)) && (
                          <div className="flex items-center justify-end gap-1 flex-wrap">
                            {isVarProduct && (
                              <Badge color="indigo" size="sm">
                                {activeVariantesCount} var.
                              </Badge>
                            )}
                            {item._type === 'Producto' && isDecItem && (
                              <Badge color="blue" size="sm">
                                ⚖️ {item.unidadMedida || unitLbl}
                              </Badge>
                            )}
                          </div>
                        )}

                        <p className={`text-xs font-bold uppercase tracking-wide ${isInCart ? 'text-yellow-500' : (theme === 'dark' ? 'text-gray-100' : 'text-gray-800')}`}>
                          {item.nombre}
                        </p>

                        {/* Image */}
                        <div
                          onClick={() => {
                            if (isVarProduct) {
                              setVariantModalProduct(item);
                            } else if (isDecItem) {
                              if (getQty(item.id) === 0 && maxQty > 0) {
                                setQtyByKey(item, Math.min(1, maxQty));
                              }
                            } else {
                              setQtyByKey(item, getQty(item.id) + 1);
                            }
                          }}
                          className={`w-full aspect-square rounded-xl flex items-center justify-center overflow-hidden cursor-pointer hover:opacity-80 transition-opacity ${
                            theme === 'dark' ? 'bg-gray-700' : 'bg-gray-100'
                          }`}
                          title={
                            isVarProduct
                              ? 'Haz clic para elegir variante'
                              : isDecItem
                                ? `Haz clic para agregar o ingresa cantidad en ${unitLbl}`
                                : 'Haz clic para agregar rápido 1 unidad'
                          }
                        >
                          {item.imagen
                            ? <img src={item.imagen} alt={item.nombre} className="w-full h-full object-contain pointer-events-none" />
                            : <FaImage size={32} className={`pointer-events-none ${theme === 'dark' ? 'text-gray-600' : 'text-gray-300'}`} />}
                        </div>

                        {/* Price */}
                        <p className={`text-sm font-semibold text-center ${theme === 'dark' ? 'text-gray-200' : 'text-gray-800'}`}>
                          S/. {parseFloat(item.precio || 0).toFixed(2)}{isDecItem ? ` / ${unitLbl}` : ''}
                        </p>

                        {/* Stock */}
                        {item._type === 'Producto' && (
                          <p className={`text-xs text-center ${displayStock <= 0 ? 'text-red-400' : (theme === 'dark' ? 'text-gray-400' : 'text-gray-500')}`}>
                            {isDecItem
                              ? `Stock: ${parseFloat(displayStock).toFixed(3)} ${unitLbl} disp.`
                              : `Stock: ${displayStock} ${unitLbl}`}
                          </p>
                        )}

                        {/* Action / Qty selector by product type */}
                        {isVarProduct ? (
                          <div className="flex flex-col gap-1.5 mt-1">
                            <Btn
                              type="button"
                              size="sm"
                              variant={isInCart ? 'primary' : 'secondary'}
                              fullWidth
                              leftIcon={<FaLayerGroup size={11} />}
                              onClick={() => setVariantModalProduct(item)}
                            >
                              {isInCart ? `Elegir variante (${qty} en carrito)` : 'Elegir variante'}
                            </Btn>
                          </div>
                        ) : isDecItem ? (
                          <div className="flex flex-col gap-1 mt-1">
                            <div className={`flex items-center gap-1 px-2.5 py-1.5 border rounded-full ${inputCls}`}>
                              <span className="text-xs text-gray-400 shrink-0">⚖️</span>
                              <input
                                type="number"
                                aria-label={`Cantidad decimal ${item.nombre}`}
                                value={getDisplayQty(item.id) === '0' ? '' : getDisplayQty(item.id)}
                                onChange={e => handleQtyInputChange(item, e.target.value)}
                                onBlur={() => handleQtyInputBlur(item)}
                                min={0}
                                max={maxQty}
                                step="0.001"
                                placeholder="0.000"
                                className="flex-1 bg-transparent outline-none text-sm text-center"
                              />
                              <span className="text-xs text-gray-400 shrink-0 font-semibold">{unitLbl}</span>
                            </div>
                            {isInCart && (
                              <div className="flex items-center justify-between px-1">
                                <span className="text-[10px] font-bold text-yellow-500">
                                  Subtotal: S/. {calcExactSubtotal(qty, item.precio).toFixed(2)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeFromCart(item.id)}
                                  className="text-[10px] text-red-400 hover:text-red-300 transition-colors"
                                >
                                  Quitar
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-2 mt-1">
                            <button
                              type="button"
                              onClick={() => setQtyByKey(item, getQty(item.id) - 1)}
                              disabled={getQty(item.id) === 0}
                              className={`w-7 h-7 rounded-full border flex items-center justify-center transition-colors
                                disabled:opacity-30 ${theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-400 text-gray-600 hover:bg-gray-100'}`}
                            >
                              <FaMinus size={10} />
                            </button>
                            <input
                              type="number"
                              aria-label={`Cantidad ${item.nombre}`}
                              value={getDisplayQty(item.id)}
                              onChange={e => handleQtyInputChange(item, e.target.value)}
                              onBlur={() => handleQtyInputBlur(item)}
                              min={0}
                              max={maxQty}
                              className={`w-16 text-center text-sm py-1 border rounded-full outline-none ${inputCls}`}
                            />
                            <button
                              type="button"
                              onClick={() => setQtyByKey(item, getQty(item.id) + 1)}
                              disabled={item._type === 'Producto' && getQty(item.id) >= maxQty}
                              className={`w-7 h-7 rounded-full border flex items-center justify-center transition-colors
                                disabled:opacity-30 ${theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-400 text-gray-600 hover:bg-gray-100'}`}
                            >
                              <FaPlus size={10} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Pagination bar when searching/filtering > 25 items */}
                {!isSearchAndFilterEmpty && totalPages > 1 && (
                  <div className="flex items-center justify-between pt-6 pb-2">
                    <Btn
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    >
                      Anterior
                    </Btn>
                    <span className={`text-xs font-bold ${ds.text}`}>
                      Página {safePage} de {totalPages}
                    </span>
                    <Btn
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    >
                      Siguiente
                    </Btn>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Cart Side Panel — Permanentemente visible y reactivo en tiempo real */}
        <aside
          aria-label="Panel del Carrito de Ventas"
          className={`w-80 lg:w-88 shrink-0 flex flex-col overflow-hidden border-l ${ds.cardBg}`}
        >
          <div className={`flex items-center justify-between px-5 py-4 border-b shrink-0 ${ds.divider}`}>
            <div className="flex items-center gap-2">
              <FaShoppingCart className="text-yellow-500" size={15} />
              <h2 className={`font-bold italic text-base ${ds.text}`}>Carrito de Ventas</h2>
            </div>
            <Badge color={cart.length > 0 ? 'amber' : 'gray'} size="sm">
              {cart.length} {cart.length === 1 ? 'línea' : 'líneas'}
            </Badge>
          </div>

          {/* Cart items with inline decimal/unit editing */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
            {cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full py-10 text-center gap-2">
                <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${ds.cardFlat} ${ds.muted}`}>
                  <FaShoppingCart size={20} />
                </div>
                <p className={`text-sm font-semibold ${ds.text}`}>El carrito está vacío</p>
                <p className={`text-xs max-w-[200px] ${ds.muted}`}>
                  Selecciona productos o servicios del catálogo para calcular el comprobante en tiempo real.
                </p>
              </div>
            ) : (
              cart.map((line) => {
                const { item, qty } = line;
                const key = getLineKey(line);
                const isDec = allowsDecimals(item);
                const unitLbl = getUnitLabel(item);
                const lineSubtotal = calcExactSubtotal(qty, item.precio);
                const maxQty = getMaxQty(item);

                return (
                  <div
                    key={key}
                    className={`flex flex-col gap-2 px-3 py-3 rounded-xl border ${ds.cardFlat}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className={`text-xs font-bold uppercase leading-tight ${ds.text}`}>
                          {item.nombreBase || item.nombre}
                        </p>
                        {item.varianteId && (
                          <div className="mt-1">
                            <Badge color="indigo" size="sm">
                              {item.varianteDesc || (item.varianteTalla ? `Talla ${item.varianteTalla} · ${item.varianteColor}` : 'Variante')}
                            </Badge>
                          </div>
                        )}
                        <p className={`text-[11px] mt-0.5 ${ds.muted}`}>
                          S/. {parseFloat(item.precio || 0).toFixed(2)} / {unitLbl}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFromCart(key)}
                        aria-label={`Quitar ${item.nombre}`}
                        className="text-red-400 hover:text-red-500 transition-colors shrink-0 p-1"
                      >
                        <FaTrash size={12} />
                      </button>
                    </div>

                    {/* Interactive quantity editor inside Cart (supports decimals e.g. 0.750 kg / 2.5 m) */}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      {isDec ? (
                        <div className={`flex items-center gap-1 px-2.5 py-1 border rounded-full w-36 ${ds.inputCls}`}>
                          <input
                            type="number"
                            aria-label={`Cantidad en carrito ${item.nombre}`}
                            value={getDisplayQty(key)}
                            onChange={e => handleQtyInputChange(item, e.target.value, key)}
                            onBlur={() => handleQtyInputBlur(item, key)}
                            min="0.001"
                            max={maxQty}
                            step="0.001"
                            className="w-full bg-transparent outline-none text-xs text-center font-semibold"
                          />
                          <span className={`text-[11px] font-bold shrink-0 ${ds.muted}`}>{unitLbl}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setQtyByKey(item, qty - 1, key)}
                            className={`w-6 h-6 rounded-full border flex items-center justify-center text-xs transition-colors ${
                              ds.isDark ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-200'
                            }`}
                          >
                            <FaMinus size={8} />
                          </button>
                          <input
                            type="number"
                            aria-label={`Cantidad en carrito ${item.nombre}`}
                            value={getDisplayQty(key)}
                            onChange={e => handleQtyInputChange(item, e.target.value, key)}
                            onBlur={() => handleQtyInputBlur(item, key)}
                            min={1}
                            max={maxQty}
                            step={1}
                            className={`w-12 text-center text-xs py-0.5 border rounded-full outline-none font-semibold ${ds.inputCls}`}
                          />
                          <button
                            type="button"
                            onClick={() => setQtyByKey(item, qty + 1, key)}
                            disabled={item._type === 'Producto' && qty >= maxQty}
                            className={`w-6 h-6 rounded-full border flex items-center justify-center text-xs disabled:opacity-30 transition-colors ${
                              ds.isDark ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-200'
                            }`}
                          >
                            <FaPlus size={8} />
                          </button>
                        </div>
                      )}
                      <span className={`text-xs font-extrabold ${ds.isDark ? 'text-yellow-400' : 'text-gray-900'}`}>
                        S/. {lineSubtotal.toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Cart footer — Desglose SUNAT en tiempo real */}
          <div className={`border-t px-4 py-4 space-y-2 shrink-0 ${ds.divider}`}>
            <div className="flex items-center justify-between text-xs">
              <span className={`font-semibold uppercase ${ds.muted}`}>Subtotal (sin IGV)</span>
              <span className={`font-semibold ${ds.text}`}>S/. {cartBreakdown.subtotalSinIgv.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className={`font-semibold uppercase ${ds.muted}`}>IGV ({cartBreakdown.igvRate}%)</span>
              <span className={`font-semibold ${ds.text}`}>S/. {cartBreakdown.igvMonto.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className={`font-semibold uppercase ${cartBreakdown.descuentos > 0 ? 'text-emerald-500' : ds.muted}`}>
                Descuentos
              </span>
              <span className={`font-semibold ${cartBreakdown.descuentos > 0 ? 'text-emerald-500' : ds.muted}`}>
                −S/. {cartBreakdown.descuentos.toFixed(2)}
              </span>
            </div>
            <div className={`flex items-center justify-between pt-2 border-t border-dashed ${ds.divider}`}>
              <span className={`text-sm font-extrabold uppercase ${ds.text}`}>Total</span>
              <span className={`text-base font-extrabold ${ds.isDark ? 'text-yellow-400' : 'text-gray-900'}`}>
                S/. {cartBreakdown.total.toFixed(2)}
              </span>
            </div>

            <div className="flex gap-2 pt-2">
              <Btn
                type="button"
                variant="secondary"
                size="sm"
                fullWidth
                disabled={cart.length === 0}
                onClick={clearCart}
              >
                VACIAR
              </Btn>
              <Btn
                type="button"
                variant="primary"
                size="sm"
                fullWidth
                disabled={cart.length === 0}
                onClick={onNext}
                className="hover:!bg-yellow-500 hover:!text-black font-bold"
              >
                SIGUIENTE
              </Btn>
            </div>
          </div>
        </aside>
      </div>

      {/* Modal Selector Rápido de Variantes Dinámicas */}
      {variantModalProduct && (
        <VariantSelectorModal
          key={variantModalProduct.id}
          product={variantModalProduct}
          cart={cart}
          inventoryContext={inventoryContext}
          onAddVariant={handleAddVariantToCart}
          onClose={() => setVariantModalProduct(null)}
        />
      )}
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────
   STEP 2 – Client data + order description
───────────────────────────────────────────────────────────────── */
const StepCliente = ({
  cart,
  onBack,
  onNext,
  theme,
  pageBg,
  preloadedClient,
  sucursalId,
  appliedCodes: externalCodes,
  setAppliedCodes: setExternalCodes,
  isQuoteRoute = false,
  saleData: persistedSaleData = null,
  clientDraft = null,
  onClientDraftChange = null,
  lastQuoteSignature = null,
  lastQuoteInfo = null,
  onQuoteRegistered = null,
  promosSource = null,
}) => {
  const ds = useDS();
  const { can } = usePermission();
  const { oportunidades, addOportunidad, addSeguimiento } = useCRM();
  const { empresa, metodosPago } = useEmpresa();
  const { cuentasFinancieras, cuentasFinancierasPos } = useFinanzas();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const apiMode = isApiEnabled();
  const tiposDocQuery = useTiposDocumentoQuery();
  const { onClientesMutated } = usePosInvalidation();

  const canVenderContado = can('ventas_pos', 'VENDER_CONTADO');
  const canVenderCredito = can('ventas_pos', 'VENDER_CREDITO');
  const canAplicarDescuento = can('ventas_pos', 'APLICAR_DESCUENTO');
  const canCotizarCrm = can('ventas_pos', 'COTIZAR_A_CRM');
  const canVerClientes = can('crm_clientes', 'VER_CLIENTES');
  const canCrearEditarCliente = can('crm_clientes', 'CREAR_EDITAR_CLIENTE');

  const posAdelantoMetodos = getActivePosPaymentMethods(metodosPago);
  const availableAdelantoAccounts = getAvailablePosAccounts(
    apiMode ? (cuentasFinancierasPos || cuentasFinancieras) : cuentasFinancieras,
    sucursalId,
  );

  const resolveDefaultAdelantoAccountId = (metodoObj) => {
    if (!metodoObj || metodoObj.es_efectivo || metodoObj.modo_enrutamiento === 'CAJA_TURNO_ACTIVA') {
      return '';
    }
    const resolved = resolveAccountForPaymentMethod(metodoObj, sucursalId, availableAdelantoAccounts);
    if (resolved?.id) return String(resolved.id);
    return availableAdelantoAccounts[0]?.id ? String(availableAdelantoAccounts[0].id) : '';
  };

  const initialPreload = clientDraft?.client !== undefined
    ? clientDraft.client
    : (preloadedClient || location.state?.preloadedClient || null);

  const [condicionPago, setCondicionPago] = useState(
    () => clientDraft?.condicionPago || persistedSaleData?.condicion_pago || 'CONTADO',
  );
  const [fechaVencimiento, setFechaVencimiento] = useState(
    () => clientDraft?.fechaVencimiento || persistedSaleData?.fecha_vencimiento || addDaysIso(todayLima(), 30),
  );
  const [numCuotas, setNumCuotas] = useState(() => {
    if (clientDraft?.numCuotas) return Number(clientDraft.numCuotas) || 1;
    if (Array.isArray(persistedSaleData?.venta_al_credito) && persistedSaleData.venta_al_credito.length > 0) {
      return persistedSaleData.venta_al_credito.length;
    }
    return 1;
  });
  const [cuotasCredito, setCuotasCredito] = useState(
    () => clientDraft?.cuotasCredito || persistedSaleData?.venta_al_credito || [],
  );
  const [usarAdelanto, setUsarAdelanto] = useState(
    () => clientDraft?.usarAdelanto ?? Boolean((persistedSaleData?.adelanto_monto || 0) > 0),
  );
  const [adelantoMonto, setAdelantoMonto] = useState(() => {
    if (clientDraft?.adelantoMonto !== undefined) return clientDraft.adelantoMonto;
    return (persistedSaleData?.adelanto_monto || 0) > 0 ? String(persistedSaleData.adelanto_monto) : '';
  });
  const [adelantoMetodoId, setAdelantoMetodoId] = useState(() => {
    const candidateId = clientDraft?.adelantoMetodoId || persistedSaleData?.adelanto_metodo_id;
    if (candidateId && posAdelantoMetodos.some((m) => String(m.id) === String(candidateId))) {
      return String(candidateId);
    }
    const candidateName = clientDraft?.adelantoMetodo || persistedSaleData?.adelanto_metodo;
    if (candidateName) {
      const byName = posAdelantoMetodos.find(
        (m) => m.nombre.toLowerCase() === String(candidateName).trim().toLowerCase(),
      );
      if (byName) return String(byName.id);
    }
    return String(posAdelantoMetodos[0]?.id || 'cash');
  });

  const selectedAdelantoMetodo =
    posAdelantoMetodos.find((m) => String(m.id) === String(adelantoMetodoId)) || posAdelantoMetodos[0];
  const isAdelantoEfectivo = Boolean(
    selectedAdelantoMetodo?.es_efectivo || selectedAdelantoMetodo?.modo_enrutamiento === 'CAJA_TURNO_ACTIVA',
  );

  const [adelantoCuentaId, setAdelantoCuentaId] = useState(() => {
    const savedCuenta = clientDraft?.adelantoCuentaId || persistedSaleData?.adelanto_cuenta_id || '';
    if (savedCuenta) return String(savedCuenta);
    return resolveDefaultAdelantoAccountId(selectedAdelantoMetodo);
  });

  const effectiveAdelantoCuentaId = isAdelantoEfectivo
    ? ''
    : availableAdelantoAccounts.some((c) => String(c.id) === String(adelantoCuentaId))
      ? String(adelantoCuentaId)
      : resolveDefaultAdelantoAccountId(selectedAdelantoMetodo);

  const selectedAdelantoCuenta = !isAdelantoEfectivo
    ? availableAdelantoAccounts.find((c) => String(c.id) === String(effectiveAdelantoCuentaId)) || null
    : null;

  const [saleError, setSaleError] = useState('');
  const [crmQuoteFeedback, setCrmQuoteFeedback] = useState(() => lastQuoteInfo || null);

  const [docType, setDocType] = useState(
    () => clientDraft?.docType || persistedSaleData?.client?.docType || initialPreload?.docType || 'DNI',
  );
  const [docNumber, setDocNumber] = useState(
    () =>
      clientDraft?.docNumber
      ?? persistedSaleData?.client?.documento
      ?? initialPreload?.docNumber
      ?? initialPreload?.documento
      ?? '',
  );
  const [client, setClient] = useState(() => initialPreload);
  const [clientForm, setClientForm] = useState(() => {
    if (clientDraft?.clientForm) return clientDraft.clientForm;
    if (persistedSaleData?.client) {
      return {
        nombre: persistedSaleData.client.nombre || '',
        apellidos: persistedSaleData.client.apellidos || '',
        documento: persistedSaleData.client.documento || '',
        telefono: persistedSaleData.client.telefono || '',
        correo: persistedSaleData.client.correo || '',
      };
    }
    if (initialPreload) {
      return {
        nombre: initialPreload.name || initialPreload.nombre || '',
        apellidos: initialPreload.surname || initialPreload.apellidos || '',
        documento: initialPreload.docNumber || initialPreload.documento || '',
        telefono: initialPreload.telefono || '',
        correo: initialPreload.correo || '',
      };
    }
    return { nombre: '', apellidos: '', documento: '', telefono: '', correo: '' };
  });
  const [clientErrors, setClientErrors] = useState({});
  const [rawSaleType, setRawSaleType] = useState(() => {
    const candidate = clientDraft?.rawSaleType || persistedSaleData?.saleType;
    return candidate && candidate !== 'Cotizar' ? candidate : 'Ticket';
  });
  const [comprobanteExternoSunat, setComprobanteExternoSunat] = useState(
    () => clientDraft?.comprobanteExternoSunat || persistedSaleData?.comprobante_externo_sunat || '',
  );
  const [discountCode, setDiscountCode] = useState('');
  const [localCodes, setLocalCodes] = useState([]);
  const appliedCodes = externalCodes ?? localCodes;
  const setAppliedCodes = setExternalCodes ?? setLocalCodes;
  const [discountMsg, setDiscountMsg] = useState('');
  const [addClientMsg, setAddClientMsg] = useState('');

  const igvRate = Number(empresa?.igv) || 18;
  const { activePromos: activePromosList, rate: discount, amt: discountAmt } = computeCartPromotionsDiscount(
    cart,
    sucursalId,
    appliedCodes,
    promosSource,
  );
  const cartBreakdown = calcCartTotals(cart, discountAmt, igvRate);
  const subtotal = cartBreakdown.importeBruto;
  const total = cartBreakdown.total;
  const opGravada = cartBreakdown.subtotalSinIgv;
  const igvMonto = cartBreakdown.igvMonto;

  // Real-time credit summary (Feature 4)
  const effectiveAdelantoInput = condicionPago === 'CREDITO' && usarAdelanto ? Number(adelantoMonto || 0) : 0;
  const creditSummary = calculateCreditSummary(total, effectiveAdelantoInput);

  // Synchronize Nubefact venta_al_credito installments when credit balance or installment count changes
  useEffect(() => {
    if (condicionPago !== 'CREDITO') return;
    const currentSumCents = cuotasCredito.reduce((s, c) => s + Math.round((Number(c.importe) || 0) * 100), 0);
    const expectedCents = Math.round(creditSummary.saldoPendienteCredito * 100);
    if (cuotasCredito.length === numCuotas && currentSumCents === expectedCents && cuotasCredito.length > 0) {
      return;
    }
    const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(fechaVencimiento) && fechaVencimiento >= todayLima()
      ? fechaVencimiento
      : addDaysIso(todayLima(), 30);
    const nextCuotas = generateVentaAlCredito(creditSummary.saldoPendienteCredito, numCuotas, baseDate);
    setCuotasCredito(nextCuotas);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [condicionPago, creditSummary.saldoPendienteCredito, numCuotas]);

  const selectedAdelantoMetodoId = selectedAdelantoMetodo?.id || 'cash';
  const selectedAdelantoMetodoNombre = selectedAdelantoMetodo?.nombre || 'Efectivo';

  // Persist current StepCliente form snapshot into POS draft so URL changes, Back/Forward or reload keep state
  useEffect(() => {
    if (typeof onClientDraftChange !== 'function') return;
    onClientDraftChange({
      docType,
      docNumber,
      client,
      clientForm,
      rawSaleType,
      comprobanteExternoSunat,
      condicionPago,
      fechaVencimiento,
      numCuotas,
      cuotasCredito,
      usarAdelanto,
      adelantoMonto,
      adelantoMetodoId: selectedAdelantoMetodoId,
      adelantoMetodo: selectedAdelantoMetodoNombre,
      adelantoCuentaId: effectiveAdelantoCuentaId,
    });
  }, [
    onClientDraftChange,
    docType,
    docNumber,
    client,
    clientForm,
    rawSaleType,
    comprobanteExternoSunat,
    condicionPago,
    fechaVencimiento,
    numCuotas,
    cuotasCredito,
    usarAdelanto,
    adelantoMonto,
    selectedAdelantoMetodoId,
    selectedAdelantoMetodoNombre,
    effectiveAdelantoCuentaId,
  ]);

  const handleRedistributeCuotas = () => {
    const firstIso = nubefactDateToIso(cuotasCredito[0]?.fecha_de_pago) || fechaVencimiento || addDaysIso(todayLima(), 30);
    setCuotasCredito(generateVentaAlCredito(creditSummary.saldoPendienteCredito, numCuotas, firstIso));
    setSaleError('');
  };

  const handleCuotaDateChange = (idx, nextIso) => {
    const formatted = formatDateToNubefact(nextIso);
    setCuotasCredito(prev => {
      const updated = prev.map((c, i) => (i === idx ? { ...c, fecha_de_pago: formatted } : c));
      const lastIso = nubefactDateToIso(updated[updated.length - 1]?.fecha_de_pago);
      if (lastIso) setFechaVencimiento(lastIso);
      return updated;
    });
    setSaleError('');
  };

  const handleCuotaImporteChange = (idx, rawVal) => {
    const parsed = rawVal === '' ? '' : Number(rawVal);
    setCuotasCredito(prev => prev.map((c, i) => (
      i === idx ? { ...c, importe: parsed === '' ? '' : Number((Number(parsed) || 0).toFixed(2)) } : c
    )));
    setSaleError('');
  };

  const cuotasSum = Number(
    cuotasCredito.reduce((sum, c) => sum + (Number(c.importe) || 0), 0).toFixed(2)
  );
  const cuotasBalanced = Math.abs(Math.round(cuotasSum * 100) - Math.round(creditSummary.saldoPendienteCredito * 100)) === 0;

  const text = ds.text;
  const inputCls = ds.inputCls;
  const sectionBg = ds.cardBg;

  const handleDocTypeChange = (nextType) => {
    setDocType(nextType);
    setClientErrors({});
    setSaleError('');
    setAddClientMsg('');
    if (nextType === '-') {
      const variosObj = {
        id: 'varios',
        docType: '-',
        docNumber: '-',
        name: 'Clientes Varios',
        surname: '',
        telefono: '',
        correo: '',
      };
      setClient(variosObj);
      setDocNumber('-');
      setClientForm({
        nombre: 'Clientes Varios',
        apellidos: '',
        documento: '-',
        telefono: '',
        correo: '',
      });
    } else {
      setClient(null);
      setDocNumber('');
      setClientForm({ nombre: '', apellidos: '', documento: '', telefono: '', correo: '' });
    }
  };

  const sanitizeDoc = (type, value) => (
    type === 'PASAPORTE'
      ? String(value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12)
      : sanitizeDocNumber(type, value)
  );

  const resolvedDocTypeId = apiMode && docType !== '-'
    ? resolveTipoDocumentoId(docType, tiposDocQuery.data || [])
    : null;

  const handleSearch = async () => {
    if (docType === '-') return;
    setSaleError('');
    setCrmQuoteFeedback(null);
    if (apiMode) {
      if (!canVerClientes) {
        setSaleError('No tienes permiso para consultar clientes.');
        return;
      }
      try {
        const res = await posService.listClientes(
          { q: docNumber.trim(), tipo_documento_id: resolvedDocTypeId || undefined, limit: 25 },
          { tiposDocMap: new Map((tiposDocQuery.data || []).map((d) => [String(d.id), d])) },
        );
        const found = res.items.find(
          (c) => c.docType === docType && String(c.docNumber) === docNumber.trim(),
        );
        if (found) {
          setClient(found);
          setClientForm({
            nombre: found.name || '',
            apellidos: found.surname || '',
            documento: found.docNumber || '',
            telefono: found.telefono || '',
            correo: found.correo || '',
          });
        } else {
          setClient(null);
          setClientForm({ nombre: '', apellidos: '', documento: docNumber, telefono: '', correo: '' });
        }
      } catch (err) {
        setSaleError(formatPosApiError(err, 'No se pudo consultar el padrón de clientes.'));
      }
      return;
    }
    const allClients = [
      ...simulatedClients,
      ...JSON.parse(localStorage.getItem('ersoft_clients') || '[]'),
    ];
    const found = allClients.find(c => c.docType === docType && c.docNumber === docNumber);
    if (found) {
      setClient(found);
      setClientForm({
        nombre: found.name || '',
        apellidos: found.surname || '',
        documento: found.docNumber || '',
        telefono: found.telefono || '',
        correo: found.correo || '',
      });
    } else {
      setClient(null);
      setClientForm({ nombre: '', apellidos: '', documento: docNumber, telefono: '', correo: '' });
    }
  };

  const handleKeyDown = (e) => { if (e.key === 'Enter') handleSearch(); };

  const handleAddClient = async () => {
    if (docType === '-') return;
    setSaleError('');
    setCrmQuoteFeedback(null);
    if (apiMode && !canCrearEditarCliente) {
      setSaleError('No tienes permiso para crear o editar clientes.');
      return;
    }
    const effectiveDocNumber = docNumber.trim() || clientForm.documento.trim();
    const errs = {};

    const eNombre = docType === 'RUC'
      ? (!clientForm.nombre?.trim() || clientForm.nombre.trim().length < 3 ? 'Razón Social es obligatoria (mín. 3 caracteres).' : null)
      : validateName(clientForm.nombre, 'Nombres');
    const eApellidos = docType === 'RUC' ? null : validateName(clientForm.apellidos, 'Apellidos');
    const eDoc       = docType === 'PASAPORTE'
      ? (isValidPassportNumber(effectiveDocNumber) ? null : 'Pasaporte inválido (6 a 12 caracteres alfanuméricos).')
      : validateDocNumber(docType, effectiveDocNumber);
    const eTel       = validatePhone(clientForm.telefono);
    const eEmail     = validateEmail(clientForm.correo);

    if (eNombre)    errs.nombre    = eNombre;
    if (eApellidos) errs.apellidos = eApellidos;
    if (eDoc)       errs.documento = eDoc;
    if (eTel)       errs.telefono  = eTel;
    if (eEmail)     errs.correo    = eEmail;

    if (Object.keys(errs).length > 0) {
      setClientErrors(errs);
      setAddClientMsg('⚠ Corrige los errores antes de continuar.');
      setTimeout(() => setAddClientMsg(''), 4000);
      return;
    }
    setClientErrors({});

    if (apiMode) {
      try {
        const created = await posService.createCliente(
          {
            docType,
            docNumber: effectiveDocNumber,
            name: clientForm.nombre.trim(),
            surname: clientForm.apellidos.trim(),
            telefono: clientForm.telefono.trim(),
            correo: clientForm.correo.trim(),
            sucursal_id: isUuid(sucursalId) ? sucursalId : null,
          },
          { tiposDocumento: tiposDocQuery.data || [] },
        );
        await onClientesMutated();
        setClient(created);
        setClientForm((prev) => ({ ...prev, documento: effectiveDocNumber }));
        setAddClientMsg('✓ Cliente guardado y seleccionado');
        setTimeout(() => setAddClientMsg(''), 3000);
      } catch (err) {
        setSaleError(formatPosApiError(err, 'No se pudo guardar el cliente.'));
      }
      return;
    }

    const newClient = {
      id: Date.now(),
      docType,
      docNumber: effectiveDocNumber,
      name: clientForm.nombre.trim(),
      surname: clientForm.apellidos.trim(),
      telefono: clientForm.telefono.trim(),
      correo: clientForm.correo.trim(),
    };
    const saved = JSON.parse(localStorage.getItem('ersoft_clients') || '[]');
    const isDuplicate = effectiveDocNumber && saved.some(
      c => c.docType === docType && c.docNumber === effectiveDocNumber
    );
    if (!isDuplicate) {
      localStorage.setItem('ersoft_clients', JSON.stringify([...saved, newClient]));
    }
    setClient(newClient);
    setClientForm(prev => ({ ...prev, documento: effectiveDocNumber }));
    setAddClientMsg('✓ Cliente guardado y seleccionado');
    setTimeout(() => setAddClientMsg(''), 3000);
  };

  const handleApplyDiscount = () => {
    if (!canAplicarDescuento) {
      setDiscountMsg('✗ No tienes permiso para aplicar códigos de descuento.');
      return;
    }
    const code = discountCode.trim().toUpperCase();
    if (!code) {
      setDiscountMsg('');
      return;
    }
    if (appliedCodes.includes(code)) {
      setDiscountMsg('✗ Código ya aplicado');
      return;
    }
    const couponPromo = activePromosList.find(p => p.tipo === 'coupon' && p.codigo.trim().toUpperCase() === code);

    if (couponPromo) {
      let appliesToCart = false;
      if (couponPromo.aplicaA === 'catalogo' || couponPromo.aplicaA === 'pedido') {
        appliesToCart = true;
      } else if (couponPromo.aplicaA === 'categoria') {
        appliesToCart = cart.some(({ item }) => {
          const itemCats = Array.isArray(item.categorias) ? item.categorias : (item.categoria ? [item.categoria] : []);
          return itemCats.includes(couponPromo.aplicaId);
        });
      } else if (couponPromo.aplicaA === 'producto') {
        appliesToCart = cart.some(({ item }) => String(item.parentProductId ?? item.id) === String(couponPromo.aplicaId));
      }

      if (appliesToCart) {
        setAppliedCodes(prev => [...prev, code]);
        setDiscountMsg('✓ Cupón aplicado');
        setDiscountCode('');
      } else {
        setDiscountMsg('✗ El cupón no aplica a los productos del carrito');
      }
    } else {
      setDiscountMsg('✗ Código de cupón inválido o expirado');
    }
  };

  const handleRemoveDiscount = (codeToRemove) => {
    setAppliedCodes(prev => prev.filter(c => c !== codeToRemove));
  };

  const docPlaceholder = { DNI: '8 dígitos', CE: '9 dígitos', RUC: '11 dígitos', PASAPORTE: '6 a 12 caracteres', '-': 'Clientes Varios (-)' };

  const billingMode = normalizeBillingMode(empresa.modo_facturacion);
  const isRusRucEmpresa = empresa?.tipoDocumento === 'RUC';
  const isRucEmpresa = empresa?.tipoDocumento === 'RUC';

  const availableSaleTypes = SALE_TYPES.filter(type => {
    if (billingMode === 'INTERNO_PRE_FORMALIZACION') return ['Ticket', 'Cotizar'].includes(type);
    if (billingMode === 'HIBRIDO_MANUAL_SOL') return ['Ticket', 'Boleta', 'Factura', 'Cotizar'].includes(type);
    if (type === 'Cotizar') return true;
    if (type === 'Ticket') return ['DNI', 'CE', 'RUC', '-'].includes(docType);
    if (type === 'Boleta') return isRusRucEmpresa;
    if (type === 'Factura') return isRucEmpresa;
    return true;
  });

  const effectiveNonQuoteSaleType =
    availableSaleTypes.includes(rawSaleType) && rawSaleType !== 'Cotizar'
      ? rawSaleType
      : (availableSaleTypes.find((t) => t !== 'Cotizar') || 'Ticket');
  const saleType = isQuoteRoute ? 'Cotizar' : effectiveNonQuoteSaleType;

  const handleSelectSaleType = (nextType) => {
    setSaleError('');
    if (nextType === 'Cotizar') {
      if (location.pathname !== '/ventas/cotizar') {
        navigate('/ventas/cotizar', { replace: true });
      }
    } else {
      setRawSaleType(nextType);
      if (location.pathname !== '/ventas/cliente') {
        navigate('/ventas/cliente', { replace: true });
      }
    }
  };

  // Botón único COTIZAR: valida cliente/carrito, registra automáticamente en CRM (COTIZADO) sin duplicar y abre PDF Proforma
  const handleCotizar = () => {
    setSaleError('');
    const isVariosSelected = docType === '-';
    const effectiveDoc = isVariosSelected
      ? '-'
      : (clientForm.documento?.trim() || docNumber?.trim() || client?.docNumber || client?.documento || '');
    const effectiveNombre = (clientForm.nombre || client?.nombre || client?.name || '').trim();
    const effectiveApellidos = (clientForm.apellidos || client?.apellidos || client?.surname || '').trim();
    const effectiveTelefono = (clientForm.telefono || client?.telefono || '').trim();
    const effectiveCorreo = (clientForm.correo || client?.correo || '').trim();

    const candidateClient = {
      ...client,
      ...clientForm,
      nombre: effectiveNombre,
      apellidos: effectiveApellidos,
      documento: effectiveDoc,
      docNumber: effectiveDoc,
      telefono: effectiveTelefono,
      correo: effectiveCorreo,
      docType: docType || client?.docType || 'DNI',
    };

    const validationErr = validateQuoteForCRM({ client: candidateClient, cart });
    if (validationErr) {
      setSaleError(validationErr);
      return;
    }

    if (!canCotizarCrm) {
      setSaleError('No tienes permiso para registrar cotizaciones en el CRM.');
      return;
    }

    const clienteNombreCompleto = `${effectiveNombre} ${effectiveApellidos}`.trim();
    const followUpDate = todayLima();
    const signature = buildQuoteSignature({
      client: candidateClient,
      cart,
      sucursalId,
      total,
      discountAmt,
    });

    const existingInCrm = (Array.isArray(oportunidades) ? oportunidades : []).find(
      (op) => op.etapa === 'COTIZADO' && op.quote_signature === signature,
    );
    const alreadyRegistered = lastQuoteSignature === signature || Boolean(existingInCrm);

    if (!alreadyRegistered) {
      const itemsCotizados = cart.map(({ item, qty }) => ({
        id: item.parentProductId ?? item.id,
        varianteId: item.varianteId || null,
        varianteTalla: item.varianteTalla || null,
        varianteColor: item.varianteColor || null,
        nombre: item.nombre,
        precio: Number(item.precio || 0),
        qty: Number(qty || 1),
        cantidad: Number(qty || 1),
        unidad_medida: getUnitLabel(item),
        permite_decimales: allowsDecimals(item),
        subtotal: calcExactSubtotal(qty, item.precio),
        tipo: item._type === 'Servicio' ? 'SERVICIO' : 'PRODUCTO',
        _type: item._type || 'Producto',
      }));

      const resumenItems = itemsCotizados
        .map((it) => `${it.nombre} x${it.qty} ${it.unidad_medida} (S/ ${it.subtotal.toFixed(2)})`)
        .join(', ');

      const nuevaOp = addOportunidad({
        sucursal_id: String(sucursalId || '1'),
        sucursalId: String(sucursalId || '1'),
        titulo_pedido: `Cotización POS - ${clienteNombreCompleto}`,
        cliente_nombre: clienteNombreCompleto,
        tipo_documento: candidateClient.docType,
        documento: effectiveDoc,
        cliente_documento: effectiveDoc,
        telefono: effectiveTelefono,
        cliente_telefono: effectiveTelefono,
        correo: effectiveCorreo,
        cliente_correo: effectiveCorreo,
        etapa: 'COTIZADO',
        monto_estimado: Number(total.toFixed(2)),
        items_cotizados: itemsCotizados,
        fecha_proximo_contacto: followUpDate,
        vendedor_asignado: user?.name || user?.username || 'Vendedor',
        origen: 'POS_COTIZACION',
        quote_signature: signature,
      });

      if (nuevaOp?.oportunidad_id) {
        addSeguimiento({
          oportunidad_id: nuevaOp.oportunidad_id,
          sucursal_id: String(sucursalId || '1'),
          fecha_proximo_contacto: followUpDate,
          realizado: false,
          detalle_conversacion: `Cotización generada desde POS por S/ ${total.toFixed(2)}. Detalle: ${resumenItems}`,
        });
      }

      const feedbackPayload = {
        oportunidadId: nuevaOp?.oportunidad_id,
        cliente: clienteNombreCompleto,
        total: total.toFixed(2),
        fechaAlerta: followUpDate,
        alreadyRegistered: false,
        headline: 'Cotización registrada en CRM y PDF generado',
      };
      setCrmQuoteFeedback(feedbackPayload);
      if (typeof onQuoteRegistered === 'function') {
        onQuoteRegistered({ signature, info: feedbackPayload });
      }
    } else {
      const feedbackPayload = {
        oportunidadId: existingInCrm?.oportunidad_id || lastQuoteInfo?.oportunidadId || null,
        cliente: clienteNombreCompleto,
        total: total.toFixed(2),
        fechaAlerta: existingInCrm?.fecha_proximo_contacto || lastQuoteInfo?.fechaAlerta || followUpDate,
        alreadyRegistered: true,
        headline: 'Esta cotización ya está registrada en CRM sin cambios · PDF generado nuevamente',
      };
      setCrmQuoteFeedback(feedbackPayload);
      if (typeof onQuoteRegistered === 'function') {
        onQuoteRegistered({ signature, info: feedbackPayload });
      }
    }

    const quoteSaleData = {
      client: candidateClient,
      saleType: 'Cotizar',
      discount,
      discountAmt,
      subtotal,
      total,
      opGravada,
      igvMonto,
      igvRate,
      sucursalId,
    };
    const html = buildProformaHTML(empresa, cart, quoteSaleData, user?.name || user?.username || 'Vendedor');
    const w = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  const proceed = () => {
    if (!(condicionPago === 'CREDITO' ? canVenderCredito : canVenderContado)) {
      return setSaleError(
        condicionPago === 'CREDITO'
          ? 'No tienes permiso para vender al crédito.'
          : 'No tienes permiso para vender al contado.',
      );
    }
    const isVariosSelected = docType === '-';
    const effectiveDoc = isVariosSelected ? '-' : (clientForm.documento?.trim() || docNumber?.trim() || '');
    const rawAdelanto = condicionPago === 'CREDITO' && usarAdelanto ? Number(adelantoMonto || 0) : 0;
    const hasActiveAdelanto = condicionPago === 'CREDITO' && usarAdelanto && rawAdelanto > 0;

    if (condicionPago === 'CREDITO' && usarAdelanto) {
      if (!Number.isFinite(rawAdelanto) || rawAdelanto < 0) {
        return setSaleError('El monto de adelanto debe ser un número válido mayor o igual a 0.');
      }
      if (rawAdelanto >= total && total > 0) {
        return setSaleError('El monto de adelanto debe ser menor al total de la venta (para pago total use CONTADO).');
      }
      if (rawAdelanto > 0 && !isAdelantoEfectivo && !selectedAdelantoCuenta) {
        return setSaleError('Selecciona una cuenta financiera destino activa para el adelanto.');
      }
    }

    const normalizedCuotas = condicionPago === 'CREDITO'
      ? cuotasCredito.map((c, idx) => ({
          cuota: idx + 1,
          fecha_de_pago: String(c.fecha_de_pago || '').trim(),
          importe: Number((Number(c.importe) || 0).toFixed(2)),
        }))
      : [];

    const lastCuotaIso = condicionPago === 'CREDITO'
      ? (nubefactDateToIso(normalizedCuotas[normalizedCuotas.length - 1]?.fecha_de_pago) || fechaVencimiento)
      : null;

    const resolvedClient = isVariosSelected
      ? {
          nombre: 'Clientes Varios',
          apellidos: '',
          documento: '-',
          docType: '-',
          telefono: '',
          correo: '',
          cliente_tipo_de_documento: '-',
        }
      : {
          ...clientForm,
          id: client?.id ?? null,
          nombre: clientForm.nombre || client?.name || client?.nombre || '',
          apellidos: clientForm.apellidos || client?.surname || client?.apellidos || '',
          documento: effectiveDoc,
          docType,
        };

    const metodoNombre = selectedAdelantoMetodo?.nombre || 'Efectivo';
    const metodoId = selectedAdelantoMetodo?.id || 'cash';
    const metodoTipo = selectedAdelantoMetodo?.tipo || (isAdelantoEfectivo ? 'cash' : 'bank');
    const metodoCodigo = selectedAdelantoMetodo?.codigo || (isAdelantoEfectivo ? 'EFECTIVO' : 'OTRO');
    const cuentaId = hasActiveAdelanto && !isAdelantoEfectivo ? selectedAdelantoCuenta?.id || null : null;
    const cuentaNombre = hasActiveAdelanto && !isAdelantoEfectivo ? selectedAdelantoCuenta?.nombre || null : null;

    const data = {
      client: resolvedClient,
      saleType,
      discount,
      discountAmt,
      total,
      subtotal,
      opGravada,
      igvMonto,
      igvRate,
      condicion_pago: condicionPago,
      fecha_vencimiento: condicionPago === 'CREDITO' ? lastCuotaIso : null,
      venta_al_credito: condicionPago === 'CREDITO' ? normalizedCuotas : [],
      adelanto_monto: condicionPago === 'CREDITO' && usarAdelanto ? Number(rawAdelanto.toFixed(2)) : 0,
      monto_adelanto: condicionPago === 'CREDITO' && usarAdelanto ? Number(rawAdelanto.toFixed(2)) : 0,
      adelanto_metodo: hasActiveAdelanto ? metodoNombre : null,
      metodo_pago_adelanto: hasActiveAdelanto ? metodoNombre : null,
      adelanto_metodo_id: hasActiveAdelanto ? metodoId : null,
      adelanto_metodo_tipo: hasActiveAdelanto ? metodoTipo : null,
      adelanto_metodo_codigo: hasActiveAdelanto ? metodoCodigo : null,
      adelanto_es_efectivo: hasActiveAdelanto ? isAdelantoEfectivo : null,
      adelanto_cuenta_id: cuentaId,
      adelanto_cuenta_nombre: cuentaNombre,
      cuenta_destino_id: cuentaId,
      pagos: hasActiveAdelanto
        ? [
            {
              metodo_pago_id: metodoId,
              metodo_pago: metodoNombre,
              tipo: metodoTipo,
              codigo: metodoCodigo,
              es_efectivo: isAdelantoEfectivo,
              monto: Number(rawAdelanto.toFixed(2)),
              cuenta_id: cuentaId,
              cuenta_destino_id: cuentaId,
              destino_fondos: isAdelantoEfectivo ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
            },
          ]
        : [],
      saldo_pendiente: condicionPago === 'CREDITO' ? creditSummary.saldoPendienteCredito : 0,
      comprobante_externo_sunat:
        billingMode === 'HIBRIDO_MANUAL_SOL' && ['Boleta', 'Factura'].includes(saleType)
          ? (comprobanteExternoSunat.trim().toUpperCase() || null)
          : null,
      sucursalId,
    };
    const error = validateSale(data, billingMode);
    if (error) return setSaleError(error);
    setSaleError('');
    onNext(data);
  };

  const sunatLiveHint = saleType === 'Factura' && docType !== 'RUC'
    ? 'SUNAT / Nubefact: La Factura F001 (tipo 1) exige un cliente tipo "6" con RUC válido de 11 dígitos.'
    : saleType === 'Boleta' && total > 700 && docType === '-'
      ? 'SUNAT / Nubefact: Boleta mayor a S/ 700.00 bloquea Clientes Varios ("-"). Selecciona DNI, CE o RUC.'
      : '';

  return (
    <div className={`flex flex-col flex-1 min-h-0 -m-6 ${pageBg}`}>
      <PageHeader onBack={() => navigate('/principal')} />

      {/* Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: Client form */}
        <div className="flex-1 min-h-0 overflow-y-auto px-8 py-5 space-y-4">
          {/* Doc search bar */}
          <div className="flex items-center gap-3">
            <select
              aria-label="Tipo de documento cliente"
              value={docType}
              onChange={e => handleDocTypeChange(e.target.value)}
              className={`px-3 py-2 border rounded-full text-sm outline-none ${ds.inputDarkFilled}`}
            >
              {DOC_TYPES.map(t => <option key={t} value={t}>{DOC_TYPE_LABELS[t] || t}</option>)}
            </select>
            <input
              value={docType === '-' ? 'Clientes Varios (sin documento)' : docNumber}
              disabled={docType === '-'}
              onChange={e => { setDocNumber(sanitizeDoc(docType, e.target.value)); setSaleError(''); }}
              onKeyDown={handleKeyDown}
              placeholder={`Digite aquí la documentación del cliente (${docPlaceholder[docType]})`}
              className={`flex-1 px-4 py-2 border rounded-full text-sm outline-none focus:ring-1 focus:ring-yellow-500 disabled:opacity-60 ${ds.inputCls}`}
            />
            <button
              type="button"
              disabled={docType === '-'}
              onClick={handleSearch}
              className="px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-white rounded-full text-sm font-semibold"
            >
              <FaSearch size={13} />
            </button>
          </div>

          {/* SUNAT / Nubefact Mode indicator + Sale type tabs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>Tipo de comprobante</span>
              <Badge
                dot
                color={
                  billingMode === 'NUBEFACT_PRODUCCION'
                    ? 'green'
                    : billingMode === 'NUBEFACT_DEMO'
                      ? 'blue'
                      : billingMode === 'HIBRIDO_MANUAL_SOL'
                        ? 'teal'
                        : 'amber'
                }
              >
                {billingMode === 'INTERNO_PRE_FORMALIZACION'
                  ? 'Modo Interno · NV01 (NO_APLICA)'
                  : billingMode === 'HIBRIDO_MANUAL_SOL'
                    ? 'Híbrido · Portal SOL Manual (S/ 0)'
                    : billingMode === 'NUBEFACT_DEMO'
                      ? 'Nubefact Demo · API JSON V1'
                      : 'Nubefact Producción · SUNAT'}
              </Badge>
            </div>
            <div className="flex rounded-xl overflow-hidden bg-[#1a1a1a]">
              {availableSaleTypes.map(t => (
                <button type="button" key={t} onClick={() => handleSelectSaleType(t)}
                  className={`flex-1 py-2.5 text-sm font-semibold transition-colors
                    ${saleType === t ? 'text-yellow-400 underline underline-offset-4' : 'text-gray-400 hover:text-gray-200'}`}>
                  {t === 'Ticket'
                    ? 'Nota de Venta NV01'
                    : t === 'Boleta'
                      ? (billingMode === 'HIBRIDO_MANUAL_SOL' ? 'Boleta (EB01 / B001)' : 'Boleta (B001)')
                      : t === 'Factura'
                        ? (billingMode === 'HIBRIDO_MANUAL_SOL' ? 'Factura (E001 / F001)' : 'Factura (F001)')
                        : t}
                </button>
              ))}
            </div>
            {billingMode === 'HIBRIDO_MANUAL_SOL' && ['Boleta', 'Factura'].includes(saleType) && (
              <div className={`rounded-xl border p-3.5 space-y-2 ${ds.cardFlat}`}>
                <Input
                  filled
                  label="N° Comprobante Portal SOL (ej. E001-000015 / EB01-000012)"
                  aria-label="N° Comprobante Portal SOL"
                  placeholder={saleType === 'Factura' ? 'Ej. E001-000015 (opcional)' : 'Ej. EB01-000012 (opcional)'}
                  value={comprobanteExternoSunat}
                  maxLength={24}
                  onChange={e => {
                    setComprobanteExternoSunat(e.target.value.toUpperCase());
                    setSaleError('');
                  }}
                />
                <p className={`text-[11px] ${ds.muted}`}>
                  Opcional al cobrar: puedes ingresar el número emitido gratuitamente en SUNAT Portal SOL ahora (<strong className={ds.text}>EMITIDO_MANUAL_SOL</strong>) o vincularlo después desde <strong className={ds.text}>TBF</strong> (<strong className={ds.text}>PENDIENTE_SOL</strong>).
                </p>
              </div>
            )}
            {sunatLiveHint && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-500 font-medium">
                ⚠ {sunatLiveHint}
              </div>
            )}
          </div>

          {/* Client form fields */}
          <div className={`rounded-2xl border p-5 space-y-3 ${sectionBg}`}>
            {/* Nombres / Razón Social */}
            <div className="flex items-start gap-2 border-b pb-2">
              <label className={`text-sm w-24 pt-1 ${text}`}>{docType === 'RUC' ? 'Razón Soc.' : 'Nombres'} <span className="text-red-500">*</span></label>
              <div className="flex-1">
                <input
                  value={clientForm.nombre}
                  onChange={e => {
                    const nextVal = docType === 'RUC' ? e.target.value.slice(0, 80) : sanitizeName(e.target.value);
                    setClientForm(p => ({ ...p, nombre: nextVal }));
                    setSaleError('');
                    if (clientErrors.nombre) setClientErrors(p => { const n={...p}; delete n.nombre; return n; });
                  }}
                  placeholder={docType === 'RUC' ? 'ej. Constructora B EIRL' : 'ej. Rodrigo Alberto'}
                  disabled={!!client}
                  className={`w-full text-sm border-b bg-transparent outline-none py-1 ${inputCls} disabled:opacity-60
                    ${clientErrors.nombre ? 'border-red-500' : ''}`}
                />
                {clientErrors.nombre && <p className="text-red-400 text-[11px] mt-0.5">{clientErrors.nombre}</p>}
              </div>
            </div>
            {/* Apellidos */}
            <div className="flex items-start gap-2 border-b pb-2">
              <label className={`text-sm w-24 pt-1 ${text}`}>Apellidos {docType !== 'RUC' && <span className="text-red-500">*</span>}</label>
              <div className="flex-1">
                <input
                  value={clientForm.apellidos}
                  onChange={e => {
                    setClientForm(p => ({ ...p, apellidos: sanitizeName(e.target.value) }));
                    setSaleError('');
                    if (clientErrors.apellidos) setClientErrors(p => { const n={...p}; delete n.apellidos; return n; });
                  }}
                  placeholder={docType === 'RUC' ? 'Opcional para RUC' : 'ej. Garcia Peréz'}
                  disabled={!!client}
                  className={`w-full text-sm border-b bg-transparent outline-none py-1 ${inputCls} disabled:opacity-60
                    ${clientErrors.apellidos ? 'border-red-500' : ''}`}
                />
                {clientErrors.apellidos && <p className="text-red-400 text-[11px] mt-0.5">{clientErrors.apellidos}</p>}
              </div>
            </div>
            {/* Documento + Teléfono */}
            <div className="flex items-start gap-4 border-b pb-2">
              <label className={`text-sm w-24 pt-1 ${text}`}>Documento <span className="text-red-500">*</span></label>
              <div className="flex-1">
                <input value={clientForm.documento}
                  onChange={e => {
                    setClientForm(p => ({ ...p, documento: sanitizeDocNumber(docType, e.target.value) }));
                    setSaleError('');
                    if (clientErrors.documento) setClientErrors(p => { const n={...p}; delete n.documento; return n; });
                  }}
                  placeholder={docPlaceholder[docType]} disabled={!!client}
                  className={`w-full text-sm border-b bg-transparent outline-none py-1 ${inputCls} disabled:opacity-60
                    ${clientErrors.documento ? 'border-red-500' : ''}`} />
                {clientErrors.documento && <p className="text-red-400 text-[11px] mt-0.5">{clientErrors.documento}</p>}
              </div>
              <label className={`text-sm w-16 pt-1 ${text}`}>Teléfono</label>
              <div className="flex-1">
                <input value={clientForm.telefono}
                  onChange={e => {
                    setClientForm(p => ({ ...p, telefono: sanitizePhone(e.target.value) }));
                    if (clientErrors.telefono) setClientErrors(p => { const n={...p}; delete n.telefono; return n; });
                  }}
                  placeholder="9 dígitos" disabled={!!client}
                  className={`w-full text-sm border-b bg-transparent outline-none py-1 ${inputCls} disabled:opacity-60
                    ${clientErrors.telefono ? 'border-red-500' : ''}`} />
                {clientErrors.telefono && <p className="text-red-400 text-[11px] mt-0.5">{clientErrors.telefono}</p>}
              </div>
            </div>
            {/* Correo */}
            <div className="flex items-start gap-2">
              <label className={`text-sm w-24 pt-1 ${text}`}>Correo</label>
              <div className="flex-1">
                <input value={clientForm.correo}
                  onChange={e => {
                    setClientForm(p => ({ ...p, correo: e.target.value }));
                    if (clientErrors.correo) setClientErrors(p => { const n={...p}; delete n.correo; return n; });
                  }}
                  placeholder="ej. cliente_correo@ersoft.pe" disabled={!!client}
                  className={`w-full text-sm border-b bg-transparent outline-none py-1 ${inputCls} disabled:opacity-60
                    ${clientErrors.correo ? 'border-red-500' : ''}`} />
                {clientErrors.correo && <p className="text-red-400 text-[11px] mt-0.5">{clientErrors.correo}</p>}
              </div>
            </div>
          </div>

          {/* AGREGAR CLIENTE — always visible; disabled when client is already selected */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleAddClient}
              disabled={!!client}
              className={`w-full py-3 font-bold text-sm tracking-wider rounded-full transition-all
                ${client
                  ? 'bg-gray-400 text-gray-200 cursor-not-allowed opacity-50'
                  : 'bg-[#1a1a1a] hover:bg-gray-800 text-white active:scale-95'}`}
            >
              AGREGAR CLIENTE
            </button>
            {addClientMsg && (
              <p className={`text-xs text-center font-semibold ${
                addClientMsg.startsWith('✓') ? 'text-green-400' : 'text-yellow-400'
              }`}>{addClientMsg}</p>
            )}
            {client && (
              <div className="flex items-center justify-between px-1">
                <span className="text-green-400 text-sm font-semibold">✓ Cliente seleccionado</span>
                <button
                  type="button"
                  onClick={() => { if (docType === '-') setDocType('DNI'); setClient(null); setDocNumber(''); setClientForm({ nombre: '', apellidos: '', documento: '', telefono: '', correo: '' }); setClientErrors({}); setAddClientMsg(''); setSaleError(''); }}
                  className="text-xs text-red-400 hover:text-red-300 underline"
                >
                  Cambiar cliente
                </button>
              </div>
            )}
          </div>

          {/* Condición de Pago + Cuotas Nubefact venta_al_credito + Adelanto / Inicial */}
          <Card className={`space-y-3 ${ds.text}`}>
            <Input
              filled
              label="Condición de pago"
              aria-label="Condición de pago"
              as="select"
              value={condicionPago}
              onChange={e => {
                const nextCond = e.target.value;
                setCondicionPago(nextCond);
                setSaleError('');
                if (nextCond !== 'CREDITO') {
                  setUsarAdelanto(false);
                  setAdelantoMonto('');
                } else {
                  const defaultDue = fechaVencimiento || addDaysIso(todayLima(), 30);
                  setFechaVencimiento(defaultDue);
                  setCuotasCredito(generateVentaAlCredito(creditSummary.saldoPendienteCredito, numCuotas, defaultDue));
                }
              }}
            >
              <option value="CONTADO" disabled={!canVenderContado}>CONTADO</option>
              <option value="CREDITO" disabled={!canVenderCredito}>CREDITO</option>
            </Input>

            {condicionPago === 'CREDITO' && (
              <>
                {/* Sección opcional: Registrar Adelanto / Inicial */}
                <div className={`pt-2 border-t ${ds.divider} space-y-3`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usarAdelanto}
                        onChange={e => {
                          setUsarAdelanto(e.target.checked);
                          if (!e.target.checked) setAdelantoMonto('');
                          setSaleError('');
                        }}
                        className="rounded border-gray-400 text-yellow-500 focus:ring-yellow-500"
                      />
                      <span>Registrar Adelanto / Inicial (Opcional)</span>
                    </label>
                    <Badge color={creditSummary.adelantoPagadoHoy > 0 ? 'amber' : 'gray'} size="sm">
                      {creditSummary.adelantoPagadoHoy > 0 ? 'Amortización inicial (PARCIAL)' : 'Sin inicial (PENDIENTE)'}
                    </Badge>
                  </div>

                  {usarAdelanto && (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Input
                          filled
                          label="Monto de Adelanto (S/)"
                          aria-label="Monto de Adelanto (S/)"
                          type="number"
                          min="0"
                          max={Math.max(0, total - 0.01).toFixed(2)}
                          step="0.01"
                          placeholder={`Máx. S/ ${Math.max(0, total - 0.01).toFixed(2)}`}
                          value={adelantoMonto}
                          onChange={e => {
                            setAdelantoMonto(e.target.value);
                            setSaleError('');
                          }}
                        />
                        <Input
                          filled
                          label="Método de Pago del Adelanto"
                          aria-label="Método de Pago del Adelanto"
                          as="select"
                          value={selectedAdelantoMetodo?.id || 'cash'}
                          onChange={e => {
                            const nextId = e.target.value;
                            const nextMetodo = posAdelantoMetodos.find((m) => String(m.id) === String(nextId)) || posAdelantoMetodos[0];
                            setAdelantoMetodoId(nextId);
                            setAdelantoCuentaId(resolveDefaultAdelantoAccountId(nextMetodo));
                            setSaleError('');
                          }}
                        >
                          {posAdelantoMetodos.map((m) => (
                            <option key={m.id} value={m.id}>{m.nombre}</option>
                          ))}
                        </Input>
                      </div>

                      {isAdelantoEfectivo ? (
                        <div className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${ds.cardFlat} ${ds.text}`}>
                          <span>
                            El adelanto en efectivo ingresará a la <strong>Caja activa del turno</strong> y se consolidará al cierre (sin duplicar en movimientos de tesorería).
                          </span>
                          <Badge color="green" size="sm">Caja activa</Badge>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <Input
                            filled
                            label="Cuenta Financiera Destino"
                            aria-label="Cuenta Financiera Destino"
                            as="select"
                            value={effectiveAdelantoCuentaId}
                            onChange={e => {
                              setAdelantoCuentaId(e.target.value);
                              setSaleError('');
                            }}
                          >
                            {availableAdelantoAccounts.length === 0 ? (
                              <option value="">Sin cuentas financieras activas disponibles</option>
                            ) : (
                              availableAdelantoAccounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.nombre} · {acc.es_corporativa ? 'Corporativa' : `Sucursal #${acc.sucursal_id}`} ({acc.moneda || 'PEN'})
                                </option>
                              ))
                            )}
                          </Input>
                          {selectedAdelantoCuenta && (
                            <p className={`text-[11px] ${ds.muted}`}>
                              Destino seleccionado: <strong>{selectedAdelantoCuenta.nombre}</strong> ({selectedAdelantoCuenta.es_corporativa ? 'Cuenta Corporativa' : `Cuenta de Sede #${selectedAdelantoCuenta.sucursal_id}`}).
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Cronograma estructurado Nubefact: venta_al_credito */}
                <div className={`pt-3 border-t ${ds.divider} space-y-3`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider">
                        Cronograma de Cuotas (<span className="font-mono">venta_al_credito</span>)
                      </p>
                      <p className={`text-[11px] ${ds.muted}`}>
                        Formato SUNAT/Nubefact <span className="font-mono">DD-MM-YYYY</span> descontando el adelanto inicial.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Número de cuotas"
                        value={numCuotas}
                        onChange={e => {
                          setNumCuotas(Number(e.target.value));
                          setSaleError('');
                        }}
                        className={`px-3 py-1.5 border rounded-xl text-xs font-bold outline-none ${ds.inputDarkFilled}`}
                      >
                        {[1, 2, 3, 4, 6, 9, 12].map(n => (
                          <option key={n} value={n}>{n} {n === 1 ? 'cuota' : 'cuotas'}</option>
                        ))}
                      </select>
                      <Btn type="button" size="sm" variant="secondary" onClick={handleRedistributeCuotas}>
                        Distribuir equitativamente
                      </Btn>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {cuotasCredito.map((c, idx) => (
                      <div
                        key={c.cuota}
                        className={`grid grid-cols-1 sm:grid-cols-12 items-center gap-2 rounded-xl border px-3 py-2 ${ds.cardFlat}`}
                      >
                        <div className="sm:col-span-3 flex items-center gap-2">
                          <Badge color="indigo" size="sm">Cuota #{c.cuota}</Badge>
                          <span className={`text-[11px] font-mono ${ds.muted}`}>{c.fecha_de_pago}</span>
                        </div>
                        <div className="sm:col-span-5">
                          <input
                            type="date"
                            aria-label={`Fecha de pago cuota ${c.cuota}`}
                            min={todayLima()}
                            value={nubefactDateToIso(c.fecha_de_pago)}
                            onChange={e => handleCuotaDateChange(idx, e.target.value)}
                            className={`w-full px-3 py-1.5 border rounded-xl text-xs outline-none ${ds.inputDarkFilled}`}
                          />
                        </div>
                        <div className="sm:col-span-4 flex items-center gap-1.5">
                          <span className={`text-xs font-semibold ${ds.muted}`}>S/</span>
                          <input
                            type="number"
                            aria-label={`Importe cuota ${c.cuota}`}
                            min="0.01"
                            step="0.01"
                            value={c.importe}
                            onChange={e => handleCuotaImporteChange(idx, e.target.value)}
                            className={`w-full px-3 py-1.5 border rounded-xl text-xs font-bold text-right outline-none ${ds.inputDarkFilled}`}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${ds.cardFlat}`}>
                    <span className={ds.muted}>
                      Suma de cuotas vs Saldo a crédito (S/ {creditSummary.saldoPendienteCredito.toFixed(2)}):
                    </span>
                    <span className={`font-bold ${cuotasBalanced ? 'text-emerald-500' : 'text-red-400'}`}>
                      S/ {cuotasSum.toFixed(2)} {cuotasBalanced ? '✓ Cuadrado' : '⚠ Descuadrado'}
                    </span>
                  </div>
                </div>
              </>
            )}

            {saleError && <p role="alert" className="text-sm text-red-400">{saleError}</p>}
          </Card>

          {/* Confirmación sutil de Cotización automática en CRM + PDF */}
          {crmQuoteFeedback && (
            <Card className={`${crmQuoteFeedback.alreadyRegistered ? 'border-amber-500/40 bg-amber-500/10' : 'border-emerald-500/40 bg-emerald-500/10'} space-y-2`}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className={`flex items-center gap-2 font-bold text-sm ${crmQuoteFeedback.alreadyRegistered ? 'text-amber-500' : 'text-emerald-500'}`}>
                  <FaCheckCircle />
                  <span>{crmQuoteFeedback.headline || 'Cotización registrada en CRM y PDF generado'}</span>
                </div>
                <Badge color={crmQuoteFeedback.alreadyRegistered ? 'amber' : 'green'} size="sm">
                  Seguimiento: {crmQuoteFeedback.fechaAlerta}
                </Badge>
              </div>
              <p className={`text-xs ${ds.text}`}>
                Cliente: <strong>{crmQuoteFeedback.cliente}</strong> · Monto cotizado: <strong>S/ {crmQuoteFeedback.total}</strong> · Etapa CRM: <strong>COTIZADO</strong>.
              </p>
              <div className="flex gap-2 pt-1">
                <Btn type="button" size="sm" variant="secondary" onClick={() => navigate('/crm')}>
                  Ver en CRM
                </Btn>
                <Btn type="button" size="sm" variant="ghost" onClick={() => navigate('/calendario')}>
                  Ver en Calendario
                </Btn>
              </div>
            </Card>
          )}

          {/* Back */}
          <button type="button" onClick={onBack} className={`text-sm ${theme === 'dark' ? 'text-gray-400 hover:text-gray-200' : 'text-gray-500 hover:text-gray-700'} underline`}>
            ← Volver a productos
          </button>

          {/* Discount Code */}
          <div className={`rounded-2xl border p-4 ${sectionBg}`}>
            <p className={`font-bold italic text-sm mb-2 ${text}`}>Código de DSCT</p>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className={`text-xs ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>Ingrese el COD aquí</span>
                <input
                  value={discountCode}
                  disabled={!canAplicarDescuento}
                  onChange={e => setDiscountCode(e.target.value)}
                  className={`flex-1 text-sm border-b bg-transparent outline-none py-1 disabled:opacity-50 ${inputCls}`}
                />
                <button
                  type="button"
                  disabled={!canAplicarDescuento}
                  onClick={handleApplyDiscount}
                  className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-full"
                >
                  APLICAR
                </button>
              </div>
              {!canAplicarDescuento && (
                <p className={`text-[11px] ${ds.muted}`}>
                  Tu rol no cuenta con permiso para aplicar códigos de descuento.
                </p>
              )}
              {discountMsg && (
                <p className={`text-xs ${discountMsg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`}>{discountMsg}</p>
              )}
              {appliedCodes.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {appliedCodes.map(code => (
                    <div key={code} className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold ${theme === 'dark' ? 'bg-green-900/30 text-green-400 border border-green-700' : 'bg-green-50 text-green-700 border border-green-200'}`}>
                      {code}
                      <button type="button" onClick={() => handleRemoveDiscount(code)} className="ml-1 hover:text-red-500"><FaTimes size={10} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Order summary + Real-time Credit Breakdown + CRM Quote Button */}
        <div className={`w-80 flex flex-col border-l ${theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
          <div className={`px-5 py-4 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
            <h2 className={`font-bold italic text-base ${text}`}>Descripción</h2>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
            {cart.map((line) => {
              const { item, qty } = line;
              const unitLbl = getUnitLabel(item);
              const sub = calcExactSubtotal(qty, item.precio);
              return (
                <div key={line.cartKey || item.id} className={`px-3 py-2 rounded-xl border ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
                  <p className={`text-xs font-bold uppercase truncate ${text}`}>{item.nombre}</p>
                  {item.varianteId && (
                    <p className="text-[10px] text-indigo-400 font-semibold">
                      {item.varianteDesc || (item.varianteTalla ? `Talla ${item.varianteTalla} · ${item.varianteColor}` : 'Variante')}
                    </p>
                  )}
                  <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>
                    Cant. {qty} {unitLbl} &nbsp; Total. S/. {sub.toFixed(2)}
                  </p>
                </div>
              );
            })}
          </div>
          <div className={`border-t px-5 py-4 space-y-2 ${ds.divider}`}>
            <div className="flex justify-between text-xs">
              <span className={`font-semibold uppercase ${ds.muted}`}>Subtotal (sin IGV)</span>
              <span className={text}>S/. {opGravada.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className={`font-semibold uppercase ${ds.muted}`}>IGV ({igvRate}%)</span>
              <span className={text}>S/. {igvMonto.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className={`font-semibold uppercase ${discountAmt > 0 ? 'text-emerald-500' : ds.muted}`}>Descuentos</span>
              <span className={discountAmt > 0 ? 'text-emerald-500 font-semibold' : ds.muted}>−S/. {discountAmt.toFixed(2)}</span>
            </div>
            <div className={`flex justify-between font-bold text-base border-t pt-2 border-dashed ${ds.divider}`}>
              <span className={text}>TOTAL</span>
              <span className={text}>S/. {total.toFixed(2)}</span>
            </div>

            {/* Real-time Credit Summary (Feature 4) */}
            {condicionPago === 'CREDITO' && (
              <div className={`mt-2 p-3 rounded-xl border text-xs space-y-1.5 ${
                theme === 'dark' ? 'bg-slate-900/70 border-slate-700' : 'bg-amber-50/70 border-amber-200'
              }`}>
                <div className="flex justify-between">
                  <span className={ds.muted}>Total Comprobante:</span>
                  <span className={`font-bold ${text}`}>S/. {creditSummary.totalComprobante.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-emerald-500 font-semibold">
                    Adelanto Pagado Hoy ({isAdelantoEfectivo
                      ? `Caja activa${usarAdelanto && creditSummary.adelantoPagadoHoy > 0 ? ` · ${selectedAdelantoMetodo?.nombre || 'Efectivo'}` : ''}`
                      : `${selectedAdelantoCuenta?.nombre || 'Cuenta Financiera'}${usarAdelanto && creditSummary.adelantoPagadoHoy > 0 ? ` · ${selectedAdelantoMetodo?.nombre}` : ''}`}):
                  </span>
                  <span className="font-bold text-emerald-500">S/. {creditSummary.adelantoPagadoHoy.toFixed(2)}</span>
                </div>
                <div className="flex justify-between border-t pt-1.5 border-dashed border-slate-600/40">
                  <span className="text-amber-500 font-bold">Saldo Pendiente a Crédito (va a CxC):</span>
                  <span className="font-extrabold text-amber-500">S/. {creditSummary.saldoPendienteCredito.toFixed(2)}</span>
                </div>
              </div>
            )}

            <div className="space-y-2 pt-2">
              {saleType === 'Cotizar' ? (
                <button type="button" onClick={handleCotizar}
                  className="w-full py-3 bg-gray-700 hover:bg-yellow-500 hover:text-black text-white font-bold rounded-full text-sm flex items-center justify-center gap-2 transition-colors duration-300 cursor-pointer">
                  COTIZAR
                </button>
              ) : (
                <button type="button" onClick={proceed}
                  className="w-full py-3 bg-gray-700 hover:bg-yellow-500 hover:text-black text-white font-bold rounded-full text-sm flex items-center justify-center gap-2 transition-colors duration-300 cursor-pointer">
                  IR A PAGAR <FaArrowLeft className="rotate-180" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────
   STEP 3 – Payment methods (full flow)
───────────────────────────────────────────────────────────────── */

// Ticket HTML generator — opens in new tab and auto-prints
const TIPO_PREFIX = { Ticket: 'NV01', Boleta: 'B001', Factura: 'F001', Cotizar: 'COT' };
const genSaleId = (tipo) => `${TIPO_PREFIX[tipo] || 'TKT'}-${Date.now().toString().slice(-8)}`;

const buildTicketHTML = (empresa, cart, saleData, payMethod, saleId, vendedor) => {
  const date = new Date().toLocaleString('es-PE');
  const rows = cart.map(({ item, qty }) => `
    <tr>
      <td>${item.nombre}</td>
      <td style="text-align:center">${qty} ${getUnitLabel(item)}</td>
      <td style="text-align:right">S/. ${parseFloat(item.precio || 0).toFixed(2)}</td>
      <td style="text-align:right">S/. ${calcExactSubtotal(qty, item.precio).toFixed(2)}</td>
    </tr>`).join('');
  const adelantoAmt = Number(saleData?.adelanto_monto || 0);
  const saldoPend = Number(saleData?.saldo_pendiente ?? Math.max(0, (saleData?.total || 0) - adelantoAmt));
  const payLabel = {
    digital: 'Billetera electrónica',
    bank: 'Transferencia / CCI',
    cash: 'Efectivo',
    pos: 'POS',
    credit: `Crédito (Vence: ${saleData?.fecha_vencimiento || '—'}${adelantoAmt > 0 ? ` · Adelanto S/ ${adelantoAmt.toFixed(2)} (${saleData?.adelanto_metodo || 'Efectivo'})` : ''})`,
  }[payMethod] || payMethod || '—';
  const clientName = saleData?.client ? `${saleData.client.nombre} ${saleData.client.apellidos}` : 'Consumidor final';
  
  const igvPct = 18;
  const subtotal = saleData?.subtotal || 0;
  const dscAmt = saleData?.discountAmt || 0;
  const total = saleData?.total || 0;
  const opGravada = total / (1 + (igvPct / 100));
  const igvMonto = total - opGravada;

  let discountHtml = '';
  if (dscAmt > 0) {
    const pctLabel = (saleData?.discount > 0 && saleData?.discount < 1) ? ` (${(saleData.discount * 100).toFixed(0)}%)` : '';
    discountHtml = `<tr><td colspan="3" style="text-align:right">Descuento${pctLabel}</td><td style="text-align:right;color:green">-S/. ${dscAmt.toFixed(2)}</td></tr>`;
  }

  let creditExtraHtml = '';
  if (saleData?.condicion_pago === 'CREDITO') {
    const cuotasRows = (saleData.venta_al_credito || [])
      .map(c => `<tr><td colspan="3" style="text-align:right;font-size:10px">Cuota #${c.cuota} (${c.fecha_de_pago})</td><td style="text-align:right;font-size:10px">S/. ${Number(c.importe || 0).toFixed(2)}</td></tr>`)
      .join('');
    creditExtraHtml = `
      <tr><td colspan="3" style="text-align:right">Adelanto Pagado Hoy (${saleData?.adelanto_metodo || 'Efectivo'})</td><td style="text-align:right">S/. ${adelantoAmt.toFixed(2)}</td></tr>
      <tr><td colspan="3" style="text-align:right;font-weight:bold">Saldo Pendiente a Crédito</td><td style="text-align:right;font-weight:bold">S/. ${saldoPend.toFixed(2)}</td></tr>
      ${cuotasRows}
    `;
  }

  const logoTag = empresa?.logoPath
    ? `<div style="text-align:center;margin-bottom:8px"><img src="${empresa.logoPath}" alt="logo" style="max-height:70px;max-width:200px;object-fit:contain" /></div>`
    : '';

  return `<!DOCTYPE html><html lang="es"><head>
    <meta charset="UTF-8">
    <title>${empresa?.razonSocial || 'ERSOFT'} - Comprobante</title>
    <style>
      * { margin:0; padding:0; box-sizing:border-box; }
      body { font-family: 'Courier New', monospace; font-size:12px; max-width:320px; margin:0 auto; padding:20px; }
      h1 { font-size:18px; text-align:center; margin-bottom:4px; }
      .center { text-align:center; }
      .divider { border-top: 1px dashed #000; margin: 8px 0; }
      table { width:100%; border-collapse:collapse; margin-top:6px; }
      th { border-bottom: 1px solid #000; padding: 4px 2px; text-align:left; font-size:11px; }
      td { padding: 3px 2px; font-size:11px; }
      .total-row td { font-weight:bold; border-top:1px solid #000; }
      .footer { margin-top:16px; text-align:center; font-size:10px; }
      @media print { .no-print { display:none; } }
    </style>
  </head><body>
    ${logoTag}
    <h1>${empresa?.razonSocial || 'ERSOFT'}</h1>
    <p class="center">${empresa?.tipoDocumento || 'RUC'}: ${empresa?.ruc || '—'}</p>
    <p class="center">${empresa?.direccion || ''}${empresa?.ciudad ? ', ' + empresa.ciudad : ''}</p>
    <p class="center">Tel: ${empresa?.telefono || '—'}</p>
    <div class="divider"></div>
    <p class="center"><strong>N° Comprobante:</strong> ${saleId || 'N/D'}</p>
    <p><strong>Comprobante:</strong> ${saleData?.saleType || 'Ticket'}</p>
    <p><strong>Fecha:</strong> ${date}</p>
    <p><strong>Atención:</strong> ${vendedor}</p>
    <p><strong>Cliente:</strong> ${clientName}</p>
    <p><strong>Pago:</strong> ${payLabel}</p>
    <div class="divider"></div>
    <table>
      <thead><tr><th>Descripción</th><th>Cant.</th><th>P. Unit.</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr><td colspan="3" style="text-align:right">Subtotal</td><td style="text-align:right">S/. ${subtotal.toFixed(2)}</td></tr>
        ${discountHtml}
        <tr><td colspan="3" style="text-align:right">Op. Gravada</td><td style="text-align:right">S/. ${opGravada.toFixed(2)}</td></tr>
        <tr><td colspan="3" style="text-align:right">IGV (${igvPct}%)</td><td style="text-align:right">S/. ${igvMonto.toFixed(2)}</td></tr>
        <tr class="total-row"><td colspan="3" style="text-align:right">IMPORTE TOTAL</td><td style="text-align:right">S/. ${total.toFixed(2)}</td></tr>
        ${creditExtraHtml}
      </tfoot>
    </table>
    <div class="footer">
      <div class="divider"></div>
      <p>¡Gracias por su compra!</p>
      <p>®ERSOFT - Todos los derechos reservados</p>
    </div>
    <script>window.onload = () => { window.print(); }</script>
  </body></html>`;
};

const buildProformaHTML = (empresa, cart, saleData, vendedor) => {
  const date = new Date().toLocaleDateString('es-PE');
  // Optional plus 15 days validity logic could go here
  const due = new Date(Date.now() + 15 * 86400000).toLocaleDateString('es-PE'); 
  
  const clientName = saleData?.client && (saleData.client.nombre || saleData.client.apellidos) 
    ? `${saleData.client.nombre} ${saleData.client.apellidos}` 
    : 'Consumidor final';
  const clientDoc = saleData?.client?.documento || 'No especificado';
  const clientTel = saleData?.client?.telefono || 'No especificado';
  const clientEmail = saleData?.client?.correo || 'No especificado';
  
  const igvPct = 18;
  const subtotal = saleData?.subtotal || 0;
  const dscAmt = saleData?.discountAmt || (saleData?.discount ? subtotal * saleData.discount : 0);
  const total = saleData?.total || 0;
  const opGravada = total / (1 + (igvPct / 100));
  const igvMonto = total - opGravada;

  let qrSrc = '';
  try {
    const saved = localStorage.getItem('ersoft_metodos_pago');
    if (saved) {
      const metodos = JSON.parse(saved);
      const dig = metodos.find(m => m.id === 'digital' || m.tipo === 'digital' || ['YAPE', 'PLIN'].includes(m.codigo));
      if (dig) {
        qrSrc = resolveQrForPaymentMethod(dig, saleData?.sucursalId) || '';
      }
    }
  } catch {
    qrSrc = '';
  }

  const qrTag = qrSrc
    ? `<img src="${qrSrc}" alt="QR" class="w-32 h-32 object-contain ml-4 rounded-lg shadow-sm border border-gray-100" />`
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Proforma - ${empresa?.razonSocial || 'ERSOFT'}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { background-color: #f3f4f6; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: ui-sans-serif, system-ui, sans-serif; }
    .doc-container { width: 210mm; min-height: 297mm; background: white; margin: 2rem auto; padding: 25mm 20mm; position: relative; box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25); display: flex; flex-direction: column; }
    
    @media print {
      body { background-color: #ffffff; margin: 0; }
      .no-print { display: none !important; }
      .doc-container { margin: 0 !important; box-shadow: none !important; width: 100% !important; min-height: 100vh !important; padding: 0 !important; display: flex; flex-direction: column; }
      @page { size: A4; margin: 15mm; }
    }
    
    .print-text-control { word-break: break-all; overflow-wrap: break-word; line-height: 1.2; }
  </style>
  <script>
    window.onload = () => {
      setTimeout(() => {
        window.print();
      }, 800);
    };
  </script>
</head>
<body class="text-gray-900">
  
  <div class="doc-container">
    <!-- Decoración Superior -->
    <div class="absolute top-0 left-0 w-full h-2 flex print:hidden">
      <div class="w-1/3 bg-black"></div>
      <div class="w-2/3 bg-yellow-400"></div>
    </div>

    <!-- Header -->
    <div class="flex justify-between items-start pt-2 pb-4">
      <div class="w-[55%]">
        <div class="flex items-center gap-3 mb-2">
          ${empresa?.logoPath ? `<img src="${empresa.logoPath}" alt="Logo" class="h-12 object-contain" />` : ''}
          <div>
            <h1 class="text-xl font-black tracking-tight uppercase leading-none">${empresa?.razonSocial || 'ERSOFT'}</h1>
            <p class="text-[10px] mt-0.5 font-bold text-gray-600 uppercase tracking-wide">${empresa?.tipoDocumento || 'RUC'}: ${empresa?.ruc || '—'}</p>
          </div>
        </div>
        <div class="text-[9px] text-gray-600 flex flex-col gap-1">
          <div class="flex items-start gap-1.5">
            <svg class="w-3 h-3 text-yellow-500 shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clip-rule="evenodd"></path></svg>
            <span class="leading-tight">${empresa?.direccion || 'Dirección no especificada'}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <svg class="w-3 h-3 text-yellow-500 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path d="M2 3a1 1 0 011-1h2.153a1 1 0 01.986.836l.74 4.435a1 1 0 01-.54 1.06l-1.548.773a11.037 11.037 0 006.105 6.105l.774-1.548a1 1 0 011.059-.54l4.435.74a1 1 0 01.836.986V17a1 1 0 01-1 1h-2C7.82 18 2 12.18 2 5V3z"></path></svg>
            <span>${empresa?.telefono || 'Teléfono no especificado'}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <svg class="w-3 h-3 text-yellow-500 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z"></path><path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z"></path></svg>
            <span>${empresa?.email || 'Email no especificado'}</span>
          </div>
        </div>
      </div>
      
      <div class="text-right w-[45%] flex flex-col items-end">
        <h2 class="text-3xl leading-none font-extrabold tracking-tight text-gray-900 uppercase">Proforma</h2>
        
        <table class="mt-3 text-[10px] text-left w-56 border-spacing-y-1 border-separate">
          <tr>
            <td class="font-bold text-gray-800 pb-0.5">Fecha Emisión:</td>
            <td class="text-right pb-0.5">${date}</td>
          </tr>
          <tr>
            <td class="font-bold text-gray-800 pb-0.5">Fecha Válidez:</td>
            <td class="text-right pb-0.5">${due}</td>
          </tr>
          <tr>
            <td class="font-bold text-gray-800 pb-0.5">Moneda:</td>
            <td class="text-right pb-0.5">Soles (PEN)</td>
          </tr>
        </table>
      </div>
    </div>

    <!-- Client Box -->
    <div class="mt-4">
      <div class="bg-black text-white px-3 py-1.5 rounded-t-md">
        <h3 class="font-bold tracking-widest text-[10px] text-yellow-400">DATOS DEL CLIENTE</h3>
      </div>
      <div class="border border-gray-900 border-t-0 rounded-b-md px-3 py-2">
        <table class="w-full text-[10px] table-fixed">
          <tr>
            <td class="w-[12%] font-bold text-gray-800 align-top py-0.5">Cliente:</td>
            <td class="w-[38%] text-gray-800 font-medium align-top pr-2 print-text-control py-0.5">${clientName}</td>
            <td class="w-[15%] font-bold text-gray-800 align-top py-0.5">Documento:</td>
            <td class="w-[35%] text-gray-800 align-top break-all py-0.5">${clientDoc}</td>
          </tr>
          <tr>
            <td class="font-bold text-gray-800 align-top py-0.5">Teléfono:</td>
            <td class="text-gray-800 align-top pr-2 py-0.5 print-text-control">${clientTel}</td>
            <td class="font-bold text-gray-800 align-top py-0.5">Correo:</td>
            <td class="text-gray-800 align-top print-text-control py-0.5">${clientEmail}</td>
          </tr>
        </table>
      </div>
    </div>

    <!-- Items Table -->
    <div class="mt-5 flex-1 w-full">
      <table class="w-full text-left border-collapse text-[10px] table-auto">
        <thead class="bg-black text-white border-b-2 border-yellow-400">
          <tr>
            <th class="py-1.5 px-2 font-semibold text-center w-[8%]">Item</th>
            <th class="py-1.5 px-2 font-semibold w-[50%]">Descripción</th>
            <th class="py-1.5 px-2 font-semibold text-center w-[10%]">Cant.</th>
            <th class="py-1.5 px-2 font-semibold text-right w-[15%]">V. Unit.</th>
            <th class="py-1.5 px-2 font-semibold text-right w-[17%] text-yellow-400">V. Total</th>
          </tr>
        </thead>
        <tbody>
          ${cart.map(({ item, qty }, idx) => `
            <tr class="border-b border-gray-200">
              <td class="py-1.5 px-2 text-center text-gray-600">(${idx + 1})</td>
              <td class="py-1.5 px-2 text-gray-900 font-medium break-all pr-2">${item.nombre}</td>
              <td class="py-1.5 px-2 text-center text-gray-900">${qty} ${getUnitLabel(item)}</td>
              <td class="py-1.5 px-2 text-right text-gray-900 whitespace-nowrap">S/. ${parseFloat(item.precio || 0).toFixed(2)}</td>
              <td class="py-1.5 px-2 text-right text-gray-900 whitespace-nowrap font-medium">S/. ${calcExactSubtotal(qty, item.precio).toFixed(2)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>

    <!-- Totals Area -->
    <div class="flex justify-end mt-4 break-inside-avoid w-full">
      <div class="w-64 border border-gray-900 p-3 rounded-md">
        <table class="w-full text-[10px] text-gray-700">
          <tr>
            <td class="py-1">Atención:</td>
            <td class="text-right font-semibold text-gray-900 whitespace-nowrap">${vendedor}</td>
          </tr>
          <tr>
            <td class="py-1">Subtotal:</td>
            <td class="text-right font-semibold text-gray-900 whitespace-nowrap">S/. ${subtotal.toFixed(2)}</td>
          </tr>
          ${(dscAmt > 0) ? `<tr><td class="py-1">${(saleData?.discount > 0 && saleData?.discount < 1) ? `Descuento (${(saleData.discount * 100).toFixed(0)}%)` : 'Descuento'}:</td><td class="text-right text-red-600 font-semibold whitespace-nowrap">-S/. ${dscAmt.toFixed(2)}</td></tr>` : ''}
          <tr>
            <td class="py-1">Op. Gravada:</td>
            <td class="text-right font-semibold text-gray-900 whitespace-nowrap">S/. ${opGravada.toFixed(2)}</td>
          </tr>
          <tr>
            <td class="py-1">IGV (${igvPct}%):</td>
            <td class="text-right font-semibold text-gray-900 whitespace-nowrap">S/. ${igvMonto.toFixed(2)}</td>
          </tr>
        </table>
        <div class="border-t-2 border-black mt-2 pt-2 flex justify-between items-center">
          <span class="font-black text-xs text-gray-900 uppercase tracking-widest">TOTAL</span>
          <span class="font-black text-[14px] text-green-700 whitespace-nowrap">S/. ${total.toFixed(2)}</span>
        </div>
      </div>
    </div>

    <!-- Footer Area -->
    <div class="mt-auto pt-6 flex border-t border-gray-900 items-end justify-between break-inside-avoid w-full">
      <div class="w-[70%] pr-4 text-[8.5px] text-gray-600 text-justify leading-snug">
        <p class="font-bold text-gray-900 mb-0.5 uppercase tracking-wide">Términos y Condiciones:</p>
        <p>1. Esta proforma tiene una validez de 15 días calendario a partir de su emisión.</p>
        <p>2. Precios en Soles (PEN), sujetos a variación sin previo aviso cumplido el plazo.</p>
        <p>3. Documento exclusivamente informartivo sin validez fiscal. Para facturar confirme su pedido.</p>
      </div>
      <div class="w-[30%] flex justify-end">
        <div class="flex flex-col items-center justify-center p-2 rounded-lg border border-gray-300">
          <div class="text-[9px] font-bold text-gray-800 mb-1 uppercase tracking-tight">Escanear Pago</div>
          <div class="flex items-center">
              ${qrTag || '<div class="text-gray-400 italic text-[9px] py-4 text-center">Sin QR</div>'}
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
};

const StepPago = ({
  saleData,
  cart,
  onBack,
  onSaleSaved,
  onResetSale,
  theme,
  pageBg,
  seriesList = [],
  activeCaja = null,
  crmPreloadInfo = null,
}) => {
  const ds = useDS();
  const { can } = usePermission();
  const {
    registrarVenta,
    registrarCobroVentaPOS,
    cuentasFinancieras,
    cuentasFinancierasPos,
    emitirVentaApi,
    refreshFinanzas,
    assertCanOperatePOS,
  } = useFinanzas();
  const apiMode = isApiEnabled();
  const posAccounts = apiMode ? (cuentasFinancierasPos || cuentasFinancieras) : cuentasFinancieras;
  const [submittingSale, setSubmittingSale] = useState(false);
  const [usarPagoMixto, setUsarPagoMixto] = useState(false);
  const [segundoMetodoId, setSegundoMetodoId] = useState('');
  const [segundoMonto, setSegundoMonto] = useState('');
  const [segundaReferencia, setSegundaReferencia] = useState('');
  const [saleError, setSaleError] = useState('');
  const savedRef = useRef(false);
  const navigate = useNavigate();
  const { productos, servicios, lotes, almacenes, bulkUpdateStock, addKardexMovimiento, refreshData } = useInventario();
  const { empresa, metodosPago } = useEmpresa();
  const { user } = useAuth();

  const [selectedMethod, setSelectedMethod] = useState(null);
  const [referenciaPago, setReferenciaPago] = useState('');
  const posMetodos = metodosPago.filter((m) => m.disponible_en_pos !== false);
  const selectedMetodoObj = posMetodos.find((m) => String(m.id) === String(selectedMethod)) || null;

  const findMetodoByAdelantoLabel = (label, metodoId = null) => {
    if (metodoId) {
      const byId = metodosPago.find((m) => String(m.id) === String(metodoId));
      if (byId) return byId;
    }
    const key = ADELANTO_METHOD_TO_KEY[label] || String(label || '').trim().toLowerCase();
    return (
      metodosPago.find((m) => String(m.id) === String(key)) ||
      metodosPago.find((m) => m.tipo === key) ||
      metodosPago.find((m) => m.nombre.toLowerCase() === String(label || '').trim().toLowerCase()) ||
      null
    );
  };
  const [showQrModal, setShowQrModal]   = useState(false);
  const [ticketGenerated, setTicketGenerated] = useState(false);
  const [showPhoneModal, setShowPhoneModal]   = useState(false);
  const [phone, setPhone] = useState('');
  const [warnNoTicket, setWarnNoTicket] = useState(false);
  const [montoRecibido, setMontoRecibido] = useState('');
  // Guard: ensures comprobante is saved only once per sale
  const saleIdRef = useRef(null);
  const getSaleId = () => {
    if (!saleIdRef.current) saleIdRef.current = genSaleId(saleData?.saleType || 'Ticket');
    return saleIdRef.current;
  };

  const creditSummary = calculateCreditSummary(
    saleData?.total || 0,
    saleData?.condicion_pago === 'CREDITO' ? Number(saleData?.adelanto_monto || 0) : 0
  );

  const handleDupPantalla = () => {
    const popup = window.open('', '_blank', 'width=600,height=700');
    if (popup) {
      const qrSrc =
        resolveQrForPaymentMethod(selectedMetodoObj, saleData?.sucursalId) ||
        metodosPago
          .filter(m => m.tipo === 'digital' || ['YAPE', 'PLIN'].includes(m.codigo))
          .map(m => resolveQrForPaymentMethod(m, saleData?.sucursalId))
          .find(Boolean) ||
        '';
      const totalVal = (saleData?.total || 0).toFixed(2);
      const razonSocial = empresa?.razonSocial || 'ERSOFT';

      const htmlContent = `
        <!DOCTYPE html>
        <html lang="es">
        <head>
          <meta charset="UTF-8">
          <title>Pago QR - ${razonSocial}</title>
          <style>
            body {
              font-family: 'Inter', system-ui, -apple-system, sans-serif;
              background: #0f172a;
              color: #f8fafc;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              min-height: 100vh;
              margin: 0;
              padding: 20px;
              box-sizing: border-box;
            }
            .card {
              background: #1e293b;
              border-radius: 24px;
              padding: 32px;
              box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.3), 0 8px 10px -6px rgb(0 0 0 / 0.3);
              text-align: center;
              max-width: 400px;
              width: 100%;
              border: 1px solid #334155;
            }
            .title {
              font-size: 20px;
              font-weight: 800;
              margin-bottom: 8px;
              color: #fbbf24;
              text-transform: uppercase;
              letter-spacing: 0.05em;
            }
            .subtitle {
              font-size: 14px;
              color: #94a3b8;
              margin-bottom: 24px;
            }
            .qr-container {
              background: #ffffff;
              border-radius: 16px;
              padding: 16px;
              margin: 0 auto 24px;
              width: 256px;
              height: 256px;
              display: flex;
              align-items: center;
              justify-content: center;
              box-shadow: inset 0 2px 4px 0 rgb(0 0 0 / 0.06);
            }
            .qr-img {
              max-width: 100%;
              max-height: 100%;
              object-fit: contain;
            }
            .amount-label {
              font-size: 14px;
              color: #94a3b8;
              text-transform: uppercase;
              font-weight: 600;
              margin-bottom: 4px;
            }
            .amount-val {
              font-size: 32px;
              font-weight: 900;
              color: #f8fafc;
              margin-bottom: 24px;
            }
            .badges {
              display: flex;
              justify-content: center;
              gap: 16px;
            }
            .badge {
              font-weight: 900;
              padding: 8px 16px;
              border-radius: 12px;
              font-size: 14px;
              text-transform: uppercase;
            }
            .yape {
              background: #7022f3;
              color: #ffffff;
            }
            .plin {
              background: #00c896;
              color: #ffffff;
            }
            .no-qr {
              color: #64748b;
              font-size: 14px;
              font-style: italic;
            }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="title">${razonSocial}</div>
            <div class="subtitle">Escanea el código para realizar tu pago</div>
            <div class="qr-container">
              ${qrSrc ? `<img class="qr-img" src="${qrSrc}" alt="QR Pago" />` : '<div class="no-qr">Sin código QR disponible</div>'}
            </div>
            <div class="amount-label">Monto a pagar</div>
            <div class="amount-val">S/. ${totalVal}</div>
            <div class="badges">
              <span class="badge yape">Yape</span>
              <span class="badge plin">Plin</span>
            </div>
          </div>
        </body>
        </html>
      `;
      popup.document.write(htmlContent);
      popup.document.close();
    }
  };

  // Supports both direct products/services and variant child items (via parentProductId)
  const findCatalogItem = (item) => {
    const isService = item._type === 'Servicio';
    const list = isService ? servicios : productos;
    const lookupId = item.parentProductId ?? item.id;
    const byId = list.find(p => String(p.id) === String(lookupId));
    if (byId) return byId;
    const targetName = (item.nombreBase || item.nombre || '').trim().toLowerCase();
    return list.find(p => p.nombre?.trim().toLowerCase() === targetName && (
      isService
        ? String(p.sucursalId || '1') === String(saleData.sucursalId)
        : String(almacenes.find(a => String(a.id) === String(lotes.find(l => String(l.id) === String(p.loteId))?.almacenId))?.sucursalId) === String(saleData.sucursalId)
    ));
  };

  // Feature 4 helper: Persist credit advance (adelanto) into active Caja session or chosen financial account and update CxC
  const applyCreditAdvanceAndCxC = (saleId, totalVal) => {
    if (saleData?.condicion_pago !== 'CREDITO') return;
    const { adelantoPagadoHoy, saldoPendienteCredito, estadoCuenta } = calculateCreditSummary(
      totalVal,
      Number(saleData?.adelanto_monto || 0)
    );
    const metodoAdelanto = saleData?.adelanto_metodo || 'Efectivo';
    const metodoAdelantoCfg = findMetodoByAdelantoLabel(metodoAdelanto, saleData?.adelanto_metodo_id);
    const isAdelantoEfectivo =
      saleData?.adelanto_es_efectivo !== undefined && saleData?.adelanto_es_efectivo !== null
        ? Boolean(saleData.adelanto_es_efectivo)
        : Boolean(
            !metodoAdelantoCfg
            || metodoAdelantoCfg.es_efectivo
            || metodoAdelantoCfg.modo_enrutamiento === 'CAJA_TURNO_ACTIVA'
            || metodoAdelanto === 'Efectivo',
          );

    const availablePosAccounts = getAvailablePosAccounts(cuentasFinancieras, saleData?.sucursalId || '1');
    const explicitCuentaId =
      saleData?.adelanto_cuenta_id
      || saleData?.cuenta_destino_id
      || saleData?.pagos?.[0]?.cuenta_id
      || null;
    const cuentaAdelanto = isAdelantoEfectivo
      ? null
      : (explicitCuentaId
          ? availablePosAccounts.find((c) => String(c.id) === String(explicitCuentaId)) || null
          : null)
        || resolveAccountForPaymentMethod(metodoAdelantoCfg, saleData?.sucursalId, cuentasFinancieras);

    // 1. Update Cuenta por Cobrar in ersoft_cuentas_cobrar_pagar so it reflects ONLY the pending balance
    //    and state PARCIAL (if adelanto > 0) or PENDIENTE (if adelanto === 0)
    try {
      const rawCuentas = JSON.parse(localStorage.getItem('ersoft_cuentas_cobrar_pagar') || '[]');
      const nowIso = new Date().toISOString();
      const updatedCuentas = rawCuentas.map(c => {
        if (String(c.comprobante_referencia) !== String(saleId)) return c;
        const abonoInicial = adelantoPagadoHoy > 0
          ? [{
              abono_id: `abn-init-${Date.now()}`,
              fecha: nowIso,
              monto: adelantoPagadoHoy,
              metodo_pago: metodoAdelanto,
              destino_fondos: isAdelantoEfectivo ? 'CAJA_ACTIVA' : 'CUENTA_FINANCIERA',
              cuenta_financiera_id: cuentaAdelanto?.id || null,
              tipo: 'ADELANTO_INICIAL',
              registrado_por: user?.name || user?.username || 'Cajero POS',
            }]
          : [];
        return {
          ...c,
          monto_total: Number(totalVal.toFixed(2)),
          monto_pagado: adelantoPagadoHoy,
          saldo_pendiente: saldoPendienteCredito,
          estado: estadoCuenta,
          abonos: abonoInicial,
        };
      });
      localStorage.setItem('ersoft_cuentas_cobrar_pagar', JSON.stringify(updatedCuentas));
    } catch (e) {
      console.error('Error actualizando Cuenta por Cobrar con adelanto:', e);
    }

    // 2. If adelantoPagadoHoy > 0, add it to the active Caja session summary and route non-cash to chosen financial account
    if (adelantoPagadoHoy > 0) {
      const metodoTipo = isAdelantoEfectivo
        ? 'cash'
        : (saleData?.adelanto_metodo_tipo || metodoAdelantoCfg?.tipo || '');
      try {
        const rawSesiones = JSON.parse(localStorage.getItem('ersoft_caja_sesiones') || '[]');
        const updatedSesiones = rawSesiones.map(s => {
          const isOpen = ['ABIERTA', 'Abierto'].includes(String(s.estado || ''));
          if (!isOpen || String(s.sucursalId || '1') !== String(saleData.sucursalId || '1')) return s;

          const nextSession = { ...s };
          if (isAdelantoEfectivo || metodoTipo === 'cash') {
            nextSession.efectivoVentas = Number(((Number(s.efectivoVentas) || 0) + adelantoPagadoHoy).toFixed(2));
          } else if (metodoTipo === 'digital' || metodoAdelanto === 'Yape/Plin') {
            nextSession.yapePlinVentas = Number(((Number(s.yapePlinVentas) || 0) + adelantoPagadoHoy).toFixed(2));
          } else if (metodoTipo === 'pos' || metodoAdelanto === 'Tarjeta') {
            nextSession.tarjetaVentas = Number(((Number(s.tarjetaVentas) || 0) + adelantoPagadoHoy).toFixed(2));
          } else if (metodoTipo === 'bank' || metodoAdelanto === 'Transferencia') {
            nextSession.transferenciaVentas = Number(((Number(s.transferenciaVentas) || 0) + adelantoPagadoHoy).toFixed(2));
          }

          const ingresosPorMetodo = { ...(s.ingresosPorMetodo || {}) };
          ingresosPorMetodo[metodoAdelanto] = Number(((Number(ingresosPorMetodo[metodoAdelanto]) || 0) + adelantoPagadoHoy).toFixed(2));
          nextSession.ingresosPorMetodo = ingresosPorMetodo;

          const movimientosCaja = Array.isArray(s.movimientosCaja) ? [...s.movimientosCaja] : [];
          movimientosCaja.push({
            id: `mov-adelanto-${Date.now()}`,
            fecha: new Date().toISOString(),
            tipo: 'INGRESO_ADELANTO_CREDITO',
            comprobanteId: saleId,
            metodoPago: metodoAdelanto,
            cuentaFinancieraId: cuentaAdelanto?.id || null,
            monto: adelantoPagadoHoy,
            glosa: `Adelanto de venta a crédito ${saleId} (${metodoAdelanto})`,
          });
          nextSession.movimientosCaja = movimientosCaja;

          return nextSession;
        });
        localStorage.setItem('ersoft_caja_sesiones', JSON.stringify(updatedSesiones));
      } catch (e) {
        console.error('Error sumando adelanto a sesión de Caja:', e);
      }

      // 3. RN-07: Solo métodos NO-efectivo generan movimiento en Tesorería en la cuenta financiera elegida
      if (!isAdelantoEfectivo && cuentaAdelanto) {
        try {
          registrarCobroVentaPOS({
            cuenta_id: cuentaAdelanto.id,
            monto: adelantoPagadoHoy,
            referencia_documento: saleId,
            sucursal_id: saleData.sucursalId,
            concepto: `Adelanto de venta a crédito ${saleId} (${metodoAdelantoCfg?.nombre || metodoAdelanto})`,
          });
        } catch (e) {
          console.error('Error enrutando adelanto a cuenta financiera:', e);
        }
      }
    }

    if (typeof refreshFinanzas === 'function') {
      refreshFinanzas();
    }
  };

  const saveComprobante = async () => {
    if (savedRef.current) return true;
    const hasSellPerm = saleData.condicion_pago === 'CREDITO'
      ? can('ventas_pos', 'VENDER_CREDITO')
      : can('ventas_pos', 'VENDER_CONTADO');
    if (!hasSellPerm) { setSaleError('No tienes permiso para emitir ventas.'); return false; }
    if (apiMode) return saveComprobanteApi();
    try { assertCanOperatePOS(saleData.sucursalId); } catch (error) { setSaleError(error.message); return false; }
    const validation = validateSale(saleData, empresa.modo_facturacion || 'INTERNO_PRE_FORMALIZACION');
    if (validation) { setSaleError(validation); return false; }
    const required = new Map();
    const requiredVariants = new Map();
    for (const { item, qty } of cart) {
      const isService = item._type === 'Servicio';
      const found = findCatalogItem(item);
      if (!found && item._fromCRM) {
        if (!(qty > 0) || String(item._crmSucursalId || saleData.sucursalId) !== String(saleData.sucursalId)) {
          setSaleError(`Revisa el ítem ${item.nombre}: no corresponde al catálogo de esta sucursal.`); return false;
        }
        continue;
      }
      const lot = lotes.find(l => String(l.id) === String(found?.loteId));
      const warehouse = almacenes.find(a => String(a.id) === String(lot?.almacenId));
      const branch = isService ? found?.sucursalId || '1' : warehouse?.sucursalId;
      if (!found || String(branch) !== String(saleData.sucursalId) || !(qty > 0)) {
        setSaleError(`Revisa el ítem ${item.nombre}: no corresponde al catálogo de esta sucursal.`); return false;
      }
      if (!isService) {
        const needed = Number(((required.get(found.id) || 0) + qty).toFixed(3));
        required.set(found.id, needed);
        if (needed > Number(found.stock || 0)) { setSaleError(`Stock insuficiente: ${item.nombre}.`); return false; }
        if (item.varianteId && Array.isArray(found.variantes)) {
          const targetVar = found.variantes.find(v => String(v.id) === String(item.varianteId));
          const varNeeded = Number(((requiredVariants.get(item.varianteId) || 0) + qty).toFixed(3));
          requiredVariants.set(item.varianteId, varNeeded);
          if (!targetVar || targetVar.activo === false || varNeeded > Number(targetVar.stock || 0)) {
            setSaleError(`Stock insuficiente o variante inactiva: ${item.nombre}.`); return false;
          }
        }
      }
    }
    if (!cart.length) { setSaleError('El carrito está vacío.'); return false; }
    if (saleData.condicion_pago !== 'CREDITO') {
      if (!selectedMetodoObj || selectedMetodoObj.activo === false) {
        setSaleError('Selecciona un medio de pago habilitado.'); return false;
      }
      if (selectedMetodoObj.es_efectivo && Number(montoRecibido) < saleData.total) {
        setSaleError('Completa el monto en efectivo recibido.'); return false;
      }
      if (!selectedMetodoObj.es_efectivo && selectedMetodoObj.requiere_referencia && !referenciaPago.trim()) {
        setSaleError(`Ingresa el N° de operación requerido para ${selectedMetodoObj.nombre}.`); return false;
      }
    }
    const saleId = getSaleId();
    const [serieStr, numStr] = String(saleId).split('-');
    const igvPct = Number(empresa?.igv) || 18;
    const totalVal = Number((saleData?.total || 0).toFixed(2));
    const opGravadaVal = Number((totalVal / (1 + (igvPct / 100))).toFixed(2));
    const igvMontoVal = Number((totalVal - opGravadaVal).toFixed(2));
    const effectiveMode = normalizeBillingMode(empresa?.modo_facturacion);
    const resolvedSaleType = saleData?.saleType || 'Ticket';
    const comprobanteExterno =
      effectiveMode === 'HIBRIDO_MANUAL_SOL' && ['Boleta', 'Factura'].includes(resolvedSaleType)
        ? (String(saleData?.comprobante_externo_sunat || '').trim().toUpperCase() || null)
        : null;
    const canalEmision = resolveCanalEmision(resolvedSaleType, effectiveMode);
    const estadoSunat = resolveInitialSunatStatus(resolvedSaleType, effectiveMode, comprobanteExterno);

    const record = {
      id: saleId,
      serie: serieStr || 'NV01',
      numero: Number(numStr) || 1,
      tipo: resolvedSaleType,
      tipo_de_comprobante: NUBEFACT_TIPO_COMPROBANTE[resolvedSaleType] || null,
      cliente_tipo_de_documento: resolveNubefactClientDocType(saleData?.client),
      formato_de_pdf: ['TICKET', 'A4', 'A5'].includes(empresa?.formato_de_pdf) ? empresa.formato_de_pdf : 'TICKET',
      enviar_automaticamente_a_la_sunat: Boolean(empresa?.enviar_automaticamente_a_la_sunat ?? true),
      enviar_automaticamente_al_cliente: Boolean(empresa?.enviar_automaticamente_al_cliente ?? false),
      canal_emision: canalEmision,
      comprobante_externo_sunat: comprobanteExterno,
      estado_sunat: estadoSunat,
      aceptada_por_sunat: false,
      enlace: null,
      enlace_del_pdf: null,
      enlace_del_xml: null,
      enlace_del_cdr: null,
      codigo_hash: null,
      cadena_para_codigo_qr: null,
      sunat_responsecode: null,
      sunat_description:
        estadoSunat === 'NO_APLICA'
          ? 'Comprobante interno pre-formalización (NV01)'
          : estadoSunat === 'EMITIDO_MANUAL_SOL'
            ? `Emitido en SUNAT Portal SOL (${comprobanteExterno})`
            : estadoSunat === 'PENDIENTE_SOL'
              ? 'Pendiente de vincular N° comprobante SUNAT Portal SOL'
              : null,
      fecha: new Date().toISOString(),
      estado: 'Activo',
      sucursalId: saleData.sucursalId,
      condicion_pago: saleData.condicion_pago,
      fecha_vencimiento: saleData.fecha_vencimiento,
      venta_al_credito: saleData.condicion_pago === 'CREDITO' ? (saleData.venta_al_credito || []) : [],
      adelanto_monto: saleData.condicion_pago === 'CREDITO' ? creditSummary.adelantoPagadoHoy : 0,
      adelanto_metodo: saleData.condicion_pago === 'CREDITO' && creditSummary.adelantoPagadoHoy > 0 ? (saleData.adelanto_metodo || 'Efectivo') : null,
      adelanto_metodo_id: saleData.condicion_pago === 'CREDITO' && creditSummary.adelantoPagadoHoy > 0 ? (saleData.adelanto_metodo_id || null) : null,
      adelanto_cuenta_id: saleData.condicion_pago === 'CREDITO' && creditSummary.adelantoPagadoHoy > 0 ? (saleData.adelanto_cuenta_id || null) : null,
      cuenta_destino_id: saleData.condicion_pago === 'CREDITO' && creditSummary.adelantoPagadoHoy > 0 ? (saleData.cuenta_destino_id || saleData.adelanto_cuenta_id || null) : null,
      pagos: saleData.condicion_pago === 'CREDITO' ? (saleData.pagos || []) : [],
      saldo_pendiente: saleData.condicion_pago === 'CREDITO' ? creditSummary.saldoPendienteCredito : 0,
      modo_facturacion: effectiveMode,
      cliente: saleData?.client || null,
      vendedor: user?.name || user?.username || 'Vendedor',
      items: cart.map(({ item, qty }) => {
        const found = findCatalogItem(item);
        return {
          id: found?.id ?? item.id,
          varianteId: item.varianteId || null,
          varianteTalla: item.varianteTalla || null,
          varianteColor: item.varianteColor || null,
          varianteDesc: item.varianteDesc || null,
          nombre: item.nombre,
          precio: parseFloat(item.precio || 0),
          qty,
          unidad_medida: getUnitLabel(item),
          unidad_de_medida: getNubefactUnitCode(item),
          tipo_de_igv: 1,
          permite_decimales: allowsDecimals(item),
          subtotal: calcExactSubtotal(qty, item.precio),
          _type: item._type,
          tipo: item._type,
          costo: Number(found?.costo ?? item.costo ?? 0),
        };
      }),
      total: totalVal,
      subtotal: saleData?.subtotal || 0,
      discount: saleData?.discount || 0,
      discountAmt: saleData?.discountAmt || 0,
      opGravada: opGravadaVal,
      igvMonto: igvMontoVal,
      igvRate: igvPct,
      metodoPago: saleData.condicion_pago === 'CREDITO' ? 'credit' : (selectedMetodoObj?.tipo || selectedMethod),
      metodo_pago_id: saleData.condicion_pago === 'CREDITO' ? 'credit' : selectedMethod,
      referencia_pago: saleData.condicion_pago === 'CREDITO' ? null : (referenciaPago.trim() || null),
      empresa: empresa ? {
        razonSocial: empresa.razonSocial,
        tipoDocumento: empresa.tipoDocumento,
        ruc: empresa.ruc,
        direccion: empresa.direccion,
        telefono: empresa.telefono,
        pieFactura: empresa.pieFactura,
        formato_de_pdf: empresa.formato_de_pdf || 'TICKET',
        logoPath: empresa.logoPath || null,
      } : null,
    };
    try {
      const created = registrarVenta(record);
      if (created) {
        if (saleData.condicion_pago === 'CREDITO') {
          applyCreditAdvanceAndCxC(saleId, totalVal);
        } else if (typeof refreshFinanzas === 'function') {
          const metodoTipo = selectedMetodoObj?.tipo || selectedMethod;
          // Sync sale to active Caja session summary
          try {
            const rawSesiones = JSON.parse(localStorage.getItem('ersoft_caja_sesiones') || '[]');
            const updatedSesiones = rawSesiones.map(s => {
              const isOpen = ['ABIERTA', 'Abierto'].includes(String(s.estado || ''));
              if (!isOpen || String(s.sucursalId || '1') !== String(saleData.sucursalId || '1')) return s;
              const nextSession = { ...s };
              if (metodoTipo === 'cash') {
                nextSession.efectivoVentas = Number(((Number(s.efectivoVentas) || 0) + totalVal).toFixed(2));
              } else if (metodoTipo === 'digital') {
                nextSession.yapePlinVentas = Number(((Number(s.yapePlinVentas) || 0) + totalVal).toFixed(2));
              } else if (metodoTipo === 'pos') {
                nextSession.tarjetaVentas = Number(((Number(s.tarjetaVentas) || 0) + totalVal).toFixed(2));
              } else if (metodoTipo === 'bank') {
                nextSession.transferenciaVentas = Number(((Number(s.transferenciaVentas) || 0) + totalVal).toFixed(2));
              }
              return nextSession;
            });
            localStorage.setItem('ersoft_caja_sesiones', JSON.stringify(updatedSesiones));
          } catch {
            // ignore storage errors
          }

          // Enrutamiento automático a cuenta financiera (solo métodos no-efectivo; EFECTIVO entra a Caja y se consolida al cierre)
          const cuentaDestino = resolveAccountForPaymentMethod(
            selectedMetodoObj,
            saleData.sucursalId,
            cuentasFinancieras,
          );
          if (cuentaDestino) {
            const refClean = referenciaPago.trim();
            registrarCobroVentaPOS({
              cuenta_id: cuentaDestino.id,
              monto: totalVal,
              referencia_documento: saleId,
              sucursal_id: saleData.sucursalId,
              concepto: `Venta POS ${saleId} (${selectedMetodoObj?.nombre || selectedMethod})${refClean ? ` · Op. ${refClean}` : ''}`,
            });
          }

          refreshFinanzas();
        }
        deductStock(saleId);
      }
      savedRef.current = true;
      clearPosDraft();
      if (typeof onSaleSaved === 'function') {
        onSaleSaved();
      }
      return true;
    } catch (error) { setSaleError(error.message); return false; }
  };

  const text  = theme === 'dark' ? 'text-white'     : 'text-gray-900';
  const subTx = theme === 'dark' ? 'text-gray-400'  : 'text-gray-500';
  const cardIdle = theme === 'dark'
    ? 'border-gray-600 bg-gray-800 hover:border-gray-400'
    : 'border-gray-300 bg-white hover:border-gray-500';

  /* ── helpers: deduct stock (supports variants, decimals, ventas_acumuladas, and RN-05 Kardex) ── */
  const deductStock = (saleId) => {
    try {
      const savedProds = JSON.parse(localStorage.getItem('ersoft_productos') || '[]');
      const savedServs = JSON.parse(localStorage.getItem('ersoft_servicios') || '[]');
      let prodsModified = false;
      let servsModified = false;

      cart.forEach(({ item, qty }) => {
        const isService = item._type === 'Servicio';
        const found = findCatalogItem(item);
        if (!found) return;

        if (isService) {
          // RN-05: SERVICIO never touches kardex_movimiento or stock, only increments ventas_acumuladas
          const idx = savedServs.findIndex(s => String(s.id) === String(found.id));
          if (idx !== -1) {
            savedServs[idx] = {
              ...savedServs[idx],
              ventas_acumuladas: Number(((Number(savedServs[idx].ventas_acumuladas) || 0) + Number(qty || 0)).toFixed(3)),
            };
            servsModified = true;
          }
        } else {
          const idx = savedProds.findIndex(p => String(p.id) === String(found.id));
          if (idx !== -1) {
            const currentProd = savedProds[idx];
            const prevStock = Number(currentProd.stock || 0);
            const nextStock = Math.max(0, Number((prevStock - Number(qty || 0)).toFixed(3)));
            let nextVariantes = currentProd.variantes;
            if (item.varianteId && Array.isArray(currentProd.variantes)) {
              nextVariantes = currentProd.variantes.map(v => {
                if (String(v.id) !== String(item.varianteId)) return v;
                const vPrev = Number(v.stock || 0);
                return { ...v, stock: Math.max(0, Number((vPrev - Number(qty || 0)).toFixed(3))) };
              });
            }
            savedProds[idx] = {
              ...currentProd,
              stock: nextStock,
              variantes: nextVariantes,
              ventas_acumuladas: Number(((Number(currentProd.ventas_acumuladas) || 0) + Number(qty || 0)).toFixed(3)),
            };
            prodsModified = true;

            if (typeof addKardexMovimiento === 'function') {
              const lot = lotes.find(l => String(l.id) === String(currentProd.loteId));
              addKardexMovimiento({
                productoId: currentProd.id,
                productoNombre: item.nombre,
                almacenId: lot?.almacenId || '',
                loteId: currentProd.loteId || '',
                sucursalId: saleData?.sucursalId || '1',
                tipoMovimiento: 'VENTA',
                cantidad: Number(qty || 0),
                stockAnterior: prevStock,
                stockResultante: nextStock,
                costoUnitario: Number(currentProd.costo || 0),
                referenciaId: saleId,
                glosa: `Venta POS ${saleId}${item.varianteId ? ` (${item.varianteDesc || (item.varianteTalla ? `Talla ${item.varianteTalla} / ${item.varianteColor}` : 'Variante')})` : ''}`,
              });
            }
          } else {
            bulkUpdateStock([{ id: found.id, delta: -qty }]);
          }
        }
      });

      if (prodsModified) localStorage.setItem('ersoft_productos', JSON.stringify(savedProds));
      if (servsModified) localStorage.setItem('ersoft_servicios', JSON.stringify(savedServs));
      if ((prodsModified || servsModified) && typeof refreshData === 'function') {
        refreshData();
      }
    } catch {
      const changes = cart
        .filter(({ item }) => item._type === 'Producto')
        .map(({ item, qty }) => {
          const found = findCatalogItem(item);
          return found ? { id: found.id, delta: -qty } : null;
        })
        .filter(Boolean);
      if (changes.length > 0) bulkUpdateStock(changes);
    }
  };

  // Total cobrado con el primer método cuando hay pago mixto (CONTADO)
  const segundoMontoNum = usarPagoMixto ? Math.max(0, Number(segundoMonto) || 0) : 0;
  const primerMonto = Number(((saleData?.total || 0) - segundoMontoNum).toFixed(2));
  const segundoMetodoObj = usarPagoMixto
    ? posMetodos.find((m) => String(m.id) === String(segundoMetodoId)) || null
    : null;

  const saveComprobanteApi = async () => {
    if (submittingSale) return false;
    const validation = validateSale(saleData, empresa.modo_facturacion || 'INTERNO_PRE_FORMALIZACION');
    if (validation) { setSaleError(validation); return false; }
    if (!cart.length) { setSaleError('El carrito está vacío.'); return false; }

    const serieObj = resolveSerieComprobanteForSale(seriesList, saleData.sucursalId, saleData.saleType);
    if (!serieObj?.id) {
      setSaleError('No existe una serie activa configurada en la sucursal para este tipo de comprobante.');
      return false;
    }
    const defaultAlmacenId = (almacenes || []).find(
      (a) => String(a.sucursalId ?? a.sucursal_id) === String(saleData.sucursalId),
    )?.id || null;

    const buildPago = (pm, monto, referencia) => ({
      metodo_pago_id: pm.id,
      monto,
      cuenta_financiera_id: pm.es_efectivo
        ? null
        : resolveAccountForPaymentMethod(pm, saleData.sucursalId, posAccounts)?.id || null,
      referencia: referencia || null,
      es_efectivo: Boolean(pm.es_efectivo),
    });

    let pagos = [];
    if (saleData.condicion_pago === 'CREDITO') {
      pagos = (saleData.adelanto_monto || 0) > 0
        ? (saleData.pagos || []).map((p) => {
            const pm = metodosPago.find((m) => String(m.id) === String(p.metodo_pago_id));
            return {
              metodo_pago_id: p.metodo_pago_id,
              monto: p.monto,
              cuenta_financiera_id: p.es_efectivo ? null : (p.cuenta_destino_id || p.cuenta_id || null),
              referencia: p.referencia || null,
              es_efectivo: Boolean(p.es_efectivo ?? pm?.es_efectivo),
            };
          })
        : [];
    } else {
      if (!selectedMetodoObj || selectedMetodoObj.activo === false) {
        setSaleError('Selecciona un medio de pago habilitado.'); return false;
      }
      if (usarPagoMixto) {
        if (!segundoMetodoObj || segundoMetodoObj.id === selectedMetodoObj.id) {
          setSaleError('Selecciona un segundo método de pago distinto.'); return false;
        }
        if (!(segundoMontoNum > 0) || !(primerMonto > 0)) {
          setSaleError('Los montos del pago mixto deben ser mayores a 0 y sumar el total.'); return false;
        }
      }
      if (selectedMetodoObj.es_efectivo && Number(montoRecibido) < primerMonto) {
        setSaleError('Completa el monto en efectivo recibido.'); return false;
      }
      if (!selectedMetodoObj.es_efectivo && selectedMetodoObj.requiere_referencia && !referenciaPago.trim()) {
        setSaleError(`Ingresa el N° de operación requerido para ${selectedMetodoObj.nombre}.`); return false;
      }
      pagos = [buildPago(selectedMetodoObj, usarPagoMixto ? primerMonto : saleData.total, referenciaPago.trim())];
      if (usarPagoMixto && segundoMetodoObj) {
        if (!segundoMetodoObj.es_efectivo && segundoMetodoObj.requiere_referencia && !segundaReferencia.trim()) {
          setSaleError(`Ingresa el N° de operación requerido para ${segundoMetodoObj.nombre}.`); return false;
        }
        pagos.push(buildPago(segundoMetodoObj, segundoMontoNum, segundaReferencia.trim()));
      }
    }

    if (pagos.some((p) => p.es_efectivo) && !isUuid(activeCaja?.id)) {
      setSaleError('Debes tener una caja abierta para registrar pagos en efectivo.');
      return false;
    }
    const pagosApi = pagos.map((p) => ({
      metodo_pago_id: p.metodo_pago_id,
      monto: p.monto,
      cuenta_financiera_id: p.cuenta_financiera_id,
      referencia: p.referencia,
    }));

    setSubmittingSale(true);
    try {
      const createdVenta = await emitirVentaApi({
        sucursal_id: saleData.sucursalId,
        serie_comprobante_id: serieObj.id,
        tipo_comprobante: saleData.saleType,
        cliente_id: isUuid(saleData.client?.id) ? saleData.client.id : null,
        condicion_pago: saleData.condicion_pago,
        caja_sesion_id: isUuid(activeCaja?.id) ? activeCaja.id : null,
        descuento_global: saleData.discountAmt || 0,
        comprobante_externo_sunat: saleData.comprobante_externo_sunat || null,
        oportunidad_origen_id: isUuid(crmPreloadInfo?.oportunidadId) ? crmPreloadInfo.oportunidadId : null,
        default_almacen_id: defaultAlmacenId,
        items: cart,
        pagos: pagosApi,
        cuotas: saleData.condicion_pago === 'CREDITO' ? (saleData.venta_al_credito || []) : [],
      });
      saleIdRef.current = createdVenta?.numero_comprobante || createdVenta?.id || getSaleId();
      savedRef.current = true;
      clearPosDraft();
      if (typeof onSaleSaved === 'function') onSaleSaved();
      return true;
    } catch (error) {
      setSaleError(formatPosApiError(error, 'No se pudo emitir la venta.'));
      return false;
    } finally {
      setSubmittingSale(false);
    }
  };

  const openTicket = async () => {
    if (!(await saveComprobante())) return;
    const saleId = getSaleId();
    const effectiveMethod = saleData?.condicion_pago === 'CREDITO' ? 'credit' : selectedMethod;
    const html = buildTicketHTML(empresa, cart, saleData, effectiveMethod, saleId, user?.name || user?.username || 'Vendedor');
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
    setTicketGenerated(true);
    setWarnNoTicket(false);
    setShowQrModal(false);
  };

  const handleFinalizar = () => {
    if (!ticketGenerated) { setWarnNoTicket(true); return; }
    clearPosDraft();
    if (typeof onResetSale === 'function') {
      onResetSale();
    } else {
      navigate('/ventas/productos', { replace: true });
    }
  };

  const handleSendWhatsApp = async () => {
    if (!phone.trim()) return;
    if (!(await saveComprobante())) return;
    const clientName = saleData?.client ? `${saleData.client.nombre} ${saleData.client.apellidos}` : 'cliente';
    const items = cart.map(({ item, qty }) => `• ${item.nombre} x${qty} ${getUnitLabel(item)} = S/. ${calcExactSubtotal(qty, item.precio).toFixed(2)}`).join('%0A');
    const msg = `*Comprobante de compra - ${empresa?.razonSocial || 'ERSOFT'}*%0AFecha: ${new Date().toLocaleString('es-PE')}%0ACliente: ${clientName}%0A%0A${items}%0A%0A*TOTAL: S/. ${(saleData?.total || 0).toFixed(2)}*%0A%0AGracias por su compra.`;
    window.open(`https://wa.me/${phone.replace(/\D/g,'')}?text=${msg}`, '_blank');
    setShowPhoneModal(false);
    setTicketGenerated(true);
    setWarnNoTicket(false);
  };

  /* ── right panel content ── */
  const renderRightPanel = () => {
    if (ticketGenerated) return (
      <div className="text-center px-8 space-y-6">
        <p className={`text-sm italic ${subTx}`}>Pago confirmado, puedes revisar el ticket en TBF</p>
        <div className="text-5xl">😊</div>
        <button type="button" onClick={handleFinalizar}
          className="w-full py-3 bg-[#1a1a1a] hover:bg-gray-800 text-white font-bold rounded-full tracking-widest text-sm">
          FINALIZAR
        </button>
      </div>
    );
    if (warnNoTicket) return (
      <div className="text-center px-8 space-y-4">
        <p className={`text-sm italic ${subTx}`}>Todavía no se ha generado ningún ticket o comprobante, asegurate de generar comprobante...</p>
        <div className="text-4xl">⚠️</div>
      </div>
    );
    if (!selectedMethod) return (
      <div className="text-center px-8 space-y-4 w-full max-w-xs">
        <p className={`text-sm italic ${subTx}`}>Seleccione un medio de pago y confirme la operación</p>
        <div className="text-4xl opacity-40">🙂</div>
      </div>
    );

    const isSelectedMethodActive = selectedMetodoObj && selectedMetodoObj.activo !== false;
    if (!isSelectedMethodActive) {
      return (
        <div className="text-center px-8 space-y-6 w-full max-w-xs">
          <div className="bg-red-500/10 border border-red-500/30 text-red-500 rounded-2xl p-5 flex flex-col items-center gap-3">
            <span className="text-3xl">⚠️</span>
            <p className="text-sm font-bold uppercase tracking-wider text-red-500">Método de pago inhabilitado</p>
            <p className="text-xs text-red-400">Método de pago inhabilitado globalmente. Por favor, elija un método de pago activo.</p>
          </div>
          <p className={`text-xs ${subTx}`}>Por favor, seleccione un método de pago activo a la izquierda para proceder.</p>
        </div>
      );
    }

    const isCashInsufficient =
      selectedMetodoObj.es_efectivo &&
      (!Number.isFinite(Number(montoRecibido)) || Number(montoRecibido) < (apiMode && usarPagoMixto ? primerMonto : saleData.total));
    const isReferenceMissing =
      !selectedMetodoObj.es_efectivo &&
      Boolean(selectedMetodoObj.requiere_referencia) &&
      !referenciaPago.trim();
    const isEmitDisabled = isCashInsufficient || isReferenceMissing;
    const isDigitalQrMethod = ['YAPE', 'PLIN'].includes(selectedMetodoObj.codigo) || selectedMetodoObj.tipo === 'digital';

    return (
      <div className="text-center px-8 space-y-4 w-full max-w-sm">
        <p className={`text-sm italic text-center ${subTx}`}>
          {isReferenceMissing
            ? `Ingresa el N° de operación para confirmar el cobro con ${selectedMetodoObj.nombre}`
            : 'Verifica que el pago se haya completado y se haya generado el comprobante o ticket'}
        </p>
        <div className="text-3xl">👀</div>
        <div className="space-y-2.5">
          {isDigitalQrMethod ? (
            <button
              type="button"
              disabled={isEmitDisabled}
              onClick={() => setShowQrModal(true)}
              className={`w-full py-3 font-bold rounded-full tracking-widest text-sm transition-colors ${
                isEmitDisabled
                  ? 'bg-gray-400 text-gray-200 cursor-not-allowed'
                  : 'bg-[#1a1a1a] hover:bg-gray-800 text-white'
              }`}
            >
              GENERAR CODIGO QR
            </button>
          ) : (
            <button
              type="button"
              onClick={openTicket}
              disabled={isEmitDisabled}
              className={`w-full py-3 font-bold rounded-full tracking-widest text-sm transition-colors ${
                isEmitDisabled
                  ? 'bg-gray-400 text-gray-200 cursor-not-allowed'
                  : 'bg-[#1a1a1a] hover:bg-gray-800 text-white'
              }`}
            >
              GENERAR TICKET
            </button>
          )}
        </div>
      </div>
    );
  };

  const adelantoIsCashDisplay =
    saleData?.adelanto_es_efectivo !== undefined && saleData?.adelanto_es_efectivo !== null
      ? Boolean(saleData.adelanto_es_efectivo)
      : (saleData?.adelanto_metodo || 'Efectivo') === 'Efectivo';

  return (
    <div className={`flex flex-col flex-1 -m-6 ${pageBg}`}>
      <PageHeader onBack={() => navigate('/principal')} />
      {saleError && <p role="alert" className="px-8 py-3 text-sm text-red-400">{saleError}</p>}

      {saleData.condicion_pago === 'CREDITO' && (
        <Card className={`m-6 space-y-4 ${ds.text}`}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <p className="font-bold text-base">Venta a Crédito · Vence: {saleData.fecha_vencimiento}</p>
              <p className={`text-sm ${ds.muted}`}>
                {creditSummary.adelantoPagadoHoy > 0
                  ? adelantoIsCashDisplay
                    ? `El adelanto de S/ ${creditSummary.adelantoPagadoHoy.toFixed(2)} (${saleData.adelanto_metodo || 'Efectivo'}) ingresará hoy a la Caja activa del turno y se creará una Cuenta por Cobrar en estado PARCIAL por S/ ${creditSummary.saldoPendienteCredito.toFixed(2)}.`
                    : `El adelanto de S/ ${creditSummary.adelantoPagadoHoy.toFixed(2)} (${saleData.adelanto_metodo}) se abonará en ${saleData.adelanto_cuenta_nombre || 'la cuenta financiera seleccionada'} y se creará una Cuenta por Cobrar en estado PARCIAL por S/ ${creditSummary.saldoPendienteCredito.toFixed(2)}.`
                  : 'Se registrará una Cuenta por Cobrar en estado PENDIENTE por el saldo total. El cobro se registra posteriormente en Rendiciones.'}
              </p>
            </div>
            <Badge color={creditSummary.adelantoPagadoHoy > 0 ? 'amber' : 'blue'}>
              Estado CxC: {creditSummary.estadoCuenta}
            </Badge>
          </div>

          {/* Resumen de Facturación al Crédito + Cuotas Nubefact */}
          <div className={`p-4 rounded-xl border text-sm space-y-2 ${ds.cardFlat}`}>
            <div className="flex justify-between">
              <span className={ds.muted}>Total Comprobante:</span>
              <span className="font-bold">S/. {creditSummary.totalComprobante.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-emerald-500 font-semibold">
                Adelanto Pagado Hoy ({adelantoIsCashDisplay
                  ? `Caja activa${creditSummary.adelantoPagadoHoy > 0 ? ` · ${saleData.adelanto_metodo || 'Efectivo'}` : ''}`
                  : `${saleData.adelanto_cuenta_nombre || 'Cuenta Financiera'}${creditSummary.adelantoPagadoHoy > 0 ? ` · ${saleData.adelanto_metodo}` : ''}`}):
              </span>
              <span className="font-bold text-emerald-500">S/. {creditSummary.adelantoPagadoHoy.toFixed(2)}</span>
            </div>
            <div className="flex justify-between border-t pt-2 border-dashed border-slate-500/40">
              <span className="text-amber-500 font-bold">Saldo Pendiente a Crédito (va a Cuentas por Cobrar):</span>
              <span className="font-extrabold text-amber-500">S/. {creditSummary.saldoPendienteCredito.toFixed(2)}</span>
            </div>
            {Array.isArray(saleData.venta_al_credito) && saleData.venta_al_credito.length > 0 && (
              <div className={`pt-2 border-t ${ds.divider} space-y-1`}>
                <p className={`text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Cuotas Programadas (venta_al_credito · {saleData.venta_al_credito.length})
                </p>
                {saleData.venta_al_credito.map(c => (
                  <div key={c.cuota} className="flex justify-between text-xs">
                    <span>Cuota #{c.cuota} · Vence {c.fecha_de_pago}</span>
                    <span className="font-bold">S/. {Number(c.importe || 0).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Btn type="button" disabled={ticketGenerated} onClick={openTicket}>
              {ticketGenerated ? 'Cuenta por cobrar registrada' : 'Confirmar venta a crédito'}
            </Btn>
            {ticketGenerated && <Btn type="button" variant="secondary" onClick={handleFinalizar}>Finalizar</Btn>}
            {!ticketGenerated && <Btn type="button" variant="ghost" onClick={onBack}>Volver a datos del cliente</Btn>}
          </div>
        </Card>
      )}

      {/* Body */}
      <div className={saleData.condicion_pago === 'CREDITO' ? 'hidden' : 'flex flex-1 overflow-hidden'}>
        {/* Left: Payment method cards */}
        <div className="flex-1 flex flex-col gap-3 px-8 py-6 max-w-lg overflow-y-auto">
          {posMetodos.map((pm) => {
            const isActive = pm.activo !== false;
            const isSelected = String(selectedMethod) === String(pm.id);
            const cuentaResuelta = resolveAccountForPaymentMethod(
              pm,
              saleData.sucursalId,
              posAccounts,
            );
            const isDigitalCard = ['YAPE', 'PLIN'].includes(pm.codigo) || pm.tipo === 'digital';
            return (
              <div key={pm.id} className="w-full">
                <button
                  type="button"
                  disabled={ticketGenerated}
                  onClick={() => {
                    setSelectedMethod(pm.id);
                    setReferenciaPago('');
                    setSaleError('');
                    setWarnNoTicket(false);
                  }}
                  className={`w-full flex flex-col px-6 py-4 border-2 rounded-xl transition-all text-left relative
                    ${isSelected
                      ? (isActive ? 'border-yellow-500 bg-yellow-500/5' : 'border-red-500 bg-red-500/5')
                      : (isActive ? cardIdle : 'border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-850/40 opacity-60')}
                  `}
                >
                  <div className="flex justify-between items-center w-full gap-2">
                    <p className={`font-bold italic text-base ${text}`}>{pm.nombre}</p>
                    {!isActive ? (
                      <span className="text-[10px] bg-red-500/10 text-red-500 border border-red-500/30 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        Inhabilitado
                      </span>
                    ) : (
                      <Badge color={pm.es_efectivo ? 'green' : cuentaResuelta ? 'teal' : 'amber'} size="sm">
                        {pm.es_efectivo
                          ? 'Caja activa'
                          : cuentaResuelta
                            ? cuentaResuelta.nombre
                            : 'Sin cuenta'}
                      </Badge>
                    )}
                  </div>
                  {isDigitalCard && (
                    <div className="flex items-center flex-wrap gap-3 mt-2.5">
                      <span className="px-2 py-1 rounded-lg font-black text-sm" style={{background:'#7022f3',color:'#fff'}}>S/ yape</span>
                      <span className="px-2 py-1 rounded-full font-black text-sm" style={{background:'#00c896',color:'#fff'}}>plin</span>
                      <span className="px-2 py-1 rounded-sm font-black text-sm" style={{background:'#f04e37',color:'#fff'}}>izipay</span>
                    </div>
                  )}
                  {!isDigitalCard && pm.tipo === 'bank' && <span className="text-2xl mt-2">📱</span>}
                  {pm.es_efectivo && <span className="text-2xl mt-2">💰</span>}
                  {!isDigitalCard && pm.tipo === 'pos' && <span className="text-2xl mt-2">💳</span>}
                  {pm.descripcion && <p className={`text-xs mt-1 ${subTx}`}>{pm.descripcion}</p>}
                </button>

                {pm.es_efectivo && isSelected && (
                  <div className={`mt-3 w-full p-4 rounded-xl border ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'} space-y-3`}>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${text}`}>Monto Recibido</label>
                    <input
                      type="number"
                      step="0.1"
                      value={montoRecibido}
                      onChange={(e) => setMontoRecibido(e.target.value)}
                      placeholder="Ingrese cantidad en efectivo"
                      className={`w-full px-3 py-2 border rounded-lg text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${
                        theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-white border-gray-300'
                      }`}
                    />
                    {montoRecibido !== '' && (
                      <div className="flex justify-between items-center text-sm font-bold mt-1">
                        <span className={text}>Vuelto:</span>
                        {parseFloat(montoRecibido) < saleData.total ? (
                          <span className="text-red-500">Monto Insuficiente</span>
                        ) : (
                          <span className="text-green-600">S/. {(parseFloat(montoRecibido) - saleData.total).toFixed(2)}</span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!pm.es_efectivo && isSelected && isActive && (
                  <div className={`mt-3 w-full p-4 rounded-xl border ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'} space-y-2`}>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${text}`}>
                      N° de Operación / Referencia {pm.requiere_referencia ? '*' : '(opcional)'}
                    </label>
                    <input
                      type="text"
                      value={referenciaPago}
                      onChange={(e) => {
                        setReferenciaPago(e.target.value);
                        setSaleError('');
                      }}
                      placeholder={
                        pm.requiere_referencia
                          ? 'Obligatorio: ingrese código de operación'
                          : 'Opcional: N° de voucher / operación'
                      }
                      className={`w-full px-3 py-2 border rounded-lg text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${
                        theme === 'dark' ? 'bg-gray-700 border-gray-600 text-white' : 'bg-white border-gray-300'
                      }`}
                    />
                    {cuentaResuelta && (
                      <p className={`text-[11px] ${subTx}`}>
                        Se abonará automáticamente en <strong>{cuentaResuelta.nombre}</strong> (estado: Por conciliar).
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {apiMode && (
            <div className={`w-full p-4 rounded-xl border space-y-2 ${theme === 'dark' ? 'bg-gray-800/40 border-gray-700' : 'bg-gray-50 border-gray-200'}`}>
              <label className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${text}`}>
                <input
                  type="checkbox"
                  checked={usarPagoMixto}
                  disabled={ticketGenerated}
                  onChange={(e) => { setUsarPagoMixto(e.target.checked); setSaleError(''); }}
                />
                Pago mixto (2 métodos)
              </label>
              {usarPagoMixto && (
                <div className="space-y-2">
                  <select
                    value={segundoMetodoId}
                    onChange={(e) => setSegundoMetodoId(e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg text-sm ${ds.inputCls}`}
                  >
                    <option value="">Segundo método…</option>
                    {posMetodos
                      .filter((m) => m.activo !== false && String(m.id) !== String(selectedMethod))
                      .map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={segundoMonto}
                    onChange={(e) => setSegundoMonto(e.target.value)}
                    placeholder="Monto del segundo método (S/)"
                    className={`w-full px-3 py-2 border rounded-lg text-sm ${ds.inputCls}`}
                  />
                  <input
                    type="text"
                    value={segundaReferencia}
                    onChange={(e) => setSegundaReferencia(e.target.value)}
                    placeholder="N° de operación (segundo método)"
                    className={`w-full px-3 py-2 border rounded-lg text-sm ${ds.inputCls}`}
                  />
                  <p className={`text-[11px] ${subTx}`}>
                    Primer método: S/ {primerMonto.toFixed(2)} · Segundo: S/ {segundoMontoNum.toFixed(2)}
                  </p>
                </div>
              )}
            </div>
          )}
          <button type="button" disabled={ticketGenerated} onClick={onBack} className={`text-sm mt-1 ${subTx} hover:underline text-left`}>
            ← Volver a datos del cliente
          </button>
        </div>

        {/* Right: Dynamic state panel */}
        <div className={`flex-1 flex flex-col items-center justify-center border-l ${
          theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-gray-50 border-gray-200'
        }`}>
          {renderRightPanel()}
        </div>
      </div>

      {/* ── QR Modal ── */}
      {showQrModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-6">
          <div className={`relative w-full max-w-md rounded-3xl shadow-2xl p-8 flex flex-col items-center gap-5 ${
            theme === 'dark' ? 'bg-gray-900' : 'bg-white'
          }`}>
            <button type="button" onClick={() => setShowQrModal(false)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-gray-800 text-white flex items-center justify-center hover:bg-gray-600">
              ✕
            </button>

            <div className="w-64 h-64 rounded-2xl border-4 border-gray-300 flex items-center justify-center overflow-hidden bg-white">
              {(() => {
                const modalQrSrc =
                  resolveQrForPaymentMethod(selectedMetodoObj, saleData?.sucursalId) ||
                  metodosPago
                    .filter(m => m.tipo === 'digital' || ['YAPE', 'PLIN'].includes(m.codigo))
                    .map(m => resolveQrForPaymentMethod(m, saleData?.sucursalId))
                    .find(Boolean) ||
                  '';
                return modalQrSrc
                  ? <img src={modalQrSrc} alt="QR pago" className="w-full h-full object-contain" />
                  : <div className="flex flex-col items-center gap-2 text-gray-400">
                      <span className="text-5xl">📷</span>
                      <p className="text-xs text-center px-4">Sin QR — adjunta uno desde Métodos de Pago</p>
                    </div>;
              })()}
            </div>

            <p className={`text-base font-bold ${text}`}>
              Monto: &nbsp; <span className="text-xl">S/. {(saleData?.total || 0).toFixed(2)}</span>
            </p>

            <div className="flex items-center gap-6">
              <span className="px-3 py-2 rounded-xl font-black text-lg" style={{background:'#7022f3',color:'#fff'}}>S/ yape</span>
              <span className="px-3 py-2 rounded-full font-black text-lg" style={{background:'#00c896',color:'#fff'}}>plin</span>
            </div>

            <div className="flex gap-3 w-full mt-2">
              <button type="button" onClick={openTicket}
                className="flex-1 py-3 bg-[#1a1a1a] hover:bg-gray-700 text-white font-bold rounded-full text-sm tracking-wider">
                GENERAR TICKET
              </button>
              <button type="button" onClick={handleDupPantalla}
                className={`flex-1 py-3 border-2 font-bold rounded-full text-sm tracking-wide ${
                  theme === 'dark' ? 'border-gray-500 text-gray-200 hover:bg-gray-700' : 'border-gray-400 text-gray-800 hover:bg-gray-100'
                }`}>
                DUP. PANTALLA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Phone / WhatsApp Modal ── */}
      {showPhoneModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-6">
          <div className={`w-full max-w-sm rounded-2xl shadow-2xl p-6 flex flex-col gap-4 ${
            theme === 'dark' ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'
          }`}>
            <h3 className="font-bold text-center text-base">Enviar comprobante virtual</h3>
            <p className={`text-sm text-center ${subTx}`}>Ingresa el número de celular del cliente (con código de país)</p>
            <input
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="ej. 51987654321"
              autoFocus
              className={`w-full px-4 py-2.5 border rounded-xl text-sm outline-none focus:ring-2 focus:ring-yellow-500 ${
                theme === 'dark' ? 'bg-gray-800 border-gray-600 text-white placeholder-gray-500' : 'bg-gray-50 border-gray-300 placeholder-gray-400'
              }`}
            />
            <div className="flex gap-3">
              <button type="button" onClick={() => setShowPhoneModal(false)}
                className={`flex-1 py-2.5 border rounded-xl font-semibold text-sm ${
                  theme === 'dark' ? 'border-gray-600 text-gray-300 hover:bg-gray-700' : 'border-gray-300 hover:bg-gray-100'
                }`}>Cancelar</button>
              <button type="button" onClick={handleSendWhatsApp}
                className="flex-1 py-2.5 bg-green-600 hover:bg-green-500 text-white font-bold rounded-xl text-sm">
                ENVIAR
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────
   ROOT Ventas Component (wizard controller)
───────────────────────────────────────────────────────────────── */
const Ventas = () => {
  const { theme } = useTheme();
  const { user } = useAuth();
  const { empresa } = useEmpresa();
  const ds = useDS();
  const navigate = useNavigate();
  const location = useLocation();
  const { isGlobalScope, effectiveSucursalId, can } = usePermission();
  const { posPreload, limpiarEnvioAPOS } = useCRM();
  const { productos, servicios } = useInventario();
  const {
    cajaSesiones,
    getActiveCajaByBranch,
    isCajaBlockedForCurrentUser,
    terminalInfo,
    refreshFinanzas,
  } = useFinanzas();

  const rawIncomingPreload = location.state?.posPreload || posPreload || null;
  const allowedIncomingPreload =
    rawIncomingPreload
    && (isGlobalScope || String(rawIncomingPreload.sucursalId) === String(effectiveSucursalId))
      ? rawIncomingPreload
      : null;
  const incomingPreloadStamp = allowedIncomingPreload
    ? `${allowedIncomingPreload.oportunidadId || 'crm'}-${allowedIncomingPreload.timestamp || 0}`
    : null;

  const [initialBoot] = useState(() => {
    const saved = !allowedIncomingPreload ? loadPosDraft() : null;
    const validSaved =
      saved
      && (isGlobalScope || !saved.sucursalId || String(saved.sucursalId) === String(effectiveSucursalId))
        ? saved
        : null;
    const principalClient = !allowedIncomingPreload ? (location.state?.preloadedClient || null) : null;

    if (allowedIncomingPreload) {
      return {
        preload: allowedIncomingPreload,
        preloadStamp: incomingPreloadStamp,
        sucursalId: String(allowedIncomingPreload.sucursalId || effectiveSucursalId || getBranches()[0]?.id || '1'),
        cart: hydratePreloadCart(allowedIncomingPreload.cart, productos, servicios),
        saleData: null,
        appliedCodes: [],
        clientDraft: allowedIncomingPreload.preloadedClient
          ? { client: allowedIncomingPreload.preloadedClient }
          : null,
        lastQuoteSignature: null,
        lastQuoteInfo: null,
      };
    }

    return {
      preload: validSaved?.crmPreloadInfo || null,
      preloadStamp: null,
      sucursalId: String(
        (isGlobalScope && validSaved?.sucursalId)
          ? validSaved.sucursalId
          : (effectiveSucursalId || getBranches()[0]?.id || '1'),
      ),
      cart: Array.isArray(validSaved?.cart) ? validSaved.cart : [],
      saleData: validSaved?.saleData || null,
      appliedCodes: Array.isArray(validSaved?.appliedCodes) ? validSaved.appliedCodes : [],
      clientDraft: principalClient
        ? { client: principalClient }
        : (validSaved?.clientDraft || null),
      lastQuoteSignature: validSaved?.lastQuoteSignature || null,
      lastQuoteInfo: validSaved?.lastQuoteInfo || null,
    };
  });

  const [processedPreloadStamp, setProcessedPreloadStamp] = useState(initialBoot.preloadStamp);
  const [crmPreloadInfo, setCrmPreloadInfo] = useState(initialBoot.preload);
  const [sucursalId, setSucursalId] = useState(initialBoot.sucursalId);
  const [appliedCodes, setAppliedCodes] = useState(initialBoot.appliedCodes);
  const [cart, setCart] = useState(initialBoot.cart);
  const [saleData, setSaleData] = useState(initialBoot.saleData);
  const [clientDraft, setClientDraft] = useState(initialBoot.clientDraft);
  const [lastQuoteSignature, setLastQuoteSignature] = useState(initialBoot.lastQuoteSignature);
  const [lastQuoteInfo, setLastQuoteInfo] = useState(initialBoot.lastQuoteInfo);
  const [saleCompleted, setSaleCompleted] = useState(false);
  const apiMode = isApiEnabled();

  const sucursalesQuery = useSucursalesQuery();
  const promosVigentesQuery = usePromocionesQuery({ solo_vigentes: true, activa: true, limit: 100 });
  const seriesQuery = useSeriesQuery({
    sucursal_id: isUuid(sucursalId) ? sucursalId : undefined,
    activa: true,
  });
  const cajaActivaPosQuery = useCajaActivaQuery(isUuid(sucursalId) ? sucursalId : undefined);

  // If a new CRM posPreload arrives while Ventas is already mounted, hydrate synchronously before guards run
  if (incomingPreloadStamp && incomingPreloadStamp !== processedPreloadStamp && allowedIncomingPreload) {
    setProcessedPreloadStamp(incomingPreloadStamp);
    setCrmPreloadInfo(allowedIncomingPreload);
    setSucursalId(String(allowedIncomingPreload.sucursalId || effectiveSucursalId || getBranches()[0]?.id || '1'));
    setCart(hydratePreloadCart(allowedIncomingPreload.cart, productos, servicios));
    setSaleData(null);
    setAppliedCodes([]);
    setClientDraft(allowedIncomingPreload.preloadedClient ? { client: allowedIncomingPreload.preloadedClient } : null);
    setLastQuoteSignature(null);
    setLastQuoteInfo(null);
    setSaleCompleted(false);
  }

  const consumedStampRef = useRef(null);
  useEffect(() => {
    if (posPreload && incomingPreloadStamp && consumedStampRef.current !== incomingPreloadStamp) {
      consumedStampRef.current = incomingPreloadStamp;
      limpiarEnvioAPOS();
    }
  }, [posPreload, incomingPreloadStamp, limpiarEnvioAPOS]);

  // Persist active draft in sessionStorage under exact key ersoft_pos_draft_v1
  useEffect(() => {
    if (saleCompleted) {
      clearPosDraft();
      return;
    }
    const hasDraft =
      hasCartItems(cart)
      || Boolean(saleData)
      || Boolean(clientDraft)
      || appliedCodes.length > 0
      || Boolean(lastQuoteSignature);
    if (!hasDraft) {
      clearPosDraft();
      return;
    }
    savePosDraft({
      version: 1,
      sucursalId,
      cart,
      saleData,
      clientDraft,
      appliedCodes,
      crmPreloadInfo,
      lastQuoteSignature,
      lastQuoteInfo,
      updatedAt: Date.now(),
    });
  }, [
    saleCompleted,
    sucursalId,
    cart,
    saleData,
    clientDraft,
    appliedCodes,
    crmPreloadInfo,
    lastQuoteSignature,
    lastQuoteInfo,
  ]);

  // Synchronize FinanzasContext with localStorage sessions opened/closed in Caja.jsx
  useEffect(() => {
    if (apiMode) return;
    if (typeof refreshFinanzas === 'function') {
      refreshFinanzas();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sucursalId]);

  const handleSetCartFromCatalog = (updater) => {
    setCart((prev) => (typeof updater === 'function' ? updater(prev) : updater));
    setSaleData(null);
    setSaleCompleted(false);
  };

  const handleClearCart = () => {
    clearPosDraft();
    setCart([]);
    setSaleData(null);
    setAppliedCodes([]);
    setClientDraft(null);
    setCrmPreloadInfo(null);
    setLastQuoteSignature(null);
    setLastQuoteInfo(null);
    setSaleCompleted(false);
  };

  const handleResetAfterSale = () => {
    handleClearCart();
    navigate('/ventas/productos', { replace: true });
  };

  const handleClientDraftChange = React.useCallback((nextDraft) => {
    setClientDraft((prev) => (JSON.stringify(prev) === JSON.stringify(nextDraft) ? prev : nextDraft));
  }, []);
  const handleQuoteRegistered = ({ signature, info }) => {
    setLastQuoteSignature(signature);
    setLastQuoteInfo(info);
  };

  const routeGuard = resolveVentasRouteGuard({
    pathname: location.pathname,
    cart,
    saleData,
    incomingPreload: allowedIncomingPreload,
    billingMode: empresa?.modo_facturacion,
    saleCompleted,
  });

  // 1. Subrutas raíz (/ventas) o desconocidas (/ventas/*) redirigen siempre a /ventas/productos preservando location.state
  if (routeGuard.subroute === 'index' || routeGuard.subroute === 'unknown') {
    return <Navigate to={routeGuard.redirectTo} state={location.state} replace />;
  }

  if (!can('ventas_pos', 'ACCESO')) {
    return <Navigate to="/principal" replace />;
  }

  // Feature 1: Bloqueo Estricto de Ventas sin Caja Abierta o desde Otro Dispositivo
  const localActiveCaja = typeof getActiveCajaByBranch === 'function' ? getActiveCajaByBranch(sucursalId, user) : null;
  const activeCaja = apiMode
    ? (cajaActivaPosQuery.data?.sesion_activa || null)
    : localActiveCaja;
  const blockedCheck = typeof isCajaBlockedForCurrentUser === 'function' ? isCajaBlockedForCurrentUser(sucursalId, user) : { blocked: false };
  const branchCanOperate = Boolean(activeCaja && !blockedCheck.blocked);
  const posAccess = resolvePosAccessState({
    canOperatePOS: branchCanOperate,
    isTerminalBlocked: blockedCheck.blocked,
    activeBranchCajaSesion: activeCaja,
    cajaSesiones,
    sucursalId,
    terminalInfo,
    user,
  });

  const branches = (apiMode && sucursalesQuery.data?.length) ? sucursalesQuery.data : getBranches();
  const currentBranchName = branches.find(b => String(b.id) === String(sucursalId))?.nombre || `Sucursal #${sucursalId}`;

  if (posAccess.locked) {
    return (
      <div className={`flex flex-col flex-1 min-h-0 -m-6 ${ds.pageBg}`}>
        <PageHeader
          onBack={() => navigate('/principal')}
          right={isGlobalScope && (
            <select
              aria-label="Sucursal"
              value={sucursalId}
              onChange={e => setSucursalId(e.target.value)}
              className={`px-3 py-1.5 rounded-lg border text-xs ${ds.inputDarkFilled}`}
            >
              {branches.map(b => <option key={b.id} value={b.id}>{b.nombre}</option>)}
            </select>
          )}
        />
        <div className="flex-1 flex items-center justify-center p-6">
          <Card className="max-w-lg w-full text-center p-8 space-y-5 shadow-xl">
            <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-500 flex items-center justify-center mx-auto">
              <FaLock size={28} />
            </div>

            <div className="flex justify-center">
              <Badge dot color={posAccess.reasonType === 'OTHER_DEVICE' ? 'red' : 'amber'} size="md">
                {posAccess.reasonType === 'CLOSED' ? 'Caja cerrada' : 'Sesión no disponible'} · {currentBranchName}
              </Badge>
            </div>

            <div className="space-y-2">
              <h2 className={`text-xl font-extrabold tracking-tight ${ds.text}`}>
                {posAccess.reasonTitle}
              </h2>
              <p className={`text-sm leading-relaxed ${ds.muted}`}>
                {posAccess.reasonType === 'CLOSED' ? 'Abre tu caja para iniciar ventas. Podrás operar hasta cerrar el turno.' : 'La caja está reservada por otro usuario, dispositivo o pestaña. Usa la sesión que abrió el turno.'}
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Btn
                type="button"
                variant="primary"
                size="lg"
                onClick={() => navigate('/caja')}
                className="w-full sm:w-auto"
              >
                <FaCashRegister /> Ir a Gestión de Caja
              </Btn>
              <Btn
                type="button"
                variant="secondary"
                size="lg"
                onClick={() => navigate('/principal')}
                className="w-full sm:w-auto"
              >
                Volver al Inicio
              </Btn>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // 2. Guardias de paso: impide acceder a /ventas/cliente, /ventas/cotizar o /ventas/pagar sin requisitos previos
  if (!routeGuard.allowed && routeGuard.redirectTo) {
    return <Navigate to={routeGuard.redirectTo} replace />;
  }

  const sharedProps = {
    theme,
    pageBg: ds.pageBg,
    sucursalId,
    onSucursalChange: setSucursalId,
    preloadedClient: crmPreloadInfo?.preloadedClient,
    crmPreloadInfo,
    appliedCodes,
    setAppliedCodes,
    branchesList: branches,
    promosSource: apiMode ? (promosVigentesQuery.data?.items || []) : null,
    onManualRefreshPos: () => Promise.all([
      promosVigentesQuery.refetch(),
      seriesQuery.refetch(),
      cajaActivaPosQuery.refetch(),
    ]),
  };

  if (routeGuard.step === 1) {
    return (
      <StepProductos
        {...sharedProps}
        cart={cart}
        setCart={handleSetCartFromCatalog}
        onClearCart={handleClearCart}
        onNext={() => navigate('/ventas/cliente')}
      />
    );
  }

  if (routeGuard.step === 2) {
    return (
      <StepCliente
        {...sharedProps}
        cart={cart}
        isQuoteRoute={routeGuard.forceQuote}
        saleData={saleData}
        clientDraft={clientDraft}
        onClientDraftChange={handleClientDraftChange}
        lastQuoteSignature={lastQuoteSignature}
        lastQuoteInfo={lastQuoteInfo}
        onQuoteRegistered={handleQuoteRegistered}
        onBack={() => navigate('/ventas/productos')}
        onNext={(data) => {
          setSaleData(data);
          setSaleCompleted(false);
          navigate('/ventas/pagar');
        }}
      />
    );
  }

  if (routeGuard.step === 3) {
    return (
      <StepPago
        {...sharedProps}
        cart={cart}
        saleData={saleData}
        seriesList={seriesQuery.data || []}
        activeCaja={activeCaja}
        onSaleSaved={() => setSaleCompleted(true)}
        onResetSale={handleResetAfterSale}
        onBack={() => navigate('/ventas/cliente')}
      />
    );
  }

  return null;
};

export default Ventas;
