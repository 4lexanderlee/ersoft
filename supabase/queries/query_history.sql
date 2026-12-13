-- =============================================================================
-- ERSOFT v1.1.0 — Historial Inmutable de Consultas de Inspección y Verificación
-- Regla: Ninguna sentencia SQL se ejecuta por MCP sin registrarse antes aquí.
-- =============================================================================

-- [2026-12-06 12:55] Propósito: Inspección inicial del estado del esquema public, RLS y migraciones aplicadas antes de Etapa 1 | Autor: db-supabase-architect
SELECT
    c.relname AS tabla,
    n.nspname AS esquema,
    c.relrowsecurity AS rls_activo,
    c.relforcerowsecurity AS rls_forzado
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;
-- Resultado verificado vía MCP (list_tables + list_migrations + execute_sql): 0 tablas existentes en public, 0 migraciones previas.


-- [2026-12-06 13:18] Propósito: Verificación V1 — Conteo exacto de tablas creadas en public y confirmación de relrowsecurity = true en el 100% | Autor: db-supabase-architect
SELECT
    COUNT(*)::int AS total_tablas_public,
    COUNT(*) FILTER (WHERE c.relrowsecurity = true)::int AS tablas_con_rls,
    COUNT(*) FILTER (WHERE c.relrowsecurity = false)::int AS tablas_sin_rls,
    jsonb_agg(
        jsonb_build_object(
            'tabla', c.relname,
            'rls_activo', c.relrowsecurity,
            'politicas', (
                SELECT COUNT(*)::int
                FROM pg_policy p
                WHERE p.polrelid = c.oid
            )
        )
        ORDER BY c.relname
    ) AS detalle_tablas
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r';

-- [2026-12-06 13:18] Propósito: Verificación V2 — Confirmar 0 Foreign Keys sin índice de cobertura en public (supabase-postgres-best-practices) | Autor: db-supabase-architect
SELECT
    c.conrelid::regclass::text AS tabla,
    c.conname AS fk_constraint,
    a.attname AS fk_columna
FROM pg_constraint c
JOIN pg_namespace n ON n.oid = c.connamespace
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE n.nspname = 'public'
  AND c.contype = 'f'
  AND NOT EXISTS (
      SELECT 1
      FROM pg_index i
      WHERE i.indrelid = c.conrelid
        AND i.indisvalid = true
        AND i.indkey[0] = a.attnum
  )
ORDER BY 1, 2;

-- [2026-12-06 13:18] Propósito: Verificación V3 — Comprobar seeds idempotentes insertados y matriz RBAC de los 4 roles de sistema | Autor: db-supabase-architect
SELECT jsonb_build_object(
    'tipo_documento', (SELECT COUNT(*)::int FROM public.tipo_documento),
    'tiene_rus', (SELECT EXISTS (SELECT 1 FROM public.tipo_documento WHERE UPPER(codigo) = 'RUS')),
    'unidad_medida', (SELECT COUNT(*)::int FROM public.unidad_medida),
    'empresa', (SELECT COUNT(*)::int FROM public.empresa),
    'modo_facturacion_empresa', (SELECT modo_facturacion FROM public.empresa LIMIT 1),
    'sucursal', (SELECT COUNT(*)::int FROM public.sucursal),
    'almacen', (SELECT COUNT(*)::int FROM public.almacen),
    'serie_comprobante', (SELECT jsonb_agg(serie ORDER BY serie) FROM public.serie_comprobante),
    'cuentas_financieras', (SELECT COUNT(*)::int FROM public.cuentas_financieras),
    'metodo_pago', (SELECT jsonb_agg(nombre ORDER BY codigo) FROM public.metodo_pago),
    'roles', (
        SELECT jsonb_agg(
            jsonb_build_object(
                'codigo', codigo,
                'alcance', alcance,
                'es_sistema', es_sistema,
                'modulos_rbac', (SELECT COUNT(*)::int FROM jsonb_object_keys(permisos_json))
            )
            ORDER BY codigo
        )
        FROM public.rol
    )
) AS resumen_seeds;

