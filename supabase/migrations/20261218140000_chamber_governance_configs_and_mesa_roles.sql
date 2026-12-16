-- =============================================================================
-- Migration: Bloco M1 - Configuração Editável da Câmara & Cargos da Mesa Diretora
-- Date: 2026-12-18
-- =============================================================================

-- 1. Tabela 1:1 de governança e regras locais por Câmara Municipal
CREATE TABLE IF NOT EXISTS public.chamber_governance_configs (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  jurisdiction_key text NOT NULL,
  mesa_roles_config jsonb NOT NULL DEFAULT '[
    {"key":"presidente","label":"Presidente da Câmara","active":true,"sort_order":1,"required":true},
    {"key":"vice_presidente_1","label":"1º Vice-Presidente","active":true,"sort_order":2},
    {"key":"vice_presidente_2","label":"2º Vice-Presidente","active":true,"sort_order":3},
    {"key":"secretario_1","label":"1º Secretário","active":true,"sort_order":4},
    {"key":"secretario_2","label":"2º Secretário","active":true,"sort_order":5}
  ]'::jsonb,
  mesa_term_years integer NOT NULL DEFAULT 2 CHECK (mesa_term_years IN (1, 2)),
  allow_mesa_reelection boolean NOT NULL DEFAULT false,
  lom_citation_label text NOT NULL DEFAULT 'Lei Orgânica Municipal',
  ri_citation_label text NOT NULL DEFAULT 'Regimento Interno da Câmara',
  permanent_commissions jsonb NOT NULL DEFAULT '[
    "Comissão de Legislação, Justiça e Redação Final",
    "Comissão de Finanças, Orçamento e Tomada de Contas",
    "Comissão de Educação, Saúde, Cultura e Assistência Social",
    "Comissão de Obras, Urbanismo e Meio Ambiente"
  ]'::jsonb,
  districts_regions jsonb NOT NULL DEFAULT '["Sede / Centro", "Zona Rural"]'::jsonb,
  deadline_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  speech_presets jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_chamber_governance_configs_updated_at ON public.chamber_governance_configs;
CREATE TRIGGER trg_chamber_governance_configs_updated_at
  BEFORE UPDATE ON public.chamber_governance_configs
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

-- 2. Flexibiliza CHECK de mesa_role em chamber_mesa_terms e plenary_mesa_candidates
ALTER TABLE public.chamber_mesa_terms
  DROP CONSTRAINT IF EXISTS chamber_mesa_terms_mesa_role_check;

ALTER TABLE public.chamber_mesa_terms
  ADD CONSTRAINT chamber_mesa_terms_mesa_role_check
  CHECK (
    mesa_role IN (
      'presidente',
      'vice_presidente_1',
      'vice_presidente_2',
      'secretario_1',
      'secretario_2',
      'secretario_3',
      'tesoureiro',
      'procurador_mesa'
    )
  );

ALTER TABLE public.plenary_mesa_candidates
  DROP CONSTRAINT IF EXISTS plenary_mesa_candidates_mesa_role_check;

ALTER TABLE public.plenary_mesa_candidates
  ADD CONSTRAINT plenary_mesa_candidates_mesa_role_check
  CHECK (
    mesa_role IN (
      'presidente',
      'vice_presidente_1',
      'vice_presidente_2',
      'secretario_1',
      'secretario_2',
      'secretario_3',
      'tesoureiro',
      'procurador_mesa'
    )
  );

