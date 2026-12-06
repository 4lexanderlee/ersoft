---
name: supabase-migration
description: Estándar para diseñar las 30 entidades, políticas RLS y triggers inmutables en Supabase PostgreSQL para ERSOFT v1.1.0.
---
# Reglas de Base de Datos ERSOFT v1.1.0 (30 Entidades)
1. Todas las claves primarias usan `UUID DEFAULT gen_random_uuid()` y marcas de tiempo `TIMESTAMPTZ DEFAULT NOW()`.
2. Toda tabla operativa incluye `empresa_id` y `sucursal_id` (nullable solo para registros `GLOBAL` como `calendario_evento`, `auditoria_log` global o `cuentas_financieras` corporativas).
3. **Alcance de 30 entidades:** El esquema completo cubre las 30 entidades del ERP, incluyendo explícitamente `cuentas_financieras`, `movimientos_tesoreria`, `categoria_nodo`, `producto_variante` y `traspaso`.
4. **Inmutabilidad obligatoria (`INSERT-only`):** Crear trigger `BEFORE UPDATE OR DELETE` que lance `RAISE EXCEPTION` en `kardex_movimiento`, `auditoria_log` y `movimientos_tesoreria` (salvo actualización controlada de estado de conciliación).
5. **No duplicación de efectivo:** Los movimientos en efectivo viven en `caja_sesion` y no se duplican en `movimientos_tesoreria`.
6. **Catálogos SUNAT:** Nunca guardar textos libres donde SUNAT exige código (`codigo_sunat` en `tipo_documento`, `unidad_medida`, `serie_comprobante` y `codigo_afectacion_igv`).
7. Activar `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` en todas las tablas operativas antes de finalizar cualquier migración.
8. **Persistencia Obligatoria de Todas las Queries (Cero SQL efímero):**
   - **Prohibido ejecutar SQL por MCP sin archivo previo:** Antes de invocar cualquier herramienta del MCP de Supabase (`apply_migration`, `execute_sql`, etc.), guarda el script completo en disco.
   - **Cambios de esquema, RLS, triggers o seeds:** Crear un archivo numerado en `supabase/migrations/YYYYMMDDHHMM_<descripcion>.sql` y mantener sincronizado `docs/database_schema.sql`.
   - **Consultas de verificación, parches o DML puntual:** Registrar la query con fecha, propósito y autor al final de `supabase/queries/query_history.sql` bajo un bloque comentado (`-- [YYYY-MM-DD HH:MM] Propósito: ...`).
   - Todas las migraciones deben ser idempotentes (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP POLICY IF EXISTS`) para poder reconstruir la base de datos desde cero en cualquier entorno.