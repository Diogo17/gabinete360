-- =============================================================================
-- Migration: Fase 1 - CRUD Completo, Soft Delete, Discussões e Histórico Imutável
-- Cobre: Plenário, Telões/LED, Proposituras, Emendas, Prazos, Destinatários,
--        Protocolos, Livros Oficiais, Normas Vivas, Vereadores & Mesa
-- =============================================================================

-- 0. Função helper de permissão administrativa legislativa (Câmara ou Gabinete ativo)
CREATE OR REPLACE FUNCTION public.can_admin_legislative_org(
  p_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND public.is_org_active(p_org_id)
    AND (
      public.can_manage_chamber_governance(p_org_id, p_user_id)
      OR EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.organization_id = p_org_id
          AND m.user_id = p_user_id
          AND m.status = 'active'
          AND m.role IN ('parliamentarian', 'chief_of_staff', 'owner', 'admin', 'president', 'legislative_clerk', 'session_operator', 'mesa_secretary')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_admin_legislative_org(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_admin_legislative_org(uuid, uuid) TO authenticated, service_role;

-- 1. Soft Delete + Auditoria (updated_by, deleted_at, deleted_by, delete_reason) nas tabelas principais
ALTER TABLE public.plenary_sessions
  ADD COLUMN IF NOT EXISTS session_summary text,
  ADD COLUMN IF NOT EXISTS approved_decisions_summary text,
  ADD COLUMN IF NOT EXISTS final_report_json jsonb,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.plenary_sessions
  DROP CONSTRAINT IF EXISTS plenary_sessions_status_check;
ALTER TABLE public.plenary_sessions
  ADD CONSTRAINT plenary_sessions_status_check
  CHECK (status IN ('scheduled', 'open', 'in_voting', 'suspended', 'closed', 'cancelled'));

ALTER TABLE public.plenary_sessions
  DROP CONSTRAINT IF EXISTS uq_plenary_sessions_num;
CREATE UNIQUE INDEX IF NOT EXISTS uq_plenary_sessions_num_active
  ON public.plenary_sessions (chamber_organization_id, session_type, session_year, session_number)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_plenary_sessions_deleted_at
  ON public.plenary_sessions (chamber_organization_id, deleted_at, scheduled_for DESC);

ALTER TABLE public.plenary_agenda_items
  ADD COLUMN IF NOT EXISTS discussion_summary text,
  ADD COLUMN IF NOT EXISTS approved_amendments_summary text,
  ADD COLUMN IF NOT EXISTS deliberation_outcome_text text,
  ADD COLUMN IF NOT EXISTS voted_content_snapshot text,
  ADD COLUMN IF NOT EXISTS voted_rollup_json jsonb,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

CREATE INDEX IF NOT EXISTS idx_plenary_agenda_deleted_at
  ON public.plenary_agenda_items (session_id, deleted_at, order_index);

ALTER TABLE public.plenary_speakers
  ADD COLUMN IF NOT EXISTS speech_summary text,
  ADD COLUMN IF NOT EXISTS highlights text,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.plenary_votes
  ADD COLUMN IF NOT EXISTS councilor_name_snapshot text,
  ADD COLUMN IF NOT EXISTS party_snapshot text,
  ADD COLUMN IF NOT EXISTS seat_number_snapshot integer;

ALTER TABLE public.legislative_items
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.legislative_items
  DROP CONSTRAINT IF EXISTS legislative_items_organization_id_type_number_year_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_legislative_items_org_type_num_year_active
  ON public.legislative_items (organization_id, type, number, year)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_legislative_items_org_deleted
  ON public.legislative_items (organization_id, deleted_at, created_at DESC);

ALTER TABLE public.parliamentary_amendments
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.parliamentary_amendments
  DROP CONSTRAINT IF EXISTS parliamentary_amendments_org_num_year_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_parliamentary_amendments_org_num_year_active
  ON public.parliamentary_amendments (organization_id, fiscal_year, amendment_number)
  WHERE deleted_at IS NULL;

ALTER TABLE public.document_protocols
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

DROP TRIGGER IF EXISTS trg_document_protocols_updated_at ON public.document_protocols;
CREATE TRIGGER trg_document_protocols_updated_at
  BEFORE UPDATE ON public.document_protocols
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.smart_recipients
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

DROP TRIGGER IF EXISTS trg_smart_recipients_updated_at ON public.smart_recipients;
CREATE TRIGGER trg_smart_recipients_updated_at
  BEFORE UPDATE ON public.smart_recipients
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.chamber_book_entries
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text,
  ADD COLUMN IF NOT EXISTS rectifies_entry_id uuid REFERENCES public.chamber_book_entries(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rectification_reason text,
  ADD COLUMN IF NOT EXISTS signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS signed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.chamber_book_entries
  DROP CONSTRAINT IF EXISTS chamber_book_entries_status_check;
ALTER TABLE public.chamber_book_entries
  ADD CONSTRAINT chamber_book_entries_status_check
  CHECK (status IN ('draft', 'signed', 'promulgated', 'rectified', 'archived'));

ALTER TABLE public.chamber_councilors
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.chamber_mesa_terms
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE public.chamber_legislatures
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.chamber_governance_configs
  ADD COLUMN IF NOT EXISTS fiscal_rcl_by_year jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.document_ingestions
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text;

-- 2. Local Estruturado de Discussões, Deliberações e Tribuna: public.plenary_discussion_notes
CREATE TABLE IF NOT EXISTS public.plenary_discussion_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE NO ACTION,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  agenda_item_id uuid REFERENCES public.plenary_agenda_items(id) ON DELETE SET NULL,
  speaker_id uuid REFERENCES public.plenary_speakers(id) ON DELETE SET NULL,
  councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  speaker_name text,
  note_type text NOT NULL DEFAULT 'debate_geral' CHECK (
    note_type IN (
      'debate_geral',
      'questao_ordem',
      'encaminhamento',
      'emenda_verbal',
      'aparte',
      'declaracao_voto',
      'decisao_mesa',
      'resumo_tribuna',
      'aprovacao_deliberacao'
    )
  ),
  title text,
  content text NOT NULL,
  is_approved_resolution boolean NOT NULL DEFAULT false,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  delete_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plenary_discussion_notes_session
  ON public.plenary_discussion_notes (session_id, created_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_plenary_discussion_notes_agenda
  ON public.plenary_discussion_notes (agenda_item_id, created_at ASC)
  WHERE agenda_item_id IS NOT NULL AND deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_plenary_discussion_notes_updated_at ON public.plenary_discussion_notes;
CREATE TRIGGER trg_plenary_discussion_notes_updated_at
  BEFORE UPDATE ON public.plenary_discussion_notes
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.plenary_discussion_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plenary_discussion_notes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plenary_discussion_notes TO authenticated;
GRANT ALL ON public.plenary_discussion_notes TO service_role;

DROP POLICY IF EXISTS plenary_discussion_notes_read ON public.plenary_discussion_notes;
CREATE POLICY plenary_discussion_notes_read
  ON public.plenary_discussion_notes FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_discussion_notes_insert ON public.plenary_discussion_notes;
CREATE POLICY plenary_discussion_notes_insert
  ON public.plenary_discussion_notes FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_discussion_notes_update ON public.plenary_discussion_notes;
CREATE POLICY plenary_discussion_notes_update
  ON public.plenary_discussion_notes FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_discussion_notes_delete ON public.plenary_discussion_notes;
CREATE POLICY plenary_discussion_notes_delete
  ON public.plenary_discussion_notes FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

-- 3. Presets Reutilizáveis do Telão / Painel de LED: public.plenary_display_presets
CREATE TABLE IF NOT EXISTS public.plenary_display_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  panel_layout text NOT NULL DEFAULT 'led_almg' CHECK (panel_layout IN ('classico', 'led_almg')),
  panel_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_default boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plenary_display_presets_chamber
  ON public.plenary_display_presets (chamber_organization_id, created_at DESC)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_plenary_display_presets_updated_at ON public.plenary_display_presets;
CREATE TRIGGER trg_plenary_display_presets_updated_at
  BEFORE UPDATE ON public.plenary_display_presets
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

ALTER TABLE public.plenary_display_presets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plenary_display_presets FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plenary_display_presets TO authenticated;
GRANT ALL ON public.plenary_display_presets TO service_role;

DROP POLICY IF EXISTS plenary_display_presets_read ON public.plenary_display_presets;
CREATE POLICY plenary_display_presets_read
  ON public.plenary_display_presets FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_display_presets_insert ON public.plenary_display_presets;
CREATE POLICY plenary_display_presets_insert
  ON public.plenary_display_presets FOR INSERT TO authenticated
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_display_presets_update ON public.plenary_display_presets;
CREATE POLICY plenary_display_presets_update
  ON public.plenary_display_presets FOR UPDATE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_display_presets_delete ON public.plenary_display_presets;
CREATE POLICY plenary_display_presets_delete
  ON public.plenary_display_presets FOR DELETE TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id));

-- 4. Tabela Central Imutável de Histórico Legislativo & Plenário: public.legislative_history_events
CREATE TABLE IF NOT EXISTS public.legislative_history_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.plenary_sessions(id) ON DELETE SET NULL,
  entity_type text NOT NULL CHECK (
    entity_type IN (
      'plenary_session',
      'plenary_agenda_item',
      'plenary_attendance',
      'plenary_vote',
      'plenary_speaker',
      'plenary_discussion_note',
      'plenary_mesa_candidate',
      'plenary_display',
      'plenary_display_preset',
      'legislative_item',
      'amendment',
      'protocol',
      'recipient',
      'deadline',
      'book_entry',
      'norm_consolidation_proposal',
      'norm_document',
      'norm_node',
      'councilor',
      'mesa_term',
      'legislature',
      'governance_config',
      'pdf_ingestion'
    )
  ),
  entity_id uuid NOT NULL,
  entity_label text,
  action text NOT NULL CHECK (
    action IN (
      'created',
      'updated',
      'soft_deleted',
      'restored',
      'hard_deleted',
      'status_changed',
      'discussion_recorded',
      'vote_cast',
      'vote_reset',
      'vote_rectified',
      'display_updated',
      'norm_projected',
      'book_recorded',
      'book_rectified',
      'signed',
      'cancelled',
      'reordered',
      'consolidated'
    )
  ),
  summary text NOT NULL,
  reason text,
  before_snapshot jsonb,
  after_snapshot jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name text,
  actor_role text,
  actor_ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_legislative_history_org_created
  ON public.legislative_history_events (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_legislative_history_chamber_created
  ON public.legislative_history_events (chamber_organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_legislative_history_session
  ON public.legislative_history_events (session_id, created_at DESC)
  WHERE session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_legislative_history_entity
  ON public.legislative_history_events (entity_type, entity_id, created_at DESC);

ALTER TABLE public.legislative_history_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.legislative_history_events FROM anon, authenticated;
GRANT SELECT, INSERT ON public.legislative_history_events TO authenticated;
GRANT ALL ON public.legislative_history_events TO service_role;

DROP POLICY IF EXISTS legislative_history_events_read ON public.legislative_history_events;
CREATE POLICY legislative_history_events_read
  ON public.legislative_history_events FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR public.can_access_chamber_plenary(chamber_organization_id)
  );

DROP POLICY IF EXISTS legislative_history_events_insert ON public.legislative_history_events;
CREATE POLICY legislative_history_events_insert
  ON public.legislative_history_events FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_org_member(organization_id)
    OR public.can_access_chamber_plenary(chamber_organization_id)
  );

-- 5. Proteção de Integridade: Trocar CASCADE perigoso por NO ACTION (bloqueia exclusão se houver filhos) com snapshot
ALTER TABLE public.plenary_votes
  DROP CONSTRAINT IF EXISTS plenary_votes_councilor_id_fkey,
  ADD CONSTRAINT plenary_votes_councilor_id_fkey
    FOREIGN KEY (councilor_id) REFERENCES public.chamber_councilors(id) ON DELETE NO ACTION,
  DROP CONSTRAINT IF EXISTS plenary_votes_agenda_item_id_fkey,
  ADD CONSTRAINT plenary_votes_agenda_item_id_fkey
    FOREIGN KEY (agenda_item_id) REFERENCES public.plenary_agenda_items(id) ON DELETE NO ACTION,
  DROP CONSTRAINT IF EXISTS plenary_votes_session_id_fkey,
  ADD CONSTRAINT plenary_votes_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.plenary_sessions(id) ON DELETE NO ACTION;

ALTER TABLE public.plenary_attendance
  DROP CONSTRAINT IF EXISTS plenary_attendance_councilor_id_fkey,
  ADD CONSTRAINT plenary_attendance_councilor_id_fkey
    FOREIGN KEY (councilor_id) REFERENCES public.chamber_councilors(id) ON DELETE NO ACTION;

ALTER TABLE public.plenary_secret_receipts
  DROP CONSTRAINT IF EXISTS plenary_secret_receipts_councilor_id_fkey,
  ADD CONSTRAINT plenary_secret_receipts_councilor_id_fkey
    FOREIGN KEY (councilor_id) REFERENCES public.chamber_councilors(id) ON DELETE NO ACTION,
  DROP CONSTRAINT IF EXISTS plenary_secret_receipts_agenda_item_id_fkey,
  ADD CONSTRAINT plenary_secret_receipts_agenda_item_id_fkey
    FOREIGN KEY (agenda_item_id) REFERENCES public.plenary_agenda_items(id) ON DELETE NO ACTION,
  DROP CONSTRAINT IF EXISTS plenary_secret_receipts_session_id_fkey,
  ADD CONSTRAINT plenary_secret_receipts_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.plenary_sessions(id) ON DELETE NO ACTION;

ALTER TABLE public.plenary_secret_ballots
  DROP CONSTRAINT IF EXISTS plenary_secret_ballots_agenda_item_id_fkey,
  ADD CONSTRAINT plenary_secret_ballots_agenda_item_id_fkey
    FOREIGN KEY (agenda_item_id) REFERENCES public.plenary_agenda_items(id) ON DELETE NO ACTION,
  DROP CONSTRAINT IF EXISTS plenary_secret_ballots_session_id_fkey,
  ADD CONSTRAINT plenary_secret_ballots_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.plenary_sessions(id) ON DELETE NO ACTION;

ALTER TABLE public.signature_requests
  DROP CONSTRAINT IF EXISTS signature_requests_document_id_fkey,
  ADD CONSTRAINT signature_requests_document_id_fkey
    FOREIGN KEY (document_id) REFERENCES public.legislative_items(id) ON DELETE NO ACTION;

ALTER TABLE public.document_protocols
  DROP CONSTRAINT IF EXISTS document_protocols_document_id_fkey,
  ADD CONSTRAINT document_protocols_document_id_fkey
    FOREIGN KEY (document_id) REFERENCES public.legislative_items(id) ON DELETE NO ACTION;

-- Backfill snapshot dos votos existentes com nome/partido/cadeira atuais
UPDATE public.plenary_votes pv
SET
  councilor_name_snapshot = COALESCE(pv.councilor_name_snapshot, cc.parliamentary_name),
  party_snapshot = COALESCE(pv.party_snapshot, cc.party),
  seat_number_snapshot = COALESCE(pv.seat_number_snapshot, cc.seat_number)
FROM public.chamber_councilors cc
WHERE cc.id = pv.councilor_id
  AND pv.councilor_name_snapshot IS NULL;

-- 6. Triggers de Imutabilidade Real + RPC Atômica de Norma Viva
CREATE OR REPLACE FUNCTION public.prevent_immutable_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido alterar linhas gravadas.', TG_TABLE_NAME;
  END IF;
  -- Permite apenas CASCADE de exclusão da organização-mãe
  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.organization_id) THEN
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido excluir linhas gravadas enquanto a organização existir.', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_history_table_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido alterar linhas gravadas.', TG_TABLE_NAME;
  END IF;
  IF pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'Registro histórico imutável (%): não é permitido excluir linhas diretamente.', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_legislative_history_immutable ON public.legislative_history_events;
CREATE TRIGGER trg_legislative_history_immutable
  BEFORE UPDATE OR DELETE ON public.legislative_history_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_history_mutation();

DROP TRIGGER IF EXISTS trg_norm_node_versions_immutable ON public.norm_node_versions;
CREATE TRIGGER trg_norm_node_versions_immutable
  BEFORE UPDATE OR DELETE ON public.norm_node_versions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_history_table_mutation();

DROP TRIGGER IF EXISTS trg_document_versions_immutable ON public.document_versions;
CREATE TRIGGER trg_document_versions_immutable
  BEFORE UPDATE OR DELETE ON public.document_versions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_history_table_mutation();

CREATE OR REPLACE FUNCTION public.protect_signed_book_entry_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('signed', 'promulgated', 'rectified') THEN
      RAISE EXCEPTION 'Assento oficial já assinado/promulgado não pode ser excluído; utilize retificação ou arquivamento.';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status IN ('signed', 'promulgated') THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.summary IS DISTINCT FROM OLD.summary
      OR NEW.full_content IS DISTINCT FROM OLD.full_content
      OR NEW.legal_basis IS DISTINCT FROM OLD.legal_basis
      OR NEW.entry_number IS DISTINCT FROM OLD.entry_number
      OR NEW.entry_year IS DISTINCT FROM OLD.entry_year
    THEN
      RAISE EXCEPTION 'Conteúdo de assento oficial assinado/promulgado é imutável; registre um novo termo de retificação.';
    END IF;
    IF NEW.status NOT IN ('signed', 'promulgated', 'rectified', 'archived') THEN
      RAISE EXCEPTION 'Assento assinado só pode transicionar para promulgated, rectified ou archived.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_signed_book_entry ON public.chamber_book_entries;
CREATE TRIGGER trg_protect_signed_book_entry
  BEFORE UPDATE OR DELETE ON public.chamber_book_entries
  FOR EACH ROW EXECUTE FUNCTION public.protect_signed_book_entry_mutation();

-- 7. Correção de RLS em Normas Arquivadas + Imutabilidade de norm_node_versions + Tabelas Legadas
REVOKE UPDATE, DELETE ON public.norm_node_versions FROM authenticated, anon;
REVOKE UPDATE, DELETE ON public.document_versions FROM authenticated, anon;

DROP POLICY IF EXISTS norm_node_versions_update_auth ON public.norm_node_versions;
DROP POLICY IF EXISTS norm_node_versions_delete_auth ON public.norm_node_versions;

DROP POLICY IF EXISTS norm_documents_read_auth ON public.norm_documents;
CREATE POLICY norm_documents_read_auth
  ON public.norm_documents FOR SELECT TO authenticated
  USING (
    (is_active = true AND public.can_read_norm_document(organization_id))
    OR public.can_write_norm_document(organization_id)
  );

DROP POLICY IF EXISTS norm_nodes_read_auth ON public.norm_nodes;
CREATE POLICY norm_nodes_read_auth
  ON public.norm_nodes FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.norm_documents d
      WHERE d.id = norm_nodes.norm_document_id
        AND (
          (d.is_active = true AND public.can_read_norm_document(d.organization_id))
          OR public.can_write_norm_document(d.organization_id)
        )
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
        AND (
          (d.is_active = true AND public.can_read_norm_document(d.organization_id))
          OR public.can_write_norm_document(d.organization_id)
        )
    )
  );

