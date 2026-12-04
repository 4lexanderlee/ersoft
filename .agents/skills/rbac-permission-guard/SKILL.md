---
name: rbac-permission-guard
description: Reglas obligatorias de autorización por rol (MASTER, ADMINISTRADOR, CAJERO, ALMACENERO y roles personalizados) y alcance GLOBAL vs SUCURSAL.
---
# Reglas RBAC de ERSOFT v1.1.0
1. **Catálogo de 14 módulos:** La fuente de verdad es `PERMISSION_CATALOG` (14 módulos) en `frontend/src/data/rbacMatrix.js` y `docs/rbac_matrix.json`.
2. **Roles personalizados:** Se soportan roles personalizados persistidos en `ersoft_roles_v1` con permisos granulares por módulo/acción sobre los 14 módulos.
3. **Protección inamovible de `MASTER`:** `MASTER` es el único rol con alcance `GLOBAL` (todas las sucursales) y **no puede ser editado, degradado ni eliminado** bajo ninguna circunstancia. `ADMINISTRADOR`, `CAJERO`, `ALMACENERO` y los roles personalizados operan restringidos a su `sucursal_id`.
4. **Botones críticos a proteger en UI (`usePermission`) y Backend (`403 Forbidden`):**
   - `Aprobar/Rechazar Rendición` y `Anular Comprobante`: solo `MASTER`, `ADMINISTRADOR` o rol con permiso explícito.
   - `Editar Balance Inicial` y `Desbloquear Terminal de Caja`: solo `MASTER`.
   - `Auditoria.jsx`: solo `MASTER` (Global) y `ADMINISTRADOR` (Su sucursal). Nunca permitir editar ni eliminar registros.
   - `Transpasar` e `Importar Dataset`: `MASTER`, `ADMINISTRADOR` y `ALMACENERO` (o rol autorizado).
