# ERSOFT v1.1.0 — Contexto Global del Repositorio

Sistema ERP/POS **Single-Tenant Multisucursal** con control de inventario, tesorería multisucursal, CRM, BI y facturación electrónica híbrida progresiva para Perú (SUNAT / Nubefact).

---

## 1. Arquitectura Oficial v1.1.0
- **Modelo:** Single-Tenant Multisucursal (una empresa titular con múltiples sedes/sucursales y almacenes).
- **Frontend (`frontend/`):** React + Vite **100% JSX** (prohibido `.ts` / `.tsx`). Design System propio (`src/hooks/useDS.js`, `src/components/ui/`) con soporte Modo Claro y Modo Oscuro, y paginación estándar de 25 registros (`PaginationBar`).
- **Backend (`backend/`):** FastAPI (Python) + PostgreSQL en Supabase con transacciones atómicas ACID, RLS y auditoría inmutable.
- **Modelo de Datos:** **30 entidades** distribuidas en los dominios: IAM & Auditoría, Catálogo/Almacenes/Variantes/Lotes/Kardex/Traspasos, POS/Ventas/Caja, Tesorería Multisucursal (`cuentas_financieras`, `movimientos_tesoreria`)/Rendiciones/CxC/CxP/Balance Inicial, y CRM/Calendario.

---

## 2. RBAC Extensible de 14 Módulos
- Catálogo centralizado en `PERMISSION_CATALOG` (**14 módulos**).
- Soporte de **roles personalizados** persistidos en `ersoft_roles_v1` (en frontend mientras se conecta el backend).
- **Protección inamovible de `MASTER`:** El rol `MASTER` es el único con alcance `GLOBAL` (todas las sucursales) y no puede ser editado, degradado ni eliminado. Los roles operativos (`ADMINISTRADOR`, `CAJERO`, `ALMACENERO` y roles personalizados) operan acotados a su `sucursal_id` salvo permisos explícitos.

---

## 3. Reglas de Negocio (RN-01 a RN-10)
- **RN-01 (Balance Inicial):** Las aperturas de caja y el `INVENTARIO_INICIAL` nunca se registran como ventas ni ingresos.
- **RN-02 (IGV 18%):** `subtotal_sin_igv = round(total / 1.18, 2)` e `igv = round(total - subtotal_sin_igv, 2)`. El IGV es pasivo tributario, nunca ingreso.
- **RN-03 (Productos vs Servicios):** Los ítems `SERVICIO` (`ZZ`) no descuentan inventario ni escriben en `kardex_movimiento`.
- **RN-04 (Documentos de Identidad — Sin `RUS`):** Los tipos de documento válidos son **DNI** (8 dígitos), **CE** (9 caracteres), **RUC** (11 dígitos) y **Pasaporte**. Se elimina `RUS` del sistema.
- **RN-05 (Reglas SUNAT en Ventas):** Factura (`F...` / `E001`) exige RUC; Boleta (`B...` / `EB01`) > S/ 700 exige DNI/CE/Pasaporte. Ventas al crédito capturan cuotas (`cuota`, `fecha_de_pago`, `importe`).
- **RN-06 (Facturación Híbrida Progresiva):** Flujo soportado en 4 niveles:
  1. `INTERNO_PRE_FORMALIZACION` (Notas de Venta `NV01`, `estado_sunat = 'NO_APLICA'`).
  2. `HIBRIDO_MANUAL_SOL` (Notas de Venta `NV01` + registro manual de Boletas/Facturas gratuitas emitidas en SUNAT Portal SOL `E001`/`EB01` con costo PSE cero).
  3. `NUBEFACT_DEMO` (Pruebas contra Nubefact API JSON V1).
  4. `NUBEFACT_PRODUCCION` (Emisión electrónica real vía Nubefact API JSON V1).
- **RN-07 (Enrutamiento de Métodos de Pago y No Duplicación de Efectivo):** Los pagos en efectivo se registran en `caja_sesion` y **no** se duplican en `movimientos_tesoreria`. Los métodos digitales/bancarios (transferencia, Yape/Plin, tarjeta, depósito) se enrutan a `cuentas_financieras` (Corporativas o por Sede) y generan registro en `movimientos_tesoreria`.
- **RN-08 (Inmutabilidad `INSERT-only`):** `kardex_movimiento`, `auditoria_log` y `movimientos_tesoreria` (salvo conciliación controlada) son estrictamente `INSERT-only` (sin `UPDATE` ni `DELETE`).
- **RN-09 (Atomicidad y Auditoría):** Toda venta, anulación en TBF, traspaso o aprobación de rendición se ejecuta en bloque atómico (`BEGIN ... COMMIT` / `ROLLBACK`) y registra fila en `auditoria_log` con `datos_previos_json` y `datos_nuevos_json`.
- **RN-10 (Paginación Estándar):** Todo listado operativo (`ventas`, `tbf`, `inventario`, `kardex`, `crm`, `auditoria`, `tesoreria`) pagina de a **25 registros** por defecto (máximo 100 en API).
