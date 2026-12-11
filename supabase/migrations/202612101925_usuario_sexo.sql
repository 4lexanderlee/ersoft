-- =============================================================================
-- ERSOFT v1.1.0 — Migración: Propiedad género (`sexo`) en `public.usuario`
-- Archivo: supabase/migrations/202612101925_usuario_sexo.sql
-- Propósito:
--   Persistir el género del usuario ('Masculino' | 'Femenino') en PostgreSQL
--   para que el módulo de Usuarios, Perfil y el saludo Bienvenido/Bienvenida
--   en el Header reflejen el valor real del usuario.
-- =============================================================================

ALTER TABLE public.usuario
    ADD COLUMN IF NOT EXISTS sexo VARCHAR(20) NOT NULL DEFAULT 'Masculino';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_usuario_sexo'
          AND conrelid = 'public.usuario'::regclass
    ) THEN
        ALTER TABLE public.usuario
            ADD CONSTRAINT ck_usuario_sexo
            CHECK (sexo IN ('Masculino', 'Femenino'));
    END IF;
END
$$;
