# Contexto Acotado: Frontend (`frontend/`)

## 1. Reglas de UI y Design System (Obligatorio)
- **PROHIBIDO** instalar librerías de componentes externas (MUI, AntD, Chakra, Bootstrap) que rompan la estética actual.
- **USO OBLIGATORIO del Design System propio:** Consumir siempre el hook `src/hooks/useDS.js` y los componentes de `src/components/ui/` (`Btn.jsx`, `Card.jsx`, `Badge.jsx`, `Input.jsx`, `PageHeader.jsx`, `EmptyState.jsx`, `ThemeToggle.jsx`)[cite: 1, 2, 3].
- Todo componente nuevo (`CRM.jsx`, `Rendiciones.jsx`, `src/pages/empresa/Auditoria.jsx`) debe soportar **Modo Claro y Modo Oscuro** a través de `ThemeContext.jsx` y `useDS.js`[cite: 1, 2, 3].

## 2. Gestión de Estado y Permisos
- Respetar la separación de contextos en `src/context/`: `AuthContext.jsx`, `EmpresaContext.jsx`, `InventarioContext.jsx`, `FinanzasContext.jsx` (Caja/Rendiciones/CxC/CxP) y `CRMContext.jsx`[cite: 3].
- Proteger cada vista y botón de acción (`Transpasar`, `Anular Comprobante`, `Aprobar Rendición`, `Importar Dataset`) utilizando el hook `src/hooks/usePermission.js`[cite: 3].
- Usar `src/utils/clientValidations.js` para validar DNI (8 dígitos), CE (9 caracteres), RUC y RUS (11 dígitos)[cite: 1, 2, 3].

## 3. REGLA OBLIGATORIA
- Todo consumo de la API FastAPI (isApiEnabled()) debe implementarse con @tanstack/react-query mediante hooks dedicados por dominio (useIamQueries, useCatalogoQueries, usePosQueries, useTesoreriaQueries, useCrmQueries) y una fábrica de keys en src/lib/queryClient.js (catálogos base 30 min, maestros 5 min, listados paginados de 25 1 min + keepPreviousData). 
- Prohibido hacer fetch directo en useEffect al montar vistas. Toda mutación debe invalidar únicamente las keys afectadas (y ['auditoria']), y RefreshButton siempre dispara refetch().