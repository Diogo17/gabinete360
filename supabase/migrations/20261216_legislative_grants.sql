-- ============================================================================
-- GABINETE 360 - Grants mínimos para PostgREST (authenticated + RLS)
-- ============================================================================

REVOKE ALL ON TABLE public.legal_norm_articles FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.legal_norm_articles TO authenticated;

REVOKE ALL ON TABLE public.parliamentary_amendments FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.parliamentary_amendments TO authenticated;
