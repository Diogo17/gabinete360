-- =============================================================================
-- Migration: Phase S4 + S5 Participation Vote Deduplication & WhatsApp Cleanup
-- Date: 2026-12-18
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.popular_participation_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  proposal_id uuid NOT NULL REFERENCES public.popular_participation(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_popular_participation_votes_org_user
  ON public.popular_participation_votes(organization_id, user_id);

ALTER TABLE public.popular_participation_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS popular_participation_votes_member_select ON public.popular_participation_votes;
CREATE POLICY popular_participation_votes_member_select ON public.popular_participation_votes
  FOR SELECT TO authenticated
  USING (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS popular_participation_votes_member_insert ON public.popular_participation_votes;
CREATE POLICY popular_participation_votes_member_insert ON public.popular_participation_votes
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) AND public.is_active_org_member(organization_id));

CREATE OR REPLACE FUNCTION public.cast_participation_vote(p_org_id uuid, p_proposal_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inserted uuid;
  v_votes integer;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_org_member(p_org_id, v_uid) THEN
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

REVOKE ALL ON FUNCTION public.cast_participation_vote(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cast_participation_vote(uuid, uuid) TO authenticated;

UPDATE public.citizens SET preferred_channel = 'phone' WHERE preferred_channel = 'whatsapp';
ALTER TABLE public.citizens DROP CONSTRAINT IF EXISTS citizens_preferred_channel_check;
ALTER TABLE public.citizens
  ADD CONSTRAINT citizens_preferred_channel_check
  CHECK (preferred_channel IS NULL OR preferred_channel = ANY (ARRAY['email'::text, 'phone'::text, 'in_person'::text, 'portal'::text]));

DROP TABLE IF EXISTS
  public.whatsapp_outbound_queue,
  public.whatsapp_messages,
  public.whatsapp_contacts,
  public.whatsapp_instances,
  public.whatsapp_nodes CASCADE;
