-- =============================================================================
-- Migration: Phase S1 - President Governance RBAC, Demands Delete & Tenant Active Guard
-- Date: 2026-12-18
-- =============================================================================

-- 1. Helper: Verifica se organização operacional e seu tenant no Control Plane estão ativos
CREATE OR REPLACE FUNCTION public.is_org_active(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'control_plane', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    LEFT JOIN control_plane.platform_tenants pt
      ON pt.id = o.platform_tenant_id
    WHERE o.id = p_org_id
      AND o.status = 'active'
      AND (pt.id IS NULL OR pt.status = 'active')
  );
$function$;

REVOKE ALL ON FUNCTION public.is_org_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_active(uuid) TO anon, authenticated, service_role;

-- 2. Exigir organização/contrato ativo em is_active_org_member e nos helpers de governança/plenário
CREATE OR REPLACE FUNCTION public.is_active_org_member(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    public.is_org_active(p_org_id)
    AND EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.organization_id = p_org_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
    );
$function$;

CREATE OR REPLACE FUNCTION public.can_access_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.can_control_chamber_plenary(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND public.is_org_active(p_chamber_org_id)
    AND (
      public.is_active_chamber_president(p_chamber_org_id, p_user_id, current_date)
      OR EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.organization_id = p_chamber_org_id
          AND m.user_id = p_user_id
          AND m.status = 'active'
          AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'session_operator', 'legislative_clerk', 'mesa_secretary')
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_chamber_governance(
  p_chamber_org_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    (COALESCE((SELECT auth.role()), '') IN ('service_role', 'supabase_admin') OR current_user IN ('postgres', 'service_role') OR p_user_id = (SELECT auth.uid()))
    AND public.is_org_active(p_chamber_org_id)
    AND (
      public.is_active_chamber_president(p_chamber_org_id, p_user_id, current_date)
      OR EXISTS (
        SELECT 1
        FROM public.memberships m
        WHERE m.organization_id = p_chamber_org_id
          AND m.user_id = p_user_id
          AND m.status = 'active'
          AND m.role IN ('president', 'chief_of_staff', 'admin', 'owner', 'legislative_clerk', 'session_operator')
      )
    );
$function$;

-- 3. Incluir 'president' + is_active_chamber_president() e is_org_active() nas RLS administrativas
DROP POLICY IF EXISTS organizations_update_admin ON public.organizations;
CREATE POLICY organizations_update_admin
  ON public.organizations FOR UPDATE TO authenticated
  USING (
    public.is_org_active(id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = organizations.id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(id, (SELECT auth.uid()), CURRENT_DATE)
    )
  )
  WITH CHECK (
    public.is_org_active(id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = organizations.id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(id, (SELECT auth.uid()), CURRENT_DATE)
    )
  );

DROP POLICY IF EXISTS parliamentary_profiles_public_read ON public.parliamentary_profiles;
CREATE POLICY parliamentary_profiles_public_read
  ON public.parliamentary_profiles FOR SELECT TO anon
  USING (
    portal_enabled = true
    AND status = 'active'
    AND public.is_org_active(organization_id)
  );

DROP POLICY IF EXISTS parliamentary_profiles_member_read ON public.parliamentary_profiles;
CREATE POLICY parliamentary_profiles_member_read
  ON public.parliamentary_profiles FOR SELECT TO authenticated
  USING (
    (
      portal_enabled = true
      AND status = 'active'
      AND public.is_org_active(organization_id)
    )
    OR public.is_active_org_member(organization_id)
  );

DROP POLICY IF EXISTS parliamentary_profiles_member_insert ON public.parliamentary_profiles;
CREATE POLICY parliamentary_profiles_member_insert
  ON public.parliamentary_profiles FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_active(organization_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = parliamentary_profiles.organization_id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), CURRENT_DATE)
    )
  );

DROP POLICY IF EXISTS parliamentary_profiles_member_update ON public.parliamentary_profiles;
CREATE POLICY parliamentary_profiles_member_update
  ON public.parliamentary_profiles FOR UPDATE TO authenticated
  USING (
    public.is_org_active(organization_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = parliamentary_profiles.organization_id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), CURRENT_DATE)
    )
  )
  WITH CHECK (
    public.is_org_active(organization_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = parliamentary_profiles.organization_id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), CURRENT_DATE)
    )
  );

DROP POLICY IF EXISTS parliamentary_profiles_member_delete ON public.parliamentary_profiles;
CREATE POLICY parliamentary_profiles_member_delete
  ON public.parliamentary_profiles FOR DELETE TO authenticated
  USING (
    public.is_org_active(organization_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = parliamentary_profiles.organization_id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), CURRENT_DATE)
    )
  );

-- 4. Exigir organização/tenant ativo em todas as tabelas operacionais e liberar DELETE de demandas para liderança
GRANT DELETE ON public.demands TO authenticated;

DROP POLICY IF EXISTS demands_select_member ON public.demands;
CREATE POLICY demands_select_member
  ON public.demands FOR SELECT TO authenticated
  USING (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS demands_update_team ON public.demands;
CREATE POLICY demands_update_team
  ON public.demands FOR UPDATE TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS demands_delete_leader ON public.demands;
CREATE POLICY demands_delete_leader
  ON public.demands FOR DELETE TO authenticated
  USING (
    public.is_org_active(organization_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = demands.organization_id
          AND m.user_id = (SELECT auth.uid())
          AND m.status = 'active'
          AND m.role = ANY (ARRAY['owner'::text, 'admin'::text, 'parliamentarian'::text, 'chief_of_staff'::text, 'president'::text])
      )
      OR public.is_active_chamber_president(organization_id, (SELECT auth.uid()), CURRENT_DATE)
    )
  );

