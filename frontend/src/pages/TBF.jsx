import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useInventario } from '../context/InventarioContext';
import { useEmpresa } from '../context/EmpresaContext';
import { useDS } from '../hooks/useDS';
import { usePermission } from '../hooks/usePermission';
import { logAuditAction } from '../data/simulatedAudit';
import {
  FaBan, FaFilter, FaFileInvoiceDollar, FaTrash, FaCheckSquare,
  FaFilePdf, FaFileCode, FaCheckCircle, FaSyncAlt, FaTimes, FaLink,
} from 'react-icons/fa';
import { MdCalendarToday } from 'react-icons/md';
import PageHeader from '../components/ui/PageHeader';
import Btn from '../components/ui/Btn';
import Card from '../components/ui/Card';
import Input from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import RefreshButton from '../components/ui/RefreshButton';
import PaginationBar from '../components/ui/PaginationBar';

/* ─── helpers SUNAT / Nubefact API JSON V1 ─── */
const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
};

const isInternalVoucher = (record) => (
  record?.tipo === 'Ticket'
  || String(record?.id || '').startsWith('NV01')
  || record?.modo_facturacion === 'INTERNO_PRE_FORMALIZACION'
  || !['Factura', 'Boleta'].includes(record?.tipo)
);

const resolveSunatStatus = (record) => {
  if (record?.estado === 'Anulado' || record?.estado_sunat === 'ANULADO') {
    return 'ANULADO';
  }
  if (['NO_APLICA', 'PENDIENTE', 'ACEPTADO', 'ANULADO', 'EMITIDO_MANUAL_SOL', 'PENDIENTE_SOL'].includes(record?.estado_sunat)) {
    return record.estado_sunat;
  }
  if (
    record?.canal_emision === 'PORTAL_SOL_MANUAL'
    || (record?.modo_facturacion === 'HIBRIDO_MANUAL_SOL' && ['Factura', 'Boleta'].includes(record?.tipo))
  ) {
    return record?.comprobante_externo_sunat ? 'EMITIDO_MANUAL_SOL' : 'PENDIENTE_SOL';
  }
  if (isInternalVoucher(record)) return 'NO_APLICA';
  return 'PENDIENTE';
};

const SUNAT_BADGE_CONFIG = {
  NO_APLICA:          { color: 'gray',  dot: false, label: 'SUNAT: NO_APLICA' },
  PENDIENTE_SOL:      { color: 'amber', dot: true,  label: 'SUNAT: PENDIENTE_SOL' },
  EMITIDO_MANUAL_SOL: { color: 'teal',  dot: true,  label: 'SUNAT: EMITIDO_MANUAL_SOL' },
  PENDIENTE:          { color: 'amber', dot: true,  label: 'SUNAT: PENDIENTE' },
  ACEPTADO:           { color: 'green', dot: true,  label: 'SUNAT: ACEPTADO' },
  ANULADO:            { color: 'red',   dot: true,  label: 'SUNAT: ANULADO' },
};

