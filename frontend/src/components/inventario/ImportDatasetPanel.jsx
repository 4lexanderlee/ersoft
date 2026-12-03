import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useInventario } from '../../context/InventarioContext';
import { useDS } from '../../hooks/useDS';
import { usePermission } from '../../hooks/usePermission';
import {
  FaTimes,
  FaUpload,
  FaSearch,
  FaExclamationTriangle,
  FaCheckCircle,
  FaFileExcel,
  FaDownload,
} from 'react-icons/fa';
import Btn from '../ui/Btn';
import {
  COLUMNS,
  safeStr,
  findColumnIndex,
  parseDatasetRow,
  validateRow,
  transformRowToItem,
  getOfficialSampleDataset,
  validateDatasetHeaders,
} from '../../utils/importDatasetUtils';

const ImportDatasetPanel = ({ onClose }) => {
  const { theme } = useTheme();
  const ds = useDS();
  const { verifyPassword, user } = useAuth();
  const { can, isGlobalScope, effectiveSucursalId } = usePermission();
  const { lotes, productos, servicios, almacenes, bulkImport } = useInventario();
  const allowedAlmacenes = almacenes.filter(a => isGlobalScope || String(a.sucursalId) === String(effectiveSucursalId));
  const allowedLotes = lotes.filter(l => allowedAlmacenes.some(a => String(a.id) === String(l.almacenId)));
  const canImport = can('inventario', 'CREAR');

  const [step, setStep] = useState('upload'); // 'upload' | 'preview'
  const [rows, setRows] = useState([]);
  const [rowErrors, setRowErrors] = useState([]);
  const [search, setSearch] = useState('');
  const [fileName, setFileName] = useState('');
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwd, setPwd] = useState('');
  const [pwdError, setPwdError] = useState('');
  const fileRef = useRef(null);

  const existingBarcodes = new Set(
    [...productos, ...servicios].flatMap(p => [
      p.codigoBarras ? String(p.codigoBarras) : null,
      ...(p.variantes || []).map(v => (v.barcode ? String(v.barcode) : null)),
    ]).filter(Boolean)
  );

  // ── Download Official Excel Template v1.1 ──────────────────────
  const handleDownloadTemplate = () => {
    const activeLote = allowedLotes.find(l => l.estado === 'Activo');
    const activeLoteName = activeLote?.nombre || 'CREAR LOTE ACTIVO';
    const activeAlmacenName = allowedAlmacenes.find(a => String(a.id) === String(activeLote?.almacenId))?.nombre || 'CREAR ALMACÉN';

    const { headers, sampleRows } = getOfficialSampleDataset(activeLoteName, activeAlmacenName);

    const ws = XLSX.utils.json_to_sheet(sampleRows, { header: headers });
    ws['!cols'] = headers.map(header => ({ wch: ['NOMBRE', 'IMAGEN_URL', 'DESCRIPCION'].includes(header) ? 45 : 24 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Plantilla ERSOFT v1.1');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ERSOFT v1.1 — Instrucciones'],
      ['Mantén las 14 columnas de la primera hoja. Una fila por producto o servicio.'],
      ['Productos: LOTES y ALMACEN deben coincidir con un lote activo de tu sucursal.'],
      ['Variantes: se configuran manualmente desde Editar producto después de importar.'],
      ['Servicios: deja LOTES, ALMACEN y STOCK vacíos; usa UNIDAD_MEDIDA ZZ.'],
      ['NIU usa stock entero; KGM, MTR y LTR admiten decimales. Usa punto decimal.'],
      ['COD_BARRAS: formato Texto para conservar ceros iniciales. No repitas códigos.'],
      ['El stock importado es INVENTARIO_INICIAL, no una venta.'],
    ]), 'Instrucciones');
    XLSX.writeFile(wb, 'Plantilla_Importacion_ERSOFT_v1.1.xlsx');
  };

  const parseFile = (file) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array', cellDates: true, raw: true });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });

        if (raw.length < 2) {
          alert('El archivo está vacío o no contiene filas de datos.');
          return;
        }

        const headerRow = raw[0].map(h => safeStr(h));
        const colIndices = {};
        COLUMNS.forEach(col => {
          colIndices[col] = findColumnIndex(headerRow, col);
        });

        const dataRows = raw.slice(1).filter(r => r.some(c => c !== '' && c != null));
        const parsed = dataRows.map(r => parseDatasetRow(r, colIndices));

        // Validate all rows
        const seenBarcodes = new Set(existingBarcodes);
        const allErrors = validateDatasetHeaders(headerRow);
        if (!parsed.length) allErrors.push('El archivo no contiene registros.');
        parsed.forEach((row, idx) => {
          const errs = validateRow(row, idx + 2, allowedLotes, seenBarcodes, allowedAlmacenes);
          if (errs.length > 0) allErrors.push(...errs);
          const bc = safeStr(row['COD_BARRAS']);
          if (bc && /^\d{6,}$/.test(bc)) seenBarcodes.add(bc);
        });

        setRows(parsed);
        setRowErrors(allErrors);
        setStep('preview');
        setSearch('');
      } catch {
        alert('Error al leer el archivo. Asegúrate de que sea un CSV o XLSX válido.');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);
    parseFile(file);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['csv', 'xlsx', 'xls'].includes(ext)) {
      alert('Solo se aceptan archivos CSV o XLSX.');
      return;
    }
    setFileName(file.name);
    parseFile(file);
  };

  const handlePwdConfirm = () => {
    if (!canImport || rowErrors.length || !rows.length) return;
    const authOk = verifyPassword(pwd);

    if (!authOk) {
      setPwdError('Contraseña incorrecta');
      return;
    }

    const seen = new Set(existingBarcodes);
    const errors = rows.flatMap((row, index) => {
      const result = validateRow(row, index + 2, allowedLotes, seen, allowedAlmacenes);
      if (row.COD_BARRAS) seen.add(row.COD_BARRAS);
      return result;
    });
    if (errors.length) {
      setRowErrors(errors);
      setShowPwdModal(false);
      return;
    }
    const items = rows.map(row =>
      transformRowToItem(row, {
        lotes: allowedLotes,
        almacenes: allowedAlmacenes,
        defaultSucursalId: user?.sucursal_id || user?.sucursalId || '1',
      })
    );

    bulkImport(items);
    setShowPwdModal(false);
    onClose();
  };

  const filtered = rows
    .filter(r => !search || safeStr(r['NOMBRE']).toLowerCase().includes(search.toLowerCase()))
    .slice(0, 20);

  const hasErrors = rowErrors.length > 0;

  return (
    <>
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}`}>
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-4 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
          <div className="flex items-center gap-2">
            <FaFileExcel className="text-green-600" size={18} />
            <h2 className={`font-bold text-base italic ${ds.text}`}>Importar Dataset Masivo (v1.1)</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-red-400">
            <FaTimes />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {step === 'upload' && (
            <>
              {/* Template Download Card */}
              <div className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                theme === 'dark' ? 'bg-gray-800/60 border-gray-700' : 'bg-emerald-50/70 border-emerald-200'
              }`}>
                <div className="flex items-center gap-2.5">
                  <FaFileExcel className="text-emerald-600 shrink-0" size={24} />
                  <div>
                    <h4 className={`font-bold text-xs ${ds.text}`}>Plantilla Oficial ERSOFT v1.1</h4>
                    <p className={`text-[11px] ${ds.muted}`}>
                      14 columnas para productos y servicios, clasificación, unidades de medida e imagen por URL. Los productos se importan como estándar; las variantes se configuran manualmente desde Editar producto.
                    </p>
                  </div>
                </div>
                <Btn
                  size="sm"
                  variant="primary"
                  leftIcon={<FaDownload size={11} />}
                  onClick={handleDownloadTemplate}
                  className="bg-emerald-600! hover:bg-emerald-500! text-white! shrink-0 font-bold"
                >
                  Descargar Excel v1.1
                </Btn>
              </div>

              <p className={`text-xs ${ds.muted}`}>
                Arrastra o selecciona tu archivo <strong>CSV</strong> o <strong>XLSX</strong>. Los productos con stock generarán automáticamente el movimiento de <strong>INVENTARIO_INICIAL</strong> en el Kardex valorizado (RN-01). Los servicios no requieren lote ni almacén (RN-05).
              </p>

              {/* Supported Columns Guide */}
              <div className="space-y-1">
                <span className={`text-[10px] font-bold uppercase tracking-wider ${ds.muted}`}>Columnas Soportadas (v1.1):</span>
                <div className={`text-[10.5px] rounded-xl p-3 font-mono overflow-x-auto whitespace-nowrap ${
                  theme === 'dark' ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-600'
                }`}>
                  {COLUMNS.join(' | ')}
                </div>
              </div>

              {/* Drop Zone */}
              <div
                onDrop={handleDrop}
                onDragOver={e => e.preventDefault()}
                onClick={() => fileRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl flex flex-col items-center justify-center py-12 cursor-pointer transition-colors ${
                  theme === 'dark' ? 'border-gray-600 hover:border-yellow-500 hover:bg-yellow-500/5' : 'border-gray-300 hover:border-yellow-500 hover:bg-yellow-50'
                }`}
              >
                <FaUpload size={32} className="text-yellow-500 mb-2" />
                <p className={`font-bold text-sm ${ds.text}`}>Arrastra tu archivo aquí</p>
                <p className={`text-xs mt-1 ${ds.muted}`}>o haz clic para examinar (CSV / XLSX)</p>
              </div>
              <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" onChange={handleFileChange} className="hidden" />
            </>
          )}

          {step === 'preview' && (
            <>
              {/* File Info */}
              <div className="flex items-center justify-between">
                <span className={`text-xs font-semibold truncate max-w-[70%] ${ds.muted}`}>
                  📄 {fileName} — <strong>{rows.length}</strong> registros encontrados
                </span>
                <button
                  onClick={() => {
                    setStep('upload');
                    setRows([]);
                    setRowErrors([]);
                    setFileName('');
                  }}
                  className="text-xs text-yellow-500 hover:underline font-bold"
                >
                  Cambiar archivo
                </button>
              </div>

              {/* Search */}
              <div className={`flex items-center gap-2 px-3 py-1.5 border rounded-full ${ds.inputCls}`}>
                <FaSearch className="text-gray-400" size={12} />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Filtrar vista previa por nombre..."
                  className="flex-1 bg-transparent outline-none text-xs"
                />
              </div>

              {/* Preview Table */}
              <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700 max-h-60 overflow-y-auto">
                <table className="w-full text-[11px] min-w-[750px]">
                  <thead className={theme === 'dark' ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-700'}>
                    <tr>
                      <th className="px-2 py-1.5 text-left">Nombre</th>
                      <th className="px-2 py-1.5 text-left">Tipo</th>
                      <th className="px-2 py-1.5 text-left">U.M.</th>
                      <th className="px-2 py-1.5 text-left">Familia</th>
                      <th className="px-2 py-1.5 text-left">Categoría</th>
                      <th className="px-2 py-1.5 text-left">Subcategoría</th>
                      <th className="px-2 py-1.5 text-left">Lote / Almacén</th>
                      <th className="px-2 py-1.5 text-right">Precio</th>
                      <th className="px-2 py-1.5 text-right">Costo</th>
                      <th className="px-2 py-1.5 text-right">Stock</th>
                      <th className="px-2 py-1.5 text-center">Imagen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row, i) => (
                      <tr key={i} className={`border-t ${theme === 'dark' ? 'border-gray-700/60' : 'border-gray-100'}`}>
                        <td className="px-2 py-1 font-semibold truncate max-w-[150px]">{row['NOMBRE']}</td>
                        <td className="px-2 py-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row['TIPO']?.toLowerCase() === 'servicio'
                                ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                                : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                            }`}
                          >
                            {row['TIPO']}
                          </span>
                        </td>
                        <td className="px-2 py-1 font-mono font-bold text-amber-500">
                          {row['UNIDAD_MEDIDA'] || (row['TIPO']?.toLowerCase() === 'servicio' ? 'ZZ' : 'NIU')}
                        </td>
                        <td className="px-2 py-1 text-gray-400">{row['FAMILIA'] || '—'}</td>
                        <td className="px-2 py-1 text-gray-400">{row['CATEGORIA'] || '—'}</td>
                        <td className="px-2 py-1 text-gray-400">
                          {row['SUBCATEGORIA'] || '—'}
                        </td>
                        <td className="px-2 py-1">{row['LOTES'] || '—'} / {row['ALMACEN'] || '—'}</td>
                        <td className="px-2 py-1 text-right">S/. {parseFloat(row['PRECIO_VENTA'] || 0).toFixed(2)}</td>
                        <td className="px-2 py-1 text-right text-gray-400">
                          {row['COSTO_UNI'] !== '' ? `S/. ${parseFloat(row['COSTO_UNI'] || 0).toFixed(2)}` : '—'}
                        </td>
                        <td className="px-2 py-1 text-right font-bold text-green-500">
                          {row['TIPO']?.toLowerCase() === 'servicio' ? '— (Servicio)' : (row['STOCK'] || '0')}
                        </td>
                        <td className="px-2 py-1 text-center">
                          {row['IMAGEN_URL'] ? (
                            <img
                              src={row['IMAGEN_URL']}
                              alt="preview"
                              className="w-6 h-6 object-cover rounded-md mx-auto inline-block border border-gray-300 dark:border-gray-600"
                              onError={(e) => {
                                e.target.style.display = 'none';
                              }}
                            />
                          ) : (
                            <span className="text-gray-400 text-[10px]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Errors vs Success */}
              {hasErrors ? (
                <div className={`rounded-xl border p-3 space-y-1.5 ${
                  theme === 'dark' ? 'bg-red-900/20 border-red-700' : 'bg-red-50 border-red-300'
                }`}>
                  <div className="flex items-center gap-2">
                    <FaExclamationTriangle className="text-red-400" />
                    <span className="font-bold text-red-400 text-xs">{rowErrors.length} error(es) detectado(s)</span>
                  </div>
                  <ul className="space-y-0.5 max-h-32 overflow-y-auto pl-4 list-disc text-[11px] text-red-400">
                    {rowErrors.slice(0, 15).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                    {rowErrors.length > 15 && <li>... y {rowErrors.length - 15} errores más</li>}
                  </ul>
                </div>
              ) : (
                <div className={`rounded-xl border p-3 flex items-center gap-2.5 ${
                  theme === 'dark' ? 'bg-green-900/20 border-green-700' : 'bg-green-50 border-green-300'
                }`}>
                  <FaCheckCircle className="text-green-500 shrink-0" size={16} />
                  <p className="font-semibold text-green-500 text-xs">
                    Dataset validado con éxito. Se crearán los productos y servicios en el catálogo, y los asientos iniciales en el Kardex valorizado para productos con stock.
                  </p>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex gap-3 pt-2">
                <Btn variant="secondary" fullWidth onClick={onClose}>
                  Cancelar
                </Btn>
                <Btn
                  variant="primary"
                  fullWidth
                  disabled={hasErrors || !canImport || !rows.length}
                  onClick={() => !hasErrors && setShowPwdModal(true)}
                  className="bg-yellow-500! text-black! hover:bg-yellow-400! font-bold"
                >
                  Importar Dataset
                </Btn>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Password Modal */}
      {showPwdModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-6">
          <div className={`w-full max-w-xs rounded-2xl shadow-2xl p-5 flex flex-col gap-3 ${ds.cardBg} border`}>
            <h3 className="font-bold text-center text-sm">Confirmar Importación</h3>
            <p className={`text-xs text-center ${ds.muted}`}>
              Se importarán <strong>{rows.length}</strong> registros al catálogo. Confirma con tu contraseña.
            </p>
            {pwdError && <p className="text-red-400 text-xs text-center">{pwdError}</p>}
            <input
              type="password"
              value={pwd}
              onChange={e => {
                setPwd(e.target.value);
                setPwdError('');
              }}
              placeholder="Tu contraseña"
              autoFocus
              className={`w-full px-3 py-2 border rounded-xl text-xs outline-none focus:ring-2 focus:ring-yellow-500 ${ds.inputCls}`}
            />
            <div className="flex gap-2">
              <Btn
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => {
                  setShowPwdModal(false);
                  setPwd('');
                  setPwdError('');
                }}
              >
                Cancelar
              </Btn>
              <Btn
                variant="primary"
                size="sm"
                fullWidth
                onClick={handlePwdConfirm}
                disabled={!canImport || hasErrors || !rows.length}
                className="bg-yellow-500! text-black! font-bold"
              >
                Confirmar
              </Btn>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default ImportDatasetPanel;