-- Endurecimento RLS de tabelas legislativas com is_org_active() + papel admin para DELETE
DROP POLICY IF EXISTS legislative_items_member_delete ON public.legislative_items;
CREATE POLICY legislative_items_member_delete
  ON public.legislative_items FOR DELETE TO authenticated
  USING (public.can_admin_legislative_org(organization_id));

DROP POLICY IF EXISTS smart_recipients_tenant_isolation ON public.smart_recipients;
DROP POLICY IF EXISTS smart_recipients_select ON public.smart_recipients;
DROP POLICY IF EXISTS smart_recipients_insert ON public.smart_recipients;
DROP POLICY IF EXISTS smart_recipients_update ON public.smart_recipients;
DROP POLICY IF EXISTS smart_recipients_delete ON public.smart_recipients;

CREATE POLICY smart_recipients_select
  ON public.smart_recipients FOR SELECT TO authenticated
  USING (public.is_active_org_member(organization_id));
CREATE POLICY smart_recipients_insert
  ON public.smart_recipients FOR INSERT TO authenticated
  WITH CHECK (public.is_active_org_member(organization_id));
CREATE POLICY smart_recipients_update
  ON public.smart_recipients FOR UPDATE TO authenticated
  USING (public.can_admin_legislative_org(organization_id))
  WITH CHECK (public.can_admin_legislative_org(organization_id));
