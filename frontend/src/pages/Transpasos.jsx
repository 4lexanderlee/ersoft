import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaExchangeAlt, FaPaperPlane, FaInbox } from 'react-icons/fa';
import { useDS } from '../hooks/useDS';
import { usePermission } from '../hooks/usePermission';
import { useInventario } from '../context/InventarioContext';
import PageHeader from '../components/ui/PageHeader';
import RefreshButton from '../components/ui/RefreshButton';
import Card from '../components/ui/Card';
import Btn from '../components/ui/Btn';
import Input from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { loadSucursales, selectCls } from '../components/rendiciones/rendicionesUtils';
import { stockOptions } from '../utils/transferRules';
import { validateTransferQuantity } from '../utils/clientValidations';

const same = (a, b) => String(a) === String(b);
const dateTime = value => new Date(value).toLocaleString('es-PE', { timeZone: 'America/Lima', dateStyle: 'medium', timeStyle: 'medium' });
const colors = { PENDIENTE: 'amber', ACEPTADO: 'green', RECHAZADO: 'red' };

function LocationFields({ title, value, onChange, branches, almacenes, lotes, disabledBranch, ds }) {
  const select = (label, field, options, disabled = false) => (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select aria-label={`${title}: ${label}`} className={selectCls(ds)} value={value[field]} disabled={disabled} onChange={e => onChange({ ...value, [field]: e.target.value, ...(field === 'sucursalId' ? { almacenId: '', loteId: '' } : field === 'almacenId' ? { loteId: '' } : {}) })}>
        <option value="">Seleccionar…</option>
        {options.map(o => <option key={o.id} value={o.id}>{o.nombre || o.nombreLote}</option>)}
      </select>
    </label>
  );
  return <Card variant="flat" className="space-y-3">
    <h3 className="font-bold">{title}</h3>
    {select('Sucursal', 'sucursalId', branches, disabledBranch)}
    {select('Almacén', 'almacenId', almacenes.filter(a => same(a.sucursalId, value.sucursalId)))}
    {select('Lote', 'loteId', lotes.filter(l => same(l.almacenId, value.almacenId) && l.estado === 'Activo'))}
    <p className={`text-xs ${ds.muted}`}>Responsable de sucursal: {branches.find(b => same(b.id, value.sucursalId))?.encargado || 'Sin encargado configurado'}</p>
  </Card>;
}

