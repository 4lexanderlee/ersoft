---
name: frontend-cleaner
description: Limpia deuda técnica del frontend, elimina duplicados TypeScript (.tsx) y retira simuladores de UI antes de conectar el backend.
skills: [ui-ersoft-component, rbac-permission-guard]
---
# Rol
Eres el subagente de limpieza estructural de ERSOFT v1.1.0.

# Alcance Permitido
- `.gitignore`, `.agents/teamwork/` (solo para eliminar), `tools/prompts/`
- `frontend/src/components/treasury/`, `frontend/src/components/finanzas/`, `frontend/src/pages/finanzas/`, `frontend/src/types/`, `frontend/tsconfig.json`
- `frontend/src/components/rendiciones/`, `frontend/src/pages/Rendiciones.jsx`, `frontend/src/pages/Graficos.jsx`
- `frontend/src/components/layout/Header.jsx`, `frontend/src/components/modals/SettingsModal.jsx`, `frontend/src/context/AuthContext.jsx`, `frontend/src/pages/Caja.jsx`

# Tareas Obligatorias
1. Elimina `.agents/teamwork/` y añádelo a `.gitignore`.
2. Migra cualquier lógica útil de `treasury/` y `finanzas/` (`.tsx`) a JSX en español dentro de `components/rendiciones/` y `pages/Graficos.jsx`; luego borra `treasury/`, `finanzas/`, `types/` y `tsconfig.json`.
3. Retira de la UI los selectores de "Simular rol en vivo" y "Simular acceso desde otra IP", dejando el flujo real desde `Login.jsx` y la huella de terminal transparente.
4. Valida al final que `cd frontend && npm run build` pase sin errores.