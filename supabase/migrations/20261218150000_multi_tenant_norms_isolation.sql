-- =============================================================================
-- Migration: Bloco M2 - Isolamento Multi-Tenant Estrito em Normas Vivas & Artigos
-- Date: 2026-12-18
-- =============================================================================

-- 1. Garante organization_id obrigatório e unicidade por organização em norm_documents
UPDATE public.norm_documents d
SET organization_id = COALESCE(
  (SELECT o.id FROM public.organizations o WHERE o.kind = 'chamber' AND o.slug::text = d.jurisdiction_key LIMIT 1),
  (SELECT o.id FROM public.organizations o WHERE o.kind = 'chamber' ORDER BY o.created_at ASC LIMIT 1)
)
WHERE d.organization_id IS NULL;

ALTER TABLE public.norm_documents
  ALTER COLUMN organization_id SET NOT NULL,
  ALTER COLUMN jurisdiction_key SET DEFAULT 'geral';

ALTER TABLE public.norm_documents
  DROP CONSTRAINT IF EXISTS norm_documents_unique_code;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'norm_documents_org_code_unique'
  ) THEN
    ALTER TABLE public.norm_documents
      ADD CONSTRAINT norm_documents_org_code_unique
      UNIQUE (organization_id, norm_code, norm_number, norm_year);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_norm_documents_org_active
  ON public.norm_documents (organization_id, norm_code, is_active);

-- 2. Helpers rigorosos de leitura e escrita por organização/Câmara-mãe
CREATE OR REPLACE FUNCTION public.can_read_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_org_id IS NOT NULL
    AND public.is_org_active(p_org_id)
    AND (
      public.is_active_org_member(p_org_id)
      OR public.is_active_chamber_president(p_org_id, (SELECT auth.uid()), current_date)
      OR EXISTS (
        SELECT 1
        FROM public.organizations child
        WHERE child.parent_chamber_org_id = p_org_id
          AND public.is_active_org_member(child.id)
      )
      OR EXISTS (
        SELECT 1
        FROM public.chamber_councilors cc
        WHERE cc.chamber_organization_id = p_org_id
          AND cc.user_id = (SELECT auth.uid())
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_read_norm_document(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_read_norm_document(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_write_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_org_id IS NOT NULL
    AND public.is_org_active(p_org_id)
    AND (
      public.can_manage_chamber_governance(p_org_id, (SELECT auth.uid()))
      OR EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.kind = 'individual'
          AND EXISTS (
            SELECT 1
            FROM public.memberships m
            WHERE m.organization_id = o.id
              AND m.user_id = (SELECT auth.uid())
              AND m.status = 'active'
              AND m.role IN ('owner', 'admin', 'parliamentarian', 'chief_of_staff')
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.parent_chamber_org_id IS NOT NULL
          AND public.can_manage_chamber_governance(o.parent_chamber_org_id, (SELECT auth.uid()))
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_write_norm_document(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_write_norm_document(uuid) TO authenticated, service_role;

-- 3. Atualiza RLS de norm_documents, norm_nodes e norm_node_versions com isolamento por tenant
DROP POLICY IF EXISTS norm_documents_read_auth ON public.norm_documents;
CREATE POLICY norm_documents_read_auth
  ON public.norm_documents FOR SELECT TO authenticated
  USING (is_active = true AND public.can_read_norm_document(organization_id));

DROP POLICY IF EXISTS norm_nodes_read_auth ON public.norm_nodes;
CREATE POLICY norm_nodes_read_auth
  ON public.norm_nodes FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND d.is_active = true
        AND public.can_read_norm_document(d.organization_id)
    )
  );

DROP POLICY IF EXISTS norm_node_versions_read_auth ON public.norm_node_versions;
CREATE POLICY norm_node_versions_read_auth
  ON public.norm_node_versions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND d.is_active = true
        AND public.can_read_norm_document(d.organization_id)
    )
  );

-- 4. Isola public.legal_norm_articles por organization_id (mantendo backfill de Januária)
ALTER TABLE public.legal_norm_articles
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ALTER COLUMN jurisdiction_key SET DEFAULT 'geral';

UPDATE public.legal_norm_articles a
SET organization_id = COALESCE(
  (SELECT o.id FROM public.organizations o WHERE o.kind = 'chamber' AND o.slug::text = a.jurisdiction_key LIMIT 1),
  '11111111-1111-4111-8111-111111110002'::uuid
)
WHERE a.organization_id IS NULL
  AND EXISTS (SELECT 1 FROM public.organizations WHERE id = '11111111-1111-4111-8111-111111110002'::uuid);

ALTER TABLE public.legal_norm_articles
  DROP CONSTRAINT IF EXISTS legal_norm_articles_unique_ref;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'legal_norm_articles_org_unique_ref'
  ) THEN
    ALTER TABLE public.legal_norm_articles
      ADD CONSTRAINT legal_norm_articles_org_unique_ref
      UNIQUE (organization_id, norm_code, article_ref);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_legal_norm_articles_org_code
  ON public.legal_norm_articles (organization_id, norm_code);

REVOKE ALL ON public.legal_norm_articles FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.legal_norm_articles TO authenticated;
GRANT ALL ON public.legal_norm_articles TO service_role;

DROP POLICY IF EXISTS legal_norm_articles_authenticated_read ON public.legal_norm_articles;
CREATE POLICY legal_norm_articles_authenticated_read
  ON public.legal_norm_articles FOR SELECT TO authenticated
  USING (
    is_active = true
    AND (organization_id IS NULL OR public.can_read_norm_document(organization_id))
  );

DROP POLICY IF EXISTS legal_norm_articles_write_auth ON public.legal_norm_articles;
CREATE POLICY legal_norm_articles_write_auth
  ON public.legal_norm_articles FOR ALL TO authenticated
  USING (public.can_write_norm_document(organization_id))
  WITH CHECK (public.can_write_norm_document(organization_id));
