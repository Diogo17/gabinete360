-- ============================================================================
-- FASE A2: CORREÇÕES DE SEGURANÇA, RLS DE SUSPENSÃO, ATOMICIDADE E ÍNDICES
-- ============================================================================

-- 1. activate_my_invited_memberships: só habilita is_voting_active para orgs recém-ativadas de 'invited'
DROP FUNCTION IF EXISTS public.activate_my_invited_memberships();
CREATE OR REPLACE FUNCTION public.activate_my_invited_memberships()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_promoted_orgs uuid[] := ARRAY[]::uuid[];
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;

  WITH promoted AS (
    UPDATE public.memberships
       SET status = 'active',
           joined_at = COALESCE(joined_at, now())
     WHERE user_id = v_uid
       AND status = 'invited'
     RETURNING organization_id
  )
  SELECT COALESCE(array_agg(DISTINCT organization_id), ARRAY[]::uuid[]),
         count(*)::integer
    INTO v_promoted_orgs, v_count
    FROM promoted;

  IF v_count > 0 THEN
    UPDATE public.chamber_councilors cc
       SET is_voting_active = true,
           updated_at = now()
     WHERE cc.user_id = v_uid
       AND cc.deleted_at IS NULL
       AND cc.is_voting_active = false
       AND cc.mandate_status IN ('titular', 'suplente_exercicio')
       AND (
         cc.chamber_organization_id = ANY(v_promoted_orgs)
         OR cc.cabinet_organization_id = ANY(v_promoted_orgs)
       );
  END IF;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_my_invited_memberships() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_my_invited_memberships() TO authenticated;

-- 2. can_access_chamber_plenary e can_read_norm_document exigem cc.is_voting_active = true
CREATE OR REPLACE FUNCTION public.can_access_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_org_active(p_chamber_org_id)
    AND (
      EXISTS (
        SELECT 1
          FROM public.memberships m
         WHERE m.organization_id = p_chamber_org_id
           AND m.user_id = p_user_id
           AND m.status = 'active'
      )
      OR EXISTS (
        SELECT 1
          FROM public.chamber_councilors cc
         WHERE cc.chamber_organization_id = p_chamber_org_id
           AND cc.user_id = p_user_id
           AND cc.deleted_at IS NULL
           AND cc.is_voting_active = true
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_read_norm_document(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_org_active(p_org_id)
    AND (
      EXISTS (
        SELECT 1
          FROM public.memberships m
         WHERE m.organization_id = p_org_id
           AND m.user_id = auth.uid()
           AND m.status = 'active'
      )
      OR EXISTS (
        SELECT 1
          FROM public.chamber_councilors cc
         WHERE cc.chamber_organization_id = p_org_id
           AND cc.user_id = auth.uid()
           AND cc.deleted_at IS NULL
           AND cc.is_voting_active = true
      )
    );
$$;

-- 3. Recalcula placar de votação aberta de forma atômica no Postgres
CREATE OR REPLACE FUNCTION public.recompute_plenary_agenda_tally_atomic(
  p_agenda_item_id uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.plenary_agenda_items ai
     SET votes_yes = COALESCE(agg.yes_cnt, 0),
         votes_no = COALESCE(agg.no_cnt, 0),
         votes_abstain = COALESCE(agg.abst_cnt, 0),
         votes_blocked = COALESCE(agg.imp_cnt, 0)
    FROM (
      SELECT
        count(*) FILTER (WHERE choice = 'sim')::integer AS yes_cnt,
        count(*) FILTER (WHERE choice = 'nao')::integer AS no_cnt,
        count(*) FILTER (WHERE choice = 'abstencao')::integer AS abst_cnt,
        count(*) FILTER (WHERE choice = 'impedido')::integer AS imp_cnt
      FROM public.plenary_votes
      WHERE agenda_item_id = p_agenda_item_id
    ) agg
   WHERE ai.id = p_agenda_item_id;
$$;

REVOKE ALL ON FUNCTION public.recompute_plenary_agenda_tally_atomic(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_plenary_agenda_tally_atomic(uuid) TO service_role;

-- 4. cast_secret_ballot_atomic com tratamento explícito de unique_violation
CREATE OR REPLACE FUNCTION public.cast_secret_ballot_atomic(
  p_agenda_item_id uuid,
  p_session_id uuid,
  p_chamber_organization_id uuid,
  p_councilor_id uuid,
  p_ballot_option text,
  p_receipt_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing uuid;
BEGIN
  SELECT id
    INTO v_existing
    FROM public.plenary_secret_receipts
   WHERE agenda_item_id = p_agenda_item_id
     AND councilor_id = p_councilor_id
   FOR UPDATE;

  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_VOTED');
  END IF;

  INSERT INTO public.plenary_secret_receipts (
    agenda_item_id,
    session_id,
    chamber_organization_id,
    councilor_id,
    receipt_hash
  ) VALUES (
    p_agenda_item_id,
    p_session_id,
    p_chamber_organization_id,
    p_councilor_id,
    p_receipt_hash
  );

  INSERT INTO public.plenary_secret_ballots (
    agenda_item_id,
    session_id,
    chamber_organization_id,
    ballot_option
  ) VALUES (
    p_agenda_item_id,
    p_session_id,
    p_chamber_organization_id,
    p_ballot_option
  );

  RETURN jsonb_build_object('ok', true);
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_VOTED');
END;
$$;

REVOKE ALL ON FUNCTION public.cast_secret_ballot_atomic(uuid, uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cast_secret_ballot_atomic(uuid, uuid, uuid, uuid, text, text) TO service_role;

-- 5. Sequence atômica para payment_id_code + grants e índices de control_plane
GRANT ALL ON TABLE control_plane.platform_billing_settings TO service_role;
GRANT ALL ON TABLE control_plane.manual_billing_charges TO service_role;
GRANT USAGE, SELECT ON SEQUENCE control_plane.manual_billing_charge_seq TO service_role;

CREATE OR REPLACE FUNCTION public.next_manual_billing_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = control_plane, public
AS $$
DECLARE
  v_seq bigint;
  v_year text := to_char(now(), 'YYYY');
BEGIN
  v_seq := nextval('control_plane.manual_billing_charge_seq');
  RETURN 'G360-' || v_year || '-' || lpad(v_seq::text, 5, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_manual_billing_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_manual_billing_code() TO service_role;

DROP INDEX IF EXISTS control_plane.idx_manual_billing_code;

CREATE INDEX IF NOT EXISTS idx_manual_billing_org_id
  ON control_plane.manual_billing_charges (organization_id);
CREATE INDEX IF NOT EXISTS idx_manual_billing_plan_id
  ON control_plane.manual_billing_charges (plan_id);
CREATE INDEX IF NOT EXISTS idx_manual_billing_created_by
  ON control_plane.manual_billing_charges (created_by);
CREATE INDEX IF NOT EXISTS idx_manual_billing_confirmed_by
  ON control_plane.manual_billing_charges (confirmed_by);
CREATE INDEX IF NOT EXISTS idx_chamber_councilor_presence_active_org
  ON public.chamber_councilor_presence (active_organization_id);
CREATE INDEX IF NOT EXISTS idx_chamber_councilor_presence_councilor
  ON public.chamber_councilor_presence (councilor_id);
