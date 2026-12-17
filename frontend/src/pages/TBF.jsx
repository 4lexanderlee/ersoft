import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useInventario } from '../context/InventarioContext';
import { useEmpresa } from '../context/EmpresaContext';
import { useFinanzas } from '../context/FinanzasContext';
import { useDS } from '../hooks/useDS';
import { useSucursalesQuery } from '../hooks/useIamQueries';
import { usePermission } from '../hooks/usePermission';
import {
  posKeys,
  useQueryClient,
  useVentaDetailQuery,
  useVentasQuery,
} from '../hooks/usePosQueries';
import { isApiEnabled } from '../services/apiClient';
import posService, {
  formatPosApiError,
  isUuid,
} from '../services/posService';
import { getBranches } from '../utils/businessData';
import { logAuditAction } from '../data/simulatedAudit';
import {
  FaBan,
  FaFilter,
  FaFileInvoiceDollar,
  FaTrash,
  FaCheckSquare,
  FaFilePdf,
  FaFileCode,
  FaCheckCircle,
  FaSyncAlt,
  FaTimes,
  FaLink,
  FaEye,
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
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1)
    .toString()
    .padStart(2, '0')}/${d.getFullYear()}`;
};

const getVoucherCode = (record) =>
  String(record?.numero_comprobante || record?.id || 'N/D');

const isInternalVoucher = (record) =>
  record?.tipo === 'Ticket'
  || record?.tipo_comprobante === 'NOTA_VENTA'
  || getVoucherCode(record).startsWith('NV')
  || record?.modo_facturacion === 'INTERNO_PRE_FORMALIZACION'
  || !['Factura', 'Boleta'].includes(record?.tipo);

const resolveSunatStatus = (record) => {
  if (
    record?.estado === 'Anulado'
    || record?.estado_venta === 'ANULADA'
    || record?.estado_sunat === 'ANULADO'
  ) {
    return 'ANULADO';
  }
  if (
    [
      'NO_APLICA',
      'PENDIENTE',
      'ACEPTADO',
      'RECHAZADO',
      'ANULADO',
      'EMITIDO_MANUAL_SOL',
      'PENDIENTE_SOL',
    ].includes(record?.estado_sunat)
  ) {
    return record.estado_sunat;
  }
  if (
    record?.canal_emision === 'PORTAL_SOL_MANUAL'
    || (record?.modo_facturacion === 'HIBRIDO_MANUAL_SOL'
      && ['Factura', 'Boleta'].includes(record?.tipo))
  ) {
    return record?.comprobante_externo_sunat
      ? 'EMITIDO_MANUAL_SOL'
      : 'PENDIENTE_SOL';
  }
  if (isInternalVoucher(record)) return 'NO_APLICA';
  return 'PENDIENTE';
};

const SUNAT_BADGE_CONFIG = {
  NO_APLICA: { color: 'gray', dot: false, label: 'SUNAT: NO_APLICA' },
  PENDIENTE_SOL: { color: 'amber', dot: true, label: 'SUNAT: PENDIENTE_SOL' },
  EMITIDO_MANUAL_SOL: {
    color: 'teal',
    dot: true,
    label: 'SUNAT: EMITIDO_MANUAL_SOL',
  },
  PENDIENTE: { color: 'amber', dot: true, label: 'SUNAT: PENDIENTE' },
  ACEPTADO: { color: 'green', dot: true, label: 'SUNAT: ACEPTADO' },
  RECHAZADO: { color: 'red', dot: true, label: 'SUNAT: RECHAZADO' },
  ANULADO: { color: 'red', dot: true, label: 'SUNAT: ANULADO' },
};

const escapeXml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const buildSimulatedHash = (id = '') => {
  const base = `ERSOFT-NUBEFACT-${id}-UBL21`;
  try {
    return `${btoa(base).slice(0, 28)}=`;
  } catch {
    return 'hashSimuladoNubefactUBL21==';
  }
};

const buildSimulatedXmlContent = (record, kind = 'XML', fallbackEmpresa = null) => {
  const voucherCode = getVoucherCode(record);
  const emp = record?.empresa || fallbackEmpresa || {};
  const empRuc = emp.ruc || '20123456789';
  const empName = emp.razonSocial || 'ERSOFT S.A.C.';
  const tipoCode = record?.tipo === 'Factura' ? '01' : '03';
  const clientName = record?.cliente
    ? `${record.cliente.nombre || ''} ${record.cliente.apellidos || ''}`.trim()
    : 'CLIENTES VARIOS';
  const clientDoc = record?.cliente?.documento || '-';
  const total = Number(record?.total || 0).toFixed(2);
  const gravada = Number(
    record?.opGravada ?? Number(record?.total || 0) / 1.18,
  ).toFixed(2);
  const igv = Number(
    record?.igvMonto ?? Number(record?.total || 0) - Number(gravada),
  ).toFixed(2);
  const hash = record?.codigo_hash || buildSimulatedHash(voucherCode);

  if (kind === 'CDR') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.0</cbc:UBLVersionID>
  <cbc:ID>R-${escapeXml(empRuc)}-${tipoCode}-${escapeXml(voucherCode)}</cbc:ID>
  <cbc:IssueDate>${escapeXml(String(record?.fecha || '').slice(0, 10))}</cbc:IssueDate>
  <cbc:Note>PSE NUBEFACT API JSON V1 - Representacion UBL ERSOFT</cbc:Note>
  <DocumentResponse>
    <Response>
      <cbc:ReferenceID>${escapeXml(voucherCode)}</cbc:ReferenceID>
      <cbc:ResponseCode>${escapeXml(record?.sunat_responsecode || '0')}</cbc:ResponseCode>
      <cbc:Description>${escapeXml(record?.sunat_description || `La ${record?.tipo || 'CPE'} numero ${voucherCode}, ha sido aceptada`)}</cbc:Description>
    </Response>
  </DocumentResponse>
</ar:ApplicationResponse>`;
  }

  const linesXml = (record?.items || [])
    .map(
      (it, idx) => `
  <InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${escapeXml(it.unidad_de_medida || 'NIU')}">${Number(it.qty || 0)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="PEN">${Number((it.qty || 0) * (it.precio || 0)).toFixed(2)}</cbc:LineExtensionAmount>
    <Item><cbc:Description>${escapeXml(it.nombre)}</cbc:Description></Item>
    <Price><cbc:PriceAmount currencyID="PEN">${Number(it.precio || 0).toFixed(2)}</cbc:PriceAmount></Price>
  </InvoiceLine>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${escapeXml(voucherCode)}</cbc:ID>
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

const triggerFileDownload = (
  filename,
  content,
  mimeType = 'application/xml;charset=utf-8',
) => {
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

const buildTicketHTMLFromRecord = (
  record,
  defaultFormat = 'TICKET',
  fallbackEmpresa = null,
) => {
  const empresa = record?.empresa || fallbackEmpresa || {};
  const {
    items = [],
    cliente,
    tipo,
    fecha,
    total = 0,
    subtotal = 0,
    discount,
    discountAmt,
    metodoPago,
    vendedor,
    venta_al_credito = [],
    condicion_pago,
  } = record;
  const voucherCode = getVoucherCode(record);
  const pdfFormat = ['TICKET', 'A4', 'A5'].includes(record?.formato_de_pdf)
    ? record.formato_de_pdf
    : ['TICKET', 'A4', 'A5'].includes(defaultFormat)
      ? defaultFormat
      : 'TICKET';
  const maxWidthPx =
    pdfFormat === 'A4' ? '740px' : pdfFormat === 'A5' ? '520px' : '320px';

  const sunatStatus = resolveSunatStatus(record);
  const date = fmtDate(fecha);
  const payLabel =
    record?.metodo_pago_nombre
    || {
      digital: 'Billetera electrónica',
      bank: 'Transferencia / CCI',
      cash: 'Efectivo',
      pos: 'POS',
      credit: 'Crédito',
    }[metodoPago]
    || metodoPago
    || '—';
  const clientName = cliente
    ? `${cliente.nombre || ''} ${cliente.apellidos || ''}`.trim()
    : 'Consumidor final';

  const rows = items
    .map(
      (it) => `
    <tr>
      <td>${escapeXml(it.nombre)}</td>
      <td style="text-align:center">${it.qty}</td>
      <td style="text-align:right">S/. ${Number(it.precio || 0).toFixed(2)}</td>
      <td style="text-align:right">S/. ${(Number(it.qty || 0) * Number(it.precio || 0)).toFixed(2)}</td>
    </tr>`,
    )
    .join('');

  const dscAmt = Number(discountAmt || (discount ? subtotal * discount : 0));
  const opGravada = Number(record?.opGravada ?? Number(total || 0) / 1.18);
  const igvMonto = Number(record?.igvMonto ?? Number(total || 0) - opGravada);
  const dscLabel =
    discount > 0 && discount < 1
      ? `Descuento (${(discount * 100).toFixed(0)}%)`
      : 'Descuento';
  const discountRow =
    dscAmt > 0
      ? `<tr><td colspan="3" style="text-align:right">${dscLabel}</td><td style="text-align:right;color:green">-S/. ${dscAmt.toFixed(2)}</td></tr>`
      : '';

  const cuotasHtml =
    condicion_pago === 'CREDITO'
    && Array.isArray(venta_al_credito)
    && venta_al_credito.length > 0
      ? `<div class="divider"></div>
       <p><strong>Cronograma de Crédito (venta_al_credito):</strong></p>
       ${venta_al_credito
         .map(
           (c) =>
             `<p style="font-size:11px">• Cuota #${c.cuota} — Vence: ${escapeXml(c.fecha_de_pago)} — S/. ${Number(c.importe || 0).toFixed(2)}</p>`,
         )
         .join('')}`
      : '';

  const logoTag = empresa?.logoPath
    ? `<div style="text-align:center;margin-bottom:8px"><img src="${empresa.logoPath}" alt="logo" style="max-height:70px;max-width:200px;object-fit:contain" /></div>`
    : '';

  return `<!DOCTYPE html><html lang="es"><head>
    <meta charset="UTF-8">
    <title>${escapeXml(empresa?.razonSocial || 'ERSOFT')} - ${escapeXml(tipo)} ${escapeXml(voucherCode)} (${pdfFormat})</title>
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
    <p class="center"><strong>N° Comprobante:</strong> ${escapeXml(voucherCode)} · <strong>Formato:</strong> ${pdfFormat}</p>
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
      <p>®ERSOFT - Representación impresa (${pdfFormat})</p>
    </div>
    <script>window.onload = () => { window.print(); }</script>
  </body></html>`;
};

const buildReporteHTML = (records, empresa) => {
  const rows = records
    .map((r) => {
      const st = resolveSunatStatus(r);
      return `
    <tr class="${r.estado === 'Anulado' ? 'anulado' : ''}">
      <td>${escapeXml(getVoucherCode(r))}</td><td>${escapeXml(r.tipo)}</td>
      <td>${escapeXml(r.cliente ? `${r.cliente.nombre || ''} ${r.cliente.apellidos || ''}`.trim() : 'Consumidor final')}</td>
      <td>${escapeXml(r.cliente?.documento || '—')}</td>
      <td>${fmtDate(r.fecha)}</td>
      <td style="text-align:right">S/. ${(r.total || 0).toFixed(2)}</td>
      <td>${st}</td>
    </tr>`;
    })
    .join('');
  const total = records
    .filter((r) => r.estado === 'Activo')
    .reduce((s, r) => s + (r.total || 0), 0);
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
      <thead><tr><th>Comprobante</th><th>Tipo</th><th>Cliente</th><th>Documento</th><th>Fecha</th><th>Total</th><th>Estado SUNAT</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="total">TOTAL ACTIVOS: S/. ${total.toFixed(2)}</p>
    <div class="footer">®ERSOFT - Todos los derechos reservados</div>
    <script>window.onload = () => { window.print(); }</script>
  </body></html>`;
};