CREATE POLICY smart_recipients_delete
  ON public.smart_recipients FOR DELETE TO authenticated
  USING (public.can_admin_legislative_org(organization_id));

DROP POLICY IF EXISTS document_protocols_tenant_isolation ON public.document_protocols;
DROP POLICY IF EXISTS document_protocols_select ON public.document_protocols;
DROP POLICY IF EXISTS document_protocols_insert ON public.document_protocols;
DROP POLICY IF EXISTS document_protocols_update ON public.document_protocols;
DROP POLICY IF EXISTS document_protocols_delete ON public.document_protocols;

CREATE POLICY document_protocols_select
  ON public.document_protocols FOR SELECT TO authenticated
  USING (public.is_active_org_member(organization_id));
CREATE POLICY document_protocols_insert
  ON public.document_protocols FOR INSERT TO authenticated
  WITH CHECK (public.is_active_org_member(organization_id));
CREATE POLICY document_protocols_update
  ON public.document_protocols FOR UPDATE TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));
CREATE POLICY document_protocols_delete
  ON public.document_protocols FOR DELETE TO authenticated
  USING (public.can_admin_legislative_org(organization_id));

DROP POLICY IF EXISTS parliamentary_amendments_tenant_isolation ON public.parliamentary_amendments;
DROP POLICY IF EXISTS parliamentary_amendments_select ON public.parliamentary_amendments;
DROP POLICY IF EXISTS parliamentary_amendments_insert ON public.parliamentary_amendments;
DROP POLICY IF EXISTS parliamentary_amendments_update ON public.parliamentary_amendments;
DROP POLICY IF EXISTS parliamentary_amendments_delete ON public.parliamentary_amendments;

