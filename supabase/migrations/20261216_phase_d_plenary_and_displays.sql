-- ============================================================================
-- FASE D: Plenário Digital em Tempo Real, Telão Principal, Telão de Suporte,
-- Votação Online (Aberta & Secreta) e Dossiê da Eleição da Mesa Diretora
-- Base: Lei Orgânica nº 1/1990 (Arts. 20–29, 45–54) & Regimento Interno nº 1/1990
-- ============================================================================

-- 1. Sessões Plenárias da Câmara Municipal
CREATE TABLE IF NOT EXISTS public.plenary_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legislature_id uuid NOT NULL REFERENCES public.chamber_legislatures(id) ON DELETE RESTRICT,
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL,
  session_type text NOT NULL CHECK (
    session_type IN ('ordinaria', 'extraordinaria', 'solene', 'preparatoria_posse', 'eleicao_mesa', 'secreta')
  ),
  session_number integer NOT NULL CHECK (session_number > 0),
  session_year integer NOT NULL CHECK (session_year BETWEEN 1990 AND 2100),
  title text NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (
    status IN ('scheduled', 'open', 'in_voting', 'suspended', 'closed')
  ),
  current_phase text NOT NULL DEFAULT 'pequeno_expediente' CHECK (
    current_phase IN ('pequeno_expediente', 'ordem_do_dia', 'grande_expediente', 'eleicao_mesa', 'encerramento')
  ),
  is_secret_session boolean NOT NULL DEFAULT false,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  closed_at timestamptz,
  convocation_notice_date date,
  convocation_source text CHECK (
    convocation_source IS NULL OR convocation_source IN ('regimental', 'prefeito', 'presidente', 'terco_vereadores')
  ),
  convocation_meeting_limit integer CHECK (convocation_meeting_limit IS NULL OR convocation_meeting_limit BETWEEN 1 AND 20),
  attendance_pin text NOT NULL DEFAULT lpad((floor(random() * 1000000))::int::text, 6, '0'),
  display_access_token text NOT NULL DEFAULT encode(gen_random_bytes(12), 'hex'),
  display_mode text NOT NULL DEFAULT 'pauta' CHECK (
    display_mode IN ('pauta', 'votacao', 'tribuna', 'norma', 'intervalo', 'secreta', 'eleicao_mesa')
  ),
  active_agenda_item_id uuid,
  active_speaker_id uuid,
  projected_norm_node_id uuid REFERENCES public.norm_nodes(id) ON DELETE SET NULL,
  timer_label text NOT NULL DEFAULT 'Tribuna Livre',
  timer_duration_seconds integer NOT NULL DEFAULT 300 CHECK (timer_duration_seconds BETWEEN 10 AND 7200),
  timer_running boolean NOT NULL DEFAULT false,
  timer_started_at timestamptz,
  timer_elapsed_seconds integer NOT NULL DEFAULT 0 CHECK (timer_elapsed_seconds >= 0),
  extension_minutes integer NOT NULL DEFAULT 0 CHECK (extension_minutes BETWEEN 0 AND 180),
  presiding_councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  election_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_plenary_sessions_num UNIQUE (chamber_organization_id, session_type, session_year, session_number)
);

CREATE INDEX IF NOT EXISTS idx_plenary_sessions_chamber_status
  ON public.plenary_sessions (chamber_organization_id, status, scheduled_for DESC);

-- 2. Lista de Presença e Quórum dos 15 Vereadores
CREATE TABLE IF NOT EXISTS public.plenary_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'ausente' CHECK (
    status IN ('presente', 'ausente', 'licenciado', 'impedido')
  ),
  arrival_phase text CHECK (
    arrival_phase IS NULL OR arrival_phase IN ('chamada_inicial', 'pequeno_expediente', 'ordem_do_dia', 'apos_tolerancia')
  ),
  checked_in_at timestamptz,
  checked_in_via text CHECK (checked_in_via IS NULL OR checked_in_via IN ('terminal', 'mesa', 'pin')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_plenary_attendance_session_councilor UNIQUE (session_id, councilor_id)
);

CREATE INDEX IF NOT EXISTS idx_plenary_attendance_session
  ON public.plenary_attendance (session_id, status);