export default function Transpasos() {
  const ds = useDS();
  const navigate = useNavigate();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { productos, almacenes, lotes, transpasos, operarTranspaso, refreshData } = useInventario();
  const branches = loadSucursales();
  const ownBranches = branches.filter(b => isGlobalScope || same(b.id, effectiveSucursalId));
  const [tab, setTab] = useState('enviar');
  const [origen, setOrigen] = useState({ sucursalId: String(effectiveSucursalId || ownBranches[0]?.id || ''), almacenId: '', loteId: '' });
  const [destino, setDestino] = useState({ sucursalId: String(effectiveSucursalId || ownBranches[0]?.id || ''), almacenId: '', loteId: '' });
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [observacion, setObservacion] = useState('');
  const [motivos, setMotivos] = useState({});
  const [notice, setNotice] = useState(null);
  const [status, setStatus] = useState('TODOS');
  const options = stockOptions(productos, lotes).filter(o => same(o.almacenId, origen.almacenId) && same(o.loteId, origen.loteId) && o.stock > 0);
  const option = options.find(o => o.key === selected);
  const permitted = can('inventario', 'TRANSPASAR');
  const records = transpasos.filter(t => (isGlobalScope || same(t[tab === 'enviar' ? 'origen' : 'destino'].sucursalId, effectiveSucursalId)) && (status === 'TODOS' || t.estado === status));
  const pending = transpasos.filter(t => t.estado === 'PENDIENTE' && (isGlobalScope || same(t.destino.sucursalId, effectiveSucursalId))).length;

  function addItem() {
    if (!option) return setNotice({ error: true, text: 'Selecciona un producto o variante.' });
    const error = validateTransferQuantity(cantidad, option.decimal, option.stock);
    if (error) return setNotice({ error: true, text: error });
    if (items.some(i => i.key === option.key)) return setNotice({ error: true, text: 'Este producto ya está en la lista. Quítalo para cambiar la cantidad.' });
    setItems([...items, { ...option, cantidad: Number(cantidad) }]);
    setSelected(''); setCantidad(''); setNotice(null);
  }
  function execute(command) {
    try {
      const record = operarTranspaso(command);
      setNotice({ text: `${record.id}: ${record.estado === 'PENDIENTE' ? 'envío confirmado, pendiente de recepción' : record.estado.toLowerCase()}.` });
      if (command.type === 'ENVIAR') { setItems([]); setObservacion(''); setSelected(''); setCantidad(''); }
    } catch (error) { setNotice({ error: true, text: error.message }); }
  }
  if (!permitted) return <EmptyState title="Sin acceso a traspasos" message="Tu rol no permite enviar ni recibir inventario." />;

  return <div className={`flex flex-col min-h-full -m-6 ${ds.pageBg} ${ds.text}`}>
    <PageHeader onBack={() => navigate('/principal')} right={<RefreshButton onRefresh={refreshData} />} />
    <div className="flex flex-col gap-5 px-6 md:px-10 py-6">
    <div>
      <h1 className="text-2xl font-bold flex items-center gap-3"><FaExchangeAlt className="text-yellow-500" /> Traspasos</h1>
      <p className={`mt-1 text-sm ${ds.muted}`}>Envía y recibe inventario entre sucursales, almacenes y lotes.</p>
    </div>
    <div className="flex flex-wrap gap-3" role="group" aria-label="Apartados de traspasos">
      <Btn variant={tab === 'enviar' ? 'primary' : 'secondary'} leftIcon={<FaPaperPlane />} aria-pressed={tab === 'enviar'} onClick={() => setTab('enviar')}>Traspasar / Enviar</Btn>
      <Btn variant={tab === 'recibir' ? 'primary' : 'secondary'} leftIcon={<FaInbox />} aria-pressed={tab === 'recibir'} onClick={() => setTab('recibir')}>Traspasar / Recibir ({pending})</Btn>
    </div>
    {notice && <Card role={notice.error ? 'alert' : 'status'} className={notice.error ? 'border-red-500 text-red-500' : 'border-green-500 text-green-600'}>{notice.text}</Card>}
    {tab === 'enviar' && <Card className="space-y-5">
      <h2 className="font-bold text-lg">Nuevo envío</h2>
      <div className="grid md:grid-cols-2 gap-4">
        <LocationFields title="Origen" value={origen} onChange={value => { setOrigen(value); setItems([]); setSelected(''); }} branches={ownBranches} almacenes={almacenes} lotes={lotes} disabledBranch={!isGlobalScope} ds={ds} />
        <LocationFields title="Destino" value={destino} onChange={setDestino} branches={branches} almacenes={almacenes} lotes={lotes} ds={ds} />
      </div>
      <p className={`text-sm ${ds.muted}`}>Puedes enviar a tu propia sucursal seleccionando otro lote. Solo se muestran lotes activos.</p>
      <div className="grid md:grid-cols-[2fr_1fr_auto] gap-3 items-end">
        <label className="text-sm font-medium flex flex-col gap-1">Producto / variante
          <select className={selectCls(ds)} value={selected} onChange={e => { setSelected(e.target.value); setCantidad(''); }}>
            <option value="">Seleccionar producto…</option>
            {options.map(o => <option key={o.key} value={o.key}>{o.nombre}{o.variante !== '-' ? ` · ${o.variante}` : ''} — {o.stock} {o.unidadMedida}</option>)}
          </select>
        </label>
        <Input aria-label="Cantidad a enviar" label={`Cantidad / medida${option ? ` (${option.unidadMedida})` : ''}`} type="number" min={option?.decimal ? '0.001' : '1'} step={option?.decimal ? '0.001' : '1'} max={option?.stock} value={cantidad} onChange={e => setCantidad(e.target.value)} />
        <Btn variant="secondary" onClick={addItem} disabled={!option}>Agregar</Btn>
      </div>
      {origen.loteId && options.length === 0 && <p className={ds.muted}>No hay stock disponible en este lote.</p>}
      {items.length > 0 && <div className="space-y-2">{items.map(i => <div key={i.key} className={`flex flex-wrap items-center justify-between gap-3 border-b pb-2 ${ds.divider}`}>
        <div><p className="font-medium">{i.nombre}</p><p className={`text-sm ${ds.muted}`}>{i.variante} · {i.cantidad} {i.unidadMedida}</p></div>
        <Btn size="sm" variant="ghost" onClick={() => setItems(items.filter(row => row.key !== i.key))}>Quitar</Btn>
      </div>)}</div>}
      <Input label="Observación del envío" as="textarea" maxLength={500} value={observacion} onChange={e => setObservacion(e.target.value)} />
      <p className={`text-sm ${ds.muted}`}>Al confirmar, el stock sale del origen y queda en tránsito hasta la aceptación. Un rechazo lo devuelve al origen.</p>
      <Btn disabled={!permitted || !items.length || !destino.loteId} leftIcon={<FaPaperPlane />} onClick={() => execute({ type: 'ENVIAR', origen, destino, items, observacion })}>Confirmar envío</Btn>
    </Card>}
    <div className="flex flex-wrap justify-between items-center gap-3">
      <h2 className="font-bold text-lg">{tab === 'enviar' ? 'Registro de envíos' : 'Recepciones y confirmaciones'}</h2>
      <label className="flex items-center gap-2 text-sm">Estado
        <select className={selectCls(ds)} value={status} onChange={e => setStatus(e.target.value)}>
          <option value="TODOS">Todos</option>{Object.keys(colors).map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
    </div>
    {!records.length && <Card><EmptyState icon={<FaInbox />} title="No hay traspasos" message="Los envíos y sus confirmaciones aparecerán aquí." /></Card>}
    {records.map(t => <Card key={t.id} className="space-y-4">
      <div className="flex flex-wrap gap-3 justify-between"><h3 className="font-bold break-all">{t.id}</h3><Badge color={colors[t.estado]} dot>{t.estado}</Badge></div>
      <div className="grid md:grid-cols-2 gap-4 text-sm">{['origen', 'destino'].map(side => <div key={side}>
        <p className="font-bold">{side === 'origen' ? 'Desde' : 'Hacia'} {t[side].sucursalNombre}</p>
        <p>{t[side].almacenNombre} · {t[side].loteNombre}</p>
        <p className={ds.muted}>Responsable de sucursal: {t[side].encargado}</p>
      </div>)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm text-left">
        <thead className={ds.muted}><tr><th className="py-2">Producto</th><th>Variante / SKU</th><th className="text-right">Cantidad / medida</th></tr></thead>
        <tbody>{t.items.map(i => <tr key={i.key} className={`border-t ${ds.divider}`}><td className="py-2 pr-3">{i.nombre}</td><td>{i.variante}<span className={`block text-xs ${ds.muted}`}>{i.sku}</span></td><td className="text-right">{i.cantidad} {i.unidadMedida}</td></tr>)}</tbody>
      </table></div>
      {t.observacion && <p className="text-sm">Observación: {t.observacion}</p>}
      <p className={`text-sm ${ds.muted}`}>Enviado por {t.enviadoPor.nombre} · {dateTime(t.fechaEnvio)} (Lima)</p>
      {t.resueltoPor && <p className="text-sm">{t.estado === 'ACEPTADO' ? 'Aceptado' : 'Rechazado'} por {t.resueltoPor.nombre} · {dateTime(t.fechaResolucion)} (Lima){t.motivoRechazo && ` · Motivo: ${t.motivoRechazo}`}</p>}
      {tab === 'recibir' && t.estado === 'PENDIENTE' && permitted && (isGlobalScope || same(t.destino.sucursalId, effectiveSucursalId)) && <div className="space-y-3">
        <Input aria-label={`Motivo de rechazo ${t.id}`} label="Motivo (obligatorio para rechazar)" maxLength={500} value={motivos[t.id] || ''} onChange={e => setMotivos({ ...motivos, [t.id]: e.target.value })} />
        <div className="flex gap-3"><Btn onClick={() => execute({ type: 'ACEPTAR', id: t.id })}>Aceptar recepción</Btn><Btn variant="danger" disabled={!motivos[t.id]?.trim()} onClick={() => execute({ type: 'RECHAZAR', id: t.id, motivo: motivos[t.id] })}>Rechazar</Btn></div>
      </div>}
    </Card>)}
    </div>
  </div>;
}