CREATE POLICY parliamentary_amendments_select
  ON public.parliamentary_amendments FOR SELECT TO authenticated
  USING (public.is_active_org_member(organization_id));
CREATE POLICY parliamentary_amendments_insert
  ON public.parliamentary_amendments FOR INSERT TO authenticated
  WITH CHECK (public.is_active_org_member(organization_id));
CREATE POLICY parliamentary_amendments_update
  ON public.parliamentary_amendments FOR UPDATE TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));
CREATE POLICY parliamentary_amendments_delete
  ON public.parliamentary_amendments FOR DELETE TO authenticated
  USING (public.can_admin_legislative_org(organization_id));

DROP POLICY IF EXISTS document_ingestions_member_all ON public.document_ingestions;
DROP POLICY IF EXISTS document_ingestions_select ON public.document_ingestions;
DROP POLICY IF EXISTS document_ingestions_insert ON public.document_ingestions;
DROP POLICY IF EXISTS document_ingestions_update ON public.document_ingestions;
DROP POLICY IF EXISTS document_ingestions_delete ON public.document_ingestions;

CREATE POLICY document_ingestions_select
  ON public.document_ingestions FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (chamber_organization_id IS NOT NULL AND public.is_active_org_member(chamber_organization_id))
  );
CREATE POLICY document_ingestions_insert
  ON public.document_ingestions FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_org_member(organization_id)
    OR (chamber_organization_id IS NOT NULL AND public.is_active_org_member(chamber_organization_id))
  );
CREATE POLICY document_ingestions_update
  ON public.document_ingestions FOR UPDATE TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (chamber_organization_id IS NOT NULL AND public.is_active_org_member(chamber_organization_id))
  )
  WITH CHECK (
    public.is_active_org_member(organization_id)
    OR (chamber_organization_id IS NOT NULL AND public.is_active_org_member(chamber_organization_id))
  );
CREATE POLICY document_ingestions_delete
  ON public.document_ingestions FOR DELETE TO authenticated
  USING (
    public.can_admin_legislative_org(organization_id)
    OR (chamber_organization_id IS NOT NULL AND public.can_admin_legislative_org(chamber_organization_id))
  );
