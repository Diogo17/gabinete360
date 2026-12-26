-- ============================================================================
-- GABINETE DIGITAL 360° — FASE P1: Correções de Banco, Índices Parciais, RLS e Voto Secreto Atômico
-- ============================================================================

-- 1. Corrigir cast_participation_vote (chamava is_active_org_member com 2 args em vez de 1 arg)
CREATE OR REPLACE FUNCTION public.cast_participation_vote(p_org_id uuid, p_proposal_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inserted uuid;
  v_votes integer;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_org_member(p_org_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Acesso negado a esta organização.');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.popular_participation
    WHERE id = p_proposal_id AND organization_id = p_org_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Proposta não encontrada.');
  END IF;

  INSERT INTO public.popular_participation_votes (organization_id, proposal_id, user_id)
  VALUES (p_org_id, p_proposal_id, v_uid)
  ON CONFLICT (proposal_id, user_id) DO NOTHING
  RETURNING id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'already_voted', true, 'error', 'Você já registrou apoio para esta proposta.');
  END IF;

  UPDATE public.popular_participation
  SET votes_count = COALESCE(votes_count, 0) + 1
  WHERE id = p_proposal_id AND organization_id = p_org_id
  RETURNING votes_count INTO v_votes;

  RETURN jsonb_build_object('ok', true, 'already_voted', false, 'votes_count', COALESCE(v_votes, 1));
END;
$$;

-- 2. RPC Atômica para Depósito de Cédula e Recibo em Escrutínio Secreto (B6)
CREATE OR REPLACE FUNCTION public.cast_secret_ballot_atomic(
  p_agenda_item_id uuid,
  p_session_id uuid,
  p_chamber_org_id uuid,
  p_councilor_id uuid,
  p_receipt_hash text,
  p_ballot_option text,
  p_cast_ip text,
  p_presence_mode text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_existing uuid;
BEGIN
  SELECT id INTO v_existing
  FROM public.plenary_secret_receipts
  WHERE agenda_item_id = p_agenda_item_id
    AND councilor_id = p_councilor_id
  FOR UPDATE;

  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Voto em escrutínio secreto já depositado na urna para esta matéria (imutável — RI Art. 231).'
    );
  END IF;

  INSERT INTO public.plenary_secret_receipts (
    agenda_item_id,
    session_id,
    chamber_organization_id,
    councilor_id,
    receipt_hash,
    cast_ip,
    presence_verification_mode
  ) VALUES (
    p_agenda_item_id,
    p_session_id,
    p_chamber_org_id,
    p_councilor_id,
    p_receipt_hash,
    p_cast_ip,
    p_presence_mode
  );

  INSERT INTO public.plenary_secret_ballots (
    agenda_item_id,
    session_id,
    chamber_organization_id,
    ballot_option
  ) VALUES (
    p_agenda_item_id,
    p_session_id,
    p_chamber_org_id,
    p_ballot_option
  );

  RETURN jsonb_build_object('ok', true, 'receipt_hash', p_receipt_hash);
END;
$$;

REVOKE ALL ON FUNCTION public.cast_secret_ballot_atomic(uuid, uuid, uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cast_secret_ballot_atomic(uuid, uuid, uuid, uuid, text, text, text, text) TO service_role;

-- 3. Índices Únicos Parciais (WHERE deleted_at IS NULL) para Permitir Recadastro Após Soft Delete (B7)
ALTER TABLE public.chamber_book_entries DROP CONSTRAINT IF EXISTS uq_chamber_book_entry_num;
DROP INDEX IF EXISTS public.uq_chamber_book_entry_num;
CREATE UNIQUE INDEX uq_chamber_book_entry_num
  ON public.chamber_book_entries (chamber_organization_id, book_code, entry_year, entry_number)
  WHERE deleted_at IS NULL;

ALTER TABLE public.chamber_legislatures DROP CONSTRAINT IF EXISTS chamber_legislatures_unique_name;
DROP INDEX IF EXISTS public.chamber_legislatures_unique_name;
CREATE UNIQUE INDEX chamber_legislatures_unique_name
  ON public.chamber_legislatures (chamber_organization_id, name)
  WHERE deleted_at IS NULL;

ALTER TABLE public.chamber_mesa_terms DROP CONSTRAINT IF EXISTS chamber_mesa_terms_unique_role;
DROP INDEX IF EXISTS public.chamber_mesa_terms_unique_role;
CREATE UNIQUE INDEX chamber_mesa_terms_unique_role
  ON public.chamber_mesa_terms (legislature_id, biennium, mesa_role)
  WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS public.uq_chamber_councilors_legislature_cabinet;
CREATE UNIQUE INDEX uq_chamber_councilors_legislature_cabinet
  ON public.chamber_councilors (legislature_id, cabinet_organization_id)
  WHERE cabinet_organization_id IS NOT NULL AND deleted_at IS NULL;

DROP INDEX IF EXISTS public.uq_chamber_councilors_legislature_reg;
CREATE UNIQUE INDEX uq_chamber_councilors_legislature_reg
  ON public.chamber_councilors (legislature_id, lower(registration_number))
  WHERE registration_number IS NOT NULL AND btrim(registration_number) <> ''::text AND deleted_at IS NULL;

DROP INDEX IF EXISTS public.uq_chamber_councilors_legislature_seat;
CREATE UNIQUE INDEX uq_chamber_councilors_legislature_seat
  ON public.chamber_councilors (legislature_id, seat_number)
  WHERE seat_number IS NOT NULL AND deleted_at IS NULL;

DROP INDEX IF EXISTS public.uq_chamber_councilors_legislature_user;
CREATE UNIQUE INDEX uq_chamber_councilors_legislature_user
  ON public.chamber_councilors (legislature_id, user_id)
  WHERE user_id IS NOT NULL AND deleted_at IS NULL;

-- 4. Padronizar deleted_at IS NULL em Funções SQL de Governança & Normas (B8)
CREATE OR REPLACE FUNCTION public.is_active_chamber_president(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid(),
  p_reference_date date DEFAULT CURRENT_DATE
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.chamber_mesa_terms mt
      JOIN public.chamber_councilors cc ON cc.id = mt.councilor_id
      WHERE mt.chamber_organization_id = p_chamber_org_id
        AND cc.user_id = p_user_id
        AND cc.deleted_at IS NULL
        AND mt.deleted_at IS NULL
        AND mt.mesa_role = 'presidente'
        AND mt.status IN ('active', 'scheduled')
        AND mt.starts_on <= p_reference_date
        AND mt.ends_on >= p_reference_date
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND public.is_org_active(p_chamber_org_id)
    AND (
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
          AND cc.deleted_at IS NULL
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_read_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
          AND cc.deleted_at IS NULL
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.get_chamber_governance_context(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_org public.organizations%ROWTYPE;
  v_chamber_id uuid;
  v_chamber public.organizations%ROWTYPE;
  v_leg public.chamber_legislatures%ROWTYPE;
  v_cfg public.chamber_governance_configs%ROWTYPE;
  v_has_cfg boolean := false;
  v_active_pres jsonb;
  v_next_pres jsonb;
  v_is_active_pres boolean := false;
  v_can_manage boolean := false;
  v_councilors_count integer := 0;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  IF NOT public.is_active_org_member(p_org_id) THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = p_org_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  v_chamber_id := CASE
    WHEN v_org.kind = 'chamber' THEN v_org.id
    ELSE v_org.parent_chamber_org_id
  END;

  IF v_chamber_id IS NULL THEN
    RETURN jsonb_build_object(
      'authorized', true,
      'has_chamber', false,
      'organization_id', v_org.id,
      'organization_kind', v_org.kind
    );
  END IF;

  SELECT * INTO v_chamber FROM public.organizations WHERE id = v_chamber_id;

  SELECT * INTO v_leg
  FROM public.chamber_legislatures
  WHERE chamber_organization_id = v_chamber_id
    AND status = 'active'
    AND deleted_at IS NULL
  ORDER BY starts_on DESC
  LIMIT 1;

  SELECT * INTO v_cfg
  FROM public.chamber_governance_configs
  WHERE organization_id = v_chamber_id;
  v_has_cfg := FOUND;

  SELECT count(*)::integer INTO v_councilors_count
  FROM public.chamber_councilors
  WHERE chamber_organization_id = v_chamber_id
    AND deleted_at IS NULL
    AND (v_leg.id IS NULL OR legislature_id = v_leg.id);

  SELECT jsonb_build_object(
    'term_id', mt.id,
    'biennium', mt.biennium,
    'starts_on', mt.starts_on,
    'ends_on', mt.ends_on,
    'status', mt.status,
    'commands_full_structure', mt.commands_full_structure,
    'councilor_id', cc.id,
    'user_id', cc.user_id,
    'parliamentary_name', cc.parliamentary_name,
    'full_name', cc.full_name,
    'party', cc.party
  )
  INTO v_active_pres
  FROM public.chamber_mesa_terms mt
  JOIN public.chamber_councilors cc ON cc.id = mt.councilor_id
  WHERE mt.chamber_organization_id = v_chamber_id
    AND mt.deleted_at IS NULL
    AND cc.deleted_at IS NULL
    AND mt.mesa_role = 'presidente'
    AND mt.status IN ('active', 'scheduled')
    AND mt.starts_on <= current_date
    AND mt.ends_on >= current_date
  ORDER BY mt.starts_on DESC
  LIMIT 1;

  SELECT jsonb_build_object(
    'term_id', mt.id,
    'biennium', mt.biennium,
    'starts_on', mt.starts_on,
    'ends_on', mt.ends_on,
    'status', mt.status,
    'commands_full_structure', mt.commands_full_structure,
    'councilor_id', cc.id,
    'user_id', cc.user_id,
    'parliamentary_name', cc.parliamentary_name,
    'full_name', cc.full_name,
    'party', cc.party
  )
  INTO v_next_pres
  FROM public.chamber_mesa_terms mt
  JOIN public.chamber_councilors cc ON cc.id = mt.councilor_id
  WHERE mt.chamber_organization_id = v_chamber_id
    AND mt.deleted_at IS NULL
    AND cc.deleted_at IS NULL
    AND mt.mesa_role = 'presidente'
    AND mt.status IN ('scheduled', 'active')
    AND mt.starts_on > current_date
  ORDER BY mt.starts_on ASC
  LIMIT 1;

  v_is_active_pres := public.is_active_chamber_president(v_chamber_id, v_caller, current_date);
  v_can_manage := public.can_manage_chamber_governance(v_chamber_id, v_caller);

  RETURN jsonb_build_object(
    'authorized', true,
    'has_chamber', true,
    'organization_id', v_org.id,
    'organization_kind', v_org.kind,
    'chamber', jsonb_build_object(
      'id', v_chamber.id,
      'name', v_chamber.name,
      'slug', v_chamber.slug,
      'municipality', v_chamber.municipality,
      'state', v_chamber.state
    ),
    'legislature', CASE WHEN v_leg.id IS NOT NULL THEN jsonb_build_object(
      'id', v_leg.id,
      'name', v_leg.name,
      'starts_on', v_leg.starts_on,
      'ends_on', v_leg.ends_on,
      'total_seats', v_leg.total_seats,
      'registered_councilors', v_councilors_count
    ) ELSE NULL END,
    'governance_config', CASE WHEN v_has_cfg THEN jsonb_build_object(
      'organization_id', v_cfg.organization_id,
      'jurisdiction_key', v_cfg.jurisdiction_key,
      'mesa_roles_config', v_cfg.mesa_roles_config,
      'mesa_term_years', v_cfg.mesa_term_years,
      'allow_mesa_reelection', v_cfg.allow_mesa_reelection,
      'lom_citation_label', v_cfg.lom_citation_label,
      'ri_citation_label', v_cfg.ri_citation_label,
      'permanent_commissions', v_cfg.permanent_commissions,
      'districts_regions', v_cfg.districts_regions,
      'deadline_rules', v_cfg.deadline_rules,
      'speech_presets', v_cfg.speech_presets,
      'fiscal_rcl_by_year', v_cfg.fiscal_rcl_by_year
    ) ELSE NULL END,
    'active_president', v_active_pres,
    'scheduled_next_president', v_next_pres,
    'caller_is_active_president', v_is_active_pres,
    'caller_can_manage_chamber', v_can_manage
  );
END;
$$;

-- 5. Corrigir RLS dupla em chamber_governance_configs e adicionar deleted_at IS NULL em legislative_items
DROP POLICY IF EXISTS chamber_governance_configs_write ON public.chamber_governance_configs;
DROP POLICY IF EXISTS chamber_governance_configs_insert ON public.chamber_governance_configs;
DROP POLICY IF EXISTS chamber_governance_configs_update ON public.chamber_governance_configs;
DROP POLICY IF EXISTS chamber_governance_configs_delete ON public.chamber_governance_configs;

CREATE POLICY chamber_governance_configs_insert
  ON public.chamber_governance_configs FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())));

CREATE POLICY chamber_governance_configs_update
  ON public.chamber_governance_configs FOR UPDATE TO authenticated
  USING (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())))
  WITH CHECK (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())));

CREATE POLICY chamber_governance_configs_delete
  ON public.chamber_governance_configs FOR DELETE TO authenticated
  USING (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS legislative_items_auth_read ON public.legislative_items;
CREATE POLICY legislative_items_auth_read
  ON public.legislative_items FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (
      deleted_at IS NULL
      AND public.is_org_active(organization_id)
      AND is_public = true
      AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
      AND EXISTS (
        SELECT 1 FROM public.parliamentary_profiles pp
        WHERE pp.organization_id = legislative_items.organization_id
          AND pp.portal_enabled = true
          AND pp.status = 'active'::text
      )
    )
  );

DROP POLICY IF EXISTS legislative_items_public_anon_read ON public.legislative_items;
CREATE POLICY legislative_items_public_anon_read
  ON public.legislative_items FOR SELECT TO anon
  USING (
    deleted_at IS NULL
    AND public.is_org_active(organization_id)
    AND is_public = true
    AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = legislative_items.organization_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'::text
    )
  );
