import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaExchangeAlt,
  FaPaperPlane,
  FaInbox,
  FaCheckCircle,
} from 'react-icons/fa';
import { useDS } from '../hooks/useDS';
import { useTraspasosQuery } from '../hooks/useCatalogoQueries';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import { useInventario } from '../context/InventarioContext';
import { isApiEnabled } from '../services/apiClient';
import {
  buildApiTransferStockOptions,
  formatCatalogoApiError,
  isLoteActivo,
} from '../services/catalogoService';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import Card from '../components/ui/Card';
import Btn from '../components/ui/Btn';
import Input from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import PaginationBar from '../components/ui/PaginationBar';
import { loadSucursales, selectCls } from '../components/rendiciones/rendicionesUtils';
import { stockOptions } from '../utils/transferRules';
import { validateTransferQuantity } from '../utils/clientValidations';

const PAGE_SIZE = 25;
const same = (a, b) => String(a ?? '') === String(b ?? '');
const dateTime = (value) => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
};
const colors = {
  PENDIENTE: 'amber',
  ACEPTADO: 'green',
  RECHAZADO: 'red',
  ANULADO: 'gray',
};

function LocationFields({
  title,
  value,
  onChange,
  branches,
  almacenes,
  lotes,
  disabledBranch,
  optionalLote = false,
  ds,
}) {
  const renderSelect = (label, field, options, disabled = false, placeholder = 'Seleccionar…') => (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select
        aria-label={`${title}: ${label}`}
        className={selectCls(ds)}
        value={value[field]}
        disabled={disabled}
        onChange={(e) =>
          onChange({
            ...value,
            [field]: e.target.value,
            ...(field === 'sucursalId'
              ? { almacenId: '', loteId: '' }
              : field === 'almacenId'
                ? { loteId: '' }
                : {}),
          })
        }
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.nombre || o.nombreLote}
          </option>
        ))}
      </select>
    </label>
  );

  const branchWarehouses = almacenes.filter(
    (a) => a.activo !== false && same(a.sucursalId, value.sucursalId),
  );
  const warehouseLotes = lotes.filter(
    (l) => same(l.almacenId, value.almacenId) && isLoteActivo(l),
  );

  return (
    <Card variant="flat" className="space-y-3">
      <h3 className="font-bold">{title}</h3>
      {renderSelect('Sucursal', 'sucursalId', branches, disabledBranch)}
      {renderSelect('Almacén', 'almacenId', branchWarehouses, !value.sucursalId)}
      {renderSelect(
        optionalLote ? 'Lote Activo (opcional si sin lote)' : 'Lote Activo',
        'loteId',
        warehouseLotes,
        !value.almacenId,
        optionalLote ? 'Sin lote específico / General' : 'Seleccionar…',
      )}
      <p className={`text-xs ${ds.muted}`}>
        Responsable de sucursal:{' '}
        {branches.find((b) => same(b.id, value.sucursalId))?.encargado
          || 'Sin encargado configurado'}
      </p>
    </Card>
  );
}

