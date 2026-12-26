-- ============================================================================
-- GABINETE DIGITAL 360° — FASE P3: Presença Online em Tempo Real & Ativação de Convites
-- ============================================================================

-- 1. Mapa de Presença Online dos Vereadores no Sistema (exclusivo Mesa / Painel Controle)
CREATE TABLE IF NOT EXISTS public.chamber_councilor_presence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  active_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  active_surface text NOT NULL DEFAULT 'portal',
  device_label text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_chamber_councilor_presence UNIQUE (chamber_organization_id, councilor_id)
);

CREATE INDEX IF NOT EXISTS idx_chamber_councilor_presence_last_seen
  ON public.chamber_councilor_presence (chamber_organization_id, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_chamber_councilor_presence_user
  ON public.chamber_councilor_presence (user_id);

ALTER TABLE public.chamber_councilor_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chamber_councilor_presence FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.chamber_councilor_presence TO authenticated;
GRANT ALL ON TABLE public.chamber_councilor_presence TO service_role;

DROP POLICY IF EXISTS chamber_councilor_presence_read ON public.chamber_councilor_presence;
CREATE POLICY chamber_councilor_presence_read
  ON public.chamber_councilor_presence FOR SELECT TO authenticated
  USING (public.can_access_chamber_plenary(chamber_organization_id));

DROP POLICY IF EXISTS chamber_councilor_presence_insert ON public.chamber_councilor_presence;
CREATE POLICY chamber_councilor_presence_insert
  ON public.chamber_councilor_presence FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.can_access_chamber_plenary(chamber_organization_id)
  );

DROP POLICY IF EXISTS chamber_councilor_presence_update ON public.chamber_councilor_presence;
CREATE POLICY chamber_councilor_presence_update
  ON public.chamber_councilor_presence FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND public.can_access_chamber_plenary(chamber_organization_id)
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.can_access_chamber_plenary(chamber_organization_id)
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'chamber_councilor_presence'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chamber_councilor_presence;
  END IF;
END $$;

-- 2. Ativação Segura de Convites Pendentes ('invited' -> 'active') no Primeiro Login/Callback do Usuário
CREATE OR REPLACE FUNCTION public.activate_my_invited_memberships()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_promoted integer := 0;
  v_councilors integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'promoted', 0);
  END IF;

  WITH upd AS (
    UPDATE public.memberships
    SET status = 'active',
        joined_at = COALESCE(joined_at, now())
    WHERE user_id = v_uid
      AND status = 'invited'
      AND public.is_org_active(organization_id)
    RETURNING id
  )
  SELECT count(*)::integer INTO v_promoted FROM upd;

  WITH upd_c AS (
    UPDATE public.chamber_councilors cc
    SET is_voting_active = true,
        updated_at = now()
    WHERE cc.user_id = v_uid
      AND cc.deleted_at IS NULL
      AND cc.mandate_status IN ('titular', 'suplente_exercicio')
      AND cc.is_voting_active = false
      AND public.is_org_active(cc.chamber_organization_id)
      AND (
        EXISTS (
          SELECT 1 FROM public.memberships m
          WHERE m.organization_id = cc.chamber_organization_id
            AND m.user_id = v_uid
            AND m.status = 'active'
        )
        OR (
          cc.cabinet_organization_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.memberships m
            WHERE m.organization_id = cc.cabinet_organization_id
              AND m.user_id = v_uid
              AND m.status = 'active'
          )
        )
      )
    RETURNING cc.id
  )
  SELECT count(*)::integer INTO v_councilors FROM upd_c;

  RETURN jsonb_build_object('ok', true, 'promoted', v_promoted, 'councilors_activated', v_councilors);
END;
$$;

REVOKE ALL ON FUNCTION public.activate_my_invited_memberships() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_my_invited_memberships() TO authenticated;