-- [2026-12-06 13:18] Propósito: Verificación V4 — Prueba transaccional con ROLLBACK de triggers INSERT-only (auditoria_log, kardex_movimiento, movimientos_tesoreria) y protección de MASTER | Autor: db-supabase-architect
CREATE OR REPLACE FUNCTION pg_temp.verify_immutability_triggers()
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_empresa_id UUID;
    v_sucursal_id UUID;
    v_almacen_id UUID;
    v_um_id UUID;
    v_cuenta_id UUID;
    v_prod_id UUID;
    v_audit_id UUID;
    v_kardex_id UUID;
    v_tes_id UUID;
    v_audit_upd_blocked BOOLEAN := false;
    v_audit_del_blocked BOOLEAN := false;
    v_kardex_upd_blocked BOOLEAN := false;
    v_kardex_del_blocked BOOLEAN := false;
    v_tes_del_blocked BOOLEAN := false;
    v_tes_monto_upd_blocked BOOLEAN := false;
    v_tes_conciliacion_allowed BOOLEAN := false;
    v_master_del_blocked BOOLEAN := false;
    v_summary jsonb;
BEGIN
    SELECT id INTO v_empresa_id FROM public.empresa LIMIT 1;
    SELECT id INTO v_sucursal_id FROM public.sucursal LIMIT 1;
    SELECT id INTO v_almacen_id FROM public.almacen LIMIT 1;
    SELECT id INTO v_um_id FROM public.unidad_medida WHERE codigo = 'NIU' LIMIT 1;
    SELECT id INTO v_cuenta_id FROM public.cuentas_financieras WHERE codigo = 'CF-BOVEDA-01' LIMIT 1;

    -- 1. Insertar filas temporales de prueba (se revertirán al final del bloque)
    INSERT INTO public.auditoria_log (empresa_id, sucursal_id, usuario_nombre, modulo, tipo_accion, descripcion_legible)
    VALUES (v_empresa_id, v_sucursal_id, 'QA Trigger Test', 'AUDITORIA', 'TEST', 'Prueba de inmutabilidad')
    RETURNING id INTO v_audit_id;

    INSERT INTO public.producto (empresa_id, sucursal_id, unidad_medida_id, sku, nombre, precio_venta, costo_compra)
    VALUES (v_empresa_id, v_sucursal_id, v_um_id, 'SKU-TEST-ROLLBACK', 'Producto Temporal Trigger', 10.00, 5.00)
    RETURNING id INTO v_prod_id;

    INSERT INTO public.kardex_movimiento (
        empresa_id, sucursal_id, almacen_id, producto_id, tipo_movimiento,
        cantidad, saldo_fisico, costo_unitario, costo_total, costo_promedio_ponderado, saldo_valorizado, motivo
    )
    VALUES (
        v_empresa_id, v_sucursal_id, v_almacen_id, v_prod_id, 'INVENTARIO_INICIAL',
        10, 10, 5.00, 50.00, 5.00, 50.00, 'Prueba trigger INSERT-only'
    )
    RETURNING id INTO v_kardex_id;

    INSERT INTO public.movimientos_tesoreria (
        empresa_id, sucursal_id, cuenta_id, tipo, origen_modulo, moneda,
        monto, saldo_anterior, saldo_posterior, concepto
    )
    VALUES (
        v_empresa_id, v_sucursal_id, v_cuenta_id, 'APERTURA', 'APERTURA', 'PEN',
        100.00, 0.00, 100.00, 'Prueba trigger tesorería'
    )
    RETURNING id INTO v_tes_id;

    -- 2. Probar bloqueo UPDATE y DELETE en auditoria_log
    BEGIN
        UPDATE public.auditoria_log SET descripcion_legible = 'Alterado' WHERE id = v_audit_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_audit_upd_blocked := true;
    END;

    BEGIN
        DELETE FROM public.auditoria_log WHERE id = v_audit_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_audit_del_blocked := true;
    END;

    -- 3. Probar bloqueo UPDATE y DELETE en kardex_movimiento
    BEGIN
        UPDATE public.kardex_movimiento SET cantidad = 99 WHERE id = v_kardex_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_kardex_upd_blocked := true;
    END;

    BEGIN
        DELETE FROM public.kardex_movimiento WHERE id = v_kardex_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_kardex_del_blocked := true;
    END;

    -- 4. Probar bloqueo DELETE y UPDATE de monto en movimientos_tesoreria, y permiso exclusivo de conciliación
    BEGIN
        DELETE FROM public.movimientos_tesoreria WHERE id = v_tes_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_tes_del_blocked := true;
    END;

    BEGIN
        UPDATE public.movimientos_tesoreria SET monto = 999.00 WHERE id = v_tes_id;
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_tes_monto_upd_blocked := true;
    END;

    UPDATE public.movimientos_tesoreria
       SET estado_conciliacion = 'CONCILIADO',
           fecha_conciliacion = NOW()
     WHERE id = v_tes_id;
    v_tes_conciliacion_allowed := true;

    -- 5. Probar protección inamovible del rol MASTER
    BEGIN
        DELETE FROM public.rol WHERE codigo = 'MASTER';
    EXCEPTION WHEN integrity_constraint_violation THEN
        v_master_del_blocked := true;
    END;

    v_summary := jsonb_build_object(
        'auditoria_update_bloqueado', v_audit_upd_blocked,
        'auditoria_delete_bloqueado', v_audit_del_blocked,
        'kardex_update_bloqueado', v_kardex_upd_blocked,
        'kardex_delete_bloqueado', v_kardex_del_blocked,
        'tesoreria_delete_bloqueado', v_tes_del_blocked,
        'tesoreria_update_monto_bloqueado', v_tes_monto_upd_blocked,
        'tesoreria_conciliacion_permitida', v_tes_conciliacion_allowed,
        'rol_master_delete_bloqueado', v_master_del_blocked
    );

    -- Forzar ROLLBACK de todas las inserciones temporales devolviendo el resumen JSON
    RAISE EXCEPTION '%', v_summary::text USING ERRCODE = 'P0099';