-- 3. Pauta, Emendas Vinculadas & Ordem do Dia
CREATE TABLE IF NOT EXISTS public.plenary_agenda_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legislative_item_id uuid REFERENCES public.legislative_items(id) ON DELETE SET NULL,
  parent_agenda_item_id uuid REFERENCES public.plenary_agenda_items(id) ON DELETE SET NULL,
  order_index integer NOT NULL DEFAULT 1,
  phase text NOT NULL DEFAULT 'ordem_do_dia' CHECK (
    phase IN ('pequeno_expediente', 'ordem_do_dia', 'grande_expediente', 'eleicao_mesa')
  ),
  item_kind text NOT NULL DEFAULT 'propositura' CHECK (
    item_kind IN ('propositura', 'emenda', 'substitutivo', 'requerimento_incidental', 'veto', 'redacao_final', 'ata', 'eleicao_cargo')
  ),
  code_label text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  author_name text,
  author_councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  original_text text,
  proposed_text text,
  commission_opinions jsonb NOT NULL DEFAULT '[]'::jsonb,
  quorum_rule text NOT NULL DEFAULT 'maioria_simples' CHECK (
    quorum_rule IN ('maioria_simples', 'maioria_absoluta', 'dois_tercos')
  ),
  voting_mode text NOT NULL DEFAULT 'nominal' CHECK (
    voting_mode IN ('nominal', 'simbolica', 'secreta')
  ),
  turn_number smallint NOT NULL DEFAULT 1 CHECK (turn_number IN (1, 2)),
  symbolic_verification_count smallint NOT NULL DEFAULT 0 CHECK (symbolic_verification_count BETWEEN 0 AND 1),
  voting_status text NOT NULL DEFAULT 'pending' CHECK (
    voting_status IN ('pending', 'in_discussion', 'voting_open', 'awaiting_tiebreak', 'approved', 'rejected', 'withdrawn', 'deferred_vista')
  ),
  votes_yes integer NOT NULL DEFAULT 0,
  votes_no integer NOT NULL DEFAULT 0,
  votes_abstain integer NOT NULL DEFAULT 0,
  votes_blocked integer NOT NULL DEFAULT 0,
  result_notes text,
  opened_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plenary_agenda_session_order
  ON public.plenary_agenda_items (session_id, order_index ASC);

-- 4. Votos Nominais / Abertos e Impedimentos (RI Arts. 86, 227, 228)
CREATE TABLE IF NOT EXISTS public.plenary_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_item_id uuid NOT NULL REFERENCES public.plenary_agenda_items(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  choice text NOT NULL CHECK (choice IN ('sim', 'nao', 'abstencao', 'impedido')),
  is_tiebreak_vote boolean NOT NULL DEFAULT false,
  receipt_hash text NOT NULL,
  cast_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  cast_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_plenary_votes_item_councilor UNIQUE (agenda_item_id, councilor_id)
);

CREATE INDEX IF NOT EXISTS idx_plenary_votes_item
  ON public.plenary_votes (agenda_item_id, councilor_id);

-- 5A. Recibos Nominais de Escrutínio Secreto (informa APENAS quem já votou, SEM a escolha)
CREATE TABLE IF NOT EXISTS public.plenary_secret_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_item_id uuid NOT NULL REFERENCES public.plenary_agenda_items(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  receipt_hash text NOT NULL,
  cast_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_plenary_secret_receipt_item_councilor UNIQUE (agenda_item_id, councilor_id)
);

CREATE INDEX IF NOT EXISTS idx_plenary_secret_receipts_item
  ON public.plenary_secret_receipts (agenda_item_id, councilor_id);

-- 5B. Cédulas Anônimas de Escrutínio Secreto (SEM councilor_id, leitura restrita a service_role)
CREATE TABLE IF NOT EXISTS public.plenary_secret_ballots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_item_id uuid NOT NULL REFERENCES public.plenary_agenda_items(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  ballot_option text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plenary_secret_ballots_item
  ON public.plenary_secret_ballots (agenda_item_id);

-- 6. Oradores, Tribuna Livre, Questões de Ordem e Apartes
CREATE TABLE IF NOT EXISTS public.plenary_speakers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  councilor_id uuid REFERENCES public.chamber_councilors(id) ON DELETE SET NULL,
  speaker_name text NOT NULL,
  speech_kind text NOT NULL DEFAULT 'grande_expediente' CHECK (
    speech_kind IN ('grande_expediente', 'questao_de_ordem', 'discussao_geral', 'discussao_especial', 'aparte', 'explicacao_pessoal')
  ),
  allocated_seconds integer NOT NULL DEFAULT 300 CHECK (allocated_seconds BETWEEN 30 AND 3600),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'speaking', 'completed', 'cancelled')),
  topic text,
  order_index integer NOT NULL DEFAULT 1,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plenary_speakers_session
  ON public.plenary_speakers (session_id, status, order_index ASC);