-- 3. Backfill para todas as Câmaras existentes (preservando Januária-MG com suas regras atuais)
INSERT INTO public.chamber_governance_configs (
  organization_id,
  jurisdiction_key,
  mesa_roles_config,
  mesa_term_years,
  allow_mesa_reelection,
  lom_citation_label,
  ri_citation_label,
  permanent_commissions,
  districts_regions
)
SELECT
  o.id,
  CASE
    WHEN o.id = '11111111-1111-4111-8111-111111110002' THEN 'januaria-mg'
    ELSE o.slug::text
  END,
  '[
    {"key":"presidente","label":"Presidente da Câmara","active":true,"sort_order":1,"required":true},
    {"key":"vice_presidente_1","label":"1º Vice-Presidente","active":true,"sort_order":2},
    {"key":"vice_presidente_2","label":"2º Vice-Presidente","active":true,"sort_order":3},
    {"key":"secretario_1","label":"1º Secretário","active":true,"sort_order":4},
    {"key":"secretario_2","label":"2º Secretário","active":true,"sort_order":5}
  ]'::jsonb,
  2,
  false,
  CASE
    WHEN o.id = '11111111-1111-4111-8111-111111110002'
      THEN 'Lei Orgânica Municipal nº 1/1990 (Emenda nº 22/2024)'
    ELSE 'Lei Orgânica Municipal'
  END,
  CASE
    WHEN o.id = '11111111-1111-4111-8111-111111110002'
      THEN 'Regimento Interno nº 1/1990 (Res. nº 2/2024)'
    ELSE 'Regimento Interno da Câmara'
  END,
  CASE
    WHEN o.id = '11111111-1111-4111-8111-111111110002'
      THEN '[
        "Comissão de Legislação, Justiça e Redação (CLJR)",
        "Comissão de Assuntos Financeiros e Orçamentários",
        "Comissão de Serviços e Obras Públicas",
        "Comissão de Educação, Cultura e Saúde"
      ]'::jsonb
    ELSE '[
      "Comissão de Legislação, Justiça e Redação Final",
      "Comissão de Finanças, Orçamento e Tomada de Contas",
      "Comissão de Educação, Saúde, Cultura e Assistência Social",
      "Comissão de Obras, Urbanismo e Meio Ambiente"
    ]'::jsonb
  END,
  CASE
    WHEN o.id = '11111111-1111-4111-8111-111111110002'
      THEN '[
        "Sede (Januária)",
        "Brejo do Amparo",
        "Levinópolis",
        "Pandeiros",
        "Riacho da Cruz",
        "São Joaquim",
        "Tejuco",
        "Várzea Bonita",
        "Comunidade Quilombola",
        "Zona Rural / Ribeirinhos do São Francisco"
      ]'::jsonb
    ELSE '["Sede / Centro", "Zona Rural"]'::jsonb
  END
FROM public.organizations o
WHERE o.kind = 'chamber'
ON CONFLICT (organization_id) DO NOTHING;

-- 4. RLS estrita na tabela de governança da Câmara
ALTER TABLE public.chamber_governance_configs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.chamber_governance_configs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.chamber_governance_configs TO authenticated;
GRANT ALL ON public.chamber_governance_configs TO service_role;

DROP POLICY IF EXISTS chamber_governance_configs_read ON public.chamber_governance_configs;
CREATE POLICY chamber_governance_configs_read
  ON public.chamber_governance_configs FOR SELECT TO authenticated
  USING (
    public.is_org_active(organization_id)
    AND (
      public.is_active_org_member(organization_id)
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), current_date)
      OR EXISTS (
        SELECT 1 FROM public.organizations child
        WHERE child.parent_chamber_org_id = chamber_governance_configs.organization_id
          AND public.is_active_org_member(child.id)
      )
      OR EXISTS (
        SELECT 1 FROM public.chamber_councilors cc
        WHERE cc.chamber_organization_id = chamber_governance_configs.organization_id
          AND cc.user_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS chamber_governance_configs_write ON public.chamber_governance_configs;
CREATE POLICY chamber_governance_configs_write
  ON public.chamber_governance_configs FOR ALL TO authenticated
  USING (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())))
  WITH CHECK (public.can_manage_chamber_governance(organization_id, (SELECT auth.uid())));

-- 5. Atualiza get_chamber_governance_context para retornar governance_config junto com a Câmara
CREATE OR REPLACE FUNCTION public.get_chamber_governance_context(p_org_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  ORDER BY starts_on DESC
  LIMIT 1;

  SELECT * INTO v_cfg
  FROM public.chamber_governance_configs
  WHERE organization_id = v_chamber_id;
  v_has_cfg := FOUND;

  SELECT count(*)::integer INTO v_councilors_count
  FROM public.chamber_councilors
  WHERE chamber_organization_id = v_chamber_id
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
      'speech_presets', v_cfg.speech_presets
    ) ELSE NULL END,
    'active_president', v_active_pres,
    'scheduled_next_president', v_next_pres,
    'caller_is_active_president', v_is_active_pres,
    'caller_can_manage_chamber', v_can_manage
  );
END;
$function$;
