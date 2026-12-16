-- ============================================================================
-- Vínculo Hierárquico Câmara Municipal <-> Vereadores / Gabinetes
-- Câmara Controladora: Câmara Municipal de Januária - MG (11111111-1111-4111-8111-111111110002)
-- Legislatura: 2025-2028 | Presidência 2º Biênio (2027-2028): Vereador Bill do Barreiro do Alegre
-- ============================================================================

-- 1. Vínculo hierárquico na tabela organizations
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS parent_chamber_org_id uuid REFERENCES public.organizations(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'organizations_parent_chamber_not_self'
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_parent_chamber_not_self
      CHECK (parent_chamber_org_id IS DISTINCT FROM id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_organizations_parent_chamber
  ON public.organizations (parent_chamber_org_id)
  WHERE parent_chamber_org_id IS NOT NULL;

-- 2. Legislaturas da Câmara Municipal
CREATE TABLE IF NOT EXISTS public.chamber_legislatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL,
  name text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  total_seats integer NOT NULL DEFAULT 15 CHECK (total_seats > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('planned', 'active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chamber_legislatures_dates_check CHECK (ends_on >= starts_on),
  CONSTRAINT chamber_legislatures_unique_name UNIQUE (chamber_organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_chamber_legislatures_org_status
  ON public.chamber_legislatures (chamber_organization_id, status);

-- 3. Cadastro Centralizado de Vereadores da Câmara (Cadeiras da Legislatura)
CREATE TABLE IF NOT EXISTS public.chamber_councilors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legislature_id uuid NOT NULL REFERENCES public.chamber_legislatures(id) ON DELETE CASCADE,
  cabinet_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  chamber_workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  seat_number integer CHECK (seat_number IS NULL OR seat_number > 0),
  full_name text NOT NULL,
  parliamentary_name text NOT NULL,
  party text,
  birth_date date,
  mandate_status text NOT NULL DEFAULT 'titular'
    CHECK (mandate_status IN ('titular', 'suplente_exercicio', 'licenciado', 'afastado', 'extinto')),
  is_voting_active boolean NOT NULL DEFAULT true,
  joined_on date NOT NULL DEFAULT '2025-01-01',
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_chamber_councilors_legislature_user
  ON public.chamber_councilors (legislature_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_chamber_councilors_legislature_cabinet
  ON public.chamber_councilors (legislature_id, cabinet_organization_id)
  WHERE cabinet_organization_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_chamber_councilors_legislature_seat
  ON public.chamber_councilors (legislature_id, seat_number)
  WHERE seat_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chamber_councilors_chamber_active
  ON public.chamber_councilors (chamber_organization_id, mandate_status, is_voting_active);

-- 4. Mandatos da Mesa Diretora por Biênio (LOM Art. 28 / RI Art. 78)
CREATE TABLE IF NOT EXISTS public.chamber_mesa_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chamber_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legislature_id uuid NOT NULL REFERENCES public.chamber_legislatures(id) ON DELETE CASCADE,
  councilor_id uuid NOT NULL REFERENCES public.chamber_councilors(id) ON DELETE CASCADE,
  biennium text NOT NULL,
  mesa_role text NOT NULL CHECK (
    mesa_role IN ('presidente', 'vice_presidente_1', 'vice_presidente_2', 'secretario_1', 'secretario_2')
  ),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'active', 'ended', 'interrupted')),
  commands_full_structure boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chamber_mesa_terms_dates_check CHECK (ends_on >= starts_on),
  CONSTRAINT chamber_mesa_terms_unique_role UNIQUE (legislature_id, biennium, mesa_role)
);

CREATE INDEX IF NOT EXISTS idx_chamber_mesa_terms_chamber_dates
  ON public.chamber_mesa_terms (chamber_organization_id, starts_on, ends_on, status);

-- Triggers de updated_at
DROP TRIGGER IF EXISTS trg_chamber_legislatures_updated_at ON public.chamber_legislatures;
CREATE TRIGGER trg_chamber_legislatures_updated_at
  BEFORE UPDATE ON public.chamber_legislatures
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_chamber_councilors_updated_at ON public.chamber_councilors;
CREATE TRIGGER trg_chamber_councilors_updated_at
  BEFORE UPDATE ON public.chamber_councilors
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

DROP TRIGGER IF EXISTS trg_chamber_mesa_terms_updated_at ON public.chamber_mesa_terms;
CREATE TRIGGER trg_chamber_mesa_terms_updated_at
  BEFORE UPDATE ON public.chamber_mesa_terms
  FOR EACH ROW EXECUTE FUNCTION public.touch_legislative_updated_at();

-- 5. Função de verificação temporal de comando da Presidência da Câmara
CREATE OR REPLACE FUNCTION public.is_active_chamber_president(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid(),
  p_reference_date date DEFAULT current_date
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chamber_mesa_terms mt
    JOIN public.chamber_councilors cc ON cc.id = mt.councilor_id
    WHERE mt.chamber_organization_id = p_chamber_org_id
      AND cc.user_id = p_user_id
      AND mt.mesa_role = 'presidente'
      AND mt.status IN ('active', 'scheduled')
      AND mt.starts_on <= p_reference_date
      AND mt.ends_on >= p_reference_date
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_chamber_president(uuid, uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_active_chamber_president(uuid, uuid, date) TO authenticated, service_role;

-- 6. RLS e Permissões nas novas tabelas
ALTER TABLE public.chamber_legislatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamber_councilors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chamber_mesa_terms ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.chamber_legislatures, public.chamber_councilors, public.chamber_mesa_terms FROM anon, authenticated;
GRANT SELECT ON public.chamber_legislatures, public.chamber_councilors, public.chamber_mesa_terms TO authenticated;
GRANT ALL ON public.chamber_legislatures, public.chamber_councilors, public.chamber_mesa_terms TO service_role;

DROP POLICY IF EXISTS chamber_legislatures_member_read ON public.chamber_legislatures;
CREATE POLICY chamber_legislatures_member_read
  ON public.chamber_legislatures
  FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(chamber_organization_id)
    OR EXISTS (
      SELECT 1 FROM public.organizations o
      WHERE o.parent_chamber_org_id = chamber_legislatures.chamber_organization_id
        AND public.is_active_org_member(o.id)
    )
  );

DROP POLICY IF EXISTS chamber_councilors_member_read ON public.chamber_councilors;
CREATE POLICY chamber_councilors_member_read
  ON public.chamber_councilors
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_active_org_member(chamber_organization_id)
    OR (
      cabinet_organization_id IS NOT NULL
      AND public.is_active_org_member(cabinet_organization_id)
    )
  );

DROP POLICY IF EXISTS chamber_mesa_terms_member_read ON public.chamber_mesa_terms;
CREATE POLICY chamber_mesa_terms_member_read
  ON public.chamber_mesa_terms
  FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(chamber_organization_id)
    OR EXISTS (
      SELECT 1 FROM public.chamber_councilors cc
      WHERE cc.id = chamber_mesa_terms.councilor_id
        AND (
          cc.user_id = (SELECT auth.uid())
          OR (cc.cabinet_organization_id IS NOT NULL AND public.is_active_org_member(cc.cabinet_organization_id))
        )
    )
  );

-- 7. Efetivar o vínculo do Vereador Bill do Barreiro do Alegre dentro da Câmara Municipal de Januária
DO $$
DECLARE
  v_chamber_org_id uuid := '11111111-1111-4111-8111-111111110002';
  v_bill_org_id    uuid := '11111111-1111-4111-8111-111111110001';
  v_bill_user_id   uuid := 'e48c69ce-c99d-40f0-875f-13735a5fc235';
  v_leg_ws_id      uuid := '22222222-2222-4222-8222-222222220002';
  v_pres_ws_id     uuid;
  v_legislature_id uuid;
  v_councilor_id   uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = v_chamber_org_id)
     AND EXISTS (SELECT 1 FROM public.organizations WHERE id = v_bill_org_id) THEN

    UPDATE public.organizations
    SET parent_chamber_org_id = v_chamber_org_id
    WHERE id = v_bill_org_id;

    SELECT id INTO v_pres_ws_id
    FROM public.workspaces
    WHERE organization_id = v_chamber_org_id
      AND kind = 'presidency'
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_pres_ws_id IS NULL THEN
      INSERT INTO public.workspaces (organization_id, name, kind, status)
      VALUES (v_chamber_org_id, 'Presidência da Câmara (Biênio 2027–2028)', 'presidency', 'active')
      ON CONFLICT (organization_id, name) DO UPDATE SET status = 'active'
      RETURNING id INTO v_pres_ws_id;
    END IF;

    INSERT INTO public.parliamentary_profiles (
      organization_id,
      default_workspace_id,
      portal_slug,
      cabinet_name,
      jurisdiction,
      institution_type,
      parliamentary_role,
      legislator_name,
      full_name,
      state,
      municipality,
      legislature_number,
      term_start,
      term_end,
      chamber_name,
      chamber_address,
      chamber_cep,
      portal_enabled,
      portal_cta_label,
      status
    )
    SELECT
      v_chamber_org_id,
      v_leg_ws_id,
      'camara-januaria-mg',
      'Câmara Municipal de Januária - MG',
      'municipal',
      'city_council',
      'vereador',
      'Câmara Municipal de Januária',
      'Poder Legislativo Municipal de Januária',
      'MG',
      'Januária',
      '2025–2028',
      '2025-01-01',
      '2028-12-31',
      'Câmara Municipal de Januária',
      'Avenida Marechal Deodoro da Fonseca, nº 202 · Centro · Januária - MG',
      '39.480-000',
      true,
      'Enviar Manifestação ou Proposta à Câmara Municipal',
      'active'
    WHERE EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_leg_ws_id)
      AND NOT EXISTS (SELECT 1 FROM public.parliamentary_profiles WHERE organization_id = v_chamber_org_id);

    INSERT INTO public.chamber_legislatures (
      chamber_organization_id,
      workspace_id,
      name,
      starts_on,
      ends_on,
      total_seats,
      status
    )
    VALUES (
      v_chamber_org_id,
      CASE WHEN EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_leg_ws_id) THEN v_leg_ws_id ELSE NULL END,
      'Legislatura 2025–2028',
      '2025-01-01',
      '2028-12-31',
      15,
      'active'
    )
    ON CONFLICT (chamber_organization_id, name) DO UPDATE SET
      total_seats = 15,
      status = 'active'
    RETURNING id INTO v_legislature_id;

    IF EXISTS (SELECT 1 FROM auth.users WHERE id = v_bill_user_id) THEN
      INSERT INTO public.memberships (organization_id, user_id, role, status, joined_at)
      VALUES (v_chamber_org_id, v_bill_user_id, 'parliamentarian', 'active', now())
      ON CONFLICT (organization_id, user_id) DO UPDATE SET
        role = 'parliamentarian',
        status = 'active';
    END IF;

    SELECT id INTO v_councilor_id
    FROM public.chamber_councilors
    WHERE legislature_id = v_legislature_id
      AND (
        cabinet_organization_id = v_bill_org_id
        OR (v_bill_user_id IS NOT NULL AND user_id = v_bill_user_id)
      )
    LIMIT 1;

    IF v_councilor_id IS NULL THEN
      INSERT INTO public.chamber_councilors (
        chamber_organization_id,
        legislature_id,
        cabinet_organization_id,
        chamber_workspace_id,
        user_id,
        full_name,
        parliamentary_name,
        party,
        birth_date,
        mandate_status,
        is_voting_active,
        joined_on
      )
      VALUES (
        v_chamber_org_id,
        v_legislature_id,
        v_bill_org_id,
        v_pres_ws_id,
        CASE WHEN EXISTS (SELECT 1 FROM auth.users WHERE id = v_bill_user_id) THEN v_bill_user_id ELSE NULL END,
        'Edilson Alves dos Santos',
        'Bill do Barreiro do Alegre',
        'União Brasil',
        '1976-10-05',
        'titular',
        true,
        '2025-01-01'
      )
      RETURNING id INTO v_councilor_id;
    ELSE
      UPDATE public.chamber_councilors
      SET
        chamber_organization_id = v_chamber_org_id,
        cabinet_organization_id = v_bill_org_id,
        chamber_workspace_id = COALESCE(chamber_workspace_id, v_pres_ws_id),
        full_name = 'Edilson Alves dos Santos',
        parliamentary_name = 'Bill do Barreiro do Alegre',
        party = 'União Brasil',
        birth_date = '1976-10-05',
        mandate_status = 'titular',
        is_voting_active = true
      WHERE id = v_councilor_id;
    END IF;

    INSERT INTO public.chamber_mesa_terms (
      chamber_organization_id,
      legislature_id,
      councilor_id,
      biennium,
      mesa_role,
      starts_on,
      ends_on,
      status,
      commands_full_structure,
      notes
    )
    VALUES (
      v_chamber_org_id,
      v_legislature_id,
      v_councilor_id,
      '2027-2028',
      'presidente',
      '2027-01-01',
      '2028-12-31',
      CASE WHEN current_date >= DATE '2027-01-01' THEN 'active' ELSE 'scheduled' END,
      true,
      'Posse prevista para 01/01/2027 na Presidência da Câmara Municipal de Januária (2º Biênio da Legislatura 2025–2028, LOM Art. 28 e RI Art. 78).'
    )
    ON CONFLICT (legislature_id, biennium, mesa_role) DO UPDATE SET
      councilor_id = EXCLUDED.councilor_id,
      starts_on = EXCLUDED.starts_on,
      ends_on = EXCLUDED.ends_on,
      commands_full_structure = true,
      notes = EXCLUDED.notes;
  END IF;
END $$;