-- 7. Candidaturas & Escrutínios da Eleição da Mesa Diretora (LOM Arts. 27-29 / RI Arts. 8º, 76-78)
CREATE TABLE IF NOT EXISTS public.plenary_mesa_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.plenary_sessions(id) ON DELETE CASCADE,
  agenda_item_id uuid REFERENCES public.plenary_agenda_items(id) ON DELETE CASCADE,
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  biennium text NOT NULL DEFAULT '2027-2028',
  mesa_role text NOT NULL CHECK (
    mesa_role IN ('presidente', 'vice_presidente_1', 'vice_presidente_2', 'secretario_1', 'secretario_2')
  ),
  round_number smallint NOT NULL DEFAULT 1 CHECK (round_number IN (1, 2)),
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  is_eligible boolean NOT NULL DEFAULT true,
  ineligibility_reason text,
  votes_received integer NOT NULL DEFAULT 0,
  is_winner boolean NOT NULL DEFAULT false,
  tiebreak_by_age boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_plenary_mesa_candidate UNIQUE (session_id, mesa_role, round_number, councilor_id)
);

CREATE INDEX IF NOT EXISTS idx_plenary_mesa_candidates_session
  ON public.plenary_mesa_candidates (session_id, mesa_role, round_number);

-- Foreign keys tardias em plenary_sessions para foco atual em tela
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'plenary_sessions_active_agenda_item_fkey'
  ) THEN
    ALTER TABLE public.plenary_sessions
      ADD CONSTRAINT plenary_sessions_active_agenda_item_fkey
      FOREIGN KEY (active_agenda_item_id) REFERENCES public.plenary_agenda_items(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'plenary_sessions_active_speaker_fkey'
  ) THEN
    ALTER TABLE public.plenary_sessions
      ADD CONSTRAINT plenary_sessions_active_speaker_fkey
      FOREIGN KEY (active_speaker_id) REFERENCES public.plenary_speakers(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Triggers updated_at
DROP TRIGGER IF EXISTS trg_plenary_sessions_updated_at ON public.plenary_sessions;
CREATE TRIGGER trg_plenary_sessions_updated_at
  BEFORE UPDATE ON public.plenary_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_plenary_attendance_updated_at ON public.plenary_attendance;
CREATE TRIGGER trg_plenary_attendance_updated_at
  BEFORE UPDATE ON public.plenary_attendance
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_plenary_agenda_items_updated_at ON public.plenary_agenda_items;
CREATE TRIGGER trg_plenary_agenda_items_updated_at
  BEFORE UPDATE ON public.plenary_agenda_items
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_plenary_speakers_updated_at ON public.plenary_speakers;
CREATE TRIGGER trg_plenary_speakers_updated_at
  BEFORE UPDATE ON public.plenary_speakers
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_plenary_mesa_candidates_updated_at ON public.plenary_mesa_candidates;
CREATE TRIGGER trg_plenary_mesa_candidates_updated_at
  BEFORE UPDATE ON public.plenary_mesa_candidates
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

-- 8. Funções auxiliares de acesso & controle do Plenário
CREATE OR REPLACE FUNCTION public.can_access_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    public.is_active_org_member(p_chamber_org_id)
    OR public.is_active_chamber_president(p_chamber_org_id, p_user_id, current_date)
    OR EXISTS (
      SELECT 1
      FROM public.organizations child
      WHERE child.parent_chamber_org_id = p_chamber_org_id
        AND public.is_active_org_member(child.id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.chamber_councilors cc
      WHERE cc.chamber_organization_id = p_chamber_org_id
        AND cc.user_id = p_user_id
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_chamber_plenary(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_access_chamber_plenary(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_control_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    public.is_active_chamber_president(p_chamber_org_id, p_user_id, current_date)
    OR EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.organization_id = p_chamber_org_id
        AND m.user_id = p_user_id
        AND m.status = 'active'
        AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'session_operator', 'legislative_clerk', 'mesa_secretary')
    );
$$;

REVOKE ALL ON FUNCTION public.can_control_chamber_plenary(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_control_chamber_plenary(uuid, uuid) TO authenticated, service_role;

-- 9. RLS e Permissões estritas
ALTER TABLE public.plenary_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_agenda_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_secret_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_secret_ballots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_speakers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plenary_mesa_candidates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.plenary_sessions,
  public.plenary_attendance,
  public.plenary_agenda_items,
  public.plenary_votes,
  public.plenary_secret_receipts,
  public.plenary_secret_ballots,
  public.plenary_speakers,
  public.plenary_mesa_candidates
FROM anon, authenticated;

-- Leitura para membros autenticados da Câmara / gabinetes vinculados (exceto cédulas secretas brutas!)
GRANT SELECT ON
  public.plenary_sessions,
  public.plenary_attendance,
  public.plenary_agenda_items,
  public.plenary_votes,
  public.plenary_secret_receipts,
  public.plenary_speakers,
  public.plenary_mesa_candidates
TO authenticated;

GRANT INSERT, UPDATE, DELETE ON
  public.plenary_sessions,
  public.plenary_attendance,
  public.plenary_agenda_items,
  public.plenary_votes,
  public.plenary_secret_receipts,
  public.plenary_speakers,
  public.plenary_mesa_candidates
TO authenticated;

-- Cédulas secretas são manipuladas exclusivamente no servidor (service_role)
GRANT ALL ON
  public.plenary_sessions,
  public.plenary_attendance,
  public.plenary_agenda_items,
  public.plenary_votes,
  public.plenary_secret_receipts,
  public.plenary_secret_ballots,
  public.plenary_speakers,
  public.plenary_mesa_candidates
TO service_role;

-- Policies
DROP POLICY IF EXISTS plenary_sessions_read ON public.plenary_sessions;
CREATE POLICY plenary_sessions_read ON public.plenary_sessions
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_sessions_write ON public.plenary_sessions;
CREATE POLICY plenary_sessions_write ON public.plenary_sessions
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_attendance_read ON public.plenary_attendance;
CREATE POLICY plenary_attendance_read ON public.plenary_attendance
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_attendance_write ON public.plenary_attendance;
CREATE POLICY plenary_attendance_write ON public.plenary_attendance
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_agenda_read ON public.plenary_agenda_items;
CREATE POLICY plenary_agenda_read ON public.plenary_agenda_items
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_agenda_write ON public.plenary_agenda_items;
CREATE POLICY plenary_agenda_write ON public.plenary_agenda_items
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_votes_read ON public.plenary_votes;
CREATE POLICY plenary_votes_read ON public.plenary_votes
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_votes_write ON public.plenary_votes;
CREATE POLICY plenary_votes_write ON public.plenary_votes
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_secret_receipts_read ON public.plenary_secret_receipts;
CREATE POLICY plenary_secret_receipts_read ON public.plenary_secret_receipts
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_secret_receipts_write ON public.plenary_secret_receipts;
CREATE POLICY plenary_secret_receipts_write ON public.plenary_secret_receipts
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_secret_ballots_block_all ON public.plenary_secret_ballots;
CREATE POLICY plenary_secret_ballots_block_all ON public.plenary_secret_ballots
  FOR ALL TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS plenary_speakers_read ON public.plenary_speakers;
CREATE POLICY plenary_speakers_read ON public.plenary_speakers
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_speakers_write ON public.plenary_speakers;
CREATE POLICY plenary_speakers_write ON public.plenary_speakers
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_mesa_candidates_read ON public.plenary_mesa_candidates;
CREATE POLICY plenary_mesa_candidates_read ON public.plenary_mesa_candidates
  FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS plenary_mesa_candidates_write ON public.plenary_mesa_candidates;
CREATE POLICY plenary_mesa_candidates_write ON public.plenary_mesa_candidates
  FOR ALL TO authenticated
  USING (public.can_control_chamber_plenary(chamber_organization_id))
  WITH CHECK (public.can_control_chamber_plenary(chamber_organization_id));

-- 10. Publicação no Supabase Realtime (nunca incluir plenary_secret_ballots!)
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'plenary_sessions',
    'plenary_attendance',
    'plenary_agenda_items',
    'plenary_votes',
    'plenary_secret_receipts',
    'plenary_speakers',
    'plenary_mesa_candidates'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;
