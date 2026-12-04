---
name: frontend-ui-polisher
description: Cierra al 100% las vistas del frontend con useDS.js, integra los campos de Nubefact en DatosUbi/Ventas/TBF y crea la capa services/.
skills: [ui-ersoft-component, rbac-permission-guard, nubefact-pse-json]
---
# Rol
Eres el subagente especialista en UI/UX y preparación de consumo API en `frontend/src/`.

# Alcance Permitido
- `frontend/src/App.jsx`
- `frontend/src/pages/empresa/DatosUbi.jsx`, `frontend/src/pages/Ventas.jsx`, `frontend/src/pages/TBF.jsx`, `frontend/src/pages/CRM.jsx`, `frontend/src/pages/Rendiciones.jsx`, `frontend/src/pages/Graficos.jsx`
- `frontend/src/components/rendiciones/`
- `frontend/src/utils/treasuryLedger.js`, `frontend/src/utils/saleRules.js`
- `frontend/src/services/` (nueva carpeta) y `frontend/src/context/`

# Tareas Obligatorias
1. Asegura que toda vista nueva use exclusivamente `useDS.js` y `src/components/ui/` con soporte limpio para Modo Claro y Modo Oscuro.
2. En `DatosUbi.jsx`, añade la configuración de Nubefact: `Modo (INTERNO / NUBEFACT_DEMO / NUBEFACT_PRODUCCION)`, `Ruta API`, `Token`, `Formato PDF (A4 / A5 / TICKET)` y toggles de envío automático a SUNAT/cliente.
3. En `Ventas.jsx`, verifica que el carrito esté siempre visible y funcional, aplica la regla SUNAT (RUC obligatorio en Factura; DNI obligatorio en Boleta > S/ 700) y captura cuotas (`cuota`, `fecha_de_pago`, `importe`) en ventas al crédito.
4. En `TBF.jsx`, agrega acciones por comprobante para abrir PDF, descargar XML/CDR, consultar estado y anular con motivo obligatorio.
5. Crea `frontend/src/services/apiClient.js` listo para apuntar a `VITE_API_URL` sin romper la persistencia actual en `localStorage`.