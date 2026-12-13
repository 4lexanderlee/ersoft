import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInventario } from '../context/InventarioContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useDS } from '../hooks/useDS';
import { useKardexQuery } from '../hooks/useCatalogoQueries';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import { isApiEnabled } from '../services/apiClient';
import {
  formatCatalogoApiError,
  isLoteActivo,
  normalizeKardexTipoMovimiento,
} from '../services/catalogoService';
import { getVariantLabel } from '../utils/variantUtils';
import PageHeader from '../components/ui/PageHeader';
import Btn from '../components/ui/Btn';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import PaginationBar from '../components/ui/PaginationBar';
import RefreshButton from '../components/ui/RefreshButton';
import {
  FaClipboardList,
  FaFileExcel,
  FaSave,
  FaEye,
  FaTrash,
  FaPencilAlt,
  FaTimes,
  FaHistory,
  FaBook,
  FaPlusCircle,
  FaExchangeAlt,
  FaSearch,
  FaCheckCircle,
  FaLock,
} from 'react-icons/fa';
import * as XLSX from 'xlsx';

const PAGE_SIZE = 25;

// Los 9 tipos oficiales de `ck_kardex_tipo_movimiento` en PostgreSQL
const MOVEMENT_TYPE_BADGES = {
  INVENTARIO_INICIAL: { color: 'teal', label: 'INVENTARIO INICIAL' },
  COMPRA_ENTRADA: { color: 'green', label: 'COMPRA (ENTRADA)' },
  VENTA_SALIDA: { color: 'blue', label: 'VENTA (SALIDA)' },
  ANULACION_VENTA_ENTRADA: { color: 'amber', label: 'ANULACIÓN VENTA' },
  TRASPASO_SALIDA: { color: 'amber', label: 'TRASPASO SALIDA' },
  TRASPASO_ENTRADA: { color: 'indigo', label: 'TRASPASO ENTRADA' },
  AJUSTE_POSITIVO: { color: 'green', label: 'AJUSTE (+)' },
  AJUSTE_NEGATIVO: { color: 'red', label: 'AJUSTE (-)' },
  MERMA: { color: 'red', label: 'MERMA' },
};

// Los 5 tipos habilitados en `POST /api/v1/kardex/ajustes`
const MANUAL_ADJUSTMENT_OPTIONS = [
  { value: 'INVENTARIO_INICIAL', label: 'INVENTARIO_INICIAL — Carga inicial de stock (RN-01)', isOut: false },
  { value: 'COMPRA_ENTRADA', label: 'COMPRA_ENTRADA — Ingreso por compra a proveedor', isOut: false },
  { value: 'AJUSTE_POSITIVO', label: 'AJUSTE_POSITIVO — Entrada por sobrante / conteo', isOut: false },
  { value: 'AJUSTE_NEGATIVO', label: 'AJUSTE_NEGATIVO — Salida por faltante / regularización', isOut: true },
  { value: 'MERMA', label: 'MERMA — Salida por deterioro, rotura o vencimiento', isOut: true },
];

const loadFallbackSucursales = () => {
  try {
    return JSON.parse(localStorage.getItem('ersoft_sucursales')) || [];
  } catch {
    return [];
  }
};

