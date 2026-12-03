/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState } from 'react';

const EmpresaContext = createContext();

export const useEmpresa = () => useContext(EmpresaContext);

const DEFAULT_EMPRESA = {
  // Datos generales
  razonSocial: 'ERSOFT S.A.C.',
  nombreComercial: 'ER-Soft',
  tipoDocumento: 'RUC',          // 'DNI' | 'RUS' | 'RUC'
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
    return saved ? { ...DEFAULT_EMPRESA, ...JSON.parse(saved) } : DEFAULT_EMPRESA;
  });

  const updateEmpresa = (newData) => {
    const updated = { ...empresa, ...newData };
    localStorage.setItem('ersoft_empresa', JSON.stringify(updated));
    setEmpresa(updated);
  };

  return (
    <EmpresaContext.Provider value={{ empresa, updateEmpresa }}>
      {children}
    </EmpresaContext.Provider>
  );
};