const escapeXml = (str) => String(str ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const buildSimulatedHash = (id = '') => {
  const base = `ERSOFT-NUBEFACT-${id}-UBL21`;
  try {
    return btoa(base).slice(0, 28) + '=';
  } catch {
    return 'hashSimuladoNubefactUBL21==';
  }
};

const buildSimulatedXmlContent = (record, kind = 'XML') => {
  const empRuc = record?.empresa?.ruc || '20123456789';
  const empName = record?.empresa?.razonSocial || 'ERSOFT S.A.C.';
  const tipoCode = record?.tipo === 'Factura' ? '01' : '03';
  const clientName = record?.cliente
    ? `${record.cliente.nombre || ''} ${record.cliente.apellidos || ''}`.trim()
    : 'CLIENTES VARIOS';
  const clientDoc = record?.cliente?.documento || '-';
  const total = Number(record?.total || 0).toFixed(2);
  const gravada = Number(record?.opGravada ?? (Number(record?.total || 0) / 1.18)).toFixed(2);
  const igv = Number(record?.igvMonto ?? (Number(record?.total || 0) - Number(gravada))).toFixed(2);
  const hash = record?.codigo_hash || buildSimulatedHash(record?.id);

  if (kind === 'CDR') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.0</cbc:UBLVersionID>
  <cbc:ID>R-${escapeXml(empRuc)}-${tipoCode}-${escapeXml(record?.id)}</cbc:ID>
  <cbc:IssueDate>${escapeXml(String(record?.fecha || '').slice(0, 10))}</cbc:IssueDate>
  <cbc:Note>PSE NUBEFACT API JSON V1 - Simulacion Local ERSOFT</cbc:Note>
  <DocumentResponse>
    <Response>
      <cbc:ReferenceID>${escapeXml(record?.id)}</cbc:ReferenceID>
      <cbc:ResponseCode>${escapeXml(record?.sunat_responsecode || '0')}</cbc:ResponseCode>
      <cbc:Description>${escapeXml(record?.sunat_description || `La ${record?.tipo || 'CPE'} numero ${record?.id}, ha sido aceptada`)}</cbc:Description>
    </Response>
  </DocumentResponse>
</ar:ApplicationResponse>`;
  }

  const linesXml = (record?.items || []).map((it, idx) => `
  <InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${escapeXml(it.unidad_de_medida || 'NIU')}">${Number(it.qty || 0)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="PEN">${Number((it.qty || 0) * (it.precio || 0)).toFixed(2)}</cbc:LineExtensionAmount>
    <Item><cbc:Description>${escapeXml(it.nombre)}</cbc:Description></Item>
    <Price><cbc:PriceAmount currencyID="PEN">${Number(it.precio || 0).toFixed(2)}</cbc:PriceAmount></Price>
  </InvoiceLine>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${escapeXml(record?.id)}</cbc:ID>
  <cbc:IssueDate>${escapeXml(String(record?.fecha || '').slice(0, 10))}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${tipoCode}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode>
  <DigestValue>${escapeXml(hash)}</DigestValue>
  <AccountingSupplierParty>
    <cbc:CustomerAssignedAccountID>${escapeXml(empRuc)}</cbc:CustomerAssignedAccountID>
    <cbc:RegistrationName>${escapeXml(empName)}</cbc:RegistrationName>
  </AccountingSupplierParty>
  <AccountingCustomerParty>
    <cbc:CustomerAssignedAccountID>${escapeXml(clientDoc)}</cbc:CustomerAssignedAccountID>
    <cbc:RegistrationName>${escapeXml(clientName)}</cbc:RegistrationName>
  </AccountingCustomerParty>
  <TaxTotal>
    <cbc:TaxableAmount currencyID="PEN">${gravada}</cbc:TaxableAmount>
    <cbc:TaxAmount currencyID="PEN">${igv}</cbc:TaxAmount>
  </TaxTotal>
  <LegalMonetaryTotal>
    <cbc:PayableAmount currencyID="PEN">${total}</cbc:PayableAmount>
  </LegalMonetaryTotal>${linesXml}
</Invoice>`;
};

const triggerFileDownload = (filename, content, mimeType = 'application/xml;charset=utf-8') => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const buildTicketHTMLFromRecord = (record, defaultFormat = 'TICKET') => {
  const {
    empresa,
    items = [],
    cliente,
    tipo,
    fecha,
    total = 0,
    subtotal = 0,
    discount,
    discountAmt,
    metodoPago,
    id,
    vendedor,
    venta_al_credito = [],
    condicion_pago,
  } = record;
  const pdfFormat = ['TICKET', 'A4', 'A5'].includes(record?.formato_de_pdf)
    ? record.formato_de_pdf
    : (['TICKET', 'A4', 'A5'].includes(defaultFormat) ? defaultFormat : 'TICKET');
  const maxWidthPx = pdfFormat === 'A4' ? '740px' : pdfFormat === 'A5' ? '520px' : '320px';

  const sunatStatus = resolveSunatStatus(record);
  const date = fmtDate(fecha);
  const payLabel = {
    digital: 'Billetera electrónica',
    bank: 'Transferencia / CCI',
    cash: 'Efectivo',
    pos: 'POS',
    credit: 'Crédito',
  }[metodoPago] || metodoPago || '—';
  const clientName = cliente ? `${cliente.nombre || ''} ${cliente.apellidos || ''}`.trim() : 'Consumidor final';

  const rows = items.map(it => `
    <tr>
      <td>${escapeXml(it.nombre)}</td>
      <td style="text-align:center">${it.qty}</td>
      <td style="text-align:right">S/. ${Number(it.precio || 0).toFixed(2)}</td>
      <td style="text-align:right">S/. ${(Number(it.qty || 0) * Number(it.precio || 0)).toFixed(2)}</td>
    </tr>`).join('');

  const dscAmt = Number(discountAmt || (discount ? subtotal * discount : 0));
  const opGravada = Number(record?.opGravada ?? (Number(total || 0) / 1.18));
  const igvMonto = Number(record?.igvMonto ?? (Number(total || 0) - opGravada));
  const dscLabel = (discount > 0 && discount < 1) ? `Descuento (${(discount * 100).toFixed(0)}%)` : 'Descuento';
  const discountRow = dscAmt > 0
    ? `<tr><td colspan="3" style="text-align:right">${dscLabel}</td><td style="text-align:right;color:green">-S/. ${dscAmt.toFixed(2)}</td></tr>`
    : '';

  const cuotasHtml = condicion_pago === 'CREDITO' && Array.isArray(venta_al_credito) && venta_al_credito.length > 0
    ? `<div class="divider"></div>
       <p><strong>Cronograma de Crédito (venta_al_credito):</strong></p>
       ${venta_al_credito.map(c => `<p style="font-size:11px">• Cuota #${c.cuota} — Vence: ${escapeXml(c.fecha_de_pago)} — S/. ${Number(c.importe || 0).toFixed(2)}</p>`).join('')}`
    : '';

  const logoTag = empresa?.logoPath
    ? `<div style="text-align:center;margin-bottom:8px"><img src="${empresa.logoPath}" alt="logo" style="max-height:70px;max-width:200px;object-fit:contain" /></div>`
    : '';

  return `<!DOCTYPE html><html lang="es"><head>
    <meta charset="UTF-8">
    <title>${escapeXml(empresa?.razonSocial || 'ERSOFT')} - ${escapeXml(tipo)} ${escapeXml(id)} (${pdfFormat})</title>
    <style>
      * { margin:0; padding:0; box-sizing:border-box; }
      body { font-family:'Courier New',monospace; font-size:12px; max-width:${maxWidthPx}; margin:0 auto; padding:20px; }
      h1 { font-size:18px; text-align:center; margin-bottom:4px; }
      .center { text-align:center; }
      .divider { border-top:1px dashed #000; margin:8px 0; }
      table { width:100%; border-collapse:collapse; margin-top:6px; }
      th { border-bottom:1px solid #000; padding:4px 2px; text-align:left; font-size:11px; }
      td { padding:3px 2px; font-size:11px; }
      .total-row td { font-weight:bold; border-top:1px solid #000; }
      .footer { margin-top:16px; text-align:center; font-size:10px; }
      .anulado { color:red; font-weight:bold; text-align:center; padding:6px; border:2px solid red; margin-bottom:8px; }
    </style>
  </head><body>
    ${sunatStatus === 'ANULADO' ? `<div class="anulado">⚠ COMPROBANTE ANULADO${record?.motivo_anulacion ? `<br><small>Motivo: ${escapeXml(record.motivo_anulacion)}</small>` : ''}</div>` : ''}
    ${logoTag}
    <h1>${escapeXml(empresa?.razonSocial || 'ERSOFT')}</h1>
    <p class="center">${escapeXml(empresa?.tipoDocumento || 'RUC')}: ${escapeXml(empresa?.ruc || '—')}</p>
    <p class="center">${escapeXml(empresa?.direccion || '')}</p>
    <p class="center">Tel: ${escapeXml(empresa?.telefono || '—')}</p>
    <div class="divider"></div>
    <p class="center"><strong>N° Comprobante:</strong> ${escapeXml(id)} · <strong>Formato:</strong> ${pdfFormat}</p>
    <p><strong>Comprobante:</strong> ${escapeXml(tipo)} · <strong>Estado SUNAT:</strong> ${sunatStatus}</p>
    ${record?.comprobante_externo_sunat ? `<p><strong>N° Portal SOL:</strong> ${escapeXml(record.comprobante_externo_sunat)}</p>` : ''}
    <p><strong>Fecha:</strong> ${date}</p>
    <p><strong>Atención:</strong> ${escapeXml(vendedor || 'Vendedor')}</p>
    <p><strong>Cliente:</strong> ${escapeXml(clientName)}</p>
    ${cliente?.documento ? `<p><strong>Doc:</strong> ${escapeXml(cliente.documento)}</p>` : ''}
    <p><strong>Pago:</strong> ${escapeXml(payLabel)}</p>
    <div class="divider"></div>
    <table>
      <thead><tr><th>Descripción</th><th>Cant.</th><th>P.Unit.</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr><td colspan="3" style="text-align:right">Subtotal (sin IGV)</td><td style="text-align:right">S/. ${opGravada.toFixed(2)}</td></tr>
        <tr><td colspan="3" style="text-align:right">IGV (${record?.igvRate || 18}%)</td><td style="text-align:right">S/. ${igvMonto.toFixed(2)}</td></tr>
        ${discountRow}
        <tr class="total-row"><td colspan="3" style="text-align:right">TOTAL</td><td style="text-align:right">S/. ${Number(total || 0).toFixed(2)}</td></tr>
      </tfoot>
    </table>
    ${cuotasHtml}
    ${record?.codigo_hash ? `<div class="divider"></div><p class="center" style="font-size:10px">Hash CPE: ${escapeXml(record.codigo_hash)}</p>` : ''}
    <div class="footer">
      <div class="divider"></div>
      <p>${escapeXml(empresa?.pieFactura || '¡Gracias por su compra!')}</p>
      <p>®ERSOFT - Representación impresa simulada (${pdfFormat})</p>
    </div>
    <script>window.onload = () => { window.print(); }</script>
  </body></html>`;
};

const buildReporteHTML = (records, empresa) => {
  const rows = records.map(r => {
    const st = resolveSunatStatus(r);
    return `
    <tr class="${r.estado === 'Anulado' ? 'anulado' : ''}">
      <td>${escapeXml(r.id)}</td><td>${escapeXml(r.tipo)}</td>
      <td>${escapeXml(r.cliente ? `${r.cliente.nombre || ''} ${r.cliente.apellidos || ''}`.trim() : 'Consumidor final')}</td>
      <td>${escapeXml(r.cliente?.documento || '—')}</td>
      <td>${fmtDate(r.fecha)}</td>
      <td style="text-align:right">S/. ${(r.total || 0).toFixed(2)}</td>
      <td>${st}</td>
    </tr>`;
  }).join('');
  const total = records.filter(r => r.estado === 'Activo').reduce((s, r) => s + (r.total || 0), 0);
  return `<!DOCTYPE html><html lang="es"><head>
    <meta charset="UTF-8"><title>Reporte TBF - ${escapeXml(empresa?.razonSocial || 'ERSOFT')}</title>
    <style>
      body { font-family: sans-serif; font-size: 12px; padding: 20px; }
      h1 { font-size: 18px; margin-bottom: 4px; }
      p { margin: 2px 0; color: #555; }
      table { width: 100%; border-collapse: collapse; margin-top: 16px; }
      th { background: #222; color: white; padding: 6px 8px; text-align: left; font-size: 11px; }
      td { padding: 5px 8px; border-bottom: 1px solid #eee; font-size: 11px; }
      tr.anulado td { color: #aaa; text-decoration: line-through; }
      .total { text-align: right; font-weight: bold; margin-top: 12px; font-size: 14px; }
      .footer { margin-top: 20px; text-align: center; font-size: 10px; color: #aaa; }
    </style>
  </head><body>
    <h1>${escapeXml(empresa?.razonSocial || 'ERSOFT')} — Reporte de Comprobantes</h1>
    <p>RUC: ${escapeXml(empresa?.ruc || '—')} | Generado: ${new Date().toLocaleString('es-PE')}</p>
    <table>
      <thead><tr><th>ID</th><th>Tipo</th><th>Cliente</th><th>Documento</th><th>Fecha</th><th>Total</th><th>Estado SUNAT</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="total">TOTAL ACTIVOS: S/. ${total.toFixed(2)}</p>
    <div class="footer">®ERSOFT - Todos los derechos reservados</div>
    <script>window.onload = () => { window.print(); }</script>
  </body></html>`;
};

const TIPOS         = ['Todos', 'Ticket', 'Boleta', 'Factura', 'Cotizar'];
const ESTADOS       = ['Todos', 'Activo', 'Anulado'];
const ESTADOS_SUNAT = ['Todos', 'NO_APLICA', 'PENDIENTE_SOL', 'EMITIDO_MANUAL_SOL', 'PENDIENTE', 'ACEPTADO', 'ANULADO'];
const METODOS_PAGO  = ['Todos', 'Billetera electrónica', 'Transferencia / CCI', 'Efectivo', 'POS', 'Crédito'];

/* ─── TBF Page ─── */
const TBF = () => {
  const navigate = useNavigate();
  const { verifyPassword, user } = useAuth();
  const { bulkUpdateStock } = useInventario();
  const { empresa } = useEmpresa();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const ds = useDS();

  const canViewTbf = can('tbf', 'VER');
  const canEditTbf = can('tbf', 'EDITAR');
  const canAnularComprobante = can('tbf', 'ANULAR');
  const userSucursalId = effectiveSucursalId ?? user?.sucursalId ?? user?.sucursal_id ?? '1';

  const [comprobantes, setComprobantes]     = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('ersoft_comprobantes') || '[]');
    } catch {
      return [];
    }
  });
  const [tipoFilter,   setTipoFilter]       = useState('Todos');
  const [idFilter,     setIdFilter]         = useState('');
  const [docFilter,    setDocFilter]        = useState('');
  const [fechaDesde,   setFechaDesde]       = useState('');
  const [fechaHasta,   setFechaHasta]       = useState('');
  const [estadoFilter, setEstadoFilter]     = useState('Todos');
  const [sunatFilter,  setSunatFilter]      = useState('Todos');
  const [pagoFilter,   setPagoFilter]       = useState('Todos');
  const [applied,      setApplied]          = useState({});
  const [currentPage,  setCurrentPage]      = useState(1);
  const PAGE_SIZE = 25;

  // Modal Anulación Nubefact (`generar_anulacion`)
  const [anulTarget,   setAnulTarget]       = useState(null);
  const [anulMotivo,   setAnulMotivo]       = useState('');
  const [anulPwd,      setAnulPwd]          = useState('');
  const [anulError,    setAnulError]        = useState('');

  // Modal Vincular N° Comprobante Portal SOL (`PORTAL_SOL_MANUAL`)
  const [solTarget,    setSolTarget]        = useState(null);
  const [solNumber,    setSolNumber]        = useState('');
  const [solError,     setSolError]         = useState('');

  // Feedback banner para acciones Nubefact (consultar estado, descargas XML/CDR, anulaciones)
  const [actionNotice, setActionNotice]     = useState(null);

  const [showTipoMenu,   setShowTipoMenu]   = useState(false);
  const [showEstadoMenu, setShowEstadoMenu] = useState(false);
  const [showSunatMenu,  setShowSunatMenu]  = useState(false);
  const [showPagoMenu,   setShowPagoMenu]   = useState(false);

  // Bulk selection state
  const [selectMode,    setSelectMode]      = useState(false);
  const [selectedIds,   setSelectedIds]     = useState([]);
  const [showBulkModal, setShowBulkModal]   = useState(false);
  const [bulkPwd,       setBulkPwd]         = useState('');
  const [bulkPwdError,  setBulkPwdError]    = useState('');

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === 'ersoft_comprobantes') {
        try {
          setComprobantes(JSON.parse(e.newValue || '[]'));
        } catch {
          setComprobantes([]);
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleRefresh = () => {
    const saved = JSON.parse(localStorage.getItem('ersoft_comprobantes') || '[]');
    setComprobantes(saved);
  };

  const persistComprobantes = (updated) => {
    localStorage.setItem('ersoft_comprobantes', JSON.stringify(updated));
    setComprobantes(updated);
  };

  const closeAllMenus = () => {
    setShowTipoMenu(false);
    setShowEstadoMenu(false);
    setShowSunatMenu(false);
    setShowPagoMenu(false);
  };

  const visibleComprobantes = comprobantes.filter(
    c => isGlobalScope || String(c.sucursalId || '1') === String(userSucursalId)
  );

  const filtered = visibleComprobantes.filter(c => {
    const f = applied;
    const sunatSt = resolveSunatStatus(c);
    if (f.tipo   && f.tipo !== 'Todos'   && c.tipo !== f.tipo) return false;
    if (f.id     && !String(c.id || '').toLowerCase().includes(f.id.toLowerCase())) return false;
    if (f.doc    && !(c.cliente?.documento || '').includes(f.doc)) return false;
    if (f.estado && f.estado !== 'Todos' && c.estado !== f.estado) return false;
    if (f.sunat  && f.sunat !== 'Todos'  && sunatSt !== f.sunat) return false;
    if (f.desde  && c.fecha < f.desde) return false;
    if (f.hasta  && c.fecha > f.hasta + 'T23:59:59') return false;
    if (f.pago   && f.pago !== 'Todos') {
      const pLab = {
        digital: 'Billetera electrónica',
        bank: 'Transferencia / CCI',
        cash: 'Efectivo',
        pos: 'POS',
        credit: 'Crédito',
      }[c.metodoPago] || c.metodoPago || '—';
      if (pLab !== f.pago) return false;
    }
    return true;
  });

  const totalFiltrado = filtered
    .filter(c => c.estado === 'Activo')
    .reduce((s, c) => s + (c.total || 0), 0);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedComprobantes = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleApply = () => {
    setApplied({
      tipo: tipoFilter,
      id: idFilter,
      doc: docFilter,
      estado: estadoFilter,
      sunat: sunatFilter,
      desde: fechaDesde,
      hasta: fechaHasta,
      pago: pagoFilter,
    });
    setCurrentPage(1);
  };

  /* ─── Acciones CPE Nubefact API JSON V1 ─── */
  const handleVerPdf = (record) => {
    if (!canViewTbf) return;
    if (record.enlace_del_pdf && /^https?:\/\//i.test(record.enlace_del_pdf)) {
      window.open(record.enlace_del_pdf, '_blank', 'noopener,noreferrer');
      return;
    }
    const html = buildTicketHTMLFromRecord(record, empresa?.formato_de_pdf || 'TICKET');
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  };

  const handleDownloadXmlOrCdr = (record, kind = 'XML') => {
    if (!canViewTbf) return;
    const sunatSt = resolveSunatStatus(record);
    if (sunatSt === 'NO_APLICA') return;

    const directLink = kind === 'CDR' ? record.enlace_del_cdr : record.enlace_del_xml;
    if (directLink && /^https?:\/\//i.test(directLink)) {
      window.open(directLink, '_blank', 'noopener,noreferrer');
      return;
    }

    const empRuc = record?.empresa?.ruc || empresa?.ruc || '20123456789';
    const tipoCode = record.tipo === 'Factura' ? '01' : '03';
    const filename = kind === 'CDR'
      ? `R-${empRuc}-${tipoCode}-${record.id}.xml`
      : `${empRuc}-${tipoCode}-${record.id}.xml`;
    const xmlContent = buildSimulatedXmlContent(record, kind);
    triggerFileDownload(filename, xmlContent);
    setActionNotice({
      color: 'teal',
      text: `${kind} descargado (${filename}) — representación UBL 2.1 simulada de Nubefact.`,
    });
  };

  const handleConsultarEstado = (record) => {
    if (!canViewTbf) return;
    const currentSunat = resolveSunatStatus(record);
    if (currentSunat === 'NO_APLICA') return;

    if (currentSunat === 'ANULADO') {
      setActionNotice({
        color: 'amber',
        text: `Consulta Nubefact (consultar_anulacion) · ${record.id}: Comprobante ANULADO en SUNAT${record.motivo_anulacion ? ` — Motivo: "${record.motivo_anulacion}"` : ''}.`,
      });
      return;
    }

    const hash = record.codigo_hash || buildSimulatedHash(record.id);
    const desc = `La ${record.tipo} numero ${record.id}, ha sido aceptada`;
    const updated = comprobantes.map(c => {
      if (c.id !== record.id) return c;
      return {
        ...c,
        estado_sunat: 'ACEPTADO',
        aceptada_por_sunat: true,
        sunat_responsecode: '0',
        sunat_description: desc,
        codigo_hash: hash,
        enlace: c.enlace || `simulacion://nubefact/comprobantes/${record.id}`,
        enlace_del_pdf: c.enlace_del_pdf || `simulacion://nubefact/pdf/${record.id}.pdf`,
        enlace_del_xml: c.enlace_del_xml || `simulacion://nubefact/xml/${record.id}.xml`,
        enlace_del_cdr: c.enlace_del_cdr || `simulacion://nubefact/cdr/R-${record.id}.xml`,
      };
    });
    persistComprobantes(updated);
    setActionNotice({
      color: 'green',
      text: `Consulta Nubefact (consultar_comprobante) · ${desc} · Hash: ${hash}`,
    });
  };

  const openSolModal = (record) => {
    if (!canEditTbf) return;
    setSolTarget(record);
    setSolNumber(record.comprobante_externo_sunat || '');
    setSolError('');
  };

  const closeSolModal = () => {
    setSolTarget(null);
    setSolNumber('');
    setSolError('');
  };

  const handleVincularSol = (e) => {
    if (e) e.preventDefault();
    if (!canEditTbf || !solTarget) return;
    const cleanNum = solNumber.trim().toUpperCase();
    if (!cleanNum) {
      setSolError('Ingresa el N° de comprobante emitido en SUNAT Portal SOL (ej. E001-000015 o EB01-000012).');
      return;
    }
    if (!/^[A-Z0-9]{4}-\d{1,10}$/.test(cleanNum)) {
      setSolError('Usa el formato Serie-Correlativo de SUNAT Portal SOL (ej. E001-000015 o EB01-000012).');
      return;
    }

    const record = comprobantes.find(c => c.id === solTarget.id);
    if (!record || record.estado === 'Anulado') {
      closeSolModal();
      return;
    }

    const prevSunat = resolveSunatStatus(record);
    const prevExt = record.comprobante_externo_sunat || null;
    const updated = comprobantes.map(c => (
      c.id === record.id
        ? {
            ...c,
            canal_emision: 'PORTAL_SOL_MANUAL',
            comprobante_externo_sunat: cleanNum,
            estado_sunat: 'EMITIDO_MANUAL_SOL',
            sunat_description: `Emitido en SUNAT Portal SOL (${cleanNum})`,
          }
        : c
    ));
    persistComprobantes(updated);

    logAuditAction({
      usuario: user?.name || user?.username || 'Usuario',
      sucursalId: record.sucursalId || userSucursalId,
      modulo: 'TBF',
      tipoAccion: 'EDITAR',
      descripcion: `Vinculación de N° Portal SOL (${cleanNum}) al comprobante ${record.id} (${record.tipo})`,
      datosPrevios: {
        estado_sunat: prevSunat,
        comprobante_externo_sunat: prevExt,
      },
      datosNuevos: {
        estado_sunat: 'EMITIDO_MANUAL_SOL',
        comprobante_externo_sunat: cleanNum,
      },
    });

    setActionNotice({
      color: 'teal',
      text: `Comprobante ${record.id} vinculado a SUNAT Portal SOL (${cleanNum}) · Estado: EMITIDO_MANUAL_SOL.`,
    });
    closeSolModal();
  };

  const openAnulModal = (record) => {
    if (!canAnularComprobante) return;
    setAnulTarget(record);
    setAnulMotivo('');
    setAnulPwd('');
    setAnulError('');
  };

  const closeAnulModal = () => {
    setAnulTarget(null);
    setAnulMotivo('');
    setAnulPwd('');
    setAnulError('');
  };

  const handleAnular = () => {
    if (!canAnularComprobante || !anulTarget) return;
    const motivoTrimmed = anulMotivo.trim();
    if (!motivoTrimmed) {
      setAnulError('El motivo de anulación es obligatorio según el contrato de Nubefact (generar_anulacion).');
      return;
    }
    if (motivoTrimmed.length > 100) {
      setAnulError('El motivo no debe exceder 100 caracteres.');
      return;
    }
    if (!verifyPassword(anulPwd)) {
      setAnulError('Contraseña incorrecta.');
      return;
    }

    const record = comprobantes.find(c => c.id === anulTarget.id);
    if (record && record.estado === 'Activo') {
      // Restore stock for all products in the cancelled voucher atomically
      const changes = (record.items || [])
        .filter(it => it._type === 'Producto')
        .map(it => ({ id: it.id, delta: +it.qty }));
      if (changes.length > 0) bulkUpdateStock(changes);

      const nowIso = new Date().toISOString();
      const updated = comprobantes.map(c => (
        c.id === record.id
          ? {
              ...c,
              estado: 'Anulado',
              estado_sunat: 'ANULADO',
              motivo_anulacion: motivoTrimmed,
              fecha_anulacion: nowIso,
              anulado_por: user?.name || user?.username || 'Administrador',
              sunat_description: `Baja comunicada (${motivoTrimmed})`,
            }
          : c
      ));
      persistComprobantes(updated);

      logAuditAction({
        usuario: user?.name || user?.username || 'Administrador',
        sucursalId: record.sucursalId || userSucursalId,
        modulo: 'TBF',
        tipoAccion: 'ANULAR',
        descripcion: `Anulación de comprobante ${record.id} (${record.tipo}) — Motivo: ${motivoTrimmed}`,
        datosPrevios: { estado: record.estado, estado_sunat: resolveSunatStatus(record) },
        datosNuevos: { estado: 'Anulado', estado_sunat: 'ANULADO', motivo_anulacion: motivoTrimmed },
      });

      setActionNotice({
        color: 'red',
        text: `Comprobante ${record.id} anulado correctamente (Motivo: "${motivoTrimmed}") y stock restaurado.`,
      });
    }
    closeAnulModal();
  };

  // ── Bulk select helpers ──
  const enterSelectMode = () => {
    if (!canAnularComprobante) return;
    setSelectedIds(filtered.map(c => c.id));
    setSelectMode(true);
  };
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds([]); };
  const toggleSelect = (id) =>
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const selectAll = () => setSelectedIds(filtered.map(c => c.id));
  const deselectAll = () => setSelectedIds([]);

  const openBulkDeleteModal = () => {
    if (!canAnularComprobante) return;
    setBulkPwd('');
    setBulkPwdError('');
    setShowBulkModal(true);
  };

  const handleBulkDelete = () => {
    if (!canAnularComprobante) return;
    if (!verifyPassword(bulkPwd)) { setBulkPwdError('Contraseña incorrecta'); return; }
    const updated = comprobantes.filter(c => !selectedIds.includes(c.id));
    persistComprobantes(updated);
    setShowBulkModal(false);
    exitSelectMode();
  };

  const handleReporte = () => {
    const empresaSnap = JSON.parse(localStorage.getItem('ersoft_empresa') || 'null') || empresa;
    const html = buildReporteHTML(filtered, empresaSnap);
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  };

  // Dropdown class helpers
  const dropItemBase = 'w-full text-left px-4 py-2 text-sm transition-colors';
  const selectCls = `flex items-center gap-2 px-4 py-2.5 border rounded-full text-sm font-medium min-w-[120px] outline-none transition-colors ${ds.inputCls}`;

  return (
    <div className={`flex flex-col flex-1 -m-6 ${ds.pageBg}`}>

      {/* ── Header ── */}
      <PageHeader onBack={() => navigate('/principal')} right={<RefreshButton onRefresh={handleRefresh} />} />

      {/* ── Body ── */}
      <div className="flex-1 flex flex-col overflow-y-auto px-6 py-5 gap-4">

        {/* Feedback Banner de Operaciones CPE Nubefact */}
        {actionNotice && (
          <Card padding="sm" className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Badge color={actionNotice.color} dot>Nubefact PSE</Badge>
              <p className={`text-xs font-medium truncate ${ds.text}`}>{actionNotice.text}</p>
            </div>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              aria-label="Cerrar notificación"
              className={`p-1 rounded-lg ${ds.muted} hover:${ds.text}`}
            >
              <FaTimes size={12} />
            </button>
          </Card>
        )}

        {/* Filter Row 1 */}
        <div className="flex items-center gap-3 flex-wrap">

          {/* Tipo dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => { const next = !showTipoMenu; closeAllMenus(); setShowTipoMenu(next); }}
              className={selectCls}
            >
              {tipoFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showTipoMenu && (
              <div className={`absolute top-full left-0 mt-1 w-40 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}>
                {TIPOS.map(t => (
                  <button
                    type="button"
                    key={t}
                    onClick={() => { setTipoFilter(t); setShowTipoMenu(false); }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${tipoFilter === t ? 'font-bold text-yellow-500' : ''}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ID filter */}
          <input
            value={idFilter}
            onChange={e => setIdFilter(e.target.value)}
            placeholder="Serie / ID (ej. F001)"
            className={`px-4 py-2.5 border rounded-full text-sm outline-none w-44 transition-colors ${ds.inputCls}`}
          />

          {/* Doc filter */}
          <input
            value={docFilter}
            onChange={e => setDocFilter(e.target.value)}
            placeholder="Documento cliente (RUC / DNI)"
            className={`px-4 py-2.5 border rounded-full text-sm outline-none flex-1 min-w-[160px] transition-colors ${ds.inputCls}`}
          />

          {/* Date from */}
          <div className={`flex items-center gap-1.5 px-3 py-2.5 border rounded-full ${ds.inputCls}`}>
            <MdCalendarToday size={13} className={ds.iconColor} />
            <input
              type="date"
              value={fechaDesde}
              onChange={e => setFechaDesde(e.target.value)}
              className="bg-transparent outline-none text-sm w-32"
            />
          </div>

          {/* Date to */}
          <div className={`flex items-center gap-1.5 px-3 py-2.5 border rounded-full ${ds.inputCls}`}>
            <MdCalendarToday size={13} className={ds.iconColor} />
            <input
              type="date"
              value={fechaHasta}
              onChange={e => setFechaHasta(e.target.value)}
              className="bg-transparent outline-none text-sm w-32"
            />
          </div>
        </div>

        {/* Filter Row 2 */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative">
            <button
              type="button"
              onClick={() => { const next = !showEstadoMenu; closeAllMenus(); setShowEstadoMenu(next); }}
              className={selectCls}
            >
              Estado: {estadoFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showEstadoMenu && (
              <div className={`absolute top-full left-0 mt-1 w-40 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}>
                {ESTADOS.map(e => (
                  <button
                    type="button"
                    key={e}
                    onClick={() => { setEstadoFilter(e); setShowEstadoMenu(false); }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${estadoFilter === e ? 'font-bold text-yellow-500' : ''}`}
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Estado SUNAT filter */}
          <div className="relative">
            <button
              type="button"
              onClick={() => { const next = !showSunatMenu; closeAllMenus(); setShowSunatMenu(next); }}
              className={selectCls}
            >
              SUNAT: {sunatFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showSunatMenu && (
              <div className={`absolute top-full left-0 mt-1 w-44 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}>
                {ESTADOS_SUNAT.map(st => (
                  <button
                    type="button"
                    key={st}
                    onClick={() => { setSunatFilter(st); setShowSunatMenu(false); }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${sunatFilter === st ? 'font-bold text-yellow-500' : ''}`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => { const next = !showPagoMenu; closeAllMenus(); setShowPagoMenu(next); }}
              className={selectCls}
            >
              {pagoFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showPagoMenu && (
              <div className={`absolute top-full left-0 mt-1 w-48 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}>
                {METODOS_PAGO.map(m => (
                  <button
                    type="button"
                    key={m}
                    onClick={() => { setPagoFilter(m); setShowPagoMenu(false); }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${pagoFilter === m ? 'font-bold text-yellow-500' : ''}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>

          <Btn variant="primary" size="sm" leftIcon={<FaFilter size={10} />} onClick={handleApply}>
            APLICAR
          </Btn>

          {canAnularComprobante && (
            <div className="ml-auto">
              {!selectMode ? (
                <Btn variant="secondary" size="sm" leftIcon={<FaCheckSquare size={12} />} onClick={enterSelectMode}>
                  Seleccionar
                </Btn>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-xs font-semibold ${ds.muted}`}>
                    {selectedIds.length} seleccionado{selectedIds.length !== 1 ? 's' : ''}
                  </span>
                  <Btn variant="secondary" size="sm" onClick={selectAll}>Todo</Btn>
                  <Btn variant="secondary" size="sm" onClick={deselectAll}>Ninguno</Btn>
                  <Btn
                    variant="danger"
                    size="sm"
                    leftIcon={<FaTrash size={11} />}
                    onClick={openBulkDeleteModal}
                    disabled={selectedIds.length === 0}
                  >
                    Eliminar
                  </Btn>
                  <Btn variant="secondary" size="sm" onClick={exitSelectMode}>Cancelar</Btn>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── List ── */}
        <div className="flex-1 overflow-y-auto space-y-2.5">
          {filtered.length === 0 ? (
            <EmptyState
              icon={<FaFileInvoiceDollar />}
              title="Sin comprobantes"
              message="No hay comprobantes que coincidan con los filtros seleccionados."
            />
          ) : paginatedComprobantes.map(record => {
            const sunatStatus = resolveSunatStatus(record);
            const sunatBadge = SUNAT_BADGE_CONFIG[sunatStatus] || SUNAT_BADGE_CONFIG.PENDIENTE;
            const anulado = record.estado === 'Anulado' || sunatStatus === 'ANULADO';
            const isPortalSolManual =
              record.canal_emision === 'PORTAL_SOL_MANUAL'
              || ['PENDIENTE_SOL', 'EMITIDO_MANUAL_SOL'].includes(sunatStatus);
            const isCpe =
              sunatStatus !== 'NO_APLICA'
              && !isPortalSolManual
              && ['Factura', 'Boleta'].includes(record.tipo);
            const isSelected = selectedIds.includes(record.id);
            const clientName = record.cliente
              ? `${record.cliente.nombre || ''} ${record.cliente.apellidos || ''}`.trim()
              : 'Consumidor final';

            return (
              <Card
                key={record.id}
                padding="none"
                onClick={selectMode ? () => toggleSelect(record.id) : undefined}
                className={`flex flex-wrap lg:flex-nowrap items-center gap-4 px-5 py-3.5 transition-all cursor-${selectMode ? 'pointer' : 'default'} ${
                  anulado ? 'opacity-65' : ''
                } ${
                  selectMode && isSelected ? 'ring-2 ring-yellow-500/70' : ''
                }`}
              >
                {/* Checkbox in selection mode */}
                {selectMode && (
                  <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-yellow-500 border-yellow-500'
                      : ds.isDark ? 'border-gray-500' : 'border-gray-400'
                  }`}>
                    {isSelected && <span className="text-black text-xs font-bold">✓</span>}
                  </div>
                )}

                {/* Info */}
                <div className="flex-1 min-w-[220px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className={`font-bold text-sm ${anulado ? 'line-through' : ''} ${ds.text}`}>
                      {record.tipo === 'Ticket' ? 'Nota de Venta' : record.tipo} · {record.id}
                    </p>
                    <Badge color={anulado ? 'red' : 'green'} dot>
                      {anulado ? 'Anulado' : record.estado}
                    </Badge>
                    <Badge color={sunatBadge.color} dot={sunatBadge.dot}>
                      {sunatStatus === 'EMITIDO_MANUAL_SOL' && record.comprobante_externo_sunat
                        ? `EMITIDO_MANUAL_SOL · ${record.comprobante_externo_sunat}`
                        : sunatBadge.label}
                    </Badge>
                    {record.condicion_pago === 'CREDITO' && (
                      <Badge color="indigo">
                        Crédito ({Array.isArray(record.venta_al_credito) && record.venta_al_credito.length > 0
                          ? `${record.venta_al_credito.length} cuota${record.venta_al_credito.length > 1 ? 's' : ''}`
                          : 'CxC'})
                      </Badge>
                    )}
                  </div>
                  <div className={`flex flex-wrap gap-x-4 gap-y-1 text-xs mt-1 ${ds.muted}`}>
                    <span>{clientName}</span>
                    <span>Doc: {record.cliente?.documento || '—'}</span>
                    {record.comprobante_externo_sunat && (
                      <span className="text-teal-500 font-semibold">
                        Portal SOL: {record.comprobante_externo_sunat}
                      </span>
                    )}
                    <span>{fmtDate(record.fecha)}</span>
                    <span className={`font-bold ${ds.text}`}>S/. {(record.total || 0).toFixed(2)}</span>
                    {record.motivo_anulacion && (
                      <span className="text-red-400 font-medium">
                        Motivo baja: &ldquo;{record.motivo_anulacion}&rdquo;
                      </span>
                    )}
                  </div>
                </div>

                {/* Acciones CPE Nubefact — ocultas en modo selección */}
                {!selectMode && (
                  <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                    {isPortalSolManual && !anulado && canEditTbf && (
                      <Btn
                        variant="secondary"
                        size="sm"
                        leftIcon={<FaLink size={11} className="text-teal-500" />}
                        onClick={() => openSolModal(record)}
                        title="Vincular o actualizar N° de comprobante emitido en SUNAT Portal SOL"
                      >
                        Vincular N° SOL
                      </Btn>
                    )}

                    {canViewTbf && (
                      <>
                        <Btn
                          variant="secondary"
                          size="sm"
                          leftIcon={<FaFilePdf size={11} className="text-red-400" />}
                          onClick={() => handleVerPdf(record)}
                          title={`Ver / Imprimir PDF (${record.formato_de_pdf || empresa?.formato_de_pdf || 'TICKET'})`}
                        >
                          PDF
                        </Btn>

                        <Btn
                          variant="ghost"
                          size="sm"
                          disabled={!isCpe}
                          leftIcon={<FaFileCode size={12} />}
                          onClick={() => handleDownloadXmlOrCdr(record, 'XML')}
                          title={isCpe ? 'Descargar XML UBL 2.1' : 'XML solo aplica a Factura o Boleta electrónica'}
                        >
                          XML
                        </Btn>

                        <Btn
                          variant="ghost"
                          size="sm"
                          disabled={!isCpe}
                          leftIcon={<FaCheckCircle size={11} />}
                          onClick={() => handleDownloadXmlOrCdr(record, 'CDR')}
                          title={isCpe ? 'Descargar Constancia de Recepción (CDR)' : 'CDR solo aplica a Factura o Boleta electrónica'}
                        >
                          CDR
                        </Btn>

                        <Btn
                          variant="ghost"
                          size="sm"
                          disabled={!isCpe}
                          leftIcon={<FaSyncAlt size={11} />}
                          onClick={() => handleConsultarEstado(record)}
                          title={isCpe ? 'Consultar estado en Nubefact / SUNAT' : 'Nota de Venta interna no aplica a SUNAT'}
                        >
                          Consultar Estado
                        </Btn>
                      </>
                    )}

                    {canAnularComprobante && (
                      !anulado ? (
                        <Btn
                          variant="ghost"
                          size="sm"
                          leftIcon={<FaBan size={12} className="text-red-400" />}
                          onClick={() => openAnulModal(record)}
                          title="Anular comprobante (generar_anulacion)"
                          className="!text-red-400 hover:!bg-red-500/10"
                        >
                          Anular
                        </Btn>
                      ) : (
                        <span className={`px-2 py-1 text-xs flex items-center gap-1 ${ds.subtle}`} title="Comprobante ya anulado">
                          <FaBan size={13} />
                        </span>
                      )
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>

        {/* ── Paginación (25 registros por página) ── */}
        <PaginationBar
          currentPage={safePage}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="comprobantes"
          className="rounded-2xl shrink-0"
        />
      </div>

      {/* ── Footer ── */}
      <div className="flex items-center justify-between px-8 py-4 border-t bg-[#1a1a1a] border-gray-800">
        <span className="text-white font-bold text-sm">
          MONTO FILTRADO (ACTIVOS): S/. {totalFiltrado.toFixed(2)}
        </span>
        <Btn
          variant="secondary"
          onClick={handleReporte}
          className="!border-white !text-white hover:!bg-yellow-500 hover:!border-yellow-500 hover:!text-black transition-colors duration-300 cursor-pointer"
        >
          GENERAR REPORTE
        </Btn>
      </div>

      {/* ── Modal Vincular N° Comprobante Portal SOL (`PORTAL_SOL_MANUAL`) ── */}
      {solTarget && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}>
          <form onSubmit={handleVincularSol} noValidate className="w-full max-w-md">
            <Card variant="raised" padding="lg" className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FaLink className="text-teal-500 shrink-0" size={16} />
                  <h3 className={`font-bold text-base ${ds.text}`}>Vincular N° Portal SOL ({solTarget.id})</h3>
                </div>
                <Badge color="teal">PORTAL_SOL_MANUAL</Badge>
              </div>

              <p className={`text-xs leading-relaxed ${ds.muted}`}>
                Registra o actualiza el número oficial de {solTarget.tipo} emitido gratuitamente en <strong className={ds.text}>SUNAT Portal SOL</strong>. El estado SUNAT pasará a <strong className={ds.text}>EMITIDO_MANUAL_SOL</strong>.
              </p>

              <Input
                filled
                autoFocus
                label="N° Comprobante Portal SOL *"
                aria-label="N° Comprobante Portal SOL"
                placeholder={solTarget.tipo === 'Factura' ? 'Ej. E001-000015' : 'Ej. EB01-000012'}
                maxLength={24}
                value={solNumber}
                onChange={e => { setSolNumber(e.target.value.toUpperCase()); setSolError(''); }}
                error={solError}
              />

              <div className="flex gap-3 pt-1">
                <Btn type="button" variant="secondary" fullWidth onClick={closeSolModal}>
                  Cancelar
                </Btn>
                <Btn type="submit" variant="primary" fullWidth>
                  Guardar N° SOL
                </Btn>
              </div>
            </Card>
          </form>
        </div>
      )}

      {/* ── Modal Anular Comprobante (`generar_anulacion` Nubefact: motivo obligatorio <= 100 chars) ── */}
      {anulTarget && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}>
          <Card variant="raised" padding="lg" className="w-full max-w-md flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FaBan className="text-red-400 shrink-0" size={18} />
                <h3 className={`font-bold text-base ${ds.text}`}>Anular Comprobante ({anulTarget.id})</h3>
              </div>
              <Badge color="red">generar_anulacion</Badge>
            </div>

            <p className={`text-xs leading-relaxed ${ds.muted}`}>
              Esta operación comunicará la baja del comprobante <strong className={ds.text}>{anulTarget.id}</strong> y restaurará el stock de productos asociados. El contrato de Nubefact exige un <strong className={ds.text}>motivo obligatorio</strong> (máx. 100 caracteres).
            </p>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}>
                  Motivo de Anulación <span className="text-red-400">*</span>
                </label>
                <span className={`text-[11px] font-mono ${anulMotivo.trim().length > 90 ? 'text-amber-500 font-bold' : ds.muted}`}>
                  {anulMotivo.length}/100
                </span>
              </div>
              <Input
                as="textarea"
                filled
                rows={2}
                maxLength={100}
                autoFocus
                aria-label="Motivo de anulación"
                placeholder="Ej. Error en digitación de datos o devolución total de mercadería"
                value={anulMotivo}
                onChange={e => { setAnulMotivo(e.target.value.slice(0, 100)); setAnulError(''); }}
              />
            </div>

            <Input
              filled
              type="password"
              label="Confirma tu contraseña"
              aria-label="Contraseña de confirmación"
              value={anulPwd}
              onChange={e => { setAnulPwd(e.target.value); setAnulError(''); }}
              onKeyDown={e => e.key === 'Enter' && handleAnular()}
              placeholder={isGlobalScope ? 'Contraseña Master' : 'Tu contraseña de usuario'}
            />

            {anulError && <p role="alert" className="text-red-400 text-xs font-medium">{anulError}</p>}

            <div className="flex gap-3 pt-1">
              <Btn variant="secondary" fullWidth onClick={closeAnulModal}>
                Cancelar
              </Btn>
              <Btn
                variant="danger"
                fullWidth
                disabled={!anulMotivo.trim() || anulMotivo.trim().length > 100}
                onClick={handleAnular}
              >
                CONFIRMAR ANULACIÓN
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* ── Bulk Delete Modal ── */}
      {showBulkModal && (
        <div className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}>
          <Card variant="raised" padding="lg" className="w-full max-w-sm flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <FaTrash className="text-red-400 shrink-0" size={16} />
              <h3 className={`font-bold text-base ${ds.text}`}>Eliminar Comprobantes</h3>
            </div>
            <p className={`text-sm ${ds.muted}`}>
              Se eliminarán permanentemente <strong className={ds.text}>{selectedIds.length} comprobante{selectedIds.length !== 1 ? 's' : ''}</strong>. Esta acción no se puede deshacer. Confirma con tu contraseña.
            </p>
            <Input
              filled
              type="password"
              value={bulkPwd}
              autoFocus
              onChange={e => { setBulkPwd(e.target.value); setBulkPwdError(''); }}
              onKeyDown={e => e.key === 'Enter' && handleBulkDelete()}
              placeholder={isGlobalScope ? 'Contraseña Master' : 'Tu contraseña'}
            />
            {bulkPwdError && <p className="text-red-400 text-xs">{bulkPwdError}</p>}
            <div className="flex gap-3">
              <Btn variant="secondary" fullWidth onClick={() => setShowBulkModal(false)}>
                Cancelar
              </Btn>
              <Btn variant="danger" fullWidth onClick={handleBulkDelete}>ELIMINAR</Btn>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default TBF;
