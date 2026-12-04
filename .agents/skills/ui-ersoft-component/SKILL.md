---
name: ui-ersoft-component
description: Usa esta skill siempre que debas crear o modificar una página, modal o panel en React dentro de frontend/src/.
---
# Instrucciones para Crear Vistas en ERSOFT Frontend
1. **100% JSX:** Prohibido crear o mantener archivos `.ts` o `.tsx` en `frontend/src/`. Usa exclusivamente `.js` / `.jsx`.
2. **Design System propio:** Importa `useDS` desde `../hooks/useDS` (o `../../hooks/useDS` según profundidad) y los átomos desde `src/components/ui/` (`PageHeader`, `Card`, `Btn`, `Input`, `Badge`, `EmptyState`, `PaginationBar`). Toda vista nueva debe soportar Modo Claro y Modo Oscuro.
3. **Paginación estándar:** Todo listado operativo debe usar `PaginationBar` con **25 registros** por página por defecto.
4. **Rutas anidadas consistentes:** Respeta la estructura de rutas `/ventas/*`, `/tesoreria/*`, `/inventario/*`, `/empresa/*` y el enrutamiento declarado en `App.jsx`.
5. **Permisos y Sede:** Importa `usePermission` desde `../hooks/usePermission` para verificar permisos sobre la acción y alcance (`GLOBAL` para `MASTER` vs `SUCURSAL` para el resto). Filtra por defecto los selectores de sede al `sucursal_id` del usuario logueado cuando no es `MASTER`.
6. **Validaciones:** Mantén las validaciones de formularios sincronizadas con `src/utils/clientValidations.js` (DNI, CE, RUC, Pasaporte; sin `RUS`).
