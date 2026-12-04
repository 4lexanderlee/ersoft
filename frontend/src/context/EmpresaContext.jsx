/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState } from 'react';
import {
  DEFAULT_METODOS_PAGO,
  normalizeMetodoPago,
  normalizeMetodosPagoList,
  resolveAccountForPaymentMethod,
} from '../utils/treasuryLedger';

export { resolveAccountForPaymentMethod };

const EmpresaContext = createContext();

export const useEmpresa = () => useContext(EmpresaContext);

const METODOS_PAGO_KEY = 'ersoft_metodos_pago';

const loadMetodosPago = () => {
  try {
    const raw = localStorage.getItem(METODOS_PAGO_KEY);
    if (!raw) {
      const seeded = normalizeMetodosPagoList(DEFAULT_METODOS_PAGO);
      localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    const normalized = normalizeMetodosPagoList(parsed);
    localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(normalized));
    return normalized;
  } catch {
    return normalizeMetodosPagoList(DEFAULT_METODOS_PAGO);
  }
};

const DEFAULT_EMPRESA = {
  // Datos generales
  razonSocial: 'ERSOFT S.A.C.',
  nombreComercial: 'ER-Soft',
  tipoDocumento: 'RUC',          // 'DNI' | 'RUC'
  ruc: '20123456789',            // número de documento (se mantiene como 'ruc' para compatibilidad)
  logoPath: null,                // base64 del logo PNG de la empresa
  // Ubicación
  distrito: 'Miraflores',
  ciudad: 'Lima',
  direccion: 'Av. Pardo y Aliaga 640, Piso 3',
  // Contacto y SUNAT
  telefono: '975262030',         // 9 dígitos numéricos
  email: 'contacto@ersoft.com',
  codigoEstablecimiento: '0000',  // código SUNAT 4 dígitos
  ubigeo: '150122',              // UBIGEO 6 dígitos
  encargado: 'Alexander Lee',
  limiteCajasSimultaneas: 2,
  // Facturación
  modo_facturacion: 'INTERNO_PRE_FORMALIZACION',
  usuario_sol_secundario: '',
  certificado_digital: null,
  serieFactura: 'F001',
  serieBoleta: 'B001',
  igv: '18',
  moneda: 'PEN',
  pieFactura: 'Gracias por su preferencia. Para consultas: contacto@ersoft.com',
  cuentaBancaria: '194-1234567890-1-23 (BCP)',
  qrPath: null,                  // base64 del QR de billetera electrónica
};

export const EmpresaProvider = ({ children }) => {
  const [empresa, setEmpresa] = useState(() => {
    const saved = localStorage.getItem('ersoft_empresa');
    if (!saved) return DEFAULT_EMPRESA;
    const parsed = JSON.parse(saved);
    if (parsed.tipoDocumento === 'RUS') {
      parsed.tipoDocumento = 'RUC';
    }
    return { ...DEFAULT_EMPRESA, ...parsed };
  });

  const [metodosPago, setMetodosPago] = useState(() => loadMetodosPago());

  const updateEmpresa = (newData) => {
    const updated = { ...empresa, ...newData };
    localStorage.setItem('ersoft_empresa', JSON.stringify(updated));
    setEmpresa(updated);
  };

  const saveMetodosPago = (nextList) => {
    const normalized = normalizeMetodosPagoList(nextList);
    localStorage.setItem(METODOS_PAGO_KEY, JSON.stringify(normalized));
    setMetodosPago(normalized);
    return normalized;
  };

  const upsertMetodoPago = (metodoData) => {
    const normalizedItem = normalizeMetodoPago(metodoData);
    const exists = metodosPago.some((m) => String(m.id) === String(normalizedItem.id));
    const next = exists
      ? metodosPago.map((m) => (String(m.id) === String(normalizedItem.id) ? normalizedItem : m))
      : [...metodosPago, normalizedItem];
    saveMetodosPago(next);
    return normalizedItem;
  };

  const toggleMetodoPagoActivo = (id) => {
    const next = metodosPago.map((m) =>
      String(m.id) === String(id) ? { ...m, activo: !m.activo } : m,
    );
    saveMetodosPago(next);
    return next.find((m) => String(m.id) === String(id)) || null;
  };

  const deleteMetodoPago = (id) => {
    if (String(id) === 'cash') {
      throw new Error('El método Efectivo base no puede eliminarse porque sostiene el arqueo de caja.');
    }
    const next = metodosPago.filter((m) => String(m.id) !== String(id));
    saveMetodosPago(next);
  };

  const refreshMetodosPago = () => {
    setMetodosPago(loadMetodosPago());
  };

  return (
    <EmpresaContext.Provider
      value={{
        empresa,
        updateEmpresa,
        metodosPago,
        saveMetodosPago,
        upsertMetodoPago,
        toggleMetodoPagoActivo,
        deleteMetodoPago,
        refreshMetodosPago,
        resolveAccountForPaymentMethod,
      }}
    >
      {children}
    </EmpresaContext.Provider>
  );
};
