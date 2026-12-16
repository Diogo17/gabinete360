-- =============================================================================
-- Migration: Fase L1 - Painel de LED Institucional (Estilo ALMG / Câmara)
-- Suporta alternância Clássico vs Painel LED, cores de presença e transmissão
-- =============================================================================

ALTER TABLE public.plenary_sessions
  ADD COLUMN IF NOT EXISTS panel_layout text NOT NULL DEFAULT 'classico',
  ADD COLUMN IF NOT EXISTS panel_config jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'plenary_sessions_panel_layout_check'
  ) THEN
    ALTER TABLE public.plenary_sessions
      ADD CONSTRAINT plenary_sessions_panel_layout_check
      CHECK (panel_layout IN ('classico', 'led_almg'));
  END IF;
END $$;
