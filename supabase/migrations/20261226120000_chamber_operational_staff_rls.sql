-- Fase V1: Isolamento de dados operacionais internos da Câmara vs. Vereadores comuns (role = 'councilor')
-- Garante que apenas o Presidente ativo da Câmara ou staff operacional da Câmara acessem demandas,
-- cidadãos, tarefas, agenda, fiscalização e participação popular da organização Câmara.

CREATE OR REPLACE FUNCTION public.is_chamber_operational_staff(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.kind = 'chamber'
      ) THEN (
        public.is_active_chamber_president(p_org_id)
        OR EXISTS (
          SELECT 1
          FROM public.memberships m
          WHERE m.organization_id = p_org_id
            AND m.user_id = auth.uid()
            AND m.status = 'active'
            AND m.role IN (
              'president',
              'chief_of_staff',
              'admin',
              'owner',
              'legislative_clerk',
              'session_operator'
            )
        )
      )
      ELSE public.is_active_org_member(p_org_id)
    END;
$$;

REVOKE ALL ON FUNCTION public.is_chamber_operational_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_chamber_operational_staff(uuid) TO authenticated;

-- 1. demands
DROP POLICY IF EXISTS "Members can view organization demands" ON public.demands;
DROP POLICY IF EXISTS "Members can manage organization demands" ON public.demands;
CREATE POLICY "Staff can manage organization demands"
  ON public.demands
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));

-- 2. citizens
DROP POLICY IF EXISTS "Members can view organization citizens" ON public.citizens;
DROP POLICY IF EXISTS "Members can manage organization citizens" ON public.citizens;
CREATE POLICY "Staff can manage organization citizens"
  ON public.citizens
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));

-- 3. tasks
DROP POLICY IF EXISTS "Members can view organization tasks" ON public.tasks;
DROP POLICY IF EXISTS "Members can manage organization tasks" ON public.tasks;
CREATE POLICY "Staff can manage organization tasks"
  ON public.tasks
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));

-- 4. agenda_events
DROP POLICY IF EXISTS "Members can view organization agenda" ON public.agenda_events;
DROP POLICY IF EXISTS "Members can manage organization agenda" ON public.agenda_events;
CREATE POLICY "Staff can manage organization agenda"
  ON public.agenda_events
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));

-- 5. inspection_cases
DROP POLICY IF EXISTS "Members can view organization inspections" ON public.inspection_cases;
DROP POLICY IF EXISTS "Members can manage organization inspections" ON public.inspection_cases;
CREATE POLICY "Staff can manage organization inspections"
  ON public.inspection_cases
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));

-- 6. popular_participation
DROP POLICY IF EXISTS "Members can view organization participation" ON public.popular_participation;
DROP POLICY IF EXISTS "Members can manage organization participation" ON public.popular_participation;
CREATE POLICY "Staff can manage organization participation"
  ON public.popular_participation
  FOR ALL
  TO authenticated
  USING (public.is_chamber_operational_staff(organization_id))
  WITH CHECK (public.is_chamber_operational_staff(organization_id));