const TIPOS = ['Todos', 'Ticket', 'Boleta', 'Factura'];
const ESTADOS = ['Todos', 'Activo', 'Anulado'];
const ESTADOS_SUNAT = [
  'Todos',
  'NO_APLICA',
  'PENDIENTE_SOL',
  'EMITIDO_MANUAL_SOL',
  'PENDIENTE',
  'ACEPTADO',
  'ANULADO',
];
const CONDICIONES_PAGO = ['Todos', 'CONTADO', 'CREDITO'];

const UI_TIPO_TO_API = {
  Ticket: 'NOTA_VENTA',
  Boleta: 'BOLETA',
  Factura: 'FACTURA',
};

const UI_ESTADO_TO_API = {
  Activo: 'EMITIDA',
  Anulado: 'ANULADA',
};

/* ─── TBF Page ─── */
const TBF = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { verifyPassword, verifyPasswordAsync, user } = useAuth();
  const { bulkUpdateStock } = useInventario();
  const { empresa } = useEmpresa();
  const { vincularSolVentaApi, anularVentaApi } = useFinanzas();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const ds = useDS();
  const apiMode = isApiEnabled();

  // ── Permisos oficiales del catálogo de 14 módulos (módulo `tbf`) ──
  const canViewTbf = can('tbf', 'VER');
  const canDescargarCpe = can('tbf', 'DESCARGAR_CPE');
  const canConsultarSunat = can('tbf', 'CONSULTAR_SUNAT');
  const canAnularComprobante = can('tbf', 'ANULAR_COMPROBANTE');
  const canVerCostos = can('inventario_catalogo', 'VER_COSTOS_COMPRA');

  const userSucursalId =
    effectiveSucursalId ?? user?.sucursal_id ?? user?.sucursalId ?? '1';

  const sucursalesQuery = useSucursalesQuery();
  const sucursales = useMemo(() => {
    if (
      apiMode
      && Array.isArray(sucursalesQuery.data)
      && sucursalesQuery.data.length > 0
    ) {
      return sucursalesQuery.data;
    }
    return getBranches();
  }, [apiMode, sucursalesQuery.data]);

  const [comprobantes, setComprobantes] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('ersoft_comprobantes') || '[]');
    } catch {
      return [];
    }
  });
  const [sucursalFilter, setSucursalFilter] = useState('Todos');
  const [tipoFilter, setTipoFilter] = useState('Todos');
  const [idFilter, setIdFilter] = useState('');
  const [docFilter, setDocFilter] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [estadoFilter, setEstadoFilter] = useState('Todos');
  const [sunatFilter, setSunatFilter] = useState('Todos');
  const [condicionFilter, setCondicionFilter] = useState('Todos');
  const [applied, setApplied] = useState({});
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 25;

  // Modal Detalle (`useVentaDetailQuery(selectedId)`)
  const [detailTarget, setDetailTarget] = useState(null);
  const detailQuery = useVentaDetailQuery(detailTarget?.venta_id || detailTarget?.id, {
    enabled: apiMode && Boolean(detailTarget) && isUuid(detailTarget?.venta_id || detailTarget?.id),
  });
  const resolvedDetailRecord = apiMode
    ? detailQuery.data || detailTarget
    : detailTarget;

  // Modal Anulación (`POST /api/v1/ventas/{id}/anular`)
  const [anulTarget, setAnulTarget] = useState(null);
  const [anulMotivo, setAnulMotivo] = useState('');
  const [anulPwd, setAnulPwd] = useState('');
  const [anulError, setAnulError] = useState('');
  const [submittingAnul, setSubmittingAnul] = useState(false);

  // Modal Vincular N° Portal SOL (`PATCH /api/v1/ventas/{id}/vincular-sol`)
  const [solTarget, setSolTarget] = useState(null);
  const [solNumber, setSolNumber] = useState('');
  const [solError, setSolError] = useState('');
  const [submittingSol, setSubmittingSol] = useState(false);

  // Banners
  const [syncBanner, setSyncBanner] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);

  const [showTipoMenu, setShowTipoMenu] = useState(false);
  const [showEstadoMenu, setShowEstadoMenu] = useState(false);
  const [showSunatMenu, setShowSunatMenu] = useState(false);
  const [showPagoMenu, setShowPagoMenu] = useState(false);

  // Bulk selection state (solo modo offline localStorage)
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkPwd, setBulkPwd] = useState('');
  const [bulkPwdError, setBulkPwdError] = useState('');

  useEffect(() => {
    if (apiMode) return undefined;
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
  }, [apiMode]);

  const ventasQueryParams = useMemo(() => {
    const f = applied;
    const qParts = [f.id, f.doc].map((v) => String(v || '').trim()).filter(Boolean);
    return {
      q: qParts[0] || undefined,
      tipo_comprobante:
        f.tipo && f.tipo !== 'Todos' ? UI_TIPO_TO_API[f.tipo] : undefined,
      estado_venta:
        f.estado && f.estado !== 'Todos'
          ? UI_ESTADO_TO_API[f.estado]
          : undefined,
      estado_sunat:
        f.sunat && f.sunat !== 'Todos' ? f.sunat : undefined,
      condicion_pago:
        f.condicion && f.condicion !== 'Todos' ? f.condicion : undefined,
      desde: f.desde || undefined,
      hasta: f.hasta || undefined,
      sucursal_id:
        isGlobalScope && f.sucursal && f.sucursal !== 'Todos' && isUuid(f.sucursal)
          ? f.sucursal
          : undefined,
      limit: PAGE_SIZE,
      offset: (currentPage - 1) * PAGE_SIZE,
    };
  }, [applied, currentPage, isGlobalScope]);

  const ventasQuery = useVentasQuery(ventasQueryParams, {
    enabled: canViewTbf,
  });

  const handleRefresh = async () => {
    if (apiMode) {
      try {
        await ventasQuery.refetch();
        setSyncBanner('Comprobantes sincronizados con el servidor.');
        setTimeout(() => setSyncBanner(null), 3000);
      } catch (err) {
        setActionNotice({
          color: 'red',
          text: formatPosApiError(err, 'No se pudo sincronizar TBF.'),
        });
      }
      return;
    }
    const saved = JSON.parse(
      localStorage.getItem('ersoft_comprobantes') || '[]',
    );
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

  const localFiltered = useMemo(() => {
    if (apiMode) return [];
    const visibleComprobantes = comprobantes.filter(
      (c) =>
        isGlobalScope
        || String(c.sucursalId || c.sucursal_id || '1')
          === String(userSucursalId),
    );
    return visibleComprobantes.filter((c) => {
      const f = applied;
      const sunatSt = resolveSunatStatus(c);
      if (
        isGlobalScope
        && f.sucursal
        && f.sucursal !== 'Todos'
        && String(c.sucursalId || c.sucursal_id) !== String(f.sucursal)
      ) {
        return false;
      }
      if (f.tipo && f.tipo !== 'Todos' && c.tipo !== f.tipo) return false;
      if (
        f.id
        && !getVoucherCode(c).toLowerCase().includes(f.id.toLowerCase())
      ) {
        return false;
      }
      if (f.doc && !(c.cliente?.documento || '').includes(f.doc)) return false;
      if (f.estado && f.estado !== 'Todos' && c.estado !== f.estado) {
        return false;
      }
      if (f.sunat && f.sunat !== 'Todos' && sunatSt !== f.sunat) return false;
      if (f.desde && c.fecha < f.desde) return false;
      if (f.hasta && c.fecha > `${f.hasta}T23:59:59`) return false;
      if (
        f.condicion
        && f.condicion !== 'Todos'
        && String(c.condicion_pago || 'CONTADO').toUpperCase() !== f.condicion
      ) {
        return false;
      }
      return true;
    });
  }, [apiMode, applied, comprobantes, isGlobalScope, userSucursalId]);

  const apiPageItems = useMemo(
    () =>
      apiMode && Array.isArray(ventasQuery.data?.items)
        ? ventasQuery.data.items
        : [],
    [apiMode, ventasQuery.data],
  );

  const totalItems = apiMode
    ? Number(ventasQuery.data?.total ?? apiPageItems.length)
    : localFiltered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedComprobantes = apiMode
    ? apiPageItems
    : localFiltered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const totalFiltrado = (apiMode ? paginatedComprobantes : localFiltered)
    .filter((c) => c.estado === 'Activo')
    .reduce((s, c) => s + (c.total || 0), 0);

  const handleApply = () => {
    setApplied({
      sucursal: sucursalFilter,
      tipo: tipoFilter,
      id: idFilter,
      doc: docFilter,
      estado: estadoFilter,
      sunat: sunatFilter,
      desde: fechaDesde,
      hasta: fechaHasta,
      condicion: condicionFilter,
    });
    setCurrentPage(1);
  };

  const ensureFullRecord = async (record) => {
    if (
      !apiMode
      || (Array.isArray(record?.items) && record.items.length > 0)
      || !isUuid(record?.venta_id || record?.id)
    ) {
      return record;
    }
    const targetId = record.venta_id || record.id;
    return queryClient.fetchQuery({
      queryKey: posKeys.ventaDetail(targetId),
      queryFn: () => posService.getVenta(targetId),
    });
  };

  /* ─── Acciones CPE (`tbf.DESCARGAR_CPE` & `tbf.CONSULTAR_SUNAT`) ─── */
  const handleVerPdf = async (record) => {
    if (!canDescargarCpe) return;
    if (record.enlace_del_pdf && /^https?:\/\//i.test(record.enlace_del_pdf)) {
      window.open(record.enlace_del_pdf, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      const fullRecord = await ensureFullRecord(record);
      const html = buildTicketHTMLFromRecord(
        fullRecord,
        empresa?.formato_de_pdf || 'TICKET',
        empresa,
      );
      const w = window.open('', '_blank');
      if (w) {
        w.document.write(html);
        w.document.close();
      }
    } catch (err) {
      setActionNotice({
        color: 'red',
        text: formatPosApiError(err, 'No se pudo cargar el detalle del comprobante.'),
      });
    }
  };

  const handleDownloadXmlOrCdr = async (record, kind = 'XML') => {
    if (!canDescargarCpe) return;
    const sunatSt = resolveSunatStatus(record);
    if (sunatSt === 'NO_APLICA') return;

    const directLink =
      kind === 'CDR' ? record.enlace_del_cdr : record.enlace_del_xml;
    if (directLink && /^https?:\/\//i.test(directLink)) {
      window.open(directLink, '_blank', 'noopener,noreferrer');
      return;
    }

    try {
      const fullRecord = await ensureFullRecord(record);
      const voucherCode = getVoucherCode(fullRecord);
      const empRuc =
        fullRecord?.empresa?.ruc || empresa?.ruc || '20123456789';
      const tipoCode = fullRecord.tipo === 'Factura' ? '01' : '03';
      const filename =
        kind === 'CDR'
          ? `R-${empRuc}-${tipoCode}-${voucherCode}.xml`
          : `${empRuc}-${tipoCode}-${voucherCode}.xml`;
      const xmlContent = buildSimulatedXmlContent(fullRecord, kind, empresa);
      triggerFileDownload(filename, xmlContent);
      setActionNotice({
        color: 'teal',
        text: `${kind} descargado (${filename}) — representación UBL 2.1.`,
      });
    } catch (err) {
      setActionNotice({
        color: 'red',
        text: formatPosApiError(err, `No se pudo generar el archivo ${kind}.`),
      });
    }
  };

  const handleConsultarEstado = async (record) => {
    if (!canConsultarSunat) return;
    const currentSunat = resolveSunatStatus(record);
    if (currentSunat === 'NO_APLICA') return;
    const voucherCode = getVoucherCode(record);

    if (apiMode && isUuid(record.venta_id || record.id)) {
      try {
        const fresh = await posService.getVenta(record.venta_id || record.id);
        queryClient.setQueryData(posKeys.ventaDetail(fresh.venta_id), fresh);
        await ventasQuery.refetch();
        setActionNotice({
          color: fresh.estado_sunat === 'ANULADO' ? 'amber' : 'green',
          text: `Estado SUNAT verificado · ${fresh.numero_comprobante}: ${fresh.estado_sunat}${fresh.sunat_description ? ` — ${fresh.sunat_description}` : ''}`,
        });
      } catch (err) {
        setActionNotice({
          color: 'red',
          text: formatPosApiError(err, 'No se pudo consultar el estado SUNAT.'),
        });
      }
      return;
    }

    if (currentSunat === 'ANULADO') {
      setActionNotice({
        color: 'amber',
        text: `Consulta Nubefact · ${voucherCode}: Comprobante ANULADO en SUNAT${record.motivo_anulacion ? ` — Motivo: "${record.motivo_anulacion}"` : ''}.`,
      });
      return;
    }

    const hash = record.codigo_hash || buildSimulatedHash(voucherCode);
    const desc = `La ${record.tipo} numero ${voucherCode}, ha sido aceptada`;
    const updated = comprobantes.map((c) => {
      if (c.id !== record.id) return c;
      return {
        ...c,
        estado_sunat: 'ACEPTADO',
        aceptada_por_sunat: true,
        sunat_responsecode: '0',
        sunat_description: desc,
        codigo_hash: hash,
      };
    });
    persistComprobantes(updated);
    setActionNotice({
      color: 'green',
      text: `Consulta Nubefact · ${desc} · Hash: ${hash}`,
    });
  };

  const openSolModal = (record) => {
    if (!canConsultarSunat) return;
    setSolTarget(record);
    setSolNumber(record.comprobante_externo_sunat || '');
    setSolError('');
  };

  const closeSolModal = () => {
    setSolTarget(null);
    setSolNumber('');
    setSolError('');
  };

  const handleVincularSol = async (e) => {
    if (e) e.preventDefault();
    if (!canConsultarSunat || !solTarget) return;
    const cleanNum = solNumber.trim().toUpperCase();
    if (!cleanNum) {
      setSolError(
        'Ingresa el N° de comprobante emitido en SUNAT Portal SOL (ej. E001-123 o EB01-123).',
      );
      return;
    }
    if (!/^[A-Z0-9]{4}-\d{1,10}$/.test(cleanNum)) {
      setSolError(
        'Usa el formato Serie-Correlativo de SUNAT Portal SOL (ej. E001-123 o EB01-123).',
      );
      return;
    }

    if (apiMode && isUuid(solTarget.venta_id || solTarget.id)) {
      setSubmittingSol(true);
      setSolError('');
      try {
        const updated = await vincularSolVentaApi(
          solTarget.venta_id || solTarget.id,
          cleanNum,
        );
        setActionNotice({
          color: 'teal',
          text: `Comprobante ${updated.numero_comprobante} vinculado a SUNAT Portal SOL (${cleanNum}) · Estado: ${updated.estado_sunat}.`,
        });
        closeSolModal();
      } catch (err) {
        setSolError(
          formatPosApiError(
            err,
            'No se pudo vincular el comprobante externo SUNAT SOL.',
          ),
        );
      } finally {
        setSubmittingSol(false);
      }
      return;
    }

    const record = comprobantes.find((c) => c.id === solTarget.id);
    if (!record || record.estado === 'Anulado') {
      closeSolModal();
      return;
    }

    const prevSunat = resolveSunatStatus(record);
    const prevExt = record.comprobante_externo_sunat || null;
    const updated = comprobantes.map((c) =>
      c.id === record.id
        ? {
            ...c,
            canal_emision: 'PORTAL_SOL_MANUAL',
            comprobante_externo_sunat: cleanNum,
            estado_sunat: 'EMITIDO_MANUAL_SOL',
            sunat_description: `Emitido en SUNAT Portal SOL (${cleanNum})`,
          }
        : c,
    );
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

  const handleAnular = async () => {
    if (!canAnularComprobante || !anulTarget) return;
    const motivoTrimmed = anulMotivo.trim();
    if (motivoTrimmed.length < 5) {
      setAnulError(
        'El motivo de anulación es obligatorio y debe tener al menos 5 caracteres.',
      );
      return;
    }
    if (motivoTrimmed.length > 100) {
      setAnulError('El motivo no debe exceder 100 caracteres.');
      return;
    }

    setSubmittingAnul(true);
    setAnulError('');
    try {
      const okPwd = verifyPasswordAsync
        ? await verifyPasswordAsync(anulPwd)
        : verifyPassword(anulPwd);
      if (!okPwd) {
        setAnulError('Contraseña incorrecta.');
        return;
      }

      if (apiMode && isUuid(anulTarget.venta_id || anulTarget.id)) {
        const cancelled = await anularVentaApi(
          anulTarget.venta_id || anulTarget.id,
          motivoTrimmed,
        );
        setActionNotice({
          color: 'red',
          text: `Comprobante ${cancelled.numero_comprobante} anulado atómicamente (Motivo: "${motivoTrimmed}") con reversión de stock, Kardex y arqueo.`,
        });
        closeAnulModal();
        return;
      }

      const record = comprobantes.find((c) => c.id === anulTarget.id);
      if (record && record.estado === 'Activo') {
        const changes = (record.items || [])
          .filter((it) => it._type === 'Producto')
          .map((it) => ({ id: it.id, delta: +it.qty }));
        if (changes.length > 0) bulkUpdateStock(changes);

        const nowIso = new Date().toISOString();
        const updated = comprobantes.map((c) =>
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
            : c,
        );
        persistComprobantes(updated);

        logAuditAction({
          usuario: user?.name || user?.username || 'Administrador',
          sucursalId: record.sucursalId || userSucursalId,
          modulo: 'TBF',
          tipoAccion: 'ANULAR',
          descripcion: `Anulación de comprobante ${record.id} (${record.tipo}) — Motivo: ${motivoTrimmed}`,
          datosPrevios: {
            estado: record.estado,
            estado_sunat: resolveSunatStatus(record),
          },
          datosNuevos: {
            estado: 'Anulado',
            estado_sunat: 'ANULADO',
            motivo_anulacion: motivoTrimmed,
          },
        });

        setActionNotice({
          color: 'red',
          text: `Comprobante ${record.id} anulado correctamente (Motivo: "${motivoTrimmed}") y stock restaurado.`,
        });
      }
      closeAnulModal();
    } catch (err) {
      setAnulError(
        formatPosApiError(err, 'No se pudo anular el comprobante en el servidor.'),
      );
    } finally {
      setSubmittingAnul(false);
    }
  };

  // ── Bulk select helpers (solo modo localStorage) ──
  const enterSelectMode = () => {
    if (!canAnularComprobante || apiMode) return;
    setSelectedIds(localFiltered.map((c) => c.id));
    setSelectMode(true);
  };
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };
  const toggleSelect = (id) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  const selectAll = () => setSelectedIds(localFiltered.map((c) => c.id));
  const deselectAll = () => setSelectedIds([]);

  const openBulkDeleteModal = () => {
    if (!canAnularComprobante || apiMode) return;
    setBulkPwd('');
    setBulkPwdError('');
    setShowBulkModal(true);
  };

  const handleBulkDelete = () => {
    if (!canAnularComprobante || apiMode) return;
    if (!verifyPassword(bulkPwd)) {
      setBulkPwdError('Contraseña incorrecta');
      return;
    }
    const updated = comprobantes.filter((c) => !selectedIds.includes(c.id));
    persistComprobantes(updated);
    setShowBulkModal(false);
    exitSelectMode();
  };

  const handleReporte = () => {
    if (!canDescargarCpe) return;
    const empresaSnap =
      JSON.parse(localStorage.getItem('ersoft_empresa') || 'null') || empresa;
    const recordsToPrint = apiMode ? paginatedComprobantes : localFiltered;
    const html = buildReporteHTML(recordsToPrint, empresaSnap);
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  const dropItemBase = 'w-full text-left px-4 py-2 text-sm transition-colors';
  const selectCls = `flex items-center gap-2 px-4 py-2.5 border rounded-full text-sm font-medium min-w-[120px] outline-none transition-colors ${ds.inputCls}`;

  return (
    <div className={`flex flex-col flex-1 -m-6 ${ds.pageBg}`}>
      {/* ── Header ── */}
      <PageHeader
        onBack={() => navigate('/principal')}
        right={<RefreshButton onRefresh={handleRefresh} />}
      />

      {/* ── Body ── */}
      <div className="flex-1 flex flex-col overflow-y-auto px-6 py-5 gap-4">
        {syncBanner && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-emerald-400">
            <span>✓ {syncBanner}</span>
            <Badge color="green" size="sm">TanStack Query</Badge>
          </div>
        )}

        {/* Feedback Banner de Operaciones CPE */}
        {actionNotice && (
          <Card padding="sm" className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Badge color={actionNotice.color} dot>
                TBF / SUNAT
              </Badge>
              <p className={`text-xs font-medium truncate ${ds.text}`}>
                {actionNotice.text}
              </p>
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
          {isGlobalScope && (
            <select
              aria-label="Filtrar por sucursal"
              value={sucursalFilter}
              onChange={(e) => setSucursalFilter(e.target.value)}
              className={`px-4 py-2.5 border rounded-full text-sm font-medium outline-none ${ds.inputCls}`}
            >
              <option value="Todos">Todas las Sedes</option>
              {sucursales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          )}

          {/* Tipo dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showTipoMenu;
                closeAllMenus();
                setShowTipoMenu(next);
              }}
              className={selectCls}
            >
              {tipoFilter === 'Ticket' ? 'Nota de Venta' : tipoFilter}{' '}
              <span className="text-xs ml-auto">▾</span>
            </button>
            {showTipoMenu && (
              <div
                className={`absolute top-full left-0 mt-1 w-44 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}
              >
                {TIPOS.map((t) => (
                  <button
                    type="button"
                    key={t}
                    onClick={() => {
                      setTipoFilter(t);
                      setShowTipoMenu(false);
                    }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${
                      tipoFilter === t ? 'font-bold text-yellow-500' : ''
                    }`}
                  >
                    {t === 'Ticket' ? 'Nota de Venta' : t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ID / Serie filter */}
          <input
            value={idFilter}
            onChange={(e) => setIdFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleApply()}
            placeholder="Serie / N° (ej. F001)"
            className={`px-4 py-2.5 border rounded-full text-sm outline-none w-44 transition-colors ${ds.inputCls}`}
          />

          {/* Doc filter */}
          <input
            value={docFilter}
            onChange={(e) => setDocFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleApply()}
            placeholder="Cliente o Documento (RUC / DNI)"
            className={`px-4 py-2.5 border rounded-full text-sm outline-none flex-1 min-w-[160px] transition-colors ${ds.inputCls}`}
          />

          {/* Date from */}
          <div className={`flex items-center gap-1.5 px-3 py-2.5 border rounded-full ${ds.inputCls}`}>
            <MdCalendarToday size={13} className={ds.iconColor} />
            <input
              type="date"
              value={fechaDesde}
              onChange={(e) => setFechaDesde(e.target.value)}
              className="bg-transparent outline-none text-sm w-32"
            />
          </div>

          {/* Date to */}
          <div className={`flex items-center gap-1.5 px-3 py-2.5 border rounded-full ${ds.inputCls}`}>
            <MdCalendarToday size={13} className={ds.iconColor} />
            <input
              type="date"
              value={fechaHasta}
              onChange={(e) => setFechaHasta(e.target.value)}
              className="bg-transparent outline-none text-sm w-32"
            />
          </div>
        </div>

        {/* Filter Row 2 */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showEstadoMenu;
                closeAllMenus();
                setShowEstadoMenu(next);
              }}
              className={selectCls}
            >
              Estado: {estadoFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showEstadoMenu && (
              <div
                className={`absolute top-full left-0 mt-1 w-40 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}
              >
                {ESTADOS.map((e) => (
                  <button
                    type="button"
                    key={e}
                    onClick={() => {
                      setEstadoFilter(e);
                      setShowEstadoMenu(false);
                    }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${
                      estadoFilter === e ? 'font-bold text-yellow-500' : ''
                    }`}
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
              onClick={() => {
                const next = !showSunatMenu;
                closeAllMenus();
                setShowSunatMenu(next);
              }}
              className={selectCls}
            >
              SUNAT: {sunatFilter} <span className="text-xs ml-auto">▾</span>
            </button>
            {showSunatMenu && (
              <div
                className={`absolute top-full left-0 mt-1 w-48 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}
              >
                {ESTADOS_SUNAT.map((st) => (
                  <button
                    type="button"
                    key={st}
                    onClick={() => {
                      setSunatFilter(st);
                      setShowSunatMenu(false);
                    }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${
                      sunatFilter === st ? 'font-bold text-yellow-500' : ''
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Condición de Pago filter */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                const next = !showPagoMenu;
                closeAllMenus();
                setShowPagoMenu(next);
              }}
              className={selectCls}
            >
              Condición: {condicionFilter}{' '}
              <span className="text-xs ml-auto">▾</span>
            </button>
            {showPagoMenu && (
              <div
                className={`absolute top-full left-0 mt-1 w-44 rounded-2xl border shadow-xl z-30 py-1 ${ds.dropBg}`}
              >
                {CONDICIONES_PAGO.map((m) => (
                  <button
                    type="button"
                    key={m}
                    onClick={() => {
                      setCondicionFilter(m);
                      setShowPagoMenu(false);
                    }}
                    className={`${dropItemBase} hover:bg-yellow-500/10 ${
                      condicionFilter === m ? 'font-bold text-yellow-500' : ''
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>

          <Btn
            variant="primary"
            size="sm"
            leftIcon={<FaFilter size={10} />}
            onClick={handleApply}
          >
            APLICAR
          </Btn>

          {!apiMode && canAnularComprobante && (
            <div className="ml-auto">
              {!selectMode ? (
                <Btn
                  variant="secondary"
                  size="sm"
                  leftIcon={<FaCheckSquare size={12} />}
                  onClick={enterSelectMode}
                >
                  Seleccionar
                </Btn>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-xs font-semibold ${ds.muted}`}>
                    {selectedIds.length} seleccionado
                    {selectedIds.length !== 1 ? 's' : ''}
                  </span>
                  <Btn variant="secondary" size="sm" onClick={selectAll}>
                    Todo
                  </Btn>
                  <Btn variant="secondary" size="sm" onClick={deselectAll}>
                    Ninguno
                  </Btn>
                  <Btn
                    variant="danger"
                    size="sm"
                    leftIcon={<FaTrash size={11} />}
                    onClick={openBulkDeleteModal}
                    disabled={selectedIds.length === 0}
                  >
                    Eliminar
                  </Btn>
                  <Btn variant="secondary" size="sm" onClick={exitSelectMode}>
                    Cancelar
                  </Btn>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── List ── */}
        <div className="flex-1 overflow-y-auto space-y-2.5">
          {paginatedComprobantes.length === 0 ? (
            <EmptyState
              icon={<FaFileInvoiceDollar />}
              title="Sin comprobantes"
              message="No hay comprobantes que coincidan con los filtros seleccionados."
            />
          ) : (
            paginatedComprobantes.map((record) => {
              const voucherCode = getVoucherCode(record);
              const sunatStatus = resolveSunatStatus(record);
              const sunatBadge =
                SUNAT_BADGE_CONFIG[sunatStatus] || SUNAT_BADGE_CONFIG.PENDIENTE;
              const anulado =
                record.estado === 'Anulado'
                || record.estado_venta === 'ANULADA'
                || sunatStatus === 'ANULADO';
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
                : record.cliente_nombre || 'Consumidor final';

              return (
                <Card
                  key={record.venta_id || record.id}
                  padding="none"
                  onClick={
                    selectMode ? () => toggleSelect(record.id) : undefined
                  }
                  className={`flex flex-wrap lg:flex-nowrap items-center gap-4 px-5 py-3.5 transition-all cursor-${
                    selectMode ? 'pointer' : 'default'
                  } ${anulado ? 'opacity-65' : ''} ${
                    selectMode && isSelected ? 'ring-2 ring-yellow-500/70' : ''
                  }`}
                >
                  {selectMode && (
                    <div
                      className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-yellow-500 border-yellow-500'
                          : ds.isDark
                            ? 'border-gray-500'
                            : 'border-gray-400'
                      }`}
                    >
                      {isSelected && (
                        <span className="text-black text-xs font-bold">✓</span>
                      )}
                    </div>
                  )}

                  {/* Info */}
                  <div className="flex-1 min-w-[220px]">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p
                        className={`font-bold text-sm ${
                          anulado ? 'line-through' : ''
                        } ${ds.text}`}
                      >
                        {record.tipo === 'Ticket'
                          ? 'Nota de Venta'
                          : record.tipo}{' '}
                        · {voucherCode}
                      </p>
                      <Badge color={anulado ? 'red' : 'green'} dot>
                        {anulado ? 'Anulado' : record.estado}
                      </Badge>
                      <Badge color={sunatBadge.color} dot={sunatBadge.dot}>
                        {sunatStatus === 'EMITIDO_MANUAL_SOL'
                        && record.comprobante_externo_sunat
                          ? `EMITIDO_MANUAL_SOL · ${record.comprobante_externo_sunat}`
                          : sunatBadge.label}
                      </Badge>
                      {record.condicion_pago === 'CREDITO' && (
                        <Badge color="indigo">
                          Crédito (
                          {Array.isArray(record.venta_al_credito)
                          && record.venta_al_credito.length > 0
                            ? `${record.venta_al_credito.length} cuota${
                                record.venta_al_credito.length > 1 ? 's' : ''
                              }`
                            : 'CxC'}
                          )
                        </Badge>
                      )}
                    </div>
                    <div
                      className={`flex flex-wrap gap-x-4 gap-y-1 text-xs mt-1 ${ds.muted}`}
                    >
                      <span>{clientName}</span>
                      <span>
                        Doc:{' '}
                        {record.cliente?.documento
                          || record.cliente_numero_documento
                          || '—'}
                      </span>
                      {record.sucursal_nombre && (
                        <span>Sede: {record.sucursal_nombre}</span>
                      )}
                      {record.comprobante_externo_sunat && (
                        <span className="text-teal-500 font-semibold">
                          Portal SOL: {record.comprobante_externo_sunat}
                        </span>
                      )}
                      <span>{fmtDate(record.fecha)}</span>
                      <span className={`font-bold ${ds.text}`}>
                        S/. {Number(record.total || 0).toFixed(2)}
                      </span>
                      {record.motivo_anulacion && (
                        <span className="text-red-400 font-medium">
                          Motivo baja: &ldquo;{record.motivo_anulacion}&rdquo;
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Acciones por comprobante */}
                  {!selectMode && (
                    <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                      {canViewTbf && (
                        <Btn
                          variant="ghost"
                          size="sm"
                          leftIcon={<FaEye size={12} />}
                          onClick={() => setDetailTarget(record)}
                          title="Ver detalle del comprobante"
                        >
                          Detalle
                        </Btn>
                      )}

                      {isPortalSolManual && !anulado && canConsultarSunat && (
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

                      {canDescargarCpe && (
                        <>
                          <Btn
                            variant="secondary"
                            size="sm"
                            leftIcon={
                              <FaFilePdf size={11} className="text-red-400" />
                            }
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
                            title={
                              isCpe
                                ? 'Descargar XML UBL 2.1'
                                : 'XML solo aplica a Factura o Boleta electrónica'
                            }
                          >
                            XML
                          </Btn>

                          <Btn
                            variant="ghost"
                            size="sm"
                            disabled={!isCpe}
                            leftIcon={<FaCheckCircle size={11} />}
                            onClick={() => handleDownloadXmlOrCdr(record, 'CDR')}
                            title={
                              isCpe
                                ? 'Descargar Constancia de Recepción (CDR)'
                                : 'CDR solo aplica a Factura o Boleta electrónica'
                            }
                          >
                            CDR
                          </Btn>
                        </>
                      )}

                      {canConsultarSunat && (
                        <Btn
                          variant="ghost"
                          size="sm"
                          disabled={!isCpe}
                          leftIcon={<FaSyncAlt size={11} />}
                          onClick={() => handleConsultarEstado(record)}
                          title={
                            isCpe
                              ? 'Consultar estado en Nubefact / SUNAT'
                              : 'Nota de Venta interna no aplica a SUNAT'
                          }
                        >
                          Consultar Estado
                        </Btn>
                      )}

                      {canAnularComprobante &&
                        (!anulado ? (
                          <Btn
                            variant="ghost"
                            size="sm"
                            leftIcon={
                              <FaBan size={12} className="text-red-400" />
                            }
                            onClick={() => openAnulModal(record)}
                            title="Anular comprobante"
                            className="!text-red-400 hover:!bg-red-500/10"
                          >
                            Anular
                          </Btn>
                        ) : (
                          <span
                            className={`px-2 py-1 text-xs flex items-center gap-1 ${ds.subtle}`}
                            title="Comprobante ya anulado"
                          >
                            <FaBan size={13} />
                          </span>
                        ))}
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>

        {/* ── Paginación server-side (25 registros por página) ── */}
        <PaginationBar
          currentPage={safePage}
          totalItems={totalItems}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="comprobantes"
          className="rounded-2xl shrink-0"
        />
      </div>

      {/* ── Footer ── */}
      <div className="flex items-center justify-between px-8 py-4 border-t bg-[#1a1a1a] border-gray-800">
        <span className="text-white font-bold text-sm">
          MONTO EN PÁGINA (ACTIVOS): S/. {totalFiltrado.toFixed(2)}
        </span>
        {canDescargarCpe && (
          <Btn
            variant="secondary"
            onClick={handleReporte}
            className="!border-white !text-white hover:!bg-yellow-500 hover:!border-yellow-500 hover:!text-black transition-colors duration-300 cursor-pointer"
          >
            GENERAR REPORTE
          </Btn>
        )}
      </div>

      {/* ── Modal Detalle del Comprobante (`useVentaDetailQuery`) ── */}
      {detailTarget && (
        <div
          className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-4`}
        >
          <Card
            variant="raised"
            padding="lg"
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto flex flex-col gap-4"
          >
            <div className={`flex items-center justify-between pb-3 border-b ${ds.divider}`}>
              <div>
                <h3 className={`font-bold text-base ${ds.text}`}>
                  {resolvedDetailRecord?.tipo === 'Ticket'
                    ? 'Nota de Venta'
                    : resolvedDetailRecord?.tipo}{' '}
                  · {getVoucherCode(resolvedDetailRecord)}
                </h3>
                <p className={`text-xs ${ds.muted}`}>
                  Emitido: {fmtDate(resolvedDetailRecord?.fecha)} · Atención:{' '}
                  {resolvedDetailRecord?.vendedor || 'Operador'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className={`p-1.5 rounded-lg ${ds.muted} hover:text-red-400`}
              >
                <FaTimes size={15} />
              </button>
            </div>

            {apiMode && detailQuery.isLoading ? (
              <p className={`text-sm py-8 text-center ${ds.muted}`}>
                Cargando detalle del comprobante…
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className={`p-3 rounded-xl border ${ds.cardFlat}`}>
                    <p className={`font-bold uppercase ${ds.muted}`}>Cliente</p>
                    <p className={`font-bold mt-0.5 ${ds.text}`}>
                      {resolvedDetailRecord?.cliente
                        ? `${resolvedDetailRecord.cliente.nombre || ''} ${resolvedDetailRecord.cliente.apellidos || ''}`.trim()
                        : resolvedDetailRecord?.cliente_nombre || 'Clientes Varios'}
                    </p>
                    <p className={ds.muted}>
                      {resolvedDetailRecord?.cliente?.docType || 'Doc'}:{' '}
                      {resolvedDetailRecord?.cliente?.documento || '—'}
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${ds.cardFlat}`}>
                    <p className={`font-bold uppercase ${ds.muted}`}>
                      Condición y SUNAT
                    </p>
                    <p className={`font-bold mt-0.5 ${ds.text}`}>
                      {resolvedDetailRecord?.condicion_pago || 'CONTADO'} ·{' '}
                      {resolveSunatStatus(resolvedDetailRecord)}
                    </p>
                    <p className={ds.muted}>
                      Canal: {resolvedDetailRecord?.canal_emision || 'INTERNO_NV'}
                      {resolvedDetailRecord?.comprobante_externo_sunat
                        ? ` (${resolvedDetailRecord.comprobante_externo_sunat})`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className={`rounded-xl border overflow-x-auto ${ds.divider}`}>
                  <table className="w-full text-xs">
                    <thead className={`${ds.cardFlat} border-b ${ds.divider}`}>
                      <tr>
                        <th className="py-2 px-3 text-left">Descripción</th>
                        <th className="py-2 px-3 text-center">Cant.</th>
                        <th className="py-2 px-3 text-right">P. Unit.</th>
                        {canVerCostos && (
                          <th className="py-2 px-3 text-right">Costo Snap.</th>
                        )}
                        <th className="py-2 px-3 text-right">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(resolvedDetailRecord?.items || []).map((it, idx) => (
                        <tr
                          key={it.id || idx}
                          className={`border-t ${ds.divider}`}
                        >
                          <td className={`py-2 px-3 font-medium ${ds.text}`}>
                            {it.nombre || it.descripcion}
                          </td>
                          <td className={`py-2 px-3 text-center ${ds.text}`}>
                            {it.qty ?? it.cantidad} {it.unidad_de_medida || 'NIU'}
                          </td>
                          <td className={`py-2 px-3 text-right ${ds.text}`}>
                            S/. {Number(it.precio || 0).toFixed(2)}
                          </td>
                          {canVerCostos && (
                            <td className={`py-2 px-3 text-right ${ds.muted}`}>
                              {it.costo_unitario_snapshot === null
                              || it.costo_unitario_snapshot === undefined
                                ? '—'
                                : `S/. ${Number(it.costo_unitario_snapshot).toFixed(2)}`}
                            </td>
                          )}
                          <td className={`py-2 px-3 text-right font-bold ${ds.text}`}>
                            S/.{' '}
                            {Number(
                              it.total_linea
                                ?? it.subtotal
                                ?? (it.qty || 0) * (it.precio || 0),
                            ).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {Array.isArray(resolvedDetailRecord?.pagos_detalle_json)
                  && resolvedDetailRecord.pagos_detalle_json.length > 0 && (
                    <div className={`p-3 rounded-xl border text-xs space-y-1 ${ds.cardFlat}`}>
                      <p className={`font-bold uppercase ${ds.muted}`}>
                        Pagos Registrados
                      </p>
                      {resolvedDetailRecord.pagos_detalle_json.map((pg, i) => (
                        <div key={i} className="flex justify-between">
                          <span className={ds.text}>
                            {pg.metodo_pago_nombre || pg.metodo_pago || 'Pago'}
                            {pg.referencia ? ` (Ref: ${pg.referencia})` : ''}
                          </span>
                          <span className={`font-bold ${ds.text}`}>
                            S/. {Number(pg.monto || 0).toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                {Array.isArray(resolvedDetailRecord?.venta_al_credito)
                  && resolvedDetailRecord.venta_al_credito.length > 0 && (
                    <div className={`p-3 rounded-xl border text-xs space-y-1 ${ds.cardFlat}`}>
                      <p className={`font-bold uppercase ${ds.muted}`}>
                        Cronograma al Crédito
                      </p>
                      {resolvedDetailRecord.venta_al_credito.map((c) => (
                        <div key={c.cuota} className="flex justify-between">
                          <span className={ds.text}>
                            Cuota #{c.cuota} · Vence {c.fecha_de_pago}
                          </span>
                          <span className={`font-bold ${ds.text}`}>
                            S/. {Number(c.importe || 0).toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                <div className="flex items-center justify-between pt-2 border-t border-dashed border-gray-500/40">
                  <div className={`text-xs ${ds.muted}`}>
                    Subtotal s/IGV: S/.{' '}
                    {Number(resolvedDetailRecord?.opGravada || 0).toFixed(2)} ·
                    IGV: S/.{' '}
                    {Number(resolvedDetailRecord?.igvMonto || 0).toFixed(2)}
                  </div>
                  <div className={`text-base font-extrabold ${ds.text}`}>
                    TOTAL: S/.{' '}
                    {Number(resolvedDetailRecord?.total || 0).toFixed(2)}
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-1">
              {canDescargarCpe && (
                <Btn
                  variant="primary"
                  size="sm"
                  leftIcon={<FaFilePdf size={11} />}
                  onClick={() => handleVerPdf(resolvedDetailRecord)}
                >
                  Imprimir PDF
                </Btn>
              )}
              <Btn
                variant="secondary"
                size="sm"
                onClick={() => setDetailTarget(null)}
              >
                Cerrar
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* ── Modal Vincular N° Comprobante Portal SOL (`PATCH /ventas/{id}/vincular-sol`) ── */}
      {solTarget && (
        <div
          className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}
        >
          <form
            onSubmit={handleVincularSol}
            noValidate
            className="w-full max-w-md"
          >
            <Card variant="raised" padding="lg" className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FaLink className="text-teal-500 shrink-0" size={16} />
                  <h3 className={`font-bold text-base ${ds.text}`}>
                    Vincular N° Portal SOL ({getVoucherCode(solTarget)})
                  </h3>
                </div>
                <Badge color="teal">PORTAL_SOL_MANUAL</Badge>
              </div>

              <p className={`text-xs leading-relaxed ${ds.muted}`}>
                Registra o actualiza el número oficial de {solTarget.tipo}{' '}
                emitido gratuitamente en{' '}
                <strong className={ds.text}>SUNAT Portal SOL</strong>. El estado
                SUNAT pasará a{' '}
                <strong className={ds.text}>EMITIDO_MANUAL_SOL</strong>.
              </p>

              <Input
                filled
                autoFocus
                label="N° Comprobante Portal SOL *"
                aria-label="N° Comprobante Portal SOL"
                placeholder={
                  solTarget.tipo === 'Factura'
                    ? 'Ej. E001-000015'
                    : 'Ej. EB01-000012'
                }
                maxLength={24}
                value={solNumber}
                onChange={(e) => {
                  setSolNumber(e.target.value.toUpperCase());
                  setSolError('');
                }}
                error={solError}
              />

              <div className="flex gap-3 pt-1">
                <Btn
                  type="button"
                  variant="secondary"
                  fullWidth
                  disabled={submittingSol}
                  onClick={closeSolModal}
                >
                  Cancelar
                </Btn>
                <Btn
                  type="submit"
                  variant="primary"
                  fullWidth
                  disabled={submittingSol}
                >
                  {submittingSol ? 'Vinculando…' : 'Guardar N° SOL'}
                </Btn>
              </div>
            </Card>
          </form>
        </div>
      )}

      {/* ── Modal Anular Comprobante (`POST /ventas/{id}/anular`: motivo mín. 5 chars) ── */}
      {anulTarget && (
        <div
          className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}
        >
          <Card
            variant="raised"
            padding="lg"
            className="w-full max-w-md flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FaBan className="text-red-400 shrink-0" size={18} />
                <h3 className={`font-bold text-base ${ds.text}`}>
                  Anular Comprobante ({getVoucherCode(anulTarget)})
                </h3>
              </div>
              <Badge color="red">generar_anulacion</Badge>
            </div>

            <p className={`text-xs leading-relaxed ${ds.muted}`}>
              Esta operación comunicará la baja del comprobante{' '}
              <strong className={ds.text}>{getVoucherCode(anulTarget)}</strong>{' '}
              y restaurará atómicamente el stock, Kardex y caja. Exige un{' '}
              <strong className={ds.text}>motivo obligatorio</strong> (mín. 5 y
              máx. 100 caracteres).
            </p>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  className={`text-xs font-semibold uppercase tracking-wider ${ds.muted}`}
                >
                  Motivo de Anulación <span className="text-red-400">*</span>
                </label>
                <span
                  className={`text-[11px] font-mono ${
                    anulMotivo.trim().length > 90
                      ? 'text-amber-500 font-bold'
                      : ds.muted
                  }`}
                >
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
                onChange={(e) => {
                  setAnulMotivo(e.target.value.slice(0, 100));
                  setAnulError('');
                }}
              />
            </div>

            <Input
              filled
              type="password"
              label="Confirma tu contraseña"
              aria-label="Contraseña de confirmación"
              value={anulPwd}
              onChange={(e) => {
                setAnulPwd(e.target.value);
                setAnulError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleAnular()}
              placeholder={
                isGlobalScope ? 'Contraseña Master' : 'Tu contraseña de usuario'
              }
            />

            {anulError && (
              <p role="alert" className="text-red-400 text-xs font-medium">
                {anulError}
              </p>
            )}

            <div className="flex gap-3 pt-1">
              <Btn
                variant="secondary"
                fullWidth
                disabled={submittingAnul}
                onClick={closeAnulModal}
              >
                Cancelar
              </Btn>
              <Btn
                variant="danger"
                fullWidth
                disabled={
                  submittingAnul
                  || anulMotivo.trim().length < 5
                  || anulMotivo.trim().length > 100
                }
                onClick={handleAnular}
              >
                {submittingAnul ? 'ANULANDO…' : 'CONFIRMAR ANULACIÓN'}
              </Btn>
            </div>
          </Card>
        </div>
      )}

      {/* ── Bulk Delete Modal (solo modo offline) ── */}
      {!apiMode && showBulkModal && (
        <div
          className={`fixed inset-0 ${ds.overlayBg} backdrop-blur-sm flex items-center justify-center z-50 p-6`}
        >
          <Card
            variant="raised"
            padding="lg"
            className="w-full max-w-sm flex flex-col gap-4"
          >
            <div className="flex items-center gap-3">
              <FaTrash className="text-red-400 shrink-0" size={16} />
              <h3 className={`font-bold text-base ${ds.text}`}>
                Eliminar Comprobantes
              </h3>
            </div>
            <p className={`text-sm ${ds.muted}`}>
              Se eliminarán permanentemente{' '}
              <strong className={ds.text}>
                {selectedIds.length} comprobante
                {selectedIds.length !== 1 ? 's' : ''}
              </strong>
              . Confirma con tu contraseña.
            </p>
            <Input
              filled
              type="password"
              value={bulkPwd}
              autoFocus
              onChange={(e) => {
                setBulkPwd(e.target.value);
                setBulkPwdError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleBulkDelete()}
              placeholder={isGlobalScope ? 'Contraseña Master' : 'Tu contraseña'}
            />
            {bulkPwdError && (
              <p className="text-red-400 text-xs">{bulkPwdError}</p>
            )}
            <div className="flex gap-3">
              <Btn
                variant="secondary"
                fullWidth
                onClick={() => setShowBulkModal(false)}
              >
                Cancelar
              </Btn>
              <Btn variant="danger" fullWidth onClick={handleBulkDelete}>
                ELIMINAR
              </Btn>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export default TBF;
