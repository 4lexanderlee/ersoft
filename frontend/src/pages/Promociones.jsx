import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useInventario } from '../context/InventarioContext';
import { useDS } from '../hooks/useDS';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import {
  usePosInvalidation,
  usePromocionesQuery,
} from '../hooks/usePosQueries';
import { isApiEnabled } from '../services/apiClient';
import posService, {
  formatPosApiError,
  isUuid,
} from '../services/posService';
import { getBranches } from '../utils/businessData';
import {
  FaTags,
  FaPlus,
  FaPencilAlt,
  FaTrash,
  FaTimes,
  FaSave,
  FaSearch,
  FaFilter,
  FaCalendarAlt,
  FaGift,
  FaPercentage,
  FaReceipt,
  FaTicketAlt,
} from 'react-icons/fa';
import PageHeader from '../components/ui/PageHeader';
import PaginationBar from '../components/ui/PaginationBar';
import RefreshButton from '../components/ui/RefreshButton';
import Badge from '../components/ui/Badge';

const PAGE_SIZE = 25;

const DEFAULT_PROMOCIONES = [
  { id: '1', nombre: 'PRUEBA DEF', tipo: 'coupon', valorTipo: '%', valor: 50, codigo: 'PRUEBA2', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-27' },
  { id: '2', nombre: 'PRUEBA 10', tipo: 'coupon', valorTipo: '%', valor: 40, codigo: 'INV2026', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-29', vigenciaHasta: '2026-08-30' },
  { id: '3', nombre: '40% TODO', tipo: 'product', valorTipo: '%', valor: 40, sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-23' },
  { id: '4', nombre: '30% TODO', tipo: 'product', valorTipo: '%', valor: 30, sucursales: 'global', estado: 'Activo', aplicaA: 'categoria', aplicaId: 'Bebidas', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-07-22' },
  { id: '5', nombre: '3x2', tipo: 'qty', valorTipo: 'PEN', valor: 0, sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', qtyX: 3, qtyY: 2, qtyTipo: 'gratis', vigenciaDesde: '2026-04-18', vigenciaHasta: '2026-07-29' },
  { id: '6', nombre: 'CLIENTES VIP', tipo: 'coupon', valorTipo: '%', valor: 15, codigo: 'VIP2026', sucursales: 'global', estado: 'Activo', aplicaA: 'catalogo', vigenciaDesde: '2026-04-20', vigenciaHasta: '2026-08-30' },
];

const UI_TYPE_TO_API_FILTER = {
  coupon: 'CUPON',
  qty: 'CANTIDAD_XY',
  order: 'CARRITO',
};

const PasswordModal = ({ onConfirm, onCancel, theme, ds, busy = false }) => {
  const [pwd, setPwd] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const { verifyPasswordAsync } = useAuth();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setChecking(true);
    try {
      const ok = await verifyPasswordAsync(pwd);
      if (ok) {
        await onConfirm();
      } else {
        setError('Contraseña incorrecta. Inténtalo nuevamente.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className={`w-full max-w-sm rounded-2xl shadow-2xl p-8 flex flex-col gap-5 ${ds.cardBg} border`}>
        <h3 className={`text-lg font-bold text-center ${ds.text}`}>Confirmar Identidad</h3>
        <p className={`text-sm text-center ${ds.muted}`}>
          Ingresa tu contraseña para aplicar los cambios en promociones.
        </p>
        {error && (
          <p className="text-red-400 text-sm text-center bg-red-500/10 py-2 rounded-xl">
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="password"
            value={pwd}
            onChange={(e) => {
              setPwd(e.target.value);
              setError('');
            }}
            placeholder="Contraseña"
            autoFocus
            className={`w-full px-4 py-2.5 border rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-500 text-sm ${ds.inputCls}`}
          />
          <div className="flex gap-3">
            <button
              type="button"
              disabled={checking || busy}
              onClick={onCancel}
              className={`flex-1 py-2 rounded-xl border font-semibold transition-colors ${
                theme === 'dark'
                  ? 'border-gray-600 text-gray-300 hover:bg-gray-700'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-100'
              }`}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={checking || busy}
              className="flex-1 py-2 rounded-xl bg-green-600 hover:bg-green-500 text-white font-bold transition-colors disabled:opacity-60"
            >
              {checking || busy ? 'Procesando…' : 'Confirmar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const Promociones = () => {
  const ds = useDS();
  const { theme } = useTheme();
  const { user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const navigate = useNavigate();
  const { productos, servicios, categorias, arbolCategorias = [] } = useInventario();
  const apiMode = isApiEnabled();
  const { onPromocionesMutated } = usePosInvalidation();

  const sucursalesQuery = useSucursalesQuery();
  const sucursales = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return getBranches();
  }, [apiMode, sucursalesQuery.data]);

  const [localPromociones, setLocalPromociones] = useState(() => {
    const saved = localStorage.getItem('ersoft_promociones');
    return saved ? JSON.parse(saved) : DEFAULT_PROMOCIONES;
  });

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('Todos');
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [sucursalFilter, setSucursalFilter] = useState('Todos');
  const [currentPage, setCurrentPage] = useState(1);

  const [syncBanner, setSyncBanner] = useState(null);
  const [actionAlert, setActionAlert] = useState(null);
  const [mutating, setMutating] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalStep, setModalStep] = useState(1);
  const [editingPromo, setEditingPromo] = useState(null);

  const [form, setForm] = useState({
    nombre: '',
    tipo: 'product',
    valorTipo: '%',
    valor: '',
    codigo: '',
    sucursales: 'global',
    estado: 'Activo',
    aplicaA: 'catalogo',
    aplicaId: '',
    aplicaNombre: '',
    vigenciaDesde: '',
    vigenciaHasta: '',
    qtyX: '',
    qtyY: '',
    qtyTipo: 'gratis',
    qtyDescuento: '',
    minCompra: '',
  });
  const [errors, setErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [draggedId, setDraggedId] = useState(null);

  const userPerms = {
    ver: can('promociones', 'VER'),
    crear: can('promociones', 'CREAR'),
    editar: can('promociones', 'EDITAR'),
    eliminar: can('promociones', 'ELIMINAR'),
  };

  useEffect(() => {
    if (!apiMode) {
      localStorage.setItem('ersoft_promociones', JSON.stringify(localPromociones));
    }
  }, [apiMode, localPromociones]);

  // Nodos reales de familia y categoría para vincular UUID en modo API
  const familiaNodes = useMemo(
    () =>
      (Array.isArray(arbolCategorias) ? arbolCategorias : []).map((fam) => ({
        id: String(fam.id),
        nombre: fam.nombre,
      })),
    [arbolCategorias],
  );

  const categoriaNodes = useMemo(() => {
    const out = [];
    (Array.isArray(arbolCategorias) ? arbolCategorias : []).forEach((fam) => {
      (Array.isArray(fam.categorias) ? fam.categorias : []).forEach((cat) => {
        out.push({
          id: String(cat.id),
          nombre: cat.nombre,
          familiaNombre: fam.nombre,
        });
      });
    });
    return out;
  }, [arbolCategorias]);

  const queryParams = useMemo(() => {
    const activaParam =
      statusFilter === 'Activo'
        ? true
        : statusFilter === 'Inactivo'
          ? false
          : undefined;
    const sucursalParam =
      isGlobalScope && sucursalFilter !== 'Todos' && isUuid(sucursalFilter)
        ? sucursalFilter
        : undefined;
    const apiTipoFilter =
      typeFilter !== 'Todos' ? UI_TYPE_TO_API_FILTER[typeFilter] : undefined;

    return {
      q: search.trim() || undefined,
      tipo: apiTipoFilter,
      activa: activaParam,
      sucursal_id: sucursalParam,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    };
  }, [currentPage, isGlobalScope, search, statusFilter, sucursalFilter, typeFilter]);

  const promosQuery = usePromocionesQuery(queryParams, {
    enabled: userPerms.ver,
  });

  const handleManualRefresh = async () => {
    setActionAlert(null);
    if (apiMode) {
      try {
        await Promise.all([promosQuery.refetch(), sucursalesQuery.refetch()]);
        setSyncBanner('Promociones sincronizadas con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } catch (err) {
        setActionAlert(
          formatPosApiError(err, 'No se pudo refrescar las promociones.'),
        );
      }
      return;
    }
    const saved = localStorage.getItem('ersoft_promociones');
    if (saved) {
      setLocalPromociones(JSON.parse(saved));
    }
  };

  const handleDragStart = (e, id) => {
    if (!userPerms.editar || apiMode) return;
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleDrop = (e, targetId) => {
    e.preventDefault();
    if (apiMode || !draggedId || draggedId === targetId) return;

    const dragIdx = localPromociones.findIndex((p) => p.id === draggedId);
    const targetIdx = localPromociones.findIndex((p) => p.id === targetId);
    if (dragIdx === -1 || targetIdx === -1) return;

    const updated = [...localPromociones];
    const [draggedItem] = updated.splice(dragIdx, 1);
    updated.splice(targetIdx, 0, draggedItem);

    setLocalPromociones(updated);
    setDraggedId(null);
  };

  const validate = () => {
    const temp = {};
    if (!form.nombre.trim()) temp.nombre = 'El nombre es obligatorio.';

    if (form.tipo === 'qty') {
      const qX = Number.parseInt(form.qtyX, 10);
      const qY = Number.parseInt(form.qtyY, 10);
      if (Number.isNaN(qX) || qX <= 0) temp.qtyX = 'Cantidad X requerida.';
      if (Number.isNaN(qY) || qY <= 0) temp.qtyY = 'Cantidad Y requerida.';
      if (qX <= qY) temp.qtyX = 'X debe ser mayor que Y.';
    } else {
      const val = Number.parseFloat(form.valor);
      if (Number.isNaN(val) || val <= 0) temp.valor = 'Debe ser un valor positivo.';
      if (form.valorTipo === '%' && val > 100) {
        temp.valor = 'Porcentaje no debe exceder 100%.';
      }
    }

    if (form.tipo === 'coupon' && !form.codigo.trim()) {
      temp.codigo = 'El código del cupón es obligatorio.';
    }

    if (form.tipo === 'order' && form.minCompra !== '') {
      const minC = Number.parseFloat(form.minCompra);
      if (Number.isNaN(minC) || minC < 0) temp.minCompra = 'Monto mínimo inválido.';
    }

    if (
      form.tipo !== 'order'
      && ['categoria', 'familia', 'producto', 'servicio'].includes(form.aplicaA)
      && !form.aplicaId
    ) {
      temp.aplicaId = 'Selecciona el elemento al que aplica la promoción.';
    }

    if (!form.vigenciaDesde) temp.vigenciaDesde = 'Fecha inicio requerida.';
    if (!form.vigenciaHasta) temp.vigenciaHasta = 'Fecha término requerida.';
    if (
      form.vigenciaDesde
      && form.vigenciaHasta
      && form.vigenciaDesde > form.vigenciaHasta
    ) {
      temp.vigenciaHasta = 'La fecha de término debe ser posterior.';
    }

    setErrors(temp);
    return Object.keys(temp).length === 0;
  };

  const handleChooseType = (type) => {
    setForm((prev) => ({
      ...prev,
      tipo: type,
      valorTipo: type === 'qty' ? 'PEN' : '%',
      aplicaA: type === 'order' ? 'pedido' : 'catalogo',
      aplicaId: '',
      aplicaNombre: '',
    }));
    setModalStep(2);
  };

  const handleOpenAdd = () => {
    if (!userPerms.crear) return;
    setEditingPromo(null);
    setActionAlert(null);
    setForm({
      nombre: '',
      tipo: 'product',
      valorTipo: '%',
      valor: '',
      codigo: '',
      sucursales: isGlobalScope
        ? 'global'
        : [String(effectiveSucursalId || user?.sucursal_id || user?.sucursalId || '1')],
      estado: 'Activo',
      aplicaA: 'catalogo',
      aplicaId: '',
      aplicaNombre: '',
      vigenciaDesde: '',
      vigenciaHasta: '',
      qtyX: '',
      qtyY: '',
      qtyTipo: 'gratis',
      qtyDescuento: '',
      minCompra: '',
    });
    setErrors({});
    setModalStep(1);
    setModalOpen(true);
  };

  const handleOpenEdit = (promo) => {
    if (!userPerms.editar) return;
    setEditingPromo(promo);
    setActionAlert(null);
    setForm({
      ...promo,
      aplicaId: promo.aplicaId || '',
      aplicaNombre: promo.aplicaNombre || '',
      sucursales: promo.sucursales || 'global',
    });
    setErrors({});
    setModalStep(2);
    setModalOpen(true);
  };

  const handleDeleteClick = (id) => {
    if (!userPerms.eliminar) return;
    if (window.confirm('¿Estás seguro de eliminar esta promoción?')) {
      setPendingAction({ type: 'delete', id });
      setShowPassword(true);
    }
  };

  const handleToggleStatusClick = (id, currentStatus) => {
    if (!userPerms.editar) return;
    const nextStatus = currentStatus === 'Activo' ? 'Inactivo' : 'Activo';
    setPendingAction({ type: 'toggle', id, nextStatus });
    setShowPassword(true);
  };

  const handleSaveClick = (e) => {
    e.preventDefault();
    if (!validate()) return;
    setPendingAction({ type: 'save' });
    setShowPassword(true);
  };

  const handlePasswordConfirmed = async () => {
    if (!pendingAction) {
      setShowPassword(false);
      return;
    }

    if (apiMode) {
      setMutating(true);
      setActionAlert(null);
      try {
        if (pendingAction.type === 'delete') {
          await posService.deletePromocion(pendingAction.id);
        } else if (pendingAction.type === 'toggle') {
          await posService.togglePromocionEstado(
            pendingAction.id,
            pendingAction.nextStatus === 'Activo',
          );
        } else if (pendingAction.type === 'save') {
          if (editingPromo && isUuid(editingPromo.id)) {
            await posService.updatePromocion(editingPromo.id, form);
          } else {
            await posService.createPromocion(form);
          }
          setModalOpen(false);
        }
        await onPromocionesMutated();
      } catch (err) {
        setActionAlert(
          formatPosApiError(err, 'No se pudo procesar el cambio en promociones.'),
        );
      } finally {
        setMutating(false);
        setShowPassword(false);
        setPendingAction(null);
      }
      return;
    }

    setShowPassword(false);
    if (pendingAction.type === 'delete') {
      setLocalPromociones((prev) =>
        prev.filter((item) => item.id !== pendingAction.id),
      );
    } else if (pendingAction.type === 'toggle') {
      setLocalPromociones((prev) =>
        prev.map((item) =>
          item.id === pendingAction.id
            ? { ...item, estado: pendingAction.nextStatus }
            : item,
        ),
      );
    } else if (pendingAction.type === 'save') {
      if (editingPromo) {
        setLocalPromociones((prev) =>
          prev.map((item) =>
            item.id === editingPromo.id ? { ...item, ...form } : item,
          ),
        );
      } else {
        const newId = Date.now().toString();
        setLocalPromociones((prev) => [...prev, { id: newId, ...form }]);
      }
      setModalOpen(false);
    }
    setPendingAction(null);
  };

  const localFilteredPromos = useMemo(() => {
    if (apiMode) return [];
    return localPromociones.filter((p) => {
      const matchesSearch =
        p.nombre.toLowerCase().includes(search.toLowerCase())
        || (p.codigo && p.codigo.toLowerCase().includes(search.toLowerCase()));
      const matchesType = typeFilter === 'Todos' || p.tipo === typeFilter;
      const matchesStatus = statusFilter === 'Todos' || p.estado === statusFilter;

      let matchesSucursal = true;
      if (sucursalFilter !== 'Todos') {
        matchesSucursal =
          p.sucursales === 'global'
          || (Array.isArray(p.sucursales) && p.sucursales.includes(sucursalFilter));
      } else if (user && !isGlobalScope) {
        const branchTarget = String(
          effectiveSucursalId || user.sucursal_id || user.sucursalId || '',
        );
        matchesSucursal =
          p.sucursales === 'global'
          || (Array.isArray(p.sucursales)
            && p.sucursales.map(String).includes(branchTarget));
      }
      return matchesSearch && matchesType && matchesStatus && matchesSucursal;
    });
  }, [
    apiMode,
    effectiveSucursalId,
    isGlobalScope,
    localPromociones,
    search,
    statusFilter,
    sucursalFilter,
    typeFilter,
    user,
  ]);

  const apiItemsFiltered = useMemo(() => {
    if (!apiMode) return [];
    const raw = Array.isArray(promosQuery.data?.items) ? promosQuery.data.items : [];
    if (typeFilter === 'product') {
      return raw.filter((p) => p.tipo === 'product');
    }
    return raw;
  }, [apiMode, promosQuery.data, typeFilter]);

  const totalItems = apiMode
    ? Number(promosQuery.data?.total ?? apiItemsFiltered.length)
    : localFilteredPromos.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const displayedPromos = useMemo(() => {
    if (apiMode) return apiItemsFiltered;
    const start = (safePage - 1) * PAGE_SIZE;
    return localFilteredPromos.slice(start, start + PAGE_SIZE);
  }, [apiItemsFiltered, apiMode, localFilteredPromos, safePage]);

  const getTipoLabel = (tipo) => {
    switch (tipo) {
      case 'product':
        return 'Descuento en productos';
      case 'order':
        return 'Descuento en el pedido';
      case 'qty':
        return 'Compra X y obtén Y';
      case 'coupon':
        return 'Cupón de descuento';
      default:
        return tipo;
    }
  };

  const getValorFormatted = (p) => {
    if (p.tipo === 'qty') {
      return p.qtyTipo === 'gratis' && p.qtyX && p.qtyY
        ? `${p.qtyX}x${p.qtyY}`
        : `2da al ${p.qtyDescuento || p.valor}%`;
    }
    return p.valorTipo === '%'
      ? `${p.valor}%`
      : `S/. ${Number.parseFloat(p.valor || 0).toFixed(2)}`;
  };

  const renderAplicaLabel = (p) => {
    if (p.aplicaA === 'catalogo') return 'Catálogo';
    if (p.aplicaA === 'pedido') return 'Pedido completo';
    if (p.aplicaA === 'familia') {
      return `Familia: ${p.aplicaNombre || p.categoria_nodo_nombre || p.aplicaId}`;
    }
    if (p.aplicaA === 'categoria') {
      return `Categoría: ${p.aplicaNombre || p.categoria_nodo_nombre || p.aplicaId}`;
    }
    if (p.aplicaA === 'producto') {
      const prodName =
        p.aplicaNombre
        || p.producto_nombre
        || productos.find((pr) => String(pr.id) === String(p.aplicaId))?.nombre
        || 'Producto específico';
      return `Producto: ${prodName}`;
    }
    if (p.aplicaA === 'servicio') {
      const srvName =
        p.aplicaNombre
        || p.servicio_nombre
        || servicios.find((sr) => String(sr.id) === String(p.aplicaId))?.nombre
        || 'Servicio específico';
      return `Servicio: ${srvName}`;
    }
    return p.aplicaA;
  };

  const isSucursalChecked = (id) => {
    if (form.sucursales === 'global') return true;
    if (Array.isArray(form.sucursales)) {
      return form.sucursales.map(String).includes(String(id));
    }
    return false;
  };

  const handleSucursalSelect = (id) => {
    if (!isGlobalScope) return;
    if (apiMode) {
      // En PostgreSQL promocion.sucursal_id es UUID o NULL (global)
      setForm((prev) => ({ ...prev, sucursales: [String(id)] }));
      return;
    }
    if (form.sucursales === 'global') {
      setForm((prev) => ({ ...prev, sucursales: [id] }));
    } else {
      const current = [...form.sucursales];
      if (current.includes(id)) {
        if (current.length > 1) {
          setForm((prev) => ({
            ...prev,
            sucursales: current.filter((x) => x !== id),
          }));
        }
      } else {
        setForm((prev) => ({ ...prev, sucursales: [...current, id] }));
      }
    }
  };

  return (
    <div className={`flex flex-col h-full -m-6 ${ds.pageBg}`}>
      <PageHeader
        backLabel="Volver al menú"
        onBack={() => navigate('/principal')}
        right={
          <div className="flex items-center gap-3">
            <RefreshButton onRefresh={handleManualRefresh} />
            {userPerms.crear && (
              <button
                type="button"
                onClick={handleOpenAdd}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm transition-colors cursor-pointer"
              >
                <FaPlus size={12} /> Agregar Promociones
              </button>
            )}
          </div>
        }
      />

      <div className="flex-1 flex flex-col gap-5 px-10 py-6 max-w-7xl mx-auto w-full pb-10 overflow-y-auto">
        <div className="flex items-center gap-2 pb-2 border-b border-gray-300 dark:border-gray-600 text-gray-800 dark:text-white">
          <FaTags className="text-yellow-500" />
          <h2 className="font-bold text-base uppercase tracking-wider">
            Gestión de Promociones y Campañas
          </h2>
        </div>

        {syncBanner && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-emerald-400">
            <span>✓ {syncBanner}</span>
            <Badge color="green" size="sm">TanStack Query</Badge>
          </div>
        )}

        {actionAlert && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-red-400"
          >
            <span>{actionAlert}</span>
            <button
              type="button"
              onClick={() => setActionAlert(null)}
              className="text-red-300 hover:text-white"
            >
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {/* Filters */}
        <div className={`p-4 rounded-2xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${ds.cardBg}`}>
          <div className="flex items-center gap-2.5 flex-1 max-w-md">
            <div className="relative w-full">
              <FaSearch
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
                size={14}
              />
              <input
                type="text"
                placeholder="Buscar por nombre o cupón..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                className={`w-full pl-10 pr-4 py-2 border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs text-gray-500 font-semibold">
              <FaFilter size={11} /> Filtros:
            </div>

            {isGlobalScope && (
              <select
                value={sucursalFilter}
                onChange={(e) => {
                  setSucursalFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
              >
                <option value="Todos">Todas las Sucursales</option>
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            )}

            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="Todos">Todos los Tipos</option>
              <option value="product">Descuento en productos</option>
              <option value="order">Descuento en el pedido</option>
              <option value="qty">Compra X y obtén Y</option>
              <option value="coupon">Cupón de descuento</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className={`px-3 py-2 border rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
            >
              <option value="Todos">Todos los Estados</option>
              <option value="Activo">Activos</option>
              <option value="Inactivo">Inactivos</option>
            </select>
          </div>
        </div>

        {/* Promotions table */}
        <div className={`rounded-2xl border overflow-x-auto ${ds.cardBg}`}>
          <table className="w-full text-left border-collapse min-w-[800px]">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-gray-500 w-10">
                  :::
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Nombre Campaña
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Tipo / Valor
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Aplica A
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Cupón
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Vigencia
                </th>
                <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider ${ds.muted}`}>
                  Estado
                </th>
                {userPerms.editar || userPerms.eliminar ? (
                  <th className={`px-6 py-4 text-xs font-bold uppercase tracking-wider text-right ${ds.muted}`}>
                    Acciones
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-150 dark:divide-gray-700">
              {displayedPromos.map((p) => (
                <tr
                  key={p.id}
                  draggable={userPerms.editar && !apiMode}
                  onDragStart={(e) => handleDragStart(e, p.id)}
                  onDragOver={handleDragOver}
                  onDrop={(e) => handleDrop(e, p.id)}
                  className={`hover:bg-gray-50/50 dark:hover:bg-gray-700/20 transition-colors ${
                    draggedId === p.id ? 'opacity-40 bg-yellow-500/10' : ''
                  } ${userPerms.editar && !apiMode ? 'cursor-grab active:cursor-grabbing' : ''}`}
                >
                  <td className="px-6 py-4 text-sm font-semibold text-gray-400 select-none">
                    ⋮⋮
                  </td>
                  <td className={`px-6 py-4 text-sm font-bold ${ds.text}`}>
                    <div>{p.nombre}</div>
                    {p.sucursal_nombre && (
                      <span className={`text-[10px] font-medium ${ds.muted}`}>
                        Sede: {p.sucursal_nombre}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-sm">
                    <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-500 font-semibold text-xs">
                      {getValorFormatted(p)}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm">
                    <span className="font-semibold text-xs text-gray-500 uppercase tracking-wide">
                      {renderAplicaLabel(p)}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm">
                    {p.codigo ? (
                      <span className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-mono font-bold text-xs">
                        {p.codigo}
                      </span>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-sm">
                    <span className="flex items-center gap-1.5 text-xs text-gray-500">
                      <FaCalendarAlt size={11} />{' '}
                      {p.vigenciaDesde
                        ? p.vigenciaDesde.substring(2).replace(/-/g, '/')
                        : '—'}{' '}
                      -{' '}
                      {p.vigenciaHasta
                        ? p.vigenciaHasta.substring(2).replace(/-/g, '/')
                        : 'Abierta'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm">
                    <button
                      type="button"
                      disabled={!userPerms.editar}
                      onClick={() => handleToggleStatusClick(p.id, p.estado)}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition-colors flex items-center gap-1.5 cursor-pointer ${
                        p.estado === 'Activo'
                          ? 'bg-green-500/15 text-green-500'
                          : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          p.estado === 'Activo' ? 'bg-green-500' : 'bg-red-500'
                        }`}
                      />
                      {p.estado}
                    </button>
                  </td>
                  {userPerms.editar || userPerms.eliminar ? (
                    <td className="px-6 py-4 text-sm text-right">
                      <div className="flex justify-end gap-2">
                        {userPerms.editar && (
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(p)}
                            className="p-1.5 rounded-lg text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-400 hover:text-white"
                            title="Editar Promoción"
                          >
                            <FaPencilAlt size={12} />
                          </button>
                        )}
                        {userPerms.eliminar && (
                          <button
                            type="button"
                            onClick={() => handleDeleteClick(p.id)}
                            className="p-1.5 rounded-lg text-xs font-semibold bg-red-500/10 hover:bg-red-500/25 text-red-500 transition-colors"
                            title="Eliminar Promoción"
                          >
                            <FaTrash size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
              {displayedPromos.length === 0 && (
                <tr>
                  <td colSpan="8" className={`text-center py-10 ${ds.muted} text-sm`}>
                    No hay promociones registradas o activas con los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Paginación estándar RN-10 (25 registros) */}
        <PaginationBar
          currentPage={safePage}
          totalItems={totalItems}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="promociones"
          className="rounded-2xl"
        />
      </div>

      {/* CREATE / EDIT PROMOTION MODAL FLOW */}
      {modalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          {modalStep === 1 ? (
            <div className={`w-full max-w-2xl rounded-2xl p-6 flex flex-col gap-4 ${ds.cardBg} border shadow-2xl relative`}>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className={`absolute top-4 right-4 ${ds.muted} hover:${ds.text}`}
              >
                <FaTimes size={18} />
              </button>

              <div>
                <h3 className={`text-xl font-bold ${ds.text}`}>
                  Nueva Promoción: Elija un tipo
                </h3>
                <p className={`text-sm mt-1 ${ds.muted}`}>
                  Cada tipo de promoción tiene diferentes opciones. Elija la plantilla que mejor se adapte a su campaña.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                <button
                  type="button"
                  onClick={() => handleChooseType('product')}
                  className={`p-5 rounded-2xl border text-left flex flex-col gap-3 group transition-all duration-300 hover:scale-[1.02] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-gray-800/40 border-gray-700 hover:border-yellow-400/50 hover:bg-gray-750'
                      : 'bg-gray-50 border-gray-200 hover:border-yellow-500/50 hover:bg-yellow-500/5'
                  }`}
                >
                  <FaPercentage className="text-yellow-500" size={24} />
                  <div>
                    <h4 className={`font-bold text-sm ${ds.text}`}>
                      Descuento en productos
                    </h4>
                    <p className={`text-[11px] mt-1 ${ds.muted}`}>
                      Aplica descuentos a productos, servicios, familias o categorías específicas.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleChooseType('order')}
                  className={`p-5 rounded-2xl border text-left flex flex-col gap-3 group transition-all duration-300 hover:scale-[1.02] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-gray-800/40 border-gray-700 hover:border-yellow-400/50 hover:bg-gray-750'
                      : 'bg-gray-50 border-gray-200 hover:border-yellow-500/50 hover:bg-yellow-500/5'
                  }`}
                >
                  <FaReceipt className="text-yellow-500" size={24} />
                  <div>
                    <h4 className={`font-bold text-sm ${ds.text}`}>
                      Descuento en el pedido
                    </h4>
                    <p className={`text-[11px] mt-1 ${ds.muted}`}>
                      Aplica un descuento al importe total de la venta (ej. S/. 10.00 en compras sobre S/. 100).
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleChooseType('qty')}
                  className={`p-5 rounded-2xl border text-left flex flex-col gap-3 group transition-all duration-300 hover:scale-[1.02] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-gray-800/40 border-gray-700 hover:border-yellow-400/50 hover:bg-gray-750'
                      : 'bg-gray-50 border-gray-200 hover:border-yellow-500/50 hover:bg-yellow-500/5'
                  }`}
                >
                  <FaGift className="text-yellow-500" size={24} />
                  <div>
                    <h4 className={`font-bold text-sm ${ds.text}`}>
                      Compra X y obtén Y
                    </h4>
                    <p className={`text-[11px] mt-1 ${ds.muted}`}>
                      Crea ofertas por cantidad, como &ldquo;compra 3 y paga 2&rdquo; o &ldquo;la segunda unidad al 50%&rdquo;.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleChooseType('coupon')}
                  className={`p-5 rounded-2xl border text-left flex flex-col gap-3 group transition-all duration-300 hover:scale-[1.02] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-gray-800/40 border-gray-700 hover:border-yellow-400/50 hover:bg-gray-750'
                      : 'bg-gray-50 border-gray-200 hover:border-yellow-500/50 hover:bg-yellow-500/5'
                  }`}
                >
                  <FaTicketAlt className="text-yellow-500" size={24} />
                  <div>
                    <h4 className={`font-bold text-sm ${ds.text}`}>
                      Cupón de descuento
                    </h4>
                    <p className={`text-[11px] mt-1 ${ds.muted}`}>
                      Genera códigos promocionales que los clientes pueden canjear en el POS.
                    </p>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSaveClick}
              className={`w-full max-w-lg rounded-2xl p-6 flex flex-col gap-4 ${ds.cardBg} border shadow-2xl max-h-[90vh] overflow-y-auto`}
            >
              <div className="flex justify-between items-center border-b pb-3 border-gray-200 dark:border-gray-700">
                <h3 className={`text-lg font-bold ${ds.text}`}>
                  {editingPromo ? 'Editar Promoción' : 'Configurar Promoción'} -{' '}
                  <span className="text-yellow-500 text-sm font-semibold">
                    {getTipoLabel(form.tipo)}
                  </span>
                </h3>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className={`${ds.muted} hover:${ds.text}`}
                >
                  <FaTimes size={18} />
                </button>
              </div>

              <div className="flex flex-col gap-3">
                <div>
                  <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                    Nombre de Campaña <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={form.nombre}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, nombre: e.target.value }))
                    }
                    className={`w-full px-3 py-2 border rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                      errors.nombre ? 'border-red-500' : ''
                    }`}
                    placeholder="ej. Campaña Madre 2026"
                  />
                  {errors.nombre && (
                    <p className="text-red-400 text-xs mt-1">{errors.nombre}</p>
                  )}
                </div>

                {form.tipo === 'qty' ? (
                  <div className="border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 bg-gray-50/50 dark:bg-gray-800/30 space-y-3">
                    <p className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                      Configuración de Cantidad
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`text-xs uppercase tracking-wider block mb-1 ${ds.muted}`}>
                          Compra X unidades
                        </label>
                        <input
                          type="number"
                          value={form.qtyX}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, qtyX: e.target.value }))
                          }
                          placeholder="ej. 3"
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                            errors.qtyX ? 'border-red-500' : ''
                          }`}
                        />
                        {errors.qtyX && (
                          <p className="text-red-400 text-xs mt-1">{errors.qtyX}</p>
                        )}
                      </div>
                      <div>
                        <label className={`text-xs uppercase tracking-wider block mb-1 ${ds.muted}`}>
                          Paga Y unidades
                        </label>
                        <input
                          type="number"
                          value={form.qtyY}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, qtyY: e.target.value }))
                          }
                          placeholder="ej. 2"
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                            errors.qtyY ? 'border-red-500' : ''
                          }`}
                        />
                        {errors.qtyY && (
                          <p className="text-red-400 text-xs mt-1">{errors.qtyY}</p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`text-xs uppercase tracking-wider block mb-1 ${ds.muted}`}>
                          Tipo Beneficio
                        </label>
                        <select
                          value={form.qtyTipo}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, qtyTipo: e.target.value }))
                          }
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        >
                          <option value="gratis">Unidad(es) Gratis (ej. 3x2)</option>
                          <option value="descuento">Segunda unidad con descuento %</option>
                        </select>
                      </div>
                      {form.qtyTipo === 'descuento' && (
                        <div>
                          <label className={`text-xs uppercase tracking-wider block mb-1 ${ds.muted}`}>
                            % Descuento 2da Unidad
                          </label>
                          <input
                            type="number"
                            value={form.qtyDescuento}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                qtyDescuento: e.target.value,
                              }))
                            }
                            placeholder="ej. 50"
                            className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 bg-gray-50/50 dark:bg-gray-800/30 space-y-3">
                    <p className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                      Monto del Descuento
                    </p>
                    <div className="flex gap-2">
                      <select
                        value={form.valorTipo}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, valorTipo: e.target.value }))
                        }
                        className={`w-36 px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                      >
                        <option value="%">Porcentaje (%)</option>
                        <option value="PEN">Soles (PEN)</option>
                      </select>
                      <input
                        type="number"
                        step="any"
                        value={form.valor}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, valor: e.target.value }))
                        }
                        placeholder={form.valorTipo === '%' ? 'ej. 20' : 'ej. 15.00'}
                        className={`flex-1 px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                          errors.valor ? 'border-red-500' : ''
                        }`}
                      />
                    </div>
                    {errors.valor && (
                      <p className="text-red-400 text-xs">{errors.valor}</p>
                    )}

                    {form.tipo === 'coupon' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Código del Cupón <span className="text-red-400">*</span>
                        </label>
                        <input
                          type="text"
                          value={form.codigo}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              codigo: e.target.value.toUpperCase(),
                            }))
                          }
                          placeholder="ej. SUPER20"
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                            errors.codigo ? 'border-red-500' : ''
                          }`}
                        />
                        {errors.codigo && (
                          <p className="text-red-400 text-xs mt-1">{errors.codigo}</p>
                        )}
                      </div>
                    )}

                    {form.tipo === 'order' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Monto Mínimo de Compra
                        </label>
                        <input
                          type="number"
                          value={form.minCompra}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, minCompra: e.target.value }))
                          }
                          placeholder="ej. 100.00"
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                            errors.minCompra ? 'border-red-500' : ''
                          }`}
                        />
                        {errors.minCompra && (
                          <p className="text-red-400 text-xs mt-1">{errors.minCompra}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {form.tipo !== 'order' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                        Aplica A
                      </label>
                      <select
                        value={form.aplicaA}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            aplicaA: e.target.value,
                            aplicaId: '',
                            aplicaNombre: '',
                          }))
                        }
                        className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                      >
                        <option value="catalogo">Todo el Catálogo</option>
                        {apiMode && familiaNodes.length > 0 && (
                          <option value="familia">Familia específica</option>
                        )}
                        <option value="categoria">Categoría específica</option>
                        <option value="producto">Producto específico</option>
                        {apiMode && servicios.length > 0 && (
                          <option value="servicio">Servicio específico</option>
                        )}
                      </select>
                    </div>

                    {form.aplicaA === 'familia' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Familia
                        </label>
                        <select
                          value={form.aplicaId}
                          onChange={(e) => {
                            const selected = familiaNodes.find(
                              (f) => String(f.id) === String(e.target.value),
                            );
                            setForm((prev) => ({
                              ...prev,
                              aplicaId: e.target.value,
                              aplicaNombre: selected?.nombre || '',
                            }));
                          }}
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        >
                          <option value="">Seleccione Familia</option>
                          {familiaNodes.map((fam) => (
                            <option key={fam.id} value={fam.id}>
                              {fam.nombre}
                            </option>
                          ))}
                        </select>
                        {errors.aplicaId && (
                          <p className="text-red-400 text-xs mt-1">{errors.aplicaId}</p>
                        )}
                      </div>
                    )}

                    {form.aplicaA === 'categoria' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Categoría
                        </label>
                        {apiMode && categoriaNodes.length > 0 ? (
                          <select
                            value={form.aplicaId}
                            onChange={(e) => {
                              const selected = categoriaNodes.find(
                                (c) => String(c.id) === String(e.target.value),
                              );
                              setForm((prev) => ({
                                ...prev,
                                aplicaId: e.target.value,
                                aplicaNombre: selected?.nombre || '',
                              }));
                            }}
                            className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                          >
                            <option value="">Seleccione Categoría</option>
                            {categoriaNodes.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.nombre} ({cat.familiaNombre})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <select
                            value={form.aplicaId}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                aplicaId: e.target.value,
                                aplicaNombre: e.target.value,
                              }))
                            }
                            className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                          >
                            <option value="">Seleccione Categoría</option>
                            {[
                              ...new Set([
                                ...(categorias?.productos || []),
                                ...(categorias?.servicios || []),
                              ]),
                            ].map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        )}
                        {errors.aplicaId && (
                          <p className="text-red-400 text-xs mt-1">{errors.aplicaId}</p>
                        )}
                      </div>
                    )}

                    {form.aplicaA === 'producto' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Producto
                        </label>
                        <select
                          value={form.aplicaId}
                          onChange={(e) => {
                            const selected = productos.find(
                              (pr) => String(pr.id) === String(e.target.value),
                            );
                            setForm((prev) => ({
                              ...prev,
                              aplicaId: e.target.value,
                              aplicaNombre: selected?.nombre || '',
                            }));
                          }}
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        >
                          <option value="">Seleccione Producto</option>
                          {productos.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nombre}
                            </option>
                          ))}
                        </select>
                        {errors.aplicaId && (
                          <p className="text-red-400 text-xs mt-1">{errors.aplicaId}</p>
                        )}
                      </div>
                    )}

                    {form.aplicaA === 'servicio' && (
                      <div>
                        <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                          Servicio
                        </label>
                        <select
                          value={form.aplicaId}
                          onChange={(e) => {
                            const selected = servicios.find(
                              (sr) => String(sr.id) === String(e.target.value),
                            );
                            setForm((prev) => ({
                              ...prev,
                              aplicaId: e.target.value,
                              aplicaNombre: selected?.nombre || '',
                            }));
                          }}
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls}`}
                        >
                          <option value="">Seleccione Servicio</option>
                          {servicios.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.nombre}
                            </option>
                          ))}
                        </select>
                        {errors.aplicaId && (
                          <p className="text-red-400 text-xs mt-1">{errors.aplicaId}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Branch settings (Sucursales) */}
                <div className="border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 bg-gray-50/50 dark:bg-gray-800/30">
                  <div className="flex justify-between items-center mb-2">
                    <p className={`text-xs font-bold uppercase tracking-wider ${ds.text}`}>
                      Sucursales de Aplicación
                    </p>
                    {isGlobalScope && sucursales.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            sucursales:
                              prev.sucursales === 'global'
                                ? [String(sucursales[0].id)]
                                : 'global',
                          }))
                        }
                        className="text-[10px] font-bold text-yellow-500 hover:text-yellow-400 uppercase cursor-pointer"
                      >
                        {form.sucursales === 'global'
                          ? 'Cambiar a Sede Específica'
                          : 'Hacer Global (Todas)'}
                      </button>
                    )}
                  </div>

                  {form.sucursales === 'global' ? (
                    <p className="text-xs text-green-500 font-semibold bg-green-500/10 py-1.5 px-3 rounded-lg">
                      Aplica de forma global a todas las sucursales del sistema.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      {sucursales.map((s) => {
                        const isChecked = isSucursalChecked(s.id);
                        const disabled = !isGlobalScope;
                        return (
                          <label
                            key={s.id}
                            className={`flex items-center gap-2 text-xs font-medium ${
                              disabled ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                            } select-none`}
                          >
                            <input
                              type={apiMode ? 'radio' : 'checkbox'}
                              name="promo-sucursal"
                              checked={isChecked}
                              disabled={disabled}
                              onChange={() => handleSucursalSelect(s.id)}
                              className="w-4 h-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-400"
                            />
                            <span className={isChecked ? ds.text : ds.muted}>
                              {s.nombre}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Validity (Dates) */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                      Vigencia Desde <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={form.vigenciaDesde}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          vigenciaDesde: e.target.value,
                        }))
                      }
                      className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                        errors.vigenciaDesde ? 'border-red-500' : ''
                      }`}
                    />
                    {errors.vigenciaDesde && (
                      <p className="text-red-400 text-xs mt-1">
                        {errors.vigenciaDesde}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={`text-xs uppercase tracking-wider font-semibold block mb-1 ${ds.muted}`}>
                      Vigencia Hasta <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="date"
                      value={form.vigenciaHasta}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          vigenciaHasta: e.target.value,
                        }))
                      }
                      className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500 ${ds.inputCls} ${
                        errors.vigenciaHasta ? 'border-red-500' : ''
                      }`}
                    />
                    {errors.vigenciaHasta && (
                      <p className="text-red-400 text-xs mt-1">
                        {errors.vigenciaHasta}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex gap-3 justify-end border-t border-gray-200 dark:border-gray-700 pt-4 mt-2">
                {modalStep === 2 && !editingPromo && (
                  <button
                    type="button"
                    onClick={() => setModalStep(1)}
                    className={`px-4 py-2 rounded-xl border text-sm font-semibold transition-colors mr-auto ${
                      theme === 'dark'
                        ? 'border-gray-600 text-gray-300 hover:bg-gray-750'
                        : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    Atrás
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className={`px-4 py-2 rounded-xl border text-sm font-semibold transition-colors ${
                    theme === 'dark'
                      ? 'border-gray-600 text-gray-300 hover:bg-gray-750'
                      : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutating}
                  className="px-4 py-2 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <FaSave size={13} />{' '}
                  {editingPromo ? 'Guardar Cambios' : 'Registrar Promoción'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {showPassword && (
        <PasswordModal
          onConfirm={handlePasswordConfirmed}
          onCancel={() => {
            setShowPassword(false);
            setPendingAction(null);
          }}
          theme={theme}
          ds={ds}
          busy={mutating}
        />
      )}
    </div>
  );
};

export default Promociones;