DROP POLICY IF EXISTS demands_public_portal_anon_insert ON public.demands;
CREATE POLICY demands_public_portal_anon_insert
  ON public.demands FOR INSERT TO anon
  WITH CHECK (
    public.is_org_active(organization_id)
    AND classification = 'public'
    AND status = 'received'
    AND created_by IS NULL
    AND source_channel = 'portal'
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = demands.organization_id
        AND pp.default_workspace_id = demands.workspace_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'
    )
  );

DROP POLICY IF EXISTS demands_authenticated_insert ON public.demands;
CREATE POLICY demands_authenticated_insert
  ON public.demands FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_active(organization_id)
    AND (
      (
        created_by = (SELECT auth.uid())
        AND EXISTS (
          SELECT 1 FROM public.memberships m
          WHERE m.organization_id = demands.organization_id
            AND m.user_id = (SELECT auth.uid())
            AND m.status = 'active'
        )
      )
      OR (
        classification = 'public'
        AND status = 'received'
        AND created_by IS NULL
        AND source_channel = 'portal'
        AND EXISTS (
          SELECT 1 FROM public.parliamentary_profiles pp
          WHERE pp.organization_id = demands.organization_id
            AND pp.default_workspace_id = demands.workspace_id
            AND pp.portal_enabled = true
            AND pp.status = 'active'
        )
      )
    )
  );

DROP POLICY IF EXISTS citizens_all_member ON public.citizens;
CREATE POLICY citizens_all_member
  ON public.citizens FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS demand_categories_all_member ON public.demand_categories;
CREATE POLICY demand_categories_all_member
  ON public.demand_categories FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS inspection_cases_all_member ON public.inspection_cases;
CREATE POLICY inspection_cases_all_member
  ON public.inspection_cases FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS popular_participation_all_member ON public.popular_participation;
CREATE POLICY popular_participation_all_member
  ON public.popular_participation FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS tasks_all_member ON public.tasks;
CREATE POLICY tasks_all_member
  ON public.tasks FOR ALL TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS agenda_events_public_anon_read ON public.agenda_events;
CREATE POLICY agenda_events_public_anon_read
  ON public.agenda_events FOR SELECT TO anon
  USING (
    public.is_org_active(organization_id)
    AND visibility = 'public'
    AND status <> 'cancelled'
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = agenda_events.organization_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'
    )
  );

DROP POLICY IF EXISTS agenda_events_auth_read ON public.agenda_events;
CREATE POLICY agenda_events_auth_read
  ON public.agenda_events FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (
      public.is_org_active(organization_id)
      AND visibility = 'public'
      AND status <> 'cancelled'
      AND EXISTS (
        SELECT 1 FROM public.parliamentary_profiles pp
        WHERE pp.organization_id = agenda_events.organization_id
          AND pp.portal_enabled = true
          AND pp.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS agenda_events_member_insert ON public.agenda_events;
CREATE POLICY agenda_events_member_insert
  ON public.agenda_events FOR INSERT TO authenticated
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS agenda_events_member_update ON public.agenda_events;
CREATE POLICY agenda_events_member_update
  ON public.agenda_events FOR UPDATE TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS agenda_events_member_delete ON public.agenda_events;
CREATE POLICY agenda_events_member_delete
  ON public.agenda_events FOR DELETE TO authenticated
  USING (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS legislative_items_public_anon_read ON public.legislative_items;
CREATE POLICY legislative_items_public_anon_read
  ON public.legislative_items FOR SELECT TO anon
  USING (
    public.is_org_active(organization_id)
    AND is_public = true
    AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
    AND EXISTS (
      SELECT 1 FROM public.parliamentary_profiles pp
      WHERE pp.organization_id = legislative_items.organization_id
        AND pp.portal_enabled = true
        AND pp.status = 'active'
    )
  );

DROP POLICY IF EXISTS legislative_items_auth_read ON public.legislative_items;
CREATE POLICY legislative_items_auth_read
  ON public.legislative_items FOR SELECT TO authenticated
  USING (
    public.is_active_org_member(organization_id)
    OR (
      public.is_org_active(organization_id)
      AND is_public = true
      AND status <> ALL (ARRAY['draft'::text, 'archived'::text, 'cancelled'::text])
      AND EXISTS (
        SELECT 1 FROM public.parliamentary_profiles pp
        WHERE pp.organization_id = legislative_items.organization_id
          AND pp.portal_enabled = true
          AND pp.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS legislative_items_member_insert ON public.legislative_items;
CREATE POLICY legislative_items_member_insert
  ON public.legislative_items FOR INSERT TO authenticated
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS legislative_items_member_update ON public.legislative_items;
CREATE POLICY legislative_items_member_update
  ON public.legislative_items FOR UPDATE TO authenticated
  USING (public.is_active_org_member(organization_id))
  WITH CHECK (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS legislative_items_member_delete ON public.legislative_items;
CREATE POLICY legislative_items_member_delete
  ON public.legislative_items FOR DELETE TO authenticated
  USING (public.is_active_org_member(organization_id));

DROP POLICY IF EXISTS reports_select_granted ON public.reports;
CREATE POLICY reports_select_granted
  ON public.reports FOR SELECT TO authenticated
  USING (
    public.is_org_active(organization_id)
    AND EXISTS (
      SELECT 1 FROM public.report_access_grants g
      WHERE g.organization_id = reports.organization_id
        AND g.report_id = reports.id
        AND g.user_id = (SELECT auth.uid())
        AND g.revoked_at IS NULL
        AND (g.expires_at IS NULL OR g.expires_at > now())
    )
  );
