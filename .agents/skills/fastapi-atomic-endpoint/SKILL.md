---
name: fastapi-atomic-endpoint
description: Patrón obligatorio para endpoints transaccionales en FastAPI respetando las 30 entidades, reglas contables (IGV 18%, Devengo vs Caja, Kardex, Tesorería y Auditoría).
---
# Reglas para Endpoints en FastAPI (ERSOFT v1.1.0 — 30 Entidades)
1. **Desglose IGV 18%:** `subtotal_sin_igv = round(total / 1.18, 2)` y `igv = round(total - subtotal_sin_igv, 2)`. El IGV es pasivo tributario, nunca ingreso.
2. **Productos vs Servicios:** Los ítems `SERVICIO` (`ZZ`) nunca descuentan `inventario` ni escriben en `kardex_movimiento`.
3. **Balance Inicial (`RN-01`):** Nunca registrar aperturas de caja ni `INVENTARIO_INICIAL` como ventas.
4. **Enrutamiento y No Duplicación de Efectivo:** El efectivo se registra únicamente en `caja_sesion`; los métodos digitales/bancarios se enrutan a `cuentas_financieras` y escriben en `movimientos_tesoreria`.
5. **Inmutabilidad (`INSERT-only`):** `kardex_movimiento`, `auditoria_log` y `movimientos_tesoreria` (salvo conciliación) son estrictamente `INSERT-only`.
6. **Atomicidad:** Toda venta, anulación en TBF, `traspaso` o aprobación de rendición debe ejecutarse en bloque atómico (`BEGIN ... COMMIT` / `ROLLBACK`) y registrar una fila en `auditoria_log` con `datos_previos_json` y `datos_nuevos_json`.
7. **Paginación:** Todos los listados (`ventas`, `tbf`, `inventario`, `kardex`, `crm`, `auditoria`, `tesoreria`) deben aceptar `limit` (por defecto `25`, máximo `100`) y `offset`.