export default function Transpasos() {
  const ds = useDS();
  const navigate = useNavigate();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const {
    productos,
    almacenes,
    lotes,
    transpasos,
    operarTranspaso,
    refreshData,
  } = useInventario();
  const sucursalesQuery = useSucursalesQuery();

  const apiMode = isApiEnabled();
  const canVerTraspasos = can('logistica', 'VER_TRASPASOS');
  const canCrearTraspaso = can('logistica', 'CREAR_TRASPASO');
  const canAprobarTraspaso = can('logistica', 'APROBAR_TRASPASO');

  const branches = useMemo(() => {
    if (apiMode && Array.isArray(sucursalesQuery.data) && sucursalesQuery.data.length > 0) {
      return sucursalesQuery.data;
    }
    return loadSucursales();
  }, [apiMode, sucursalesQuery.data]);

  const ownBranches = useMemo(
    () =>
      branches.filter(
        (b) => isGlobalScope || same(b.id, effectiveSucursalId),
      ),
    [branches, effectiveSucursalId, isGlobalScope],
  );

  const defaultBranchId = String(
    effectiveSucursalId || ownBranches[0]?.id || branches[0]?.id || '',
  );

  const [tab, setTab] = useState(() => (canCrearTraspaso ? 'enviar' : 'recibir'));
  const [origen, setOrigen] = useState(() => ({
    sucursalId: defaultBranchId,
    almacenId: '',
    loteId: '',
  }));
  const [destino, setDestino] = useState(() => ({
    sucursalId: defaultBranchId,
    almacenId: '',
    loteId: '',
  }));
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [observacion, setObservacion] = useState('');
  const [motivos, setMotivos] = useState({});
  const [notice, setNotice] = useState(null);
  const [syncBanner, setSyncBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('TODOS');
  const [currentPage, setCurrentPage] = useState(1);

  // Use effective branch ID if defaultBranchId resolved asynchronously from sucursalesQuery
  const effectiveOrigen = useMemo(
    () => ({
      ...origen,
      sucursalId: origen.sucursalId || defaultBranchId,
    }),
    [defaultBranchId, origen],
  );
  const effectiveDestino = useMemo(
    () => ({
      ...destino,
      sucursalId: destino.sucursalId || defaultBranchId,
    }),
    [defaultBranchId, destino],
  );

  // Server-side paginated query (limit = 25)
  const traspasosQueryParams = useMemo(
    () => ({
      estado: status === 'TODOS' ? undefined : status,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    }),
    [currentPage, status],
  );
  const traspasosPageQuery = useTraspasosQuery(traspasosQueryParams, {
    enabled: canVerTraspasos,
  });

  // Origin stock options: API positions (existencias) when API active, untouched stockOptions() offline
  const allOptions = useMemo(() => {
    if (apiMode) {
      const apiOpts = buildApiTransferStockOptions(productos);
      if (apiOpts.length > 0) return apiOpts;
    }
    return stockOptions(productos, lotes);
  }, [apiMode, lotes, productos]);

  const options = useMemo(
    () =>
      allOptions.filter((o) => {
        if (!same(o.almacenId, effectiveOrigen.almacenId)) return false;
        if (apiMode) {
          if (!same(o.loteId || '', effectiveOrigen.loteId || '')) return false;
        } else if (!same(o.loteId, effectiveOrigen.loteId)) {
          return false;
        }
        return o.stock > 0;
      }),
    [allOptions, apiMode, effectiveOrigen.almacenId, effectiveOrigen.loteId],
  );

  const option = options.find((o) => o.key === selected);

  // Filtered records & pagination
  const filteredRecords = useMemo(() => {
    const baseList = apiMode
      ? (traspasosPageQuery.data?.items ?? [])
      : transpasos;
    return baseList.filter((t) => {
      const side = tab === 'enviar' ? 'origen' : 'destino';
      const inScope =
        isGlobalScope || same(t[side]?.sucursalId, effectiveSucursalId);
      const matchesStatus = status === 'TODOS' || t.estado === status;
      return inScope && matchesStatus;
    });
  }, [
    apiMode,
    effectiveSucursalId,
    isGlobalScope,
    status,
    tab,
    transpasos,
    traspasosPageQuery.data,
  ]);

  const totalItemsCount = apiMode
    ? Number(traspasosPageQuery.data?.total ?? filteredRecords.length)
    : filteredRecords.length;
  const totalPages = Math.max(1, Math.ceil(totalItemsCount / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const displayedRecords = useMemo(() => {
    if (apiMode) return filteredRecords;
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRecords.slice(start, start + PAGE_SIZE);
  }, [apiMode, filteredRecords, safePage]);

  const pendingCount = useMemo(
    () =>
      transpasos.filter(
        (t) =>
          t.estado === 'PENDIENTE'
          && (isGlobalScope || same(t.destino?.sucursalId, effectiveSucursalId)),
      ).length,
    [effectiveSucursalId, isGlobalScope, transpasos],
  );

  const handleManualRefresh = async () => {
    setNotice(null);
    try {
      if (apiMode) {
        await Promise.all([
          refreshData(),
          canVerTraspasos ? traspasosPageQuery.refetch() : Promise.resolve(),
        ]);
        setSyncBanner('Traspasos sincronizados con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } else {
        await refreshData();
      }
    } catch (err) {
      setNotice({
        error: true,
        text: formatCatalogoApiError(err, 'No se pudo refrescar los traspasos.'),
      });
    }
  };

  function addItem() {
    if (!option) {
      setNotice({ error: true, text: 'Selecciona un producto o variante.' });
      return;
    }
    const error = validateTransferQuantity(cantidad, option.decimal, option.stock);
    if (error) {
      setNotice({ error: true, text: error });
      return;
    }
    if (
      items.some(
        (i) =>
          same(i.productoId, option.productoId)
          && same(i.varianteId || '', option.varianteId || ''),
      )
    ) {
      setNotice({
        error: true,
        text: 'Este producto o variante ya está en la lista. Quítalo para cambiar la cantidad.',
      });
      return;
    }
    setItems([...items, { ...option, cantidad: Number(cantidad) }]);
    setSelected('');
    setCantidad('');
    setNotice(null);
  }

  async function execute(command) {
    if (command.type === 'ENVIAR' && !canCrearTraspaso) {
      setNotice({
        error: true,
        text: 'Tu rol no cuenta con el permiso CREAR_TRASPASO.',
      });
      return;
    }
    if (['ACEPTAR', 'RECHAZAR'].includes(command.type) && !canAprobarTraspaso) {
      setNotice({
        error: true,
        text: 'Tu rol no cuenta con el permiso APROBAR_TRASPASO.',
      });
      return;
    }
    if (command.type === 'RECHAZAR') {
      const cleanMotivo = String(command.motivo || '').trim();
      if (cleanMotivo.length < 3) {
        setNotice({
          error: true,
          text: 'Ingresa un motivo de rechazo válido (mínimo 3 caracteres).',
        });
        return;
      }
    }

    setBusy(true);
    setNotice(null);
    try {
      const record = await operarTranspaso(command);
      const labelCode = record.codigo || record.id;
      setNotice({
        text: `${labelCode}: ${
          record.estado === 'PENDIENTE'
            ? 'envío confirmado, pendiente de recepción'
            : record.estado.toLowerCase()
        }.`,
      });
      if (command.type === 'ENVIAR') {
        setItems([]);
        setObservacion('');
        setSelected('');
        setCantidad('');
      }
      if (command.type === 'RECHAZAR') {
        setMotivos((prev) => ({ ...prev, [command.id]: '' }));
      }
    } catch (error) {
      setNotice({
        error: true,
        text: formatCatalogoApiError(error, error?.message || 'Error al procesar el traspaso.'),
      });
    } finally {
      setBusy(false);
    }
  }

  if (!canVerTraspasos && !canCrearTraspaso && !canAprobarTraspaso) {
    return (
      <EmptyState
        title="Sin acceso a traspasos"
        message="Tu rol no cuenta con permisos en Logística para consultar, enviar o aprobar traspasos."
      />
    );
  }

  const canConfirmSend =
    canCrearTraspaso
    && !busy
    && items.length > 0
    && Boolean(effectiveOrigen.almacenId)
    && Boolean(effectiveDestino.almacenId)
    && (apiMode ? true : Boolean(effectiveDestino.loteId));

  return (
    <div className={`flex flex-col min-h-full -m-6 ${ds.pageBg} ${ds.text}`}>
      <PageHeader
        onBack={() => navigate('/principal')}
        right={<RefreshButton onRefresh={handleManualRefresh} />}
      />
      <div className="flex flex-col gap-5 px-6 md:px-10 py-6">
        {syncBanner && (
          <div
            role="status"
            className="px-4 py-2 rounded-xl border border-green-500/40 bg-green-500/10 text-green-500 text-xs font-semibold flex items-center gap-2"
          >
            <FaCheckCircle />
            <span>{syncBanner}</span>
          </div>
        )}

        <div>
          <h1 className="text-2xl font-bold flex items-center gap-3">
            <FaExchangeAlt className="text-yellow-500" /> Traspasos Logísticos
          </h1>
          <p className={`mt-1 text-sm ${ds.muted}`}>
            Envía y recibe inventario entre sucursales, almacenes y lotes con trazabilidad en Kardex.
          </p>
        </div>

        <div className="flex flex-wrap gap-3" role="group" aria-label="Apartados de traspasos">
          <Btn
            variant={tab === 'enviar' ? 'primary' : 'secondary'}
            leftIcon={<FaPaperPlane />}
            aria-pressed={tab === 'enviar'}
            onClick={() => { setTab('enviar'); setCurrentPage(1); }}
          >
            Traspasar / Enviar
          </Btn>
          <Btn
            variant={tab === 'recibir' ? 'primary' : 'secondary'}
            leftIcon={<FaInbox />}
            aria-pressed={tab === 'recibir'}
            onClick={() => { setTab('recibir'); setCurrentPage(1); }}
          >
            Traspasar / Recibir ({pendingCount})
          </Btn>
        </div>

        {notice && (
          <Card
            role={notice.error ? 'alert' : 'status'}
            className={
              notice.error
                ? 'border-red-500 text-red-500'
                : 'border-green-500 text-green-600'
            }
          >
            {notice.text}
          </Card>
        )}

        {tab === 'enviar' && canCrearTraspaso && (
          <Card className="space-y-5">
            <h2 className="font-bold text-lg">Nuevo envío</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <LocationFields
                title="Origen"
                value={effectiveOrigen}
                onChange={(value) => {
                  setOrigen(value);
                  setItems([]);
                  setSelected('');
                }}
                branches={ownBranches}
                almacenes={almacenes}
                lotes={lotes}
                disabledBranch={!isGlobalScope}
                optionalLote={apiMode}
                ds={ds}
              />
              <LocationFields
                title="Destino"
                value={effectiveDestino}
                onChange={setDestino}
                branches={branches}
                almacenes={almacenes}
                lotes={lotes}
                optionalLote={apiMode}
                ds={ds}
              />
            </div>
            <p className={`text-sm ${ds.muted}`}>
              Puedes enviar a tu propia sucursal seleccionando otro almacén o lote activo.
            </p>
            <div className="grid md:grid-cols-[2fr_1fr_auto] gap-3 items-end">
              <label className="text-sm font-medium flex flex-col gap-1">
                Producto / variante
                <select
                  className={selectCls(ds)}
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setCantidad('');
                  }}
                >
                  <option value="">Seleccionar producto…</option>
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.nombre}
                      {o.variante !== '-' ? ` · ${o.variante}` : ''} — {o.stock}{' '}
                      {o.unidadMedida}
                    </option>
                  ))}
                </select>
              </label>
              <Input
                aria-label="Cantidad a enviar"
                label={`Cantidad / medida${option ? ` (${option.unidadMedida})` : ''}`}
                type="number"
                min={option?.decimal ? '0.001' : '1'}
                step={option?.decimal ? '0.001' : '1'}
                max={option?.stock}
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
              />
              <Btn variant="secondary" onClick={addItem} disabled={!option || busy}>
                Agregar
              </Btn>
            </div>
            {effectiveOrigen.almacenId && options.length === 0 && (
              <p className={ds.muted}>
                No hay stock disponible en la ubicación de origen seleccionada.
              </p>
            )}
            {items.length > 0 && (
              <div className="space-y-2">
                {items.map((i) => (
                  <div
                    key={i.key}
                    className={`flex flex-wrap items-center justify-between gap-3 border-b pb-2 ${ds.divider}`}
                  >
                    <div>
                      <p className="font-medium">{i.nombre}</p>
                      <p className={`text-sm ${ds.muted}`}>
                        {i.variante} · {i.cantidad} {i.unidadMedida}
                      </p>
                    </div>
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setItems(items.filter((row) => row.key !== i.key))}
                    >
                      Quitar
                    </Btn>
                  </div>
                ))}
              </div>
            )}
            <Input
              label="Observación del envío"
              as="textarea"
              maxLength={500}
              value={observacion}
              onChange={(e) => setObservacion(e.target.value)}
            />
            <p className={`text-sm ${ds.muted}`}>
              Al confirmar, el stock sale inmediatamente del origen (`TRASPASO_SALIDA`) y queda en tránsito hasta su aceptación. Un rechazo lo restituye al origen.
            </p>
            <Btn
              disabled={!canConfirmSend}
              leftIcon={<FaPaperPlane />}
              onClick={() =>
                execute({
                  type: 'ENVIAR',
                  origen: effectiveOrigen,
                  destino: effectiveDestino,
                  items,
                  observacion,
                })
              }
            >
              {busy ? 'Enviando…' : 'Confirmar envío'}
            </Btn>
          </Card>
        )}

        <div className="flex flex-wrap justify-between items-center gap-3">
          <h2 className="font-bold text-lg">
            {tab === 'enviar' ? 'Registro de envíos' : 'Recepciones y confirmaciones'}
          </h2>
          <label className="flex items-center gap-2 text-sm">
            Estado
            <select
              className={selectCls(ds)}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="TODOS">Todos</option>
              {['PENDIENTE', 'ACEPTADO', 'RECHAZADO'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>

        {!displayedRecords.length && (
          <Card>
            <EmptyState
              icon={<FaInbox />}
              title="No hay traspasos"
              message="Los envíos y sus confirmaciones aparecerán aquí."
            />
          </Card>
        )}

        {displayedRecords.map((t) => {
          const motivoVal = motivos[t.id] || '';
          const canRejectNow = motivoVal.trim().length >= 3 && !busy;

          return (
            <Card key={t.id} className="space-y-4">
              <div className="flex flex-wrap gap-3 justify-between">
                <h3 className="font-bold break-all">{t.codigo || t.id}</h3>
                <Badge color={colors[t.estado] || 'gray'} dot>
                  {t.estado}
                </Badge>
              </div>
              <div className="grid md:grid-cols-2 gap-4 text-sm">
                {['origen', 'destino'].map((side) => (
                  <div key={side}>
                    <p className="font-bold">
                      {side === 'origen' ? 'Desde' : 'Hacia'} {t[side]?.sucursalNombre}
                    </p>
                    <p>
                      {t[side]?.almacenNombre} · {t[side]?.loteNombre}
                    </p>
                    <p className={ds.muted}>
                      Responsable de sucursal: {t[side]?.encargado}
                    </p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className={ds.muted}>
                    <tr>
                      <th className="py-2">Producto</th>
                      <th>Variante / SKU</th>
                      <th className="text-right">Cantidad / medida</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(t.items || []).map((i) => (
                      <tr key={i.key} className={`border-t ${ds.divider}`}>
                        <td className="py-2 pr-3">{i.nombre}</td>
                        <td>
                          {i.variante}
                          <span className={`block text-xs ${ds.muted}`}>{i.sku}</span>
                        </td>
                        <td className="text-right">
                          {i.cantidad} {i.unidadMedida}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {t.observacion && <p className="text-sm">Observación: {t.observacion}</p>}
              <p className={`text-sm ${ds.muted}`}>
                Enviado por {t.enviadoPor?.nombre} · {dateTime(t.fechaEnvio)} (Lima)
              </p>
              {t.resueltoPor && (
                <p className="text-sm">
                  {t.estado === 'ACEPTADO' ? 'Aceptado' : 'Rechazado'} por{' '}
                  {t.resueltoPor.nombre} · {dateTime(t.fechaResolucion)} (Lima)
                  {t.motivoRechazo && ` · Motivo: ${t.motivoRechazo}`}
                </p>
              )}
              {tab === 'recibir'
                && t.estado === 'PENDIENTE'
                && canAprobarTraspaso
                && (isGlobalScope || same(t.destino?.sucursalId, effectiveSucursalId)) && (
                  <div className="space-y-3">
                    <Input
                      aria-label={`Motivo de rechazo ${t.codigo || t.id}`}
                      label="Motivo de rechazo (mín. 3 caracteres para rechazar)"
                      maxLength={500}
                      value={motivoVal}
                      onChange={(e) =>
                        setMotivos({ ...motivos, [t.id]: e.target.value })
                      }
                    />
                    <div className="flex gap-3">
                      <Btn
                        disabled={busy}
                        onClick={() => execute({ type: 'ACEPTAR', id: t.id })}
                      >
                        Aceptar recepción
                      </Btn>
                      <Btn
                        variant="danger"
                        disabled={!canRejectNow}
                        onClick={() =>
                          execute({
                            type: 'RECHAZAR',
                            id: t.id,
                            motivo: motivoVal.trim(),
                          })
                        }
                      >
                        Rechazar
                      </Btn>
                    </div>
                  </div>
                )}
            </Card>
          );
        })}

        <PaginationBar
          currentPage={safePage}
          totalItems={totalItemsCount}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="traspasos"
        />
      </div>
    </div>
  );
}
