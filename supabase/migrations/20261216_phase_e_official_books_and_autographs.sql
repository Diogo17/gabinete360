-- ============================================================================
-- FASE E: Livros Oficiais Digitais da Secretaria (RI Art. 260 § 1º),
-- Autógrafos (RI Art. 237), Atas (RI Art. 41) & Consolidação Pós-Plenário
-- ============================================================================

-- 1. Cadastro dos 9 Livros Obrigatórios por Câmara
CREATE TABLE IF NOT EXISTS public.chamber_official_books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  book_code text NOT NULL CHECK (
    book_code IN (
      'book_1_atas_plenario',
      'book_2_atas_comissoes',
      'book_3_leis_decretos_resolucoes',
      'book_4_autografos_sancao',
      'book_5_leis_promulgadas',
      'book_6_atos_mesa_presidencia',
      'book_7_termos_posse',
      'book_8_contratos',
      'book_9_precedentes_regimentais'
    )
  ),
  book_number integer NOT NULL DEFAULT 1,
  title text NOT NULL,
  legal_basis text NOT NULL,
  description text NOT NULL DEFAULT '',
  opened_on date NOT NULL DEFAULT current_date,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_chamber_official_book UNIQUE (chamber_organization_id, book_code, book_number)
);

CREATE INDEX IF NOT EXISTS idx_chamber_official_books_org
  ON public.chamber_official_books (chamber_organization_id, book_code);

-- 2. Assentos / Registros Escriturados nos Livros Digitais
CREATE TABLE IF NOT EXISTS public.chamber_book_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.chamber_official_books(id) ON DELETE CASCADE,
  book_code text NOT NULL,
  entry_year integer NOT NULL DEFAULT EXTRACT(YEAR FROM current_date)::int,
  entry_number integer NOT NULL CHECK (entry_number > 0),
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  full_content text NOT NULL,
  legal_basis text,
  session_id uuid REFERENCES public.plenary_sessions(id) ON DELETE SET NULL,
  agenda_item_id uuid REFERENCES public.plenary_agenda_items(id) ON DELETE SET NULL,
  legislative_item_id uuid REFERENCES public.legislative_items(id) ON DELETE SET NULL,
  signature_request_id uuid REFERENCES public.signature_requests(id) ON DELETE SET NULL,
  artifact_bucket text,
  artifact_path text,
  artifact_hash text,
  executive_deadline date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'promulgated', 'archived')),
  recorded_on date NOT NULL DEFAULT current_date,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_chamber_book_entry_num UNIQUE (chamber_organization_id, book_code, entry_year, entry_number)
);

CREATE INDEX IF NOT EXISTS idx_chamber_book_entries_book
  ON public.chamber_book_entries (chamber_organization_id, book_code, entry_year DESC, entry_number DESC);

-- 3. Propostas de Consolidação na LOM / RI pós-Plenário ou pós-PDF (Ponte Fase B/D -> Fase C)
CREATE TABLE IF NOT EXISTS public.norm_consolidation_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  norm_document_id uuid NOT NULL REFERENCES public.norm_documents(id) ON DELETE CASCADE,
  norm_node_id uuid REFERENCES public.norm_nodes(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.plenary_sessions(id) ON DELETE SET NULL,
  legislative_item_id uuid REFERENCES public.legislative_items(id) ON DELETE SET NULL,
  change_kind text NOT NULL DEFAULT 'redacao_dada' CHECK (
    change_kind IN ('redacao_dada', 'inclusao', 'revogacao', 'suspensao_adi')
  ),
  target_code_label text NOT NULL,
  amending_norm_title text NOT NULL,
  effective_date date NOT NULL DEFAULT current_date,
  change_summary text NOT NULL,
  proposed_text text NOT NULL,
  status text NOT NULL DEFAULT 'pending_review' CHECK (
    status IN ('pending_review', 'published', 'dismissed')
  ),
  published_at timestamptz,
  published_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_norm_consolidation_proposals_status
  ON public.norm_consolidation_proposals (chamber_organization_id, status, created_at DESC);

-- Triggers updated_at
DROP TRIGGER IF EXISTS trg_chamber_official_books_updated_at ON public.chamber_official_books;
CREATE TRIGGER trg_chamber_official_books_updated_at
  BEFORE UPDATE ON public.chamber_official_books
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_chamber_book_entries_updated_at ON public.chamber_book_entries;
CREATE TRIGGER trg_chamber_book_entries_updated_at
  BEFORE UPDATE ON public.chamber_book_entries
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_norm_consolidation_proposals_updated_at ON public.norm_consolidation_proposals;
CREATE TRIGGER trg_norm_consolidation_proposals_updated_at
  BEFORE UPDATE ON public.norm_consolidation_proposals
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

-- RLS & Permissões
ALTER TABLE public.chamber_official_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamber_book_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.norm_consolidation_proposals ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.chamber_official_books,
  public.chamber_book_entries,
  public.norm_consolidation_proposals
FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.chamber_official_books,
  public.chamber_book_entries,
  public.norm_consolidation_proposals
TO authenticated;

GRANT ALL ON
  public.chamber_official_books,
  public.chamber_book_entries,
  public.norm_consolidation_proposals
TO service_role;

DROP POLICY IF EXISTS chamber_official_books_read ON public.chamber_official_books;
CREATE POLICY chamber_official_books_read ON public.chamber_official_books
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS chamber_official_books_write ON public.chamber_official_books;
CREATE POLICY chamber_official_books_write ON public.chamber_official_books
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS chamber_book_entries_read ON public.chamber_book_entries;
CREATE POLICY chamber_book_entries_read ON public.chamber_book_entries
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS chamber_book_entries_write ON public.chamber_book_entries;
CREATE POLICY chamber_book_entries_write ON public.chamber_book_entries
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS norm_consolidation_proposals_read ON public.norm_consolidation_proposals;
CREATE POLICY norm_consolidation_proposals_read ON public.norm_consolidation_proposals
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS norm_consolidation_proposals_write ON public.norm_consolidation_proposals;
CREATE POLICY norm_consolidation_proposals_write ON public.norm_consolidation_proposals
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));
