---
name: rbac-permission-guard
description: Reglas obligatorias de autorización por rol (MASTER, ADMINISTRADOR, CAJERO, ALMACENERO) y alcance GLOBAL vs SUCURSAL.
---
# Reglas RBAC de ERSOFT v1.1
1. Fuente de verdad: `docs/rbac_matrix.json` y `frontend/src/data/rbacMatrix.js`.
2. **Alcance (Scope):** Solo `MASTER` opera en modo `GLOBAL` (todas las sucursales). `ADMINISTRADOR`, `CAJERO` y `ALMACENERO` están restringidos a su `sucursal_id`.
3. **Botones críticos a proteger en UI (`usePermission`) y Backend (`403 Forbidden`):**
   - `Aprobar/Rechazar Rendición` y `Anular Comprobante`: solo `MASTER` y `ADMINISTRADOR`.
   - `Editar Balance Inicial` y `Desbloquear Terminal de Caja`: solo `MASTER`.
   - `Auditoria.jsx`: solo `MASTER` (Global) y `ADMINISTRADOR` (Su sucursal). Nunca permitir editar ni eliminar registros.
   - `Transpasar` e `Importar Dataset`: `MASTER`, `ADMINISTRADOR` y `ALMACENERO`.