-- ============================================================================
-- FASE C: Normas Vivas Consolidadas (LOM, Regimento Interno e Leis Locais)
-- Árvore hierárquica + histórico temporal com texto riscado + FTS português
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- 1. Cabeçalho das Normas Consolidadas
CREATE TABLE IF NOT EXISTS public.norm_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  jurisdiction_key text NOT NULL DEFAULT 'januaria-mg',
  norm_code text NOT NULL CHECK (norm_code IN ('LOM', 'RI', 'LEI', 'LC', 'RES', 'DL', 'OTHER')),
  norm_number text NOT NULL,
  norm_year integer NOT NULL CHECK (norm_year >= 1900),
  title text NOT NULL,
  subtitle text,
  publication_date date,
  last_consolidated_label text,
  last_consolidated_at date,
  source_pdf_bucket text,
  source_pdf_path text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT norm_documents_unique_code UNIQUE (jurisdiction_key, norm_code, norm_number, norm_year)
);

CREATE INDEX IF NOT EXISTS idx_norm_documents_jurisdiction
  ON public.norm_documents (jurisdiction_key, norm_code, is_active);

-- 2. Árvore Estrutural (Título -> Capítulo -> Seção -> Subseção -> Artigo)
CREATE TABLE IF NOT EXISTS public.norm_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  norm_document_id uuid NOT NULL REFERENCES public.norm_documents(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES public.norm_nodes(id) ON DELETE CASCADE,
  node_type text NOT NULL CHECK (
    node_type IN ('titulo', 'capitulo', 'subcapitulo', 'secao', 'subsecao', 'artigo', 'paragrafo', 'inciso', 'alinea')
  ),
  code_label text NOT NULL,
  heading text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  path_breadcrumb text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'vigente'
    CHECK (status IN ('vigente', 'alterado', 'incluido', 'revogado', 'suspenso_adi')),
  consolidated_markup text NOT NULL DEFAULT '',
  clean_text text NOT NULL DEFAULT '',
  topic_tags text[] NOT NULL DEFAULT '{}'::text[],
  last_change_date date,
  last_change_norm text,
  last_change_summary text,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese', coalesce(code_label, '') || ' ' || coalesce(heading, '') || ' ' || coalesce(path_breadcrumb, '') || ' ' || coalesce(clean_text, ''))
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_norm_nodes_doc_sort
  ON public.norm_nodes (norm_document_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_norm_nodes_parent
  ON public.norm_nodes (parent_id);

CREATE INDEX IF NOT EXISTS idx_norm_nodes_fts
  ON public.norm_nodes USING gin (search_vector);

CREATE INDEX IF NOT EXISTS idx_norm_nodes_code_trgm
  ON public.norm_nodes USING gin (code_label extensions.gin_trgm_ops);

-- 3. Histórico Imutável de Versões por Dispositivo
CREATE TABLE IF NOT EXISTS public.norm_node_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  norm_node_id uuid NOT NULL REFERENCES public.norm_nodes(id) ON DELETE CASCADE,
  version_order integer NOT NULL CHECK (version_order >= 1),
  text_content text NOT NULL,
  change_kind text NOT NULL DEFAULT 'original'
    CHECK (change_kind IN ('original', 'redacao_dada', 'inclusao', 'revogacao', 'suspensao_adi', 'renumeracao')),
  amending_norm_title text NOT NULL,
  amending_article_ref text,
  effective_date date NOT NULL,
  change_summary text NOT NULL DEFAULT '',
  source_legislative_item_id uuid REFERENCES public.legislative_items(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT norm_node_versions_unique_order UNIQUE (norm_node_id, version_order)
);

CREATE INDEX IF NOT EXISTS idx_norm_node_versions_node_date
  ON public.norm_node_versions (norm_node_id, effective_date DESC, version_order DESC);

DROP TRIGGER IF EXISTS trg_norm_documents_updated_at ON public.norm_documents;
CREATE TRIGGER trg_norm_documents_updated_at
  BEFORE UPDATE ON public.norm_documents
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_norm_nodes_updated_at ON public.norm_nodes;
CREATE TRIGGER trg_norm_nodes_updated_at
  BEFORE UPDATE ON public.norm_nodes
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

-- 4. RLS e Grants
ALTER TABLE public.norm_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.norm_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.norm_node_versions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.norm_documents, public.norm_nodes, public.norm_node_versions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.norm_documents, public.norm_nodes, public.norm_node_versions TO authenticated;
GRANT ALL ON public.norm_documents, public.norm_nodes, public.norm_node_versions TO service_role;

CREATE OR REPLACE FUNCTION public.can_write_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_org_id IS NULL THEN
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.user_id = auth.uid()
          AND m.status = 'active'
          AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'legislative_clerk', 'legal_counsel')
      )
    ELSE
      public.can_manage_chamber_governance(p_org_id, auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.parent_chamber_org_id IS NOT NULL
          AND public.can_manage_chamber_governance(o.parent_chamber_org_id, auth.uid())
      )
  END;
$$;

REVOKE ALL ON FUNCTION public.can_write_norm_document(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_write_norm_document(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS norm_documents_read_auth ON public.norm_documents;
CREATE POLICY norm_documents_read_auth
  ON public.norm_documents FOR SELECT TO authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS norm_documents_write_auth ON public.norm_documents;
CREATE POLICY norm_documents_write_auth
  ON public.norm_documents FOR ALL TO authenticated
  USING (public.can_write_norm_document(organization_id))
  WITH CHECK (public.can_write_norm_document(organization_id));

DROP POLICY IF EXISTS norm_nodes_read_auth ON public.norm_nodes;
CREATE POLICY norm_nodes_read_auth
  ON public.norm_nodes FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id AND d.is_active = true
    )
  );

DROP POLICY IF EXISTS norm_nodes_write_auth ON public.norm_nodes;
CREATE POLICY norm_nodes_write_auth
  ON public.norm_nodes FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );

DROP POLICY IF EXISTS norm_node_versions_read_auth ON public.norm_node_versions;
CREATE POLICY norm_node_versions_read_auth
  ON public.norm_node_versions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id AND d.is_active = true
    )
  );

DROP POLICY IF EXISTS norm_node_versions_write_auth ON public.norm_node_versions;
CREATE POLICY norm_node_versions_write_auth
  ON public.norm_node_versions FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.norm_nodes n
      JOIN public.norm_documents d ON d.id = n.norm_document_id
      WHERE n.id = norm_node_versions.norm_node_id
        AND public.can_write_norm_document(d.organization_id)
    )
  );
