---
name: supabase-migration
description: Estándar para diseñar tablas, políticas RLS y triggers inmutables en Supabase PostgreSQL para ERSOFT.
---
# Reglas de Base de Datos ERSOFT v1.1
1. Todas las claves primarias usan `UUID DEFAULT gen_random_uuid()` y marcas de tiempo `TIMESTAMPTZ DEFAULT NOW()`.
2. Toda tabla operativa incluye `empresa_id` y `sucursal_id` (nullable solo para registros `GLOBAL` como `calendario_evento` o `auditoria_log` global).
3. **Inmutabilidad obligatoria (`INSERT-only`):** Crear trigger `BEFORE UPDATE OR DELETE` que lance `RAISE EXCEPTION` en `kardex_movimiento` y `auditoria_log`.
4. **Catálogos SUNAT:** Nunca guardar textos libres donde SUNAT exige código (`codigo_sunat` en `tipo_documento`, `unidad_medida`, `serie_comprobante` y `codigo_afectacion_igv`).
5. Activar `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` en todas las tablas operativas antes de finalizar cualquier migración.