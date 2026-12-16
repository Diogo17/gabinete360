-- ============================================================================
-- FASE B: Pipeline de Ingestão Inteligente de PDF
-- Tabela public.document_ingestions + RLS + índices de deduplicação
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.document_ingestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  chamber_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  legislative_item_id uuid REFERENCES public.legislative_items(id) ON DELETE SET NULL,
  file_name text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  mime_type text NOT NULL DEFAULT 'application/pdf',
  storage_bucket text NOT NULL DEFAULT 'chamber-documents',
  storage_path text NOT NULL,
  file_sha256 text NOT NULL,
  ai_model text,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'ready_for_review', 'committed', 'failed')),
  detected_type text,
  detected_family text,
  ai_summary text,
  extracted_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  similarity_matches jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_message text,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  committed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_ingestions_org_created
  ON public.document_ingestions (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_document_ingestions_org_sha256
  ON public.document_ingestions (organization_id, file_sha256);

DROP TRIGGER IF EXISTS trg_document_ingestions_updated_at ON public.document_ingestions;
CREATE TRIGGER trg_document_ingestions_updated_at
  BEFORE UPDATE ON public.document_ingestions
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.document_ingestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_ingestions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_ingestions TO authenticated;
GRANT ALL ON public.document_ingestions TO service_role;

DROP POLICY IF EXISTS document_ingestions_member_all ON public.document_ingestions;
CREATE POLICY document_ingestions_member_all
  ON public.document_ingestions
  FOR ALL TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (
      chamber_organization_id IS NOT NULL
      AND public.is_active_org_member(chamber_organization_id)
    )
  )
  WITH CHECK (
    public.is_active_org_member(organization_id)
    OR (
      chamber_organization_id IS NOT NULL
      AND public.is_active_org_member(chamber_organization_id)
    )
  );
