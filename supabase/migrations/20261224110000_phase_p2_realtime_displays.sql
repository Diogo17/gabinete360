-- ============================================================================
-- GABINETE DIGITAL 360° — FASE P2: Realtime Completo para Telões, Presets e Discussões
-- ============================================================================

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'plenary_discussion_notes',
    'plenary_display_presets',
    'chamber_councilors',
    'chamber_mesa_terms'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', v_tbl);
    END IF;
  END LOOP;
END $$;