EXCEPTION WHEN SQLSTATE 'P0099' THEN
    RETURN SQLERRM::jsonb;
END;
$$;

SELECT pg_temp.verify_immutability_triggers() AS resultado_triggers_con_rollback;
-- Resultados verificados vía MCP (2026-12-06 13:18):
--   V1: total_tablas_public = 33, tablas_con_rls = 33, tablas_sin_rls = 0.
--   V2: 0 Foreign Keys sin índice en public ([]).
--   V3: Seeds verificados (tipo_documento=5 sin RUS, unidad_medida=5, empresa=1 en INTERNO_PRE_FORMALIZACION,
--       sucursal=1, almacen=1, serie_comprobante=[B001,F001,NV01], cuentas_financieras=3,
--       metodo_pago=[Efectivo,Plin,Tarjeta POS,Transferencia Bancaria,Yape], rol=4 con 14 módulos RBAC).
--   V4: Triggers INSERT-only y gobernanza MASTER verificados al 100% con ROLLBACK limpio:
--       auditoria_update_bloqueado=true, auditoria_delete_bloqueado=true,
--       kardex_update_bloqueado=true, kardex_delete_bloqueado=true,
--       tesoreria_delete_bloqueado=true, tesoreria_update_monto_bloqueado=true,
--       tesoreria_conciliacion_permitida=true, rol_master_delete_bloqueado=true.
--   Advisors MCP: security = 0 lints ([]), performance = 0 errores/warnings (solo INFO unused_index en tablas recién creadas).


-- [2026-12-10 19:26] Propósito: Verificación de columna public.usuario.sexo y constraint ck_usuario_sexo (migración 202612101925_usuario_sexo.sql) | Autor: antigravity
SELECT
    c.column_name,
    c.data_type,
    c.is_nullable,
    c.column_default,
    pg_get_constraintdef(con.oid) AS check_constraint_def
FROM information_schema.columns c
LEFT JOIN pg_constraint con
    ON con.conrelid = 'public.usuario'::regclass
   AND con.conname = 'ck_usuario_sexo'
WHERE c.table_schema = 'public'
  AND c.table_name = 'usuario'
  AND c.column_name = 'sexo';
-- Resultado verificado: column_name='sexo', data_type='character varying', is_nullable='NO',
-- column_default='Masculino'::character varying, check_constraint_def="CHECK ((sexo)::text = ANY (ARRAY['Masculino'::character varying, 'Femenino'::character varying]::text[]))".
