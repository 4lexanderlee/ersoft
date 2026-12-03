---
name: fastapi-atomic-endpoint
description: Patrón obligatorio para endpoints transaccionales en FastAPI respetando reglas contables (IGV 18%, Devengo vs Caja, Kardex y Auditoría).
---
# Reglas para Endpoints en FastAPI
1. **Desglose IGV 18%:** `subtotal_sin_igv = round(total / 1.18, 2)` y `igv = round(total - subtotal_sin_igv, 2)`. El IGV es pasivo tributario, nunca ingreso.
2. **Productos vs Servicios:** Los ítems `SERVICIO` (`ZZ`) nunca descuentan `inventario` ni escriben en `kardex_movimiento`.
3. **Balance Inicial (`RN-01`):** Nunca registrar aperturas de caja ni `INVENTARIO_INICIAL` como ventas.
4. **Atomicidad:** Toda venta, anulación en TBF, traspaso o aprobación de rendición debe ejecutarse en bloque atómico (`BEGIN ... COMMIT` / `ROLLBACK`) y registrar una fila en `auditoria_log` con `datos_previos_json` y `datos_nuevos_json`.
5. **Paginación:** Todos los listados (`ventas`, `tbf`, `inventario`, `kardex`, `crm`, `auditoria`) deben aceptar `limit` (por defecto `25`, máximo `100`) y `offset`.