const Kardex = () => {
  const ds = useDS();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const { user, verifyPassword, verifyPasswordAsync } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const sucursalesQuery = useSucursalesQuery();

  const {
    productos,
    bulkUpdateStock,
    almacenes,
    lotes,
    kardexHistorial,
    addKardexReport,
    updateKardexReport,
    deleteKardexReport,
    kardexMovimientos = [],
    registrarAjusteManualKardex,
    refreshData,
  } = useInventario();

  const apiMode = isApiEnabled();
  const canVerKardex = can('logistica', 'VER_KARDEX');
  const canMakeAdjustment = can('logistica', 'AJUSTE_MANUAL_KARDEX');
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');

  const userRoleStr = String(user?.role || user?.rol || '').toUpperCase();
  const userSucursalId =
    (!isGlobalScope && effectiveSucursalId ? String(effectiveSucursalId) : null)
    || (user?.assigned_sucursal_id ? String(user.assigned_sucursal_id) : null)
    || (user?.sucursalId ? String(user.sucursalId) : '1');

  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return loadFallbackSucursales();
  }, [apiMode, sucursalesQuery.data]);

  // Active Tab: 'ledger' | 'snapshot' | 'historial'
  const [activeTab, setActiveTab] = useState('ledger');
  const [syncBanner, setSyncBanner] = useState(null);

  // Ledger Filters & Pagination (no setState inside useEffect)
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerTipoMov, setLedgerTipoMov] = useState('');
  const [ledgerFilterAlmacen, setLedgerFilterAlmacen] = useState('');
  const [ledgerFilterLote, setLedgerFilterLote] = useState('');
  const [ledgerPage, setLedgerPage] = useState(1);

  // Snapshot Filters & Pagination
  const [filterSucursal, setFilterSucursal] = useState(
    isGlobalScope ? '' : userSucursalId,
  );
  const [filterAlmacen, setFilterAlmacen] = useState('');
  const [filterLote, setFilterLote] = useState('');
  const [snapshotPage, setSnapshotPage] = useState(1);
  const [historialPage, setHistorialPage] = useState(1);

  // Manual Adjustment Modal State
  const [showAjusteModal, setShowAjusteModal] = useState(false);
  const [ajusteBusy, setAjusteBusy] = useState(false);
  const [ajusteForm, setAjusteForm] = useState({
    productoId: '',
    varianteId: '',
    almacenId: '',
    loteId: '',
    tipoAjuste: 'AJUSTE_POSITIVO',
    cantidad: '1',
    costoUnitario: '0',
    documentoReferencia: '',
    motivo: 'Conteo físico de inventario',
    password: '',
  });
  const [ajusteError, setAjusteError] = useState('');
  const [ajusteSuccess, setAjusteSuccess] = useState('');

  // Snapshot Historial Modals (Local operational captures)
  const [viewingReport, setViewingReport] = useState(null);
  const [editingFullReport, setEditingFullReport] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editingDiferencias, setEditingDiferencias] = useState({});
  const [savingModal, setSavingModal] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [diferencias, setDiferencias] = useState({});

  // Server-side paginated Kardex Query (limit = 25)
  const kardexQueryParams = useMemo(
    () => ({
      almacen_id: ledgerFilterAlmacen || undefined,
      lote_id: ledgerFilterLote || undefined,
      tipo_movimiento: ledgerTipoMov || undefined,
      q: ledgerSearch.trim() || undefined,
      limit: PAGE_SIZE,
      offset: (ledgerPage - 1) * PAGE_SIZE,
    }),
    [ledgerFilterAlmacen, ledgerFilterLote, ledgerPage, ledgerSearch, ledgerTipoMov],
  );
  const kardexPageQuery = useKardexQuery(kardexQueryParams, {
    enabled: canVerKardex,
  });

  const allowedSucursales = isGlobalScope
    ? sucursales
    : sucursales.filter((s) => String(s.id) === String(userSucursalId));

  const allowedAlmacenesForLedger = useMemo(
    () =>
      almacenes.filter(
        (a) => isGlobalScope || String(a.sucursalId) === String(userSucursalId),
      ),
    [almacenes, isGlobalScope, userSucursalId],
  );

  const allowedLotesForLedger = useMemo(
    () =>
      lotes.filter((l) => {
        if (ledgerFilterAlmacen && String(l.almacenId) !== String(ledgerFilterAlmacen)) {
          return false;
        }
        return allowedAlmacenesForLedger.some((a) => String(a.id) === String(l.almacenId));
      }),
    [allowedAlmacenesForLedger, ledgerFilterAlmacen, lotes],
  );

  const allowedAlmacenes = almacenes.filter(
    (a) => !filterSucursal || String(a.sucursalId) === String(filterSucursal),
  );
  const allowedLotes = lotes.filter((l) => {
    if (filterAlmacen && String(l.almacenId) !== String(filterAlmacen)) return false;
    if (filterSucursal) {
      const w = almacenes.find((a) => String(a.id) === String(l.almacenId));
      if (!w || String(w.sucursalId) !== String(filterSucursal)) return false;
    }
    return true;
  });

  // ── Offline Filtered Valorized Ledger Movements ─────────────────
  const localFilteredLedgerMovimientos = useMemo(() => {
    if (apiMode) return [];
    let list = [...kardexMovimientos];

    if (ledgerSearch.trim()) {
      const q = ledgerSearch.trim().toLowerCase();
      list = list.filter(
        (m) =>
          (m.productoNombre && m.productoNombre.toLowerCase().includes(q))
          || (m.sku && m.sku.toLowerCase().includes(q))
          || (m.variante && m.variante.toLowerCase().includes(q))
          || (m.motivo && m.motivo.toLowerCase().includes(q)),
      );
    }

    if (ledgerTipoMov) {
      list = list.filter(
        (m) => normalizeKardexTipoMovimiento(m.tipoMovimiento) === ledgerTipoMov,
      );
    }

    if (ledgerFilterAlmacen) {
      list = list.filter((m) => String(m.almacenId) === String(ledgerFilterAlmacen));
    }

    if (ledgerFilterLote) {
      list = list.filter((m) => String(m.loteId) === String(ledgerFilterLote));
    }

    return list;
  }, [
    apiMode,
    kardexMovimientos,
    ledgerFilterAlmacen,
    ledgerFilterLote,
    ledgerSearch,
    ledgerTipoMov,
  ]);

  const totalLedgerCount = apiMode
    ? Number(kardexPageQuery.data?.total ?? 0)
    : localFilteredLedgerMovimientos.length;
  const totalLedgerPages = Math.max(1, Math.ceil(totalLedgerCount / PAGE_SIZE));
  const safeLedgerPage = Math.min(Math.max(1, ledgerPage), totalLedgerPages);

  const paginatedLedger = useMemo(() => {
    if (apiMode) {
      return kardexPageQuery.data?.items ?? [];
    }
    const start = (safeLedgerPage - 1) * PAGE_SIZE;
    return localFilteredLedgerMovimientos.slice(start, start + PAGE_SIZE);
  }, [apiMode, kardexPageQuery.data, localFilteredLedgerMovimientos, safeLedgerPage]);

  // Snapshot Report Data
  const reportData = useMemo(() => {
    let result = [...productos];
    result = result.filter((p) => {
      if (apiMode && Array.isArray(p.existencias) && p.existencias.length > 0) {
        return p.existencias.some((pos) => {
          if (filterLote && String(pos.lote_id) !== String(filterLote)) return false;
          if (filterAlmacen && String(pos.almacen_id) !== String(filterAlmacen)) return false;
          if (filterSucursal && String(pos.sucursal_id) !== String(filterSucursal)) return false;
          if (!filterSucursal && !isGlobalScope && String(pos.sucursal_id) !== String(userSucursalId)) {
            return false;
          }
          return true;
        });
      }

      const lote = lotes.find((l) => String(l.id) === String(p.loteId));
      if (!lote) return apiMode && !filterLote && !filterAlmacen;
      if (filterLote && String(lote.id) !== String(filterLote)) return false;
      if (filterAlmacen && String(lote.almacenId) !== String(filterAlmacen)) return false;
      if (filterSucursal) {
        const almacen = almacenes.find((a) => String(a.id) === String(lote.almacenId));
        if (!almacen || String(almacen.sucursalId) !== String(filterSucursal)) return false;
      } else if (!isGlobalScope) {
        const almacen = almacenes.find((a) => String(a.id) === String(lote.almacenId));
        if (!almacen || String(almacen.sucursalId) !== String(userSucursalId)) return false;
      }
      return true;
    });

    return result.map((p) => {
      const effectiveCost = p.costoPromedio ?? p.costo;
      const val =
        canVerCostos && effectiveCost !== null && effectiveCost !== undefined
          ? Number(effectiveCost) * (Number(p.stock) || 0)
          : null;
      return { ...p, costoEfectivo: effectiveCost, valorizacion: val };
    });
  }, [
    almacenes,
    apiMode,
    canVerCostos,
    filterAlmacen,
    filterLote,
    filterSucursal,
    isGlobalScope,
    lotes,
    productos,
    userSucursalId,
  ]);

  const totalValorizacionSnapshot = useMemo(() => {
    if (!canVerCostos) return null;
    if (reportData.some((item) => item.valorizacion === null)) return null;
    return reportData.reduce((acc, item) => acc + (item.valorizacion || 0), 0);
  }, [canVerCostos, reportData]);

  const totalSnapshotPages = Math.max(1, Math.ceil(reportData.length / PAGE_SIZE));
  const safeSnapshotPage = Math.min(Math.max(1, snapshotPage), totalSnapshotPages);
  const paginatedSnapshot = useMemo(() => {
    const start = (safeSnapshotPage - 1) * PAGE_SIZE;
    return reportData.slice(start, start + PAGE_SIZE);
  }, [reportData, safeSnapshotPage]);

  const totalHistorialPages = Math.max(1, Math.ceil(kardexHistorial.length / PAGE_SIZE));
  const safeHistorialPage = Math.min(Math.max(1, historialPage), totalHistorialPages);
  const paginatedHistorial = useMemo(() => {
    const start = (safeHistorialPage - 1) * PAGE_SIZE;
    return kardexHistorial.slice(start, start + PAGE_SIZE);
  }, [kardexHistorial, safeHistorialPage]);

  const fmt = new Intl.NumberFormat('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const fmtKg = new Intl.NumberFormat('es-PE', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

  const formatMoneyCell = (val) => {
    if (!canVerCostos || val === null || val === undefined) return 'Restringido';
    const num = Number(val);
    if (!Number.isFinite(num)) return '—';
    return `S/. ${fmt.format(num)}`;
  };

  const handleManualRefresh = async () => {
    await Promise.all([
      refreshData(),
      apiMode && canVerKardex ? kardexPageQuery.refetch() : Promise.resolve(),
    ]);
    if (apiMode) {
      setSyncBanner('Kardex sincronizado con el servidor.');
      setTimeout(() => setSyncBanner(null), 3000);
    }
  };

  // ── Excel Export Handlers ──────────────────────────────────────
  const handleExportLedgerExcel = () => {
    const sourceRows = apiMode ? paginatedLedger : localFilteredLedgerMovimientos;
    const wsData = sourceRows.map((m) => ({
      'Fecha / Hora': m.fecha,
      'Producto': m.productoNombre,
      'SKU': m.sku || '-',
      'Variante': m.variante || '-',
      'U.M.': m.unidadMedida || 'NIU',
      'Almacén': m.almacenNombre,
      'Lote': m.loteNombre,
      'Tipo Movimiento': normalizeKardexTipoMovimiento(m.tipoMovimiento),
      'Cantidad': m.cantidad,
      'Costo Unitario (S/.)':
        canVerCostos && m.costoUnitario !== null && m.costoUnitario !== undefined
          ? Number(m.costoUnitario).toFixed(2)
          : 'Restringido',
      'Costo Total (S/.)':
        canVerCostos && m.costoTotal !== null && m.costoTotal !== undefined
          ? Number(m.costoTotal).toFixed(2)
          : 'Restringido',
      'Saldo Físico': m.saldoFisico,
      'Costo Promedio Ponderado (S/.)':
        canVerCostos
        && m.costoPromedioPonderado !== null
        && m.costoPromedioPonderado !== undefined
          ? Number(m.costoPromedioPonderado).toFixed(2)
          : 'Restringido',
      'Saldo Valorizado Total (S/.)':
        canVerCostos && m.saldoValorizado !== null && m.saldoValorizado !== undefined
          ? Number(m.saldoValorizado).toFixed(2)
          : 'Restringido',
      'Motivo': m.motivo || '-',
      'Responsable': m.usuario || 'Sistema',
    }));

    const ws = XLSX.utils.json_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Kardex Valorizado');
    XLSX.writeFile(
      wb,
      `Kardex_Valorizado_${new Date().toISOString().slice(0, 10)}.xlsx`,
    );
  };

  const handleExportSnapshotExcel = (
    dataToExport,
    fileName = 'Kardex_Snapshot.xlsx',
  ) => {
    const wsData = dataToExport.map((p) => {
      const diff = p.diferenciaAplicada ?? diferencias[p.id] ?? 0;
      const isDec = Boolean(p.permite_decimales);
      const costVal = p.costoEfectivo ?? p.costo;
      return {
        'Nombre': p.nombre,
        'Cód. Barras': p.codigoBarras || '-',
        'U.M.': p.unidadMedida || 'NIU',
        'Precio (S/.)': Number(p.precio || 0).toFixed(2),
        'Costo (S/.)':
          canVerCostos && costVal !== null && costVal !== undefined
            ? Number(costVal).toFixed(2)
            : 'Restringido',
        'Stock Contado':
          p.stockFisico !== undefined
            ? isDec
              ? Number(p.stockFisico).toFixed(3)
              : p.stockFisico
            : isDec
              ? Number(p.stock || 0).toFixed(3)
              : p.stock,
        'Diferencia': diff !== 0 ? (isDec ? Number(diff).toFixed(3) : diff) : 0,
        'Valorización (S/.)':
          canVerCostos && p.valorizacion !== null && p.valorizacion !== undefined
            ? Number(p.valorizacion).toFixed(2)
            : 'Restringido',
      };
    });

    const ws = XLSX.utils.json_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Balance Kardex');
    XLSX.writeFile(wb, fileName);
  };

  // ── Manual Adjustment Modal Operations ────────────────────────
  const openAjusteModal = () => {
    const firstProd = productos[0] || null;
    const defaultAlm = allowedAlmacenesForLedger[0] || almacenes[0] || null;
    const defaultLotesForAlm = lotes.filter(
      (l) =>
        isLoteActivo(l)
        && (!defaultAlm || String(l.almacenId) === String(defaultAlm.id)),
    );
    setAjusteForm({
      productoId: firstProd ? String(firstProd.id) : '',
      varianteId: firstProd?.variantes?.[0]?.id ? String(firstProd.variantes[0].id) : '',
      almacenId: defaultAlm ? String(defaultAlm.id) : '',
      loteId: defaultLotesForAlm[0]?.id ? String(defaultLotesForAlm[0].id) : '',
      tipoAjuste: 'AJUSTE_POSITIVO',
      cantidad: '1',
      costoUnitario:
        firstProd?.costo !== null && firstProd?.costo !== undefined
          ? String(firstProd.costo)
          : '0',
      documentoReferencia: '',
      motivo: 'Ajuste por conteo físico de inventario',
      password: '',
    });
    setAjusteError('');
    setAjusteSuccess('');
    setShowAjusteModal(true);
  };

  const handleAjusteProductoChange = (id) => {
    const prod = productos.find((p) => String(p.id) === String(id));
    setAjusteForm((prev) => ({
      ...prev,
      productoId: String(id),
      varianteId: prod?.variantes?.[0]?.id ? String(prod.variantes[0].id) : '',
      costoUnitario:
        prod?.costo !== null && prod?.costo !== undefined ? String(prod.costo) : '0',
    }));
  };

  const handleAjusteAlmacenChange = (almId) => {
    const matchingActiveLotes = lotes.filter(
      (l) => isLoteActivo(l) && String(l.almacenId) === String(almId),
    );
    setAjusteForm((prev) => ({
      ...prev,
      almacenId: String(almId),
      loteId: matchingActiveLotes[0]?.id ? String(matchingActiveLotes[0].id) : '',
    }));
  };

  const handleConfirmAjuste = async (e) => {
    e.preventDefault();
    setAjusteError('');
    setAjusteSuccess('');

    if (!canMakeAdjustment) {
      setAjusteError('Tu rol no cuenta con el permiso AJUSTE_MANUAL_KARDEX.');
      return;
    }

    const cant = parseFloat(ajusteForm.cantidad);
    if (Number.isNaN(cant) || cant <= 0) {
      setAjusteError('La cantidad debe ser un número positivo.');
      return;
    }

    if (String(ajusteForm.motivo || '').trim().length < 3) {
      setAjusteError('El motivo del ajuste es obligatorio (mín. 3 caracteres).');
      return;
    }

    setAjusteBusy(true);
    try {
      const authOk = verifyPasswordAsync
        ? await verifyPasswordAsync(ajusteForm.password)
        : verifyPassword(ajusteForm.password);
      if (!authOk) {
        setAjusteError('Contraseña incorrecta. Se requiere confirmación de seguridad.');
        return;
      }

      const res = await registrarAjusteManualKardex({
        productoId: apiMode ? ajusteForm.productoId : Number(ajusteForm.productoId),
        varianteId: ajusteForm.varianteId || null,
        almacenId: apiMode ? ajusteForm.almacenId : Number(ajusteForm.almacenId),
        loteId: ajusteForm.loteId
          ? (apiMode ? ajusteForm.loteId : Number(ajusteForm.loteId))
          : null,
        tipoAjuste: ajusteForm.tipoAjuste,
        tipo_movimiento: ajusteForm.tipoAjuste,
        cantidad: cant,
        costoUnitario: canVerCostos ? (parseFloat(ajusteForm.costoUnitario) || 0) : undefined,
        documento_referencia: ajusteForm.documentoReferencia.trim() || null,
        motivo: ajusteForm.motivo.trim(),
        usuario: user?.username || userRoleStr,
      });

      if (!res?.success) {
        setAjusteError(res?.error || 'Error al procesar el ajuste de Kardex.');
        return;
      }

      setAjusteSuccess('¡Ajuste de Kardex registrado de forma inmutable en el libro mayor!');
      setTimeout(() => {
        setShowAjusteModal(false);
        setAjusteSuccess('');
      }, 900);
    } catch (err) {
      setAjusteError(
        formatCatalogoApiError(err, 'Error al registrar el ajuste en Kardex.'),
      );
    } finally {
      setAjusteBusy(false);
    }
  };

  // ── Snapshot Save & Edit Handlers (Local Snapshots) ───────────
  const handleSaveReport = () => {
    if (!saveTitle.trim()) return;
    const filtrosDesc = [];
    if (filterSucursal) {
      filtrosDesc.push(
        `Sucursal: ${sucursales.find((s) => String(s.id) === String(filterSucursal))?.nombre}`,
      );
    }
    if (filterAlmacen) {
      filtrosDesc.push(
        `Almacén: ${almacenes.find((a) => String(a.id) === String(filterAlmacen))?.nombre}`,
      );
    }
    if (filterLote) {
      filtrosDesc.push(
        `Lote: ${lotes.find((l) => String(l.id) === String(filterLote))?.nombre}`,
      );
    }

    const stockChanges = [];
    const finalSnapshot = reportData.map((p) => {
      let diff = apiMode ? 0 : (parseFloat(diferencias[p.id]) || 0);
      if (!p.permite_decimales) diff = parseInt(diff, 10) || 0;
      const currentStock = parseFloat(p.stock) || 0;
      const currentCosto = parseFloat(p.costoEfectivo ?? p.costo ?? 0) || 0;
      const updatedStock = currentStock + diff;
      const updatedValorizacion = canVerCostos ? currentCosto * updatedStock : null;

      if (!apiMode && diff !== 0) {
        stockChanges.push({ id: p.id, delta: diff });
      }

      return {
        ...p,
        stockFisico: updatedStock,
        diferenciaAplicada: diff,
        valorizacion: updatedValorizacion,
      };
    });

    if (!apiMode && stockChanges.length > 0 && typeof bulkUpdateStock === 'function') {
      bulkUpdateStock(stockChanges);
    }

    const newTotalValorizacion = canVerCostos
      ? finalSnapshot.reduce((acc, item) => acc + (parseFloat(item.valorizacion) || 0), 0)
      : null;

    addKardexReport({
      titulo: saveTitle,
      fecha: new Date().toLocaleString('es-PE'),
      usuarioResponsable: user?.username || userRoleStr || 'Operador',
      filtros: filtrosDesc.join(' | ') || 'Todos los registros permitidos',
      productos: finalSnapshot,
      totalValorizacion: newTotalValorizacion,
    });
    setSavingModal(false);
    setSaveTitle('');
    setDiferencias({});
    setActiveTab('historial');
  };

  const handleEditClick = (report) => {
    setEditingFullReport(report);
    setEditTitle(report.titulo);
    const difs = {};
    report.productos.forEach((p) => {
      difs[p.id] = p.diferenciaAplicada ?? '';
    });
    setEditingDiferencias(difs);
  };

  const handleUpdateFullReport = () => {
    if (!editTitle.trim()) return;
    const stockChanges = [];

    const updatedProductos = editingFullReport.productos.map((p) => {
      const oldDiff = parseFloat(p.diferenciaAplicada) || 0;
      let newDiff = apiMode ? oldDiff : (parseFloat(editingDiferencias[p.id]) || 0);
      if (!p.permite_decimales) newDiff = parseInt(newDiff, 10) || 0;

      const delta = newDiff - oldDiff;
      if (!apiMode && delta !== 0) {
        stockChanges.push({ id: p.id, delta });
      }

      const originalStock = parseFloat(p.stockFisico) - oldDiff;
      const finalStockFisico = originalStock + newDiff;
      const updatedValorizacion = canVerCostos
        ? parseFloat(p.costo || 0) * finalStockFisico
        : null;

      return {
        ...p,
        stockFisico: finalStockFisico,
        diferenciaAplicada: newDiff,
        valorizacion: updatedValorizacion,
      };
    });

    if (!apiMode && stockChanges.length > 0 && typeof bulkUpdateStock === 'function') {
      bulkUpdateStock(stockChanges);
    }

    const newTotalValorizacion = canVerCostos
      ? updatedProductos.reduce((acc, item) => acc + (parseFloat(item.valorizacion) || 0), 0)
      : null;

    updateKardexReport(editingFullReport.id, {
      titulo: editTitle,
      productos: updatedProductos,
      totalValorizacion: newTotalValorizacion,
    });

    setEditingFullReport(null);
  };

  const handleDeleteReport = (id) => {
    if (window.confirm('¿Estás seguro de eliminar este reporte local del historial?')) {
      deleteKardexReport(id);
    }
  };

  if (!canVerKardex) {
    return (
      <EmptyState
        title="Sin acceso a Kardex"
        message="Tu rol actual no posee el permiso logistica.VER_KARDEX."
      />
    );
  }

  const btnActive = 'bg-yellow-500 text-black border-yellow-500 shadow-sm';
  const btnInactive =
    theme === 'dark'
      ? 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white'
      : 'bg-white text-gray-500 border-gray-300 hover:text-gray-900';
  const thCls = `py-3 px-3 text-left font-semibold text-[11px] tracking-wider uppercase border-b ${
    theme === 'dark' ? 'border-gray-700 text-gray-400' : 'border-gray-200 text-gray-500'
  }`;
  const tdCls = `py-2.5 px-3 border-b text-xs ${
    theme === 'dark' ? 'border-gray-700/50' : 'border-gray-100'
  } ${ds.text}`;

  const selectedProdForAjuste = productos.find(
    (p) => String(p.id) === String(ajusteForm.productoId),
  );
  const lotesForAjusteModal = lotes.filter(
    (l) =>
      (!ajusteForm.almacenId || String(l.almacenId) === String(ajusteForm.almacenId))
      && isLoteActivo(l),
  );
  const isOutAdjustment = ['AJUSTE_NEGATIVO', 'MERMA'].includes(ajusteForm.tipoAjuste);

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      {/* Header with Tab Navigation & Explicit RefreshButton */}
      <PageHeader
        backLabel="Volver a Inventario"
        onBack={() => navigate('/inventario')}
        right={
          <div className="flex items-center gap-2">
            <RefreshButton onRefresh={handleManualRefresh} />
            <div className="flex gap-1.5 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setActiveTab('ledger')}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 border ${
                  activeTab === 'ledger' ? btnActive : btnInactive
                }`}
              >
                <FaBook /> Libro Diario Valorizado
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('snapshot')}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 border ${
                  activeTab === 'snapshot' ? btnActive : btnInactive
                }`}
              >
                <FaClipboardList /> Balance por Producto
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('historial')}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 border ${
                  activeTab === 'historial' ? btnActive : btnInactive
                }`}
              >
                <FaHistory /> Capturas Guardadas
              </button>
            </div>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto px-6 py-5 pb-20">
        <div className="max-w-7xl mx-auto flex flex-col gap-5">
          {syncBanner && (
            <div
              role="status"
              className="px-4 py-2 rounded-xl border border-green-500/40 bg-green-500/10 text-green-500 text-xs font-semibold flex items-center gap-2"
            >
              <FaCheckCircle />
              <span>{syncBanner}</span>
            </div>
          )}

          {/* ══════════ TAB 1: LIBRO DIARIO VALORIZADO (INSERT-ONLY RN-08) ══════════ */}
          {activeTab === 'ledger' && (
            <>
              <div className={`p-4 rounded-2xl border ${ds.cardBg} flex flex-wrap gap-3 items-end justify-between shadow-sm`}>
                <div className="flex flex-wrap gap-3 items-end flex-1 min-w-[280px]">
                  {/* Search */}
                  <div className="flex-1 min-w-[180px]">
                    <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                      Buscar Producto, SKU o Motivo
                    </label>
                    <div className="relative">
                      <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={11} />
                      <input
                        value={ledgerSearch}
                        onChange={(e) => {
                          setLedgerSearch(e.target.value);
                          setLedgerPage(1);
                        }}
                        placeholder="Nombre, SKU, documento, motivo..."
                        className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                      />
                    </div>
                  </div>

                  {/* Movement Type Filter (9 PostgreSQL official values) */}
                  <div className="w-48">
                    <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                      Tipo de Movimiento
                    </label>
                    <select
                      value={ledgerTipoMov}
                      onChange={(e) => {
                        setLedgerTipoMov(e.target.value);
                        setLedgerPage(1);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                    >
                      <option value="">Todos los Tipos</option>
                      {Object.keys(MOVEMENT_TYPE_BADGES).map((key) => (
                        <option key={key} value={key}>
                          {MOVEMENT_TYPE_BADGES[key].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Almacén Filter */}
                  <div className="w-44">
                    <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                      Almacén
                    </label>
                    <select
                      value={ledgerFilterAlmacen}
                      onChange={(e) => {
                        setLedgerFilterAlmacen(e.target.value);
                        setLedgerFilterLote('');
                        setLedgerPage(1);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                    >
                      <option value="">Todos los Almacenes</option>
                      {allowedAlmacenesForLedger.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nombre}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Lote Filter */}
                  <div className="w-40">
                    <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                      Lote
                    </label>
                    <select
                      value={ledgerFilterLote}
                      onChange={(e) => {
                        setLedgerFilterLote(e.target.value);
                        setLedgerPage(1);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl border text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
                    >
                      <option value="">Todos los Lotes</option>
                      {allowedLotesForLedger.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.nombre}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Right Action Buttons */}
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportLedgerExcel}
                    className={`px-3.5 py-2 rounded-xl border font-bold text-xs transition-all flex items-center gap-1.5 shadow-sm ${
                      theme === 'dark'
                        ? 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <FaFileExcel className="text-green-600" /> Exportar Excel
                  </button>

                  {canMakeAdjustment && (
                    <button
                      type="button"
                      onClick={openAjusteModal}
                      disabled={productos.length === 0 || allowedAlmacenesForLedger.length === 0}
                      className="px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs transition-all flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                    >
                      <FaPlusCircle /> Registrar Ajuste Manual
                    </button>
                  )}
                </div>
              </div>

              {/* Ledger Table (Strictly INSERT-only: zero edit or delete buttons) */}
              <div className={`rounded-2xl border ${ds.cardBg} shadow-sm overflow-hidden flex flex-col`}>
                <div className={`p-4 border-b flex flex-wrap justify-between items-center gap-2 ${theme === 'dark' ? 'border-gray-700 bg-gray-800/50' : 'border-gray-200 bg-gray-50'}`}>
                  <div className="flex items-center gap-2">
                    <FaBook className="text-yellow-500" />
                    <h3 className={`font-bold text-sm ${ds.text}`}>
                      Libro Mayor Valorizado de Entradas y Salidas (Inmutable RN-08)
                    </h3>
                  </div>
                  <span className="text-xs font-semibold text-gray-500">
                    Total movimientos registrados: {totalLedgerCount}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className={theme === 'dark' ? 'bg-gray-800/80' : 'bg-gray-50/80'}>
                        <th className={thCls}>Fecha / Hora</th>
                        <th className={thCls}>Producto / SKU</th>
                        <th className={thCls}>Variante</th>
                        <th className={thCls}>Almacén / Lote</th>
                        <th className={thCls}>Movimiento</th>
                        <th className={`${thCls} text-right`}>Cantidad</th>
                        <th className={`${thCls} text-right`}>Costo Unit.</th>
                        <th className={`${thCls} text-right`}>Costo Total</th>
                        <th className={`${thCls} text-right`}>Saldo Físico</th>
                        <th className={`${thCls} text-right`}>CPP</th>
                        <th className={`${thCls} text-right`}>Saldo Valorizado</th>
                        <th className={thCls}>Motivo / Usuario</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedLedger.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="py-12 text-center text-gray-400 italic">
                            No se encontraron movimientos con los filtros seleccionados.
                          </td>
                        </tr>
                      ) : (
                        paginatedLedger.map((m) => {
                          const normTipo = normalizeKardexTipoMovimiento(m.tipoMovimiento);
                          const badge = MOVEMENT_TYPE_BADGES[normTipo] || {
                            color: 'gray',
                            label: normTipo,
                          };
                          const isPositive = (parseFloat(m.cantidad) || 0) >= 0;

                          return (
                            <tr
                              key={m.id}
                              className={`hover:${theme === 'dark' ? 'bg-gray-800/50' : 'bg-gray-50'} transition-colors`}
                            >
                              <td className={`${tdCls} whitespace-nowrap text-gray-400 font-mono text-[11px]`}>
                                {m.fecha}
                              </td>
                              <td className={tdCls}>
                                <div className="font-semibold text-gray-900 dark:text-gray-100">
                                  {m.productoNombre}
                                </div>
                                <div className="text-[10px] text-gray-400 font-mono">{m.sku}</div>
                              </td>
                              <td className={`${tdCls} text-gray-500`}>{m.variante || '-'}</td>
                              <td className={tdCls}>
                                <div className="font-medium">{m.almacenNombre}</div>
                                <div className="text-[10px] text-gray-400">{m.loteNombre}</div>
                              </td>
                              <td className={tdCls}>
                                <Badge color={badge.color} size="sm">
                                  {badge.label}
                                </Badge>
                              </td>
                              <td className={`${tdCls} text-right font-bold ${isPositive ? 'text-green-500' : 'text-red-500'}`}>
                                {isPositive ? `+${m.cantidad}` : m.cantidad}
                              </td>
                              <td className={`${tdCls} text-right`}>
                                {formatMoneyCell(m.costoUnitario)}
                              </td>
                              <td className={`${tdCls} text-right font-semibold text-gray-600 dark:text-gray-300`}>
                                {formatMoneyCell(m.costoTotal)}
                              </td>
                              <td className={`${tdCls} text-right font-bold text-gray-800 dark:text-gray-200`}>
                                {m.saldoFisico}
                              </td>
                              <td className={`${tdCls} text-right text-gray-500`}>
                                {formatMoneyCell(m.costoPromedioPonderado)}
                              </td>
                              <td className={`${tdCls} text-right font-bold text-indigo-500 dark:text-indigo-400`}>
                                {formatMoneyCell(m.saldoValorizado)}
                              </td>
                              <td className={tdCls}>
                                <div className="max-w-[180px] truncate" title={m.motivo}>
                                  {m.motivo || '—'}
                                </div>
                                <div className="text-[10px] text-gray-400">{m.usuario}</div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                <PaginationBar
                  currentPage={safeLedgerPage}
                  totalItems={totalLedgerCount}
                  pageSize={PAGE_SIZE}
                  onPageChange={setLedgerPage}
                  itemLabel="movimientos"
                />
              </div>
            </>
          )}

          {/* ══════════ TAB 2: BALANCE POR PRODUCTO (SNAPSHOT) ══════════ */}
          {activeTab === 'snapshot' && (
            <>
              <div className={`p-4 rounded-2xl border ${ds.cardBg} flex gap-3 items-end flex-wrap shadow-sm`}>
                <div className="flex-1 min-w-[180px]">
                  <label className={`block text-xs font-bold uppercase mb-1 tracking-wider ${ds.muted}`}>
                    Sucursal
                  </label>
                  <select
                    value={filterSucursal}
                    onChange={(e) => {
                      setFilterSucursal(e.target.value);
                      setFilterAlmacen('');
                      setFilterLote('');
                      setSnapshotPage(1);
                    }}
                    disabled={!isGlobalScope}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls} ${!isGlobalScope ? 'opacity-60 cursor-not-allowed' : ''}`}
                  >
                    {isGlobalScope && <option value="">Todas las Sucursales</option>}
                    {allowedSucursales.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nombre || s.nombreComercial}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[180px]">
                  <label className={`block text-xs font-bold uppercase mb-1 tracking-wider ${ds.muted}`}>
                    Almacén
                  </label>
                  <select
                    value={filterAlmacen}
                    onChange={(e) => {
                      setFilterAlmacen(e.target.value);
                      setFilterLote('');
                      setSnapshotPage(1);
                    }}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  >
                    <option value="">Todos los Almacenes</option>
                    {allowedAlmacenes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[180px]">
                  <label className={`block text-xs font-bold uppercase mb-1 tracking-wider ${ds.muted}`}>
                    Lote
                  </label>
                  <select
                    value={filterLote}
                    onChange={(e) => {
                      setFilterLote(e.target.value);
                      setSnapshotPage(1);
                    }}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  >
                    <option value="">Todos los Lotes</option>
                    {allowedLotes.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportSnapshotExcel(reportData)}
                    disabled={reportData.length === 0}
                    className={`px-3.5 py-2 rounded-xl border font-bold text-xs transition-all flex items-center gap-1.5 shadow-sm ${
                      theme === 'dark'
                        ? 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    } disabled:opacity-50`}
                  >
                    <FaFileExcel className="text-green-600" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveTitle(
                        `Kardex Cierre - ${new Date().toLocaleDateString('es-PE')}`,
                      );
                      setSavingModal(true);
                    }}
                    disabled={reportData.length === 0}
                    className="px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs transition-all flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    <FaSave /> Guardar Captura
                  </button>
                </div>
              </div>

              <div className={`rounded-2xl border ${ds.cardBg} shadow-sm overflow-hidden flex flex-col`}>
                <div className={`p-4 border-b flex justify-between items-center ${theme === 'dark' ? 'border-gray-700 bg-gray-800/50' : 'border-gray-200 bg-gray-50'}`}>
                  <h3 className={`font-bold text-sm ${ds.text}`}>Resultados del Balance</h3>
                  <span className="px-3 py-1 rounded-lg text-xs font-bold bg-indigo-500/10 text-indigo-500 border border-indigo-500/20">
                    Total Valorizado: {formatMoneyCell(totalValorizacionSnapshot)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className={theme === 'dark' ? 'bg-gray-800/80' : 'bg-gray-50/80'}>
                        <th className={thCls}>Producto</th>
                        <th className={thCls}>U.M.</th>
                        <th className={`${thCls} text-right`}>Precio</th>
                        <th className={`${thCls} text-right`}>Costo / CPP</th>
                        <th className={`${thCls} text-right`}>Stock Sist.</th>
                        {!apiMode && <th className={`${thCls} text-center`}>Diferencia Conteo</th>}
                        <th className={`${thCls} text-right`}>Valorización</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedSnapshot.map((p) => {
                        const isDec = p.permite_decimales;
                        const rowDiff = apiMode ? 0 : (parseFloat(diferencias[p.id]) || 0);
                        const rowVal =
                          canVerCostos
                          && p.costoEfectivo !== null
                          && p.costoEfectivo !== undefined
                            ? Number(p.costoEfectivo) * ((parseFloat(p.stock) || 0) + rowDiff)
                            : null;

                        return (
                          <tr
                            key={p.id}
                            className={`hover:${theme === 'dark' ? 'bg-gray-800/50' : 'bg-gray-50'} transition-colors`}
                          >
                            <td className={tdCls}>
                              <div className="font-semibold">{p.nombre}</div>
                              {p.codigoBarras && (
                                <div className="text-[10px] text-gray-500 mt-0.5">{p.codigoBarras}</div>
                              )}
                            </td>
                            <td className={tdCls}>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-200 dark:bg-gray-700">
                                {p.unidadMedida || 'NIU'}
                              </span>
                            </td>
                            <td className={`${tdCls} text-right`}>
                              S/. {fmt.format(Number(p.precio || 0))}
                            </td>
                            <td className={`${tdCls} text-right text-gray-500`}>
                              {formatMoneyCell(p.costoEfectivo)}
                            </td>
                            <td className={`${tdCls} text-right font-semibold ${p.stock <= 0 ? 'text-red-500' : ''}`}>
                              {isDec ? `${fmtKg.format(Number(p.stock || 0))} ${p.unidadMedida}` : p.stock}
                            </td>
                            {!apiMode && (
                              <td className={`${tdCls} text-center`}>
                                <input
                                  type="number"
                                  step={isDec ? '0.001' : '1'}
                                  placeholder="0"
                                  value={diferencias[p.id] ?? ''}
                                  onChange={(e) =>
                                    setDiferencias({ ...diferencias, [p.id]: e.target.value })
                                  }
                                  className={`w-20 px-2 py-1 text-center border rounded-lg text-xs font-bold outline-none ${ds.inputCls}`}
                                />
                              </td>
                            )}
                            <td className={`${tdCls} text-right font-bold text-indigo-500 dark:text-indigo-400`}>
                              {formatMoneyCell(rowVal)}
                            </td>
                          </tr>
                        );
                      })}
                      {reportData.length === 0 && (
                        <tr>
                          <td colSpan={apiMode ? 6 : 7} className="py-10 text-center text-gray-400 italic">
                            No se encontraron productos para los filtros seleccionados.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <PaginationBar
                  currentPage={safeSnapshotPage}
                  totalItems={reportData.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setSnapshotPage}
                  itemLabel="productos"
                />
              </div>
            </>
          )}

          {/* ══════════ TAB 3: HISTORIAL DE CAPTURAS LOCALES ══════════ */}
          {activeTab === 'historial' && (
            <div className="flex flex-col gap-3">
              {kardexHistorial.length === 0 ? (
                <div className={`p-10 rounded-2xl border text-center ${ds.cardFlat}`}>
                  <FaHistory className="mx-auto text-4xl text-gray-300 mb-3" />
                  <p className={ds.muted}>No hay capturas de Kardex guardadas.</p>
                </div>
              ) : (
                <>
                  <div className="grid gap-3">
                    {paginatedHistorial.map((report) => (
                      <div
                        key={report.id}
                        className={`p-4 rounded-2xl border ${ds.cardBg} shadow-sm flex items-center justify-between gap-4 transition-all hover:border-yellow-500/50`}
                      >
                        <div className="flex flex-col gap-1">
                          <h4 className={`font-bold text-base ${ds.text}`}>{report.titulo}</h4>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                            <span>🗓️ {report.fecha}</span>
                            <span>👤 {report.usuarioResponsable}</span>
                            <span>🔍 {report.filtros}</span>
                          </div>
                          <div className="text-indigo-500 font-bold mt-0.5 text-xs">
                            Total Valorizado: {formatMoneyCell(report.totalValorizacion)}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {!apiMode && (
                            <button
                              type="button"
                              onClick={() => handleEditClick(report)}
                              className={`p-2 rounded-xl border transition-colors ${
                                theme === 'dark'
                                  ? 'border-gray-700 hover:bg-gray-700 text-gray-300'
                                  : 'border-gray-300 hover:bg-gray-100 text-gray-600'
                              }`}
                              title="Editar Captura"
                            >
                              <FaPencilAlt size={12} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setViewingReport(report)}
                            className="px-3 py-1.5 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-500 font-bold text-xs transition-colors flex items-center gap-1.5"
                          >
                            <FaEye size={12} /> Ver
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteReport(report.id)}
                            className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-500 transition-colors"
                            title="Eliminar captura local"
                          >
                            <FaTrash size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <PaginationBar
                    currentPage={safeHistorialPage}
                    totalItems={kardexHistorial.length}
                    pageSize={PAGE_SIZE}
                    onPageChange={setHistorialPage}
                    itemLabel="reportes"
                  />
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ══════════ MODAL: REGISTRAR AJUSTE MANUAL DE KARDEX (`POST /api/v1/kardex/ajustes`) ══════════ */}
      {showAjusteModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className={`w-full max-w-lg rounded-2xl shadow-2xl p-5 flex flex-col gap-4 ${ds.cardBg} border`}>
            <div className="flex justify-between items-center pb-3 border-b border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-2">
                <FaExchangeAlt className="text-yellow-500" />
                <h3 className={`font-bold text-base ${ds.text}`}>
                  Registrar Ajuste Manual de Kardex
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAjusteModal(false)}
                className="text-gray-400 hover:text-red-400"
              >
                <FaTimes />
              </button>
            </div>

            <p className={`text-xs ${ds.muted}`}>
              Este asiento actualizará el stock y el Costo Promedio Ponderado (CPP) en bloque atómico ACID y quedará registrado de forma inmutable (`INSERT-only`, RN-08).
            </p>

            {ajusteError && (
              <p className="text-red-400 text-xs font-semibold bg-red-500/10 p-2 rounded-lg">
                {ajusteError}
              </p>
            )}
            {ajusteSuccess && (
              <p className="text-green-500 text-xs font-bold bg-green-500/10 p-2 rounded-lg flex items-center gap-2">
                <FaCheckCircle /> {ajusteSuccess}
              </p>
            )}

            <form onSubmit={handleConfirmAjuste} className="space-y-3">
              {/* Producto */}
              <div>
                <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                  Producto a Ajustar
                </label>
                <select
                  value={ajusteForm.productoId}
                  onChange={(e) => handleAjusteProductoChange(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  required
                >
                  {productos.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.nombre} (Stock total: {p.stock} {p.unidadMedida})
                    </option>
                  ))}
                </select>
              </div>

              {/* Variante */}
              {selectedProdForAjuste?.variantes?.length > 0 && (
                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Variante Específica
                  </label>
                  <select
                    value={ajusteForm.varianteId}
                    onChange={(e) =>
                      setAjusteForm((p) => ({ ...p, varianteId: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  >
                    {selectedProdForAjuste.variantes.map((v) => (
                      <option key={v.id} value={String(v.id)}>
                        {getVariantLabel(v)} (SKU: {v.sku || '—'} - Stock: {v.stock})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Almacén & Lote */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Almacén
                  </label>
                  <select
                    value={ajusteForm.almacenId}
                    onChange={(e) => handleAjusteAlmacenChange(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                    required
                  >
                    {allowedAlmacenesForLedger.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Lote {apiMode ? '(Opcional)' : ''}
                  </label>
                  <select
                    value={ajusteForm.loteId}
                    onChange={(e) =>
                      setAjusteForm((p) => ({ ...p, loteId: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  >
                    {apiMode && <option value="">Sin lote específico</option>}
                    {lotesForAjusteModal.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Tipo Movimiento & Cantidad */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Tipo de Movimiento
                  </label>
                  <select
                    value={ajusteForm.tipoAjuste}
                    onChange={(e) =>
                      setAjusteForm((p) => ({ ...p, tipoAjuste: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none font-bold ${
                      isOutAdjustment ? 'text-red-500' : 'text-green-500'
                    } ${ds.inputCls}`}
                  >
                    {MANUAL_ADJUSTMENT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Cantidad ({selectedProdForAjuste?.unidadMedida || 'NIU'})
                  </label>
                  <input
                    type="number"
                    step={selectedProdForAjuste?.permite_decimales ? '0.001' : '1'}
                    min={selectedProdForAjuste?.permite_decimales ? '0.001' : '1'}
                    value={ajusteForm.cantidad}
                    onChange={(e) =>
                      setAjusteForm((p) => ({ ...p, cantidad: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${ds.inputCls}`}
                    required
                  />
                </div>
              </div>

              {/* Costo Unitario & Doc Referencia */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Costo Unitario (S/.)
                  </label>
                  {canVerCostos ? (
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={ajusteForm.costoUnitario}
                      disabled={isOutAdjustment}
                      onChange={(e) =>
                        setAjusteForm((p) => ({ ...p, costoUnitario: e.target.value }))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls} ${
                        isOutAdjustment ? 'opacity-60' : ''
                      }`}
                    />
                  ) : (
                    <div className={`w-full px-3 py-2 rounded-xl border text-xs flex items-center gap-1.5 opacity-70 ${ds.inputCls}`}>
                      <FaLock size={10} /> Restringido (usa CPP actual)
                    </div>
                  )}
                </div>

                <div>
                  <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                    Doc. Referencia (Opcional)
                  </label>
                  <input
                    type="text"
                    value={ajusteForm.documentoReferencia}
                    onChange={(e) =>
                      setAjusteForm((p) => ({
                        ...p,
                        documentoReferencia: e.target.value,
                      }))
                    }
                    placeholder="ej. GR-001-0024 / Acta-01"
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  />
                </div>
              </div>

              {/* Motivo */}
              <div>
                <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                  Motivo / Justificación (mín. 3 caracteres) *
                </label>
                <input
                  type="text"
                  value={ajusteForm.motivo}
                  onChange={(e) =>
                    setAjusteForm((p) => ({ ...p, motivo: e.target.value }))
                  }
                  placeholder="ej. Regularización por inventario físico mensual..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  required
                />
              </div>

              {/* Password Confirmation */}
              <div>
                <label className="block text-[11px] font-bold uppercase mb-1 text-yellow-500">
                  Confirmar con tu Contraseña *
                </label>
                <input
                  type="password"
                  value={ajusteForm.password}
                  disabled={ajusteBusy}
                  onChange={(e) =>
                    setAjusteForm((p) => ({ ...p, password: e.target.value }))
                  }
                  placeholder="Contraseña de usuario"
                  className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                  required
                />
              </div>

              <div className="flex gap-3 pt-2">
                <Btn
                  type="button"
                  variant="secondary"
                  fullWidth
                  disabled={ajusteBusy}
                  onClick={() => setShowAjusteModal(false)}
                >
                  Cancelar
                </Btn>
                <Btn
                  type="submit"
                  variant="primary"
                  fullWidth
                  disabled={ajusteBusy}
                  className="bg-yellow-500! text-black! hover:bg-yellow-400! font-bold"
                >
                  {ajusteBusy ? 'Asentando…' : 'Confirmar y Asentar en Kardex'}
                </Btn>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════ MODAL: GUARDAR CAPTURA SNAPSHOT ══════════ */}
      {savingModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className={`w-full max-w-sm rounded-2xl shadow-2xl p-5 ${ds.cardBg} border`}>
            <div className="flex justify-between items-center mb-3">
              <h3 className={`font-bold text-base ${ds.text}`}>Guardar Captura de Balance</h3>
              <button
                type="button"
                onClick={() => setSavingModal(false)}
                className="text-gray-400 hover:text-red-400"
              >
                <FaTimes />
              </button>
            </div>
            <p className={`text-xs mb-3 ${ds.muted}`}>
              Se guardará una captura del balance físico actual con los filtros aplicados.
            </p>
            <div className="mb-4">
              <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                Título o Descripción
              </label>
              <input
                type="text"
                autoFocus
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                placeholder="Ej. Cierre de Mes"
              />
            </div>
            <div className="flex gap-2">
              <Btn variant="secondary" fullWidth onClick={() => setSavingModal(false)}>
                Cancelar
              </Btn>
              <Btn
                variant="primary"
                fullWidth
                onClick={handleSaveReport}
                className="bg-yellow-500! text-black!"
              >
                Guardar
              </Btn>
            </div>
          </div>
        </div>
      )}

      {/* ══════════ MODAL: VER CAPTURA HISTORIAL ══════════ */}
      {viewingReport && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className={`w-full max-w-5xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col ${ds.cardBg} border`}>
            <div className={`p-4 border-b flex justify-between items-center ${theme === 'dark' ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-gray-50'} rounded-t-2xl`}>
              <div>
                <h3 className={`font-bold text-lg ${ds.text}`}>{viewingReport.titulo}</h3>
                <span className="text-xs text-gray-500">
                  Por {viewingReport.usuarioResponsable} el {viewingReport.fecha}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleExportSnapshotExcel(
                      viewingReport.productos,
                      `${viewingReport.titulo}.xlsx`,
                    )
                  }
                  className="px-3 py-1.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 bg-white dark:bg-gray-800"
                >
                  <FaFileExcel className="text-green-600" /> Exportar
                </button>
                <button
                  type="button"
                  onClick={() => setViewingReport(null)}
                  className="p-1.5 text-gray-400 hover:text-red-400"
                >
                  <FaTimes size={18} />
                </button>
              </div>
            </div>

            <div className="p-4 flex-1 overflow-y-auto">
              <div className="mb-3 flex justify-between items-center">
                <span className="text-xs text-gray-500">Filtros: {viewingReport.filtros}</span>
                <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-500/10 text-indigo-500">
                  Total: {formatMoneyCell(viewingReport.totalValorizacion)}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className={theme === 'dark' ? 'bg-gray-800' : 'bg-gray-50'}>
                    <th className={thCls}>Producto</th>
                    <th className={thCls}>U.M.</th>
                    <th className={`${thCls} text-right`}>Precio</th>
                    <th className={`${thCls} text-right`}>Costo</th>
                    <th className={`${thCls} text-right`}>Stock Contado</th>
                    <th className={`${thCls} text-right`}>Dif.</th>
                    <th className={`${thCls} text-right`}>Valorización</th>
                  </tr>
                </thead>
                <tbody>
                  {viewingReport.productos.map((p, i) => (
                    <tr key={i} className="border-t border-gray-200 dark:border-gray-700/50">
                      <td className={tdCls}>{p.nombre}</td>
                      <td className={tdCls}>{p.unidadMedida || 'NIU'}</td>
                      <td className={`${tdCls} text-right`}>
                        S/. {fmt.format(Number(p.precio || 0))}
                      </td>
                      <td className={`${tdCls} text-right text-gray-500`}>
                        {formatMoneyCell(p.costoEfectivo ?? p.costo)}
                      </td>
                      <td className={`${tdCls} text-right font-bold`}>
                        {p.stockFisico ?? p.stock}
                      </td>
                      <td className={`${tdCls} text-right font-bold ${p.diferenciaAplicada > 0 ? 'text-green-500' : p.diferenciaAplicada < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                        {p.diferenciaAplicada
                          ? p.diferenciaAplicada > 0
                            ? `+${p.diferenciaAplicada}`
                            : p.diferenciaAplicada
                          : '-'}
                      </td>
                      <td className={`${tdCls} text-right font-bold text-indigo-500`}>
                        {formatMoneyCell(p.valorizacion)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ══════════ MODAL: EDITAR CAPTURA LOCAL (OFFLINE) ══════════ */}
      {!apiMode && editingFullReport && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className={`w-full max-w-5xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col ${ds.cardBg} border`}>
            <div className={`p-4 border-b flex justify-between items-center gap-3 ${theme === 'dark' ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-gray-50'} rounded-t-2xl`}>
              <div className="flex-1">
                <label className={`block text-[11px] font-bold uppercase mb-1 ${ds.muted}`}>
                  Título del Reporte
                </label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className={`w-full px-3 py-1.5 rounded-xl border text-xs outline-none ${ds.inputCls}`}
                />
              </div>
              <div className="flex gap-2">
                <Btn variant="secondary" size="sm" onClick={() => setEditingFullReport(null)}>
                  Cancelar
                </Btn>
                <Btn
                  variant="primary"
                  size="sm"
                  onClick={handleUpdateFullReport}
                  className="bg-yellow-500! text-black!"
                >
                  Actualizar
                </Btn>
              </div>
            </div>

            <div className="p-4 flex-1 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className={theme === 'dark' ? 'bg-gray-800' : 'bg-gray-50'}>
                    <th className={thCls}>Producto</th>
                    <th className={thCls}>U.M.</th>
                    <th className={`${thCls} text-right`}>Precio</th>
                    <th className={`${thCls} text-right`}>Costo</th>
                    <th className={`${thCls} text-center`}>Diferencia</th>
                    <th className={`${thCls} text-right`}>Valorización</th>
                  </tr>
                </thead>
                <tbody>
                  {editingFullReport.productos.map((p, i) => {
                    const originalSystemStock =
                      parseFloat(p.stockFisico) - (parseFloat(p.diferenciaAplicada) || 0);
                    const updatedVal = canVerCostos
                      ? (Number(p.costo) || 0)
                        * (originalSystemStock + (parseFloat(editingDiferencias[p.id]) || 0))
                      : null;
                    return (
                      <tr key={i} className="border-t border-gray-200 dark:border-gray-700/50">
                        <td className={tdCls}>{p.nombre}</td>
                        <td className={tdCls}>{p.unidadMedida || 'NIU'}</td>
                        <td className={`${tdCls} text-right`}>
                          S/. {fmt.format(Number(p.precio || 0))}
                        </td>
                        <td className={`${tdCls} text-right text-gray-500`}>
                          {formatMoneyCell(p.costo)}
                        </td>
                        <td className={`${tdCls} text-center`}>
                          <input
                            type="number"
                            step={p.permite_decimales ? '0.001' : '1'}
                            value={editingDiferencias[p.id] ?? ''}
                            onChange={(e) =>
                              setEditingDiferencias({
                                ...editingDiferencias,
                                [p.id]: e.target.value,
                              })
                            }
                            className={`w-20 px-2 py-1 text-center border rounded-lg text-xs font-bold outline-none ${ds.inputCls}`}
                          />
                        </td>
                        <td className={`${tdCls} text-right font-bold text-indigo-500`}>
                          {formatMoneyCell(updatedVal)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Kardex;
